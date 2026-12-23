/**
 * The friction watcher (P-01, P-03, P-05, P-06). Loaded a few seconds after
 * the page, and only when the project has proactive prompts on. Budget: 4 KB
 * gzipped. It adds no capture of its own beyond clicks: errors and failed
 * requests come from the loader's buffers.
 *
 * Signals are sent even when no prompt shows: busy ones become Linear issues
 * (the worker checks daily). A prompt
 * shows only when a rule matches, the limits in this browser allow it, and
 * the server agrees.
 */
import {
  ALWAYS_ASK_KIND,
  type FrictionKind,
  matchesAny,
  type PromptDecision,
  PUBLIC_KEY_HEADER,
  SIGNAL_ERROR_MAX,
  type SignalBatch,
  type WidgetPromptRule,
  type WidgetPrompts,
} from '@otto/types';
import { actionable, cssSelector, isMasked, scrubUrl } from '../core/dom';
import type { Core } from '../core/types';

export interface Signal {
  kind: FrictionKind;
  element: Element | null;
  /** Repeated errors: the message (the server redacts it again). */
  error?: string;
}

const RAGE_CLICKS = 3;
const RAGE_WINDOW_MS = 1000;
const AFTER_ACTION_MS = 2000;
const ERROR_WINDOW_MS = 30_000;
const DAY_MS = 86_400_000;
const STORE = 'otto.prompts';

/**
 * P-01 rules, fed by the watcher:
 * - rage click: 3 clicks on one element within 1 s;
 * - repeated error: the same error twice within 30 s;
 * - failed request after action: a request fails within 2 s of a click.
 */
export function createDetector(onSignal: (s: Signal) => void) {
  let times: number[] = [];
  let lastEl: Element | null = null;
  let lastClickAt = Number.NEGATIVE_INFINITY;
  const errors = new Map<string, number[]>();
  return {
    click(el: Element, at: number) {
      if (el !== lastEl) times = [];
      lastEl = el;
      lastClickAt = at;
      times = times.filter((t) => at - t < RAGE_WINDOW_MS);
      times.push(at);
      if (times.length === RAGE_CLICKS) onSignal({ kind: 'rage_click', element: el });
    },
    error(message: string, at: number) {
      const seen = (errors.get(message) ?? []).filter((t) => at - t < ERROR_WINDOW_MS);
      seen.push(at);
      errors.set(message, seen);
      if (seen.length === 2) {
        onSignal({
          kind: 'repeated_error',
          element: null,
          error: message.slice(0, SIGNAL_ERROR_MAX),
        });
      }
    },
    failedRequest(at: number) {
      if (at >= lastClickAt && at - lastClickAt <= AFTER_ACTION_MS) {
        onSignal({ kind: 'failed_request_after_action', element: lastEl });
      }
    },
  };
}

/** P-05: the first rule that targets this signal, page and account, after sampling. */
export function pickRule(
  cfg: WidgetPrompts,
  kind: FrictionKind,
  url: string,
  plan: string | undefined,
  random: () => number = Math.random,
): WidgetPromptRule | undefined {
  if (matchesAny(url, cfg.urlBlocklist)) return undefined;
  return cfg.rules.find(
    (r) =>
      r.kinds.includes(kind) &&
      (!r.include.length || matchesAny(url, r.include)) &&
      !matchesAny(url, r.exclude) &&
      (!r.plans.length || (plan !== undefined && r.plans.includes(plan))) &&
      random() < r.sampleRate,
  );
}

export interface PromptMemory {
  shownAt?: number;
  dismissedAt?: number;
  muted?: boolean;
}

/**
 * P-06, in the browser. The server checks again: storage can be cleared.
 * Rage clicks skip the frequency limits; only "Don't ask again" stops them.
 */
export function allowed(
  cfg: WidgetPrompts,
  memory: PromptMemory,
  shownThisSession: number,
  now: number,
  kind?: FrictionKind,
): boolean {
  if (memory.muted) return false;
  if (kind === ALWAYS_ASK_KIND) return true;
  return (
    shownThisSession < cfg.maxPerSession &&
    !(memory.shownAt && now - memory.shownAt < cfg.maxPerUserDays * DAY_MS) &&
    !(memory.dismissedAt && now - memory.dismissedAt < cfg.dismissCooldownDays * DAY_MS)
  );
}

