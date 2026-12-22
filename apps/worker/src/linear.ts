/**
 * Milestone 6: Otto ↔ Linear. Sends triaged reports to Linear as new issues
 * or Customer Requests (L-02, L-03), keeps a local copy of open issues for
 * duplicate detection (A-04), and follows state changes (L-04).
 *
 * Every Linear call goes through `@otto/linear` (retries, rate limits); the
 * job runner adds one-at-a-time-per-workspace queues on top. Step results hold
 * only IDs and codes.
 */
import {
  aiResults,
  type Database,
  evidence,
  hostAccounts,
  inWorkspace,
  linearConnections,
  linearIssues,
  linearLinks,
  projects,
  reporters,
  submissionEvents,
  submissions,
  workspaces,
} from '@otto/db';
import {
  createLinearApi,
  decryptSecret,
  encryptSecret,
  type IssueReport,
  isAlreadyExists,
  issueDescription,
  issueLabels,
  issuePriority,
  issueTitle,
  LABEL_COLORS,
  type LinearApi,
  LinearAuthError,
  type LinearConfig,
  type LinearIssue,
  LinearOAuthError,
  LinearUnavailableFeatureError,
  linearIdFor,
  mergeBody,
  refreshTokens,
  retrying,
} from '@otto/linear';
import { createRedactor } from '@otto/redact';
import type { LinearLinkKind } from '@otto/types';
import { and, asc, desc, eq, gt, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import type { Step, WorkerDeps } from './deps';
import type { SubmissionIds } from './load';

export interface LinearDeps {
  config: LinearConfig;
  /** The dashboard's base URL, for links from Linear back to reports. */
  appUrl: string;
  /** Tests skip the back-off waits. */
  sleep?: (ms: number) => Promise<void>;
}

type Connection = typeof linearConnections.$inferSelect;
export interface OpenConnection {
  connection: Connection;
  api: LinearApi;
}

const REFRESH_MARGIN_MS = 5 * 60_000;
/** The first sync reads issues changed in the last 90 days. */
const FIRST_SYNC_DAYS = 90;
const SYNC_MAX_PAGES = 20;
const DESCRIPTION_EXCERPT = 500;
const EMBED_BATCH = 32;

const nowOf = (deps: WorkerDeps) => deps.now?.() ?? new Date();

async function markConnection(
  db: Database,
  workspaceId: string,
  values: Partial<typeof linearConnections.$inferInsert>,
) {
  await db
    .update(linearConnections)
    .set(values)
    .where(eq(linearConnections.workspaceId, workspaceId));
}

async function readConnection(db: Database, workspaceId: string) {
  const [row] = await db
    .select()
    .from(linearConnections)
    .where(eq(linearConnections.workspaceId, workspaceId));
  return row;
}

/**
 * The workspace's active connection with a working API client, refreshing
 * the access token when it expires within five minutes. Undefined when Linear
 * is not set up, not connected, or the connection was revoked.
 */
export async function openConnection(
  deps: WorkerDeps,
  workspaceId: string,
): Promise<OpenConnection | undefined> {
  const linear = deps.linear;
  if (!linear) return undefined;
  let connection = await readConnection(deps.db, workspaceId);
  if (connection?.status !== 'active') return undefined;
  const key = linear.config.encryptionKey;
  const now = nowOf(deps);

  const expiring =
    connection.tokenExpiresAt &&
    connection.tokenExpiresAt.getTime() - now.getTime() < REFRESH_MARGIN_MS;
  if (expiring && connection.refreshTokenEnc) {
    try {
      const tokens = await refreshTokens(
        linear.config,
        decryptSecret(connection.refreshTokenEnc, key),
        fetch,
        now,
      );
      const [updated] = await deps.db
        .update(linearConnections)
        .set({
          accessTokenEnc: encryptSecret(tokens.accessToken, key),
          ...(tokens.refreshToken
            ? { refreshTokenEnc: encryptSecret(tokens.refreshToken, key) }
            : {}),
          tokenExpiresAt: tokens.expiresAt,
          lastError: null,
        })
        .where(eq(linearConnections.id, connection.id))
        .returning();
      if (updated) connection = updated;
    } catch (err) {
      if (!(err instanceof LinearOAuthError) || (err.status ?? 500) >= 500) throw err;
      // Another job may have refreshed first, using up this refresh token.
      const latest = await readConnection(deps.db, workspaceId);
      if (latest?.tokenExpiresAt && latest.tokenExpiresAt > (connection.tokenExpiresAt ?? now)) {
        connection = latest;
      } else {
        await markConnection(deps.db, workspaceId, {
          status: 'revoked',
          lastError: 'refresh_failed',
        });
        deps.logger.warn('linear_refresh_failed', { workspaceId, code: err.code });
        return undefined;
      }
    }
  }

  const api = retrying(
    createLinearApi({
      accessToken: decryptSecret(connection.accessTokenEnc, key),
      apiUrl: linear.config.apiUrl,
    }),
    linear.sleep ? { sleep: linear.sleep } : {},
  );
  return { connection, api };
}

/** Linear rejected the token: the connection must be redone in Settings. */
export async function lostAccess(deps: WorkerDeps, workspaceId: string) {
  await markConnection(deps.db, workspaceId, { status: 'error', lastError: 'auth_failed' });
  deps.logger.warn('linear_auth_failed', { workspaceId });
}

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

// ---------------------------------------------------------------------------
// Sending a report (L-02, L-03)
// ---------------------------------------------------------------------------

export type SendOutcome =
  'created' | 'merged' | 'not_connected' | 'not_ready' | 'before_connection' | 'no_team';

type CreatePlan = {
  outcome: 'go';
  mode: 'create';
  teamId: string;
  stateId: string | null;
  /** The closest issue, for a possible duplicate: linked as related. */
  targetIssueId: string | null;
};
type SendPlan =
  | { outcome: Exclude<SendOutcome, 'created' | 'merged'> }
  | { outcome: 'go'; mode: 'merge'; targetIssueId: string }
  | CreatePlan;

/**
 * Where a duplicate points in Linear: a synced Linear issue directly, or the
 * Linear issue of the report it matched (if that one was sent).
 */
async function duplicateTarget(
  db: Database,
  ids: SubmissionIds,
  result: { duplicateOfLinearIssueId: string | null; duplicateOfSubmissionId: string | null },
): Promise<string | null> {
  if (result.duplicateOfLinearIssueId) return result.duplicateOfLinearIssueId;
  if (!result.duplicateOfSubmissionId) return null;
  const [link] = await db
    .select({ issueId: linearLinks.linearIssueId })
    .from(linearLinks)
    .where(
      inWorkspace(
        linearLinks,
        ids.workspaceId,
        eq(linearLinks.submissionId, result.duplicateOfSubmissionId),
      ),
    )
    .orderBy(desc(linearLinks.createdAt))
    .limit(1);
  return link?.issueId ?? null;
}

async function planSend(deps: WorkerDeps, ids: SubmissionIds, manual: boolean): Promise<SendPlan> {
  const { db } = deps;
  const open = await openConnection(deps, ids.workspaceId);
  if (!open) return { outcome: 'not_connected' };

  const [row] = await db
    .select({
      status: submissions.status,
      createdAt: submissions.createdAt,
      projectId: submissions.projectId,
      teamId: projects.linearTeamId,
      stateId: projects.linearTargetStateId,
    })
    .from(submissions)
    .innerJoin(
      projects,
      and(
        eq(projects.id, submissions.projectId),
        eq(projects.workspaceId, submissions.workspaceId),
      ),
    )
    .where(inWorkspace(submissions, ids.workspaceId, eq(submissions.id, ids.submissionId)));
  if (row?.status !== 'triaged') return { outcome: 'not_ready' };
  // Only reports made after Linear was connected go automatically; older
  // ones wait for someone to press "Send to Linear".
  if (!manual && row.createdAt < open.connection.createdAt) return { outcome: 'before_connection' };

  const [result] = await db
    .select({
      decision: aiResults.duplicateDecision,
      duplicateOfLinearIssueId: aiResults.duplicateOfLinearIssueId,
      duplicateOfSubmissionId: aiResults.duplicateOfSubmissionId,
    })
    .from(aiResults)
    .where(
      inWorkspace(
        aiResults,
        ids.workspaceId,
        eq(aiResults.submissionId, ids.submissionId),
        eq(aiResults.isCurrent, true),
      ),
    );
  const target = result ? await duplicateTarget(db, ids, result) : null;

  if (result?.decision === 'merge' && target) {
    try {
      const issue = await open.api.issue(target);
      if (issue) return { outcome: 'go', mode: 'merge', targetIssueId: target };
    } catch (err) {
      if (err instanceof LinearAuthError) {
        await lostAccess(deps, ids.workspaceId);
        return { outcome: 'not_connected' };
      }
      throw err;
    }
    // The issue was deleted in Linear: make a new one instead.
  }

  let teamId = row.teamId;
  if (!teamId) {
    // With exactly one team there is nothing to choose: use it.
    let teams: { id: string }[];
    try {
      teams = await open.api.teams();
    } catch (err) {
      if (err instanceof LinearAuthError) {
        await lostAccess(deps, ids.workspaceId);
        return { outcome: 'not_connected' };
      }
      throw err;
    }
    const [only] = teams;
    if (teams.length !== 1 || !only) return { outcome: 'no_team' };
    teamId = only.id;
    await db
      .update(projects)
      .set({ linearTeamId: teamId })
      .where(
        inWorkspace(
          projects,
          ids.workspaceId,
          eq(projects.id, row.projectId),
          isNull(projects.linearTeamId),
        ),
      );
  }
  return {
    outcome: 'go',
    mode: 'create',
    teamId,
    stateId: row.stateId,
    targetIssueId: result?.decision === 'possible_duplicate' ? target : null,
  };
}

/** Everything about a report that goes into the Linear issue. Never the reporter's email. */
async function issueReport(
  deps: WorkerDeps,
  ids: SubmissionIds,
): Promise<(IssueReport & { screenshotKey: string | null }) | undefined> {
  const { db } = deps;
  const [row] = await db
    .select({
      ref: submissions.ref,
      text: submissions.text,
      translatedText: submissions.translatedText,
      followups: submissions.followups,
      type: submissions.type,
      source: submissions.source,
      priority: submissions.priority,
      needsTriage: submissions.needsTriage,
      url: submissions.url,
      ev: {
        env: evidence.env,
        trail: evidence.trail,
        console: evidence.console,
        network: evidence.network,
        screenshotKey: evidence.screenshotKey,
      },
      reporterName: reporters.name,
      accountName: hostAccounts.name,
      plan: hostAccounts.plan,
      slug: workspaces.slug,
    })
    .from(submissions)
    .innerJoin(workspaces, eq(workspaces.id, submissions.workspaceId))
    .leftJoin(
      evidence,
      and(
        eq(evidence.submissionId, submissions.id),
        eq(evidence.workspaceId, submissions.workspaceId),
      ),
    )
    .leftJoin(
      reporters,
      and(
        eq(reporters.id, submissions.reporterId),
        eq(reporters.workspaceId, submissions.workspaceId),
      ),
    )
    .leftJoin(
      hostAccounts,
      and(
        eq(hostAccounts.id, reporters.hostAccountId),
        eq(hostAccounts.workspaceId, submissions.workspaceId),
      ),
    )
    .where(inWorkspace(submissions, ids.workspaceId, eq(submissions.id, ids.submissionId)));
  if (!row) return undefined;

  // Only what the issue needs: never the embedding or the raw model output.
  const [ai] = await db
    .select({
      title: aiResults.title,
      summary: aiResults.summary,
      reproSteps: aiResults.reproSteps,
      expected: aiResults.expected,
      actual: aiResults.actual,
      severity: aiResults.severity,
      severityReasons: aiResults.severityReasons,
      area: aiResults.area,
      missingInfo: aiResults.missingInfo,
      duplicateDecision: aiResults.duplicateDecision,
    })
    .from(aiResults)
    .where(
      inWorkspace(
        aiResults,
        ids.workspaceId,
        eq(aiResults.submissionId, ids.submissionId),
        eq(aiResults.isCurrent, true),
      ),
    );

  const ev = row.ev;
  const error = ev?.console?.find((c) => c.level === 'error');
  const failed = ev?.network?.find((n) => n.status === 0 || n.status >= 400);
  const appUrl = deps.linear?.appUrl.replace(/\/+$/, '') ?? '';
  return {
    ref: row.ref,
    reportUrl: `${appUrl}/workspaces/${row.slug}/reports/${row.ref}`,
    text: row.text,
    translatedText: row.translatedText,
    followups: row.followups,
    type: row.type,
    source: row.source,
    priority: row.priority,
    needsTriage: row.needsTriage,
    possibleDuplicate: ai?.duplicateDecision === 'possible_duplicate',
    ai: ai
      ? {
          title: ai.title,
          summary: ai.summary,
          reproSteps: ai.reproSteps,
          expected: ai.expected,
          actual: ai.actual,
          severity: ai.severity,
          severityReasons: ai.severityReasons,
          area: ai.area,
          missingInfo: ai.missingInfo,
        }
      : null,
    reporterName: row.reporterName,
    account: row.accountName || row.plan ? { name: row.accountName, plan: row.plan } : null,
    env: ev?.env ?? { url: row.url, viewport: { width: 0, height: 0 }, pixelRatio: 1 },
    trail: ev?.trail ?? [],
    topError: error?.message ?? null,
    failedRequest: failed ? `${failed.method} ${failed.url} ${failed.status || 'failed'}` : null,
    screenshotUrl: null,
    screenshotKey: ev?.screenshotKey ?? null,
  };
}

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

/** Copies the masked screenshot into Linear. A missing screenshot never blocks the issue. */
async function uploadScreenshot(
  deps: WorkerDeps,
  api: LinearApi,
  ids: SubmissionIds,
  key: string,
  ref: string,
): Promise<string | null> {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  const contentType = CONTENT_TYPES[ext];
  if (!contentType) return null;
  try {
    const { url } = await deps.storage.presignGet(key, { expiresInSeconds: 300 });
    const res = await (deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    return await api.uploadFile({ bytes, contentType, filename: `${ref}.${ext}` });
  } catch (err) {
    if (err instanceof LinearAuthError) throw err;
    deps.logger.warn('linear_screenshot_skipped', {
      ...ids,
      error: err instanceof Error ? err.name : 'unknown',
    });
    return null;
  }
}

/** Runs a create; a retry of one that already worked is not an error. */
/** Runs a Linear create; "already exists" (a retried create) is not an error. */
export async function once<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    if (isAlreadyExists(err)) return undefined;
    throw err;
  }
}

