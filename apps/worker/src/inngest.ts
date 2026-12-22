import { type Database, submissions } from '@otto/db';
import { and, asc, eq, lt } from 'drizzle-orm';
import { Inngest } from 'inngest';
import type { Step, WorkerDeps } from './deps';
import type { SubmissionIds } from './load';
import { dedupeStage, finishNeedsTriage, understandStage } from './pipeline';

export const EVENTS = {
  created: 'otto/submission.created',
  understood: 'otto/submission.understood',
} as const;

/** Event data is IDs only: Inngest keeps events outside the EU. */
export type SubmissionEventData = SubmissionIds & { projectId?: string };

export const SWEEP_AGE_MS = 5 * 60_000;
const SWEEP_BATCH = 200;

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

export function createFunctions(inngest: OttoInngest, deps: WorkerDeps) {
  const understandFn = inngest.createFunction(
    {
      id: 'understand-submission',
      name: 'Screen and understand a report',
      triggers: [{ event: EVENTS.created }],
      retries: 4,
      concurrency: [{ key: 'event.data.workspaceId', limit: 5 }],
      onFailure: async ({ event }) => {
        const ids = (event.data as { event: { data: SubmissionEventData } }).event.data;
        deps.logger.error('pipeline_failed', { ...ids, stage: 'understand' });
        await finishNeedsTriage(deps, ids, 'pipeline_failed');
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
        deps.logger.error('pipeline_failed', { ...ids, stage: 'deduplicate' });
        await finishNeedsTriage(deps, ids, 'dedupe_failed');
      },
    },
    async ({ event, step }) => dedupeStage(deps, event.data as SubmissionEventData, asStep(step)),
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

  return [understandFn, dedupeFn, sweepFn];
}
