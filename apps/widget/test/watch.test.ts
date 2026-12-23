import type { WidgetPrompts } from '@otto/types';
import { describe, expect, it, vi } from 'vitest';
import { createOtto } from '../src/core/otto';
import type { UiModule, WatchModule } from '../src/core/types';
import { allowed, createDetector, pickRule, type Signal } from '../src/watch/index';

const DAY = 86_400_000;

function detect() {
  const signals: Signal[] = [];
  return { signals, d: createDetector((s) => signals.push(s)) };
}

describe('friction detection [P-01]', () => {
  it('spots a rage click: three clicks on one element within a second, once', () => {
    const { signals, d } = detect();
    const save = document.createElement('button');
    const other = document.createElement('button');
    d.click(save, 0);
    d.click(save, 400);
    d.click(other, 500); // A different element starts again.
    d.click(save, 600);
    d.click(save, 700);
    expect(signals).toEqual([]);
    d.click(save, 900);
    expect(signals).toEqual([{ kind: 'rage_click', element: save }]);
    d.click(save, 950); // A fourth click does not signal again.
    expect(signals).toHaveLength(1);
  });

  it('ignores slow clicks', () => {
    const { signals, d } = detect();
    const el = document.createElement('a');
    for (const at of [0, 600, 1200, 1800]) d.click(el, at);
    expect(signals).toEqual([]);
  });

  it('spots the same error twice within 30 seconds', () => {
    const { signals, d } = detect();
    d.error('TypeError: x', 0);
    d.error('Other error', 1000);
    d.error('TypeError: x', 40_000); // Too long after the first.
    expect(signals).toEqual([]);
    d.error('TypeError: x', 50_000);
    expect(signals).toEqual([{ kind: 'repeated_error', element: null, error: 'TypeError: x' }]);
  });

  it('spots a request failing within 2 seconds of a click, on that element', () => {
    const { signals, d } = detect();
    d.failedRequest(100); // No click yet.
    const el = document.createElement('button');
    d.click(el, 1000);
    d.failedRequest(4000); // Too late.
    expect(signals).toEqual([]);
    d.failedRequest(2500);
    expect(signals).toEqual([{ kind: 'failed_request_after_action', element: el }]);
  });
});

const cfg = (over: Partial<WidgetPrompts> = {}): WidgetPrompts => ({
  maxPerSession: 1,
  maxPerUserDays: 7,
  dismissCooldownDays: 30,
  urlBlocklist: ['*/checkout*'],
  rules: [
    {
      id: 'r1',
      question: 'Stuck?',
      kinds: ['rage_click'],
      include: ['/reports*'],
      exclude: ['/reports/archive*'],
      plans: [],
      sampleRate: 1,
      delayMs: 0,
    },
    {
      id: 'r2',
      question: 'Something broke?',
      kinds: ['rage_click', 'repeated_error'],
      include: [],
      exclude: [],
      plans: ['pro'],
      sampleRate: 0.5,
      delayMs: 0,
    },
  ],
  ...over,
});

describe('rules [P-05]', () => {
  it('picks the first rule for the signal, page and plan', () => {
    const url = 'https://app.test/reports?x=';
    expect(pickRule(cfg(), 'rage_click', url, undefined)?.id).toBe('r1');
    expect(
      pickRule(cfg(), 'rage_click', 'https://app.test/reports/archive', 'pro', () => 0)?.id,
    ).toBe('r2');
    expect(pickRule(cfg(), 'repeated_error', url, undefined)).toBeUndefined(); // r2 is pro only.
    expect(pickRule(cfg(), 'repeated_error', url, 'pro', () => 0.2)?.id).toBe('r2');
    expect(pickRule(cfg(), 'repeated_error', url, 'pro', () => 0.7)).toBeUndefined(); // Sampled out.
    expect(pickRule(cfg(), 'failed_request_after_action', url, 'pro')).toBeUndefined();
  });

  it('never prompts on a blocked page', () => {
    expect(pickRule(cfg(), 'rage_click', 'https://app.test/checkout/pay', 'pro')).toBeUndefined();
  });
});

describe('limits in the browser [P-06]', () => {
  const now = 100 * DAY;
  it('allows one prompt per session and one per 7 days', () => {
    expect(allowed(cfg(), {}, 0, now)).toBe(true);
    expect(allowed(cfg(), {}, 1, now)).toBe(false);
    expect(allowed(cfg(), { shownAt: now - 6 * DAY }, 0, now)).toBe(false);
    expect(allowed(cfg(), { shownAt: now - 8 * DAY }, 0, now)).toBe(true);
  });

  it('waits 30 days after "Not now" and stops for good after "Don\'t ask again"', () => {
    expect(allowed(cfg(), { dismissedAt: now - 29 * DAY }, 0, now)).toBe(false);
    expect(allowed(cfg(), { dismissedAt: now - 31 * DAY }, 0, now)).toBe(true);
    expect(allowed(cfg(), { muted: true }, 0, now)).toBe(false);
  });

  it('asks about every rage click; only "Don\'t ask again" stops it', () => {
    const memory = { shownAt: now - DAY, dismissedAt: now - DAY };
    expect(allowed(cfg(), memory, 5, now, 'rage_click')).toBe(true);
    expect(allowed(cfg(), memory, 5, now, 'failed_request_after_action')).toBe(false);
    expect(allowed(cfg(), { muted: true }, 0, now, 'rage_click')).toBe(false);
  });
});

describe('loading the watcher', () => {
  function start(config: Record<string, unknown>) {
    window.fetch = vi.fn(
      async () => new Response(JSON.stringify(config), { status: 200 }),
    ) as unknown as typeof fetch;
    const watch = vi.fn();
    const loadWatch = vi.fn(async (): Promise<WatchModule> => ({ watch }));
    const otto = createOtto({
      loadUi: async () => ({}) as UiModule,
      loadWatch,
      defaultApiUrl: 'https://otto.test',
    });
    otto.init({ projectKey: 'pk_test_abc' });
    return { loadWatch, watch };
  }

  it('loads only when the project has prompts on, a few seconds after the page', async () => {
    vi.useFakeTimers();
    try {
      const on = start({ prompts: cfg() });
      await vi.advanceTimersByTimeAsync(2000);
      expect(on.loadWatch).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1500);
      expect(on.loadWatch).toHaveBeenCalledOnce();
      expect(on.watch).toHaveBeenCalledOnce();
      document.body.innerHTML = '';

      const off = start({});
      await vi.advanceTimersByTimeAsync(5000);
      expect(off.loadWatch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      document.body.innerHTML = '';
    }
  });
});
