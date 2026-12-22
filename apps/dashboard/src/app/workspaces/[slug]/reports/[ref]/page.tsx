import type { TrailAction } from '@otto/types';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Screenshot } from '@/components/screenshot';
import { Badge } from '@/components/ui/badge';
import {
  fullDate,
  PRIORITY_LABELS,
  SEVERITY_LABELS,
  STATUS_LABELS,
  STATUS_TONES,
  TYPE_LABELS,
} from '@/lib/labels';
import { getWorkspaceBySlug } from '@/server/inbox';
import { getLinearStatus } from '@/server/linear';
import { getReport, screenshotUrl } from '@/server/report';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';
import { SendButton } from './send-button';

export const metadata = { title: 'Feedback · Otto' };

const DECISIONS = {
  merge: 'Same problem as an open issue: added to it as a customer request',
  possible_duplicate: 'Possibly the same problem: sent as a new issue, linked to the closest match',
  new: 'A new problem',
} as const;

const LINK_KINDS = {
  created: 'new issue',
  merged: 'added to issue',
  related: 'new issue, related',
} as const;

const LINEAR_STATES = {
  triage: 'in triage',
  backlog: 'backlog',
  unstarted: 'to do',
  started: 'in progress',
  completed: 'done',
  canceled: 'canceled',
} as const;

function NotInLinear({
  slug,
  submissionId,
  status,
  connected,
  autoSends,
  hasTeam,
}: {
  slug: string;
  submissionId: string;
  status: string;
  connected: boolean;
  autoSends: boolean;
  hasTeam: boolean;
}) {
  const settings = (
    <Link
      href={`/workspaces/${slug}/settings`}
      className="font-semibold text-accent-text hover:underline"
    >
      Settings
    </Link>
  );
  if (status === 'ignored') {
    return <p className="text-sm text-muted">Ignored feedback is not sent to Linear.</p>;
  }
  if (status !== 'triaged') {
    return <p className="text-sm text-muted">Otto sends this to Linear once it has read it.</p>;
  }
  if (!connected) {
    return (
      <p className="text-sm text-muted">Not in Linear. Connect Linear in {settings} to send it.</p>
    );
  }
  return (
    <>
      <p className="text-sm text-muted">
        {!hasTeam
          ? 'Waiting for a Linear team: choose one on the project’s page.'
          : autoSends
            ? 'On its way to Linear.'
            : 'Not in Linear: it arrived before Linear was connected.'}
      </p>
      <SendButton slug={slug} submissionId={submissionId} />
    </>
  );
}

