import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fullDate, shortAge } from '@/lib/labels';
import { cn } from '@/lib/utils';
import {
  countByView,
  getWorkspaceBySlug,
  type InboxView,
  listInbox,
  listProjects,
  PAGE_SIZE,
  parseInboxFilters,
} from '@/server/inbox';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';
import { InboxFilters } from './filters';
import { InboxTable, type Row } from './inbox-table';

export const metadata = { title: 'Inbox · Otto' };

const TABS: { view: InboxView; label: string }[] = [
  { view: 'open', label: 'Open' },
  { view: 'sent', label: 'Sent to Linear' },
  { view: 'merged', label: 'Merged' },
  { view: 'ignored', label: 'Ignored' },
  { view: 'all', label: 'All' },
];

const EMPTY: Record<InboxView, string> = {
  open: 'Nothing waiting. New feedback appears here a few seconds after someone sends it.',
  sent: 'Nothing has gone to Linear yet. Connect Linear in Settings to start sending.',
  merged: 'No feedback has been added to an existing issue yet.',
  ignored: 'Nothing ignored. Spam, tests and empty feedback land here.',
  all: 'No feedback yet. Install the widget on a project to start collecting it.',
};

export default async function InboxPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireUser();
  const { slug } = await params;
  const { db } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) notFound();

  const filters = parseInboxFilters(await searchParams);
  const [{ rows, total }, counts, projects] = await Promise.all([
    listInbox(db, workspace.id, filters),
    countByView(db, workspace.id),
    listProjects(db, workspace.id),
  ]);

  const now = new Date();
  const tableRows: Row[] = rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    status: r.status,
    type: r.type,
    // Before the AI has run, the reporter's own words stand in for a title.
    title: r.title ?? firstLine(r.text),
    excerpt: r.title ? (r.summary ?? firstLine(r.text)) : null,
    severity: r.severity,
    needsTriage: r.needsTriage,
    projectName: r.projectName,
    accountName: r.accountName,
    accountPlan: r.accountPlan,
    linearIdentifier: r.linearIdentifier,
    createdAt: r.createdAt.toISOString(),
    age: shortAge(r.createdAt, now),
    receivedAt: fullDate(r.createdAt),
  }));

  const hasFilters = Boolean(filters.q || filters.type || filters.severity || filters.projectId);
  const link = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    const merged = {
      view: filters.view === 'open' ? undefined : filters.view,
      q: filters.q,
      type: filters.type,
      severity: filters.severity,
      project: filters.projectId,
      ...changes,
    };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, v);
    const qs = next.toString();
    return qs ? `/workspaces/${slug}?${qs}` : `/workspaces/${slug}`;
  };
  const from = total === 0 ? 0 : (filters.page - 1) * PAGE_SIZE + 1;
  const to = Math.min(filters.page * PAGE_SIZE, total);

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 md:px-8 md:py-8">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted">{workspace.name}</p>
          <h1 className="text-xl font-strong">Inbox</h1>
        </div>
      </header>

      <nav aria-label="Feedback status" className="mb-4 border-b border-line">
        <ul className="-mb-px flex gap-5 overflow-x-auto">
          {TABS.map(({ view, label }) => {
            const active = filters.view === view;
            return (
              <li key={view}>
                <Link
                  href={link({ view: view === 'open' ? undefined : view, page: undefined })}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'inline-flex h-10 items-center gap-1.5 border-b-2 border-transparent text-base whitespace-nowrap text-muted hover:text-fg',
                    active && 'border-accent font-semibold text-fg',
                  )}
                >
                  {label}
                  <span className="rounded-full bg-tint px-1.5 text-xs text-muted tabular-nums">
                    {counts[view]}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="mb-4">
        <InboxFilters
          // Remount when the address changes, so the boxes show the filters in use.
          key={`${filters.q ?? ''}|${filters.type ?? ''}|${filters.severity ?? ''}|${filters.projectId ?? ''}`}
          projects={projects}
          values={{
            q: filters.q,
            type: filters.type,
            severity: filters.severity,
            project: filters.projectId,
          }}
        />
      </div>

      <section
        aria-label="Feedback"
        className="overflow-hidden rounded-xl border border-line bg-panel"
      >
        {tableRows.length > 0 ? (
          <InboxTable
            slug={slug}
            rows={tableRows}
            showProject={projects.length > 1}
            canRestore={filters.view === 'ignored'}
          />
        ) : (
          <div className="px-6 py-14 text-center">
            <p className="font-semibold">{hasFilters ? 'No matching feedback' : 'Inbox clear'}</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">
              {hasFilters ? 'Try other words or clear the filters.' : EMPTY[filters.view]}
            </p>
            {hasFilters && (
              <Link
                href={link({
                  q: undefined,
                  type: undefined,
                  severity: undefined,
                  project: undefined,
                })}
                className="mt-3 inline-block text-sm font-semibold text-accent-text hover:underline"
              >
                Clear filters
              </Link>
            )}
          </div>
        )}
      </section>

      {total > PAGE_SIZE && (
        <nav
          aria-label="Pages"
          className="mt-4 flex items-center justify-between text-sm text-muted"
        >
          <span className="tabular-nums">
            {from}–{to} of {total}
          </span>
          <span className="flex gap-3">
            {filters.page > 1 && (
              <Link
                href={link({ page: String(filters.page - 1) })}
                className="font-semibold text-fg hover:underline"
              >
                Newer
              </Link>
            )}
            {to < total && (
              <Link
                href={link({ page: String(filters.page + 1) })}
                className="font-semibold text-fg hover:underline"
              >
                Older
              </Link>
            )}
          </span>
        </nav>
      )}
    </div>
  );
}

function firstLine(text: string): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 140 ? `${line.slice(0, 139)}…` : line || '(empty feedback)';
}
