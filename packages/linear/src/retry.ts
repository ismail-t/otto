import { LinearError, LinearErrorType, RatelimitedLinearError } from '@linear/sdk';

/*
 * Every Linear call goes through `withRetry`: rate limits wait for Linear's
 * Retry-After, network and server errors back off exponentially. Anything
 * else (bad input, permissions) fails at once. Jobs add a second layer: the
 * job runner retries a failed job later, one job per workspace at a time.
 */

const RETRYABLE = new Set<LinearErrorType | undefined>([
  LinearErrorType.Ratelimited,
  LinearErrorType.NetworkError,
  LinearErrorType.InternalError,
  LinearErrorType.LockTimeout,
]);

export function isRetryable(err: unknown): boolean {
  if (!(err instanceof LinearError)) return false;
  return RETRYABLE.has(err.type) || (err.status ?? 0) >= 500;
}

export interface RetryOptions {
  attempts?: number;
  /** First back-off in ms; doubles each time. */
  baseDelayMs?: number;
  /** Never wait longer than this in one go (a job retry handles longer waits). */
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const { attempts = 4, baseDelayMs = 500, maxDelayMs = 30_000, sleep = wait } = options;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= attempts || !isRetryable(err)) throw err;
      const retryAfter = err instanceof RatelimitedLinearError ? err.retryAfter : undefined;
      const backoff = retryAfter ? retryAfter * 1000 : baseDelayMs * 2 ** (attempt - 1);
      await sleep(Math.min(backoff, maxDelayMs));
    }
  }
}

/** Wraps every method of an API object with `withRetry`. */
export function retrying<T extends object>(api: T, options?: RetryOptions): T {
  return new Proxy(api, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => withRetry(() => value.apply(target, args), options);
    },
  });
}
