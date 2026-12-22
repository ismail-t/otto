import { createAi, createFakeCompletion, createFakeEmbeddings, createMemoryLedger } from '@otto/ai';
import { frictionIssues, frictionSignals, linearConnections, projects } from '@otto/db';
import { seed, seedIds } from '@otto/db/seed';
import { createTestDb, type TestDb } from '@otto/db/testing';
import { silentLogger } from '@otto/ingest';
import { encryptSecret, frictionDescription, frictionTitle, readLinearConfig } from '@otto/linear';
import { createFakeLinear, type FakeLinear, fakeAccessToken } from '@otto/linear/testing';
import type { Storage } from '@otto/storage';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkerDeps } from '../src/deps';
import { reportFriction } from '../src/friction';

const DAY_MS = 86_400_000;
const day = (d: Date) => d.toISOString().slice(0, 10);

let t: TestDb | undefined;
let fake: FakeLinear | undefined;
afterEach(async () => {
  await t?.close();
  await fake?.close();
  t = undefined;
  fake = undefined;
});

/** The seed has 14 rage clicks on Export (/reports) and 3 failed saves today. */
async function setup(options: { connectedAt?: Date } = {}) {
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
    'https://otto.test',
  )!;
  let now = new Date();
  const deps: WorkerDeps = {
    db: t.db,
    storage: {} as Storage,
    ai: createAi({
      completion: createFakeCompletion(),
      embeddings: createFakeEmbeddings(),
      ledger: createMemoryLedger(),
      models: { main: 'main', fast: 'fast' },
    }),
    logger: silentLogger,
    now: () => now,
    linear: { config, appUrl: 'https://otto.test', sleep: async () => {} },
  };
  await t.db.insert(linearConnections).values({
    workspaceId: seedIds.aux,
    linearOrgId: fake.state.organization.id,
    linearOrgName: fake.state.organization.name,
    accessTokenEnc: encryptSecret(fakeAccessToken(fake), config.encryptionKey),
    tokenExpiresAt: new Date(Date.now() + 86_000_000),
    scopes: ['read', 'write'],
    createdAt: options.connectedAt ?? new Date(Date.now() - 30 * DAY_MS),
  });
  const db = t.db;
  const linear = fake;
  return {
    db,
    linear,
    deps,
    run: () => reportFriction(deps, seedIds.aux),
    later: (days: number) => {
      now = new Date(now.getTime() + days * DAY_MS);
    },
    /** Adds signals on a day, relative to the test's "now". */
    signal: (values: Partial<typeof frictionSignals.$inferInsert> & { daysAgo?: number }) => {
      const { daysAgo = 0, ...rest } = values;
      return db.insert(frictionSignals).values({
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        kind: 'rage_click',
        url: 'aux.test/reports',
        selector: 'button#export',
        count: 1,
        day: day(new Date(now.getTime() - daysAgo * DAY_MS)),
        ...rest,
      });
    },
  };
}

