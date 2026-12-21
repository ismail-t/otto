import postgres from 'postgres';
import { loadEnv, migrationUrl, requireUrl } from '../env';
import { runMigrations } from './migrate';
import { runSeed } from './seed';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * Resetting wipes every table. Allowed on a local database, or anywhere else
 * only when OTTO_ALLOW_DB_RESET=1 says the database is a disposable dev or
 * test database.
 */
export function canReset(url: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  return LOCAL_HOSTS.has(host) || env.OTTO_ALLOW_DB_RESET === '1';
}

if (import.meta.main) {
  loadEnv();
  const url = requireUrl(migrationUrl());
  if (!canReset(url)) {
    console.error(
      `Refusing to reset ${new URL(url).hostname}: not a local database.\n` +
        'If this is a disposable dev database, set OTTO_ALLOW_DB_RESET=1 in .env.local.',
    );
    process.exit(1);
  }

  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  try {
    await sql.unsafe('drop schema if exists drizzle cascade');
    await sql.unsafe('drop schema if exists public cascade');
    await sql.unsafe('create schema public');
  } finally {
    await sql.end();
  }
  await runMigrations(url);
  await runSeed(url);
  console.log('Database reset, migrated and seeded.');
}
