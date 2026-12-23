import { type Ai, confirmKnownIssue, type FollowupInput, followupQuestions } from '@otto/ai';
import {
  aiResults,
  type Database,
  inWorkspace,
  linearIssues,
  linearLinks,
  submissions,
} from '@otto/db';
import { redactSubmission } from '@otto/redact/evidence';
import {
  type FollowupAsk,
  type FollowupRequest,
  KNOWN_ISSUE,
  type KnownIssueMatch,
} from '@otto/types';
import { and, cosineDistance, desc, eq, isNotNull, notInArray, sql } from 'drizzle-orm';

/**
 * A draft from the widget, as the model sees it. Redacted again here (ingest
 * already did it once). There is no reporter identity in a draft at all.
 */
export function draftReport(draft: FollowupRequest, now: Date): FollowupInput {
  const ev = draft.evidence;
  const { value } = redactSubmission({
    text: draft.text,
    url: ev.env.url,
    evidence: {
      env: ev.env,
      ...(ev.element ? { element: ev.element } : {}),
      console: ev.console ?? [],
      network: ev.network ?? [],
      trail: ev.trail ?? [],
    },
  });
  const e = value.evidence;
  return {
    text: value.text,
    reporterType: draft.type ?? null,
    source: 'manual',
    url: value.url,
    pageTitle: e.env.title,
    submittedAt: now.toISOString(),
    element: e.element
      ? {
          selector: e.element.selector,
          text: e.element.text,
          tagName: e.element.tagName,
          componentName: e.element.componentName,
        }
      : undefined,
    env: {
      browser: e.env.browser,
      browserVersion: e.env.browserVersion,
      os: e.env.os,
      viewport: e.env.viewport.width ? e.env.viewport : undefined,
      locale: e.env.locale,
      appVersion: e.env.appVersion,
    },
    console: (e.console ?? []).map(({ level, message, stack, unhandled }) => ({
      level,
      message,
      stack,
      unhandled,
    })),
    network: (e.network ?? []).map(({ method, url, status, durationMs }) => ({
      method,
      url,
      status,
      durationMs,
    })),
    trail: e.trail ?? [],
  };
}

/**
 * The closest open issues for a draft, among those this project's feedback
 * was sent to or merged into, with the public description to show. Never the
 * team's other Linear issues, and never done or canceled ones.
 */
export async function knownIssueCandidates(
  db: Database,
  args: { workspaceId: string; projectId: string },
  vector: number[],
) {
  const distance = cosineDistance(linearIssues.embedding, vector);
  const rows = await db
    .selectDistinctOn([linearIssues.id], {
      id: linearIssues.id,
      title: linearIssues.title,
      summary: linearIssues.descriptionExcerpt,
      publicTitle: aiResults.publicTitle,
      similarity: sql<number>`1 - (${distance})`,
    })
    .from(linearIssues)
    .innerJoin(
      linearLinks,
      and(
        eq(linearLinks.workspaceId, linearIssues.workspaceId),
        eq(linearLinks.linearIssueId, linearIssues.linearIssueId),
      ),
    )
    .innerJoin(
      submissions,
      and(
        eq(submissions.workspaceId, linearLinks.workspaceId),
        eq(submissions.id, linearLinks.submissionId),
      ),
    )
    .innerJoin(
      aiResults,
      and(
        eq(aiResults.workspaceId, submissions.workspaceId),
        eq(aiResults.submissionId, submissions.id),
        eq(aiResults.isCurrent, true),
      ),
    )
    .where(
      inWorkspace(
        linearIssues,
        args.workspaceId,
        eq(submissions.projectId, args.projectId),
        isNotNull(linearIssues.embedding),
        isNotNull(aiResults.publicTitle),
        notInArray(linearIssues.stateType, ['completed', 'canceled']),
      ),
    )
    // One row per issue: the description from the feedback that created it.
    .orderBy(linearIssues.id, desc(sql`${linearLinks.kind} = 'created'`), linearLinks.createdAt);
  return rows
    .filter((r) => r.similarity >= KNOWN_ISSUE.minSimilarity && r.publicTitle)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, KNOWN_ISSUE.candidates)
    .map((r) => ({
      id: r.id,
      title: r.title,
      summary: r.summary ?? '',
      publicTitle: r.publicTitle as string,
      similarity: r.similarity,
    }));
}

/** "Others reported this too": a confirmed open issue for the draft, or none. */
export async function findKnownIssue(
  deps: { ai: Ai; db: Database },
  args: { workspaceId: string; projectId: string; text: string },
): Promise<KnownIssueMatch | null> {
  const ctx = { workspaceId: args.workspaceId };
  const embedded = await deps.ai.embed(ctx, [args.text], 'query');
  const vector = embedded.ok ? embedded.vectors[0] : undefined;
  if (!vector) return null;
  const candidates = await knownIssueCandidates(deps.db, args, vector);
  const match = await confirmKnownIssue(deps.ai, ctx, args.text, candidates);
  return match ? { id: match.id, title: match.publicTitle } : null;
}

export interface DraftCheck {
  ask: FollowupAsk | null;
  match: KnownIssueMatch | null;
}

/**
 * P-07 and "Others reported this too", together, when the person presses
 * Send. Both run at once; either can fail without affecting the other.
 */
export async function checkDraft(
  deps: { ai: Ai; db: Database },
  args: { workspaceId: string; projectId: string; draft: FollowupRequest },
  now = new Date(),
): Promise<DraftCheck> {
  const report = draftReport(args.draft, now);
  const [followup, match] = await Promise.all([
    followupQuestions(deps.ai, { workspaceId: args.workspaceId }, report).catch(() => null),
    findKnownIssue(deps, {
      workspaceId: args.workspaceId,
      projectId: args.projectId,
      text: report.text,
    }).catch(() => null),
  ]);
  return { ask: followup?.ask ?? null, match };
}
