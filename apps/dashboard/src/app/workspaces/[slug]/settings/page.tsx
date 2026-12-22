import { notFound } from 'next/navigation';
import { getWorkspaceBySlug } from '@/server/inbox';
import { getLinearStatus } from '@/server/linear';
import { getRuntime } from '@/server/runtime';
import { requireUser } from '@/server/session';
import { monthlyUsage } from '@/server/usage';
import { BudgetForm } from './budget-form';
import { LinearSection } from './linear-section';

export const metadata = { title: 'Settings · Otto' };

const TASKS = {
  screen: 'Screening (spam and tests)',
  understand: 'Writing up feedback',
  judge: 'Checking duplicates',
  embed: 'Finding similar feedback',
  followup: 'Follow-up questions in the widget',
} as const;

const n = (v: number) => v.toLocaleString('en-GB');
const usd = (v: number) => (v > 0 && v < 0.01 ? '< $0.01' : `$${v.toFixed(2)}`);

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ linear?: string }>;
}) {
  await requireUser();
  const { slug } = await params;
  const { linear: flash } = await searchParams;
  const { db, linear } = getRuntime();
  const workspace = await getWorkspaceBySlug(db, slug);
  if (!workspace) notFound();
  const linearStatus = await getLinearStatus(db, workspace.id);
  const usage = await monthlyUsage(db, workspace.id);
  const budget = workspace.aiMonthlyTokenBudget;
  const percent = budget > 0 ? Math.min(100, Math.round((usage.tokens / budget) * 100)) : 100;
  const month = new Date().toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  return (
    <div className="mx-auto max-w-[900px] px-4 py-6 md:px-8 md:py-8">
      <header className="mb-6">
        <p className="text-sm text-muted">{workspace.name}</p>
        <h1 className="text-xl font-strong">Settings</h1>
      </header>

      <LinearSection slug={slug} setUp={Boolean(linear)} status={linearStatus} flash={flash} />

      <section className="rounded-xl border border-line bg-panel p-5" aria-labelledby="ai-usage">
        <h2 id="ai-usage" className="text-lg font-strong">
          AI usage in {month}
        </h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-3">
          <Stat term="Estimated cost" value={usd(usage.costUsd)} />
          <Stat term="Feedback read" value={n(usage.reports)} />
          <Stat
            term="Tokens used"
            value={`${n(usage.tokens)}`}
            detail={budget > 0 ? `${percent}% of ${n(budget)}` : 'AI switched off'}
          />
        </dl>
        <div
          className="mt-4 h-2 overflow-hidden rounded-full bg-tint"
          role="progressbar"
          aria-label="Share of the monthly limit used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div
            className={percent >= 80 ? 'h-full bg-err-fg' : 'h-full bg-accent'}
            style={{ width: `${percent}%` }}
          />
        </div>

        {usage.rows.length > 0 ? (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Usage by step</caption>
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    Step
                  </th>
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    Model
                  </th>
                  <th scope="col" className="py-2 pr-4 text-right font-semibold">
                    Calls
                  </th>
                  <th scope="col" className="py-2 pr-4 text-right font-semibold">
                    Tokens
                  </th>
                  <th scope="col" className="py-2 text-right font-semibold">
                    Cost
                  </th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {usage.rows.map((r) => (
                  <tr key={`${r.task}-${r.model}`} className="border-b border-line last:border-b-0">
                    <td className="py-2 pr-4">{TASKS[r.task]}</td>
                    <td className="py-2 pr-4 font-mono text-xs">{r.model}</td>
                    <td className="py-2 pr-4 text-right">
                      {n(r.calls)}
                      {r.failed > 0 && <span className="text-muted"> ({n(r.failed)} failed)</span>}
                    </td>
                    <td className="py-2 pr-4 text-right">{n(r.tokensIn + r.tokensOut)}</td>
                    <td className="py-2 text-right">
                      {r.costUsd === undefined ? '—' : usd(r.costUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-5 text-sm text-muted">No AI calls this month.</p>
        )}
        <p className="mt-3 text-xs text-muted">
          Costs are estimates from Anthropic&rsquo;s list prices. Voyage, which finds similar
          feedback, bills separately and is shown without a cost. Your invoices are the real
          figures.
        </p>

        <BudgetForm slug={slug} budget={budget} />
      </section>
    </div>
  );
}

function Stat({ term, value, detail }: { term: string; value: string; detail?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{term}</dt>
      <dd className="text-xl font-strong tabular-nums">{value}</dd>
      {detail && <dd className="text-xs text-muted">{detail}</dd>}
    </div>
  );
}
