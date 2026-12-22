import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { getWorkspaceBySlug, listProjects } from '@/server/inbox';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';
import { NewProjectForm } from './new-project-form';

export const metadata = { title: 'Projects · Otto' };

export default async function ProjectsPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireUser();
  const { slug } = await params;
  const { db } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) notFound();
  const projects = await listProjects(db, workspace.id);

  return (
    <div className="mx-auto max-w-[900px] px-4 py-6 md:px-8 md:py-8">
      <header className="mb-6">
        <p className="text-sm text-muted">{workspace.name}</p>
        <h1 className="text-xl font-strong">Projects</h1>
        <p className="mt-1 max-w-prose text-muted">
          A project is one site or app with the widget on it. Each has its own install code, allowed
          web addresses and look.
        </p>
      </header>

      <section
        aria-label="Projects"
        className="overflow-hidden rounded-xl border border-line bg-panel"
      >
        {projects.length === 0 ? (
          <p className="px-5 py-8 text-center text-muted">
            No projects yet. Add the first one below.
          </p>
        ) : (
          <ul>
            {projects.map((p) => (
              <li key={p.id} className="border-b border-line last:border-b-0">
                <Link
                  href={`/workspaces/${slug}/projects/${p.id}`}
                  className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-tint"
                >
                  <span>
                    <span className="block font-semibold">{p.name}</span>
                    <span className="font-mono text-xs text-muted">{p.publicKey}</span>
                  </span>
                  {p.archivedAt && <Badge>Archived</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6 rounded-xl border border-line bg-panel p-5">
        <h2 className="text-lg font-strong">Add a project</h2>
        <NewProjectForm slug={slug} />
      </section>
    </div>
  );
}
