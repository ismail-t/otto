import { CAPTURE_LIMITS } from '@otto/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Capture, createCapture, LIMITS } from '../src/core/capture';

// Hooks are installed once per window, so each test builds a fresh capture
// over the shared happy-dom window and restores what it patched.
const original = {
  error: console.error,
  warn: console.warn,
  fetch: window.fetch,
  pushState: history.pushState,
  replaceState: history.replaceState,
  XHR: window.XMLHttpRequest,
};

let host: HTMLElement;
let capture: Capture;
let mask = '[data-private],.billing';

function start() {
  capture = createCapture(window, {
    apiUrl: 'https://otto.test',
    host: () => host,
    maskSelector: () => mask,
  });
  capture.start();
  return capture;
}

beforeEach(() => {
  console.error = vi.fn();
  console.warn = vi.fn();
  host = document.createElement('otto-widget');
  document.body.append(host);
  mask = '[data-private],.billing';
});

afterEach(() => {
  capture?.stop();
  Object.assign(console, { error: original.error, warn: original.warn });
  window.fetch = original.fetch;
  history.pushState = original.pushState;
  history.replaceState = original.replaceState;
  window.XMLHttpRequest = original.XHR;
  document.body.innerHTML = '';
});

const json = (c: Capture) => JSON.stringify(c.snapshot());

it('inlines the shared capture limits correctly', () => {
  expect(LIMITS).toEqual({
    console: CAPTURE_LIMITS.consoleEntries,
    network: CAPTURE_LIMITS.networkEntries,
    trail: CAPTURE_LIMITS.trailActions,
    slowMs: CAPTURE_LIMITS.slowRequestMs,
    stack: CAPTURE_LIMITS.stackMaxLength,
  });
});

describe('console (C-05)', () => {
  it('records errors and warnings and still calls the original', () => {
    const errorSpy = console.error;
    const c = start();
    console.error('Save failed', new TypeError('rows is undefined'));
    console.warn('Deprecated', { a: 1, nested: { deep: { deeper: true } } });
    expect(errorSpy).toHaveBeenCalledWith('Save failed', expect.any(TypeError));
    const [err, warn] = c.snapshot().console;
    expect(err).toMatchObject({
      level: 'error',
      message: 'Save failed TypeError: rows is undefined',
    });
    expect(err?.stack).toContain('TypeError');
    expect(warn).toMatchObject({
      level: 'warn',
      message: 'Deprecated {a: 1, nested: {deep: {…}}}',
    });
  });

  it('records unhandled errors and rejections', () => {
    const c = start();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('boom'), message: 'boom' }));
    const rejection = new Event('unhandledrejection') as Event & { reason: unknown };
    rejection.reason = new Error('nope');
    window.dispatchEvent(rejection);
    expect(c.snapshot().console.map((e) => [e.message, e.unhandled])).toEqual([
      ['Error: boom', true],
      ['Unhandled rejection: Error: nope', true],
    ]);
  });

  it('keeps only the last 50 entries', () => {
    const c = start();
    for (let i = 0; i < 60; i++) console.error(`e${i}`);
    const entries = c.snapshot().console;
    expect(entries).toHaveLength(50);
    expect(entries[0]?.message).toBe('e10');
  });
});

