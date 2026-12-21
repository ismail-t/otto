import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as t from '../src/schema';
import { inWorkspace } from '../src/scoped';
import { seed, seedIds } from '../src/seed';
import { submissionId } from '../src/seed/data';
import { createTestDb, pgError, type TestDb } from './helpers';

describe('tenant isolation', () => {
  let h: TestDb;
  beforeAll(async () => {
    h = await createTestDb();
    await seed(h.db);
  });
  afterAll(() => h.close());

  it('rejects a submission whose project belongs to another workspace', async () => {
    const err = await pgError(
      h.db.insert(t.submissions).values({
        workspaceId: seedIds.aux,
        projectId: seedIds.demoApp,
        ref: 'OT-XXXXX1',
        text: 'cross-tenant',
        url: 'http://localhost/',
      }),
    );
    expect(err.code).toBe('23503');
    expect(err.constraint).toBe('submissions_project_fk');
  });

  it('rejects evidence pointing at another workspace’s submission', async () => {
    const [sub] = await h.db
      .insert(t.submissions)
      .values({
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        ref: 'OT-NOEVID',
        text: 'no evidence yet',
        url: 'http://localhost/',
      })
      .returning();
    const err = await pgError(
      h.db.insert(t.evidence).values({ submissionId: sub!.id, workspaceId: seedIds.demo }),
    );
    expect(err.code).toBe('23503');
    expect(err.constraint).toBe('evidence_submission_fk');
  });

  it('rejects a reporter linked to another workspace’s host account', async () => {
    const [demoAccount] = await h.db
      .insert(t.hostAccounts)
      .values({ workspaceId: seedIds.demo, projectId: seedIds.demoApp, externalId: 'acc_demo' })
      .returning();
    const err = await pgError(
      h.db.insert(t.reporters).values({
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        externalId: 'user_crosslink',
        hostAccountId: demoAccount!.id,
      }),
    );
    expect(err.constraint).toBe('reporters_host_account_fk');
  });

  it('inWorkspace only returns rows from the given workspace', async () => {
    const aux = await h.db.select().from(t.projects).where(inWorkspace(t.projects, seedIds.aux));
    const demo = await h.db
      .select()
      .from(t.projects)
      .where(inWorkspace(t.projects, seedIds.demo, eq(t.projects.name, 'Demo app')));
    expect(aux.map((p) => p.id)).toEqual([seedIds.auxWebsite]);
    expect(demo.map((p) => p.id)).toEqual([seedIds.demoApp]);
  });

  it('deleting a workspace removes all of its data and nothing else', async () => {
    await h.db.delete(t.workspaces).where(eq(t.workspaces.id, seedIds.demo));
    const counts = await h.db.execute<{ demo: number; aux: number }>(sql`
      select
        (select count(*)::int from projects where workspace_id = ${seedIds.demo}) +
        (select count(*)::int from host_accounts where workspace_id = ${seedIds.demo}) +
        (select count(*)::int from members where workspace_id = ${seedIds.demo}) as demo,
        (select count(*)::int from submissions where workspace_id = ${seedIds.aux}) as aux
    `);
    expect(counts.rows[0]).toEqual({ demo: 0, aux: 11 });
  });
});

describe('constraints', () => {
  let h: TestDb;
  beforeAll(async () => {
    h = await createTestDb();
    await seed(h.db);
  });
  afterAll(() => h.close());

  const base = () => ({
    workspaceId: seedIds.aux,
    projectId: seedIds.auxWebsite,
    text: 'x',
    url: 'http://localhost/',
  });

  it('rejects an unknown submission status', async () => {
    const err = await pgError(
      h.db.execute(sql`
        insert into submissions (id, workspace_id, project_id, ref, text, url, status)
        values (gen_random_uuid(), ${seedIds.aux}, ${seedIds.auxWebsite}, 'OT-BADST1', 'x', 'http://localhost/', 'approved')
      `),
    );
    expect(err.constraint).toBe('submissions_status_check');
  });

  it('rejects a duplicate ref in the same workspace', async () => {
    const err = await pgError(h.db.insert(t.submissions).values({ ...base(), ref: 'OT-000001' }));
    expect(err.constraint).toBe('submissions_workspace_ref_unique');
  });

  it('makes client_id idempotent per project', async () => {
    const err = await pgError(
      h.db.insert(t.submissions).values({ ...base(), ref: 'OT-NEWREF', clientId: 'seed_client_1' }),
    );
    expect(err.constraint).toBe('submissions_project_client_unique');
  });

  it('requires a reporter to have an external or anonymous ID', async () => {
    const err = await pgError(
      h.db.insert(t.reporters).values({ workspaceId: seedIds.aux, projectId: seedIds.auxWebsite }),
    );
    expect(err.constraint).toBe('reporters_identity_check');
  });

  it('allows only one current AI result per submission', async () => {
    const err = await pgError(
      h.db.insert(t.aiResults).values({
        workspaceId: seedIds.aux,
        submissionId: submissionId(1),
        model: 'test',
        promptVersion: 'test',
      }),
    );
    expect(err.constraint).toBe('ai_results_one_current_idx');
  });

  it('keeps actionability between 0 and 1', async () => {
    const err = await pgError(
      h.db.insert(t.aiResults).values({
        workspaceId: seedIds.aux,
        submissionId: submissionId(6),
        model: 'test',
        promptVersion: 'test',
        actionability: 1.5,
      }),
    );
    expect(err.constraint).toBe('ai_results_actionability_check');
  });

  it('deleting a reporter deletes their submissions and evidence (GDPR, POPIA)', async () => {
    const reporter = '0193e000-0006-7000-8000-000000000003';
    await h.db.delete(t.reporters).where(eq(t.reporters.id, reporter));
    const rows = await h.db.execute<{ subs: number; ev: number }>(sql`
      select
        (select count(*)::int from submissions where reporter_id = ${reporter}) as subs,
        (select count(*)::int from evidence e join submissions s on s.id = e.submission_id where s.reporter_id = ${reporter}) as ev
    `);
    expect(rows.rows[0]).toEqual({ subs: 0, ev: 0 });
  });
});
