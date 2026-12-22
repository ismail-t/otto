import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Sidebar } from '@/components/sidebar';
import { getWorkspaceBySlug, listWorkspaces } from '@/server/inbox';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const user = await requireUser();
  const { slug } = await params;
  const { db } = getRuntime();
  const [workspace, workspaces] = await Promise.all([
    getWorkspaceBySlug(db, slug),
    listWorkspaces(db),
  ]);
  if (!workspace) notFound();

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-panel px-3 py-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Sidebar workspace={workspace} workspaces={workspaces} user={user} />
      <main id="main" className="min-w-0 flex-1">
        {children}
      </main>
    </div>
  );
}
