/**
 * Deterministic seed data with fixed IDs, so tests and local links can rely on
 * them. Every submission status, type and source appears at least once.
 */
import {
  type ConsoleEntry,
  DEFAULT_PROMPT_SETTINGS,
  type EnvInfo,
  type FeedbackType,
  type NetworkEntry,
  type ReproStep,
  type ScreenReason,
  type Severity,
  type SubmissionSource,
  type SubmissionStatus,
  type TrailAction,
  type Traits,
} from '@otto/types';

/** Fixed UUID in v7 layout: group identifies the table, n the row. */
export const seedId = (group: number, n: number) =>
  `0193e000-${group.toString(16).padStart(4, '0')}-7000-8000-${n.toString(16).padStart(12, '0')}`;

const G = {
  workspace: 1,
  user: 2,
  member: 3,
  project: 4,
  account: 5,
  reporter: 6,
  rule: 7,
  promptEvent: 8,
  submission: 9,
  aiResult: 10,
  linearIssue: 11,
  linearLink: 12,
  event: 13,
  notification: 14,
  friction: 15,
} as const;

const BASE_TIME = Date.parse('2026-12-01T09:00:00.000Z');
/** Seed timestamps, `hours` after the base time. */
export const at = (hours: number) => new Date(BASE_TIME + hours * 3_600_000);
const iso = (hours: number) => at(hours).toISOString();

export const ids = {
  aux: seedId(G.workspace, 1),
  demo: seedId(G.workspace, 2),
  auxWebsite: seedId(G.project, 1),
  demoApp: seedId(G.project, 2),
};

export const SEED_PUBLIC_KEYS = {
  auxWebsite: 'pk_test_seedAuxWebsite0000000001',
  demoApp: 'pk_test_seedDemoApp0000000000001',
};

export const workspaces = [
  { id: ids.aux, name: 'AUX', slug: 'aux' },
  { id: ids.demo, name: 'Demo client', slug: 'demo-client' },
];

export const users = [
  { id: seedId(G.user, 1), email: 'owner@aux.test', name: 'AUX Owner', emailVerified: true },
  { id: seedId(G.user, 2), email: 'designer@aux.test', name: 'AUX Designer', emailVerified: true },
];

export const members = [
  { id: seedId(G.member, 1), workspaceId: ids.aux, userId: users[0]!.id, role: 'owner' as const },
  { id: seedId(G.member, 2), workspaceId: ids.aux, userId: users[1]!.id, role: 'member' as const },
  { id: seedId(G.member, 3), workspaceId: ids.demo, userId: users[0]!.id, role: 'owner' as const },
];

const LOCAL_ORIGINS = ['http://localhost:3000', 'http://localhost:4173', 'http://localhost:5173'];

export const projects = [
  {
    id: ids.auxWebsite,
    workspaceId: ids.aux,
    name: 'AUX website',
    publicKey: SEED_PUBLIC_KEYS.auxWebsite,
    allowedDomains: LOCAL_ORIGINS,
    branding: { displayName: 'AUX' },
    privacyMasks: { selectors: ['[data-private]', '.billing-details'] },
    promptSettings: DEFAULT_PROMPT_SETTINGS,
  },
  {
    id: ids.demoApp,
    workspaceId: ids.demo,
    name: 'Demo app',
    publicKey: SEED_PUBLIC_KEYS.demoApp,
    allowedDomains: LOCAL_ORIGINS,
    // The playground plays a client app called Northwind.
    branding: { displayName: 'Northwind' },
    privacyMasks: { selectors: ['[data-private]', '.billing-details'] },
    promptSettings: DEFAULT_PROMPT_SETTINGS,
  },
];

const acct = (n: number, externalId: string, name: string, plan: string, mrrCents: number) => ({
  id: seedId(G.account, n),
  workspaceId: ids.aux,
  projectId: ids.auxWebsite,
  externalId,
  name,
  plan,
  mrrCents,
  currency: 'USD',
});

export const hostAccounts = [
  acct(1, 'acc_northwind', 'Northwind Traders', 'pro', 49_900),
  acct(2, 'acc_globex', 'Globex', 'enterprise', 250_000),
  acct(3, 'acc_initech', 'Initech', 'starter', 4_900),
];

const [northwind, globex, initech] = hostAccounts as [
  (typeof hostAccounts)[0],
  (typeof hostAccounts)[0],
  (typeof hostAccounts)[0],
];

