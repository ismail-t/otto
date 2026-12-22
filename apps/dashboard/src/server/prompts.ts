import { type Database, frictionSignals, inWorkspace, projects, promptEvents } from '@otto/db';
import type { FrictionKind } from '@otto/types';
import { and, desc, eq, gte, sql } from 'drizzle-orm';

/*
 * Friction hotspots (P-01) and how people answered prompts (P-03). Prompts
 * are always on, with the built-in rule and limits (decided 2026-12-22), so
 * there is nothing to set up here.
 */

const DAY_MS = 86_400_000;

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
