import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { type LinearStatus, linearErrorText } from '@/server/linear';
import { disconnectLinearAction } from './actions';

const FLASH: Record<string, { text: string; ok: boolean }> = {
  connected: { text: 'Linear is connected. New feedback will go there.', ok: true },
  disconnected: { text: 'Linear is disconnected. Feedback stays in Otto.', ok: true },
  declined: { text: 'Linear was not connected: the request was declined.', ok: false },
  failed: { text: 'Linear could not be connected. Try again.', ok: false },
  not_set_up: { text: 'Linear is not set up on this server yet.', ok: false },
};

const date = (d: Date) =>
  d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

export function LinearSection({
  slug,
  setUp,
  status,
  flash,
}: {
  slug: string;
  /** The Linear OAuth app is configured on this server. */
  setUp: boolean;
  status: LinearStatus | undefined;
  flash: string | undefined;
}) {
  const message = flash ? FLASH[flash] : undefined;
  const connectHref = `/api/linear/connect?workspace=${encodeURIComponent(slug)}`;
  const problem =
    status && status.status !== 'active'
      ? (linearErrorText(status.lastError) ??
        'Otto has lost access to Linear. Reconnect to carry on.')
      : undefined;

  return (
    <section
      className="mb-6 rounded-xl border border-line bg-panel p-5"
      aria-labelledby="linear-heading"
    >
      <h2 id="linear-heading" className="text-lg font-strong">
        Linear
      </h2>
      <div role="status" className="empty:hidden">
        {message && (
          <p
            className={`mt-3 flex items-center gap-2 rounded-md px-3 py-2 text-sm ${message.ok ? 'bg-tint' : 'bg-err-bg text-err-fg'}`}
          >
            {message.ok ? (
              <CheckCircle2 className="size-4 text-accent-text" aria-hidden="true" />
            ) : (
              <AlertTriangle className="size-4" aria-hidden="true" />
            )}
            {message.text}
          </p>
        )}
      </div>

      {!setUp ? (
        <p className="mt-2 text-muted">
          Linear is not set up on this server. Add{' '}
          <code className="font-mono text-sm">LINEAR_CLIENT_ID</code> and{' '}
          <code className="font-mono text-sm">LINEAR_CLIENT_SECRET</code> to{' '}
          <code className="font-mono text-sm">.env.local</code>, then restart.
        </p>
      ) : !status ? (
        <>
          <p className="mt-2 text-muted">
            Connect a Linear workspace and all feedback Otto receives from then on becomes a Linear
            issue, or a customer request on the issue it duplicates. Older feedback stays here until
            you send it.
          </p>
          <a href={connectHref} className={`${buttonVariants({ variant: 'primary' })} mt-4`}>
            Connect Linear
          </a>
        </>
      ) : (
        <>
          <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[max-content_1fr]">
            <dt className="text-muted">Workspace</dt>
            <dd className="font-semibold">
              {status.orgUrlKey ? (
                <a
                  href={`https://linear.app/${status.orgUrlKey}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent-text hover:underline"
                >
                  {status.orgName ?? status.orgUrlKey}
                </a>
              ) : (
                (status.orgName ?? 'Linear')
              )}
            </dd>
            <dt className="text-muted">Connected</dt>
            <dd>{date(status.connectedAt)} UTC</dd>
            <dt className="text-muted">Last checked</dt>
            <dd>{status.lastSyncedAt ? `${date(status.lastSyncedAt)} UTC` : 'Not yet'}</dd>
            <dt className="text-muted">Duplicates</dt>
            <dd>
              {status.customerRequests === false
                ? 'Added as comments: this Linear plan has no customer requests.'
                : 'Added as customer requests on the existing issue.'}
            </dd>
          </dl>

          {problem && (
            <p className="mt-4 flex items-start gap-2 rounded-md bg-err-bg px-3 py-2 text-sm text-err-fg">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {problem}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {problem && (
              <a href={connectHref} className={buttonVariants({ variant: 'primary' })}>
                Reconnect Linear
              </a>
            )}
            <form action={disconnectLinearAction.bind(null, slug)}>
              <Button type="submit" variant="danger">
                Disconnect
              </Button>
            </form>
          </div>
          <p className="mt-2 text-xs text-muted">
            Disconnecting stops sending. Issues already in Linear stay there.
          </p>
        </>
      )}
    </section>
  );
}
