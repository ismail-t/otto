import type {
  ConsoleEntry,
  FeedbackType,
  IdentifyAccount,
  IdentifyUser,
  NetworkEntry,
  TrailAction,
  Traits,
  WidgetConfig,
} from '@otto/types';

export interface LauncherOptions {
  /** Hide the floating button; open the widget from your own button with `Otto.open()`. */
  hidden?: boolean;
  position?: 'bottom-right' | 'bottom-left';
  label?: string;
}

export interface InitOptions {
  /** The project's public key (`pk_live_…` or `pk_test_…`). */
  projectKey: string;
  /** Otto API origin. Defaults to the origin the loader was served from. */
  apiUrl?: string;
  /** App version or release, sent with every report (C-04). */
  release?: string;
  /**
   * Set to false to capture nothing (console, network, clicks, screenshots)
   * until `Otto.setConsent(true)`. People can still send feedback by hand.
   */
  consent?: boolean;
  user?: IdentifyUser;
  account?: IdentifyAccount;
  launcher?: LauncherOptions;
  theme?: 'light' | 'dark' | 'auto';
}

export interface OpenOptions {
  type?: FeedbackType;
  /** Text to start the report with. */
  text?: string;
}

export type OttoEvent = 'open' | 'close' | 'submitted' | 'error';
export type Listener = (data?: unknown) => void;

/** The public API on `window.Otto` and the npm package (W-02). */
export interface OttoApi {
  readonly version: string;
  init(options: InitOptions): void;
  /** C-08. Pass null to sign the user out. */
  identify(user: IdentifyUser | null, account?: IdentifyAccount | null): void;
  /** Extra key/value context sent with every report. Pass null to clear. */
  setContext(context: Traits | null): void;
  setConsent(granted: boolean): void;
  /** Accepted now; used by proactive prompts in milestone 7. */
  track(event: string, props?: Traits): void;
  open(options?: OpenOptions): void;
  close(): void;
  /** Returns a function that removes the listener. */
  on(event: OttoEvent, listener: Listener): () => void;
}

export interface Buffers {
  console: ConsoleEntry[];
  network: NetworkEntry[];
  trail: TrailAction[];
}

export interface Identity {
  user?: IdentifyUser;
  account?: IdentifyAccount;
  anonymousId: string;
  context?: Traits;
}

/** What the loader hands to the lazily loaded UI. */
export interface Core {
  readonly version: string;
  readonly root: ShadowRoot;
  readonly host: HTMLElement;
  readonly apiUrl: string;
  readonly projectKey: string;
  readonly config: WidgetConfig;
  /** `[data-private]` plus the project's masks, as one selector list. */
  readonly maskSelector: string;
  consent(): boolean;
  snapshot(): Buffers;
  /** App version from `init()`, for the environment info (C-04). */
  readonly release: string | undefined;
  identity(): Identity;
  selector(el: Element): string;
  report(where: string, err: unknown): void;
  emit(event: OttoEvent, data?: unknown): void;
  /** Keeps the launcher's aria-expanded in step with the panel. */
  setOpen(open: boolean): void;
  launcher(): HTMLElement | null;
  /** Loads and mounts the panel UI (proactive prompts use it for the toast). */
  ui(): Promise<UiController>;
}

/** A proactive prompt the watcher asks the UI to show (P-03). */
export interface PromptToast {
  eventId: string;
  question: string;
  /** Where the friction happened, if on an element. */
  element: Element | null;
  /** "Not now" or "Don't ask again". "Tell us" is recorded when the feedback arrives. */
  done(outcome: 'dismissed' | 'muted'): void;
}

export interface UiController {
  open(options?: OpenOptions): void;
  close(): void;
  toggle(): void;
  /** Shows a proactive prompt; false when the panel is open and it was not shown. */
  prompt(toast: PromptToast): boolean;
}

/** The lazily loaded friction watcher (P-01), loaded only when the project has prompts on. */
export interface WatchModule {
  watch(core: Core): void;
}

export interface UiModule {
  mount(core: Core): UiController;
}
