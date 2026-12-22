import { frictionSignals, promptEvents } from '@otto/db';
import { seed, seedIds } from '@otto/db/seed';
import { createTestDb, type TestDb } from '@otto/db/testing';
import { DEFAULT_PROMPT_SETTINGS } from '@otto/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getProject } from '../src/server/projects';
import {
  archiveRule,
  hotspots,
  listRules,
  parseLimitsForm,
  parseRuleForm,
  previewRule,
  promptStats,
  type RuleInput,
  savePromptSettings,
  saveRule,
} from '../src/server/prompts';

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) f.append(k, value);
  }
  return f;
};

const rule = (over: Partial<RuleInput> = {}): RuleInput => ({
  name: 'Stuck on reports',
  question: 'Stuck?',
  kinds: ['rage_click'],
  include: ['/reports*'],
  exclude: [],
  plans: [],
  sampleRate: 1,
  delayMs: 0,
  active: true,
  ...over,
});

describe('prompt forms [P-05, P-06]', () => {
  it('reads a rule, with percentages, seconds and pattern lists', () => {
    const { input, errors } = parseRuleForm(
      form({
        name: ' Rage on reports ',
        question: '',
        kinds: ['rage_click', 'failed_request_after_action', 'long_idle'],
        include: '/reports*\n/reports*\n',
        exclude: '*/admin*',
        plans: 'pro, team',
        samplePercent: '25',
        delaySeconds: '3',
        active: 'on',
      }),
    );
    expect(errors).toEqual({});
    expect(input).toEqual({
      name: 'Rage on reports',
      question: '',
      kinds: ['rage_click', 'failed_request_after_action'], // Only signals the widget detects.
      include: ['/reports*'],
      exclude: ['*/admin*'],
      plans: ['pro', 'team'],
      sampleRate: 0.25,
      delayMs: 3000,
      active: true,
    });
  });

  it('explains each mistake', () => {
    const { errors } = parseRuleForm(
      form({ name: '', include: 'reports', samplePercent: '0', delaySeconds: '90' }),
    );
    expect(Object.keys(errors).sort()).toEqual([
      'delaySeconds',
      'include',
      'kinds',
      'name',
      'samplePercent',
    ]);
  });

  it('reads the on/off switch and the limits', () => {
    const { limits, errors } = parseLimitsForm(
      form({
        enabled: 'on',
        maxPerSession: '1',
        maxPerUserDays: '14',
        dismissCooldownDays: '30',
        urlBlocklist: '*/checkout*\n/billing*',
      }),
    );
    expect(errors).toEqual({});
    expect(limits).toEqual({
      enabled: true,
      maxPerSession: 1,
      maxPerUserDays: 14,
      dismissCooldownDays: 30,
      urlBlocklist: ['*/checkout*', '/billing*'],
    });
    expect(parseLimitsForm(form({ maxPerSession: '9' })).errors.maxPerSession).toBeDefined();
  });
});

