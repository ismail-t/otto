import {
  type Ai,
  createAi,
  createFakeCompletion,
  createFakeEmbeddings,
  createMemoryLedger,
  embeddingText,
  fakeVector,
} from '@otto/ai';
import {
  aiResults,
  evidence,
  linearIssues,
  submissionEvents,
  submissions,
  workspaces,
} from '@otto/db';
import { SEED_PUBLIC_KEYS, seed, seedIds } from '@otto/db/seed';
import { createTestDb, type TestDb } from '@otto/db/testing';
import {
  createIngestApp,
  createMemoryRateLimiter,
  readIngestConfig,
  silentLogger,
} from '@otto/ingest';
import type { Storage } from '@otto/storage';
import type { SubmissionPayloadInput } from '@otto/types/schemas';
import { asc, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkerDeps } from '../src/deps';
import { inlineStep } from '../src/deps';
import { findStuckSubmissions } from '../src/inngest';
import type { SubmissionIds } from '../src/load';
import { processSubmission } from '../src/pipeline';

const ORIGIN = 'http://localhost:5173';
const at = (secondsAgo = 0) => new Date(Date.now() - secondsAgo * 1000).toISOString();

const fakeStorage: Storage = {
  presignPut: async () => {
    throw new Error('not used');
  },
  presignGet: async (key) => ({
    url: `https://storage.test/${key}`,
    method: 'GET',
    headers: {},
    expiresAt: new Date(),
  }),
} as Storage;

