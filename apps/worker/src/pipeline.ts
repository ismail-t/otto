import { createHash } from 'node:crypto';
import {
  type Candidate,
  computePriority,
  decideDuplicate,
  embeddingText,
  judgeCandidates,
  screen,
  thresholdsFrom,
  UNDERSTAND_PROMPT_VERSION,
  understand,
} from '@otto/ai';
import {
  aiResults,
  type Database,
  inWorkspace,
  linearIssues,
  linearLinks,
  submissionEvents,
  submissions,
} from '@otto/db';
import type { DuplicateDecision, SubmissionStatus } from '@otto/types';
import {
  and,
  cosineDistance,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import type { Step, WorkerDeps } from './deps';
import { loadReport, loadScreenshot, loadSettings, type SubmissionIds } from './load';

/** Reports that can be the canonical copy of a problem. */
const OPEN_STATUSES: SubmissionStatus[] = ['triaged', 'needs_info', 'sent_to_linear'];
const CANDIDATES = 5;

async function event(
  db: Database,
  ids: SubmissionIds,
  kind: string,
  data: Record<string, unknown>,
  at: Date,
) {
  await db.insert(submissionEvents).values({
    workspaceId: ids.workspaceId,
    submissionId: ids.submissionId,
    actorType: 'system',
    kind,
    data,
    createdAt: at,
  });
}

async function setStatus(
  db: Database,
  ids: SubmissionIds,
  values: Partial<typeof submissions.$inferInsert>,
) {
  await db
    .update(submissions)
    .set(values)
    .where(inWorkspace(submissions, ids.workspaceId, eq(submissions.id, ids.submissionId)));
}

/** Marks the report as done without AI help: it still goes to Linear, labelled "needs triage". */
async function finishNeedsTriage(deps: WorkerDeps, ids: SubmissionIds, reason: string) {
  const at = deps.now?.() ?? new Date();
  await setStatus(deps.db, ids, {
    status: 'triaged',
    needsTriage: true,
    priority: 0,
    processedAt: at,
  });
  await event(deps.db, ids, 'triaged', { needsTriage: true, reason }, at);
}

export type UnderstandStageResult =
  { next: 'dedupe' } | { next: 'done'; outcome: 'skipped' | 'ignored' | 'needs_triage' };

/**
 * Stage one: claim → redact → screen (A-06) → understand (A-01, A-02, A-08).
 * Runs with some parallelism per workspace.
 */
export async function understandStage(
  deps: WorkerDeps,
  ids: SubmissionIds,
  step: Step,
): Promise<UnderstandStageResult> {
  const { db } = deps;
  const ctx = { workspaceId: ids.workspaceId, submissionId: ids.submissionId };

  const claimed = await step.run('claim', async () => {
    const rows = await db
      .update(submissions)
      .set({ status: 'processing' })
      .where(
        inWorkspace(
          submissions,
          ids.workspaceId,
          eq(submissions.id, ids.submissionId),
          eq(submissions.status, 'new'),
        ),
      )
      .returning({ id: submissions.id });
    return rows.length === 1;
  });
  if (!claimed) return { next: 'done', outcome: 'skipped' };

  const screened = await step.run('screen', async () => {
    const loaded = await loadReport(db, ids);
    if (!loaded) return { verdict: 'missing' as const };
    const result = await screen(deps.ai, ctx, loaded.report);
    const at = deps.now?.() ?? new Date();
    if (result.verdict !== 'ok') {
      await setStatus(db, ids, {
        status: 'ignored',
        screenReason: result.verdict,
        processedAt: at,
      });
    }
    await event(db, ids, 'screened', { verdict: result.verdict, by: result.by }, at);
    return { verdict: result.verdict };
  });
  if (screened.verdict === 'missing') return { next: 'done', outcome: 'skipped' };
  if (screened.verdict !== 'ok') return { next: 'done', outcome: 'ignored' };

  const understood = await step.run('understand', async () => {
    const loaded = await loadReport(db, ids);
    if (!loaded) return { ok: false as const, reason: 'missing' };
    const settings = await loadSettings(db, ids.workspaceId);
    const report = { ...loaded.report };
    if (loaded.submission.screenshotKey) {
      report.screenshot = await loadScreenshot(
        deps.storage,
        loaded.submission.screenshotKey,
        deps.logger,
        ids,
        deps.fetch,
      );
    }
    const result = await understand(deps.ai, ctx, report, settings.language ?? 'en');
    if (!result.ok) {
      await finishNeedsTriage(deps, ids, result.reason);
      return { ok: false as const, reason: result.reason };
    }

    const u = result.understanding;
    const at = deps.now?.() ?? new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(aiResults)
        .set({ isCurrent: false })
        .where(
          inWorkspace(aiResults, ids.workspaceId, eq(aiResults.submissionId, ids.submissionId)),
        );
      await tx.insert(aiResults).values({
        workspaceId: ids.workspaceId,
        submissionId: ids.submissionId,
        model: result.model,
        promptVersion: UNDERSTAND_PROMPT_VERSION,
        title: u.title,
        summary: u.summary,
        publicTitle: u.publicTitle,
        reproSteps: u.steps,
        expected: u.expected,
        actual: u.actual,
        type: u.type,
        severity: u.severity,
        severityReasons: u.severityReasons,
        area: u.area,
        sentiment: u.sentiment,
        language: u.language,
        actionability: u.actionability,
        missingInfo: u.missingInfo,
        raw: u,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
      });
      await tx
        .update(submissions)
        .set({
          // The reporter's own choice wins (W-06); otherwise the AI's.
          ...(loaded.submission.type ? {} : { type: u.type, typeSource: 'ai' as const }),
          language: u.language,
          translatedText: u.translation,
        })
        .where(inWorkspace(submissions, ids.workspaceId, eq(submissions.id, ids.submissionId)));
    });
    await event(
      db,
      ids,
      'ai_result',
      {
        severity: u.severity,
        actionability: u.actionability,
        steps: u.steps.length,
        droppedSteps: u.droppedSteps,
        screenshot: Boolean(report.screenshot),
      },
      at,
    );
    if (u.droppedSteps) {
      deps.logger.warn('repro_steps_dropped', { ...ids, dropped: u.droppedSteps });
    }
    return { ok: true as const };
  });
  if (!understood.ok) return { next: 'done', outcome: 'needs_triage' };
  return { next: 'dedupe' };
}

