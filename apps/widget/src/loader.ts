/**
 * The script-tag entry (W-01): `<script async src="…/w/v1/loader.js" data-project="pk_…">`.
 *
 * Small on purpose (budget: 5 KB gzipped). It installs `window.Otto`, starts
 * capture and shows the launcher. The panel UI (`ui.js`) loads on first open.
 *
 * Calls made before this script arrives are queued by the optional stub:
 *   window.Otto = window.Otto || { q: [] };
 *   ['init','identify','setContext','setConsent','track','open','close','on']
 *     .forEach(m => Otto[m] = Otto[m] || ((...a) => Otto.q.push([m, a])));
 */
import { createOtto } from './core/otto';
import { report } from './core/safe';
import type { OttoApi, UiModule, WatchModule } from './core/types';

type Queued = [keyof OttoApi, unknown[]];
type Stub = { q?: Queued[] };

(() => {
  try {
    const w = window as Window & { Otto?: OttoApi | Stub };
    const existing = w.Otto;
    if (existing && 'version' in existing) return; // Loaded twice: keep the first.

    const script = document.currentScript as HTMLScriptElement | null;
    const src = script?.src || location.href;
    const otto = createOtto({
      defaultApiUrl: new URL(src).origin,
      loadUi: () => import(/* @vite-ignore */ new URL('ui.js', src).href) as Promise<UiModule>,
      loadWatch: () =>
        import(/* @vite-ignore */ new URL('watch.js', src).href) as Promise<WatchModule>,
    });
    const queue = (existing as Stub | undefined)?.q ?? [];
    w.Otto = otto;

    const data = script?.dataset;
    if (data?.project) {
      otto.init({
        projectKey: data.project,
        ...(data.api ? { apiUrl: data.api } : {}),
        ...(data.release ? { release: data.release } : {}),
        consent: data.consent !== 'false',
        ...(data.launcher === 'hidden' ? { launcher: { hidden: true } } : {}),
      });
    }
    for (const [method, args] of queue) {
      const fn = otto[method];
      if (typeof fn === 'function') (fn as (...a: unknown[]) => unknown)(...args);
    }
  } catch (err) {
    report('loader', err);
  }
})();
