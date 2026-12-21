import type { ConsoleEntry, NetworkEntry, TrailAction } from '@otto/types';
import { actionable, cssSelector, isMasked, labelOf, now, push, scrubUrl } from './dom';
import { guard } from './safe';
import type { Buffers } from './types';

export interface CaptureOptions {
  /** Our own API: its requests are not recorded. */
  apiUrl: string;
  /** Our shadow host: clicks inside the widget are not recorded. */
  host: () => Element | null;
  maskSelector: () => string;
}

export interface Capture {
  /** Starts recording. Hooks are installed once; later calls only resume. */
  start(): void;
  /** Stops recording and forgets everything captured so far. */
  stop(): void;
  snapshot(): Buffers;
}

type Win = Window & typeof globalThis;

// CAPTURE_LIMITS from @otto/types, inlined so the loader carries only these.
// A test checks they match.
export const LIMITS = { console: 50, network: 20, trail: 30, slowMs: 3000, stack: 4000 };

// ---------------------------------------------------------------------------
// Console (C-05)
// ---------------------------------------------------------------------------

function describe(value: unknown, depth = 0): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (value === null || typeof value !== 'object') return String(value);
  if (typeof Element !== 'undefined' && value instanceof Element) return `<${value.localName}>`;
  if (depth > 1) return Array.isArray(value) ? '[…]' : '{…}';
  // Depth- and size-limited, so logging a huge object costs the host little.
  const entries = Object.entries(value).slice(0, 10);
  const inner = entries.map(([k, v]) =>
    Array.isArray(value) ? describe(v, depth + 1) : `${k}: ${describe(v, depth + 1)}`,
  );
  const more = Object.keys(value).length > 10 ? ', …' : '';
  return Array.isArray(value) ? `[${inner.join(', ')}${more}]` : `{${inner.join(', ')}${more}}`;
}

function consoleEntry(
  level: ConsoleEntry['level'],
  args: unknown[],
  unhandled?: boolean,
): ConsoleEntry {
  const error = args.find((a): a is Error => a instanceof Error);
  const entry: ConsoleEntry = {
    level,
    message: args
      .map((a) => describe(a))
      .join(' ')
      .slice(0, 2000),
    at: now(),
  };
  if (error?.stack) entry.stack = error.stack.slice(0, LIMITS.stack);
  if (unhandled) entry.unhandled = true;
  return entry;
}

// ---------------------------------------------------------------------------

