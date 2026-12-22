import { createAi, createFakeCompletion, createFakeEmbeddings, createMemoryLedger } from '@otto/ai';
import {
  aiResults,
  evidence,
  linearConnections,
  linearIssues,
  linearLinks,
  projects,
  submissionEvents,
  submissions,
} from '@otto/db';
import { SEED_PUBLIC_KEYS, seed, seedIds } from '@otto/db/seed';
import { createTestDb, type TestDb } from '@otto/db/testing';
import {
  createIngestApp,
  createMemoryRateLimiter,
  readIngestConfig,
  silentLogger,
} from '@otto/ingest';
import { encryptSecret, linearIdFor, readLinearConfig } from '@otto/linear';
import { createFakeLinear, type FakeLinear, fakeAccessToken } from '@otto/linear/testing';
import type { Storage } from '@otto/storage';
import type { SubmissionPayloadInput } from '@otto/types/schemas';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { inlineStep, type WorkerDeps } from '../src/deps';
import { reconcileWorkspace, sendToLinear, syncWorkspace } from '../src/linear';
import type { SubmissionIds } from '../src/load';
import { processSubmission } from '../src/pipeline';

const ORIGIN = 'http://localhost:5173';
const APP_URL = 'https://otto.test';

const fakeStorage = {
  presignGet: async (key: string) => ({
    url: `https://storage.test/${key}`,
    method: 'GET',
    headers: {},
    expiresAt: new Date(),
  }),
} as unknown as Storage;

let t: TestDb | undefined;
let fake: FakeLinear | undefined;
afterEach(async () => {
  await t?.close();
  await fake?.close();
  t = undefined;
  fake = undefined;
});

async function setup(options: { connect?: boolean; tokenExpiresAt?: Date } = {}) {
  t = await createTestDb();
  await seed(t.db);
  fake = createFakeLinear();
  const url = await fake.listen();
  const config = readLinearConfig(
    {
      LINEAR_CLIENT_ID: 'cid',
      LINEAR_CLIENT_SECRET: 'secret',
      LINEAR_API_URL: url,
      LINEAR_OAUTH_URL: url,
    },
    APP_URL,
  )!;
  const ledger = createMemoryLedger();
  const deps: WorkerDeps = {
    db: t.db,
    storage: fakeStorage,
    ai: createAi({
      completion: createFakeCompletion(),
      embeddings: createFakeEmbeddings(),
      ledger,
      models: { main: 'main', fast: 'fast' },
    }),
    logger: silentLogger,
    fetch: (async () => new Response(new Uint8Array(2048))) as unknown as typeof fetch,
    linear: { config, appUrl: APP_URL, sleep: async () => {} },
  };

  const db = t.db;
  const linear = fake;
  async function connect(values: Partial<typeof linearConnections.$inferInsert> = {}) {
    const key = config.encryptionKey;
    linear.state.refreshTokens.add('refresh-seed');
    await db.insert(linearConnections).values({
      workspaceId: seedIds.aux,
      linearOrgId: linear.state.organization.id,
      linearOrgName: linear.state.organization.name,
      accessTokenEnc: encryptSecret(fakeAccessToken(linear), key),
      refreshTokenEnc: encryptSecret('refresh-seed', key),
      tokenExpiresAt: options.tokenExpiresAt ?? new Date(Date.now() + 86_000_000),
      scopes: ['read', 'write'],
      ...values,
    });
  }
  if (options.connect !== false) await connect();

  const created: SubmissionIds[] = [];
  const app = createIngestApp({
    db,
    storage: fakeStorage,
    limiter: createMemoryRateLimiter(),
    config: {
      ...readIngestConfig({ IP_HASH_SECRET: 'test' }),
      ipRateLimitPerMinute: 10_000,
      projectRateLimitPerMinute: 10_000,
    },
    logger: silentLogger,
    onSubmissionCreated: (e) => {
      created.push({ submissionId: e.submissionId, workspaceId: e.workspaceId });
    },
  });
  let n = 0;
  /** A report through ingest and the AI pipeline, ready for Linear. */
  async function triaged(overrides: Partial<SubmissionPayloadInput> = {}) {
    n++;
    const body: SubmissionPayloadInput = {
      clientId: `linear_test_${n}_${Date.now()}`,
      text: 'Export to CSV does nothing on filtered reports',
      anonymousId: 'anon_linear_0001',
      user: { id: 'u_1', name: 'Ada Park', email: 'ada@northwind.test' },
      evidence: {
        env: { url: `${ORIGIN}/reports`, viewport: { width: 1440, height: 900 }, pixelRatio: 2 },
        console: [
          { level: 'error', message: 'TypeError: rows is undefined', at: new Date().toISOString() },
        ],
        trail: [{ kind: 'route_change', to: '/reports', at: new Date().toISOString() }],
      },
      ...overrides,
    };
    const res = await app.request('/v1/submissions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        'x-otto-key': SEED_PUBLIC_KEYS.auxWebsite,
        'x-forwarded-for': '203.0.113.9',
      },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(201);
    const ids = created.at(-1)!;
    await processSubmission(deps, ids, inlineStep);
    return ids;
  }

  return { db, deps, fake: linear, config, connect, triaged };
}