const vectorHash = (model: string, text: string) =>
  createHash('sha256').update(`${model}\n${text}`).digest('hex');

async function currentResult(db: Database, ids: SubmissionIds) {
  const [row] = await db
    .select()
    .from(aiResults)
    .where(
      inWorkspace(
        aiResults,
        ids.workspaceId,
        eq(aiResults.submissionId, ids.submissionId),
        eq(aiResults.isCurrent, true),
      ),
    );
  return row;
}

/** Nearest open reports and open Linear issues in the whole workspace (A-04). */
export async function findCandidates(
  db: Database,
  ids: SubmissionIds,
  vector: number[],
): Promise<Candidate[]> {
  const distance = cosineDistance(aiResults.embedding, vector);
  const reports = await db
    .select({
      id: aiResults.submissionId,
      title: aiResults.title,
      summary: aiResults.summary,
      similarity: sql<number>`1 - (${distance})`,
    })
    .from(aiResults)
    .innerJoin(
      submissions,
      and(
        eq(submissions.id, aiResults.submissionId),
        eq(submissions.workspaceId, aiResults.workspaceId),
      ),
    )
    .where(
      inWorkspace(
        aiResults,
        ids.workspaceId,
        eq(aiResults.isCurrent, true),
        isNotNull(aiResults.embedding),
        ne(aiResults.submissionId, ids.submissionId),
        inArray(submissions.status, OPEN_STATUSES),
        // A merged report is represented by the report it merged into.
        or(isNull(aiResults.duplicateDecision), ne(aiResults.duplicateDecision, 'merge')),
      ),
    )
    .orderBy(distance)
    .limit(CANDIDATES);

  const issueDistance = cosineDistance(linearIssues.embedding, vector);
  const issues = await db
    .select({
      id: linearIssues.linearIssueId,
      title: linearIssues.title,
      summary: linearIssues.descriptionExcerpt,
      similarity: sql<number>`1 - (${issueDistance})`,
    })
    .from(linearIssues)
    .where(
      inWorkspace(
        linearIssues,
        ids.workspaceId,
        isNotNull(linearIssues.embedding),
        notInArray(linearIssues.stateType, ['completed', 'canceled']),
      ),
    )
    .orderBy(issueDistance)
    .limit(CANDIDATES);

  return [
    ...reports.map((r) => ({
      kind: 'submission' as const,
      id: r.id,
      title: r.title ?? '',
      summary: r.summary ?? '',
      similarity: Number(r.similarity),
    })),
    ...issues.map((r) => ({
      kind: 'linear_issue' as const,
      id: r.id,
      title: r.title,
      summary: r.summary ?? '',
      similarity: Number(r.similarity),
    })),
  ]
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, CANDIDATES);
}

