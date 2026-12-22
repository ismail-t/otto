'use client';

import { Search } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';

interface Props {
  projects: { id: string; name: string }[];
  values: { type?: string; severity?: string; project?: string; q?: string };
}

/**
 * Search and filters as a plain GET form, so it works without JavaScript and
 * the URL can be shared. With JavaScript, the selects apply as soon as they change.
 */
export function InboxFilters({ projects, values }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const form = useRef<HTMLFormElement>(null);

  const apply = () => {
    if (!form.current) return;
    const next = new URLSearchParams();
    const view = params.get('view');
    if (view) next.set('view', view);
    for (const [k, v] of new FormData(form.current)) {
      if (typeof v === 'string' && v.trim()) next.set(k, v.trim());
    }
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  };

  return (
    <search aria-label="Filter feedback">
      <form
        ref={form}
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        {params.get('view') && <input type="hidden" name="view" value={params.get('view') ?? ''} />}
        <div className="relative w-full sm:w-auto sm:min-w-[220px] sm:flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          <label htmlFor="q" className="sr-only">
            Search feedback
          </label>
          <Input
            id="q"
            name="q"
            type="search"
            defaultValue={values.q}
            placeholder="Search title, words or OT- reference"
            className="pl-8"
          />
        </div>
        <label htmlFor="type" className="sr-only">
          Type
        </label>
        <Select id="type" name="type" defaultValue={values.type ?? ''} onChange={apply}>
          <option value="">All types</option>
          <option value="bug">Bugs</option>
          <option value="idea">Ideas</option>
          <option value="question">Questions</option>
          <option value="praise">Praise</option>
        </Select>
        <label htmlFor="severity" className="sr-only">
          Severity
        </label>
        <Select id="severity" name="severity" defaultValue={values.severity ?? ''} onChange={apply}>
          <option value="">Any severity</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </Select>
        {projects.length > 1 && (
          <>
            <label htmlFor="project" className="sr-only">
              Project
            </label>
            <Select
              id="project"
              name="project"
              defaultValue={values.project ?? ''}
              onChange={apply}
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </>
        )}
        <Button type="submit" className="sr-only focus:not-sr-only">
          Search
        </Button>
      </form>
    </search>
  );
}
