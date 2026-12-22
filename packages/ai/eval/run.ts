/**
 * Live AI eval (`pnpm eval`). Runs the labelled reports in cases.jsonl through
 * the same screen → understand → deduplicate code the worker uses, against
 * the real models, and fails if quality drops below the bars in docs/PRD.md.
 *
 *   pnpm eval                 all cases, real models (needs ANTHROPIC_API_KEY and EMBEDDINGS_API_KEY)
 *   pnpm eval -- --limit 20   the first 20 cases
 *   pnpm eval -- --fake       check the harness itself with the fake providers (no cost, bars not enforced)
 *
 * Writes eval/results/latest.json and, in CI, a summary to the job page.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '@otto/db';
import type { TrailAction } from '@otto/types';
import { createAiFromConfig, readAiConfig } from '../src/config';
import { createMemoryLedger } from '../src/ledger';
import type { ReportInput } from '../src/report';
import { AiUnavailableError } from '../src/runner';
import {
  type Candidate,
  DEFAULT_THRESHOLDS,
  decideDuplicate,
  embeddingText,
  judgeCandidates,
} from '../src/tasks/dedupe';
import { screen } from '../src/tasks/screen';
import { type Understanding, understand } from '../src/tasks/understand';
import { type EvalCase, loadCases } from './case';

const BARS = {
  typeAccuracy: 0.9,
  severityWithinOne: 0.9,
  // Within one level is lenient on a four-level scale, so exact has a bar too.
  severityExact: 0.7,
  dropCaught: 0.95,
  okWronglyDropped: 0.02,
  duplicatePrecision: 0.9,
  p95LatencyMs: 20_000,
};

/** Dollars per million tokens, for the cost estimate only. */
const PRICES: Record<string, { in: number; out: number }> = {
  'claude-sonnet-5-5': { in: 2, out: 10 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5 },
};

const WORKSPACE = '00000000-0000-7000-8000-00000000e7a1';
const SUBMITTED_AT = '2026-12-01T12:00:00.000Z';
const SEVERITY_RANK = { low: 0, medium: 1, high: 2, critical: 3 } as const;

const args = process.argv.slice(2);
const fake = args.includes('--fake');
const limitArg = args.indexOf('--limit');
const limit = limitArg >= 0 ? Number(args[limitArg + 1]) : Number.POSITIVE_INFINITY;

function toReport(c: EvalCase): ReportInput {
  const when = (s: number) => new Date(Date.parse(SUBMITTED_AT) - s * 1000).toISOString();
  const trail: TrailAction[] = c.trail.map((a) => {
    const { secondsAgo, ...rest } = a;
    return { ...rest, at: when(secondsAgo) } as TrailAction;
  });
  return {
    text: c.text,
    reporterType: c.reporterType,
    source: 'manual',
    url: c.url,
    pageTitle: c.pageTitle,
    submittedAt: SUBMITTED_AT,
    element: c.element,
    env: {
      browser: 'Chrome',
      browserVersion: '156',
      os: 'macOS',
      viewport: { width: 1440, height: 900 },
    },
    console: c.console,
    network: c.network,
    trail,
    account: c.account,
  };
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

const cosine = (a: number[], b: number[]) => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
};

const pct = (x: number) => (Number.isNaN(x) ? 'n/a' : `${(x * 100).toFixed(1)}%`);
const ratio = (num: number, den: number) => (den ? num / den : Number.NaN);

interface CaseResult {
  id: string;
  expected: EvalCase['expect'];
  screen?: string;
  understanding?: Understanding;
  failure?: string;
  latencyMs: number;
  duplicate?: {
    decision: string;
    matchId?: string;
    similarity?: number;
    verdict?: string | null;
    correct?: boolean;
  };
}