/**
 * The person's answer to "Others reported this too", if they gave one and the
 * issue is still open. Null otherwise, and the usual duplicate check decides.
 */
async function knownIssueAnswer(db: Database, ids: SubmissionIds) {
  const [row] = await db
    .select({
      same: submissions.knownIssueSame,
      linearIssueId: linearIssues.linearIssueId,
      stateType: linearIssues.stateType,
    })
    .from(submissions)
    .innerJoin(
      linearIssues,
      and(
        eq(linearIssues.workspaceId, submissions.workspaceId),
        eq(linearIssues.id, submissions.knownIssueId),
      ),
    )
    .where(inWorkspace(submissions, ids.workspaceId, eq(submissions.id, ids.submissionId)));
  if (!row || row.same === null) return null;
  if (row.same && ['completed', 'canceled'].includes(row.stateType)) return null;
  const linked = await db
    .select({ id: linearLinks.submissionId })
    .from(linearLinks)
    .where(
      inWorkspace(linearLinks, ids.workspaceId, eq(linearLinks.linearIssueId, row.linearIssueId)),
    );
  return {
    same: row.same,
    linearIssueId: row.linearIssueId,
    submissionIds: linked.map((l) => l.id),
  };
}

/** How many reports describe this problem, this one included. */
async function reportCount(
  db: Database,
  ids: SubmissionIds,
  decision: DuplicateDecision,
  target: { submissionId: string | null; linearIssueId: string | null },
): Promise<number> {
  if (decision === 'merge' && target.linearIssueId) {
    const [issue] = await db
      .select({ needs: linearIssues.customerNeedCount })
      .from(linearIssues)
      .where(
        inWorkspace(
          linearIssues,
          ids.workspaceId,
          eq(linearIssues.linearIssueId, target.linearIssueId),
        ),
      );
    return (issue?.needs ?? 0) + 1;
  }
  const root = decision === 'merge' && target.submissionId ? target.submissionId : ids.submissionId;
  const [row] = await db
    .select({ n: count() })
    .from(aiResults)
    .where(
      inWorkspace(
        aiResults,
        ids.workspaceId,
        eq(aiResults.isCurrent, true),
        eq(aiResults.duplicateOfSubmissionId, root),
        eq(aiResults.duplicateDecision, 'merge'),
      ),
    );
  // The canonical report plus every report merged into it.
  return 1 + (row?.n ?? 0);
}

/**
 * Stage two: embed → find candidates → judge → decide (A-04), then
 * prioritise (A-03). Runs one report at a time per workspace, so two reports
 * of the same incident arriving together still find each other.
 */
