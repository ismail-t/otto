'use client';

import { Activity, Inbox, LogOut, Settings, SquareCode } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { signOut } from '@/app/actions';
import { cn } from '@/lib/utils';
import { Mark } from './mark';
import { Select } from './ui/input';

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
    <aside className="flex w-full flex-col border-b border-line bg-panel md:sticky md:top-0 md:h-dvh md:w-[232px] md:shrink-0 md:border-r md:border-b-0">
      <div className="flex items-center justify-between px-5 pt-5 pb-4">
        <Link href="/" className="rounded-sm text-fg">
          <Mark width={42} />
        </Link>
      </div>

      <div className="px-3">
        <label htmlFor="workspace" className="sr-only">
          Workspace
        </label>
        <Select
          id="workspace"
          value={workspace.slug}
          onChange={(e) => router.push(`/workspaces/${e.target.value}`)}
          className="w-full pl-2.5 font-semibold"
        >
          {workspaces.map((w) => (
            <option key={w.slug} value={w.slug}>
              {w.name}
            </option>
          ))}
        </Select>
      </div>

      <nav
        aria-label="Main"
        className="mt-3 flex gap-1 px-3 pb-3 max-md:overflow-x-auto md:mt-4 md:flex-col md:pb-0"
      >
        {nav.map(({ href, label, icon: Icon, active }) => (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              // Inset focus ring: the menu scrolls on phones, and a scroll box crops outlines.
              'flex h-9 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-base whitespace-nowrap text-muted hover:bg-tint hover:text-fg focus-visible:outline-offset-[-2px]',
              active && 'bg-tint font-semibold text-fg',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {label}
          </Link>
        ))}
      </nav>

      <div className="mt-auto hidden border-t border-line px-5 py-4 md:block">
        <p className="truncate text-sm font-semibold" title={user.email}>
          {user.name || user.email}
        </p>
        {user.name && <p className="truncate text-xs text-muted">{user.email}</p>}
        <form action={signOut} className="mt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-sm text-sm text-muted hover:text-fg"
          >
            <LogOut className="size-3.5" aria-hidden="true" />
            Sign out
          </button>
        </form>
      </div>
    </aside>
  );
}
