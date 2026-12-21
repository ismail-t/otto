import { type Database, rateLimits } from '@otto/db';
import { lt, sql } from 'drizzle-orm';

export interface RateLimitRule {
  key: string;
  limit: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the current window ends. */
  retryAfterSeconds: number;
  /** Key of the first rule that was exceeded. */
  limitedBy?: string;
}

/**
 * Counts one hit against every rule and reports whether all are within
 * their limit. Behind an interface so Postgres can be swapped for Redis.
 */
export interface RateLimiter {
  check(rules: RateLimitRule[]): Promise<RateLimitResult>;
}

interface Options {
  windowSeconds?: number;
  now?: () => Date;
  /** Chance per check of pruning old windows. */
  pruneProbability?: number;
  onError?: (err: unknown) => void;
}

function windowFor(now: Date, windowSeconds: number) {
  const ms = windowSeconds * 1000;
  const start = Math.floor(now.getTime() / ms) * ms;
  return {
    start: new Date(start),
    retryAfterSeconds: Math.max(1, Math.ceil((start + ms - now.getTime()) / 1000)),
  };
}

function evaluate(rules: RateLimitRule[], counts: Map<string, number>, retryAfterSeconds: number) {
  const exceeded = rules.find((r) => (counts.get(r.key) ?? 0) > r.limit);
  return exceeded
    ? { allowed: false, retryAfterSeconds, limitedBy: exceeded.key }
    : { allowed: true, retryAfterSeconds };
}

/**
 * Fixed-window counters in Postgres: one upsert for all rules per request.
 * Fails open (allows the request) if the database errors, so a limiter
 * problem never takes ingest down; the error is reported through `onError`.
 */
export function createPostgresRateLimiter(db: Database, options: Options = {}): RateLimiter {
  const windowSeconds = options.windowSeconds ?? 60;
  const now = options.now ?? (() => new Date());
  const pruneProbability = options.pruneProbability ?? 0.01;

  return {
    async check(rules) {
      if (rules.length === 0) return { allowed: true, retryAfterSeconds: 0 };
      const at = now();
      const { start, retryAfterSeconds } = windowFor(at, windowSeconds);
      try {
        const rows = await db
          .insert(rateLimits)
          .values(rules.map((r) => ({ key: r.key, windowStart: start, count: 1 })))
          .onConflictDoUpdate({
            target: [rateLimits.key, rateLimits.windowStart],
            set: { count: sql`${rateLimits.count} + 1` },
          })
          .returning({ key: rateLimits.key, count: rateLimits.count });

        if (Math.random() < pruneProbability) {
          const cutoff = new Date(at.getTime() - 24 * 3600 * 1000);
          db.delete(rateLimits)
            .where(lt(rateLimits.windowStart, cutoff))
            .catch((err: unknown) => options.onError?.(err));
        }

        return evaluate(rules, new Map(rows.map((r) => [r.key, r.count])), retryAfterSeconds);
      } catch (err) {
        options.onError?.(err);
        return { allowed: true, retryAfterSeconds: 0 };
      }
    },
  };
}

/** In-memory limiter for tests and single-process development. */
export function createMemoryRateLimiter(
  options: Pick<Options, 'windowSeconds' | 'now'> = {},
): RateLimiter {
  const windowSeconds = options.windowSeconds ?? 60;
  const now = options.now ?? (() => new Date());
  const counts = new Map<string, number>();
  let currentWindow = 0;

  return {
    async check(rules) {
      const { start, retryAfterSeconds } = windowFor(now(), windowSeconds);
      if (start.getTime() !== currentWindow) {
        counts.clear();
        currentWindow = start.getTime();
      }
      for (const rule of rules) counts.set(rule.key, (counts.get(rule.key) ?? 0) + 1);
      return evaluate(rules, counts, retryAfterSeconds);
    },
  };
}