export async function dedupeStage(deps: WorkerDeps, ids: SubmissionIds, step: Step) {
  const { db } = deps;
  const ctx = { workspaceId: ids.workspaceId, submissionId: ids.submissionId };

  const dedupe = await step.run('deduplicate', async () => {
    const result = await currentResult(db, ids);
    if (!result?.title || !result.summary) return { decision: 'new' as const, similarity: null };
    const settings = await loadSettings(db, ids.workspaceId);
    const text = embeddingText({ title: result.title, summary: result.summary });
    const hash = vectorHash(deps.ai.embeddingModel, text);

    let vector = result.embeddingHash === hash ? result.embedding : null;
    if (!vector) {
      const embedded = await deps.ai.embed(ctx, [text], 'document');
      if (!embedded.ok) {
        deps.logger.warn('embedding_skipped', { ...ids, reason: embedded.reason });
        await db
          .update(aiResults)
          .set({ duplicateDecision: 'new' })
          .where(inWorkspace(aiResults, ids.workspaceId, eq(aiResults.id, result.id)));
        return { decision: 'new' as const, similarity: null };
      }
      vector = embedded.vectors[0] ?? null;
      await db
        .update(aiResults)
        .set({ embedding: vector, embeddingModel: embedded.model, embeddingHash: hash })
        .where(inWorkspace(aiResults, ids.workspaceId, eq(aiResults.id, result.id)));
    }
    if (!vector) return { decision: 'new' as const, similarity: null };

    // "Others reported this too": the person's own answer beats the model's.
    const answer = await knownIssueAnswer(db, ids);
    if (answer?.same) {
      await db
        .update(aiResults)
        .set({
          duplicateDecision: 'merge',
          duplicateOfSubmissionId: null,
          duplicateOfLinearIssueId: answer.linearIssueId,
          similarity: null,
          duplicateVerdict: 'same',
        })
        .where(inWorkspace(aiResults, ids.workspaceId, eq(aiResults.id, result.id)));
      return { decision: 'merge' as const, similarity: null };
    }

    const thresholds = thresholdsFrom(settings);
    // "No, it's different": never that issue, nor the feedback already on it.
    const candidates = (await findCandidates(db, ids, vector)).filter(
      (c) =>
        !answer ||
        (c.kind === 'linear_issue'
          ? c.id !== answer.linearIssueId
          : !answer.submissionIds.includes(c.id)),
    );
    const judged = await judgeCandidates(
      deps.ai,
      ctx,
      { title: result.title, summary: result.summary },
      candidates,
      thresholds,
    );
    const { decision, match } = decideDuplicate(judged, thresholds);
    await db
      .update(aiResults)
      .set({
        duplicateDecision: decision,
        duplicateOfSubmissionId: match?.kind === 'submission' ? match.id : null,
        duplicateOfLinearIssueId: match?.kind === 'linear_issue' ? match.id : null,
        similarity: match?.similarity ?? candidates[0]?.similarity ?? null,
        duplicateVerdict: match?.verdict ?? null,
      })
      .where(inWorkspace(aiResults, ids.workspaceId, eq(aiResults.id, result.id)));
    return { decision, similarity: match?.similarity ?? null };
  });

  return step.run('prioritise', async () => {
    const loaded = await loadReport(db, ids);
    const result = await currentResult(db, ids);
    const settings = await loadSettings(db, ids.workspaceId);
    const reports = result
      ? await reportCount(db, ids, dedupe.decision, {
          submissionId: result.duplicateOfSubmissionId,
          linearIssueId: result.duplicateOfLinearIssueId,
        })
      : 1;
    const priority = computePriority(
      {
        severity: result?.severity ?? null,
        reportCount: reports,
        mrrMinor: loaded?.account.mrrMinor ?? null,
      },
      settings,
    );
    const at = deps.now?.() ?? new Date();
    await setStatus(db, ids, { status: 'triaged', priority, processedAt: at });
    await event(
      db,
      ids,
      'triaged',
      { decision: dedupe.decision, similarity: dedupe.similarity, priority, reportCount: reports },
      at,
    );
    return { decision: dedupe.decision, priority };
  });
}

/** Both stages in order. The job runner splits them; tests and scripts use this. */
export async function processSubmission(deps: WorkerDeps, ids: SubmissionIds, step: Step) {
  const first = await understandStage(deps, ids, step);
  if (first.next === 'done') return first;
  return {
    next: 'done' as const,
    outcome: 'triaged' as const,
    ...(await dedupeStage(deps, ids, step)),
  };
}

export { finishNeedsTriage };