async function recordLink(
  deps: WorkerDeps,
  ids: SubmissionIds,
  link: {
    issue: { id: string; identifier: string; url: string; stateType: LinearIssue['stateType'] };
    kind: LinearLinkKind;
    customerNeedId?: string | null;
    via?: 'customer_request' | 'comment';
  },
) {
  const at = nowOf(deps);
  const status = link.kind === 'merged' ? ('merged' as const) : ('sent_to_linear' as const);
  await deps.db.transaction(async (tx) => {
    await tx
      .insert(linearLinks)
      .values({
        workspaceId: ids.workspaceId,
        submissionId: ids.submissionId,
        linearIssueId: link.issue.id,
        linearIdentifier: link.issue.identifier,
        kind: link.kind,
        customerNeedId: link.customerNeedId ?? null,
        state: link.issue.stateType,
        syncedAt: at,
      })
      .onConflictDoNothing();
    await tx
      .update(submissions)
      .set({ status })
      .where(inWorkspace(submissions, ids.workspaceId, eq(submissions.id, ids.submissionId)));
    await tx.insert(submissionEvents).values({
      workspaceId: ids.workspaceId,
      submissionId: ids.submissionId,
      actorType: 'system',
      kind: 'linear_linked',
      data: {
        kind: link.kind,
        identifier: link.issue.identifier,
        url: link.issue.url,
        ...(link.via ? { via: link.via } : {}),
      },
      createdAt: at,
    });
  });
}

