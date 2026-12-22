import { verifyWebhook } from '@otto/linear';
import { sendLinearIssuesChanged, workspacesForOrg } from '@otto/worker';
import { markOrgRevoked } from '@/server/linear';
import { getRuntime } from '@/server/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Linear webhooks (L-04). Every delivery's signature and age are checked
 * before anything is read. Work is handed to the job runner with IDs only;
 * Linear expects an answer within five seconds.
 */
export async function POST(request: Request) {
  const { db, linear, inngest, deps } = getRuntime();
  const raw = await request.text();
  const check = verifyWebhook(
    raw,
    request.headers.get('linear-signature'),
    linear?.webhookSecret,
    Date.now(),
  );
  if (!check.ok) {
    deps.logger.warn('linear_webhook_refused', { reason: check.reason });
    return Response.json({ error: { code: check.reason } }, { status: 401 });
  }

  const { type, action, organizationId, data } = check.payload;
  if (!organizationId) return new Response(null, { status: 200 });

  if (type === 'OAuthApp' && action === 'revoked') {
    await markOrgRevoked(db, organizationId);
    deps.logger.info('linear_app_revoked', {});
    return new Response(null, { status: 200 });
  }

  // Issue changes, and Customer Requests or comments on an issue.
  const issueId =
    type === 'Issue'
      ? (data as { id?: string } | undefined)?.id
      : (data as { issueId?: string } | undefined)?.issueId;
  if (!issueId) return new Response(null, { status: 200 });

  const workspaceIds = await workspacesForOrg(db, organizationId);
  await Promise.all(
    workspaceIds.map((workspaceId) =>
      sendLinearIssuesChanged(inngest, { workspaceId, issueIds: [issueId] }),
    ),
  );
  return new Response(null, { status: 200 });
}