const noTraits: Traits = {};

export const reporters = [
  {
    id: seedId(G.reporter, 1),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    externalId: 'user_ada',
    email: 'ada@northwind.test',
    name: 'Ada Park',
    hostAccountId: northwind.id,
    signedUpAt: at(-24 * 90),
    traits: { role: 'admin' } as Traits,
  },
  {
    id: seedId(G.reporter, 2),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    externalId: 'user_bo',
    email: 'bo@globex.test',
    name: 'Bo Mensah',
    hostAccountId: globex.id,
    signedUpAt: at(-24 * 400),
    traits: { role: 'analyst' } as Traits,
  },
  {
    id: seedId(G.reporter, 3),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    externalId: 'user_cy',
    email: 'cy@initech.test',
    name: 'Cy Naidoo',
    hostAccountId: initech.id,
    signedUpAt: at(-24 * 10),
    traits: noTraits,
  },
  {
    id: seedId(G.reporter, 4),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    anonymousId: 'anon_7f3k2m9q',
    email: 'visitor@example.test',
    traits: noTraits,
  },
  {
    id: seedId(G.reporter, 5),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    anonymousId: 'anon_x81b4c0d',
    traits: noTraits,
  },
];

const r = (n: number) => reporters[n - 1]!.id;

export const promptRules = [
  {
    id: seedId(G.rule, 1),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    name: 'Rage click or failed save',
    kind: 'friction' as const,
    conditions: { frictionKinds: ['rage_click' as const, 'failed_request_after_action' as const] },
    question: 'Something not working here?',
    sampleRate: 1,
  },
  {
    id: seedId(G.rule, 2),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    name: 'After onboarding',
    kind: 'moment' as const,
    conditions: { event: 'onboarding_completed' },
    question: 'How easy was it to get set up?',
    sampleRate: 0.5,
    delayMs: 2000,
  },
];

export const promptEvents = [
  {
    id: seedId(G.promptEvent, 1),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    ruleId: promptRules[0]!.id,
    reporterId: r(1),
    url: 'http://localhost:5173/reports',
    frictionKind: 'rage_click' as const,
    shownAt: at(3),
    outcome: 'answered' as const,
    outcomeAt: at(3),
  },
  {
    id: seedId(G.promptEvent, 2),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    ruleId: promptRules[1]!.id,
    reporterId: r(3),
    url: 'http://localhost:5173/onboarding/done',
    shownAt: at(20),
    outcome: 'answered' as const,
    outcomeAt: at(20),
  },
  {
    id: seedId(G.promptEvent, 3),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    ruleId: promptRules[0]!.id,
    anonymousId: 'anon_x81b4c0d',
    reporterId: r(5),
    url: 'http://localhost:5173/pricing',
    frictionKind: 'rage_click' as const,
    shownAt: at(30),
    outcome: 'dismissed' as const,
    outcomeAt: at(30),
  },
];

export const frictionSignals = [
  {
    id: seedId(G.friction, 1),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    kind: 'rage_click' as const,
    url: '/reports',
    selector: 'button[data-testid="export"]',
    count: 14,
    firstSeenAt: at(1),
    lastSeenAt: at(40),
  },
  {
    id: seedId(G.friction, 2),
    workspaceId: ids.aux,
    projectId: ids.auxWebsite,
    kind: 'failed_request_after_action' as const,
    url: '/settings/billing',
    selector: 'form#billing button[type="submit"]',
    count: 3,
    firstSeenAt: at(12),
    lastSeenAt: at(36),
  },
];

// ---------------------------------------------------------------------------
// Submissions
// ---------------------------------------------------------------------------

export const seedEnv = (path: string, extra: Partial<EnvInfo> = {}): EnvInfo => ({
  url: `http://localhost:5173${path}`,
  route: path,
  title: 'AUX',
  browser: 'Chrome',
  browserVersion: '143',
  os: 'macOS',
  viewport: { width: 1440, height: 900 },
  pixelRatio: 2,
  locale: 'en-ZA',
  timezone: 'Africa/Johannesburg',
  appVersion: '2026.12.1',
  ...extra,
});

