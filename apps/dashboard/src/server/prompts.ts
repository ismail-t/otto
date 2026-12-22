import {
  type Database,
  frictionSignals,
  inWorkspace,
  projects,
  promptEvents,
  promptRules,
} from '@otto/db';
import {
  CORE_FRICTION_KINDS,
  type CoreFrictionKind,
  DEFAULT_PROMPT_QUESTION,
  type FrictionKind,
  matchesAny,
  PROMPT_LIMITS,
  type PromptConditions,
  type PromptSettings,
} from '@otto/types';
import { and, asc, desc, eq, gte, isNull, sql } from 'drizzle-orm';

/*
 * Proactive prompts (P-03, P-05, P-06) and friction hotspots (P-01). The
 * ingest API caches a project's rules for up to a minute, so changes reach
 * live sites within that time.
 */

const DAY_MS = 86_400_000;

export interface RuleInput {
  name: string;
  question: string;
  kinds: CoreFrictionKind[];
  include: string[];
  exclude: string[];
  plans: string[];
  /** 0 to 1. */
  sampleRate: number;
  delayMs: number;
  active: boolean;
}

export interface Rule extends RuleInput {
  id: string;
}

const CORE = new Set<string>(CORE_FRICTION_KINDS);

function toRule(row: {
  id: string;
  name: string;
  question: string;
  conditions: PromptConditions;
  sampleRate: number;
  delayMs: number;
  active: boolean;
}): Rule {
  const c = row.conditions;
  return {
    id: row.id,
    name: row.name,
    question: row.question,
    kinds: (c.frictionKinds ?? [...CORE_FRICTION_KINDS]).filter((k): k is CoreFrictionKind =>
      CORE.has(k),
    ),
    include: c.urlPatterns ?? [],
    exclude: c.excludeUrlPatterns ?? [],
    plans: c.accountPlans ?? [],
    sampleRate: row.sampleRate,
    delayMs: row.delayMs,
    active: row.active,
  };
}

const ruleColumns = {
  id: promptRules.id,
  name: promptRules.name,
  question: promptRules.question,
  conditions: promptRules.conditions,
  sampleRate: promptRules.sampleRate,
  delayMs: promptRules.delayMs,
  active: promptRules.active,
};

/** Friction rules for a project, oldest first. Archived ones are left out. */
export async function listRules(db: Database, workspaceId: string, projectId: string) {
  const rows = await db
    .select(ruleColumns)
    .from(promptRules)
    .where(
      inWorkspace(
        promptRules,
        workspaceId,
        and(
          eq(promptRules.projectId, projectId),
          eq(promptRules.kind, 'friction'),
          isNull(promptRules.archivedAt),
        ),
      ),
    )
    .orderBy(asc(promptRules.createdAt));
  return rows.map(toRule);
}

function conditionsOf(input: RuleInput): PromptConditions {
  return {
    frictionKinds: input.kinds,
    ...(input.include.length ? { urlPatterns: input.include } : {}),
    ...(input.exclude.length ? { excludeUrlPatterns: input.exclude } : {}),
    ...(input.plans.length ? { accountPlans: input.plans } : {}),
  };
}

/** Creates a rule, or updates one when `ruleId` is given. False when the project or rule is not in this workspace. */
export async function saveRule(
  db: Database,
  workspaceId: string,
  projectId: string,
  ruleId: string | null,
  input: RuleInput,
): Promise<string | null> {
  const values = {
    name: input.name,
    question: input.question || DEFAULT_PROMPT_QUESTION,
    conditions: conditionsOf(input),
    sampleRate: input.sampleRate,
    delayMs: input.delayMs,
    active: input.active,
  };
  if (ruleId) {
    const rows = await db
      .update(promptRules)
      .set({ ...values, updatedAt: new Date() })
      .where(
        inWorkspace(
          promptRules,
          workspaceId,
          and(
            eq(promptRules.id, ruleId),
            eq(promptRules.projectId, projectId),
            isNull(promptRules.archivedAt),
          ),
        ),
      )
      .returning({ id: promptRules.id });
    return rows[0]?.id ?? null;
  }
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(inWorkspace(projects, workspaceId, eq(projects.id, projectId)));
  if (!project) return null;
  const [row] = await db
    .insert(promptRules)
    .values({ workspaceId, projectId, kind: 'friction', ...values })
    .returning({ id: promptRules.id });
  return row?.id ?? null;
}

