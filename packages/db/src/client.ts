import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

/** Any Drizzle Postgres database with Otto's schema (postgres.js in apps, PGlite in tests). */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DbHandle {
  db: ReturnType<typeof drizzle<typeof schema>>;
  close: () => Promise<void>;
}

/**
 * Creates a Drizzle client over postgres.js. Prepared statements are off
 * because Neon's pooler runs PgBouncer in transaction mode.
 */
export function createDb(url: string, options: { max?: number } = {}): DbHandle {
  const client = postgres(url, { prepare: false, max: options.max ?? 10, onnotice: () => {} });
  const db = drizzle({ client, schema });
  return { db, close: () => client.end() };
}