export interface SendResult {
  outcome: SendOutcome;
  identifier?: string;
}

/**
 * Sends one triaged report to Linear: a new issue, or a Customer Request on
 * the issue it duplicates (a comment when the plan has no Customer Requests).
 * Safe to run twice: every Linear object gets an ID derived from the report.
 */
export async function sendToLinear(
  deps: WorkerDeps,
  ids: SubmissionIds,
  step: Step,
  options: { manual?: boolean } = {},
): Promise<SendResult> {
  const plan = await step.run('plan', () => planSend(deps, ids, options.manual ?? false));
  if (plan.outcome !== 'go') {
    if (plan.outcome === 'no_team') {
      await step.run('note-no-team', () =>
        event(deps.db, ids, 'linear_waiting', { reason: 'no_team' }, nowOf(deps)),
      );
    }
    return { outcome: plan.outcome };
  }

  const go = plan;
  return step.run(go.mode === 'merge' ? 'merge' : 'create', async () => {
    const open = await openConnection(deps, ids.workspaceId);
    if (!open) return { outcome: 'not_connected' as const };
    const report = await issueReport(deps, ids);
    if (!report) return { outcome: 'not_ready' as const };
    try {
      return go.mode === 'merge'
        ? await merge(deps, open, ids, report, go.targetIssueId)
        : await create(deps, open, ids, report, go);
    } catch (err) {
      if (err instanceof LinearAuthError) {
        await lostAccess(deps, ids.workspaceId);
        return { outcome: 'not_connected' as const };
      }
      throw err;
    }
  });
}

