import type { FrictionKind } from '@otto/types';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getWorkspaceBySlug } from '@/server/inbox';
import { hotspots, promptStats } from '@/server/prompts';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Where people struggle · Otto' };

const KINDS: Record<FrictionKind, string> = {
  rage_click: 'Rage clicks',
  repeated_error: 'Repeated errors',
  failed_request_after_action: 'Failed actions',
  dead_click: 'Dead clicks',
  form_abandon: 'Abandoned forms',
  navigation_loop: 'Going back and forth',
  long_idle: 'Long pauses',
};

const RANGES = [7, 30] as const;

export default async function StrugglesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ days?: string }>;
}) {
  await requireUser();
  const { slug } = await params;
  const { days: rawDays } = await searchParams;
  const days = rawDays === '30' ? 30 : 7;
  const { db } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) notFound();
  const spots = await hotspots(db, workspace.id, { days });
  const stats = await promptStats(db, workspace.id, days);
  const names = new Map(spots.map((s) => [s.projectId, s.projectName]));
  const prompted = stats.filter((s) => s.shown > 0);

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 md:px-8 md:py-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted">{workspace.name}</p>
          <h1 className="text-xl font-strong">Where people struggle</h1>
          <p className="mt-1 max-w-[640px] text-muted">
            Pages and buttons where people rage-click, hit the same error, or see an action fail.
            Counted on every site with Otto installed, even when no one is asked.
          </p>
        </div>
        <nav aria-label="Time range" className="flex gap-1">
          {RANGES.map((d) => (
            <Link
              key={d}
              href={`/workspaces/${slug}/struggles${d === 7 ? '' : `?days=${d}`}`}
              aria-current={d === days ? 'page' : undefined}
              className={`rounded-md border px-3 py-1.5 text-sm ${
                d === days ? 'border-fg font-semibold' : 'border-line text-muted hover:text-fg'
              }`}
            >
              Last {d} days
            </Link>
          ))}
        </nav>
      </header>

      {spots.length === 0 ? (
        <p className="rounded-xl border border-line bg-panel p-5 text-muted">
          Nothing yet. When people on a site with Otto struggle, it shows up here.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Friction hotspots, most first</caption>
            <thead className="border-b border-line text-muted">
              <tr>
                <th scope="col" className="px-4 py-2 font-semibold">
                  Page
                </th>
                <th scope="col" className="px-4 py-2 font-semibold">
                  Element
                </th>
                <th scope="col" className="px-4 py-2 font-semibold">
                  What happened
                </th>
                <th scope="col" className="px-4 py-2 text-right font-semibold">
                  Times
                </th>
                <th scope="col" className="hidden px-4 py-2 font-semibold md:table-cell">
                  Project
                </th>
              </tr>
            </thead>
            <tbody>
              {spots.map((s) => (
                <tr
                  key={`${s.projectId} ${s.kind} ${s.url} ${s.selector}`}
                  className="border-b border-line last:border-0"
                >
                  <td className="max-w-[320px] truncate px-4 py-2.5 font-mono text-xs">{s.url}</td>
                  <td className="max-w-[240px] truncate px-4 py-2.5 font-mono text-xs">
                    {s.selector || <span className="font-sans text-muted">Whole page</span>}
                  </td>
                  <td className="px-4 py-2.5">{KINDS[s.kind]}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {s.count.toLocaleString('en-GB')}
                  </td>
                  <td className="hidden px-4 py-2.5 md:table-cell">{s.projectName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {prompted.length > 0 && (
        <section aria-labelledby="responses" className="mt-8">
          <h2 id="responses" className="mb-3 text-lg font-strong">
            How people answered prompts
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {prompted.map((s) => (
              <li key={s.projectId} className="rounded-xl border border-line bg-panel p-4">
                <p className="font-semibold">{names.get(s.projectId) ?? 'Project'}</p>
                <p className="mt-1 text-sm text-muted">
                  {s.shown.toLocaleString('en-GB')} shown ·{' '}
                  {Math.round((s.answered / s.shown) * 100)}% sent feedback ·{' '}
                  {s.dismissed.toLocaleString('en-GB')} not now · {s.muted.toLocaleString('en-GB')}{' '}
                  don&rsquo;t ask again
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
