import { authorizeUrl } from '@otto/linear';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getWorkspaceBySlug } from '@/server/inbox';
import { newOAuthState, STATE_COOKIE, STATE_MAX_AGE } from '@/server/linear';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Settings → "Connect Linear": off to Linear's consent page (L-01). */
export async function GET(request: Request) {
  await requireUser();
  const { db, linear, config } = getRuntime();
  const slug = new URL(request.url).searchParams.get('workspace') ?? '';
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) return new Response('Workspace not found', { status: 404 });
  if (!linear) redirect(`/workspaces/${workspace.slug}/settings?linear=not_set_up`);

  const { state, cookie } = newOAuthState(workspace.id);
  (await cookies()).set(STATE_COOKIE, cookie, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.production,
    path: '/api/linear',
    maxAge: STATE_MAX_AGE,
  });
  redirect(authorizeUrl(linear, state));
}
