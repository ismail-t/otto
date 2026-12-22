'use server';

import { revokeToken } from '@otto/linear';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getWorkspaceBySlug } from '@/server/inbox';
import { removeConnection } from '@/server/linear';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';
import { setTokenBudget } from '@/server/usage';

export interface BudgetState {
  status: 'idle' | 'saved' | 'error';
  message?: string;
  value?: string;
}

const budgetSchema = z.coerce.number().int().min(0).max(2_000_000_000);

export async function saveBudgetAction(
  slug: string,
  _prev: BudgetState,
  form: FormData,
): Promise<BudgetState> {
  await requireUser();
  const raw = String(form.get('budget') ?? '').replaceAll(/[\s,_]/g, '');
  const parsed = budgetSchema.safeParse(raw === '' ? undefined : raw);
  if (!parsed.success) {
    return { status: 'error', value: raw, message: 'Enter a whole number of tokens, 0 or more.' };
  }
  const { db } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) return { status: 'error', message: 'Workspace not found.' };
  await setTokenBudget(db, workspace.id, parsed.data);
  revalidatePath(`/workspaces/${slug}/settings`);
  return { status: 'saved' };
}

/** Settings → Disconnect: forget the tokens and revoke them at Linear. */
export async function disconnectLinearAction(slug: string) {
  await requireUser();
  const { db, linear, deps } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace || !linear) redirect(`/workspaces/${slug}/settings`);
  const tokens = await removeConnection(db, linear.encryptionKey, workspace.id);
  // Best effort: the connection is gone from Otto either way.
  await Promise.all(tokens.map((t) => revokeToken(linear, t)));
  deps.logger.info('linear_disconnected', { workspaceId: workspace.id });
  revalidatePath(`/workspaces/${slug}`, 'layout');
  redirect(`/workspaces/${slug}/settings?linear=disconnected`);
}
