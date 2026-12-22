import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getWorkspaceBySlug } from '@/server/inbox';
import { getProject } from '@/server/projects';
import { listRules, previewRule, promptStats } from '@/server/prompts';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';
import { LimitsForm, RuleForm } from './forms';

export const metadata = { title: 'Prompts · Otto' };

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

export default async function PromptsPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  await requireUser();
  const { slug, id } = await params;
  const { db } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) notFound();
  const project = await getProject(db, workspace.id, id);
  if (!project) notFound();
  const { followups: _, ...limits } = project.promptSettings;
  const rules = await listRules(db, workspace.id, project.id);
  const previews = await Promise.all(
    rules.map((r) => previewRule(db, workspace.id, project.id, r, limits.urlBlocklist)),
  );
  const stats = (await promptStats(db, workspace.id, 30)).find((s) => s.projectId === project.id);

  return (
    <div className="mx-auto max-w-[900px] px-4 py-6 md:px-8 md:py-8">
      <Link
        href={`/workspaces/${slug}/projects/${project.id}`}
        className="mb-4 inline-flex items-center gap-1.5 rounded-sm text-sm text-muted hover:text-fg"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {project.name}
      </Link>
      <header className="mb-6">
        <h1 className="text-xl font-strong">Proactive prompts</h1>
        <p className="mt-1 max-w-[640px] text-muted">
          When someone on the site seems stuck, Otto can show a small note near the problem asking
          if something is wrong. One tap opens the widget with what went wrong already attached.
        </p>
        {stats && stats.shown > 0 && (
          <p className="mt-2 text-sm">
            Last 30 days: {plural(stats.shown, 'prompt', 'prompts')} shown,{' '}
            {stats.answered.toLocaleString('en-GB')} answered,{' '}
            {stats.dismissed.toLocaleString('en-GB')} “not now”,{' '}
            {stats.muted.toLocaleString('en-GB')} “don&rsquo;t ask again”.
          </p>
        )}
      </header>

      <section aria-labelledby="limits" className="mb-6 rounded-xl border border-line bg-panel p-5">
        <h2 id="limits" className="mb-4 text-lg font-strong">
          On or off, and limits
        </h2>
        <LimitsForm slug={slug} projectId={project.id} limits={limits} />
      </section>

      <section aria-labelledby="rules" className="mb-6">
        <h2 id="rules" className="mb-1 text-lg font-strong">
          Rules
        </h2>
        <p className="mb-4 text-sm text-muted">
          The first rule that matches decides the question. Without a rule, no one is asked.
        </p>
        <div className="space-y-4">
          {rules.map((rule, i) => {
            const p = previews[i] ?? { signals: 0, pages: 0 };
            return (
              <details
                key={rule.id}
                className="rounded-xl border border-line bg-panel"
                open={rules.length === 1}
              >
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 p-5 font-semibold">
                  {rule.name}
                  <span className="text-sm font-normal text-muted">
                    {rule.active ? '' : 'Off · '}
                    {p.signals
                      ? `matched ${plural(p.signals, 'time', 'times')} on ${plural(p.pages, 'page', 'pages')} in the last 7 days`
                      : 'no matches in the last 7 days'}
                  </span>
                </summary>
                <div className="border-t border-line p-5">
                  <RuleForm
                    slug={slug}
                    projectId={project.id}
                    rule={rule}
                    preview={
                      <p className="rounded-lg bg-tint px-3 py-2.5 text-sm">
                        <span className="font-semibold">Preview: </span>
                        {p.signals
                          ? `in the last 7 days, this rule would have matched ${plural(p.signals, 'time', 'times')} on ${plural(p.pages, 'page', 'pages')}, before the share of people and the limits per person.`
                          : 'nothing in the last 7 days matched this rule.'}
                      </p>
                    }
                  />
                </div>
              </details>
            );
          })}
          <section
            aria-labelledby="new-rule"
            className="rounded-xl border border-dashed border-line bg-panel p-5"
          >
            <h3 id="new-rule" className="mb-4 font-strong">
              Add a rule
            </h3>
            <RuleForm key={rules.length} slug={slug} projectId={project.id} />
          </section>
        </div>
      </section>
    </div>
  );
}
