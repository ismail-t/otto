import { SEED_PUBLIC_KEYS, seed } from '@otto/db/seed';
import { createTestDb, type TestDb } from '@otto/db/testing';
import { createR2Storage, createUnconfiguredStorage } from '@otto/storage';
import type { SubmissionPayloadInput } from '@otto/types/schemas';
import { createIngestApp, type IngestDeps, type SubmissionCreatedEvent } from '../src/app';
import { readIngestConfig } from '../src/config';
import { silentLogger } from '../src/errors';
import { createMemoryRateLimiter } from '../src/rate-limit';

export const ORIGIN = 'http://localhost:5173';
export const KEY = SEED_PUBLIC_KEYS.auxWebsite;
export const DEMO_KEY = SEED_PUBLIC_KEYS.demoApp;
export const at = () => new Date().toISOString();

export const fakeR2 = createR2Storage({
  endpoint: 'https://acct.eu.r2.cloudflarestorage.com',
  bucket: 'otto-uploads',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'secret',
});

export async function setup(
  overrides: Omit<Partial<IngestDeps>, 'storage'> & { storage?: 'r2' | 'none' } = {},
) {
  const t: TestDb = await createTestDb();
  await seed(t.db);
  const events: SubmissionCreatedEvent[] = [];
  const { storage, ...rest } = overrides;
  const app = createIngestApp({
    db: t.db,
    storage: storage === 'none' ? createUnconfiguredStorage() : fakeR2,
    limiter: createMemoryRateLimiter(),
    // High limits by default; rate-limit tests pass their own config.
    config: {
      ...readIngestConfig({ IP_HASH_SECRET: 'test' }),
      ipRateLimitPerMinute: 10_000,
      projectRateLimitPerMinute: 10_000,
      uploadIpRateLimitPerMinute: 10_000,
      widgetErrorIpRateLimitPerMinute: 10_000,
    },
    logger: silentLogger,
    onSubmissionCreated: (e) => {
      events.push(e);
    },
    ...rest,
  });
  return { ...t, app, events };
}

let counter = 0;
export function payload(overrides: Partial<SubmissionPayloadInput> = {}): SubmissionPayloadInput {
  counter += 1;
  return {
    clientId: `test_client_${Date.now()}_${counter}`,
    text: 'Export to CSV does nothing on filtered reports',
    anonymousId: 'anon_test_0001',
    evidence: {
      env: {
        url: `${ORIGIN}/reports?filter=acme`,
        viewport: { width: 1440, height: 900 },
        pixelRatio: 2,
      },
      console: [{ level: 'error', message: 'TypeError: rows is undefined', at: at() }],
      network: [
        { method: 'POST', url: '/api/export?filter=acme', status: 500, durationMs: 120, at: at() },
      ],
      trail: [{ kind: 'click', selector: '#export', text: 'Export CSV', at: at() }],
    },
    ...overrides,
  };
}

type App = Awaited<ReturnType<typeof setup>>['app'];

export function post(
  app: App,
  path: string,
  body: unknown,
  headers: Record<string, string | undefined> = {},
): Promise<Response> {
  const merged: Record<string, string> = {};
  const defaults: Record<string, string | undefined> = {
    'content-type': 'application/json',
    origin: ORIGIN,
    'x-otto-key': KEY,
    'x-forwarded-for': '203.0.113.7',
  };
  for (const [k, v] of Object.entries({ ...defaults, ...headers }))
    if (v !== undefined) merged[k] = v;
  return Promise.resolve(
    app.request(path, {
      method: 'POST',
      headers: merged,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}
