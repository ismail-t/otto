import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOtto } from '../src/core/otto';
import { resetErrorReporting } from '../src/core/safe';
import type { Core, UiModule } from '../src/core/types';

const realFetch = window.fetch;

function configResponse(body: unknown, status = 200) {
  window.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

function setup() {
  let core: Core | undefined;
  const controller = { open: vi.fn(), close: vi.fn(), toggle: vi.fn(), prompt: vi.fn(() => true) };
  const ui: UiModule = {
    mount: vi.fn((c: Core) => {
      core = c;
      return controller;
    }),
  };
  const loadUi = vi.fn(async () => ui);
  const otto = createOtto({ loadUi, defaultApiUrl: 'https://otto.test' });
  return { otto, loadUi, controller, getCore: () => core };
}

const launcher = () =>
  document.querySelector('otto-widget')?.shadowRoot?.querySelector('button') ?? null;
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  configResponse({
    branding: {},
    maskSelectors: ['.billing'],
    screenshots: true,
    projectName: 'AUX',
  });
  localStorage.clear();
  resetErrorReporting();
});

afterEach(() => {
  window.fetch = realFetch;
  document.body.innerHTML = '';
});

describe('createOtto', () => {
  it('shows the launcher once config arrives, and loads the UI on open', async () => {
    const { otto, loadUi, controller, getCore } = setup();
    otto.init({ projectKey: 'pk_test_abc' });
    await settle();
    expect(launcher()?.textContent).toBe('Feedback');
    expect(loadUi).not.toHaveBeenCalled();

    otto.open({ type: 'bug' });
    await settle();
    expect(loadUi).toHaveBeenCalledOnce();
    expect(controller.open).toHaveBeenCalledWith({ type: 'bug' });
    expect(getCore()?.maskSelector).toBe('[data-private],.billing');
    expect(getCore()?.config.projectName).toBe('AUX');
  });

  it('uses project settings for the launcher, and init options over them', async () => {
    configResponse({
      branding: { launcher: { label: 'Help us', position: 'bottom-left' } },
      maskSelectors: [],
      screenshots: true,
      projectName: 'AUX',
    });
    const a = setup();
    a.otto.init({ projectKey: 'pk_test_abc' });
    await settle();
    expect(launcher()?.textContent).toBe('Help us');
    expect(launcher()?.dataset.pos).toBe('left');
    document.body.innerHTML = '';

    const b = setup();
    b.otto.init({ projectKey: 'pk_test_abc', launcher: { hidden: true } });
    await settle();
    expect(document.querySelector('otto-widget')).not.toBeNull();
    expect(launcher()).toBeNull();
  });

  it('still works when the API is down', async () => {
    window.fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    const { otto } = setup();
    otto.init({ projectKey: 'pk_test_abc' });
    await settle();
    expect(launcher()?.textContent).toBe('Feedback');
  });

  it('never throws into the page, whatever it is called with', () => {
    const { otto } = setup();
    expect(() => otto.init(undefined as never)).not.toThrow();
    expect(() => otto.identify(42 as never)).not.toThrow();
    expect(() => otto.setContext('nope' as never)).not.toThrow();
    expect(() => otto.open()).not.toThrow();
    expect(() => otto.on('open', () => {})()).not.toThrow();
  });

  it('keeps identify() calls made before init()', async () => {
    const { otto, getCore } = setup();
    otto.identify({ id: 'u_1', email: 'ada@example.com' }, { id: 'acct_1', plan: 'pro' });
    otto.setContext({ page: 'reports', nested: { no: true } as never, n: 3 });
    otto.init({ projectKey: 'pk_test_abc' });
    otto.open();
    await settle();
    const identity = getCore()?.identity();
    expect(identity?.user?.id).toBe('u_1');
    expect(identity?.account?.plan).toBe('pro');
    expect(identity?.context).toEqual({ page: 'reports', n: 3 });
  });

  it('stores an anonymous id only with consent', async () => {
    const a = setup();
    a.otto.init({ projectKey: 'pk_test_abc', consent: false });
    a.otto.open();
    await settle();
    expect(a.getCore()?.identity().anonymousId).toMatch(/^anon_/);
    expect(localStorage.getItem('otto.anonymousId')).toBeNull();
    expect(a.getCore()?.consent()).toBe(false);
  });

  it('passes the host listener events through', async () => {
    const { otto, getCore } = setup();
    const onOpen = vi.fn();
    const off = otto.on('open', onOpen);
    otto.init({ projectKey: 'pk_test_abc' });
    otto.open();
    await settle();
    getCore()?.emit('open');
    off();
    getCore()?.emit('open');
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
