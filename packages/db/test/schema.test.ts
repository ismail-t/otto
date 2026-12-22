import { getTableName, is, sql } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../src/schema';
import { createTestDb, type TestDb } from './helpers';

const tables = Object.values(schema as Record<string, unknown>).filter((v): v is PgTable =>
  is(v, PgTable),
);
/**
 * Tables that are not scoped to one workspace (approved exceptions): the
 * tenants themselves, dashboard people and their sign-in records, and rate
 * limit counters.
 */
const UNSCOPED = new Set([
  'workspaces',
  'users',
  'auth_sessions',
  'auth_accounts',
  'auth_verifications',
  'rate_limits',
]);

describe('schema rules', () => {
  it('defines the expected tables', () => {
    expect(tables.map(getTableName).sort()).toEqual([
      'ai_calls',
      'ai_results',
      'auth_accounts',
      'auth_sessions',
      'auth_verifications',
      'evidence',
      'friction_issues',
      'friction_signals',
      'host_accounts',
      'linear_connections',
      'linear_issues',
      'linear_links',
      'members',
      'notifications',
      'projects',
      'prompt_events',
      'prompt_rules',
      'rate_limits',
      'reporters',
      'submission_events',
      'submissions',
      'users',
      'workspaces',
    ]);
  });

  it('gives every table except the approved exceptions a non-null workspace_id', () => {
    for (const table of tables) {
      const name = getTableName(table);
      if (UNSCOPED.has(name)) continue;
      const column = getTableConfig(table).columns.find((c) => c.name === 'workspace_id');
      expect(column, `${name}.workspace_id`).toBeDefined();
      expect(column?.notNull, `${name}.workspace_id not null`).toBe(true);
    }
  });

  it('references workspace-scoped parents through (workspace_id, parent_id)', () => {
    for (const table of tables) {
      for (const fk of getTableConfig(table).foreignKeys) {
        const ref = fk.reference();
        const parent = getTableName(ref.foreignTable);
        if (UNSCOPED.has(parent)) continue;
        const columns = ref.columns.map((c) => c.name);
        expect(columns, `${getTableName(table)} → ${parent}`).toContain('workspace_id');
      }
    }
  });
});

describe('migrations', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(() => t.close());

  it('apply cleanly and create every table', async () => {
    const rows = await t.db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
    );
    expect(rows.rows.map((r) => r.table_name)).toEqual(tables.map(getTableName).sort());
  });

  it('install pgvector', async () => {
    const rows = await t.db.execute<{ extname: string }>(
      sql`select extname from pg_extension where extname = 'vector'`,
    );
    expect(rows.rows).toHaveLength(1);
  });

  it('create HNSW indexes for both embedding columns', async () => {
    const rows = await t.db.execute<{ indexname: string }>(
      sql`select indexname from pg_indexes where indexdef ilike '%using hnsw%' order by indexname`,
    );
    expect(rows.rows.map((r) => r.indexname)).toEqual([
      'ai_results_embedding_idx',
      'linear_issues_embedding_idx',
    ]);
  });
});