async function create(
  deps: WorkerDeps,
  { api }: OpenConnection,
  ids: SubmissionIds,
  report: IssueReport & { screenshotKey: string | null },
  plan: CreatePlan,
): Promise<SendResult> {
  const issueId = linearIdFor('issue', ids.submissionId);
  let issue: Pick<LinearIssue, 'id' | 'identifier' | 'url' | 'stateType'> | undefined =
    await api.issue(issueId);
  if (!issue) {
    const labelIds: string[] = [];
    for (const name of issueLabels(report)) {
      labelIds.push(await api.ensureLabel(name, LABEL_COLORS[name] ?? '#95A2B3'));
    }
    const screenshotUrl = report.screenshotKey
      ? await uploadScreenshot(deps, api, ids, report.screenshotKey, report.ref)
      : null;
    const withShot = { ...report, screenshotUrl };
    const created = await once(() =>
      api.createIssue({
        id: issueId,
        teamId: plan.teamId,
        title: issueTitle(withShot),
        description: issueDescription(withShot),
        priority: issuePriority(withShot),
        labelIds,
        ...(plan.stateId ? { stateId: plan.stateId } : {}),
      }),
    );
    issue = created ?? (await api.issue(issueId));
    if (!issue) throw new Error('linear_issue_missing');
  }

  await once(() =>
    api.createAttachment({
      id: linearIdFor('attachment', ids.submissionId),
      issueId,
      title: `Otto feedback ${report.ref}`,
      subtitle: 'Their words, screenshot and context',
      url: report.reportUrl,
    }),
  );
  const related = plan.targetIssueId;
  if (related && related !== issueId) {
    await once(() =>
      api.relate({
        id: linearIdFor('relation', ids.submissionId),
        issueId,
        relatedIssueId: related,
      }),
    );
  }
  await recordLink(deps, ids, {
    issue,
    kind: plan.targetIssueId ? 'related' : 'created',
  });
  // The local copy gives the dashboard its link now; the next sync embeds it.
  const full = await api.issue(issueId);
  if (full) await saveIssueCopies(deps, ids.workspaceId, [full]);
  return { outcome: 'created', identifier: issue.identifier };
}

