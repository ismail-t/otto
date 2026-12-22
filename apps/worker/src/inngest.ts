import { type Database, submissionEvents, submissions } from '@otto/db';
import { and, asc, eq, lt } from 'drizzle-orm';
import { Inngest } from 'inngest';
import type { Step, WorkerDeps } from './deps';
import { reportFriction } from './friction';
import {
  activeConnections,
  findUnsent,
  reconcileWorkspace,
  refreshIssues,
  sendToLinear,
  syncWorkspace,
} from './linear';
import type { SubmissionIds } from './load';
import { dedupeStage, finishNeedsTriage, understandStage } from './pipeline';

export const EVENTS = {
  created: 'otto/submission.created',
  understood: 'otto/submission.understood',
  /** Triaged: send it to Linear (milestone 6). */
  ready: 'otto/submission.ready',
  linearSync: 'otto/linear.sync',
  linearIssues: 'otto/linear.issues',
  /** P-01 → Linear: check one workspace's friction hotspots. */
  friction: 'otto/friction.report',
} as const;

/** Event data is IDs only: Inngest keeps events outside the EU. */
export type SubmissionEventData = SubmissionIds & { projectId?: string };
export type ReadyEventData = SubmissionIds & { manual?: boolean };
export interface LinearIssuesEventData {
  workspaceId: string;
  issueIds: string[];
}

export const SWEEP_AGE_MS = 5 * 60_000;
const SWEEP_BATCH = 200;
/** A triaged report with no Linear link after this long gets sent again. */
const UNSENT_AGE_MS = 10 * 60_000;
export const DEFAULT_LINEAR_SYNC_CRON = '*/5 * * * *';
/** Friction goes to Linear once a day, early morning in Europe. */
export const FRICTION_CRON = 'TZ=UTC 0 6 * * *';

export function createInngestClient() {
  return new Inngest({ id: 'otto' });
}

export type OttoInngest = ReturnType<typeof createInngestClient>;

/**
 * Sends the event that starts the pipeline. The event ID is the submission
 * ID, so a resend (by the sweep, or a retried request) is dropped by Inngest
 * instead of processing the report twice.
 */
export async function sendSubmissionCreated(inngest: OttoInngest, data: SubmissionEventData) {
  await inngest.send({ id: `created-${data.submissionId}`, name: EVENTS.created, data });
}

const readyEvent = (ids: SubmissionIds, suffix = '') => ({
  id: `ready-${ids.submissionId}${suffix}`,
  name: EVENTS.ready,
  data: { submissionId: ids.submissionId, workspaceId: ids.workspaceId } satisfies ReadyEventData,
});

/** "Send to Linear" from the dashboard, for reports made before Linear was connected. */
export async function sendToLinearNow(inngest: OttoInngest, ids: SubmissionIds) {
  await inngest.send({
    id: `ready-${ids.submissionId}-manual-${Date.now()}`,
    name: EVENTS.ready,
    data: { ...ids, manual: true } satisfies ReadyEventData,
  });
}

/** Re-queues a project's waiting reports, after someone picks its Linear team. */
export async function sendWaiting(
  inngest: OttoInngest,
  db: Database,
  workspaceId: string,
  projectId: string,
  connectedAt: Date,
) {
  const waiting = await findUnsent(db, workspaceId, connectedAt, new Date(), projectId);
  if (waiting.length) {
    await inngest.send(waiting.map((ids) => readyEvent(ids, `-team-${Date.now()}`)));
  }
  return waiting.length;
}

/** Starts a sync for one workspace now, for example right after connecting. */
export async function requestLinearSync(inngest: OttoInngest, workspaceId: string) {
  await inngest.send({ name: EVENTS.linearSync, data: { workspaceId } });
}

/** Linear webhook: these issues changed. */
export async function sendLinearIssuesChanged(inngest: OttoInngest, data: LinearIssuesEventData) {
  await inngest.send({ name: EVENTS.linearIssues, data });
}

/**
 * Reports still `new` after five minutes: the event never arrived (Inngest
 * down, or the send failed after the report was saved). This is a system job
 * across workspaces; it reads only IDs.
 */
export async function findStuckSubmissions(db: Database, now: Date): Promise<SubmissionIds[]> {
  return db
    .select({ submissionId: submissions.id, workspaceId: submissions.workspaceId })
    .from(submissions)
    .where(
      and(
        eq(submissions.status, 'new'),
        lt(submissions.createdAt, new Date(now.getTime() - SWEEP_AGE_MS)),
      ),
    )
    .orderBy(asc(submissions.createdAt))
    .limit(SWEEP_BATCH);
}