interface SeedSubmission {
  n: number;
  reporter?: number;
  type: FeedbackType | null;
  typeSource?: 'user' | 'ai';
  text: string;
  status: SubmissionStatus;
  source: SubmissionSource;
  promptEvent?: number;
  path: string;
  hours: number;
  priority?: number;
  /** Set with status `ignored`. */
  screenReason?: ScreenReason;
  console?: ConsoleEntry[];
  network?: NetworkEntry[];
  trail?: TrailAction[];
  ai?: {
    title: string;
    summary: string;
    severity: Severity;
    area: string;
    actionability: number;
    reproSteps?: ReproStep[];
    expected?: string;
    actual?: string;
    missingInfo?: string[];
  };
  linear?: { issue: number; kind: 'created' | 'merged' | 'related' };
}

const exportTrail = (h: number): TrailAction[] => [
  { kind: 'route_change', from: '/', to: '/reports', at: iso(h - 0.02) },
  { kind: 'click', selector: 'button[data-testid="filter"]', text: 'Filter', at: iso(h - 0.015) },
  {
    kind: 'click',
    selector: 'button[data-testid="export"]',
    text: 'Export CSV',
    at: iso(h - 0.01),
  },
];

const exportErrors = (h: number) => ({
  console: [
    {
      level: 'error' as const,
      message: "TypeError: Cannot read properties of undefined (reading 'rows')",
      stack: 'at exportCsv (reports.js:212:18)',
      unhandled: true,
      at: iso(h - 0.01),
    },
  ],
  network: [
    {
      method: 'POST',
      url: '/api/reports/export?filter=',
      status: 500,
      durationMs: 840,
      at: iso(h - 0.01),
    },
  ],
});

const exportRepro: ReproStep[] = [
  { text: 'Open Reports', source: { kind: 'trail', index: 0 } },
  { text: 'Apply a filter', source: { kind: 'trail', index: 1 } },
  { text: 'Click Export CSV', source: { kind: 'trail', index: 2 } },
];

export const seedSubmissions: SeedSubmission[] = [
  {
    n: 1,
    reporter: 1,
    type: 'bug',
    typeSource: 'ai',
    text: 'Export to CSV does nothing when I have a filter on',
    status: 'sent_to_linear',
    source: 'friction',
    promptEvent: 1,
    path: '/reports',
    hours: 3,
    priority: 2,
    trail: exportTrail(3),
    ...exportErrors(3),
    ai: {
      title: 'Export to CSV fails on filtered reports',
      summary:
        'Clicking Export CSV with a filter applied throws and the export request returns 500.',
      severity: 'high',
      area: 'Reports',
      actionability: 0.92,
      reproSteps: exportRepro,
      expected: 'A CSV of the filtered rows downloads',
      actual: 'Nothing happens; the export request fails with 500',
    },
    linear: { issue: 1, kind: 'created' },
  },
  {
    n: 2,
    reporter: 2,
    type: 'bug',
    typeSource: 'user',
    text: "CSV export broken again, can't send the board pack",
    status: 'merged',
    source: 'manual',
    path: '/reports',
    hours: 9,
    priority: 2,
    trail: exportTrail(9),
    ...exportErrors(9),
    ai: {
      title: 'Export to CSV fails on filtered reports',
      summary: 'Same export failure as OT-000001, reported by a second account.',
      severity: 'high',
      area: 'Reports',
      actionability: 0.85,
      reproSteps: exportRepro,
    },
    linear: { issue: 1, kind: 'merged' },
  },
  {
    n: 3,
    reporter: 3,
    type: 'idea',
    typeSource: 'user',
    text: 'Would love a dark mode for the dashboard, I work late',
    status: 'sent_to_linear',
    source: 'moment',
    promptEvent: 2,
    path: '/onboarding/done',
    hours: 20,
    priority: 4,
    ai: {
      title: 'Add a dark mode to the dashboard',
      summary: 'Reporter works late and wants a dark theme.',
      severity: 'low',
      area: 'Dashboard',
      actionability: 0.7,
    },
    linear: { issue: 2, kind: 'created' },
  },
  {
    n: 4,
    reporter: 4,
    type: 'bug',
    typeSource: 'ai',
    text: 'The save button on billing settings spins forever',
    status: 'sent_to_linear',
    source: 'manual',
    path: '/settings/billing',
    hours: 26,
    priority: 3,
    trail: [
      { kind: 'route_change', to: '/settings/billing', at: iso(25.98) },
      { kind: 'form_submit', selector: 'form#billing', at: iso(25.99) },
    ],
    network: [
      { method: 'PUT', url: '/api/billing', status: 0, durationMs: 30_000, at: iso(25.99) },
    ],
    ai: {
      title: 'Billing settings save never completes',
      summary: 'Saving billing settings times out after 30 s with no error shown.',
      severity: 'medium',
      area: 'Billing',
      actionability: 0.78,
      reproSteps: [
        { text: 'Open billing settings', source: { kind: 'trail', index: 0 } },
        { text: 'Submit the billing form', source: { kind: 'trail', index: 1 } },
      ],
    },
    linear: { issue: 3, kind: 'related' },
  },
  {
    n: 5,
    reporter: 5,
    type: null,
    text: 'it doesnt work',
    status: 'needs_info',
    source: 'manual',
    path: '/pricing',
    hours: 31,
    ai: {
      title: 'Unclear problem on the pricing page',
      summary: 'Report too short to act on.',
      severity: 'low',
      area: 'Marketing site',
      actionability: 0.12,
      missingInfo: ['what the reporter was trying to do', 'what happened instead'],
    },
  },
  {
    n: 6,
    reporter: 1,
    type: 'question',
    typeSource: 'user',
    text: 'How do I add a second admin to our account?',
    status: 'new',
    source: 'manual',
    path: '/settings/team',
    hours: 44,
  },
  {
    n: 7,
    reporter: 2,
    type: 'praise',
    typeSource: 'user',
    text: 'The new report builder is brilliant, saved me an hour',
    status: 'processing',
    source: 'manual',
    path: '/reports/builder',
    hours: 45,
  },
  {
    n: 8,
    reporter: 5,
    type: null,
    text: 'buy cheap followers at example dot com',
    status: 'ignored',
    screenReason: 'spam',
    source: 'manual',
    path: '/',
    hours: 12,
  },
  {
    n: 9,
    reporter: 3,
    type: 'bug',
    typeSource: 'user',
    text: 'Chart tooltips are cut off on the right edge',
    status: 'failed',
    source: 'manual',
    path: '/dashboard',
    hours: 38,
  },
  {
    n: 10,
    type: 'bug',
    typeSource: 'ai',
    text: 'Contact form says sent but I never got a reply email',
    status: 'triaged',
    source: 'manual',
    path: '/contact',
    hours: 46,
    priority: 3,
    ai: {
      title: 'Contact form confirms sending but no reply email arrives',
      summary:
        'The contact form shows a success message, but the confirmation email never arrives.',
      severity: 'medium',
      area: 'Contact form',
      actionability: 0.5,
      reproSteps: [
        {
          text: 'Send the contact form',
          source: { kind: 'report', quote: 'Contact form says sent' },
        },
      ],
      missingInfo: ['which email address was used'],
    },
  },
];