let t: TestDb | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function setup(options: { ai?: (ledger: ReturnType<typeof createMemoryLedger>) => Ai } = {}) {
  t = await createTestDb();
  await seed(t.db);
  const created: SubmissionIds[] = [];
  const app = createIngestApp({
    db: t.db,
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
  const ledger = createMemoryLedger();
  const fake = createFakeCompletion();
  const ai =
    options.ai?.(ledger) ??
    createAi({
      completion: fake,
      embeddings: createFakeEmbeddings(),
      ledger,
      models: { main: 'main', fast: 'fast' },
    });
  const fetched: string[] = [];
  const deps: WorkerDeps = {
    db: t.db,
    storage: fakeStorage,
    ai,
    logger: silentLogger,
    fetch: (async (url: string) => {
      fetched.push(url);
      return new Response(new Uint8Array([1, 2, 3]));
    }) as unknown as typeof fetch,
  };

  let n = 0;
  async function submit(
    overrides: Partial<SubmissionPayloadInput> = {},
    key = SEED_PUBLIC_KEYS.auxWebsite,
  ) {
    n += 1;
    const body: SubmissionPayloadInput = {
      clientId: `worker_test_${n}_${Date.now()}`,
      text: 'Export to CSV does nothing on filtered reports',
      anonymousId: 'anon_worker_0001',
      evidence: {
        env: {
          url: `${ORIGIN}/reports`,
          viewport: { width: 1440, height: 900 },
          pixelRatio: 2,
          browser: 'Chrome',
        },
        console: [{ level: 'error', message: 'TypeError: rows is undefined', at: at(5) }],
        network: [{ method: 'POST', url: '/api/export', status: 500, durationMs: 120, at: at(5) }],
        trail: [
          { kind: 'route_change', to: '/reports', at: at(30) },
          { kind: 'click', selector: '#export', text: 'Export CSV', at: at(10) },
        ],
      },
      ...overrides,
    };
    const res = await app.request('/v1/submissions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        'x-otto-key': key,
        'x-forwarded-for': '203.0.113.9',
      },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(201);
    return created.at(-1)!;
  }

  return { db: t.db, deps, ledger, fake, fetched, submit };
}

async function submission(db: TestDb['db'], id: string) {
  const [row] = await db.select().from(submissions).where(eq(submissions.id, id));
  return row!;
}

async function result(db: TestDb['db'], id: string) {
  const [row] = await db.select().from(aiResults).where(eq(aiResults.submissionId, id));
  return row;
}

describe('processSubmission', () => {
  it('screens, understands, deduplicates and prioritises a report', async () => {
    const { db, deps, ledger, submit } = await setup();
    const ids = await submit();
    const outcome = await processSubmission(deps, ids, inlineStep);
    expect(outcome).toMatchObject({ outcome: 'triaged', decision: 'new' });

    const s = await submission(db, ids.submissionId);
    expect(s).toMatchObject({
      status: 'triaged',
      type: 'bug',
      typeSource: 'ai',
      needsTriage: false,
      priority: 2,
    });
    expect(s.processedAt).toBeInstanceOf(Date);

    const r = await result(db, ids.submissionId);
    expect(r).toMatchObject({
      title: 'Export to CSV does nothing on filtered reports',
      severity: 'high',
      isCurrent: true,
    });
    expect(r?.embedding).toHaveLength(1024);
    // Every step cites a trail action or the reporter's words.
    for (const step of r!.reproSteps) {
      if (step.source.kind === 'trail') expect(step.source.index).toBeLessThan(2);
      else expect('Export to CSV does nothing on filtered reports').toContain(step.source.quote);
    }

    const events = await db
      .select({ kind: submissionEvents.kind })
      .from(submissionEvents)
      .where(eq(submissionEvents.submissionId, ids.submissionId))
      .orderBy(asc(submissionEvents.createdAt));
    expect(events.map((e) => e.kind)).toEqual(['created', 'screened', 'ai_result', 'triaged']);
    expect(ledger.calls.map((c) => c.task)).toEqual(['screen', 'understand', 'embed']);
    expect(
      ledger.calls.every(
        (c) => c.workspaceId === seedIds.aux && c.submissionId === ids.submissionId,
      ),
    ).toBe(true);
  });

  it('never sends the reporter’s identity or unredacted personal data to a model', async () => {
    const { deps, fake, ledger, submit } = await setup();
    const ids = await submit({
      text: 'Invoice page crashes. Email me at jane.doe@example.com or call +27 82 555 0199',
      user: {
        id: 'user_42',
        name: 'Jane Doe',
        email: 'jane.doe@example.com',
        traits: { role: 'Owner Jane' },
      },
      account: { id: 'acc_1', name: 'Doe Holdings', plan: 'pro', mrrCents: 5000 },
    });
    await processSubmission(deps, ids, inlineStep);
    const sent = JSON.stringify(fake.requests.map((r) => r.content)) + JSON.stringify(ledger.calls);
    for (const secret of [
      'jane.doe@example.com',
      'Jane Doe',
      'Owner Jane',
      'Doe Holdings',
      '555 0199',
      'user_42',
    ]) {
      expect(sent).not.toContain(secret);
    }
    expect(sent).toContain('[email]');
    expect(sent).toContain('<account_plan>pro</account_plan>');
  });

  it('gives the follow-up answers to the write-up, redacted [P-07]', async () => {
    const { deps, fake, submit } = await setup();
    const ids = await submit({
      text: "It's broken",
      followups: [
        { question: 'What were you trying to do?', answer: 'Export the list, mail jo@example.com' },
      ],
    });
    await processSubmission(deps, ids, inlineStep);
    const understand = fake.requests.find((r) => r.task === 'understand');
    const text = JSON.stringify(understand?.content);
    expect(text).toContain('<followup_answers>');
    expect(text).toContain('Export the list');
    expect(text).not.toContain('jo@example.com');
  });

  it('ignores a test report, with the reason, and makes no understanding call', async () => {
    const { db, deps, ledger, submit } = await setup();
    const ids = await submit({ text: '[smoke test] please ignore' });
    expect(await processSubmission(deps, ids, inlineStep)).toMatchObject({ outcome: 'ignored' });
    expect(await submission(db, ids.submissionId)).toMatchObject({
      status: 'ignored',
      screenReason: 'test',
    });
    expect(await result(db, ids.submissionId)).toBeUndefined();
    expect(ledger.calls.map((c) => c.task)).toEqual(['screen']);
  });

  it('keeps the reporter’s chosen type and sends the masked screenshot to the model', async () => {
    const { db, deps, fake, fetched, submit } = await setup();
    const ids = await submit({ type: 'idea', text: 'Please add an export to Excel option' });
    await db
      .update(evidence)
      .set({ screenshotKey: `${seedIds.aux}/${seedIds.auxWebsite}/uploads/shot.png` })
      .where(eq(evidence.submissionId, ids.submissionId));
    await processSubmission(deps, ids, inlineStep);
    expect(await submission(db, ids.submissionId)).toMatchObject({
      type: 'idea',
      typeSource: 'user',
    });
    expect(fetched).toEqual([
      `https://storage.test/${seedIds.aux}/${seedIds.auxWebsite}/uploads/shot.png`,
    ]);
    const understandReq = fake.requests.find((r) => r.task === 'understand')!;
    expect(understandReq.content[0]).toEqual({
      type: 'image',
      mediaType: 'image/png',
      base64: 'AQID',
    });
    // Screening never gets the image.
    expect(
      fake.requests.find((r) => r.task === 'screen')!.content.some((b) => b.type === 'image'),
    ).toBe(false);
  });

  it('merges a second report of the same problem and raises priority with enough reports', async () => {
    const { db, deps, submit } = await setup();
    await db
      .update(workspaces)
      .set({ settings: { priority: { manyReports: 3 } } })
      .where(eq(workspaces.id, seedIds.aux));
    const first = await submit();
    await processSubmission(deps, first, inlineStep);
    const second = await submit();
    expect(await processSubmission(deps, second, inlineStep)).toMatchObject({ decision: 'merge' });
    expect(await result(db, second.submissionId)).toMatchObject({
      duplicateDecision: 'merge',
      duplicateOfSubmissionId: first.submissionId,
      duplicateVerdict: 'same',
    });
    expect((await submission(db, second.submissionId)).priority).toBe(2); // 2 reports: no raise yet

    const third = await submit();
    await processSubmission(deps, third, inlineStep);
    // Merges into the first report (merged reports are never candidates), and 3 reports raise high → urgent.
    expect(await result(db, third.submissionId)).toMatchObject({
      duplicateOfSubmissionId: first.submissionId,
    });
    expect((await submission(db, third.submissionId)).priority).toBe(1);

    const other = await submit({
      text: 'Please add dark mode to the settings page',
      evidence: {
        env: { url: `${ORIGIN}/settings`, viewport: { width: 800, height: 600 }, pixelRatio: 1 },
        console: [],
        network: [],
        trail: [],
      },
    });
    expect(await processSubmission(deps, other, inlineStep)).toMatchObject({ decision: 'new' });
  });

  it('never matches reports from another workspace', async () => {
    const { deps, submit } = await setup();
    const aux = await submit();
    await processSubmission(deps, aux, inlineStep);
    const demo = await submit({}, SEED_PUBLIC_KEYS.demoApp);
    expect(await processSubmission(deps, demo, inlineStep)).toMatchObject({ decision: 'new' });
  });

  it('merges into an open Linear issue and counts its Customer Requests', async () => {
    const { db, deps, submit } = await setup();
    const title = 'Export to CSV does nothing on filtered reports';
    await db.insert(linearIssues).values({
      workspaceId: seedIds.aux,
      linearIssueId: 'lin_123',
      identifier: 'AUX-12',
      teamId: 'team_1',
      title,
      descriptionExcerpt: title,
      stateType: 'triage',
      url: 'https://linear.app/aux/issue/AUX-12',
      customerNeedCount: 6,
      embedding: fakeVector(embeddingText({ title, summary: title })),
    });
    const ids = await submit();
    expect(await processSubmission(deps, ids, inlineStep)).toMatchObject({
      decision: 'merge',
      priority: 1,
    });
    expect(await result(db, ids.submissionId)).toMatchObject({
      duplicateOfLinearIssueId: 'lin_123',
      duplicateOfSubmissionId: null,
    });
  });

  it('follows the person\'s answer to "Others reported this too"', async () => {
    const { db, deps, submit } = await setup();
    const title = 'Export to CSV does nothing on filtered reports';
    const issue = async (linearIssueId: string, embedding: number[] | null) => {
      const [row] = await db
        .insert(linearIssues)
        .values({
          workspaceId: seedIds.aux,
          linearIssueId,
          identifier: linearIssueId.toUpperCase(),
          teamId: 'team_1',
          title,
          descriptionExcerpt: title,
          stateType: 'started',
          url: `https://linear.app/aux/issue/${linearIssueId}`,
          embedding,
        })
        .returning({ id: linearIssues.id });
      return row!.id;
    };
    // "Yes, that's it": joins the issue they picked, even with nothing similar.
    const picked = await issue('lin_picked', null);
    const yes = await submit({ knownIssue: { id: picked, same: true } });
    expect(await processSubmission(deps, yes, inlineStep)).toMatchObject({ decision: 'merge' });
    expect(await result(db, yes.submissionId)).toMatchObject({
      duplicateOfLinearIssueId: 'lin_picked',
      duplicateVerdict: 'same',
    });

    // "No, it's different": never merged into it, even when it's a perfect match.
    const near = await issue('lin_near', fakeVector(embeddingText({ title, summary: title })));
    const no = await submit({ knownIssue: { id: near, same: false } });
    await processSubmission(deps, no, inlineStep);
    expect((await result(db, no.submissionId))?.duplicateOfLinearIssueId).not.toBe('lin_near');
  });

  it('marks the report "needs triage" when the workspace is over budget, and still finishes it', async () => {
    const { db, deps, submit } = await setup({
      ai: () =>
        createAi({
          completion: createFakeCompletion(),
          embeddings: createFakeEmbeddings(),
          ledger: createMemoryLedger(0),
          models: { main: 'main', fast: 'fast' },
        }),
    });
    const ids = await submit();
    expect(await processSubmission(deps, ids, inlineStep)).toMatchObject({
      outcome: 'needs_triage',
    });
    expect(await submission(db, ids.submissionId)).toMatchObject({
      status: 'triaged',
      needsTriage: true,
      priority: 0,
    });
  });

  it('processes a report only once, even when the event arrives twice', async () => {
    const { deps, ledger, submit } = await setup();
    const ids = await submit();
    await processSubmission(deps, ids, inlineStep);
    expect(await processSubmission(deps, ids, inlineStep)).toEqual({
      next: 'done',
      outcome: 'skipped',
    });
    expect(ledger.calls).toHaveLength(3);
  });
});

describe('findStuckSubmissions', () => {
  it('finds reports still new after five minutes', async () => {
    const { db, submit } = await setup();
    const fresh = await submit();
    const old = await submit();
    await db
      .update(submissions)
      .set({ createdAt: new Date(Date.now() - 10 * 60_000) })
      .where(eq(submissions.id, old.submissionId));
    const stuck = await findStuckSubmissions(db, new Date());
    // The seed data has old `new` reports too.
    expect(stuck).toContainEqual({ submissionId: old.submissionId, workspaceId: seedIds.aux });
    expect(stuck.map((s) => s.submissionId)).not.toContain(fresh.submissionId);
  });
});
