import { FEEDBACK_TYPES, SUBMISSION_SOURCES, SUBMISSION_STATUSES } from '@otto/types';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  generatePublicKey,
  generateRef,
  PUBLIC_KEY_PATTERN,
  SUBMISSION_REF_PATTERN,
} from '../src/ids';
import * as t from '../src/schema';
import { SEED_PUBLIC_KEYS, seed, seedIds } from '../src/seed';
import { createTestDb, type TestDb } from './helpers';

async function counts(h: TestDb) {
  const rows = await h.db.execute<Record<string, number>>(sql`
    select
      (select count(*)::int from workspaces) as workspaces,
      (select count(*)::int from projects) as projects,
      (select count(*)::int from reporters) as reporters,
      (select count(*)::int from submissions) as submissions,
      (select count(*)::int from evidence) as evidence,
      (select count(*)::int from ai_results) as ai_results,
      (select count(*)::int from linear_links) as linear_links,
      (select count(*)::int from notifications) as notifications
  `);
  return rows.rows[0];
}

describe('seed', () => {
  let h: TestDb;
  beforeAll(async () => {
    h = await createTestDb();
    await seed(h.db);
  });
  afterAll(() => h.close());

  it('loads the expected rows', async () => {
    expect(await counts(h)).toEqual({
      workspaces: 2,
      projects: 2,
      reporters: 5,
      submissions: 10,
      evidence: 10,
      ai_results: 6,
      linear_links: 4,
      notifications: 3,
    });
  });

  it('is safe to run again', async () => {
    const before = await counts(h);
    await seed(h.db);
    expect(await counts(h)).toEqual(before);
  });

  it('covers every status, type and source', async () => {
    const subs = await h.db.select().from(t.submissions);
    expect(new Set(subs.map((s) => s.status))).toEqual(new Set(SUBMISSION_STATUSES));
    expect(new Set(subs.map((s) => s.source))).toEqual(new Set(SUBMISSION_SOURCES));
    for (const type of FEEDBACK_TYPES) expect(subs.some((s) => s.type === type)).toBe(true);
    expect(subs.some((s) => s.type === null)).toBe(true);
  });

  it('uses valid public keys and refs', async () => {
    const projects = await h.db.select().from(t.projects).orderBy(asc(t.projects.name));
    for (const p of projects) expect(p.publicKey).toMatch(PUBLIC_KEY_PATTERN);
    expect(projects.find((p) => p.id === seedIds.auxWebsite)?.publicKey).toBe(
      SEED_PUBLIC_KEYS.auxWebsite,
    );
    const subs = await h.db.select({ ref: t.submissions.ref }).from(t.submissions);
    for (const s of subs) expect(s.ref).toMatch(SUBMISSION_REF_PATTERN);
  });

  it('applies the default prompt settings, with checkout and payment blocked', async () => {
    const [p] = await h.db.select().from(t.projects).where(eq(t.projects.id, seedIds.auxWebsite));
    expect(p?.promptSettings.urlBlocklist).toEqual(['*/checkout*', '*/payment*']);
    expect(p?.promptSettings.maxPerSession).toBe(1);
  });

  it('only stores repro steps that cite the trail or the report', async () => {
    const results = await h.db.select().from(t.aiResults);
    for (const r of results) {
      for (const step of r.reproSteps) expect(['trail', 'report']).toContain(step.source.kind);
    }
  });

  it('finds the nearest embedding with pgvector', async () => {
    const vec = (hot: number) =>
      `[${Array.from({ length: t.EMBEDDING_DIMENSIONS }, (_, i) => (i === hot ? 1 : 0)).join(',')}]`;
    await h.db.execute(
      sql`update linear_issues set embedding = ${vec(0)}::vector where identifier = 'AUX-101'`,
    );
    await h.db.execute(
      sql`update linear_issues set embedding = ${vec(5)}::vector where identifier = 'AUX-102'`,
    );
    const rows = await h.db.execute<{ identifier: string }>(sql`
      select identifier from linear_issues
      where embedding is not null
      order by embedding <=> ${vec(0)}::vector
      limit 1
    `);
    expect(rows.rows[0]?.identifier).toBe('AUX-101');
  });
});

describe('ids', () => {
  it('generates public keys and refs in the right format', () => {
    for (let i = 0; i < 200; i++) {
      expect(generatePublicKey()).toMatch(PUBLIC_KEY_PATTERN);
      expect(generatePublicKey('test').startsWith('pk_test_')).toBe(true);
      expect(generateRef()).toMatch(SUBMISSION_REF_PATTERN);
    }
  });
});
