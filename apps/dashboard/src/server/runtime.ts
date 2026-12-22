import { createAiFromConfig, createDbLedger, readAiConfig } from '@otto/ai';
import { createDb, type Database, databaseUrl, loadEnv, requireUrl } from '@otto/db';
import {
  createR2Storage,
  createUnconfiguredStorage,
  readR2Config,
  type Storage,
} from '@otto/storage';
import {
  consoleLogger,
  createFunctions,
  createInngestClient,
  type OttoInngest,
  type WorkerDeps,
} from '@otto/worker';

/**
 * Process-wide singletons shared by the ingest API and the worker endpoint.
 * Kept on globalThis so dev hot reloads do not open a new database pool.
 */
interface Runtime {
  db: Database;
  storage: Storage;
  inngest: OttoInngest;
  functions: ReturnType<typeof createFunctions>;
}

const cache = globalThis as typeof globalThis & { __ottoRuntime?: Runtime };

export function getRuntime(): Runtime {
  if (cache.__ottoRuntime) return cache.__ottoRuntime;

  loadEnv();
  const { db } = createDb(requireUrl(databaseUrl()));
  const r2 = readR2Config(process.env);
  if (!r2) consoleLogger.warn('storage_not_configured', { hint: 'Set R2_* in .env.local' });
  const storage = r2 ? createR2Storage(r2) : createUnconfiguredStorage();

  const deps: WorkerDeps = {
    db,
    storage,
    ai: createAiFromConfig(readAiConfig(process.env), createDbLedger(db), consoleLogger),
    logger: consoleLogger,
  };
  const inngest = createInngestClient();
  cache.__ottoRuntime = { db, storage, inngest, functions: createFunctions(inngest, deps) };
  return cache.__ottoRuntime;
}