/** Rules are archived, not deleted, so the prompts they showed keep their history. */
export async function archiveRule(
  db: Database,
  workspaceId: string,
  projectId: string,
  ruleId: string,
): Promise<boolean> {
  const rows = await db
    .update(promptRules)
    .set({ archivedAt: new Date(), active: false, updatedAt: new Date() })
    .where(
      inWorkspace(
        promptRules,
        workspaceId,
        and(eq(promptRules.id, ruleId), eq(promptRules.projectId, projectId)),
      ),
    )
    .returning({ id: promptRules.id });
  return rows.length > 0;
}

export type PromptLimits = Omit<PromptSettings, 'followups'>;

/** Saves the on/off switch and the limits, keeping settings this form does not edit. */
export async function savePromptSettings(
  db: Database,
  workspaceId: string,
  projectId: string,
  limits: PromptLimits,
): Promise<boolean> {
  const [current] = await db
    .select({ promptSettings: projects.promptSettings })
    .from(projects)
    .where(inWorkspace(projects, workspaceId, eq(projects.id, projectId)));
  if (!current) return false;
  await db
    .update(projects)
    .set({ promptSettings: { ...current.promptSettings, ...limits }, updatedAt: new Date() })
    .where(inWorkspace(projects, workspaceId, eq(projects.id, projectId)));
  return true;
}

/** Hotspot URLs are stored as host and path; patterns expect a full URL. */
const asUrl = (hotspot: string) => `https://${hotspot}`;

export interface Hotspot {
  projectId: string;
  projectName: string;
  kind: FrictionKind;
  url: string;
  selector: string;
  count: number;
  lastSeenAt: Date;
}

/** P-01: where people struggle, most signals first. */
export async function hotspots(
  db: Database,
  workspaceId: string,
  options: { days: number; projectId?: string; limit?: number; now?: Date },
): Promise<Hotspot[]> {
  const since = new Date((options.now ?? new Date()).getTime() - options.days * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const total = sql<number>`sum(${frictionSignals.count})::int`;
  const rows = await db
    .select({
      projectId: frictionSignals.projectId,
      projectName: projects.name,
      kind: frictionSignals.kind,
      url: frictionSignals.url,
      selector: frictionSignals.selector,
      count: total,
      lastSeenAt: sql<Date>`max(${frictionSignals.lastSeenAt})`,
    })
    .from(frictionSignals)
    .innerJoin(
      projects,
      and(
        eq(projects.id, frictionSignals.projectId),
        eq(projects.workspaceId, frictionSignals.workspaceId),
      ),
    )
    .where(
      inWorkspace(
        frictionSignals,
        workspaceId,
        and(
          gte(frictionSignals.day, since),
          options.projectId ? eq(frictionSignals.projectId, options.projectId) : undefined,
        ),
      ),
    )
    .groupBy(
      frictionSignals.projectId,
      projects.name,
      frictionSignals.kind,
      frictionSignals.url,
      frictionSignals.selector,
    )
    .orderBy(desc(total))
    .limit(options.limit ?? 50);
  return rows.map((r) => ({ ...r, count: Number(r.count), lastSeenAt: new Date(r.lastSeenAt) }));
}

/**
 * P-05: how often a rule would have matched in the last 7 days, before
 * sampling and the limits per person. From the hotspot counts.
 */
export async function previewRule(
  db: Database,
  workspaceId: string,
  projectId: string,
  rule: Pick<RuleInput, 'kinds' | 'include' | 'exclude'>,
  blocklist: string[],
  now = new Date(),
): Promise<{ signals: number; pages: number }> {
  const spots = await hotspots(db, workspaceId, { days: 7, projectId, limit: 1000, now });
  const pages = new Set<string>();
  let signals = 0;
  for (const s of spots) {
    const url = asUrl(s.url);
    if (!(rule.kinds as string[]).includes(s.kind)) continue;
    if (matchesAny(url, blocklist) || matchesAny(url, rule.exclude)) continue;
    if (rule.include.length && !matchesAny(url, rule.include)) continue;
    signals += s.count;
    pages.add(s.url);
  }
  return { signals, pages: pages.size };
}

export interface PromptStats {
  projectId: string;
  shown: number;
  answered: number;
  dismissed: number;
  muted: number;
}

/** How people responded to prompts, per project. */
export async function promptStats(
  db: Database,
  workspaceId: string,
  days: number,
  now = new Date(),
): Promise<PromptStats[]> {
  const since = new Date(now.getTime() - days * DAY_MS);
  const count = (outcome: string) =>
    sql<number>`(count(*) filter (where ${promptEvents.outcome} = ${outcome}))::int`;
  const rows = await db
    .select({
      projectId: promptEvents.projectId,
      shown: sql<number>`count(*)::int`,
      answered: count('answered'),
      dismissed: count('dismissed'),
      muted: count('muted'),
    })
    .from(promptEvents)
    .where(inWorkspace(promptEvents, workspaceId, gte(promptEvents.shownAt, since)))
    .groupBy(promptEvents.projectId);
  return rows.map((r) => ({
    projectId: r.projectId,
    shown: Number(r.shown),
    answered: Number(r.answered),
    dismissed: Number(r.dismissed),
    muted: Number(r.muted),
  }));
}

// ---------------------------------------------------------------------------
// Form parsing, shared by the server actions and the tests.

export type FieldErrors = Record<string, string>;

const lines = (value: FormDataEntryValue | null) =>
  String(value ?? '')
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);

