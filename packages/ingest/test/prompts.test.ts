import { frictionSignals, projects, promptEvents, promptRules, submissions } from '@otto/db';
import { seedIds } from '@otto/db/seed';
import {
  DEFAULT_PROMPT_RULE,
  DEFAULT_PROMPT_SETTINGS,
  type PromptDecision,
  type PromptRequest,
  type WidgetConfig,
} from '@otto/types';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { readIngestConfig } from '../src/config';
import { hotspotUrl } from '../src/prompts';
import { KEY, ORIGIN, payload, post, setup } from './setup';

type S = Awaited<ReturnType<typeof setup>>;
const DAY = 86_400_000;

async function withPrompts(s: S, rule: Partial<typeof promptRules.$inferInsert> = {}) {
  await s.db
    .update(projects)
    .set({ promptSettings: { ...DEFAULT_PROMPT_SETTINGS, enabled: true } })
    .where(eq(projects.id, seedIds.auxWebsite));
  const [row] = await s.db
    .insert(promptRules)
    .values({
      workspaceId: seedIds.aux,
      projectId: seedIds.auxWebsite,
      name: 'Rage clicks on reports',
      kind: 'friction',
      question: 'Stuck on something?',
      conditions: {
        frictionKinds: ['rage_click', 'failed_request_after_action'],
        urlPatterns: ['/reports*'],
      },
      ...rule,
    })
    .returning({ id: promptRules.id });
  return row?.id as string;
}

const config = async (s: S) =>
  (await (
    await s.app.request(`/v1/config?key=${KEY}`, { headers: { origin: ORIGIN } })
  ).json()) as WidgetConfig;

const ask = async (s: S, body: PromptRequest) =>
  (await (await post(s.app, '/v1/prompts', body)).json()) as PromptDecision;

const request = (ruleId: string, over: Partial<PromptRequest> = {}): PromptRequest => ({
  ruleId,
  kind: 'rage_click',
  url: `${ORIGIN}/reports?filter=`,
  anonymousId: 'anon_visitor_0001',
  ...over,
});

describe('prompt config [P-03, P-05]', () => {
  it('is always on, with the built-in rule for projects without rules of their own', async () => {
    const s = await setup();
    await s.db.update(promptRules).set({ active: false });
    const prompts = (await config(s)).prompts;
    expect(prompts?.rules).toEqual([DEFAULT_PROMPT_RULE]);

    const shown = await ask(s, request('default', { kind: 'repeated_error' }));
    expect(shown.show).toBe(true);
    if (!shown.show) return;
    const [event] = await s.db
      .select({ ruleId: promptEvents.ruleId })
      .from(promptEvents)
      .where(eq(promptEvents.id, shown.eventId));
    expect(event?.ruleId).toBeNull(); // The built-in rule has no row.
  });

  it("uses the project's own active rules when it has some, keeping names private", async () => {
    const s = await setup({
      config: { ...readIngestConfig({ IP_HASH_SECRET: 'test' }), projectCacheTtlMs: 0 },
    });
    await s.db.insert(promptRules).values({
      workspaceId: seedIds.aux,
      projectId: seedIds.auxWebsite,
      name: 'Paused',
      kind: 'friction',
      question: 'x',
      active: false,
    });
    const id = await withPrompts(s);
    const prompts = (await config(s)).prompts;
    expect(prompts?.rules.map((r) => r.question)).toEqual([
      'Something not working here?',
      'Stuck on something?',
    ]);
    expect(prompts?.rules[1]?.id).toBe(id);
    expect(JSON.stringify(prompts)).not.toContain('Rage clicks on reports');
    expect(await ask(s, request('default'))).toEqual({ show: false, reason: 'off' });
  });
});

describe('POST /v1/signals [P-01]', () => {
  it('counts signals per page, element and day, without queries or IDs', async () => {
    const s = await setup();
    const send = (body: unknown) =>
      s.app.request(`/v1/signals?key=${KEY}`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'text/plain' },
        body: JSON.stringify(body),
      });
    const signal = (url: string) => ({ kind: 'rage_click', url, selector: 'button#save' });
    expect(
      (
        await send({
          signals: [signal(`${ORIGIN}/invoices/123?token=abc`), signal(`${ORIGIN}/invoices/456`)],
        })
      ).status,
    ).toBe(204);
    expect((await send({ signals: [signal(`${ORIGIN}/invoices/789`)] })).status).toBe(204);
    const rows = await s.db
      .select({ url: frictionSignals.url, count: frictionSignals.count, day: frictionSignals.day })
      .from(frictionSignals)
      .where(eq(frictionSignals.selector, 'button#save'));
    expect(rows).toEqual([
      { url: 'localhost:5173/invoices/:id', count: 3, day: new Date().toISOString().slice(0, 10) },
    ]);
    expect((await send({ signals: [{ kind: 'nope', url: 'x' }] })).status).toBe(400);
    expect((await send({ signals: [] })).status).toBe(400);
  });

  it('groups repeated errors by their message, cleaned of personal data and IDs', async () => {
    const s = await setup();
    const err = (error: string) => ({ kind: 'repeated_error', url: `${ORIGIN}/billing`, error });
    const res = await s.app.request(`/v1/signals?key=${KEY}`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'text/plain' },
      body: JSON.stringify({
        signals: [
          err('Invoice 48213 failed for jo@example.com'),
          err('Invoice 99120 failed for sam@example.com'),
          { kind: 'rage_click', url: `${ORIGIN}/billing`, selector: 'button', error: 'ignored' },
        ],
      }),
    });
    expect(res.status).toBe(204);
    const rows = await s.db
      .select({
        kind: frictionSignals.kind,
        error: frictionSignals.error,
        count: frictionSignals.count,
      })
      .from(frictionSignals)
      .where(eq(frictionSignals.url, 'localhost:5173/billing'));
    expect(rows).toHaveLength(2);
    const repeated = rows.find((r) => r.kind === 'repeated_error');
    expect(repeated?.count).toBe(2);
    expect(repeated?.error).toContain('Invoice # failed for');
    expect(repeated?.error).not.toContain('example.com');
    expect(rows.find((r) => r.kind === 'rage_click')?.error).toBe(''); // Only for errors.
  });

  it('keeps personal data out of hotspot URLs', () => {
    expect(hotspotUrl('https://app.test/users/jo@example.com/edit')).not.toContain('jo@example');
    expect(hotspotUrl('javascript:alert(1)')).toBeNull();
  });
});

