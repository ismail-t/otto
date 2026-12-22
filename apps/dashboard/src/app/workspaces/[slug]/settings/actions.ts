'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getWorkspaceBySlug } from '@/server/inbox';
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
