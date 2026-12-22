import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { PresignedRequest, Storage } from './index';

/**
 * File storage on the local disk, for development without Cloudflare R2.
 * It behaves like R2 from the outside: callers get short-lived signed URLs,
 * here pointing at a dashboard route that calls `handleLocalStorageRequest`.
 * Never use it in production: files live on one machine's disk.
 */

export interface LocalStorageConfig {
  /** Folder the files are written to. */
  dir: string;
  /** Absolute URL of the route that serves files, e.g. http://localhost:3000/api/files */
  baseUrl: string;
  /** Signing secret. Defaults to a random one per process (URLs last minutes anyway). */
  secret?: string;
}

export interface LocalStorage extends Storage {
  readonly dir: string;
  /** Answers a request to the files route: PUT stores, GET serves, OPTIONS allows CORS. */
  handle(request: Request): Promise<Response>;
}

/** Object keys we create: workspace/project/uploads/uuid.ext. Nothing else is accepted. */
const KEY_PATTERN = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/[A-Za-z0-9_-]+\.[a-z0-9]+$/;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, PUT, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '600',
};

export function createLocalStorage(
  config: LocalStorageConfig,
  now: () => Date = () => new Date(),
): LocalStorage {
  // The comments stop Next.js from tracing the whole repo into the server bundle.
  const dir = resolve(/* turbopackIgnore: true */ config.dir);
  const base = config.baseUrl.replace(/\/+$/, '');
  const secret = config.secret ?? randomBytes(32).toString('hex');

  const sign = (parts: string[]) =>
    createHmac('sha256', secret).update(parts.join('\n')).digest('hex');

  const pathFor = (key: string) => {
    if (!KEY_PATTERN.test(key)) return undefined;
    const path = resolve(/* turbopackIgnore: true */ dir, key);
    return path.startsWith(dir + sep) ? path : undefined;
  };

  const signedUrl = (key: string, op: 'put' | 'get', expires: number, extra: string[]) => {
    const exp = Math.floor(now().getTime() / 1000) + expires;
    const url = new URL(`${base}/${key}`);
    url.searchParams.set('op', op);
    url.searchParams.set('exp', String(exp));
    if (op === 'put') {
      url.searchParams.set('ct', extra[0] ?? '');
      url.searchParams.set('len', extra[1] ?? '');
    }
    url.searchParams.set('sig', sign([op, key, String(exp), ...extra]));
    return { url: url.toString(), expiresAt: new Date(exp * 1000) };
  };

  const verify = (key: string, params: URLSearchParams, op: 'put' | 'get', extra: string[]) => {
    const exp = Number(params.get('exp'));
    if (!Number.isFinite(exp) || exp * 1000 < now().getTime()) return false;
    if (params.get('op') !== op) return false;
    const expected = Buffer.from(sign([op, key, String(exp), ...extra]), 'hex');
    const given = Buffer.from(params.get('sig') ?? '', 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  const fail = (status: number, code: string) =>
    Response.json({ error: { code } }, { status, headers: CORS });

  return {
    dir,

    async presignPut(key, { contentType, contentLength, expiresInSeconds = 600 }) {
      if (!pathFor(key)) throw new Error('Invalid storage key');
      const signed = signedUrl(key, 'put', expiresInSeconds, [contentType, String(contentLength)]);
      return {
        ...signed,
        method: 'PUT',
        headers: { 'content-type': contentType },
      } satisfies PresignedRequest;
    },

    async presignGet(key, { expiresInSeconds = 300 } = {}) {
      if (!pathFor(key)) throw new Error('Invalid storage key');
      return { ...signedUrl(key, 'get', expiresInSeconds, []), method: 'GET', headers: {} };
    },

    async handle(request) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      const url = new URL(request.url);
      if (!url.pathname.startsWith(new URL(base).pathname)) return fail(404, 'not_found');
      const key = decodeURIComponent(url.pathname.slice(new URL(base).pathname.length + 1));
      const path = pathFor(key);
      if (!path) return fail(404, 'not_found');

      if (request.method === 'PUT') {
        const ct = url.searchParams.get('ct') ?? '';
        const len = url.searchParams.get('len') ?? '';
        if (!verify(key, url.searchParams, 'put', [ct, len])) return fail(403, 'bad_signature');
        if ((request.headers.get('content-type') ?? '') !== ct) return fail(400, 'wrong_type');
        const bytes = new Uint8Array(await request.arrayBuffer());
        if (String(bytes.byteLength) !== len) return fail(400, 'wrong_length');
        await mkdir(/* turbopackIgnore: true */ dirname(path), { recursive: true });
        // Write then rename, so a reader never sees half a file. The type is
        // kept beside the file, as R2 keeps it as object metadata.
        await writeFile(/* turbopackIgnore: true */ `${path}.tmp`, bytes);
        await rename(/* turbopackIgnore: true */ `${path}.tmp`, path);
        await writeFile(/* turbopackIgnore: true */ `${path}.type`, ct);
        return new Response(null, { status: 200, headers: CORS });
      }

      if (request.method === 'GET') {
        if (!verify(key, url.searchParams, 'get', [])) return fail(403, 'bad_signature');
        try {
          const [bytes, type] = await Promise.all([
            readFile(/* turbopackIgnore: true */ path),
            readFile(/* turbopackIgnore: true */ `${path}.type`, 'utf8').catch(
              () => 'application/octet-stream',
            ),
          ]);
          return new Response(new Uint8Array(bytes), {
            headers: { ...CORS, 'content-type': type, 'cache-control': 'private, max-age=300' },
          });
        } catch {
          return fail(404, 'not_found');
        }
      }

      return fail(405, 'method_not_allowed');
    },
  };
}

/** Folder for local files when LOCAL_STORAGE_DIR is not set. */
export const defaultLocalStorageDir = (cwd: string) =>
  join(/* turbopackIgnore: true */ cwd, '.data', 'uploads');