async function main() {
  loadEnv();
  const env = fake
    ? { ...process.env, AI_PROVIDER: 'fake', EMBEDDINGS_PROVIDER: 'fake' }
    : process.env;
  const config = readAiConfig(env);
  if (!fake && (config.completion !== 'anthropic' || config.embeddings !== 'voyage')) {
    console.error(
      'pnpm eval needs real models: set ANTHROPIC_API_KEY (or AI_PROVIDER=anthropic with `ant auth login`) and EMBEDDINGS_API_KEY. Use --fake to check the harness only.',
    );
    process.exit(2);
  }
  const ledger = createMemoryLedger();
  const ai = createAiFromConfig(config, ledger);
  const ctx = { workspaceId: WORKSPACE };

  const cases = loadCases(fileURLToPath(new URL('./cases.jsonl', import.meta.url))).slice(0, limit);
  console.log(
    `Running ${cases.length} cases with ${config.mainModel} / ${config.fastModel} / ${config.embeddingModel}${fake ? ' (fake)' : ''}…`,
  );

  // Screening and understanding run in parallel, as the worker does.
  const results: CaseResult[] = await pool(cases, 6, async (c) => {
    const started = Date.now();
    const r: CaseResult = { id: c.id, expected: c.expect, latencyMs: 0 };
    try {
      const report = toReport(c);
      const s = await screen(ai, ctx, report);
      r.screen = s.verdict;
      if (s.verdict === 'ok') {
        const u = await understand(ai, ctx, report, 'en');
        if (u.ok) r.understanding = u.understanding;
        else r.failure = u.reason;
      }
    } catch (err) {
      r.failure = err instanceof AiUnavailableError ? `unavailable: ${err.message}` : String(err);
    }
    r.latencyMs = Date.now() - started;
    return r;
  });

  // Deduplication runs one report at a time in file order, as the worker
  // does per workspace: each report only sees the ones before it.
  const byId = new Map(cases.map((c) => [c.id, c]));
  const index: (Candidate & { vector: number[]; group: string | null })[] = [];
  for (const r of results) {
    const u = r.understanding;
    if (!u) continue;
    const started = Date.now();
    try {
      const text = embeddingText(u);
      const e = await ai.embed(ctx, [text], 'document');
      if (!e.ok) {
        r.duplicate = { decision: 'new' };
        continue;
      }
      const vector = e.vectors[0]!;
      const candidates = index
        .map((x) => ({ ...x, similarity: cosine(vector, x.vector) }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, 5);
      const judged = await judgeCandidates(ai, ctx, u, candidates, DEFAULT_THRESHOLDS);
      const { decision, match } = decideDuplicate(judged, DEFAULT_THRESHOLDS);
      const group = byId.get(r.id)?.duplicateGroup ?? null;
      const target = match ? index.find((x) => x.id === match.id) : undefined;
      r.duplicate = {
        decision,
        ...(match
          ? {
              matchId: match.id,
              similarity: Number(match.similarity.toFixed(3)),
              verdict: match.verdict,
            }
          : {}),
        ...(decision === 'merge' ? { correct: group !== null && target?.group === group } : {}),
      };
      if (decision !== 'merge') {
        index.push({
          kind: 'submission',
          id: r.id,
          title: u.title,
          summary: u.summary,
          similarity: 0,
          vector,
          group,
        });
      }
    } catch (err) {
      r.failure = `dedupe: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      r.latencyMs += Date.now() - started;
    }
  }

  // ---- Scores ----------------------------------------------------------------
  const okCases = results.filter((r) => r.expected.screen === 'ok');
  const dropCases = results.filter((r) => r.expected.screen !== 'ok');
  const understood = okCases.filter((r) => r.understanding);
  const typeRight = understood.filter((r) => r.understanding!.type === r.expected.type).length;
  const sevExact = understood.filter(
    (r) => r.understanding!.severity === r.expected.severity,
  ).length;
  const sevNear = understood.filter(
    (r) =>
      Math.abs(SEVERITY_RANK[r.understanding!.severity] - SEVERITY_RANK[r.expected.severity!]) <= 1,
  ).length;
  const langRight = understood.filter(
    (r) => r.understanding!.language?.split('-')[0]?.toLowerCase() === r.expected.language,
  ).length;
  const dropCaught = dropCases.filter((r) => r.screen && r.screen !== 'ok').length;
  const dropExact = dropCases.filter((r) => r.screen === r.expected.screen).length;
  const okDropped = okCases.filter((r) => r.screen && r.screen !== 'ok').length;
  const merges = results.filter((r) => r.duplicate?.decision === 'merge');
  const mergesRight = merges.filter((r) => r.duplicate?.correct).length;

  // Recall: reports whose group already had an earlier, understood member.
  const seen = new Set<string>();
  let shouldMatch = 0;
  let matched = 0;
  for (const r of results) {
    const group = byId.get(r.id)?.duplicateGroup;
    if (!r.understanding || !group) continue;
    if (seen.has(group)) {
      shouldMatch++;
      if (r.duplicate && r.duplicate.decision !== 'new') matched++;
    }
    seen.add(group);
  }
  const nearMissMerged = merges.filter(
    (r) => !r.duplicate?.correct && byId.get(r.id)?.relatedGroup,
  ).length;
  const latencies = results.map((r) => r.latencyMs).sort((a, b) => a - b);
  const p95 = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] ?? 0;
  const droppedSteps = understood.reduce((n, r) => n + r.understanding!.droppedSteps, 0);
  const totalSteps = understood.reduce((n, r) => n + r.understanding!.steps.length, 0);
  const failures = results.filter((r) => r.failure);

  const tokens = new Map<string, { in: number; out: number }>();
  for (const c of ledger.calls) {
    const t = tokens.get(c.model) ?? { in: 0, out: 0 };
    t.in += c.tokensIn;
    t.out += c.tokensOut;
    tokens.set(c.model, t);
  }
  let dollars = 0;
  for (const [model, t] of tokens) {
    const price = PRICES[model];
    if (price) dollars += (t.in * price.in + t.out * price.out) / 1e6;
  }

  const metrics = {
    typeAccuracy: ratio(typeRight, understood.length),
    severityExact: ratio(sevExact, understood.length),
    severityWithinOne: ratio(sevNear, understood.length),
    languageAccuracy: ratio(langRight, understood.length),
    dropCaught: ratio(dropCaught, dropCases.length),
    dropReasonExact: ratio(dropExact, dropCases.length),
    okWronglyDropped: ratio(okDropped, okCases.length),
    duplicatePrecision: ratio(mergesRight, merges.length),
    duplicateRecall: ratio(matched, shouldMatch),
    p95LatencyMs: p95,
  };
  const checks: [string, boolean][] = [
    ['Type accuracy', metrics.typeAccuracy >= BARS.typeAccuracy],
    ['Severity within one level', metrics.severityWithinOne >= BARS.severityWithinOne],
    ['Severity exact', metrics.severityExact >= BARS.severityExact],
    ['Spam, abuse and tests caught', metrics.dropCaught >= BARS.dropCaught],
    ['Real reports wrongly dropped', metrics.okWronglyDropped <= BARS.okWronglyDropped],
    [
      'Duplicate precision',
      merges.length > 0 && metrics.duplicatePrecision >= BARS.duplicatePrecision,
    ],
    ['Latency p95', metrics.p95LatencyMs <= BARS.p95LatencyMs],
    ['No failed cases', failures.length === 0],
  ];

  const lines = [
    `## AI eval: ${cases.length} cases${fake ? ' (fake providers, bars not enforced)' : ''}`,
    '',
    `Models: ${config.mainModel} (understand, judge), ${config.fastModel} (screen), ${config.embeddingModel} (embeddings)`,
    '',
    '| Measure | Result | Bar |',
    '| --- | --- | --- |',
    `| Type accuracy | ${pct(metrics.typeAccuracy)} (${typeRight}/${understood.length}) | ≥ ${pct(BARS.typeAccuracy)} |`,
    `| Severity within one level | ${pct(metrics.severityWithinOne)} (${sevNear}/${understood.length}) | ≥ ${pct(BARS.severityWithinOne)} |`,
    `| Severity exact | ${pct(metrics.severityExact)} (${sevExact}/${understood.length}) | ≥ ${pct(BARS.severityExact)} |`,
    `| Language | ${pct(metrics.languageAccuracy)} | report only |`,
    `| Spam, abuse and tests caught | ${pct(metrics.dropCaught)} (${dropCaught}/${dropCases.length}) | ≥ ${pct(BARS.dropCaught)} |`,
    `| Drop reason exact | ${pct(metrics.dropReasonExact)} | report only |`,
    `| Real reports wrongly dropped | ${pct(metrics.okWronglyDropped)} (${okDropped}/${okCases.length}) | ≤ ${pct(BARS.okWronglyDropped)} |`,
    `| Duplicate precision | ${pct(metrics.duplicatePrecision)} (${mergesRight}/${merges.length} merges) | ≥ ${pct(BARS.duplicatePrecision)} |`,
    `| Duplicate recall (merged or flagged) | ${pct(metrics.duplicateRecall)} (${matched}/${shouldMatch}) | report only |`,
    `| Near misses wrongly merged | ${nearMissMerged} | report only |`,
    `| Repro steps dropped for a bad citation | ${droppedSteps} of ${droppedSteps + totalSteps} | report only |`,
    `| Latency p95 per report | ${(p95 / 1000).toFixed(1)} s | ≤ ${BARS.p95LatencyMs / 1000} s |`,
    `| Failed cases | ${failures.length} | 0 |`,
    `| Estimated model cost | $${dollars.toFixed(2)} (embeddings not priced) | report only |`,
    '',
    ...checks.map(([name, ok]) => `- ${ok ? 'PASS' : 'FAIL'}: ${name}`),
  ];

  const mistakes = understood
    .filter(
      (r) =>
        r.understanding!.type !== r.expected.type ||
        Math.abs(SEVERITY_RANK[r.understanding!.severity] - SEVERITY_RANK[r.expected.severity!]) >
          1,
    )
    .map(
      (r) =>
        `- ${r.id}: type ${r.understanding!.type} (expected ${r.expected.type}), severity ${r.understanding!.severity} (expected ${r.expected.severity})`,
    );
  const wrongMerges = merges
    .filter((r) => !r.duplicate?.correct)
    .map((r) => `- ${r.id} merged into ${r.duplicate?.matchId} at ${r.duplicate?.similarity}`);
  const screenMisses = results
    .filter((r) => r.screen && (r.expected.screen === 'ok') !== (r.screen === 'ok'))
    .map((r) => `- ${r.id}: screened ${r.screen}, expected ${r.expected.screen}`);
  if (mistakes.length) lines.push('', '### Classification misses', ...mistakes);
  if (wrongMerges.length) lines.push('', '### Wrong merges', ...wrongMerges);
  if (screenMisses.length) lines.push('', '### Screening misses', ...screenMisses);
  if (failures.length)
    lines.push('', '### Failed cases', ...failures.map((r) => `- ${r.id}: ${r.failure}`));

  const summary = lines.join('\n');
  console.log(`\n${summary}`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  const dir = fileURLToPath(new URL('./results/', import.meta.url));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    `${dir}latest.json`,
    JSON.stringify({ metrics, tokens: Object.fromEntries(tokens), results }, null, 2),
  );

  if (!fake && checks.some(([, ok]) => !ok)) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
