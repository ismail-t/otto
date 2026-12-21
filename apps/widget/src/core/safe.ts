import type { WidgetErrorReport } from '@otto/types';
import { VERSION } from './version';

/**
 * The widget must never throw into the host page. Every entry point and
 * listener runs through `guard`, which reports our own errors to our own
 * endpoint (at most a few per page) and swallows them.
 */

let endpoint: string | undefined;
let sent = 0;
const MAX_REPORTS = 5;

export function setErrorEndpoint(apiUrl: string, projectKey: string): void {
  endpoint = `${apiUrl}/v1/widget-errors?key=${encodeURIComponent(projectKey)}`;
}

export function report(where: string, err: unknown): void {
  try {
    if (!endpoint || sent >= MAX_REPORTS) return;
    sent++;
    const e = err instanceof Error ? err : new Error(String(err));
    const body: WidgetErrorReport = {
      where: where.slice(0, 100),
      name: e.name.slice(0, 100),
      message: e.message.slice(0, 500),
      stack: e.stack?.slice(0, 4000),
      version: VERSION,
    };
    // A text/plain beacon needs no CORS preflight and survives page unload.
    const json = JSON.stringify(body);
    if (!navigator.sendBeacon?.(endpoint, json)) {
      void fetch(endpoint, { method: 'POST', body: json, keepalive: true }).catch(() => {});
    }
  } catch {
    // Nothing more we can do without risking the host page.
  }
}

export function guard<A extends unknown[], R>(
  where: string,
  fn: (...args: A) => R,
): (...args: A) => R | undefined {
  return (...args: A) => {
    try {
      return fn(...args);
    } catch (err) {
      report(where, err);
      return undefined;
    }
  };
}

/** For tests. */
export function resetErrorReporting(): void {
  endpoint = undefined;
  sent = 0;
}