async function merge(
  deps: WorkerDeps,
  { api, connection }: OpenConnection,
  ids: SubmissionIds,
  report: IssueReport,
  targetIssueId: string,
): Promise<SendResult> {
  const issue = await api.issue(targetIssueId);
  if (!issue) throw new Error('linear_issue_missing');

  let customerNeedId: string | null = null;
  let via: 'customer_request' | 'comment' = 'comment';
  if (connection.customerRequests !== false) {
    const id = linearIdFor('customer-request', ids.submissionId);
    try {
      await once(() =>
        api.createCustomerRequest({
          id,
          issueId: targetIssueId,
          body: mergeBody(report, false),
          attachmentUrl: report.reportUrl,
        }),
      );
      customerNeedId = id;
      via = 'customer_request';
      if (connection.customerRequests !== true) {
        await markConnection(deps.db, ids.workspaceId, { customerRequests: true });
      }
    } catch (err) {
      if (!(err instanceof LinearUnavailableFeatureError)) throw err;
      await markConnection(deps.db, ids.workspaceId, { customerRequests: false });
      deps.logger.info('linear_customer_requests_unavailable', { workspaceId: ids.workspaceId });
    }
  }
  if (via === 'comment') {
    await once(() =>
      api.createComment({
        id: linearIdFor('comment', ids.submissionId),
        issueId: targetIssueId,
        body: mergeBody(report, true),
      }),
    );
  }
  await recordLink(deps, ids, { issue, kind: 'merged', customerNeedId, via });
  const fresh = await api.issue(targetIssueId);
  if (fresh) await saveIssueCopies(deps, ids.workspaceId, [fresh]);
  return { outcome: 'merged', identifier: issue.identifier };
}

