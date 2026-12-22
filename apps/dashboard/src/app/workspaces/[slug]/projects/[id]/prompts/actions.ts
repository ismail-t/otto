'use server';

import { revalidatePath } from 'next/cache';
import { getWorkspaceBySlug } from '@/server/inbox';
import {
  archiveRule,
  type FieldErrors,
  parseLimitsForm,
  parseRuleForm,
  savePromptSettings,
  saveRule,
} from '@/server/prompts';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';

export interface PromptFormState {
  status: 'idle' | 'saved' | 'error';
  errors?: FieldErrors;
  message?: string;
}

async function workspaceFor(slug: string) {
  await requireUser();
  const { db } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) throw new Error('Workspace not found');
  return { db, workspace };
}

const pagePath = (slug: string, id: string) => `/workspaces/${slug}/projects/${id}/prompts`;

export async function savePromptLimitsAction(
  slug: string,
  projectId: string,
  _prev: PromptFormState,
  form: FormData,
): Promise<PromptFormState> {
  const { db, workspace } = await workspaceFor(slug);
  const { limits, errors } = parseLimitsForm(form);
  if (Object.keys(errors).length) return { status: 'error', errors };
  if (!(await savePromptSettings(db, workspace.id, projectId, limits))) {
    return { status: 'error', message: 'This project no longer exists.' };
  }
  revalidatePath(pagePath(slug, projectId));
  return { status: 'saved' };
}

export async function saveRuleAction(
  slug: string,
  projectId: string,
  ruleId: string | null,
  _prev: PromptFormState,
  form: FormData,
): Promise<PromptFormState> {
  const { db, workspace } = await workspaceFor(slug);
  const { input, errors } = parseRuleForm(form);
  if (Object.keys(errors).length) return { status: 'error', errors };
  const saved = await saveRule(db, workspace.id, projectId, ruleId, input);
  if (!saved) return { status: 'error', message: 'This rule or project no longer exists.' };
  revalidatePath(pagePath(slug, projectId));
  return { status: 'saved' };
}

export async function archiveRuleAction(slug: string, projectId: string, ruleId: string) {
  const { db, workspace } = await workspaceFor(slug);
  await archiveRule(db, workspace.id, projectId, ruleId);
  revalidatePath(pagePath(slug, projectId));
}
