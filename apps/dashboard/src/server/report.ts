import {
  aiResults,
  type Database,
  evidence,
  hostAccounts,
  inWorkspace,
  linearIssues,
  linearLinks,
  projects,
  reporters,
  submissions,
} from '@otto/db';
import type { Storage } from '@otto/storage';
import { and, desc, eq } from 'drizzle-orm';

/*
 * The read-only report page (D-02). Every query is scoped to the workspace,
 * including the lookups for the duplicate match.
 */

export async function getReport(db: Database, workspaceId: string, ref: string) {
  const [row] = await db
    .select({
      submission: submissions,
      projectName: projects.name,
      projectTeamId: projects.linearTeamId,
      reporter: {
        name: reporters.name,
        email: reporters.email,
        externalId: reporters.externalId,
      },
      account: {
        name: hostAccounts.name,
        plan: hostAccounts.plan,
        mrrCents: hostAccounts.mrrCents,
        currency: hostAccounts.currency,
      },
    })
    .from(submissions)
    .innerJoin(
      projects,
      and(eq(projects.id, submissions.projectId), eq(projects.workspaceId, workspaceId)),
    )
    .leftJoin(
      reporters,
      and(eq(reporters.id, submissions.reporterId), eq(reporters.workspaceId, workspaceId)),
    )
    .leftJoin(
      hostAccounts,
      and(eq(hostAccounts.id, reporters.hostAccountId), eq(hostAccounts.workspaceId, workspaceId)),
    )
    .where(inWorkspace(submissions, workspaceId, eq(submissions.ref, ref)));
  if (!row) return undefined;

  const id = row.submission.id;
  const [[ev], [ai], links] = await Promise.all([
    db
      .select()
      .from(evidence)
      .where(inWorkspace(evidence, workspaceId, eq(evidence.submissionId, id))),
    db
      .select({
        title: aiResults.title,
        summary: aiResults.summary,
        reproSteps: aiResults.reproSteps,
        expected: aiResults.expected,
        actual: aiResults.actual,
        severity: aiResults.severity,
        severityReasons: aiResults.severityReasons,
        area: aiResults.area,
        sentiment: aiResults.sentiment,
        actionability: aiResults.actionability,
        missingInfo: aiResults.missingInfo,
        model: aiResults.model,
        duplicateOfSubmissionId: aiResults.duplicateOfSubmissionId,
        duplicateOfLinearIssueId: aiResults.duplicateOfLinearIssueId,
        similarity: aiResults.similarity,
        duplicateVerdict: aiResults.duplicateVerdict,
        duplicateDecision: aiResults.duplicateDecision,
      })
      .from(aiResults)
      .where(
        inWorkspace(
          aiResults,
          workspaceId,
          eq(aiResults.submissionId, id),
          eq(aiResults.isCurrent, true),
        ),
      ),
    db
      .select({
        identifier: linearLinks.linearIdentifier,
        kind: linearLinks.kind,
        state: linearLinks.state,
        url: linearIssues.url,
      })
      .from(linearLinks)
      .leftJoin(
        linearIssues,
        and(
          eq(linearIssues.linearIssueId, linearLinks.linearIssueId),
          eq(linearIssues.workspaceId, workspaceId),
        ),
      )
      .where(inWorkspace(linearLinks, workspaceId, eq(linearLinks.submissionId, id)))
      .orderBy(desc(linearLinks.createdAt)),
  ]);

  return {
    ...row,
    evidence: ev,
    ai,
    links,
    match: ai ? await closestMatch(db, workspaceId, ai) : undefined,
  };
}

export type Report = NonNullable<Awaited<ReturnType<typeof getReport>>>;

/** The report or Linear issue deduplication compared this one with, if it still exists. */
async function closestMatch(
  db: Database,
  workspaceId: string,
  ai: { duplicateOfSubmissionId: string | null; duplicateOfLinearIssueId: string | null },
): Promise<{ label: string; title: string; href?: string; external?: boolean } | undefined> {
  if (ai.duplicateOfLinearIssueId) {
    const [issue] = await db
      .select({
        identifier: linearIssues.identifier,
        title: linearIssues.title,
        url: linearIssues.url,
      })
      .from(linearIssues)
      .where(
        inWorkspace(
          linearIssues,
          workspaceId,
          eq(linearIssues.linearIssueId, ai.duplicateOfLinearIssueId),
        ),
      );
    if (issue)
      return { label: issue.identifier, title: issue.title, href: issue.url, external: true };
  }
  if (ai.duplicateOfSubmissionId) {
    const [other] = await db
      .select({ ref: submissions.ref, text: submissions.text, title: aiResults.title })
      .from(submissions)
      .leftJoin(
        aiResults,
        and(
          eq(aiResults.submissionId, submissions.id),
          eq(aiResults.workspaceId, workspaceId),
          eq(aiResults.isCurrent, true),
        ),
      )
      .where(inWorkspace(submissions, workspaceId, eq(submissions.id, ai.duplicateOfSubmissionId)));
    // A deleted report (data removal) simply shows no match.
    if (other) return { label: other.ref, title: other.title ?? other.text.slice(0, 120) };
  }
  return undefined;
}

/** A short-lived link to the screenshot, or undefined if storage can't serve it. */
export async function screenshotUrl(
  storage: Storage,
  key: string | null | undefined,
): Promise<string | undefined> {
  if (!key) return undefined;
  try {
    return (await storage.presignGet(key, { expiresInSeconds: 600 })).url;
  } catch {
    return undefined;
  }
}
