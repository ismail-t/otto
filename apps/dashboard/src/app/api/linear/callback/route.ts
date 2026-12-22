import { workspaces } from '@otto/db';
import { createLinearApi, exchangeCode, LinearOAuthError } from '@otto/linear';
import { eq } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { checkOAuthState, STATE_COOKIE, saveConnection } from '@/server/linear';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Linear sends people back here after they approve (or decline) Otto. */
export async function GET(request: Request) {
  const user = await requireUser();
  const { db, linear, jobs, deps } = getRuntime();
  const params = new URL(request.url).searchParams;
  const jar = await cookies();
  const workspaceId = checkOAuthState(jar.get(STATE_COOKIE)?.value, params.get('state'));
  jar.delete({ name: STATE_COOKIE, path: '/api/linear' });

  const [workspace] = workspaceId
    ? await db
        .select({ id: workspaces.id, slug: workspaces.slug })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
    : [];
  if (!workspace) redirect('/?linear=expired');
  const back = (result: string): never =>
    redirect(`/workspaces/${workspace.slug}/settings?linear=${result}`);

  if (!linear) return back('not_set_up');
  const code = params.get('code');
  if (!code) return back(params.get('error') === 'access_denied' ? 'declined' : 'failed');

  let outcome = 'connected';
  try {
    const tokens = await exchangeCode(linear, code);
    const org = await createLinearApi({
      accessToken: tokens.accessToken,
      apiUrl: linear.apiUrl,
    }).organization();
    await saveConnection(db, linear.encryptionKey, {
      workspaceId: workspace.id,
      userId: user.id,
      tokens,
      org,
    });
    deps.logger.info('linear_connected', { workspaceId: workspace.id });
  } catch (err) {
    deps.logger.warn('linear_connect_failed', {
      workspaceId: workspace.id,
      error:
        err instanceof LinearOAuthError ? err.code : err instanceof Error ? err.name : 'unknown',
    });
    outcome = 'failed';
  }
  if (outcome === 'connected') {
    // Pull open issues straight away, for duplicate detection.
    await jobs.syncLinear(workspace.id).catch((err: unknown) =>
      deps.logger.warn('linear_sync_request_failed', {
        workspaceId: workspace.id,
        error: err instanceof Error ? err.name : 'unknown',
      }),
    );
  }
  return back(outcome);
}
