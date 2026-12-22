import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getWorkspaceBySlug } from '@/server/inbox';
import { getLinearStatus, linearTeams } from '@/server/linear';
import { getProject, installSnippet } from '@/server/projects';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';
import { CopySnippet } from './copy-snippet';
import { ProjectForm } from './project-form';
import { TeamForm } from './team-form';

export const metadata = { title: 'Project · Otto' };

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  await requireUser();
  const { slug, id } = await params;
  const { db, config, deps } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) notFound();
  const project = await getProject(db, workspace.id, id);
  if (!project) notFound();
  const connection = await getLinearStatus(db, workspace.id);
  const teams = connection?.status === 'active' ? await linearTeams(deps, workspace.id) : undefined;

  return (
    <div className="mx-auto max-w-[900px] px-4 py-6 md:px-8 md:py-8">
      <Link
        href={`/workspaces/${slug}/projects`}
        className="mb-4 inline-flex items-center gap-1.5 rounded-sm text-sm text-muted hover:text-fg"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Projects
      </Link>
      <header className="mb-6">
        <h1 className="text-xl font-strong">{project.name}</h1>
      </header>

      <section className="mb-6 rounded-xl border border-line bg-panel p-5">
        <h2 className="text-lg font-strong">Install</h2>
        <p className="mt-1 text-muted">
          Paste this just before <code className="font-mono text-sm">&lt;/body&gt;</code> on every
          page of the site. Then add the site&rsquo;s address under Allowed web addresses below.
        </p>
        <CopySnippet snippet={installSnippet(config.appUrl, project.publicKey)} />
        <p className="mt-2 text-xs text-muted">
          The key in this code can only send feedback, so it is safe to put in a web page.
        </p>
      </section>

      <section
        className="mb-6 rounded-xl border border-line bg-panel p-5"
        aria-labelledby="linear-team"
      >
        <h2 id="linear-team" className="text-lg font-strong">
          Linear
        </h2>
        {teams ? (
          <TeamForm slug={slug} id={project.id} teams={teams} teamId={project.linearTeamId} />
        ) : (
          <p className="mt-1 text-muted">
            {connection
              ? 'Otto cannot reach Linear right now. Check the connection in '
              : 'Connect Linear in '}
            <Link
              href={`/workspaces/${slug}/settings`}
              className="font-semibold text-accent-text hover:underline"
            >
              Settings
            </Link>{' '}
            to choose where this project&rsquo;s feedback goes.
          </p>
        )}
      </section>

      <ProjectForm
        slug={slug}
        id={project.id}
        values={{
          name: project.name,
          allowedDomains: project.allowedDomains.join('\n'),
          maskSelectors: project.privacyMasks.selectors.join('\n'),
          screenshots: project.privacyMasks.screenshots !== false,
          displayName: project.branding.displayName ?? '',
          brandColor: project.branding.brandColor ?? '',
          launcherLabel: project.branding.launcher?.label ?? '',
          launcherPosition: project.branding.launcher?.position ?? 'bottom-right',
          launcherHidden: project.branding.launcher?.hidden === true,
          followups: project.promptSettings.followups !== false,
        }}
      />
    </div>
  );
}