const asStep = (step: {
  run: (name: string, fn: () => Promise<unknown>) => Promise<unknown>;
}): Step => ({
  run: (name, fn) => step.run(name, fn) as never,
});

export interface FunctionOptions {
  /** How often to pull changes from Linear. Webhooks make this a fallback. */
  linearSyncCron?: string;
}

export function createFunctions(
  inngest: OttoInngest,
  deps: WorkerDeps,
  options: FunctionOptions = {},
) {
  const failed = async (ids: SubmissionEventData, stage: string, reason: string) => {
    deps.logger.error('pipeline_failed', { ...ids, stage });
    await finishNeedsTriage(deps, ids, reason);
    await inngest.send(readyEvent(ids));
  };

  const understandFn = inngest.createFunction(
    {
      id: 'understand-submission',
      name: 'Screen and understand a report',
      triggers: [{ event: EVENTS.created }],
      retries: 4,
      concurrency: [{ key: 'event.data.workspaceId', limit: 5 }],
      onFailure: async ({ event }) => {
        const ids = (event.data as { event: { data: SubmissionEventData } }).event.data;
        await failed(ids, 'understand', 'pipeline_failed');
      },
    },
    async ({ event, step }) => {
      const ids = event.data as SubmissionEventData;
      const result = await understandStage(deps, ids, asStep(step));
      if (result.next === 'dedupe') {
        await step.sendEvent('start-dedupe', {
          id: `understood-${ids.submissionId}`,
          name: EVENTS.understood,
          data: { submissionId: ids.submissionId, workspaceId: ids.workspaceId },
        });
      } else if (result.outcome === 'needs_triage') {
        await step.sendEvent('ready', readyEvent(ids));
      }
      return result;
    },
  );

  const dedupeFn = inngest.createFunction(
    {
      id: 'deduplicate-submission',
      name: 'Deduplicate and prioritise a report',
      triggers: [{ event: EVENTS.understood }],
      retries: 4,
      // One at a time per workspace: two reports of the same incident sent
      // seconds apart must see each other.
      concurrency: [{ key: 'event.data.workspaceId', limit: 1 }],
      onFailure: async ({ event }) => {
        const ids = (event.data as { event: { data: SubmissionEventData } }).event.data;
        await failed(ids, 'deduplicate', 'dedupe_failed');
      },
    },
    async ({ event, step }) => {
      const ids = event.data as SubmissionEventData;
      const result = await dedupeStage(deps, ids, asStep(step));
      await step.sendEvent('ready', readyEvent(ids));
      return result;
    },
  );

  const sweepFn = inngest.createFunction(
    {
      id: 'sweep-stuck-submissions',
      name: 'Restart reports whose event was lost',
      triggers: [{ cron: '*/5 * * * *' }],
    },
    async ({ step }) => {
      const stuck = await step.run('find', () =>
        findStuckSubmissions(deps.db, deps.now?.() ?? new Date()),
      );
      if (stuck.length) {
        await step.sendEvent(
          'resend',
          stuck.map((ids) => ({
            id: `created-${ids.submissionId}`,
            name: EVENTS.created,
            data: ids,
          })),
        );
        deps.logger.warn('sweep_resent', { count: stuck.length });
      }
      return { resent: stuck.length };
    },
  );

  const sendFn = inngest.createFunction(
    {
      id: 'send-to-linear',
      name: 'Send a report to Linear',
      triggers: [{ event: EVENTS.ready }],
      retries: 5,
      // The Linear queue: one report at a time per workspace (so two reports
      // merging into one new issue cannot race), and a ceiling well under
      // Linear's 5,000 requests an hour.
      concurrency: [{ key: 'event.data.workspaceId', limit: 1 }],
      throttle: { key: 'event.data.workspaceId', limit: 60, period: '1m' },
      onFailure: async ({ event, error }) => {
        const ids = (event.data as { event: { data: ReadyEventData } }).event.data;
        deps.logger.error('linear_send_failed', { ...ids, error: error.name });
        await deps.db.insert(submissionEvents).values({
          workspaceId: ids.workspaceId,
          submissionId: ids.submissionId,
          actorType: 'system',
          kind: 'linear_failed',
          data: { error: error.name },
        });
      },
    },
    async ({ event, step }) => {
      const data = event.data as ReadyEventData;
      const result = await sendToLinear(
        deps,
        { submissionId: data.submissionId, workspaceId: data.workspaceId },
        asStep(step),
        { manual: data.manual ?? false },
      );
      deps.logger.info('linear_send', { ...data, outcome: result.outcome });
      return result;
    },
  );

  const syncScheduleFn = inngest.createFunction(
    {
      id: 'linear-sync-schedule',
      name: 'Pull changes from Linear',
      triggers: [{ cron: options.linearSyncCron || DEFAULT_LINEAR_SYNC_CRON }],
    },
    async ({ step }) => {
      const connections = await step.run('find', () => activeConnections(deps.db));
      if (connections.length) {
        await step.sendEvent(
          'sync',
          connections.map((c) => ({
            name: EVENTS.linearSync,
            data: { workspaceId: c.workspaceId },
          })),
        );
      }
      return { workspaces: connections.length };
    },
  );

  const syncFn = inngest.createFunction(
    {
      id: 'linear-sync',
      name: 'Sync one workspace with Linear',
      triggers: [{ event: EVENTS.linearSync }],
      retries: 3,
      concurrency: [{ key: 'event.data.workspaceId', limit: 1 }],
      // Several requests at once (cron, connect, webhook bursts) make one run.
      debounce: { key: 'event.data.workspaceId', period: '10s' },
    },
    async ({ event, step }) => {
      const { workspaceId } = event.data as { workspaceId: string };
      return step.run('sync', () => syncWorkspace(deps, workspaceId));
    },
  );

  const issuesFn = inngest.createFunction(
    {
      id: 'linear-issues-changed',
      name: 'Refresh issues Linear told us about',
      triggers: [{ event: EVENTS.linearIssues }],
      retries: 3,
      concurrency: [{ key: 'event.data.workspaceId', limit: 1 }],
    },
    async ({ event, step }) => {
      const { workspaceId, issueIds } = event.data as LinearIssuesEventData;
      return step.run('refresh', () => refreshIssues(deps, workspaceId, issueIds.slice(0, 50)));
    },
  );

  const reconcileFn = inngest.createFunction(
    {
      id: 'linear-reconcile',
      name: 'Nightly check against Linear',
      triggers: [{ cron: 'TZ=UTC 30 2 * * *' }],
      retries: 2,
    },
    async ({ step }) => {
      const connections = await step.run('find', () => activeConnections(deps.db));
      let resent = 0;
      for (const c of connections) {
        await step.run(`reconcile-${c.workspaceId}`, () => reconcileWorkspace(deps, c.workspaceId));
        const unsent = await step.run(`unsent-${c.workspaceId}`, () => {
          const now = deps.now?.() ?? new Date();
          return findUnsent(
            deps.db,
            c.workspaceId,
            new Date(c.createdAt),
            new Date(now.getTime() - UNSENT_AGE_MS),
          );
        });
        if (unsent.length) {
          const day = new Date().toISOString().slice(0, 10);
          await step.sendEvent(
            `resend-${c.workspaceId}`,
            unsent.map((ids) => readyEvent(ids, `-${day}`)),
          );
          resent += unsent.length;
        }
      }
      return { workspaces: connections.length, resent };
    },
  );

  const frictionScheduleFn = inngest.createFunction(
    {
      id: 'friction-schedule',
      name: 'Send friction hotspots to Linear',
      triggers: [{ cron: FRICTION_CRON }],
    },
    async ({ step }) => {
      const connections = await step.run('find', () => activeConnections(deps.db));
      if (connections.length) {
        const day = new Date().toISOString().slice(0, 10);
        await step.sendEvent(
          'report',
          connections.map((c) => ({
            id: `friction-${c.workspaceId}-${day}`,
            name: EVENTS.friction,
            data: { workspaceId: c.workspaceId },
          })),
        );
      }
      return { workspaces: connections.length };
    },
  );

  const frictionFn = inngest.createFunction(
    {
      id: 'friction-report',
      name: "Turn one workspace's friction into Linear issues",
      triggers: [{ event: EVENTS.friction }],
      retries: 3,
      // Part of the Linear queue: one run per workspace, well under Linear's limits.
      concurrency: [{ key: 'event.data.workspaceId', limit: 1 }],
      throttle: { key: 'event.data.workspaceId', limit: 60, period: '1m' },
    },
    async ({ event, step }) => {
      const { workspaceId } = event.data as { workspaceId: string };
      const result = await step.run('report', () => reportFriction(deps, workspaceId));
      deps.logger.info('friction_report', { workspaceId, ...result });
      return result;
    },
  );

  return [
    understandFn,
    dedupeFn,
    sweepFn,
    sendFn,
    syncScheduleFn,
    syncFn,
    issuesFn,
    reconcileFn,
    frictionScheduleFn,
    frictionFn,
  ];
}
