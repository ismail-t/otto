'use server';

import { inWorkspace, submissionEvents, submissions } from '@otto/db';
import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { getWorkspaceBySlug } from '@/server/inbox';
import { getLinearStatus } from '@/server/linear';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';

export interface SendState {
  status: 'idle' | 'queued' | 'error';
  message?: string;
}

/** "Send to Linear" on a report that did not go automatically (L-02). */
export async function sendReportAction(
  slug: string,
  submissionId: string,
  _prev: SendState,
): Promise<SendState> {
  const user = await requireUser();
  const { db, jobs, deps } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) return { status: 'error', message: 'Workspace not found.' };
  const connection = await getLinearStatus(db, workspace.id);
  if (connection?.status !== 'active') {
    return { status: 'error', message: 'Linear is not connected. Connect it in Settings.' };
  }
  const [row] = await db
    .select({ status: submissions.status })
    .from(submissions)
    .where(inWorkspace(submissions, workspace.id, eq(submissions.id, submissionId)));
  if (row?.status !== 'triaged') {
    return { status: 'error', message: 'Only feedback Otto has finished reading can be sent.' };
  }
  await db.insert(submissionEvents).values({
    workspaceId: workspace.id,
    submissionId,
    actorType: 'user',
    actorUserId: user.id,
    kind: 'linear_send_requested',
  });
  try {
    await jobs.sendToLinear({ workspaceId: workspace.id, submissionId });
  } catch (err) {
    deps.logger.error('linear_send_request_failed', {
      workspaceId: workspace.id,
      submissionId,
      error: err instanceof Error ? err.name : 'unknown',
    });
    return { status: 'error', message: 'Could not start sending. Try again in a minute.' };
  }
  revalidatePath(`/workspaces/${slug}`, 'layout');
  return { status: 'queued' };
}
