import { resolve } from 'node:path';
import { createAiFromConfig, createDbLedger, readAiConfig } from '@otto/ai';
import { createDb, type Database, databaseUrl, loadEnv, requireUrl } from '@otto/db';
import { EncryptionKeyError, type LinearConfig, readLinearConfig } from '@otto/linear';
import {
  createR2Storage,
  createUnconfiguredStorage,
  readR2Config,
  type Storage,
} from '@otto/storage';
import { createLocalStorage, defaultLocalStorageDir, type LocalStorage } from '@otto/storage/local';
import {
  consoleLogger,
  createFunctions,
  createInngestClient,
  type OttoInngest,
  type WorkerDeps,
} from '@otto/worker';
import { type Auth, createAuth, devSignInLinks } from './auth';
import { type DashboardConfig, readDashboardConfig } from './config';
import { createJobs, type Jobs } from './jobs';

/**
 * Process-wide singletons shared by the ingest API, the worker endpoint and
 * the dashboard. Kept on globalThis so dev hot reloads do not open a new
 * database pool.
 */
interface Runtime {
  config: DashboardConfig;
  db: Database;
  storage: Storage;
  /** Set when files are stored on disk (development without R2). */
  localStorage: LocalStorage | undefined;
  auth: Auth;
  inngest: OttoInngest;
  functions: ReturnType<typeof createFunctions>;
  /** Undefined until the Linear OAuth app is set up (LINEAR_CLIENT_ID and _SECRET). */
  linear: LinearConfig | undefined;
  deps: WorkerDeps;
  jobs: Jobs;
}

const cache = globalThis as typeof globalThis & { __ottoRuntime?: Runtime };

export function getRuntime(): Runtime {
  if (cache.__ottoRuntime) return cache.__ottoRuntime;

  loadEnv();
  const config = readDashboardConfig(process.env);
  const { db } = createDb(requireUrl(databaseUrl()));
  const { storage, localStorage } = pickStorage(config);

  const linear = linearConfig(config);
  const deps: WorkerDeps = {
    db,
    storage,
    ai: createAiFromConfig(readAiConfig(process.env), createDbLedger(db), consoleLogger),
    logger: consoleLogger,
    ...(linear ? { linear: { config: linear, appUrl: config.appUrl } } : {}),
  };
  const inngest = createInngestClient();
  cache.__ottoRuntime = {
    config,
    db,
    storage,
    localStorage,
    auth: createAuth(db, config, devSignInLinks(config)),
    inngest,
    functions: createFunctions(inngest, deps, {
      ...(process.env.LINEAR_SYNC_CRON ? { linearSyncCron: process.env.LINEAR_SYNC_CRON } : {}),
    }),
    linear,
    deps,
    jobs: createJobs(inngest, deps, process.env.OTTO_RUN_JOBS_INLINE === '1' && !config.production),
  };
  return cache.__ottoRuntime;
}

/**
 * Linear, when its OAuth app is configured. A missing or bad ENCRYPTION_KEY
 * in production switches Linear off (and says so in the logs) rather than
 * storing tokens with a key anyone could read in the source.
 */
function linearConfig(config: DashboardConfig): LinearConfig | undefined {
  try {
    return readLinearConfig(process.env, config.appUrl);
  } catch (err) {
    if (!(err instanceof EncryptionKeyError)) throw err;
    consoleLogger.error('linear_disabled', { reason: 'encryption_key', hint: err.message });
    return undefined;
  }
}

/**
 * R2 when configured. Otherwise, outside production, files go to the local
 * disk and are served by /api/files. STORAGE_DRIVER forces one or the other.
 */
function pickStorage(config: DashboardConfig): {
  storage: Storage;
  localStorage: LocalStorage | undefined;
} {
  const driver = process.env.STORAGE_DRIVER;
  const r2 = readR2Config(process.env);
  if (driver !== 'local' && r2) return { storage: createR2Storage(r2), localStorage: undefined };
  if (driver === 'r2' || config.production) {
    consoleLogger.warn('storage_not_configured', { hint: 'Set R2_* in .env.local' });
    return { storage: createUnconfiguredStorage(), localStorage: undefined };
  }
  const local = createLocalStorage({
    dir:
      process.env.LOCAL_STORAGE_DIR ||
      defaultLocalStorageDir(resolve(/* turbopackIgnore: true */ process.cwd())),
    baseUrl: `${config.appUrl}/api/files`,
  });
  consoleLogger.info('storage_local', { dir: local.dir });
  return { storage: local, localStorage: local };
}
