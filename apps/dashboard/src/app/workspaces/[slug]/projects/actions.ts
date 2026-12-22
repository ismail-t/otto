'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getWorkspaceBySlug } from '@/server/inbox';
import { getLinearStatus, linearTeams } from '@/server/linear';
import {
  createProject,
  parseAllowedDomains,
  parseSelectors,
  setLinearTeam,
  updateProject,
} from '@/server/projects';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';

export interface FormState {
  status: 'idle' | 'saved' | 'error';
  errors?: Record<string, string>;
  /** What was submitted, so a form with errors keeps the typing (React resets forms after an action). */
  values?: Record<string, string | boolean>;
}

const nameSchema = z
  .string()
  .trim()
  .min(1, 'Give the project a name.')
  .max(80, 'Keep the name under 80 characters.');

async function workspaceFor(slug: string) {
  await requireUser();
  const { db } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) throw new Error('Workspace not found');
  return { db, workspace };
}

export async function createProjectAction(
  slug: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { db, workspace } = await workspaceFor(slug);
  const name = nameSchema.safeParse(form.get('name'));
  if (!name.success)
    return { status: 'error', errors: { name: name.error.issues[0]?.message ?? '' } };
  const id = await createProject(db, workspace.id, name.data);
  revalidatePath(`/workspaces/${slug}/projects`);
  redirect(`/workspaces/${slug}/projects/${id}`);
}

const HEX = /^#[0-9a-f]{6}$/i;

export async function saveProjectAction(
  slug: string,
  id: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const { db, workspace } = await workspaceFor(slug);
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const errors: Record<string, string> = {};

  const name = nameSchema.safeParse(text('name'));
  if (!name.success) errors.name = name.error.issues[0]?.message ?? '';

  const domains = parseAllowedDomains(text('allowedDomains'));
  if (domains.invalid.length) {
    errors.allowedDomains = `Not a web address: ${domains.invalid.join(', ')}. Use a form like https://app.example.com.`;
  } else if (domains.domains.length > 50) {
    errors.allowedDomains = 'Up to 50 addresses.';
  }

  const masks = parseSelectors(text('maskSelectors'));
  if (masks.invalid.length) {
    errors.maskSelectors = `Not a CSS selector: ${masks.invalid.join(', ')}`;
  }

  const displayName = text('displayName').slice(0, 60);
  const brandColor = text('brandColor');
  if (brandColor && !HEX.test(brandColor)) errors.brandColor = 'Use a hex colour like #17785A.';
  const label = text('launcherLabel').slice(0, 30);
  const position = text('launcherPosition') === 'bottom-left' ? 'bottom-left' : 'bottom-right';

  if (Object.keys(errors).length) {
    const values: Record<string, string | boolean> = {};
    for (const k of [
      'name',
      'allowedDomains',
      'maskSelectors',
      'displayName',
      'brandColor',
      'launcherLabel',
      'launcherPosition',
    ]) {
      values[k] = text(k);
    }
    values.screenshots = form.get('screenshots') === 'on';
    values.launcherHidden = form.get('launcherHidden') === 'on';
    values.followups = form.get('followups') === 'on';
    return { status: 'error', errors, values };
  }

  const saved = await updateProject(db, workspace.id, id, {
    name: name.data ?? '',
    allowedDomains: domains.domains,
    privacyMasks: { selectors: masks.selectors, screenshots: form.get('screenshots') === 'on' },
    followups: form.get('followups') === 'on',
    branding: {
      displayName: displayName || undefined,
      brandColor: brandColor || undefined,
      launcher: {
        position,
        label: label || undefined,
        hidden: form.get('launcherHidden') === 'on',
      },
    },
  });
  if (!saved) return { status: 'error', errors: { form: 'This project no longer exists.' } };
  revalidatePath(`/workspaces/${slug}/projects`);
  revalidatePath(`/workspaces/${slug}/projects/${id}`);
  return { status: 'saved' };
}

export interface TeamState {
  status: 'idle' | 'saved' | 'error';
  message?: string;
  /** Reports that were waiting for a team and are now on their way. */
  sent?: number;
}

export async function saveLinearTeamAction(
  slug: string,
  id: string,
  _prev: TeamState,
  form: FormData,
): Promise<TeamState> {
  const { db, workspace } = await workspaceFor(slug);
  const { deps, jobs } = getRuntime();
  const teamId = String(form.get('team') ?? '');
  const teams = await linearTeams(deps, workspace.id);
  if (!teams)
    return { status: 'error', message: 'Linear is not connected. Connect it in Settings.' };
  if (teamId && !teams.some((t) => t.id === teamId)) {
    return { status: 'error', message: 'That team is no longer in Linear. Pick another.' };
  }
  if (!(await setLinearTeam(db, workspace.id, id, teamId || null))) {
    return { status: 'error', message: 'Project not found.' };
  }
  let sent = 0;
  const connection = await getLinearStatus(db, workspace.id);
  if (teamId && connection) sent = await jobs.sendWaiting(workspace.id, id, connection.connectedAt);
  revalidatePath(`/workspaces/${slug}/projects/${id}`);
  return { status: 'saved', sent };
}
