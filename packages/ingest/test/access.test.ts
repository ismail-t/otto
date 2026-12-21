import { projects } from '@otto/db';
import { seedIds } from '@otto/db/seed';
import type { ApiError, UploadTicket } from '@otto/types';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIngestApp } from '../src/app';
import { readIngestConfig } from '../src/config';
import { silentLogger } from '../src/errors';
import { isOriginAllowed } from '../src/origin';
import { createMemoryRateLimiter } from '../src/rate-limit';
import { fakeR2, KEY, ORIGIN, payload, post, setup } from './setup';

type Setup = Awaited<ReturnType<typeof setup>>;
const code = async (res: Response) => ((await res.json()) as ApiError).error.code;

describe('public key and origin checks [W-01]', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await setup();
  });
  afterAll(() => s.close());

  it('rejects a missing key with 401', async () => {
    const res = await post(s.app, '/v1/submissions', payload(), { 'x-otto-key': undefined });
    expect(res.status).toBe(401);
    expect(await code(res)).toBe('missing_key');
  });

  it('rejects an unknown or malformed key with 401', async () => {
    for (const key of ['pk_test_000000000000000000000000', 'nonsense']) {
      const res = await post(s.app, '/v1/submissions', payload(), { 'x-otto-key': key });
      expect(res.status).toBe(401);
      expect(await code(res)).toBe('invalid_key');
    }
  });

  it('rejects an origin not in the allowlist with 403', async () => {
    for (const origin of ['https://evil.test', 'http://localhost:9999', undefined]) {
      const res = await post(s.app, '/v1/submissions', payload(), { origin });
      expect(res.status, String(origin)).toBe(403);
      expect(await code(res)).toBe('origin_not_allowed');
    }
  });

  it('rejects an archived project with 401', async () => {
    const t = await setup();
    await t.db
      .update(projects)
      .set({ archivedAt: new Date() })
      .where(eq(projects.id, seedIds.auxWebsite));
    const res = await post(t.app, '/v1/submissions', payload());
    expect(res.status).toBe(401);
    await t.close();
  });
});

describe('CORS', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await setup();
  });
  afterAll(() => s.close());

  it('answers preflights with a 2-hour cache', async () => {
    const res = await s.app.request('/v1/submissions', {
      method: 'OPTIONS',
      headers: {
        origin: ORIGIN,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type, x-otto-key',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-headers')).toContain('x-otto-key');
    expect(res.headers.get('access-control-max-age')).toBe('7200');
  });

  it('adds CORS and timing headers to real responses', async () => {
    const res = await post(s.app, '/v1/submissions', payload());
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('vary')).toContain('Origin');
    expect(res.headers.get('server-timing')).toMatch(/^total;dur=\d/);
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
  });
});

describe('rate limiting', () => {
  it('limits submissions per IP with 429 and Retry-After', async () => {
    const s = await setup({ config: { ...readIngestConfig({}), ipRateLimitPerMinute: 2 } });
    const results = [];
    for (let i = 0; i < 3; i++) results.push(await post(s.app, '/v1/submissions', payload()));
    expect(results.map((r) => r.status)).toEqual([201, 201, 429]);
    expect(await code(results[2] as Response)).toBe('rate_limited');
    expect(Number(results[2]?.headers.get('retry-after'))).toBeGreaterThan(0);

    // Another IP is not affected.
    const other = await post(s.app, '/v1/submissions', payload(), {
      'x-forwarded-for': '198.51.100.1',
    });
    expect(other.status).toBe(201);
    await s.close();
  });

  it('limits submissions per project across IPs', async () => {
    const s = await setup({ config: { ...readIngestConfig({}), projectRateLimitPerMinute: 2 } });
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const res = await post(s.app, '/v1/submissions', payload(), {
        'x-forwarded-for': `198.51.100.${i}`,
      });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([201, 201, 429]);
    await s.close();
  });
});

describe('POST /v1/uploads [C-01]', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await setup();
  });
  afterAll(() => s.close());

  it('returns a presigned PUT for a project-scoped key', async () => {
    const res = await post(s.app, '/v1/uploads', {
      contentType: 'image/webp',
      contentLength: 50_000,
    });
    expect(res.status).toBe(201);
    const ticket = (await res.json()) as UploadTicket;
    expect(ticket.key).toMatch(
      new RegExp(`^${seedIds.aux}/${seedIds.auxWebsite}/uploads/[0-9a-f-]{36}\\.webp$`),
    );
    expect(ticket.method).toBe('PUT');
    expect(ticket.headers).toEqual({ 'content-type': 'image/webp' });
    const url = new URL(ticket.url);
    expect(url.pathname).toBe(`/otto-uploads/${ticket.key}`);
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
  });

  it('rejects unsupported types and screenshots over 5 MB', async () => {
    const svg = await post(s.app, '/v1/uploads', {
      contentType: 'image/svg+xml',
      contentLength: 10,
    });
    const big = await post(s.app, '/v1/uploads', {
      contentType: 'image/png',
      contentLength: 5 * 1024 * 1024 + 1,
    });
    expect([svg.status, big.status]).toEqual([400, 400]);
  });

  it('requires a valid key and origin', async () => {
    const res = await post(
      s.app,
      '/v1/uploads',
      { contentType: 'image/png', contentLength: 10 },
      { origin: 'https://evil.test' },
    );
    expect(res.status).toBe(403);
  });

  it('returns 503 when storage is not configured', async () => {
    const t = await setup({ storage: 'none' });
    const res = await post(t.app, '/v1/uploads', { contentType: 'image/png', contentLength: 10 });
    expect(res.status).toBe(503);
    expect(await code(res)).toBe('storage_unavailable');
    await t.close();
  });
});

describe('robustness', () => {
  it('still returns the receipt when the post-create hook fails', async () => {
    const s = await setup({
      onSubmissionCreated: () => {
        throw new Error('queue down');
      },
    });
    const res = await post(s.app, '/v1/submissions', payload());
    expect(res.status).toBe(201);
    await s.close();
  });

  it('returns a JSON 500 without internals when the database fails', async () => {
    const s = await setup();
    await s.close();
    const app = createIngestApp({
      db: s.db,
      storage: fakeR2,
      limiter: createMemoryRateLimiter(),
      config: readIngestConfig({}),
      logger: silentLogger,
    });
    const res = await post(app, '/v1/submissions', payload(), { 'x-otto-key': KEY });
    expect(res.status).toBe(500);
    expect(await code(res)).toBe('internal_error');
  });

  it('answers health checks', async () => {
    const s = await setup();
    const res = await s.app.request('/v1/health');
    expect(await res.json()).toEqual({ ok: true, db: 'ok' });
    await s.close();
  });

  it('returns JSON 404 for unknown routes', async () => {
    const s = await setup();
    const res = await s.app.request('/v1/nope');
    expect(res.status).toBe(404);
    await s.close();
  });
});

describe('isOriginAllowed', () => {
  const allowed = ['https://app.example.com', 'https://*.client.co.za', 'http://localhost:5173'];
  it.each([
    ['https://app.example.com', true],
    ['https://APP.example.com', true],
    ['http://app.example.com', false],
    ['https://app.example.com:8443', false],
    ['https://staging.client.co.za', true],
    ['https://a.b.client.co.za', true],
    ['https://client.co.za', false],
    ['https://evilclient.co.za', false],
    ['http://localhost:5173', true],
    ['http://localhost:3000', false],
    ['null', false],
    ['not a url', false],
  ])('%s → %s', (origin, expected) => {
    expect(isOriginAllowed(origin, allowed)).toBe(expected);
  });
});