describe('friction to Linear [P-01]', () => {
  it('makes one issue for a hotspot over the threshold, in the only team, with no personal data', async () => {
    const s = await setup();
    const result = await s.run();
    expect(result).toEqual({ outcome: 'done', created: 1, commented: 0, noTeam: 0 });

    const issues = [...s.linear.state.issues.values()];
    expect(issues).toHaveLength(1); // The 3 failed saves are under the threshold.
    const [issue] = issues;
    expect(issue?.title).toBe('People keep clicking button[data-testid="export"] on /reports');
    expect(issue?.teamId).toBe('team-eng');
    expect(issue?.priority).toBe(4); // 14: low.
    expect(issue?.description).toContain('**14 times** in the last 7 days');
    const label = s.linear.state.labels.find((l) => l.name === 'friction');
    expect(issue?.labelIds).toEqual([label?.id]);

    const [row] = await s.db.select().from(frictionIssues);
    expect(row).toMatchObject({ linearIssueId: issue?.id, generation: 1, lastCount: 14 });

    // The next day: nothing new, no comment yet (at most once a week).
    s.later(1);
    expect(await s.run()).toMatchObject({ created: 0, commented: 0 });
    expect(s.linear.state.issues.size).toBe(1);
  });

  it('comments once a week while it keeps happening, never twice for the same day', async () => {
    const s = await setup();
    await s.run();
    s.later(7);
    await s.signal({ selector: 'button[data-testid="export"]', url: '/reports', count: 30 });
    expect(await s.run()).toMatchObject({ created: 0, commented: 1 });
    expect(await s.run()).toMatchObject({ created: 0, commented: 0 });
    expect(s.linear.state.comments).toHaveLength(1);
    expect(s.linear.state.comments[0]?.body).toBe(
      'Still happening: **30 times** in the last 7 days (up from 14 when Otto last checked).',
    );
  });

  it('makes a new issue, linked to the old one, when it comes back after being closed', async () => {
    const s = await setup();
    await s.run();
    const [first] = [...s.linear.state.issues.values()];
    s.linear.update(first?.id ?? '', { stateType: 'completed' });

    expect(await s.run()).toMatchObject({ created: 1 });
    const second = [...s.linear.state.issues.values()].find((i) => i.id !== first?.id);
    expect(second?.description).toContain(`This came back after ${first?.identifier} was closed.`);
    expect(s.linear.state.relations).toEqual([
      expect.objectContaining({ issueId: second?.id, relatedIssueId: first?.id }),
    ]);
    const [row] = await s.db.select().from(frictionIssues);
    expect(row).toMatchObject({ generation: 2, linearIssueId: second?.id });
  });

  it('groups repeated errors by message, and counts only the last 7 days since connecting', async () => {
    const s = await setup({ connectedAt: new Date(Date.now() - 2 * DAY_MS) });
    const err = (error: string, count: number, daysAgo: number) =>
      s.signal({
        kind: 'repeated_error',
        url: 'aux.test/billing',
        selector: '',
        error,
        count,
        daysAgo,
      });
    await err('TypeError: rows is undefined', 6, 0);
    await err('TypeError: rows is undefined', 5, 1);
    await err('TypeError: rows is undefined', 50, 5); // Before Linear was connected.
    await err('Network error', 9, 0); // Under the threshold.

    await s.run();
    const titles = [...s.linear.state.issues.values()].map((i) => i.title);
    expect(titles).toContain('Repeated error on /billing: TypeError: rows is undefined');
    expect(titles.some((t) => t.includes('Network error'))).toBe(false);
    const rows = await s.db
      .select({ lastCount: frictionIssues.lastCount })
      .from(frictionIssues)
      .where(eq(frictionIssues.kind, 'repeated_error'));
    expect(rows).toEqual([{ lastCount: 11 }]);
  });

  it('waits when the project has no team and Linear has several', async () => {
    const s = await setup();
    s.linear.state.teams.push({ id: 'team-design', key: 'DES', name: 'Design' });
    expect(await s.run()).toMatchObject({ created: 0, noTeam: 1 });
    await s.db
      .update(projects)
      .set({ linearTeamId: 'team-design' })
      .where(eq(projects.id, seedIds.auxWebsite));
    expect(await s.run()).toMatchObject({ created: 1, noTeam: 0 });
    expect([...s.linear.state.issues.values()][0]?.teamId).toBe('team-design');
  });

  it('does nothing without a Linear connection', async () => {
    const s = await setup();
    await s.db.delete(linearConnections);
    expect(await s.run()).toMatchObject({ outcome: 'not_connected', created: 0 });
  });
});

describe('friction issue text', () => {
  const hotspot = {
    kind: 'failed_request_after_action' as const,
    url: 'app.test/settings/billing',
    selector: 'form#billing button',
    error: '',
    count: 12,
    days: [{ day: '2026-12-20', count: 12 }],
    projectName: 'Client app',
    prompts: { shown: 3, answered: 1, dismissed: 2, muted: 0 },
  };

  it('says what happened, where, how often, and how people answered', () => {
    expect(frictionTitle(hotspot)).toBe('Clicking form#billing button fails on /settings/billing');
    const text = frictionDescription(hotspot);
    expect(text).toContain('**app.test/settings/billing**');
    expect(text).toContain('| Element | `form#billing button` |');
    expect(text).toContain('**By day:** 20 Dec: 12');
    expect(text).toContain('shown 3 times; 1 sent feedback, 2 closed it.');
    expect(text).toContain('not from feedback anyone sent');
  });
});
