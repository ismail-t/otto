import { frictionSignals, promptEvents } from '@otto/db';
import { seed, seedIds } from '@otto/db/seed';
import { createTestDb, type TestDb } from '@otto/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hotspots, promptStats } from '../src/server/prompts';

describe('where people struggle [P-01]', () => {
  let h: TestDb;
  beforeAll(async () => {
    h = await createTestDb();
    await seed(h.db);
  });
  afterAll(async () => {
    await h.close();
  });

  it('ranks hotspots and counts prompt answers', async () => {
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