/**
 * Reports that should be in Linear but are not: triaged after the
 * connection, with no link, older than `minAgeMs` (their event was lost, or
 * their project had no team yet).
 */
export async function findUnsent(
  db: Database,
  workspaceId: string,
  since: Date,
  before: Date,
  projectId?: string,
): Promise<SubmissionIds[]> {
  return db
    .select({ submissionId: submissions.id, workspaceId: submissions.workspaceId })
    .from(submissions)
    .where(
      inWorkspace(
        submissions,
        workspaceId,
        eq(submissions.status, 'triaged'),
        gt(submissions.createdAt, since),
        lt(submissions.createdAt, before),
        projectId ? eq(submissions.projectId, projectId) : undefined,
        sql`not exists (select 1 from ${linearLinks} where ${linearLinks.submissionId} = ${submissions.id})`,
      ),
    )
    .orderBy(asc(submissions.createdAt))
    .limit(200);
}

// ---------------------------------------------------------------------------
// Keeping up with Linear (A-04, L-04)
// ---------------------------------------------------------------------------

export interface SyncResult {
  outcome: 'synced' | 'not_connected';
  issues?: number;
  embedded?: number;
  moved?: number;
}

const excerpt = (description: string | null) =>
  description ? description.slice(0, DESCRIPTION_EXCERPT) : null;

/** Saves issues to the local copy and their state to linked reports. No embedding. */
async function saveIssueCopies(deps: WorkerDeps, workspaceId: string, issues: LinearIssue[]) {
  const { db } = deps;
  const at = nowOf(deps);
  for (const i of issues) {
    const values = {
      identifier: i.identifier,
      teamId: i.teamId,
      title: i.title,
      descriptionExcerpt: excerpt(i.description),
      stateType: i.stateType,
      url: i.url,
      customerNeedCount: i.customerCount,
      linearUpdatedAt: i.updatedAt ? new Date(i.updatedAt) : null,
      syncedAt: at,
    };
    await db
      .insert(linearIssues)
      .values({ workspaceId, linearIssueId: i.id, ...values })
      .onConflictDoUpdate({
        target: [linearIssues.workspaceId, linearIssues.linearIssueId],
        set: values,
      });
    await db
      .update(linearLinks)
      .set({ state: i.stateType, linearIdentifier: i.identifier, syncedAt: at })
      .where(inWorkspace(linearLinks, workspaceId, eq(linearLinks.linearIssueId, i.id)));
  }
}

/**
 * Saves issues to the local copy, embeds the open ones whose text changed,
 * updates the state on linked reports, and follows issues marked as
 * duplicates in Linear to their canonical issue.
 */