export default async function ReportPage({
  params,
}: {
  params: Promise<{ slug: string; ref: string }>;
}) {
  await requireUser();
  const { slug, ref } = await params;
  const { db, storage } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) notFound();
  const report = await getReport(db, workspace.id, decodeURIComponent(ref).toUpperCase());
  if (!report) notFound();

  const { submission: s, ai, evidence: ev } = report;
  const linear = await getLinearStatus(db, workspace.id);
  const shot = await screenshotUrl(storage, ev?.screenshotKey);
  // Captured lists never change order, so their position is a stable key.
  const numbered = <T,>(list: T[]) => list.map((item, n) => ({ item, n }));
  const trail = numbered(ev?.trail ?? []);
  const consoleErrors = numbered(ev?.console ?? []);
  const failedRequests = numbered(
    (ev?.network ?? []).filter((n) => n.status === 0 || n.status >= 400),
  );
  const title = ai?.title ?? (s.text.trim().split('\n')[0]?.slice(0, 140) || '(empty report)');

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 md:px-8 md:py-8">
      <Link
        href={`/workspaces/${slug}`}
        className="mb-4 inline-flex items-center gap-1.5 rounded-sm text-sm text-muted hover:text-fg"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Inbox
      </Link>

      <header className="mb-6">
        <p className="font-mono text-sm text-muted tabular-nums">{s.ref}</p>
        <h1 className="mt-1 text-xl font-strong text-balance">{title}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={STATUS_TONES[s.status]}>{STATUS_LABELS[s.status]}</Badge>
          {s.needsTriage && s.status !== 'failed' && <Badge tone="danger">Needs triage</Badge>}
          {s.type && (
            <Badge tone="outline">
              {TYPE_LABELS[s.type]}
              {s.typeSource === 'ai' && <span className="font-normal"> (AI)</span>}
            </Badge>
          )}
          {ai?.severity && <Badge tone="outline">{SEVERITY_LABELS[ai.severity]} severity</Badge>}
          {s.priority != null && s.priority > 0 && (
            <Badge tone="outline">{PRIORITY_LABELS[s.priority]} priority</Badge>
          )}
          <span className="text-muted">
            {report.projectName} · {fullDate(s.createdAt)}
          </span>
        </div>
        {s.status === 'ignored' && s.screenReason && (
          <p className="mt-3 text-sm text-muted">
            Ignored by screening as <strong className="text-fg">{s.screenReason}</strong>. Restore
            it from the Ignored tab if that was wrong.
          </p>
        )}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          <Section title="What they said">
            <p className="whitespace-pre-wrap">{s.text}</p>
            {s.translatedText && (
              <p className="mt-3 border-t border-line pt-3 whitespace-pre-wrap text-muted">
                <span className="font-semibold text-fg">Translated: </span>
                {s.translatedText}
              </p>
            )}
            {s.followups.length > 0 && (
              <dl
                aria-label="Follow-up questions"
                className="mt-3 space-y-2 border-t border-line pt-3 text-sm"
              >
                {s.followups.map((f) => (
                  <div key={f.question}>
                    <dt className="text-muted">{f.question}</dt>
                    <dd className="whitespace-pre-wrap">
                      {f.answer ?? <span className="text-muted">Skipped</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </Section>

          {ai ? (
            <Section title="Otto's write-up" note={`Written by ${ai.model}`}>
              {ai.summary && <p>{ai.summary}</p>}
              {ai.reproSteps.length > 0 && (
                <>
                  <h3 className="mt-4 text-sm font-semibold">Steps to reproduce</h3>
                  <ol className="mt-1.5 list-decimal space-y-1 pl-5">
                    {ai.reproSteps.map((step) => (
                      <li key={step.text}>
                        {step.text}{' '}
                        <span className="text-xs text-muted">
                          {step.source.kind === 'trail'
                            ? `(action ${step.source.index + 1} below)`
                            : `(from the feedback: “${step.source.quote}”)`}
                        </span>
                      </li>
                    ))}
                  </ol>
                </>
              )}
              {(ai.expected || ai.actual) && (
                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  {ai.expected && <Fact term="Expected">{ai.expected}</Fact>}
                  {ai.actual && <Fact term="What happened">{ai.actual}</Fact>}
                </dl>
              )}
              {ai.severityReasons && (
                <p className="mt-4 text-sm text-muted">
                  <span className="font-semibold text-fg">Why this severity: </span>
                  {ai.severityReasons}
                </p>
              )}
              {ai.missingInfo.length > 0 && (
                <p className="mt-2 text-sm text-muted">
                  <span className="font-semibold text-fg">Missing: </span>
                  {ai.missingInfo.join('; ')}
                </p>
              )}
            </Section>
          ) : (
            <Section title="Otto's write-up">
              <p className="text-muted">
                {s.status === 'new' || s.status === 'processing'
                  ? 'Otto is still reading this feedback.'
                  : 'No AI write-up: this feedback goes to Linear in the sender’s own words.'}
              </p>
            </Section>
          )}

          <Section title="Screenshot">
            {shot ? (
              <Screenshot src={shot} alt={`Screenshot sent with ${s.ref}`} />
            ) : (
              <p className="text-muted">
                {ev?.screenshotKey
                  ? 'The screenshot is stored, but file storage is not set up here.'
                  : 'No screenshot was sent.'}
              </p>
            )}
            {ev?.element && (
              <p className="mt-3 text-sm">
                <span className="font-semibold">Pointed at: </span>
                <code className="font-mono text-xs break-all">{ev.element.selector}</code>
                {ev.element.text && <span className="text-muted"> “{ev.element.text}”</span>}
              </p>
            )}
          </Section>

          <Section title="What they did" note={`${trail.length} actions before sending`}>
            {trail.length > 0 ? (
              <ol className="space-y-1.5 text-sm">
                {trail.map(({ item: a, n }) => (
                  <li key={n} className="flex gap-3">
                    <span className="w-6 shrink-0 text-right text-muted tabular-nums">{n + 1}</span>
                    <span className="min-w-0 break-words">{describeAction(a)}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-muted">No actions were recorded.</p>
            )}
          </Section>

          <Section title="Errors" note="Console errors and failed requests">
            {consoleErrors.length === 0 && failedRequests.length === 0 ? (
              <p className="text-muted">None recorded.</p>
            ) : (
              <ul className="space-y-2 font-mono text-xs">
                {consoleErrors.map(({ item: e, n }) => (
                  <li key={`c${n}`} className="break-words">
                    <span className={e.level === 'error' ? 'text-err-fg' : 'text-warn-fg'}>
                      {e.level}
                    </span>{' '}
                    {e.message}
                  </li>
                ))}
                {failedRequests.map(({ item: r, n }) => (
                  <li key={`n${n}`} className="break-words">
                    <span className="text-err-fg">{r.status || 'failed'}</span> {r.method} {r.url}{' '}
                    <span className="text-muted">{r.durationMs} ms</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>

        <aside className="space-y-6" aria-label="Details">
          <Section title="Linear">
            {report.links.length > 0 ? (
              <ul className="space-y-1.5 text-sm">
                {report.links.map((l) => (
                  <li key={l.identifier}>
                    {l.url ? (
                      <a
                        href={l.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-accent-text hover:underline"
                      >
                        {l.identifier}
                        <ExternalLink className="size-3.5" aria-label="(opens Linear)" />
                      </a>
                    ) : (
                      <span className="font-semibold">{l.identifier}</span>
                    )}
                    <span className="text-muted">
                      {' '}
                      · {LINK_KINDS[l.kind]}
                      {l.state && ` · ${LINEAR_STATES[l.state]}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <NotInLinear
                slug={slug}
                submissionId={s.id}
                status={s.status}
                connected={linear?.status === 'active'}
                autoSends={Boolean(linear && s.createdAt >= linear.connectedAt)}
                hasTeam={Boolean(report.projectTeamId)}
              />
            )}
          </Section>

          {ai?.duplicateDecision && (
            <Section title="Duplicate check">
              <p className="text-sm">{DECISIONS[ai.duplicateDecision]}</p>
              {report.match && (
                <p className="mt-2 text-sm">
                  <span className="text-muted">Closest match: </span>
                  {report.match.external && report.match.href ? (
                    <a
                      href={report.match.href}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-accent-text hover:underline"
                    >
                      {report.match.label}
                    </a>
                  ) : (
                    <Link
                      href={`/workspaces/${slug}/reports/${report.match.label}`}
                      className="font-semibold text-accent-text hover:underline"
                    >
                      {report.match.label}
                    </Link>
                  )}{' '}
                  {report.match.title}
                  {ai.similarity != null && (
                    <span className="text-muted tabular-nums">
                      {' '}
                      ({Math.round(ai.similarity * 100)}% similar)
                    </span>
                  )}
                </p>
              )}
            </Section>
          )}

          <Section title="Who sent it">
            <dl className="space-y-2 text-sm">
              <Fact term="Person">
                {report.reporter?.name || report.reporter?.email || (
                  <span className="text-muted">Anonymous</span>
                )}
                {report.reporter?.name && report.reporter.email && (
                  <span className="block text-muted">{report.reporter.email}</span>
                )}
              </Fact>
              {report.account?.name && (
                <Fact term="Account">
                  {report.account.name}
                  {report.account.plan && (
                    <span className="text-muted"> · {report.account.plan}</span>
                  )}
                  {report.account.mrrCents != null && (
                    <span className="block text-muted tabular-nums">
                      {money(report.account.mrrCents, report.account.currency)} a month
                    </span>
                  )}
                </Fact>
              )}
            </dl>
          </Section>

          {ev?.env && (
            <Section title="Where">
              <dl className="space-y-2 text-sm">
                <Fact term="Page">
                  <span className="break-all">{ev.env.url}</span>
                </Fact>
                {(ev.env.browser || ev.env.os) && (
                  <Fact term="Browser">
                    {[ev.env.browser, ev.env.browserVersion].filter(Boolean).join(' ')}
                    {ev.env.os && ` on ${ev.env.os}`}
                  </Fact>
                )}
                <Fact term="Screen">
                  <span className="tabular-nums">
                    {ev.env.viewport.width} × {ev.env.viewport.height} at {ev.env.pixelRatio}x
                  </span>
                </Fact>
                {ev.env.appVersion && <Fact term="Release">{ev.env.appVersion}</Fact>}
                {ev.env.locale && <Fact term="Language">{ev.env.locale}</Fact>}
              </dl>
            </Section>
          )}
        </aside>
      </div>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  // Titles are unique on the page, so they make stable heading IDs.
  const id = `section-${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}`;
  return (
    <section className="rounded-xl border border-line bg-panel p-5" aria-labelledby={id}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="text-lg font-strong">
          {title}
        </h2>
        {note && <p className="text-xs text-muted">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function describeAction(a: TrailAction): ReactNode {
  switch (a.kind) {
    case 'click':
      return (
        <>
          Clicked {a.text ? <strong>“{a.text}”</strong> : null}{' '}
          <code className="font-mono text-xs text-muted">{a.selector}</code>
        </>
      );
    case 'route_change':
      return <>Went to {a.to}</>;
    case 'form_submit':
      return (
        <>
          Submitted a form <code className="font-mono text-xs text-muted">{a.selector}</code>
        </>
      );
    case 'scroll_bottom':
      return <>Scrolled to the bottom of {a.url}</>;
  }
}

function money(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}
