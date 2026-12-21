import { AwsClient } from 'aws4fetch';

/**
 * File storage on Cloudflare R2 (S3 API). The API never proxies file bytes:
 * browsers upload and download directly with short-lived presigned URLs.
 * The database stores object keys, never URLs.
 */

export interface PresignedRequest {
  url: string;
  method: 'PUT' | 'GET';
  /** Headers the client must send exactly as given, or the signature fails. */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface Storage {
  presignPut(
    key: string,
    options: { contentType: string; contentLength: number; expiresInSeconds?: number },
  ): Promise<PresignedRequest>;
  presignGet(key: string, options?: { expiresInSeconds?: number }): Promise<PresignedRequest>;
}

export interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class StorageNotConfiguredError extends Error {
  constructor() {
    super('File storage is not configured. Set the R2_* variables in .env.local.');
    this.name = 'StorageNotConfiguredError';
  }
}

/**
 * Reads R2 settings from the environment. The endpoint follows the bucket's
 * jurisdiction (`eu` by default, for EU data residency) unless R2_ENDPOINT
 * overrides it. Returns undefined when credentials are missing.
 */
export function readR2Config(env: Record<string, string | undefined>): R2Config | undefined {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = env;
  if (!R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) return undefined;
  let endpoint = env.R2_ENDPOINT;
  if (!endpoint) {
    if (!R2_ACCOUNT_ID) return undefined;
    const jurisdiction = env.R2_JURISDICTION ?? 'eu';
    const sub = jurisdiction && jurisdiction !== 'default' ? `.${jurisdiction}` : '';
    endpoint = `https://${R2_ACCOUNT_ID}${sub}.r2.cloudflarestorage.com`;
  }
  return {
    endpoint: endpoint.replace(/\/+$/, ''),
    bucket: R2_BUCKET,
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
  };
}

const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/');

export function createR2Storage(config: R2Config, now: () => Date = () => new Date()): Storage {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 's3',
    region: 'auto',
  });
  const objectUrl = (key: string, expires: number) => {
    const url = new URL(`${config.endpoint}/${config.bucket}/${encodeKey(key)}`);
    url.searchParams.set('X-Amz-Expires', String(expires));
    return url;
  };

  return {
    async presignPut(key, { contentType, contentLength, expiresInSeconds = 600 }) {
      const headers = { 'content-type': contentType, 'content-length': String(contentLength) };
      const signed = await client.sign(
        new Request(objectUrl(key, expiresInSeconds), { method: 'PUT', headers }),
        // Sign content-type and content-length too, so R2 rejects an upload of
        // a different type or size than the one we approved.
        { aws: { signQuery: true, allHeaders: true, datetime: amzDate(now()) } },
      );
      return {
        url: signed.url,
        method: 'PUT',
        headers: { 'content-type': contentType },
        expiresAt: new Date(now().getTime() + expiresInSeconds * 1000),
      };
    },

    async presignGet(key, { expiresInSeconds = 300 } = {}) {
      const signed = await client.sign(new Request(objectUrl(key, expiresInSeconds)), {
        aws: { signQuery: true, datetime: amzDate(now()) },
      });
      return {
        url: signed.url,
        method: 'GET',
        headers: {},
        expiresAt: new Date(now().getTime() + expiresInSeconds * 1000),
      };
    },
  };
}

/** Storage that refuses every call; used when R2 is not configured. */
export function createUnconfiguredStorage(): Storage {
  const fail = async (): Promise<never> => {
    throw new StorageNotConfiguredError();
  };
  return { presignPut: fail, presignGet: fail };
}

function amzDate(date: Date): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}