export async function applyIssues(
  deps: WorkerDeps,
  workspaceId: string,
  issues: LinearIssue[],
): Promise<{ embedded: number; moved: number }> {
  const { db } = deps;
  if (!issues.length) return { embedded: 0, moved: 0 };

  const existing = await db
    .select({
      linearIssueId: linearIssues.linearIssueId,
      title: linearIssues.title,
      descriptionExcerpt: linearIssues.descriptionExcerpt,
      embeddingModel: linearIssues.embeddingModel,
    })
    .from(linearIssues)
    .where(
      inWorkspace(
        linearIssues,
        workspaceId,
        inArray(
          linearIssues.linearIssueId,
          issues.map((i) => i.id),
        ),
      ),
    );
  const before = new Map(existing.map((e) => [e.linearIssueId, e]));

  await saveIssueCopies(deps, workspaceId, issues);

  // Embed open issues that are new or whose text changed. Titles and
  // descriptions are redacted first: models never see personal data.
  const toEmbed = issues.filter((i) => {
    if (i.stateType === 'completed' || i.stateType === 'canceled') return false;
    const old = before.get(i.id);
    return (
      !old?.embeddingModel ||
      old.embeddingModel !== deps.ai.embeddingModel ||
      old.title !== i.title ||
      old.descriptionExcerpt !== excerpt(i.description)
    );
  });
  let embedded = 0;
  for (let n = 0; n < toEmbed.length; n += EMBED_BATCH) {
    const batch = toEmbed.slice(n, n + EMBED_BATCH);
    const texts = batch.map((i) => {
      const r = createRedactor();
      return `${r.text(i.title)}\n${r.text(excerpt(i.description) ?? '')}`.trim();
    });
    const result = await deps.ai.embed({ workspaceId }, texts, 'document');
    if (!result.ok) {
      deps.logger.warn('linear_embedding_skipped', { workspaceId, reason: result.reason });
      break;
    }
    for (const [k, issue] of batch.entries()) {
      const vector = result.vectors[k];
      if (!vector) continue;
      await db
        .update(linearIssues)
        .set({ embedding: vector, embeddingModel: result.model })
        .where(inWorkspace(linearIssues, workspaceId, eq(linearIssues.linearIssueId, issue.id)));
      embedded++;
    }
  }

  const moved = await followDuplicates(deps, workspaceId, issues);
  return { embedded, moved };
}

/**
 * An issue Otto linked to was marked as a duplicate in Linear: link its
 * reports to the canonical issue too, so later updates reach them.
 */
async function followDuplicates(
  deps: WorkerDeps,
  workspaceId: string,
  issues: LinearIssue[],
): Promise<number> {
  const dupes = new Map(
    issues.flatMap((i) =>
      i.duplicateOfId ? [[i.id, { identifier: i.identifier, to: i.duplicateOfId }] as const] : [],
    ),
  );
  if (!dupes.size) return 0;
  const { db } = deps;
  const links = await db
    .select({
      submissionId: linearLinks.submissionId,
      linearIssueId: linearLinks.linearIssueId,
    })
    .from(linearLinks)
    .where(
      inWorkspace(linearLinks, workspaceId, inArray(linearLinks.linearIssueId, [...dupes.keys()])),
    );
  if (!links.length) return 0;

  const open = await openConnection(deps, workspaceId);
  if (!open) return 0;
  const canonical = await open.api.issuesByIds([...new Set([...dupes.values()].map((d) => d.to))]);
  const byId = new Map(canonical.map((c) => [c.id, c]));
  const at = nowOf(deps);
  let moved = 0;
  for (const link of links) {
    const from = dupes.get(link.linearIssueId);
    const to = from && byId.get(from.to);
    if (!from || !to) continue;
    const inserted = await db
      .insert(linearLinks)
      .values({
        workspaceId,
        submissionId: link.submissionId,
        linearIssueId: to.id,
        linearIdentifier: to.identifier,
        kind: 'merged',
        state: to.stateType,
        syncedAt: at,
      })
      .onConflictDoNothing()
      .returning({ id: linearLinks.id });
    if (!inserted.length) continue;
    moved++;
    await event(
      db,
      { workspaceId, submissionId: link.submissionId },
      'linear_duplicate',
      { from: from.identifier, to: to.identifier, url: to.url },
      at,
    );
  }
  if (canonical.length) await applyIssues(deps, workspaceId, canonical);
  return moved;
}

/** Fetches issues changed since the last sync (L-04, A-04). */
export async function syncWorkspace(deps: WorkerDeps, workspaceId: string): Promise<SyncResult> {
  const open = await openConnection(deps, workspaceId);
  if (!open) return { outcome: 'not_connected' };
  const started = nowOf(deps);
  const since =
    open.connection.lastSyncedAt ??
    new Date(started.getTime() - FIRST_SYNC_DAYS * 24 * 60 * 60_000);
  let count = 0;
  let embedded = 0;
  let moved = 0;
  let after: string | undefined;
  try {
    for (let page = 0; page < SYNC_MAX_PAGES; page++) {
      const { issues, next } = await open.api.issuesUpdatedSince(since, after);
      const applied = await applyIssues(deps, workspaceId, issues);
      count += issues.length;
      embedded += applied.embedded;
      moved += applied.moved;
      after = next;
      if (!next) break;
    }
  } catch (err) {
    if (err instanceof LinearAuthError) {
      await lostAccess(deps, workspaceId);
      return { outcome: 'not_connected' };
    }
    throw err;
  }
  // With pages left over, the next run carries on from the same point.
  if (!after)
    await markConnection(deps.db, workspaceId, { lastSyncedAt: started, lastError: null });
  return { outcome: 'synced', issues: count, embedded, moved };
}

