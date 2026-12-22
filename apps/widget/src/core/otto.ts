import type { IdentifyAccount, IdentifyUser, Traits, WidgetConfig } from '@otto/types';
import { type Capture, createCapture } from './capture';
import { buildMaskSelector, cssSelector } from './dom';
import { createLauncher, createShell, type Shell } from './launcher';
import { guard, report, setErrorEndpoint } from './safe';
import type {
  Core,
  InitOptions,
  Listener,
  OpenOptions,
  OttoApi,
  OttoEvent,
  UiController,
  UiModule,
  WatchModule,
} from './types';
import { VERSION } from './version';

export interface CreateOttoOptions {
  /** Loads the panel UI. The loader imports `ui.js` next to itself; the npm build bundles it. */
  loadUi: () => Promise<UiModule>;
  /** Loads the friction watcher, for projects with proactive prompts on (P-01). */
  loadWatch?: () => Promise<WatchModule>;
  /** API origin when `init()` does not give one. */
  defaultApiUrl?: string;
}

const DEFAULT_CONFIG: WidgetConfig = {
  branding: {},
  maskSelectors: [],
  screenshots: true,
  projectName: '',
  followups: false,
};
const CONFIG_TIMEOUT_MS = 4000;
const ANON_KEY = 'otto.anonymousId';

function randomId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  }
}

function cleanContext(context: Traits): Traits {
  const out: Traits = {};
  for (const [key, value] of Object.entries(context).slice(0, 50)) {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      out[key.slice(0, 100)] = typeof value === 'string' ? value.slice(0, 1000) : value;
    }
  }
  return out;
}

async function fetchConfig(apiUrl: string, key: string): Promise<WidgetConfig> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG_TIMEOUT_MS);
  try {
    // A simple GET (key in the query) so the browser sends no preflight.
    const res = await fetch(`${apiUrl}/v1/config?key=${encodeURIComponent(key)}`, {
      signal: controller.signal,
      credentials: 'omit',
    });
    if (!res.ok) return DEFAULT_CONFIG;
    return { ...DEFAULT_CONFIG, ...((await res.json()) as Partial<WidgetConfig>) };
  } catch {
    // API down or blocked: the widget still works with defaults.
    return DEFAULT_CONFIG;
  } finally {
    clearTimeout(timer);
  }
}

function whenBodyReady(fn: () => void): void {
  if (document.body) fn();
  else document.addEventListener('DOMContentLoaded', fn, { once: true });
}

