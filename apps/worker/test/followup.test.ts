import { createAi, createFakeCompletion, createFakeEmbeddings, createMemoryLedger } from '@otto/ai';
import { aiResults, linearIssues, linearLinks, submissions } from '@otto/db';
import { seed, seedIds } from '@otto/db/seed';
import { createTestDb, type TestDb } from '@otto/db/testing';
import type { FollowupRequest } from '@otto/types';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { checkDraft, draftReport } from '../src/followup';

const fakeAi = () => {
  const ledger = createMemoryLedger();
  const fake = createFakeCompletion();
  return {
    ledger,
    fake,
    ai: createAi({
      completion: fake,
      embeddings: createFakeEmbeddings(),
      ledger,
      models: { main: 'main', fast: 'fast' },
    }),
  };
};

const draft = (text: string): FollowupRequest => ({
  text,
  type: 'bug',
  evidence: {
    env: {
      url: 'https://app.example.test/billing?email=jo@example.com',
      viewport: { width: 1280, height: 800 },
      pixelRatio: 1,
      browser: 'Firefox',
    },
    console: [],
    network: [],
    trail: [],
  },
});

describe('draft follow-ups [P-07]', () => {
  it('redacts the draft again before it reaches a model', () => {
    const r = draftReport(draft('Broken, call 082 555 1234'), new Date('2026-12-22T10:00:00Z'));
    expect(r.text).not.toContain('555 1234');
    expect(r.url).not.toContain('jo@example.com');
    expect(r.reporterType).toBe('bug');
    expect(r.env?.browser).toBe('Firefox');
    expect(r.submittedAt).toBe('2026-12-22T10:00:00.000Z');
  });

  it('asks about vague drafts and not about clear ones', async () => {
    t = await createTestDb();
    await seed(t.db);
    const { ai, ledger, fake } = fakeAi();
    const args = (text: string) => ({
      workspaceId: seedIds.aux,
      projectId: seedIds.auxWebsite,
      draft: draft(text),
    });
    expect((await checkDraft({ ai, db: t.db }, args("It's broken"))).ask?.question).toBe(
      'What were you trying to do?',
    );
    expect(
      (
        await checkDraft(
          { ai, db: t.db },
          args('The invoice total ignores the discount code on the billing page'),
        )
      ).ask,
    ).toBeNull();
    expect(ledger.calls.filter((c) => c.task === 'followup')).toHaveLength(2);
    expect(JSON.stringify(fake.requests)).not.toContain('jo@example.com');
  });
});

let t: TestDb | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('"Others reported this too"', () => {
  const TEXT = 'The export button does nothing on big reports';

  /** An open issue that this project's feedback was sent to, with a public description. */
  async function withIssue(
    state: 'started' | 'completed' = 'started',
    projectId = seedIds.auxWebsite,
  ) {
    t = await createTestDb();
    await seed(t.db);
    const { ai } = fakeAi();
    const embedded = await ai.embed({ workspaceId: seedIds.aux }, [TEXT], 'document');
    if (!embedded.ok) throw new Error('embed failed');
    const [sub] = await t.db
      .select({ id: submissions.id })
      .from(submissions)
      .innerJoin(
        aiResults,
        and(eq(aiResults.submissionId, submissions.id), eq(aiResults.isCurrent, true)),
      )
      .where(and(eq(submissions.workspaceId, seedIds.aux), eq(submissions.projectId, projectId)))
      .limit(1);
    if (!sub) throw new Error('no seeded submission');
    await t.db
      .update(aiResults)
      .set({ publicTitle: 'Export does nothing on big reports' })
      .where(eq(aiResults.submissionId, sub.id));
    const [issue] = await t.db
      .insert(linearIssues)
      .values({
        workspaceId: seedIds.aux,
        linearIssueId: 'lin_known_1',
        identifier: 'AUX-900',
        teamId: 'lin_team_seed_web',
        title: 'Export to CSV fails for Acme on reports over 10,000 rows',
        descriptionExcerpt: 'Acme Ltd cannot export',
        stateType: state,
        url: 'https://linear.app/aux/issue/AUX-900',
        embedding: embedded.vectors[0],
        embeddingModel: embedded.model,
      })
      .returning({ id: linearIssues.id });
    await t.db.insert(linearLinks).values({
      workspaceId: seedIds.aux,
      submissionId: sub.id,
      linearIssueId: 'lin_known_1',
      linearIdentifier: 'AUX-900',
      kind: 'created',
    });
    return { ai, issueId: issue?.id };
  }

  const check = (
    ai: ReturnType<typeof fakeAi>['ai'],
    text = TEXT,
    projectId = seedIds.auxWebsite,
  ) => checkDraft({ ai, db: t!.db }, { workspaceId: seedIds.aux, projectId, draft: draft(text) });

  it('offers an open issue with its public description, never the Linear title', async () => {
    const { ai, issueId } = await withIssue();
    const result = await check(ai);
    expect(result.match).toEqual({ id: issueId, title: 'Export does nothing on big reports' });
    expect(JSON.stringify(result)).not.toContain('Acme');
  });

  it('offers nothing for a different problem, a closed issue or another project', async () => {
    const { ai } = await withIssue();
    expect((await check(ai, 'Please add a dark mode')).match).toBeNull();
    const other = await check(ai, TEXT, seedIds.auxWebsite.replace(/.$/, '9'));
    expect(other.match).toBeNull();
    await t?.close();
    const closed = await withIssue('completed');
    expect((await check(closed.ai)).match).toBeNull();
  });
});
