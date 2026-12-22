/**
 * An in-memory Postgres (PGlite with pgvector) on a local port, with every
 * migration and the seed data loaded. The end-to-end tests run the real
 * dashboard against it, so they need no Neon, no Docker and no clean-up.
 *
 *   node e2e/db-server.ts            # port 54329, or E2E_DB_PORT
 */
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { seed } from '@otto/db/seed';
import { createTestDb } from '@otto/db/testing';

const port = Number(process.env.E2E_DB_PORT ?? 54329);

// A fresh database means a fresh mailbox and upload folder too.
const scratch = resolve(import.meta.dirname, '../.data/e2e');
rmSync(scratch, { recursive: true, force: true });
mkdirSync(scratch, { recursive: true });
const { db, client } = await createTestDb();
await seed(db);

const server = new PGLiteSocketServer({ db: client, port, host: '127.0.0.1' });
await server.start();
console.info(`e2e database ready on postgres://postgres@127.0.0.1:${port}/postgres`);

const stop = async () => {
  await server.stop();
  await client.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
