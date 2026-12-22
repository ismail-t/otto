'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getWorkspaceBySlug, setIgnored } from '@/server/inbox';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';

const bulkSchema = z.object({
  slug: z.string().min(1).max(100),
  ids: z.array(z.uuid()).min(1).max(200),
  ignored: z.boolean(),
});

export interface BulkResult {
  ok: boolean;
  changed: number;
  message?: string;
}

/** Ignore or restore several reports from the inbox (D-01). */
export async function bulkSetIgnored(input: z.input<typeof bulkSchema>): Promise<BulkResult> {
  const user = await requireUser();
  const parsed = bulkSchema.safeParse(input);
  if (!parsed.success) return { ok: false, changed: 0, message: 'Nothing to change.' };
  const { db } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, parsed.data.slug);
  if (!workspace) return { ok: false, changed: 0, message: 'Workspace not found.' };
  const changed = await setIgnored(db, workspace.id, parsed.data.ids, parsed.data.ignored, user.id);
  revalidatePath(`/workspaces/${workspace.slug}`);
  return { ok: true, changed };
}