export const submissionId = (n: number) => seedId(G.submission, n);
export const submissionRef = (n: number) => `OT-${n.toString().padStart(6, '0')}`;
export const reporterId = r;
export const promptEventId = (n: number) => promptEvents[n - 1]!.id;
export const aiResultId = (n: number) => seedId(G.aiResult, n);
export const linearLinkId = (n: number) => seedId(G.linearLink, n);
export const eventId = (n: number) => seedId(G.event, n);
export const notificationId = (n: number) => seedId(G.notification, n);

export const linearIssues = [
  {
    id: seedId(G.linearIssue, 1),
    workspaceId: ids.aux,
    linearIssueId: 'lin_issue_seed_0001',
    identifier: 'AUX-101',
    teamId: 'lin_team_seed_web',
    title: 'Export to CSV fails on filtered reports',
    stateType: 'completed' as const,
    url: 'https://linear.app/aux/issue/AUX-101',
    customerNeedCount: 2,
  },
  {
    id: seedId(G.linearIssue, 2),
    workspaceId: ids.aux,
    linearIssueId: 'lin_issue_seed_0002',
    identifier: 'AUX-102',
    teamId: 'lin_team_seed_web',
    title: 'Add a dark mode to the dashboard',
    stateType: 'triage' as const,
    url: 'https://linear.app/aux/issue/AUX-102',
    customerNeedCount: 1,
  },
  {
    id: seedId(G.linearIssue, 3),
    workspaceId: ids.aux,
    linearIssueId: 'lin_issue_seed_0003',
    identifier: 'AUX-103',
    teamId: 'lin_team_seed_web',
    title: 'Billing settings save never completes',
    stateType: 'started' as const,
    url: 'https://linear.app/aux/issue/AUX-103',
    customerNeedCount: 1,
  },
];
