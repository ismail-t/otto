import { submissions } from '@otto/db';
import { seedIds } from '@otto/db/seed';
import type { FollowupAsk, FollowupRequest, KnownIssueMatch, WidgetConfig } from '@otto/types';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { FollowupArgs } from '../src/app';
import { readIngestConfig } from '../src/config';
import { KEY, ORIGIN, payload, post, setup } from './setup';

const draft = (text = "It's broken, email me at jo@example.com"): FollowupRequest => ({
  text,
  evidence: {
    env: {
      url: `${ORIGIN}/settings?token=abc123`,
      viewport: { width: 1440, height: 900 },
      pixelRatio: 2,
    },
  },
});

const ASK: FollowupAsk = {
  question: 'You clicked "Export CSV". Did a file download?',
  choices: ['Yes', 'No', 'Not sure'],
};

function recorder(ask: FollowupAsk | null = ASK, match: KnownIssueMatch | null = null) {
  const calls: FollowupArgs[] = [];
  return {
    calls,
    followup: async (args: FollowupArgs) => {
      calls.push(args);
      return { ask, match };
    },
  };
}

describe('POST /v1/followups [P-07]', () => {
  it('returns the question for a draft, redacted before the AI sees it', async () => {
    const r = recorder();
    const s = await setup({ followup: r.followup });
    const res = await post(s.app, '/v1/followups', draft());
    expect(res.status).toBe(200);
    // `questions` stays for widgets loaded before the change.
    expect(await res.json()).toEqual({ questions: [ASK.question], ask: ASK });
    expect(r.calls).toHaveLength(1);
    const call = r.calls[0];
    expect(call?.workspaceId).toBe(seedIds.aux);
    expect(call?.projectId).toBe(seedIds.auxWebsite);
    expect(call?.draft.text).not.toContain('jo@example.com');
    expect(JSON.stringify(call?.draft)).not.toContain('abc123');
  });

  it('returns an open issue that looks the same, with its public description only', async () => {
    const match = {
      id: '0193e000-0000-7000-8000-00000000abcd',
      title: 'Export fails on big reports',
    };
    const s = await setup(recorder(null, match));
    expect(await (await post(s.app, '/v1/followups', draft())).json()).toEqual({
      questions: [],
      match,
    });
  });

  it('tells the widget follow-ups are on', async () => {
    const s = await setup(recorder());
    const config = (await (
      await s.app.request(`/v1/config?key=${KEY}`, { headers: { origin: ORIGIN } })
    ).json()) as WidgetConfig;
    expect(config.followups).toBe(true);
  });

  it('gives no questions when the check fails or is too slow', async () => {
    const failing = await setup({
      followup: async () => {
        throw new Error('model down');
      },
    });
    expect(await (await post(failing.app, '/v1/followups', draft())).json()).toEqual({
      questions: [],
    });

    const slow = await setup({
      config: { ...readIngestConfig({ IP_HASH_SECRET: 'test' }), followupTimeoutMs: 20 },
      followup: () =>
        new Promise((resolve) => setTimeout(() => resolve({ ask: ASK, match: null }), 500)),
    });
    expect(await (await post(slow.app, '/v1/followups', draft())).json()).toEqual({
      questions: [],
    });
  });

  it('checks the key, the origin and the body', async () => {
    const s = await setup(recorder());
    expect((await post(s.app, '/v1/followups', draft(), { 'x-otto-key': undefined })).status).toBe(
      401,
    );
    expect(
      (await post(s.app, '/v1/followups', draft(), { origin: 'https://evil.example' })).status,
    ).toBe(403);
    expect((await post(s.app, '/v1/followups', { text: '' })).status).toBe(400);
  });

  it('is rate limited per visitor', async () => {
    const s = await setup({
      ...recorder(),
      config: { ...readIngestConfig({ IP_HASH_SECRET: 'test' }), followupIpRateLimitPerMinute: 2 },
    });
    expect((await post(s.app, '/v1/followups', draft())).status).toBe(200);
    expect((await post(s.app, '/v1/followups', draft())).status).toBe(200);
    expect((await post(s.app, '/v1/followups', draft())).status).toBe(429);
  });
});

describe('POST /v1/submissions with follow-ups', () => {
  it('stores the questions and the answers, redacted', async () => {
    const s = await setup();
    const res = await post(
      s.app,
      '/v1/submissions',
      payload({
        followups: [
          { question: 'What were you trying to do?', answer: 'Call me on 082 555 1234' },
          { question: 'What did you expect?' },
        ],
      }),
    );
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const [row] = await s.db
      .select({ followups: submissions.followups })
      .from(submissions)
      .where(eq(submissions.id, id));
    expect(row?.followups).toHaveLength(2);
    expect(row?.followups[0]?.question).toBe('What were you trying to do?');
    expect(row?.followups[0]?.answer).not.toContain('555 1234');
    expect(row?.followups[1]).toEqual({ question: 'What did you expect?' });
  });

  it('stores the answer to "Others reported this too"', async () => {
    const s = await setup();
    const knownIssue = { id: '0193e000-0000-7000-8000-00000000abcd', same: true };
    const res = await post(s.app, '/v1/submissions', payload({ knownIssue }));
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const [row] = await s.db
      .select({ id: submissions.knownIssueId, same: submissions.knownIssueSame })
      .from(submissions)
      .where(eq(submissions.id, id));
    expect(row).toEqual(knownIssue);
    expect(
      (await post(s.app, '/v1/submissions', payload({ knownIssue: { id: 'nope', same: true } })))
        .status,
    ).toBe(400);
  });

  it('accepts at most two follow-ups', async () => {
    const s = await setup();
    const three = [1, 2, 3].map((n) => ({ question: `Question ${n}?` }));
    expect((await post(s.app, '/v1/submissions', payload({ followups: three }))).status).toBe(400);
  });
});
