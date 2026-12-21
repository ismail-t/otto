import { rateLimits } from '@otto/db';
import { createTestDb, type TestDb } from '@otto/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPostgresRateLimiter } from '../src/rate-limit';

describe('Postgres rate limiter', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(() => t.close());

  it('counts every rule in one window and reports the first exceeded', async () => {
    let now = new Date('2026-12-21T10:00:05.000Z');
    const limiter = createPostgresRateLimiter(t.db, { now: () => now, pruneProbability: 0 });
    const rules = [
      { key: 'ip:a', limit: 2 },
      { key: 'project:p', limit: 10 },
    ];
    expect((await limiter.check(rules)).allowed).toBe(true);
    expect((await limiter.check(rules)).allowed).toBe(true);
    const third = await limiter.check(rules);
    expect(third).toEqual({ allowed: false, retryAfterSeconds: 55, limitedBy: 'ip:a' });

    // The next window starts fresh.
    now = new Date('2026-12-21T10:01:00.000Z');
    expect((await limiter.check(rules)).allowed).toBe(true);

    const rows = await t.db.select().from(rateLimits);
    expect(rows).toHaveLength(4);
  });

  it('prunes windows older than a day', async () => {
    const old = new Date('2026-12-01T00:00:00.000Z');
    await t.db.insert(rateLimits).values({ key: 'ip:old', windowStart: old, count: 3 });
    const limiter = createPostgresRateLimiter(t.db, {
      now: () => new Date('2026-12-21T10:00:00.000Z'),
      pruneProbability: 1,
    });
    await limiter.check([{ key: 'ip:new', limit: 5 }]);
    await new Promise((r) => setTimeout(r, 50));
    const rows = await t.db.select().from(rateLimits);
    expect(rows.find((r) => r.key === 'ip:old')).toBeUndefined();
  });

  it('fails open and reports the error when the database is unavailable', async () => {
    const broken = await createTestDb();
    await broken.close();
    const errors: unknown[] = [];
    const limiter = createPostgresRateLimiter(broken.db, { onError: (e) => errors.push(e) });
    expect((await limiter.check([{ key: 'ip:x', limit: 1 }])).allowed).toBe(true);
    expect(errors).toHaveLength(1);
  });
});