describe('prompt data', () => {
  let h: TestDb;
  beforeAll(async () => {
    h = await createTestDb();
    await seed(h.db);
  });
  afterAll(async () => {
    await h.close?.();
  });

  it('saves, lists and archives rules within the workspace only', async () => {
    const before = await listRules(h.db, seedIds.aux, seedIds.auxWebsite);
    const id = await saveRule(h.db, seedIds.aux, seedIds.auxWebsite, null, rule({ question: '' }));
    expect(id).toBeTruthy();
    const saved = (await listRules(h.db, seedIds.aux, seedIds.auxWebsite)).find((r) => r.id === id);
    expect(saved).toMatchObject({
      question: 'Something not working here?',
      include: ['/reports*'],
    });

    // Another workspace can neither add to nor change this project's rules.
    expect(await saveRule(h.db, seedIds.demo, seedIds.auxWebsite, null, rule())).toBeNull();
    expect(await saveRule(h.db, seedIds.demo, seedIds.auxWebsite, id, rule())).toBeNull();
    expect(await archiveRule(h.db, seedIds.demo, seedIds.auxWebsite, id as string)).toBe(false);

    await saveRule(h.db, seedIds.aux, seedIds.auxWebsite, id, rule({ active: false }));
    expect(
      (await listRules(h.db, seedIds.aux, seedIds.auxWebsite)).find((r) => r.id === id)?.active,
    ).toBe(false);
    expect(await archiveRule(h.db, seedIds.aux, seedIds.auxWebsite, id as string)).toBe(true);
    expect(await listRules(h.db, seedIds.aux, seedIds.auxWebsite)).toEqual(before);
  });

  it('saves the limits and keeps the follow-up setting', async () => {
    const project = await getProject(h.db, seedIds.aux, seedIds.auxWebsite);
    expect(project?.promptSettings.enabled).toBe(false); // Off by default.
    expect(
      await savePromptSettings(h.db, seedIds.aux, seedIds.auxWebsite, {
        ...DEFAULT_PROMPT_SETTINGS,
        enabled: true,
        maxPerUserDays: 14,
      }),
    ).toBe(true);
    const saved = await getProject(h.db, seedIds.aux, seedIds.auxWebsite);
    expect(saved?.promptSettings).toMatchObject({ enabled: true, maxPerUserDays: 14 });
    expect(
      await savePromptSettings(h.db, seedIds.demo, seedIds.auxWebsite, DEFAULT_PROMPT_SETTINGS),
    ).toBe(false);
  });

  it('ranks hotspots, previews rules and counts prompt answers', async () => {
    const now = new Date();
    const day = (ago: number) =>
      new Date(now.getTime() - ago * 86_400_000).toISOString().slice(0, 10);
    await h.db.insert(frictionSignals).values([
      {
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        kind: 'rage_click',
        url: 'aux.test/reports',
        selector: 'button#hot',
        day: day(0),
        count: 5,
      },
      {
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        kind: 'rage_click',
        url: 'aux.test/reports',
        selector: 'button#hot',
        day: day(2),
        count: 4,
      },
      {
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        kind: 'rage_click',
        url: 'aux.test/checkout',
        selector: 'button#pay',
        day: day(1),
        count: 3,
      },
      {
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        kind: 'repeated_error',
        url: 'aux.test/reports',
        selector: '',
        day: day(1),
        count: 2,
      },
      {
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        kind: 'rage_click',
        url: 'aux.test/old',
        selector: 'a',
        day: day(20),
        count: 50,
      },
    ]);
    const week = await hotspots(h.db, seedIds.aux, { days: 7, now });
    const hot = week.find((s) => s.selector === 'button#hot');
    expect(hot?.count).toBe(9); // Two days added up.
    expect(week.some((s) => s.url === 'aux.test/old')).toBe(false);
    expect((await hotspots(h.db, seedIds.aux, { days: 30, now }))[0]?.url).toBe('aux.test/old');
    expect(await hotspots(h.db, seedIds.demo, { days: 30, now })).not.toContainEqual(
      expect.objectContaining({ url: 'aux.test/reports' }),
    );

    expect(
      await previewRule(
        h.db,
        seedIds.aux,
        seedIds.auxWebsite,
        rule({ include: [] }),
        ['*/checkout*'],
        now,
      ),
    ).toMatchObject({ signals: expect.any(Number) });
    const p = await previewRule(
      h.db,
      seedIds.aux,
      seedIds.auxWebsite,
      rule({ include: ['/reports*'] }),
      ['*/checkout*'],
      now,
    );
    expect(p.signals).toBeGreaterThanOrEqual(9);
    expect(p.pages).toBeGreaterThanOrEqual(1);
    const none = await previewRule(
      h.db,
      seedIds.aux,
      seedIds.auxWebsite,
      rule({ include: ['/checkout*'] }),
      ['*/checkout*'],
      now,
    );
    expect(none).toEqual({ signals: 0, pages: 0 }); // Blocked pages never prompt.

    await h.db.insert(promptEvents).values([
      {
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        url: 'x',
        anonymousId: 'anon_a1',
        outcome: 'answered',
      },
      {
        workspaceId: seedIds.aux,
        projectId: seedIds.auxWebsite,
        url: 'x',
        anonymousId: 'anon_a2',
        outcome: 'muted',
      },
      { workspaceId: seedIds.aux, projectId: seedIds.auxWebsite, url: 'x', anonymousId: 'anon_a3' },
    ]);
    const stats = (await promptStats(h.db, seedIds.aux, 7, now)).find(
      (s) => s.projectId === seedIds.auxWebsite,
    );
    expect(stats?.shown).toBeGreaterThanOrEqual(3);
    expect(stats?.muted).toBeGreaterThanOrEqual(1);
    expect(stats?.answered).toBeGreaterThanOrEqual(1);
  });
});