describe('network (C-06)', () => {
  function fakeFetch(status: number, delayMs = 0) {
    const response = new Response('{"secret":"body"}', { status });
    window.fetch = vi.fn(
      () => new Promise<Response>((resolve) => setTimeout(() => resolve(response), delayMs)),
    );
    return response;
  }

  it('records failed requests with query values emptied and no bodies', async () => {
    const response = fakeFetch(500);
    const c = start();
    const res = await fetch('https://api.test/export?filter=acme&token=abc', {
      method: 'POST',
      body: JSON.stringify({ password: 'hunter2' }),
    });
    expect(res).toBe(response); // The page gets the original response.
    await Promise.resolve();
    const [entry] = c.snapshot().network;
    expect(Object.keys(entry ?? {}).sort()).toEqual([
      'at',
      'durationMs',
      'method',
      'status',
      'url',
    ]);
    expect(entry).toMatchObject({
      method: 'POST',
      url: 'https://api.test/export?filter=&token=',
      status: 500,
    });
    expect(json(c)).not.toMatch(/hunter2|secret|acme/);
  });

  it('skips fast successful requests and our own API', async () => {
    fakeFetch(200);
    const c = start();
    await fetch('https://api.test/ok');
    window.fetch = vi.fn(async () => new Response(null, { status: 500 }));
    // Re-wrap with the new fake by starting a fresh capture.
    const own = start();
    await fetch('https://otto.test/v1/submissions');
    await Promise.resolve();
    expect(c.snapshot().network).toEqual([]);
    expect(own.snapshot().network).toEqual([]);
  });

  it('records network errors as status 0 and lets the page see the rejection', async () => {
    window.fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    const c = start();
    await expect(fetch('https://api.test/down')).rejects.toThrow('Failed to fetch');
    await Promise.resolve();
    expect(c.snapshot().network[0]).toMatchObject({ url: 'https://api.test/down', status: 0 });
  });

  it('records failed XMLHttpRequests without reading bodies', () => {
    class FakeXHR extends EventTarget {
      status = 0;
      responseText = 'secret body';
      open(_m: string, _u: string) {}
      send(_body?: unknown) {
        this.status = 404;
        this.dispatchEvent(new Event('loadend'));
      }
    }
    window.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
    const c = start();
    const xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/user?id=42');
    xhr.send('card=4242');
    expect(c.snapshot().network[0]).toMatchObject({ method: 'GET', status: 404 });
    expect(c.snapshot().network[0]?.url).toMatch(/\/api\/user\?id=$/);
    expect(json(c)).not.toMatch(/secret|4242/);
  });
});

describe('trail (C-07)', () => {
  it('records clicks with selector and visible text', () => {
    document.body.innerHTML = '<div id="bar"><button><svg></svg> Export CSV</button></div>';
    const c = start();
    document.querySelector('svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(c.snapshot().trail[0]).toMatchObject({
      kind: 'click',
      selector: '#bar > button',
      text: 'Export CSV',
    });
  });

  it('never records typed values, and skips private elements entirely', () => {
    document.body.innerHTML = `
      <form id="login"><input id="email" value="jane@example.com">
        <input id="pw" type="password" value="hunter2"><textarea id="t">my notes</textarea></form>
      <div data-private><button id="card">Card 4242</button></div>
      <div class="billing"><span id="iban">GB82 WEST 1234</span></div>`;
    const c = start();
    for (const id of ['email', 'pw', 't', 'card', 'iban']) {
      document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
    document.getElementById('login')!.dispatchEvent(new Event('submit', { bubbles: true }));
    const trail = c.snapshot().trail;
    expect(trail.map((a) => a.kind)).toEqual(['click', 'click', 'click', 'form_submit']);
    expect(json(c)).not.toMatch(/jane@example|hunter2|my notes|4242|GB82/);
  });

  it('ignores clicks inside the widget', () => {
    const c = start();
    host.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(c.snapshot().trail).toEqual([]);
  });

  it('records route changes with query values emptied', () => {
    const c = start();
    history.pushState({}, '', '/reports?region=EMEA');
    const [action] = c.snapshot().trail;
    expect(action).toMatchObject({ kind: 'route_change' });
    expect(action?.kind === 'route_change' && action.to).toMatch(/\/reports\?region=$/);
  });

  it('keeps only the last 30 actions', () => {
    document.body.innerHTML = '<button>Go</button>';
    const c = start();
    const button = document.querySelector('button')!;
    for (let i = 0; i < 40; i++) button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(c.snapshot().trail).toHaveLength(30);
  });
});

describe('consent and resilience', () => {
  it('records nothing after stop(), and forgets what it had', () => {
    document.body.innerHTML = '<button>Go</button>';
    const c = start();
    console.error('before');
    c.stop();
    expect(c.snapshot()).toEqual({ console: [], network: [], trail: [] });
    console.error('after');
    document.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(c.snapshot()).toEqual({ console: [], network: [], trail: [] });
  });

  it('never throws into the page when our own code fails', () => {
    document.body.innerHTML = '<button>Go</button>';
    start();
    mask = '[[[invalid';
    const button = document.querySelector('button')!;
    expect(() => button.dispatchEvent(new MouseEvent('click', { bubbles: true }))).not.toThrow();
    expect(() => console.error(Object.create(null))).not.toThrow();
  });
});