async function status(db: TestDb['db'], id: string) {
  const [row] = await db
    .select({ status: submissions.status })
    .from(submissions)
    .where(eq(submissions.id, id));
  return row?.status;
}

async function events(db: TestDb['db'], id: string) {
  return db
    .select({ kind: submissionEvents.kind, data: submissionEvents.data })
    .from(submissionEvents)
    .where(eq(submissionEvents.submissionId, id));
}

describe('sending reports to Linear', () => {
  it('creates an issue with labels, screenshot and a link back, then marks the report sent', async () => {
    const { db, deps, fake, triaged } = await setup();
    const ids = await triaged();
    await db
      .update(evidence)
      .set({ screenshotKey: 'shots/a.png' })
      .where(eq(evidence.submissionId, ids.submissionId));

    const result = await sendToLinear(deps, ids, inlineStep);
    expect(result).toEqual({ outcome: 'created', identifier: 'ENG-1' });

    const issue = fake.state.issues.get(linearIdFor('issue', ids.submissionId))!;
    expect(issue.title).toBe('Export to CSV does nothing on filtered reports');
    expect(issue.priority).toBe(2);
    expect(issue.description).toContain('![Screenshot](https://uploads.linear.app/fake/');
    expect(issue.description).toContain('Ada Park');
    expect(issue.description).not.toContain('ada@northwind.test');
    expect(issue.description).toContain(`${APP_URL}/workspaces/aux/reports/OT-`);
    const labels = issue.labelIds.map((id) => fake.state.labels.find((l) => l.id === id)?.name);
    expect(labels).toEqual(['Bug', 'source:feedback']);
    expect([...fake.state.uploads.values()][0]?.bytes).toBe(2048);
    expect(fake.state.attachments).toMatchObject([
      { issueId: issue.id, url: expect.stringContaining('/reports/OT-') },
    ]);

    expect(await status(db, ids.submissionId)).toBe('sent_to_linear');
    const [link] = await db
      .select()
      .from(linearLinks)
      .where(eq(linearLinks.submissionId, ids.submissionId));
    expect(link).toMatchObject({ kind: 'created', linearIdentifier: 'ENG-1', state: 'triage' });
    expect((await events(db, ids.submissionId)).at(-1)).toMatchObject({
      kind: 'linear_linked',
      data: { kind: 'created', identifier: 'ENG-1' },
    });
  });

  it('never makes a second issue when a send is retried', async () => {
    const { db, deps, fake, triaged } = await setup();
    const ids = await triaged();
    await sendToLinear(deps, ids, inlineStep);
    // As if the step failed after Linear made the issue, and ran again.
    await db
      .update(submissions)
      .set({ status: 'triaged' })
      .where(eq(submissions.id, ids.submissionId));
    await db.delete(linearLinks).where(eq(linearLinks.submissionId, ids.submissionId));
    expect(await sendToLinear(deps, ids, inlineStep)).toMatchObject({
      outcome: 'created',
      identifier: 'ENG-1',
    });
    expect(fake.state.issues.size).toBe(1);
    expect(fake.state.attachments).toHaveLength(1);
    // A report already sent is left alone.
    expect(await sendToLinear(deps, ids, inlineStep)).toEqual({ outcome: 'not_ready' });
  });

  it('adds a duplicate as a Customer Request on the first report’s issue', async () => {
    const { db, deps, fake, triaged } = await setup();
    const first = await triaged();
    await sendToLinear(deps, first, inlineStep);
    const second = await triaged();

    expect(await sendToLinear(deps, second, inlineStep)).toEqual({
      outcome: 'merged',
      identifier: 'ENG-1',
    });
    expect(fake.state.issues.size).toBe(1);
    expect(fake.state.customerRequests).toMatchObject([
      {
        issueId: linearIdFor('issue', first.submissionId),
        body: expect.stringContaining('via Otto'),
      },
    ]);
    expect(await status(db, second.submissionId)).toBe('merged');
    const [conn] = await db.select().from(linearConnections);
    expect(conn?.customerRequests).toBe(true);
  });

  it('falls back to a comment when the Linear plan has no Customer Requests', async () => {
    const { db, deps, fake, triaged } = await setup();
    fake.state.customerRequestsEnabled = false;
    const first = await triaged();
    await sendToLinear(deps, first, inlineStep);
    const second = await triaged();

    expect(await sendToLinear(deps, second, inlineStep)).toMatchObject({ outcome: 'merged' });
    expect(fake.state.comments).toMatchObject([
      { body: expect.stringMatching(/^Someone else sent this feedback through Otto/) },
    ]);
    const [conn] = await db.select().from(linearConnections);
    expect(conn?.customerRequests).toBe(false);
    const kinds = (await events(db, second.submissionId)).map((e) => e.data);
    expect(kinds.at(-1)).toMatchObject({ kind: 'merged', via: 'comment' });

    // Known now: the next merge goes straight to a comment.
    const third = await triaged();
    fake.state.calls.length = 0;
    await sendToLinear(deps, third, inlineStep);
    expect(fake.state.calls).not.toContain('OttoCustomerNeed');
  });

  it('labels a possible duplicate and links it as related to the closest issue', async () => {
    const { db, deps, fake, triaged } = await setup();
    const first = await triaged();
    await sendToLinear(deps, first, inlineStep);
    const second = await triaged({ text: 'Exporting filtered data to a spreadsheet hangs' });
    await db
      .update(aiResults)
      .set({ duplicateDecision: 'possible_duplicate', duplicateOfSubmissionId: first.submissionId })
      .where(eq(aiResults.submissionId, second.submissionId));

    expect(await sendToLinear(deps, second, inlineStep)).toMatchObject({
      outcome: 'created',
      identifier: 'ENG-2',
    });
    const issue = fake.state.issues.get(linearIdFor('issue', second.submissionId))!;
    const labels = issue.labelIds.map((id) => fake.state.labels.find((l) => l.id === id)?.name);
    expect(labels).toContain('possible-duplicate');
    expect(fake.state.relations).toMatchObject([
      { issueId: issue.id, relatedIssueId: linearIdFor('issue', first.submissionId) },
    ]);
    const [link] = await db
      .select()
      .from(linearLinks)
      .where(eq(linearLinks.submissionId, second.submissionId));
    expect(link?.kind).toBe('related');
  });

  it('sends a report the AI could not read, marked "needs triage"', async () => {
    const { db, deps, fake, triaged } = await setup();
    const ids = await triaged();
    await db.delete(aiResults).where(eq(aiResults.submissionId, ids.submissionId));
    await db
      .update(submissions)
      .set({ needsTriage: true, priority: 0 })
      .where(eq(submissions.id, ids.submissionId));
    await sendToLinear(deps, ids, inlineStep);
    const issue = fake.state.issues.get(linearIdFor('issue', ids.submissionId))!;
    expect(issue.title).toBe('Export to CSV does nothing on filtered reports');
    expect(issue.description).toContain('**Needs triage:**');
    expect(issue.priority).toBe(0);
  });

  it('leaves reports made before Linear was connected unless someone sends them', async () => {
    const { deps, connect, triaged, fake } = await setup({ connect: false });
    const ids = await triaged();
    expect(await sendToLinear(deps, ids, inlineStep)).toEqual({ outcome: 'not_connected' });
    await connect();
    expect(await sendToLinear(deps, ids, inlineStep)).toEqual({ outcome: 'before_connection' });
    expect(await sendToLinear(deps, ids, inlineStep, { manual: true })).toMatchObject({
      outcome: 'created',
    });
    expect(fake.state.issues.size).toBe(1);
  });

  it('picks the only team, and waits when there are several to choose from', async () => {
    const { db, deps, fake, triaged } = await setup();
    const ids = await triaged();
    fake.state.teams.push({ id: 'team-ops', key: 'OPS', name: 'Operations' });
    expect(await sendToLinear(deps, ids, inlineStep)).toEqual({ outcome: 'no_team' });
    expect((await events(db, ids.submissionId)).at(-1)).toMatchObject({ kind: 'linear_waiting' });
    expect(await status(db, ids.submissionId)).toBe('triaged');

    fake.state.teams.pop();
    await sendToLinear(deps, ids, inlineStep);
    const [project] = await db.select().from(projects).where(eq(projects.id, seedIds.auxWebsite));
    expect(project?.linearTeamId).toBe('team-eng');
  });

  it('uses the project’s team and target state', async () => {
    const { db, deps, fake, triaged } = await setup();
    fake.state.teams.push({ id: 'team-ops', key: 'OPS', name: 'Operations' });
    await db
      .update(projects)
      .set({ linearTeamId: 'team-ops', linearTargetStateId: 'state-backlog' })
      .where(eq(projects.id, seedIds.auxWebsite));
    const ids = await triaged();
    expect(await sendToLinear(deps, ids, inlineStep)).toMatchObject({ identifier: 'OPS-1' });
    expect(fake.state.issues.get(linearIdFor('issue', ids.submissionId))?.stateId).toBe(
      'state-backlog',
    );
  });

  it('refreshes an expiring token and stores the new one encrypted', async () => {
    const { db, deps, fake, triaged } = await setup({
      tokenExpiresAt: new Date(Date.now() + 60_000),
    });
    const ids = await triaged();
    expect(await sendToLinear(deps, ids, inlineStep)).toMatchObject({ outcome: 'created' });
    const [conn] = await db.select().from(linearConnections);
    expect(conn!.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 80_000_000);
    expect(conn!.accessTokenEnc).not.toMatch(/access-/);
    expect(fake.state.refreshTokens.has('refresh-seed')).toBe(false);
  });

  it('marks the connection broken when Linear rejects the token', async () => {
    const { db, deps, fake, triaged } = await setup();
    const ids = await triaged();
    fake.state.accessTokens.clear();
    expect(await sendToLinear(deps, ids, inlineStep)).toEqual({ outcome: 'not_connected' });
    const [conn] = await db.select().from(linearConnections);
    expect(conn).toMatchObject({ status: 'error', lastError: 'auth_failed' });
    expect(await status(db, ids.submissionId)).toBe('triaged');
  });

  it('marks the connection revoked when the refresh token no longer works', async () => {
    const { db, deps, fake, triaged } = await setup({
      tokenExpiresAt: new Date(Date.now() - 1000),
    });
    fake.state.refreshTokens.clear();
    const ids = await triaged();
    expect(await sendToLinear(deps, ids, inlineStep)).toEqual({ outcome: 'not_connected' });
    const [conn] = await db.select().from(linearConnections);
    expect(conn).toMatchObject({ status: 'revoked', lastError: 'refresh_failed' });
  });
});