function patterns(value: FormDataEntryValue | null, field: string, errors: FieldErrors) {
  const list = [...new Set(lines(value))];
  if (list.length > PROMPT_LIMITS.patternsPerList) {
    errors[field] = `Use at most ${PROMPT_LIMITS.patternsPerList} patterns.`;
  } else if (list.some((p) => p.length > PROMPT_LIMITS.patternMaxLength)) {
    errors[field] = `Keep each pattern under ${PROMPT_LIMITS.patternMaxLength} characters.`;
  } else if (
    list.some((p) => !p.startsWith('/') && !p.startsWith('*') && !/^https?:\/\//.test(p))
  ) {
    errors[field] = 'Start each pattern with /, * or https://, for example /settings*.';
  }
  return list;
}

function whole(value: FormDataEntryValue | null, min: number, max: number): number | null {
  const n = Number(String(value ?? '').trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

export function parseRuleForm(form: FormData): { input: RuleInput; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const name = String(form.get('name') ?? '').trim();
  if (!name) errors.name = 'Give the rule a name.';
  else if (name.length > 80) errors.name = 'Keep the name under 80 characters.';
  const question = String(form.get('question') ?? '').trim();
  if (question.length > PROMPT_LIMITS.questionMaxLength) {
    errors.question = `Keep the question under ${PROMPT_LIMITS.questionMaxLength} characters.`;
  }
  const kinds = form
    .getAll('kinds')
    .map(String)
    .filter((k): k is CoreFrictionKind => CORE.has(k));
  if (!kinds.length) errors.kinds = 'Choose at least one signal.';
  const include = patterns(form.get('include'), 'include', errors);
  const exclude = patterns(form.get('exclude'), 'exclude', errors);
  const plans = [...new Set(lines(form.get('plans')))].slice(0, 20).map((p) => p.slice(0, 50));
  const percent = whole(form.get('samplePercent'), 1, 100);
  if (percent === null) errors.samplePercent = 'Use a whole number from 1 to 100.';
  const delay = whole(form.get('delaySeconds'), 0, PROMPT_LIMITS.maxDelayMs / 1000);
  if (delay === null) errors.delaySeconds = 'Use a whole number of seconds from 0 to 60.';
  return {
    input: {
      name,
      question,
      kinds,
      include,
      exclude,
      plans,
      sampleRate: (percent ?? 100) / 100,
      delayMs: (delay ?? 0) * 1000,
      active: form.get('active') === 'on',
    },
    errors,
  };
}

export function parseLimitsForm(form: FormData): { limits: PromptLimits; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const perSession = whole(form.get('maxPerSession'), 1, 5);
  if (perSession === null) errors.maxPerSession = 'Use a whole number from 1 to 5.';
  const days = whole(form.get('maxPerUserDays'), 0, 90);
  if (days === null) errors.maxPerUserDays = 'Use a whole number of days from 0 to 90.';
  const cooldown = whole(form.get('dismissCooldownDays'), 0, 365);
  if (cooldown === null) errors.dismissCooldownDays = 'Use a whole number of days from 0 to 365.';
  const urlBlocklist = patterns(form.get('urlBlocklist'), 'urlBlocklist', errors);
  return {
    limits: {
      enabled: form.get('enabled') === 'on',
      maxPerSession: perSession ?? 1,
      maxPerUserDays: days ?? 7,
      dismissCooldownDays: cooldown ?? 30,
      urlBlocklist,
    },
    errors,
  };
}