export function createCapture(win: Win, options: CaptureOptions): Capture {
  const buffers: Buffers = { console: [], network: [], trail: [] };
  let active = false;
  let installed = false;

  const recordConsole = (entry: ConsoleEntry) => {
    if (active) push(buffers.console, entry, LIMITS.console);
  };
  const recordTrail = (action: TrailAction) => {
    if (active) push(buffers.trail, action, LIMITS.trail);
  };
  const recordNetwork = (method: string, rawUrl: string, status: number, started: number) => {
    if (!active) return;
    const durationMs = Math.round(performance.now() - started);
    if (status !== 0 && status < 400 && durationMs <= LIMITS.slowMs) return;
    const url = scrubUrl(rawUrl);
    if (!url || url.startsWith(`${options.apiUrl || location.origin}/v1/`)) return;
    const entry: NetworkEntry = {
      method: method.toUpperCase().slice(0, 10),
      url,
      status,
      durationMs,
      at: now(),
    };
    push(buffers.network, entry, LIMITS.network);
  };

  function installConsole() {
    const c = win.console;
    for (const level of ['error', 'warn'] as const) {
      const original = c[level];
      const record = guard('capture.console', (args: unknown[]) =>
        recordConsole(consoleEntry(level, args)),
      );
      c[level] = function (this: Console, ...args: unknown[]) {
        record(args);
        return original.apply(this, args);
      };
    }
    win.addEventListener(
      'error',
      guard('capture.error', (event: Event) => {
        if (!(event instanceof win.ErrorEvent)) return;
        recordConsole(consoleEntry('error', [event.error ?? event.message], true));
      }),
    );
    win.addEventListener(
      'unhandledrejection',
      guard('capture.rejection', (event: PromiseRejectionEvent) => {
        recordConsole(consoleEntry('error', ['Unhandled rejection:', event.reason], true));
      }),
    );
  }

  // C-06. Only method, URL (query values emptied), status and timing. Bodies
  // and headers are never read, and the original promise is returned as is.
  function installNetwork() {
    const originalFetch = win.fetch;
    if (originalFetch) {
      const record = guard('capture.fetch', recordNetwork);
      win.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
        const started = performance.now();
        let method = 'GET';
        let url = '';
        try {
          method = init?.method ?? (input instanceof win.Request ? input.method : 'GET');
          url =
            typeof input === 'string'
              ? input
              : input instanceof win.URL
                ? input.href
                : (input as Request).url;
        } catch {
          // Leave defaults.
        }
        const result = originalFetch.call(this, input, init);
        result.then(
          (res) => record(method, url, res.status, started),
          () => record(method, url, 0, started),
        );
        return result;
      } as typeof fetch;
    }

    const XHR = win.XMLHttpRequest;
    if (XHR) {
      const info = new WeakMap<XMLHttpRequest, { method: string; url: string }>();
      const open = XHR.prototype.open;
      const send = XHR.prototype.send;
      XHR.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL) {
        try {
          info.set(this, { method, url: String(url) });
        } catch {
          // Ignore.
        }
        // biome-ignore lint/complexity/noArguments: forward the exact call, including async/user/password.
        return open.apply(this, arguments as unknown as Parameters<typeof open>);
      } as typeof open;
      XHR.prototype.send = function (
        this: XMLHttpRequest,
        body?: Document | XMLHttpRequestBodyInit | null,
      ) {
        try {
          const meta = info.get(this);
          if (meta) {
            const started = performance.now();
            let aborted = false;
            this.addEventListener('abort', () => {
              aborted = true;
            });
            this.addEventListener(
              'loadend',
              guard('capture.xhr', () => {
                if (!aborted) recordNetwork(meta.method, meta.url, this.status, started);
              }),
            );
          }
        } catch {
          // Ignore.
        }
        return send.call(this, body);
      };
    }
  }

  // C-07. Clicks, form submits, route changes and reaching the bottom of the
  // page. Typed values are never read; private elements are skipped entirely.
  function installTrail() {
    const doc = win.document;
    const passive = { capture: true, passive: true } as const;

    doc.addEventListener(
      'click',
      guard('capture.click', (event: MouseEvent) => {
        const target = event.target;
        if (!(target instanceof win.Element) || target === options.host()) return;
        const mask = options.maskSelector();
        if (isMasked(target, mask)) return;
        const el = actionable(target);
        const text = labelOf(el, mask);
        recordTrail({
          kind: 'click',
          selector: cssSelector(el),
          ...(text ? { text } : {}),
          at: now(),
        });
      }),
      passive,
    );

    doc.addEventListener(
      'submit',
      guard('capture.submit', (event: Event) => {
        const form = event.target;
        if (!(form instanceof win.Element) || isMasked(form, options.maskSelector())) return;
        recordTrail({ kind: 'form_submit', selector: cssSelector(form), at: now() });
      }),
      passive,
    );

    let lastUrl = scrubUrl(win.location.href);
    const routeChanged = guard('capture.route', () => {
      const next = scrubUrl(win.location.href);
      if (next === lastUrl) return;
      recordTrail({ kind: 'route_change', from: lastUrl, to: next, at: now() });
      lastUrl = next;
    });
    for (const method of ['pushState', 'replaceState'] as const) {
      const original = win.history[method];
      win.history[method] = function (this: History, ...args: Parameters<History['pushState']>) {
        const result = original.apply(this, args);
        routeChanged();
        return result;
      };
    }
    win.addEventListener('popstate', routeChanged);
    win.addEventListener('hashchange', routeChanged);

    let scheduled = false;
    let bottomOf = '';
    win.addEventListener(
      'scroll',
      () => {
        if (scheduled) return;
        scheduled = true;
        win.requestAnimationFrame(
          guard('capture.scroll', () => {
            scheduled = false;
            const root = doc.documentElement;
            const url = scrubUrl(win.location.href);
            if (
              bottomOf !== url &&
              root.scrollHeight > win.innerHeight + 200 &&
              win.innerHeight + win.scrollY >= root.scrollHeight - 2
            ) {
              bottomOf = url;
              recordTrail({ kind: 'scroll_bottom', url, at: now() });
            }
          }),
        );
      },
      { passive: true },
    );
  }

  return {
    start() {
      active = true;
      if (installed) return;
      installed = true;
      installConsole();
      installNetwork();
      installTrail();
    },
    stop() {
      active = false;
      buffers.console.length = 0;
      buffers.network.length = 0;
      buffers.trail.length = 0;
    },
    snapshot() {
      return {
        console: buffers.console.slice(),
        network: buffers.network.slice(),
        trail: buffers.trail.slice(),
      };
    },
  };
}
