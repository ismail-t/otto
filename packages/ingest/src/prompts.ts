import { type Database, frictionSignals, inWorkspace, promptEvents, reporters } from '@otto/db';
import { redactText } from '@otto/redact';
import {
  ALWAYS_ASK_KIND,
  DEFAULT_PROMPT_RULE,
  matchesAny,
  type PromptDecision,
  type PromptOutcomeReport,
  type PromptRequest,
  SIGNAL_ERROR_MAX,
  type SignalBatch,
  type WidgetPrompts,
} from '@otto/types';
import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import type { ProjectInfo } from './projects';

/*
 * Proactive prompts on the server (P-01, P-06). The widget checks the same
 * limits first; these checks are the ones that count, because a visitor can
 * clear their browser storage.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * P-03, P-05, P-06: always on (decided 2026-12-22). The project's own active
 * rules if it has any, else the built-in rule.
 */
export function widgetPrompts(project: ProjectInfo): WidgetPrompts {
  const s = project.promptSettings;
  return {
    rules: project.promptRules.length ? project.promptRules : [DEFAULT_PROMPT_RULE],
    maxPerSession: s.maxPerSession,
    maxPerUserDays: s.maxPerUserDays,
    dismissCooldownDays: s.dismissCooldownDays,
    urlBlocklist: s.urlBlocklist,
  };
}

const ID_SEGMENT =
  /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|[A-Za-z0-9_-]{24,})$/i;

/**
 * Hotspot key for a page: host and path, no query or hash, with ID-like
 * segments replaced so `/invoices/123` and `/invoices/456` count together.
 */
export function hotspotUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const path = url.pathname
      .split('/')
      .map((seg) => (ID_SEGMENT.test(seg) ? ':id' : seg))
      .join('/');
    return redactText(`${url.host}${path}`).slice(0, 500);
  } catch {
    return null;
  }
}

/** P-01: adds one to each signal's count for today. Signals on blocked pages are kept: they are not prompts. */
/**
 * A repeated error's message, made safe to store and to group by: redacted,
 * with long numbers and hex IDs replaced, so the same error from different
 * records counts as one.
 */
export function signalError(raw: string | undefined): string {
  if (!raw) return '';
  return redactText(raw)
    .replace(/\b[0-9a-f]{8,}\b|\d{4,}/gi, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SIGNAL_ERROR_MAX);
}

