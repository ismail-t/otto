'use client';

import { Activity, Inbox, LogOut, Settings, SquareCode } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { signOut } from '@/app/actions';
import { cn } from '@/lib/utils';
import { Mark } from './mark';

interface Props {
  workspace: { slug: string; name: string };
  workspaces: { slug: string; name: string }[];
  user: { email: string; name: string };
}

export function Sidebar({ workspace, workspaces, user }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const base = `/workspaces/${workspace.slug}`;
  const nav = [
    {
      href: base,
      label: 'Inbox',
      icon: Inbox,
      active: pathname === base || pathname.startsWith(`${base}/reports`),
    },
    {
      href: `${base}/struggles`,
      label: 'Where people struggle',
      icon: Activity,
      active: pathname.startsWith(`${base}/struggles`),
    },
    {
      href: `${base}/projects`,
      label: 'Projects',
      icon: SquareCode,
      active: pathname.startsWith(`${base}/projects`),
    },
    {
      href: `${base}/settings`,
      label: 'Settings',
      icon: Settings,
      active: pathname.startsWith(`${base}/settings`),
    },
  ];

  return (
    <aside className="flex w-full flex-col bg-ink text-on-ink md:sticky md:top-0 md:h-dvh md:w-[232px] md:shrink-0">
      <div className="flex items-center justify-between px-5 pt-5 pb-4">
        <Link href="/" className="rounded-sm text-on-ink">
          <Mark width={42} />
        </Link>
      </div>

      <div className="px-3">
        <label htmlFor="workspace" className="sr-only">
          Workspace
        </label>
        <select
          id="workspace"
          value={workspace.slug}
          onChange={(e) => router.push(`/workspaces/${e.target.value}`)}
          className="h-9 w-full rounded-md border border-ink-line bg-ink px-2.5 text-base font-semibold text-on-ink"
        >
          {workspaces.map((w) => (
            <option key={w.slug} value={w.slug}>
              {w.name}
            </option>
          ))}
        </select>
      </div>

      <nav aria-label="Main" className="mt-4 flex gap-1 px-3 md:flex-col">
        {nav.map(({ href, label, icon: Icon, active }) => (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex h-9 items-center gap-2.5 rounded-md px-2.5 text-base text-on-ink-muted hover:bg-white/5 hover:text-on-ink',
              active && 'bg-white/10 font-semibold text-on-ink',
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {label}
          </Link>
        ))}
      </nav>

      <div className="mt-auto hidden border-t border-ink-line px-5 py-4 md:block">
        <p className="truncate text-sm font-semibold" title={user.email}>
          {user.name || user.email}
        </p>
        {user.name && <p className="truncate text-xs text-on-ink-muted">{user.email}</p>}
        <form action={signOut} className="mt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-sm text-sm text-on-ink-muted hover:text-on-ink"
          >
            <LogOut className="size-3.5" aria-hidden="true" />
            Sign out
          </button>
        </form>
      </div>
    </aside>
  );
}
