/**
 * Shared types and constants for the widget, API, worker and dashboard.
 *
 * This entry point must stay free of runtime dependencies (no zod), so the
 * widget can import it without growing its bundle. Zod schemas live in
 * `@otto/types/schemas`.
 */

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

/** W-06 */
export const FEEDBACK_TYPES = ['bug', 'idea', 'question', 'praise'] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

/** Who chose the feedback type: the reporter in the widget, or the AI (W-06). */
export const TYPE_SOURCES = ['user', 'ai'] as const;
export type TypeSource = (typeof TYPE_SOURCES)[number];

/**
 * D-01 statuses, plus `processing` (pipeline running) and `failed`
 * (the pipeline gave up; shown to the triager as "needs triage").
 */
export const SUBMISSION_STATUSES = [
  'new',
  'processing',
  /** The AI pipeline is done; the report is ready for Linear (milestone 6). */
  'triaged',
  'needs_info',
  'sent_to_linear',
  'merged',
  'ignored',
  'failed',
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const SUBMISSION_SOURCES = ['manual', 'friction', 'moment'] as const;
export type SubmissionSource = (typeof SUBMISSION_SOURCES)[number];

/** Severity rubric (A-03). */
export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Linear priority values: 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
export const SEVERITY_TO_LINEAR_PRIORITY = {
  critical: 1,
  high: 2,
  medium: 3,
  low: 4,
} as const satisfies Record<Severity, number>;

export const SENTIMENTS = ['positive', 'neutral', 'negative'] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

/** Why screening dropped a report (A-06). Ignored reports stay visible in the dashboard. */
export const SCREEN_REASONS = ['empty', 'gibberish', 'spam', 'abuse', 'test'] as const;
export type ScreenReason = (typeof SCREEN_REASONS)[number];

/** The model calls `packages/ai` makes. */
export const AI_TASKS = ['screen', 'understand', 'judge', 'embed', 'followup'] as const;
export type AiTask = (typeof AI_TASKS)[number];

/**
 * How one attempt at a model call ended. A failed first attempt is retried
 * once; `over_budget` means the call was skipped because the workspace has
 * spent its monthly token budget.
 */
export const AI_CALL_OUTCOMES = [
  'ok',
  'invalid_output',
  'refused',
  'error',
  'over_budget',
] as const;
export type AiCallOutcome = (typeof AI_CALL_OUTCOMES)[number];

/** The duplicate judge's answer for one candidate (A-04). */
export const DUPLICATE_VERDICTS = ['same', 'related', 'different'] as const;
export type DuplicateVerdict = (typeof DUPLICATE_VERDICTS)[number];

/**
 * What deduplication decided (A-04, D-03). `merge`: the same problem as an
 * open issue, so it becomes a Customer Request there. `possible_duplicate`: a
 * new issue, labelled and linked as related to the closest match.
 */
export const DUPLICATE_DECISIONS = ['merge', 'possible_duplicate', 'new'] as const;
export type DuplicateDecision = (typeof DUPLICATE_DECISIONS)[number];

/** D-06 */
export const MEMBER_ROLES = ['owner', 'admin', 'member'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/** How a submission relates to a Linear issue. */
export const LINEAR_LINK_KINDS = [
  /** Otto created the issue for this submission (L-02). */
  'created',
  /** Merged into an existing issue as a Customer Request (L-03). */
  'merged',
  /** New issue labelled possible-duplicate, linked as related to the closest match. */
  'related',
] as const;
export type LinearLinkKind = (typeof LINEAR_LINK_KINDS)[number];

/** Linear workflow state types. */
export const LINEAR_STATE_TYPES = [
  'triage',
  'backlog',
  'unstarted',
  'started',
  'completed',
  'canceled',
] as const;
export type LinearStateType = (typeof LINEAR_STATE_TYPES)[number];

export const LINEAR_CONNECTION_STATUSES = ['active', 'revoked', 'error'] as const;
export type LinearConnectionStatus = (typeof LINEAR_CONNECTION_STATUSES)[number];

export const PROMPT_RULE_KINDS = ['friction', 'moment'] as const;
export type PromptRuleKind = (typeof PROMPT_RULE_KINDS)[number];

/** P-06. No outcome recorded means the prompt was shown and ignored. */
export const PROMPT_OUTCOMES = ['answered', 'dismissed', 'muted'] as const;
export type PromptOutcome = (typeof PROMPT_OUTCOMES)[number];

/** P-01 (core) and P-02 (extended). */
export const FRICTION_KINDS = [
  'rage_click',
  'repeated_error',
  'failed_request_after_action',
  'dead_click',
  'form_abandon',
  'navigation_loop',
  'long_idle',
] as const;
export type FrictionKind = (typeof FRICTION_KINDS)[number];

/** P-01: the signals the widget detects today. The others are P-02 (later). */
/**
 * Asked about every time it happens, ignoring the per-visit, 7-day and
 * "not now" limits (decided 2026-12-23): someone rage clicking is stuck right
 * now. "Don't ask again" and the page blocklist still apply. Errors and failed
 * requests can fire without the person doing anything, so they keep the limits.
 */
export const ALWAYS_ASK_KIND: FrictionKind = 'rage_click';

export const CORE_FRICTION_KINDS = [
  'rage_click',
  'repeated_error',
  'failed_request_after_action',
] as const satisfies readonly FrictionKind[];
export type CoreFrictionKind = (typeof CORE_FRICTION_KINDS)[number];

/**
 * P-01 → Linear: a page and element (or error message) where people get stuck
 * this often in a week becomes a Linear issue, checked once a day.
 */
export const FRICTION_ISSUES = {
  threshold: 10,
  windowDays: 7,
  /** At most one "still happening" comment per issue in this many days. */
  commentEveryDays: 7,
} as const;

/** Error messages kept with repeated-error signals, after redaction. */
export const SIGNAL_ERROR_MAX = 200;

export const PROMPT_LIMITS = {
  questionMaxLength: 120,
  /** Signals the widget sends in one batch. */
  signalsPerBatch: 20,
  rulesPerProject: 20,
  patternsPerList: 20,
  patternMaxLength: 200,
  maxDelayMs: 60_000,
} as const;

export const DEFAULT_PROMPT_QUESTION = 'Something not working here?';

/**
 * Proactive prompts are always on (decided 2026-12-22). Without rules of its
 * own, a project uses this one: every signal, every page, the default question.
 */
export const DEFAULT_PROMPT_RULE: WidgetPromptRule = {
  id: 'default',
  question: DEFAULT_PROMPT_QUESTION,
  kinds: [...CORE_FRICTION_KINDS],
  include: [],
  exclude: [],
  plans: [],
  sampleRate: 1,
  delayMs: 0,
};

/**
 * P-05: does a URL match a page pattern? `*` matches anything. A pattern
 * starting with `/` is matched against the path and query only, so
 * `/settings*` works on any host; other patterns against the whole URL.
 * Case is ignored.
 */
export function matchesPattern(url: string, pattern: string): boolean {
  const p = pattern.trim();
  if (!p) return false;
  let target = url;
  if (p.startsWith('/')) {
    const at = url.indexOf('/', url.indexOf('//') + 2);
    target = url.includes('//') ? (at < 0 ? '/' : url.slice(at)) : url;
  }
  const re = new RegExp(
    `^${p
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
    'i',
  );
  return re.test(target);
}

export const matchesAny = (url: string, patterns: readonly string[]) =>
  patterns.some((p) => matchesPattern(url, p));

export const ACTOR_TYPES = ['user', 'system', 'linear'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

// ---------------------------------------------------------------------------
// Capture limits (C-05, C-06, C-07)
// ---------------------------------------------------------------------------

export const CAPTURE_LIMITS = {
  consoleEntries: 50,
  networkEntries: 20,
  trailActions: 30,
  slowRequestMs: 3000,
  textMaxLength: 5000,
  elementTextMaxLength: 200,
  stackMaxLength: 4000,
  /** Keys accepted from `setContext()`. */
  contextKeys: 50,
} as const;

/**
 * P-07: live follow-up questions before sending. One round only: the widget
 * asks, the person answers or skips, then the feedback is sent. Since
 * 2026-12-23 the AI asks one question with tap-to-answer choices.
 */
export const FOLLOWUP_LIMITS = {
  /** Questions stored with a submission. Older widgets asked up to two. */
  questions: 2,
  /** Questions asked now: one, with choices. */
  asked: 1,
  /** Tap-to-answer choices offered with the question. */
  choices: 3,
  choiceMaxLength: 40,
  questionMaxLength: 200,
  answerMaxLength: 1000,
  /** Below this actionability (0 to 1) the AI asks questions. */
  threshold: 0.6,
  /** The widget sends without questions if the check takes longer. */
  timeoutMs: 4000,
} as const;

/** Body of `POST /v1/followups`: the draft, before it is sent. */
export interface FollowupRequest {
  text: string;
  type?: FeedbackType;
  evidence: {
    env: EnvInfo;
    console?: ConsoleEntry[];
    network?: NetworkEntry[];
    trail?: TrailAction[];
    element?: ElementInfo;
  };
}

/** P-07: the one question to ask, with short answers to tap. */
export interface FollowupAsk {
  question: string;
  /** 2 or 3 short answers; may be empty, then the person types. */
  choices: string[];
}

/**
 * An open issue that looks like the same problem ("Others reported this too").
 * Only issues from the same project that Otto sent or merged feedback into.
 */
export interface KnownIssueMatch {
  /** Otto's own ID for the issue (not Linear's), sent back with the feedback. */
  id: string;
  /** Short, neutral description written for the public: no names or numbers. */
  title: string;
}

export interface FollowupResponse {
  /** Older widgets read this: the question text only. Empty when there is none. */
  questions: string[];
  ask?: FollowupAsk;
  match?: KnownIssueMatch;
}

/** The person's answer to "Others reported this too". */
export interface KnownIssueAnswer {
  id: string;
  /** True for "Yes, that's it": the feedback joins that issue. */
  same: boolean;
}

export const KNOWN_ISSUE = {
  /** Least similarity (0 to 1) before the fast model is asked to confirm. */
  minSimilarity: 0.7,
  /** Issues the fast model looks at. */
  candidates: 3,
  publicTitleMaxLength: 80,
} as const;

// ---------------------------------------------------------------------------
// Ingest API contract (milestone 2)
// ---------------------------------------------------------------------------

/** Header that carries the project's public key. */
export const PUBLIC_KEY_HEADER = 'x-otto-key';

/** Screenshot uploads (C-01). */
export const UPLOAD_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type UploadContentType = (typeof UPLOAD_CONTENT_TYPES)[number];
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;

/** Response to `POST /v1/uploads`: PUT the file to `url` with exactly these headers. */
export interface UploadTicket {
  key: string;
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: string;
}

/** Response to `POST /v1/submissions` (N-03: `ref` is shown to the reporter). */
export interface SubmissionReceipt {
  id: string;
  ref: string;
  status: SubmissionStatus;
}

export const API_ERROR_CODES = [
  'missing_key',
  'invalid_key',
  'origin_not_allowed',
  'rate_limited',
  'payload_too_large',
  'invalid_json',
  'invalid_payload',
  'invalid_screenshot_key',
  'invalid_prompt_event',
  'storage_unavailable',
  'not_found',
  'internal_error',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export interface ApiError {
  error: {
    code: ApiErrorCode;
    message: string;
    /** Field path to message, for `invalid_payload`. */
    fields?: Record<string, string>;
  };
}

/** Response to `GET /v1/config`: what the widget needs to render and capture. */
export interface WidgetConfig {
  branding: Branding;
  /** Project privacy masks, added to the built-in ones (inputs, passwords, `data-private`). */
  maskSelectors: string[];
  screenshots: boolean;
  /** P-07: ask follow-up questions when feedback is vague. */
  followups: boolean;
  /** P-03, P-05, P-06. Always sent by the API; missing only when it could not be reached. */
  prompts?: WidgetPrompts;
}

/** A friction rule as the widget sees it: public, no names or ids of people. */
export interface WidgetPromptRule {
  id: string;
  question: string;
  kinds: FrictionKind[];
  /** Page patterns to include; empty means every page. */
  include: string[];
  exclude: string[];
  /** Account plans to include (from `identify()`); empty means everyone. */
  plans: string[];
  /** 0 to 1. */
  sampleRate: number;
  delayMs: number;
}

export interface WidgetPrompts extends Omit<PromptSettings, 'enabled' | 'followups'> {
  rules: WidgetPromptRule[];
}

/** Body of `POST /v1/signals`: friction seen on a page (P-01), for hotspots. */
export interface SignalBatch {
  /** `error`: the message, for repeated errors only (P-01 → Linear groups by it). */
  signals: { kind: FrictionKind; url: string; selector?: string; error?: string }[];
}

/** Body of `POST /v1/prompts`: may the widget show this prompt now? (P-06) */
export interface PromptRequest {
  ruleId: string;
  kind: FrictionKind;
  url: string;
  anonymousId: string;
  userId?: string;
}

export type PromptDecision =
  | { show: true; eventId: string }
  | { show: false; reason: 'off' | 'blocked_page' | 'muted' | 'cooldown' | 'too_soon' };

/** Body of `POST /v1/prompts/{eventId}/outcome`. */
export interface PromptOutcomeReport {
  anonymousId: string;
  outcome: 'dismissed' | 'muted';
}

/** Body of `POST /v1/widget-errors`: the widget's own errors, never host page data. */
export interface WidgetErrorReport {
  /** Where in the widget it happened, e.g. `capture.console` or `ui.submit`. */
  where: string;
  name: string;
  message: string;
  stack?: string;
  version: string;
}

// ---------------------------------------------------------------------------
// Evidence captured by the widget
//
// Privacy rule: none of these shapes has a field for typed input values,
// password contents, or request/response bodies. The zod schemas are strict,
// so a payload that tries to send one is rejected.
// ---------------------------------------------------------------------------

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** C-03 */
export interface ElementInfo {
  selector: string;
  xpath?: string;
  /** Visible text, truncated. Never the value of an input. */
  text?: string;
  tagName: string;
  boundingBox: BoundingBox;
  /** React or Vue component name, when detectable. */
  componentName?: string;
}

/** C-04 */
export interface EnvInfo {
  url: string;
  route?: string;
  title?: string;
  browser?: string;
  browserVersion?: string;
  os?: string;
  viewport: { width: number; height: number };
  pixelRatio: number;
  locale?: string;
  timezone?: string;
  appVersion?: string;
}

/** C-05 */
export interface ConsoleEntry {
  level: 'error' | 'warn';
  message: string;
  stack?: string;
  /** Unhandled exception or promise rejection rather than a console call. */
  unhandled?: boolean;
  at: string;
}

/** C-06. Query values are scrubbed; bodies are never captured. */
export interface NetworkEntry {
  method: string;
  url: string;
  /** 0 when the request failed before a response (network error, CORS). */
  status: number;
  durationMs: number;
  at: string;
}

/** C-07. Typed values are never recorded. */
export type TrailAction =
  | { kind: 'click'; selector: string; text?: string; at: string }
  | { kind: 'route_change'; from?: string; to: string; at: string }
  | { kind: 'form_submit'; selector: string; at: string }
  | { kind: 'scroll_bottom'; url: string; at: string };

/** C-02 (Should). Coordinates are relative to the screenshot. */
export type Annotation =
  | { kind: 'arrow'; from: [number, number]; to: [number, number]; color?: string }
  | { kind: 'box'; box: BoundingBox; color?: string }
  | { kind: 'freehand'; points: [number, number][]; color?: string }
  | { kind: 'text'; at: [number, number]; text: string; color?: string }
  | { kind: 'blur'; box: BoundingBox };

/** C-11 (Should). Points at an object in file storage, never a signed URL. */
export interface AttachmentRef {
  key: string;
  contentType: string;
  sizeBytes: number;
  name?: string;
}

// ---------------------------------------------------------------------------
// identify() (C-08)
// ---------------------------------------------------------------------------

export type Traits = Record<string, string | number | boolean | null>;

export interface IdentifyUser {
  id: string;
  name?: string;
  email?: string;
  /** ISO 8601 date. */
  signedUpAt?: string;
  traits?: Traits;
}

export interface IdentifyAccount {
  id: string;
  /** Company name. */
  name?: string;
  plan?: string;
  /** Monthly recurring revenue in minor units (cents). */
  mrrCents?: number;
  /** ISO 4217 code. */
  currency?: string;
  traits?: Traits;
}

// ---------------------------------------------------------------------------
// AI output
// ---------------------------------------------------------------------------

/**
 * A reproduction step must cite where it came from: an action in the trail
 * (by index) or words in the report. The AI may not invent steps.
 */
export interface ReproStep {
  text: string;
  source: { kind: 'trail'; index: number } | { kind: 'report'; quote: string };
}

/** P-07: a follow-up question asked in the widget and the reporter's answer. */
export interface Followup {
  question: string;
  /** Missing when the person skipped it. */
  answer?: string;
}

// ---------------------------------------------------------------------------
// Settings stored as jsonb
// ---------------------------------------------------------------------------

export interface WorkspaceSettings {
  /** BCP 47 language that reports are translated into (A-08). Default `en`. */
  language?: string;
  /** Similarity thresholds for duplicate detection (A-04). Defaults 0.90 and 0.75. */
  dedupe?: { mergeThreshold?: number; relatedThreshold?: number };
  /**
   * When a report's priority goes up one level (A-03): at least this many
   * reports of the same problem (default 5), or an account paying at least
   * this much a month in minor units (default 100000, so 1000.00).
   */
  priority?: { manyReports?: number; highMrrMinor?: number };
}

/**
 * W-03. The widget always looks like Otto (decided 2026-12-23): no project
 * name, colour, logo or wording of its own. A project only places or hides
 * the button. Older stored settings may hold more fields; they are ignored.
 */
export interface Branding {
  launcher?: {
    position?: 'bottom-right' | 'bottom-left';
    hidden?: boolean;
  };
}

/** Masked in screenshots and never captured in the trail. */
export interface PrivacyMasks {
  selectors: string[];
  /** C-01. Screenshots are on unless this is false. */
  screenshots?: boolean;
}

/** P-06 */
export interface PromptSettings {
  /** Not used: prompts are always on (decided 2026-12-22). Kept so stored settings still parse. */
  enabled: boolean;
  maxPerSession: number;
  maxPerUserDays: number;
  dismissCooldownDays: number;
  /** URL patterns where proactive prompts never show. `*` matches anything. */
  urlBlocklist: string[];
  /** Not used: follow-up questions are always on (decided 2026-12-22). */
  followups?: boolean;
}

export const DEFAULT_PROMPT_SETTINGS: PromptSettings = {
  enabled: false,
  maxPerSession: 1,
  maxPerUserDays: 7,
  dismissCooldownDays: 30,
  urlBlocklist: ['*/checkout*', '*/payment*'],
};

/** P-05. `event`, traits and `minOccurrences` are for moment prompts (P-04, later). */
export interface PromptConditions {
  /** Pages to include; missing or empty means every page. */
  urlPatterns?: string[];
  excludeUrlPatterns?: string[];
  /** Account plans from `identify()`; missing or empty means everyone. */
  accountPlans?: string[];
  event?: string;
  frictionKinds?: FrictionKind[];
  userTraits?: Traits;
  accountTraits?: Traits;
  minOccurrences?: number;
}
