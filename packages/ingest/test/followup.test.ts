import { projects, submissions } from '@otto/db';
import { seedIds } from '@otto/db/seed';
import type { FollowupRequest, WidgetConfig } from '@otto/types';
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

function recorder(questions = ['What were you trying to do?']) {
  const calls: FollowupArgs[] = [];
  return {
    calls,
    followup: async (args: FollowupArgs) => {
      calls.push(args);
      return questions;
    },
  };
}

describe('POST /v1/followups [P-07]', () => {
  it('returns the questions for a draft, redacted before the AI sees it', async () => {
    const r = recorder();
    const s = await setup({ followup: r.followup });
    const res = await post(s.app, '/v1/followups', draft());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ questions: ['What were you trying to do?'] });
    expect(r.calls).toHaveLength(1);
    const call = r.calls[0];
    expect(call?.workspaceId).toBe(seedIds.aux);
    expect(call?.projectId).toBe(seedIds.auxWebsite);
    expect(call?.draft.text).not.toContain('jo@example.com');
    expect(JSON.stringify(call?.draft)).not.toContain('abc123');
  });

  it('tells the widget follow-ups are on, unless the project turned them off', async () => {
    const r = recorder();
    const s = await setup({ followup: r.followup });
    const config = async () =>
      (await (
        await s.app.request(`/v1/config?key=${KEY}`, { headers: { origin: ORIGIN } })
      ).json()) as WidgetConfig;
    expect((await config()).followups).toBe(true);

    const off = await setup({ followup: r.followup });
    await off.db
      .update(projects)
      .set({
        promptSettings: {
          enabled: false,
          maxPerSession: 1,
          maxPerUserDays: 7,
          dismissCooldownDays: 30,
          urlBlocklist: [],
          followups: false,
        },
      })
      .where(eq(projects.id, seedIds.auxWebsite));
    const res = await post(off.app, '/v1/followups', draft());
    expect(await res.json()).toEqual({ questions: [] });
    expect(r.calls).toHaveLength(0);
    const cfg = (await (
      await off.app.request(`/v1/config?key=${KEY}`, { headers: { origin: ORIGIN } })
    ).json()) as WidgetConfig;
    expect(cfg.followups).toBe(false);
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
      followup: () => new Promise((resolve) => setTimeout(() => resolve(['Late?']), 500)),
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

  it('accepts at most two follow-ups', async () => {
    const s = await setup();
    const three = [1, 2, 3].map((n) => ({ question: `Question ${n}?` }));
    expect((await post(s.app, '/v1/submissions', payload({ followups: three }))).status).toBe(400);
  });
});
