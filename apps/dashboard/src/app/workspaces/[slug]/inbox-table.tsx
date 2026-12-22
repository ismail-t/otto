'use client';

import type { FeedbackType, Severity, SubmissionStatus } from '@otto/types';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SEVERITY_LABELS, STATUS_LABELS, STATUS_TONES, TYPE_LABELS } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { bulkSetIgnored } from './actions';

export interface Row {
  id: string;
  ref: string;
  status: SubmissionStatus;
  type: FeedbackType | null;
  title: string;
  excerpt: string | null;
  severity: Severity | null;
  needsTriage: boolean;
  projectName: string;
  accountName: string | null;
  accountPlan: string | null;
  linearIdentifier: string | null;
  createdAt: string;
  /** Worked out on the server, so the page hydrates without a time mismatch. */
  age: string;
  receivedAt: string;
}

const SEVERITY_DOT: Record<Severity, string> = {
  critical: 'bg-[#b42318]',
  high: 'bg-[#d9700b]',
  medium: 'bg-[#b8a31f]',
  low: 'bg-field-line',
};

export function InboxTable({
  slug,
  rows,
  showProject,
  canRestore,
}: {
  slug: string;
  rows: Row[];
  showProject: boolean;
  /** The Ignored tab: bulk action restores instead of ignoring. */
  canRestore: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string>();
  const [pending, start] = useTransition();

  const all = rows.length > 0 && selected.size === rows.length;
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = (ignored: boolean) =>
    start(async () => {
      const result = await bulkSetIgnored({ slug, ids: [...selected], ignored });
      const n = result.changed;
      setNotice(
        result.ok
          ? `${n} ${n === 1 ? 'item' : 'items'} ${ignored ? 'ignored' : 'restored'}.`
          : result.message,
      );
      setSelected(new Set());
      router.refresh();
    });

  return (
    <div>
      <div
        className={cn(
          'flex min-h-11 items-center gap-3 border-b border-line px-4 text-sm',
          selected.size > 0 ? 'bg-accent-tint' : 'bg-panel',
        )}
      >
        <input
          type="checkbox"
          aria-label={all ? 'Clear selection' : 'Select all on this page'}
          checked={all}
          ref={(el) => {
            if (el) el.indeterminate = selected.size > 0 && !all;
          }}
          onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))}
          className="size-4 shrink-0 accent-accent"
          disabled={rows.length === 0}
        />
        {selected.size > 0 ? (
          <>
            <span className="font-semibold">{selected.size} selected</span>
            <Button
              size="sm"
              disabled={pending}
              onClick={() => run(!canRestore)}
              variant="secondary"
            >
              {canRestore ? 'Restore' : 'Ignore'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Cancel
            </Button>
          </>
        ) : (
          <span className="text-muted" aria-live="polite">
            {notice ?? 'Select feedback to ignore or restore it in bulk.'}
          </span>
        )}
      </div>

      <table className="w-full table-auto border-collapse text-left md:table-fixed">
        <caption className="sr-only">Feedback</caption>
        <thead className="sr-only md:not-sr-only">
          <tr className="border-b border-line text-xs font-semibold text-muted">
            <th scope="col" className="w-11 px-4 py-2">
              <span className="sr-only">Select</span>
            </th>
            <th scope="col" className="py-2 pr-4">
              Feedback
            </th>
            <th scope="col" className="hidden w-24 py-2 pr-4 lg:table-cell">
              Severity
            </th>
            <th scope="col" className="hidden w-40 py-2 pr-4 xl:table-cell">
              Account
            </th>
            <th scope="col" className="w-28 py-2 pr-4 md:w-36">
              Status
            </th>
            <th scope="col" className="hidden w-24 py-2 pr-4 text-right md:table-cell">
              Received
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              className={cn(
                'border-b border-line align-top hover:bg-tint',
                selected.has(r.id) && 'bg-accent-tint hover:bg-accent-tint',
              )}
            >
              <td className="w-11 px-4 py-3">
                <input
                  type="checkbox"
                  aria-label={`Select ${r.ref}`}
                  checked={selected.has(r.id)}
                  onChange={() => toggle(r.id)}
                  className="mt-0.5 size-4 accent-accent"
                />
              </td>
              <td className="w-full max-w-0 py-3 pr-4 md:w-auto md:max-w-none">
                <Link
                  href={`/workspaces/${slug}/reports/${r.ref}`}
                  className="block truncate font-semibold text-fg hover:underline"
                >
                  {r.title}
                </Link>
                {r.excerpt && <p className="mt-0.5 line-clamp-1 text-sm text-muted">{r.excerpt}</p>}
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  <span className="font-mono tabular-nums">{r.ref}</span>
                  {r.type && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{TYPE_LABELS[r.type]}</span>
                    </>
                  )}
                  {showProject && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{r.projectName}</span>
                    </>
                  )}
                  {r.severity && (
                    <span className="lg:hidden">
                      <span aria-hidden="true">· </span>
                      {SEVERITY_LABELS[r.severity]}
                    </span>
                  )}
                </p>
              </td>
              <td className="hidden py-3 pr-4 text-sm lg:table-cell">
                {r.severity ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={cn('size-2 rounded-full', SEVERITY_DOT[r.severity])}
                      aria-hidden="true"
                    />
                    {SEVERITY_LABELS[r.severity]}
                  </span>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </td>
              <td className="hidden py-3 pr-4 text-sm xl:table-cell">
                {r.accountName ? (
                  <>
                    <span className="block truncate">{r.accountName}</span>
                    {r.accountPlan && (
                      <span className="block text-xs text-muted">{r.accountPlan}</span>
                    )}
                  </>
                ) : (
                  <span className="text-muted">Anonymous</span>
                )}
              </td>
              <td className="w-28 py-3 pr-4 md:w-36">
                <div className="flex flex-col items-start gap-1">
                  <Badge tone={STATUS_TONES[r.status]}>{STATUS_LABELS[r.status]}</Badge>
                  {r.linearIdentifier && (
                    <span className="font-mono text-xs text-muted">{r.linearIdentifier}</span>
                  )}
                  {r.needsTriage && r.status !== 'failed' && (
                    <Badge tone="danger">Needs triage</Badge>
                  )}
                </div>
              </td>
              <td className="hidden py-3 pr-4 text-right text-sm text-muted tabular-nums md:table-cell">
                <time dateTime={r.createdAt} title={r.receivedAt}>
                  {r.age}
                </time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