/** Refreshes single issues, for webhooks. */
export async function refreshIssues(
  deps: WorkerDeps,
  workspaceId: string,
  issueIds: string[],
): Promise<SyncResult> {
  const open = await openConnection(deps, workspaceId);
  if (!open) return { outcome: 'not_connected' };
  try {
    const issues = await open.api.issuesByIds(issueIds);
    const applied = await applyIssues(deps, workspaceId, issues);
    return { outcome: 'synced', issues: issues.length, ...applied };
  } catch (err) {
    if (err instanceof LinearAuthError) {
      await lostAccess(deps, workspaceId);
      return { outcome: 'not_connected' };
    }
    throw err;
  }
}

/**
 * Nightly reconciliation (L-04): re-reads every issue Otto linked to or keeps
 * open in its copy, in case a webhook or sync was missed. Issues Linear no
 * longer returns (deleted) are marked canceled.
 */
export async function reconcileWorkspace(
  deps: WorkerDeps,
  workspaceId: string,
): Promise<SyncResult> {
  const { db } = deps;
  const open = await openConnection(deps, workspaceId);
  if (!open) return { outcome: 'not_connected' };
  const linked = await db
    .selectDistinct({ id: linearLinks.linearIssueId })
    .from(linearLinks)
    .where(inWorkspace(linearLinks, workspaceId));
  const openIssues = await db
    .select({ id: linearIssues.linearIssueId })
    .from(linearIssues)
    .where(
      inWorkspace(
        linearIssues,
        workspaceId,
        notInArray(linearIssues.stateType, ['completed', 'canceled']),
      ),
    );
  const all = [...new Set([...linked, ...openIssues].map((r) => r.id))];
  let count = 0;
  let embedded = 0;
  let moved = 0;
  try {
    for (let n = 0; n < all.length; n += 50) {
      const chunk = all.slice(n, n + 50);
      const issues = await open.api.issuesByIds(chunk);
      const applied = await applyIssues(deps, workspaceId, issues);
      count += issues.length;
      embedded += applied.embedded;
      moved += applied.moved;
      const found = new Set(issues.map((i) => i.id));
      const gone = chunk.filter((id) => !found.has(id));
      if (gone.length) {
        await db
          .update(linearIssues)
          .set({ stateType: 'canceled', syncedAt: nowOf(deps) })
          .where(inWorkspace(linearIssues, workspaceId, inArray(linearIssues.linearIssueId, gone)));
        await db
          .update(linearLinks)
          .set({ state: 'canceled', syncedAt: nowOf(deps) })
          .where(inWorkspace(linearLinks, workspaceId, inArray(linearLinks.linearIssueId, gone)));
      }
    }
  } catch (err) {
    if (err instanceof LinearAuthError) {
      await lostAccess(deps, workspaceId);
      return { outcome: 'not_connected' };
    }
    throw err;
  }
  return { outcome: 'synced', issues: count, embedded, moved };
}

/** Workspaces with an active connection. A system job across workspaces: IDs only. */
export async function activeConnections(
  db: Database,
): Promise<{ workspaceId: string; createdAt: Date }[]> {
  return db
    .select({ workspaceId: linearConnections.workspaceId, createdAt: linearConnections.createdAt })
    .from(linearConnections)
    .where(eq(linearConnections.status, 'active'));
}

/** Workspaces connected to a Linear organization, for webhooks. */
export async function workspacesForOrg(db: Database, linearOrgId: string): Promise<string[]> {
  const rows = await db
    .select({ workspaceId: linearConnections.workspaceId })
    .from(linearConnections)
    .where(
      and(eq(linearConnections.linearOrgId, linearOrgId), eq(linearConnections.status, 'active')),
    );
  return rows.map((r) => r.workspaceId);
}