describe('keeping up with Linear', () => {
  it('copies and embeds open issues, then follows state changes to linked reports', async () => {
    const { db, deps, fake, triaged } = await setup();
    const ids = await triaged();
    await sendToLinear(deps, ids, inlineStep);
    const issueId = linearIdFor('issue', ids.submissionId);

    expect(await syncWorkspace(deps, seedIds.aux)).toMatchObject({
      outcome: 'synced',
      issues: 1,
      embedded: 1,
    });
    const [copy] = await db
      .select()
      .from(linearIssues)
      .where(
        and(eq(linearIssues.workspaceId, seedIds.aux), eq(linearIssues.linearIssueId, issueId)),
      );
    expect(copy).toMatchObject({ identifier: 'ENG-1', stateType: 'triage' });
    expect(copy?.embedding).toHaveLength(1024);
    const [conn] = await db.select().from(linearConnections);
    expect(conn?.lastSyncedAt).toBeInstanceOf(Date);

    // Nothing changed: nothing fetched or embedded again.
    expect(await syncWorkspace(deps, seedIds.aux)).toMatchObject({ issues: 0, embedded: 0 });

    fake.update(issueId, { stateType: 'completed' });
    expect(await syncWorkspace(deps, seedIds.aux)).toMatchObject({ issues: 1, embedded: 0 });
    const [link] = await db
      .select()
      .from(linearLinks)
      .where(eq(linearLinks.submissionId, ids.submissionId));
    expect(link?.state).toBe('completed');
  });

  it('follows an issue marked as a duplicate in Linear to the canonical issue', async () => {
    const { db, deps, fake, triaged } = await setup();
    const ids = await triaged();
    await sendToLinear(deps, ids, inlineStep);
    await syncWorkspace(deps, seedIds.aux);
    fake.state.issues.set('canonical', {
      id: 'canonical',
      identifier: 'ENG-9',
      title: 'CSV export broken',
      description: '',
      teamId: 'team-eng',
      stateType: 'started',
      priority: 2,
      labelIds: [],
      updatedAt: new Date().toISOString(),
      duplicateOfId: null,
    });
    fake.update(linearIdFor('issue', ids.submissionId), {
      stateType: 'canceled',
      duplicateOfId: 'canonical',
    });

    expect(await syncWorkspace(deps, seedIds.aux)).toMatchObject({ moved: 1 });
    const links = await db
      .select()
      .from(linearLinks)
      .where(eq(linearLinks.submissionId, ids.submissionId));
    expect(links.map((l) => [l.linearIdentifier, l.state]).sort()).toEqual([
      ['ENG-1', 'canceled'],
      ['ENG-9', 'started'],
    ]);
    expect((await events(db, ids.submissionId)).at(-1)).toMatchObject({
      kind: 'linear_duplicate',
      data: { from: 'ENG-1', to: 'ENG-9' },
    });
  });

  it('redacts issue text before embedding it', async () => {
    const { deps, fake } = await setup();
    const calls: string[][] = [];
    const embed = deps.ai.embed.bind(deps.ai);
    deps.ai = {
      ...deps.ai,
      embed: (ctx, texts, type) => {
        calls.push(texts);
        return embed(ctx, texts, type);
      },
    };
    fake.state.issues.set('i-pii', {
      id: 'i-pii',
      identifier: 'ENG-5',
      title: 'Customer jane.doe@example.com cannot log in',
      description: 'Call her on +27 82 555 0199',
      teamId: 'team-eng',
      stateType: 'backlog',
      priority: 0,
      labelIds: [],
      updatedAt: new Date().toISOString(),
      duplicateOfId: null,
    });
    await syncWorkspace(deps, seedIds.aux);
    expect(calls.flat().join(' ')).not.toMatch(/jane\.doe|555 0199/);
    expect(calls.flat().join(' ')).toContain('[email]');
  });

  it('marks issues deleted in Linear as canceled during the nightly check', async () => {
    const { db, deps, fake, triaged } = await setup();
    const ids = await triaged();
    await sendToLinear(deps, ids, inlineStep);
    fake.state.issues.clear();
    expect(await reconcileWorkspace(deps, seedIds.aux)).toMatchObject({
      outcome: 'synced',
      issues: 0,
    });
    const [link] = await db
      .select()
      .from(linearLinks)
      .where(eq(linearLinks.submissionId, ids.submissionId));
    expect(link?.state).toBe('canceled');
  });

  it('keeps each workspace’s copy separate', async () => {
    const { db, deps } = await setup();
    await syncWorkspace(deps, seedIds.demo);
    const demo = await db
      .select()
      .from(linearIssues)
      .where(eq(linearIssues.workspaceId, seedIds.demo));
    expect(demo).toEqual([]);
  });
});
