/**
 * The npm entry (W-02): a framework-neutral core. React and Vue wrappers
 * follow in milestone 8.
 *
 *   import { Otto } from '@otto/widget';
 *   Otto.init({ projectKey: 'pk_live_…', apiUrl: 'https://otto.example.com' });
 */
import { createOtto } from './core/otto';
import type { UiModule, WatchModule } from './core/types';

export const Otto = createOtto({
  loadUi: () => import('./ui/index') as Promise<UiModule>,
  loadWatch: () => import('./watch/index') as Promise<WatchModule>,
});

export type {
  InitOptions,
  LauncherOptions,
  OpenOptions,
  OttoApi,
  OttoEvent,
} from './core/types';