function read<T>(store: Storage | undefined, fallback: T): T {
  try {
    return (JSON.parse(store?.getItem(STORE) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(store: Storage | undefined, value: unknown) {
  try {
    store?.setItem(STORE, JSON.stringify(value));
  } catch {
    // Storage blocked: the server's limits still apply.
  }
}

const storage = (kind: 'localStorage' | 'sessionStorage') => {
  try {
    return window[kind];
  } catch {
    return undefined;
  }
};

export function watch(core: Core): void {
  const cfg = core.config.prompts;
  if (!cfg) return;
  const local = storage('localStorage');
  const session = storage('sessionStorage');
  const queue: SignalBatch['signals'] = [];
  const queued = new Set<string>();
  const seen = new WeakSet<object>();
  /** One prompt attempt per page view, whatever the server says. */
  let tried = false;

  const safe =
    <A extends unknown[]>(where: string, fn: (...args: A) => void) =>
    (...args: A) => {
      try {
        fn(...args);
      } catch (err) {
        core.report(where, err);
      }
    };

  const post = (path: string, body: unknown, simple = false) =>
    fetch(`${core.apiUrl}${path}${simple ? `?key=${encodeURIComponent(core.projectKey)}` : ''}`, {
      method: 'POST',
      // Signals go as text/plain: no preflight, and keepalive lets them leave with the page.
      headers: simple
        ? {}
        : { 'content-type': 'application/json', [PUBLIC_KEY_HEADER]: core.projectKey },
      body: JSON.stringify(body),
      credentials: 'omit',
      keepalive: simple,
    });

  const flush = safe('watch.flush', () => {
    if (!queue.length) return;
    void post('/v1/signals', { signals: queue.splice(0, 20) }, true).catch(() => {});
  });

  const ask = async (signal: Signal, rule: WidgetPromptRule, url: string) => {
    if (core.root.querySelector('[role="dialog"]')) return; // The panel is open.
    const id = core.identity();
    const res = await post('/v1/prompts', {
      ruleId: rule.id,
      kind: signal.kind,
      url,
      anonymousId: id.anonymousId,
      ...(id.user ? { userId: id.user.id } : {}),
    });
    if (!res.ok) return;
    const decision = (await res.json()) as PromptDecision;
    if (!decision.show) {
      if (decision.reason === 'muted') write(local, { ...read(local, {}), muted: true });
      return;
    }
    const ui = await core.ui();
    const shown = ui.prompt({
      eventId: decision.eventId,
      question: rule.question,
      element: signal.element?.isConnected ? signal.element : null,
      done: safe('watch.done', (outcome: 'dismissed' | 'muted') => {
        const memory = read<PromptMemory>(local, {});
        write(
          local,
          outcome === 'muted' ? { ...memory, muted: true } : { ...memory, dismissedAt: Date.now() },
        );
        void post(`/v1/prompts/${decision.eventId}/outcome`, {
          anonymousId: id.anonymousId,
          outcome,
        }).catch(() => {});
      }),
    });
    if (shown) {
      write(local, { ...read(local, {}), shownAt: Date.now() });
      write(session, read(session, 0) + 1);
    }
  };

  const onSignal = safe('watch.signal', (signal: Signal) => {
    if (!core.consent()) return;
    const url = scrubUrl(location.href);
    const selector = signal.element ? cssSelector(signal.element) : '';
    const key = `${signal.kind} ${url} ${selector} ${signal.error ?? ''}`;
    if (!queued.has(key)) {
      queued.add(key);
      queue.push({
        kind: signal.kind,
        url,
        ...(selector ? { selector } : {}),
        ...(signal.error ? { error: signal.error } : {}),
      });
    }

    const always = signal.kind === ALWAYS_ASK_KIND;
    if (tried && !always) return;
    const rule = pickRule(cfg, signal.kind, url, core.identity().account?.plan);
    if (!rule || !allowed(cfg, read(local, {}), read(session, 0), Date.now(), signal.kind)) return;
    if (!always) tried = true;
    setTimeout(() => {
      ask(signal, rule, url).catch((err: unknown) => core.report('watch.prompt', err));
    }, rule.delayMs);
  });

  const detector = createDetector(onSignal);

  document.addEventListener(
    'click',
    safe('watch.click', (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || target === core.host) return;
      if (isMasked(target, core.maskSelector)) return;
      detector.click(actionable(target), Date.now());
    }),
    { capture: true, passive: true },
  );

  // Errors and failed requests from the loader's buffers, checked each second.
  const poll = safe('watch.poll', () => {
    const { console: logs, network } = core.snapshot();
    for (const entry of logs) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      if (entry.level === 'error') detector.error(entry.message, Date.parse(entry.at));
    }
    for (const entry of network) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      if (entry.status === 0 || entry.status >= 400) detector.failedRequest(Date.parse(entry.at));
    }
  });
  setInterval(poll, 1000);
  setInterval(flush, 10_000);
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}