export async function recordSignals(
  db: Database,
  project: Pick<ProjectInfo, 'id' | 'workspaceId'>,
  batch: SignalBatch,
  now: Date,
): Promise<number> {
  const counts = new Map<
    string,
    { kind: string; url: string; selector: string; error: string; n: number }
  >();
  for (const s of batch.signals) {
    const url = hotspotUrl(s.url);
    if (!url) continue;
    const selector = redactText(s.selector ?? '').slice(0, 300);
    const error = s.kind === 'repeated_error' ? signalError(s.error) : '';
    const key = `${s.kind}\n${url}\n${selector}\n${error}`;
    const hit = counts.get(key);
    if (hit) hit.n += 1;
    else counts.set(key, { kind: s.kind, url, selector, error, n: 1 });
  }
  if (!counts.size) return 0;
  const day = now.toISOString().slice(0, 10);
  await db
    .insert(frictionSignals)
    .values(
      [...counts.values()].map((c) => ({
        workspaceId: project.workspaceId,
        projectId: project.id,
        kind: c.kind as SignalBatch['signals'][number]['kind'],
        url: c.url,
        selector: c.selector,
        error: c.error,
        day,
        count: c.n,
        firstSeenAt: now,
        lastSeenAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [
        frictionSignals.projectId,
        frictionSignals.kind,
        frictionSignals.url,
        frictionSignals.selector,
        frictionSignals.error,
        frictionSignals.day,
      ],
      set: {
        count: sql`${frictionSignals.count} + excluded.count`,
        lastSeenAt: now,
        updatedAt: now,
      },
    });
  return counts.size;
}

/** The reporter row for an identified user, if they have sent feedback before. */
async function reporterFor(
  db: Database,
  project: Pick<ProjectInfo, 'id' | 'workspaceId'>,
  userId: string | undefined,
): Promise<string | null> {
  if (!userId) return null;
  const [row] = await db
    .select({ id: reporters.id })
    .from(reporters)
    .where(
      inWorkspace(
        reporters,
        project.workspaceId,
        and(eq(reporters.projectId, project.id), eq(reporters.externalId, userId)),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

/**
 * P-06: decides whether a prompt may show, and records it when it does. The
 * per-session limit lives in the browser; everything else is checked here.
 */
export async function decidePrompt(
  db: Database,
  project: ProjectInfo,
  req: PromptRequest,
  now: Date,
): Promise<PromptDecision> {
  const settings = project.promptSettings;
  const rule = widgetPrompts(project).rules.find((r) => r.id === req.ruleId);
  if (!rule?.kinds.includes(req.kind)) {
    return { show: false, reason: 'off' };
  }
  if (
    matchesAny(req.url, settings.urlBlocklist) ||
    matchesAny(req.url, rule.exclude) ||
    (rule.include.length > 0 && !matchesAny(req.url, rule.include))
  ) {
    return { show: false, reason: 'blocked_page' };
  }

  const reporterId = await reporterFor(db, project, req.userId);
  const visitor = reporterId
    ? or(eq(promptEvents.anonymousId, req.anonymousId), eq(promptEvents.reporterId, reporterId))
    : eq(promptEvents.anonymousId, req.anonymousId);
  const lookback = new Date(
    now.getTime() - Math.max(settings.maxPerUserDays, settings.dismissCooldownDays, 0) * DAY_MS,
  );
  const history = await db
    .select({ shownAt: promptEvents.shownAt, outcome: promptEvents.outcome })
    .from(promptEvents)
    .where(
      inWorkspace(
        promptEvents,
        project.workspaceId,
        and(
          eq(promptEvents.projectId, project.id),
          visitor,
          or(gte(promptEvents.shownAt, lookback), eq(promptEvents.outcome, 'muted')),
        ),
      ),
    )
    .orderBy(desc(promptEvents.shownAt))
    .limit(50);

  if (history.some((e) => e.outcome === 'muted')) return { show: false, reason: 'muted' };
  // Rage clicks are asked about every time; the other kinds keep the limits.
  if (req.kind !== ALWAYS_ASK_KIND) {
    const since = (days: number) => now.getTime() - days * DAY_MS;
    if (
      history.some(
        (e) =>
          e.outcome === 'dismissed' && e.shownAt.getTime() > since(settings.dismissCooldownDays),
      )
    ) {
      return { show: false, reason: 'cooldown' };
    }
    if (history.some((e) => e.shownAt.getTime() > since(settings.maxPerUserDays))) {
      return { show: false, reason: 'too_soon' };
    }
  }

  const [event] = await db
    .insert(promptEvents)
    .values({
      workspaceId: project.workspaceId,
      projectId: project.id,
      // The built-in rule has no row.
      ruleId: rule.id === DEFAULT_PROMPT_RULE.id ? null : rule.id,
      reporterId,
      anonymousId: req.anonymousId,
      url: hotspotUrl(req.url) ?? 'unknown',
      frictionKind: req.kind,
      shownAt: now,
    })
    .returning({ id: promptEvents.id });
  if (!event) throw new Error('Prompt event was not created');
  return { show: true, eventId: event.id };
}

/**
 * P-06: "Not now" or "Don't ask again". Only the visitor the prompt was shown
 * to can set it, and only once; an answer (feedback sent) is never overwritten.
 */
export async function recordOutcome(
  db: Database,
  project: Pick<ProjectInfo, 'id' | 'workspaceId'>,
  eventId: string,
  report: PromptOutcomeReport,
  now: Date,
): Promise<boolean> {
  const rows = await db
    .update(promptEvents)
    .set({ outcome: report.outcome, outcomeAt: now, updatedAt: now })
    .where(
      inWorkspace(
        promptEvents,
        project.workspaceId,
        and(
          eq(promptEvents.id, eventId),
          eq(promptEvents.projectId, project.id),
          eq(promptEvents.anonymousId, report.anonymousId),
          or(isNull(promptEvents.outcome), inArray(promptEvents.outcome, ['dismissed'])),
        ),
      ),
    )
    .returning({ id: promptEvents.id });
  return rows.length > 0;
}
