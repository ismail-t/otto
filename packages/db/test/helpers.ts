import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '../src/schema';
import { MIGRATIONS_FOLDER } from '../src/scripts/migrate';

/** A fresh in-process Postgres with pgvector and every migration applied. */
export async function createTestDb() {
  const client = new PGlite({ extensions: { vector } });
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return { db, client, close: () => client.close() };
}

export type TestDb = Awaited<ReturnType<typeof createTestDb>>;

/**
 * Postgres error from a failed statement. Drizzle wraps driver errors, so
 * look at the cause too.
 */
export async function pgError(
  promise: Promise<unknown>,
): Promise<{ code?: string; constraint?: string }> {
  try {
    await promise;
  } catch (err) {
    const e = err as {
      code?: string;
      constraint?: string;
      cause?: { code?: string; constraint?: string };
    };
    return e.cause?.code ? e.cause : e;
  }
  throw new Error('Expected the statement to fail, but it succeeded');
}
