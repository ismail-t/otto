/**
 * P-01 → Linear. Once a day, every page and element (or error message) where
 * people got stuck at least `FRICTION_ISSUES.threshold` times in the last
 * week becomes a Linear issue. While it keeps happening, Otto adds a comment
 * at most once a week. If it comes back after the issue was closed, Otto makes
 * a new issue linked to the old one.
 *
 * No model calls, so no cost. Signals hold no personal data: a page without
 * its query, a CSS selector and a redacted error message. Step results hold
 * counts only.
 */
import { frictionIssues, frictionSignals, inWorkspace, projects, promptEvents } from '@otto/db';
import {
  type FrictionHotspot,
  frictionComment,
  frictionDescription,
  frictionPriority,
  frictionTitle,
  LABEL_COLORS,
  LinearAuthError,
  linearIdFor,
} from '@otto/linear';
import { FRICTION_ISSUES, type FrictionKind } from '@otto/types';
import { and, asc, eq, gte, sql } from 'drizzle-orm';
import type { WorkerDeps } from './deps';
import { lostAccess, type OpenConnection, once, openConnection } from './linear';

const DAY_MS = 86_400_000;
const CLOSED = new Set(['completed', 'canceled']);

export interface FrictionResult {
  outcome: 'done' | 'not_connected';
  created: number;
  commented: number;
  /** Over the threshold, but the project has no Linear team to send to. */
  noTeam: number;
}

