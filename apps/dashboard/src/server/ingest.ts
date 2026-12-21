import { createDb, databaseUrl, loadEnv, requireUrl } from '@otto/db';
import {
  consoleLogger,
  createIngestApp,
  createPostgresRateLimiter,
  type IngestApp,
  readIngestConfig,
} from '@otto/ingest';
import { createR2Storage, createUnconfiguredStorage, readR2Config } from '@otto/storage';

// One instance per server process. Kept on globalThis so dev hot reloads do
// not open a new database pool each time.
const cache = globalThis as typeof globalThis & { __ottoIngest?: IngestApp };

export function getIngestApp(): IngestApp {
  if (cache.__ottoIngest) return cache.__ottoIngest;

  loadEnv();
  const { db } = createDb(requireUrl(databaseUrl()));
  const r2 = readR2Config(process.env);
  if (!r2) consoleLogger.warn('storage_not_configured', { hint: 'Set R2_* in .env.local' });

  cache.__ottoIngest = createIngestApp({
    db,
    storage: r2 ? createR2Storage(r2) : createUnconfiguredStorage(),
    limiter: createPostgresRateLimiter(db, {
      onError: (err) => consoleLogger.error('rate_limiter_failed', { detail: String(err) }),
    }),
    config: readIngestConfig(process.env),
    // Milestone 4: send the Inngest event that starts the AI pipeline.
    onSubmissionCreated: undefined,
  });
  return cache.__ottoIngest;
}
