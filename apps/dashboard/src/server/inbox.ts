import {
  aiResults,
  type Database,
  hostAccounts,
  inWorkspace,
  linearLinks,
  projects,
  reporters,
  submissionEvents,
  submissions,
  workspaces,
} from '@otto/db';
import {
  FEEDBACK_TYPES,
  type FeedbackType,
  SEVERITIES,
  type Severity,
  type SubmissionStatus,
} from '@otto/types';
import { and, asc, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';

/*
 * Inbox reads and bulk actions (D-01). Every query takes the workspace ID and
 * filters on it with inWorkspace(), including joined tables.
 */

/** Inbox tabs. "Open" is everything not yet resolved one way or another. */
export const INBOX_VIEWS = {
  open: ['new', 'processing', 'triaged', 'needs_info', 'failed'],
  sent: ['sent_to_linear'],
  merged: ['merged'],
  ignored: ['ignored'],
  all: null,
} as const satisfies Record<string, readonly SubmissionStatus[] | null>;
export type InboxView = keyof typeof INBOX_VIEWS;
export const INBOX_VIEW_NAMES = Object.keys(INBOX_VIEWS) as InboxView[];

export const PAGE_SIZE = 50;

export interface InboxFilters {
  view: InboxView;
  type?: FeedbackType;
  severity?: Severity;
  projectId?: string;
  /** Words to find in the title, the report or its reference. */
  q?: string;
  page: number;
}

/** Parses URL search params into filters, dropping anything unknown. */
export function parseInboxFilters(
  params: Record<string, string | string[] | undefined>,
): InboxFilters {
  const one = (k: string) => {
    const v = params[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
  };
  const view = one('view');
  const type = one('type');
  const severity = one('severity');
  const project = one('project');
  const page = Number(one('page') ?? 1);
  return {
    view: INBOX_VIEW_NAMES.includes(view as InboxView) ? (view as InboxView) : 'open',
    type: FEEDBACK_TYPES.includes(type as FeedbackType) ? (type as FeedbackType) : undefined,
    severity: SEVERITIES.includes(severity as Severity) ? (severity as Severity) : undefined,
    projectId: project && /^[0-9a-f-]{36}$/i.test(project) ? project : undefined,
    q: one('q')?.slice(0, 200),
    page: Number.isInteger(page) && page > 0 && page < 10_000 ? page : 1,
  };
}

export interface InboxRow {
  id: string;
  ref: string;
  status: SubmissionStatus;
  type: FeedbackType | null;
  text: string;
  title: string | null;
  summary: string | null;
  severity: Severity | null;
  priority: number | null;
  needsTriage: boolean;
  projectName: string;
  accountName: string | null;
  accountPlan: string | null;
  linearIdentifier: string | null;
  createdAt: Date;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listInbox(
  db: Database,
  workspaceId: string,
  filters: InboxFilters,
): Promise<{ rows: InboxRow[]; total: number }> {
  const statuses = INBOX_VIEWS[filters.view];
  const term = filters.q ? `%${escapeLike(filters.q)}%` : undefined;
  const where = inWorkspace(
    submissions,
    workspaceId,
    statuses ? inArray(submissions.status, [...statuses]) : undefined,
    filters.type ? eq(submissions.type, filters.type) : undefined,
    filters.severity ? eq(aiResults.severity, filters.severity) : undefined,
    filters.projectId ? eq(submissions.projectId, filters.projectId) : undefined,
    term
      ? or(
          ilike(submissions.text, term),
          ilike(submissions.ref, term),
          ilike(aiResults.title, term),
        )
      : undefined,
  );

  // The latest Linear link per report (milestone 6 fills these in).
  const link = db
    .selectDistinctOn([linearLinks.submissionId], {
      submissionId: linearLinks.submissionId,
      identifier: linearLinks.linearIdentifier,
    })
    .from(linearLinks)
    .where(inWorkspace(linearLinks, workspaceId))
    .orderBy(linearLinks.submissionId, desc(linearLinks.createdAt))
    .as('link');

  const base = db
    .select({
      id: submissions.id,
      ref: submissions.ref,
      status: submissions.status,
      type: submissions.type,
      text: submissions.text,
      title: aiResults.title,
      summary: aiResults.summary,
      severity: aiResults.severity,
      priority: submissions.priority,
      needsTriage: submissions.needsTriage,
      projectName: projects.name,
      accountName: hostAccounts.name,
      accountPlan: hostAccounts.plan,
      linearIdentifier: link.identifier,
      createdAt: submissions.createdAt,
    })
    .from(submissions)
    .innerJoin(
      projects,
      and(eq(projects.id, submissions.projectId), eq(projects.workspaceId, workspaceId)),
    )
    .leftJoin(
      aiResults,
      and(
        eq(aiResults.submissionId, submissions.id),
        eq(aiResults.workspaceId, workspaceId),
        eq(aiResults.isCurrent, true),
      ),
    )
    .leftJoin(
      reporters,
      and(eq(reporters.id, submissions.reporterId), eq(reporters.workspaceId, workspaceId)),
    )
    .leftJoin(
      hostAccounts,
      and(eq(hostAccounts.id, reporters.hostAccountId), eq(hostAccounts.workspaceId, workspaceId)),
    )
    .leftJoin(link, eq(link.submissionId, submissions.id))
    .where(where);

  const [rows, [totals]] = await Promise.all([
    base
      .orderBy(desc(submissions.createdAt), desc(submissions.id))
      .limit(PAGE_SIZE)
      .offset((filters.page - 1) * PAGE_SIZE),
    db
      .select({ n: count() })
      .from(submissions)
      .leftJoin(
        aiResults,
        and(
          eq(aiResults.submissionId, submissions.id),
          eq(aiResults.workspaceId, workspaceId),
          eq(aiResults.isCurrent, true),
        ),
      )
      .where(where),
  ]);
  return { rows, total: totals?.n ?? 0 };
}

/** Report counts per inbox tab, for the tab labels. */
export async function countByView(
  db: Database,
  workspaceId: string,
): Promise<Record<InboxView, number>> {
  const rows = await db
    .select({ status: submissions.status, n: count() })
    .from(submissions)
    .where(inWorkspace(submissions, workspaceId))
    .groupBy(submissions.status);
  const counts = Object.fromEntries(INBOX_VIEW_NAMES.map((v) => [v, 0])) as Record<
    InboxView,
    number
  >;
  for (const { status, n } of rows) {
    counts.all += n;
    for (const view of INBOX_VIEW_NAMES) {
      const statuses = INBOX_VIEWS[view] as readonly string[] | null;
      if (statuses?.includes(status)) counts[view] += n;
    }
  }
  return counts;
}

export async function listWorkspaces(db: Database) {
  return db
    .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
    .from(workspaces)
    .orderBy(asc(workspaces.name));
}

export async function getWorkspaceBySlug(db: Database, slug: string) {
  const [row] = await db.select().from(workspaces).where(eq(workspaces.slug, slug));
  return row;
}

export async function listProjects(db: Database, workspaceId: string) {
  return db
    .select({
      id: projects.id,
      name: projects.name,
      publicKey: projects.publicKey,
      archivedAt: projects.archivedAt,
    })
    .from(projects)
    .where(inWorkspace(projects, workspaceId))
    .orderBy(asc(projects.name));
}

/**
 * Bulk ignore or restore (D-01). Restoring never re-runs the AI: a report
 * goes back to "Ready for Linear", flagged for triage if it was never
 * understood. Every change is recorded in the report's history.
 */
export async function setIgnored(
  db: Database,
  workspaceId: string,
  ids: string[],
  ignored: boolean,
  actorUserId: string,
): Promise<number> {
  if (ids.length === 0) return 0;
  return db.transaction(async (tx) => {
    const targets = await tx
      .select({
        id: submissions.id,
        status: submissions.status,
        hasAi: sql<boolean>`${aiResults.id} is not null`,
      })
      .from(submissions)
      .leftJoin(
        aiResults,
        and(
          eq(aiResults.submissionId, submissions.id),
          eq(aiResults.workspaceId, workspaceId),
          eq(aiResults.isCurrent, true),
        ),
      )
      .where(
        inWorkspace(
          submissions,
          workspaceId,
          inArray(submissions.id, ids),
          // Only reports that can change: ignoring something already in
          // Linear or merged would leave Linear out of step.
          ignored
            ? inArray(submissions.status, [...INBOX_VIEWS.open])
            : eq(submissions.status, 'ignored'),
        ),
      )
      .for('update', { of: submissions });

    for (const t of targets) {
      const to: SubmissionStatus = ignored ? 'ignored' : 'triaged';
      await tx
        .update(submissions)
        .set(
          ignored
            ? { status: to }
            : { status: to, screenReason: null, ...(t.hasAi ? {} : { needsTriage: true }) },
        )
        .where(inWorkspace(submissions, workspaceId, eq(submissions.id, t.id)));
      await tx.insert(submissionEvents).values({
        workspaceId,
        submissionId: t.id,
        actorType: 'user',
        actorUserId,
        kind: 'status_changed',
        data: { from: t.status, to },
      });
    }
    return targets.length;
  });
}