describe('POST /v1/prompts [P-06]', () => {
  it('records a prompt, then waits 7 days before the next for that visitor', async () => {
    const s = await setup();
    const id = await withPrompts(s);
    const failed = (over: Partial<PromptRequest> = {}) =>
      request(id, { kind: 'failed_request_after_action', ...over });
    const first = await ask(s, failed());
    expect(first.show).toBe(true);
    expect(await ask(s, failed())).toEqual({ show: false, reason: 'too_soon' });
    expect((await ask(s, failed({ anonymousId: 'anon_visitor_0002' }))).show).toBe(true);

    // A week later the first visitor may be asked again.
    await s.db
      .update(promptEvents)
      .set({ shownAt: new Date(Date.now() - 8 * DAY) })
      .where(eq(promptEvents.anonymousId, 'anon_visitor_0001'));
    expect((await ask(s, failed())).show).toBe(true);
  });

  it('asks about every rage click, even after "Not now", until "Don\'t ask again"', async () => {
    const s = await setup();
    const id = await withPrompts(s);
    const first = await ask(s, request(id));
    if (!first.show) throw new Error('expected a prompt');
    const second = await ask(s, request(id));
    expect(second.show).toBe(true);
    const outcome = (eventId: string, value: string) =>
      post(s.app, `/v1/prompts/${eventId}/outcome`, {
        anonymousId: 'anon_visitor_0001',
        outcome: value,
      });
    expect((await outcome(first.eventId, 'dismissed')).status).toBe(204);
    expect((await ask(s, request(id))).show).toBe(true);
    expect((await outcome(first.eventId, 'muted')).status).toBe(204);
    expect(await ask(s, request(id))).toEqual({ show: false, reason: 'muted' });
  });

  it('honours "Not now" for 30 days and "Don\'t ask again" for good', async () => {
    const s = await setup();
    const id = await withPrompts(s);
    const failed = () => request(id, { kind: 'failed_request_after_action' });
    const shown = await ask(s, failed());
    if (!shown.show) throw new Error('expected a prompt');
    const outcome = (eventId: string, body: unknown) =>
      post(s.app, `/v1/prompts/${eventId}/outcome`, body);

    // Only the visitor it was shown to can answer it.
    expect(
      (await outcome(shown.eventId, { anonymousId: 'anon_someone_else', outcome: 'muted' })).status,
    ).toBe(404);
    expect(
      (await outcome(shown.eventId, { anonymousId: 'anon_visitor_0001', outcome: 'dismissed' }))
        .status,
    ).toBe(204);
    await s.db
      .update(promptEvents)
      .set({ shownAt: new Date(Date.now() - 10 * DAY) })
      .where(eq(promptEvents.id, shown.eventId));
    expect(await ask(s, failed())).toEqual({ show: false, reason: 'cooldown' });

    expect(
      (await outcome(shown.eventId, { anonymousId: 'anon_visitor_0001', outcome: 'muted' })).status,
    ).toBe(204);
    await s.db
      .update(promptEvents)
      .set({ shownAt: new Date(Date.now() - 400 * DAY) })
      .where(eq(promptEvents.id, shown.eventId));
    expect(await ask(s, failed())).toEqual({ show: false, reason: 'muted' });
  });

  it('refuses blocked pages, other signals and unknown rules', async () => {
    const s = await setup();
    const id = await withPrompts(s);
    expect(await ask(s, request(id, { url: `${ORIGIN}/checkout` }))).toEqual({
      show: false,
      reason: 'blocked_page',
    });
    expect(await ask(s, request(id, { url: `${ORIGIN}/settings` }))).toEqual({
      show: false,
      reason: 'blocked_page',
    });
    expect(await ask(s, request(id, { kind: 'repeated_error' }))).toEqual({
      show: false,
      reason: 'off',
    });
    expect(await ask(s, request('00000000-0000-7000-8000-00000000dead'))).toEqual({
      show: false,
      reason: 'off',
    });
    expect((await post(s.app, '/v1/prompts', { ruleId: id })).status).toBe(400);
  });

  it('marks the prompt answered when feedback comes from it', async () => {
    const s = await setup();
    const id = await withPrompts(s);
    const shown = await ask(s, request(id));
    if (!shown.show) throw new Error('expected a prompt');
    const res = await post(
      s.app,
      '/v1/submissions',
      payload({ source: 'friction', promptEventId: shown.eventId }),
    );
    expect(res.status).toBe(201);
    const [event] = await s.db
      .select({ outcome: promptEvents.outcome })
      .from(promptEvents)
      .where(eq(promptEvents.id, shown.eventId));
    expect(event?.outcome).toBe('answered');
    const [sub] = await s.db
      .select({ source: submissions.source, promptEventId: submissions.promptEventId })
      .from(submissions)
      .where(eq(submissions.promptEventId, shown.eventId));
    expect(sub?.source).toBe('friction');
  });
});
