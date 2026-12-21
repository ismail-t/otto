/**
 * Test helpers: an in-process Postgres (PGlite) with pgvector and every
 * migration applied. Import from `@otto/db/testing` in tests only.
 */
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { type PgErrorInfo, pgErrorInfo } from './errors';
import * as schema from './schema';
import { MIGRATIONS_FOLDER } from './scripts/migrate';

/** A fresh in-process Postgres with pgvector and every migration applied. */
export async function createTestDb() {
  const client = new PGlite({ extensions: { vector } });
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return { db, client, close: () => client.close() };
}

export type TestDb = Awaited<ReturnType<typeof createTestDb>>;

/** Awaits a statement that must fail and returns its Postgres error code and constraint. */
export async function pgError(promise: Promise<unknown>): Promise<Partial<PgErrorInfo>> {
  try {
    await promise;
  } catch (err) {
    return pgErrorInfo(err) ?? {};
  }
  throw new Error('Expected the statement to fail, but it succeeded');
}