interface Hot extends FrictionHotspot {
  projectId: string;
  teamId: string | null;
  stateId: string | null;
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/** Hotspots over the threshold in the window, counting only days since Linear was connected. */
async function findHotspots(deps: WorkerDeps, workspaceId: string, since: string) {
  const { db } = deps;
  const total = sql<number>`sum(${frictionSignals.count})::int`;
  const rows = await db
    .select({
      projectId: frictionSignals.projectId,
      projectName: projects.name,
      teamId: projects.linearTeamId,
      stateId: projects.linearTargetStateId,
      kind: frictionSignals.kind,
      url: frictionSignals.url,
      selector: frictionSignals.selector,
      error: frictionSignals.error,
      count: total,
    })
    .from(frictionSignals)
    .innerJoin(
      projects,
      and(
        eq(projects.id, frictionSignals.projectId),
        eq(projects.workspaceId, frictionSignals.workspaceId),
      ),
    )
    .where(inWorkspace(frictionSignals, workspaceId, gte(frictionSignals.day, since)))
    .groupBy(
      frictionSignals.projectId,
      projects.name,
      projects.linearTeamId,
      projects.linearTargetStateId,
      frictionSignals.kind,
      frictionSignals.url,
      frictionSignals.selector,
      frictionSignals.error,
    )
    .having(sql`sum(${frictionSignals.count}) >= ${FRICTION_ISSUES.threshold}`)
    .orderBy(sql`sum(${frictionSignals.count}) desc`);

  const hot: Hot[] = [];
  for (const r of rows) {
    const key = and(
      eq(frictionSignals.projectId, r.projectId),
      eq(frictionSignals.kind, r.kind),
      eq(frictionSignals.url, r.url),
      eq(frictionSignals.selector, r.selector),
      eq(frictionSignals.error, r.error),
      gte(frictionSignals.day, since),
    );
    const days = await db
      .select({ day: frictionSignals.day, count: frictionSignals.count })
      .from(frictionSignals)
      .where(inWorkspace(frictionSignals, workspaceId, key))
      .orderBy(asc(frictionSignals.day));
    const outcome = (o: string) =>
      sql<number>`(count(*) filter (where ${promptEvents.outcome} = ${o}))::int`;
    const [p] = await db
      .select({
        shown: sql<number>`count(*)::int`,
        answered: outcome('answered'),
        dismissed: outcome('dismissed'),
        muted: outcome('muted'),
      })
      .from(promptEvents)
      .where(
        inWorkspace(
          promptEvents,
          workspaceId,
          eq(promptEvents.projectId, r.projectId),
          eq(promptEvents.url, r.url),
          eq(promptEvents.frictionKind, r.kind),
          gte(promptEvents.shownAt, new Date(`${since}T00:00:00Z`)),
        ),
      );
    hot.push({
      projectId: r.projectId,
      projectName: r.projectName,
      teamId: r.teamId,
      stateId: r.stateId,
      kind: r.kind as FrictionKind,
      url: r.url,
      selector: r.selector,
      error: r.error,
      count: Number(r.count),
      days: days.map((d) => ({ day: String(d.day), count: d.count })),
      prompts: {
        shown: Number(p?.shown ?? 0),
        answered: Number(p?.answered ?? 0),
        dismissed: Number(p?.dismissed ?? 0),
        muted: Number(p?.muted ?? 0),
      },
    });
  }
  return hot;
}

export async function reportFriction(
  deps: WorkerDeps,
  workspaceId: string,
): Promise<FrictionResult> {
  const result: FrictionResult = { outcome: 'done', created: 0, commented: 0, noTeam: 0 };
  const open = await openConnection(deps, workspaceId);
  if (!open) return { ...result, outcome: 'not_connected' };
  try {
    await report(deps, workspaceId, open, result);
  } catch (err) {
    if (!(err instanceof LinearAuthError)) throw err;
    await lostAccess(deps, workspaceId);
    return { ...result, outcome: 'not_connected' };
  }
  return result;
}

async function report(
  deps: WorkerDeps,
  workspaceId: string,
  { api, connection }: OpenConnection,
  result: FrictionResult,
) {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  // The last 7 days, counting only days since Linear was connected.
  const windowStart = now.getTime() - (FRICTION_ISSUES.windowDays - 1) * DAY_MS;
  const since = dayOf(new Date(Math.max(windowStart, connection.createdAt.getTime())));
  const hotspots = await findHotspots(deps, workspaceId, since);
  if (!hotspots.length) return;

  let onlyTeam: string | null | undefined;
  let labelId: string | undefined;

  for (const h of hotspots) {
    let teamId = h.teamId;
    if (!teamId) {
      // Like feedback: with exactly one team there is nothing to choose.
      if (onlyTeam === undefined) {
        const teams = await api.teams();
        onlyTeam = teams.length === 1 ? (teams[0]?.id ?? null) : null;
      }
      teamId = onlyTeam;
    }
    if (!teamId) {
      result.noTeam += 1;
      continue;
    }

    const key = [h.projectId, h.kind, h.url, h.selector, h.error];
    const [row] = await db
      .select()
      .from(frictionIssues)
      .where(
        inWorkspace(
          frictionIssues,
          workspaceId,
          eq(frictionIssues.projectId, h.projectId),
          eq(frictionIssues.kind, h.kind),
          eq(frictionIssues.url, h.url),
          eq(frictionIssues.selector, h.selector),
          eq(frictionIssues.error, h.error),
        ),
      );

    if (row) {
      const current = await api.issue(row.linearIssueId);
      if (current && !CLOSED.has(current.stateType)) {
        const due =
          now.getTime() - row.lastReportedAt.getTime() >= FRICTION_ISSUES.commentEveryDays * DAY_MS;
        if (due) {
          await once(() =>
            api.createComment({
              id: linearIdFor('friction-comment', ...key, String(row.generation), dayOf(now)),
              issueId: row.linearIssueId,
              body: frictionComment(h, row.lastCount),
            }),
          );
          await db
            .update(frictionIssues)
            .set({ lastCount: h.count, lastReportedAt: now, updatedAt: now })
            .where(inWorkspace(frictionIssues, workspaceId, eq(frictionIssues.id, row.id)));
          result.commented += 1;
        }
        continue;
      }
      // Closed or deleted, and still over the threshold: it came back.
    }

    const generation = row ? row.generation + 1 : 1;
    const issueId = linearIdFor('friction-issue', ...key, String(generation));
    labelId ??= await api.ensureLabel('friction', LABEL_COLORS.friction ?? '#E0763C');
    const created = await once(() =>
      api.createIssue({
        id: issueId,
        teamId,
        title: frictionTitle(h),
        description: frictionDescription(
          h,
          row ? { previousIdentifier: row.linearIdentifier } : {},
        ),
        priority: frictionPriority(h.count),
        labelIds: [labelId as string],
        ...(h.stateId ? { stateId: h.stateId } : {}),
      }),
    );
    const issue = created ?? (await api.issue(issueId));
    if (!issue) throw new Error('linear_issue_missing');
    if (row) {
      await once(() =>
        api.relate({
          id: linearIdFor('friction-relation', ...key, String(generation)),
          issueId,
          relatedIssueId: row.linearIssueId,
        }),
      );
    }

    const values = {
      generation,
      linearIssueId: issue.id,
      linearIdentifier: issue.identifier,
      lastCount: h.count,
      lastReportedAt: now,
      updatedAt: now,
    };
    if (row) {
      await db
        .update(frictionIssues)
        .set(values)
        .where(inWorkspace(frictionIssues, workspaceId, eq(frictionIssues.id, row.id)));
    } else {
      await db.insert(frictionIssues).values({
        workspaceId,
        projectId: h.projectId,
        kind: h.kind,
        url: h.url,
        selector: h.selector,
        error: h.error,
        ...values,
      });
    }
    result.created += 1;
  }
}