export function createOtto(opts: CreateOttoOptions): OttoApi {
  const listeners = new Map<OttoEvent, Set<Listener>>();
  let options: InitOptions | undefined;
  let apiUrl = '';
  let consent = true;
  let user: IdentifyUser | undefined;
  let account: IdentifyAccount | undefined;
  let context: Traits | undefined;
  let anonymousId: string | undefined;
  let capture: Capture | undefined;
  let shell: Shell | undefined;
  let launcher: HTMLButtonElement | null = null;
  let config: WidgetConfig = DEFAULT_CONFIG;
  let maskSelector = '[data-private]';
  let ready: Promise<void> | undefined;
  let uiModule: Promise<UiModule> | undefined;
  let ui: Promise<UiController> | undefined;

  const emit = (event: OttoEvent, data?: unknown) => {
    for (const listener of listeners.get(event) ?? []) {
      try {
        listener(data);
      } catch (err) {
        // The host's own listener failed: surface it to them, not to us.
        console.error(err);
      }
    }
  };

  const getAnonymousId = () => {
    if (anonymousId) return anonymousId;
    // Without consent, the id lives only as long as the page.
    if (consent) {
      try {
        anonymousId = localStorage.getItem(ANON_KEY) ?? undefined;
        if (!anonymousId) {
          anonymousId = `anon_${randomId()}`;
          localStorage.setItem(ANON_KEY, anonymousId);
        }
        return anonymousId;
      } catch {
        // Storage blocked: fall through.
      }
    }
    anonymousId = `anon_${randomId()}`;
    return anonymousId;
  };

  const core = (): Core => {
    if (!shell || !options) throw new Error('Otto is not initialised');
    const s = shell;
    const theme = options.theme ?? config.branding.theme;
    return {
      version: VERSION,
      root: s.root,
      host: s.host,
      apiUrl,
      projectKey: options.projectKey,
      config: { ...config, branding: { ...config.branding, ...(theme ? { theme } : {}) } },
      maskSelector,
      consent: () => consent,
      snapshot: () => capture?.snapshot() ?? { console: [], network: [], trail: [] },
      release: options.release,
      identity: () => ({
        ...(user ? { user } : {}),
        ...(account ? { account } : {}),
        ...(context ? { context } : {}),
        anonymousId: getAnonymousId(),
      }),
      selector: cssSelector,
      report,
      emit,
      setOpen: (open) => launcher?.setAttribute('aria-expanded', String(open)),
      launcher: () => launcher,
      ui: () => getUi(),
    };
  };

  const loadModule = () => {
    uiModule ??= opts.loadUi().catch((err) => {
      uiModule = undefined;
      throw err;
    });
    return uiModule;
  };

  const getUi = () => {
    ui ??= (ready ?? Promise.reject(new Error('Call Otto.init() first')))
      .then(loadModule)
      .then((m) => m.mount(core()))
      .catch((err) => {
        ui = undefined;
        report('ui.load', err);
        throw err;
      });
    return ui;
  };

  const start = (init: InitOptions) => {
    options = init;
    apiUrl = (init.apiUrl ?? opts.defaultApiUrl ?? '').replace(/\/+$/, '');
    setErrorEndpoint(apiUrl, init.projectKey);
    consent = init.consent !== false;
    // identify() may have been queued before init(): keep what it set.
    user = init.user ?? user;
    account = init.account ?? account;
    capture = createCapture(window, {
      apiUrl,
      host: () => shell?.host ?? null,
      maskSelector: () => maskSelector,
    });
    if (consent) capture.start();

    ready = new Promise<void>((resolve) => {
      whenBodyReady(
        guard('init.shell', () => {
          shell = createShell(document);
          void fetchConfig(apiUrl, init.projectKey).then(
            guard('init.config', (loaded: WidgetConfig) => {
              config = loaded;
              maskSelector = buildMaskSelector(loaded.maskSelectors);
              const launcherOptions = { ...loaded.branding.launcher, ...init.launcher };
              if (!launcherOptions.hidden && shell) {
                launcher = createLauncher(shell.root, {
                  label: launcherOptions.label?.slice(0, 40) || 'Feedback',
                  position: launcherOptions.position ?? 'bottom-right',
                });
                const prefetch = () => void loadModule().catch(() => {});
                launcher.addEventListener('pointerenter', prefetch, { once: true });
                launcher.addEventListener('focus', prefetch, { once: true });
                launcher.addEventListener(
                  'click',
                  guard(
                    'launcher.click',
                    () =>
                      void getUi().then(
                        (c) => c.toggle(),
                        () => {},
                      ),
                  ),
                );
              }
              // P-01: the watcher loads a little after the page, never in its way.
              if (loaded.prompts && opts.loadWatch) {
                setTimeout(
                  guard('watch', () =>
                    opts.loadWatch?.().then((m) => m.watch(core()), report.bind(0, 'watch.load')),
                  ),
                  3000,
                );
              }
              resolve();
            }),
          );
        }),
      );
    });
  };

  return {
    version: VERSION,
    init: guard('api.init', (init: InitOptions) => {
      if (options) return; // Already initialised (snippet and npm both called init).
      if (!init || typeof init.projectKey !== 'string' || !init.projectKey) {
        throw new Error('Otto.init() needs a projectKey');
      }
      start(init);
    }),
    identify: guard('api.identify', (u: IdentifyUser | null, a?: IdentifyAccount | null) => {
      user = u ?? undefined;
      account = u === null ? undefined : (a ?? account);
    }),
    setContext: guard('api.setContext', (value: Traits | null) => {
      context = value ? cleanContext(value) : undefined;
    }),
    setConsent: guard('api.setConsent', (granted: boolean) => {
      consent = granted === true;
      if (consent) capture?.start();
      else capture?.stop();
    }),
    track: guard('api.track', (_event: string, _props?: Traits) => {
      // Milestone 7 (P-05) uses tracked events to trigger proactive prompts.
    }),
    open: guard('api.open', (openOptions?: OpenOptions) => {
      void getUi().then(
        (c) => c.open(openOptions),
        () => {},
      );
    }),
    close: guard('api.close', () => {
      void ui?.then(
        (c) => c.close(),
        () => {},
      );
    }),
    on: (event, listener) => {
      try {
        const set = listeners.get(event) ?? new Set<Listener>();
        set.add(listener);
        listeners.set(event, set);
      } catch (err) {
        report('api.on', err);
      }
      return () => listeners.get(event)?.delete(listener);
    },
  } satisfies OttoApi as OttoApi;
}
