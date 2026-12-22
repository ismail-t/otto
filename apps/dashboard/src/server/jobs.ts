import {
  findUnsent,
  inlineStep,
  type OttoInngest,
  requestLinearSync,
  sendToLinear,
  sendToLinearNow,
  sendWaiting,
  syncWorkspace,
  type WorkerDeps,
} from '@otto/worker';

/** Background work the dashboard starts. */
export interface Jobs {
  /** "Send to Linear" on a report. */
  sendToLinear(ids: { workspaceId: string; submissionId: string }): Promise<void>;
  /** Pull issues from Linear now, for example right after connecting. */
  syncLinear(workspaceId: string): Promise<void>;
  /** A project got its Linear team: send the reports that were waiting for one. */
  sendWaiting(workspaceId: string, projectId: string, connectedAt: Date): Promise<number>;
}

/**
 * Inngest events normally. With OTTO_RUN_JOBS_INLINE=1 (end-to-end tests,
 * never production) the work runs inside the request instead, so tests need
 * no Inngest server.
 */
export function createJobs(inngest: OttoInngest, deps: WorkerDeps, inline: boolean): Jobs {
  if (!inline) {
    return {
      sendToLinear: (ids) => sendToLinearNow(inngest, ids),
      syncLinear: (workspaceId) => requestLinearSync(inngest, workspaceId),
      sendWaiting: (workspaceId, projectId, connectedAt) =>
        sendWaiting(inngest, deps.db, workspaceId, projectId, connectedAt),
    };
  }
  return {
    async sendToLinear(ids) {
      await sendToLinear(deps, ids, inlineStep, { manual: true });
    },
    async syncLinear(workspaceId) {
      await syncWorkspace(deps, workspaceId);
    },
    async sendWaiting(workspaceId, projectId, connectedAt) {
      const waiting = await findUnsent(deps.db, workspaceId, connectedAt, new Date(), projectId);
      for (const ids of waiting) await sendToLinear(deps, ids, inlineStep);
      return waiting.length;
    },
  };
}
