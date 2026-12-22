import { aiCalls, type Database, inWorkspace, workspaces } from '@otto/db';
import type { AiTask } from '@otto/types';
import { and, count, eq, gte, sql, sum } from 'drizzle-orm';

/*
 * AI usage for the workspace settings page, from the `ai_calls` ledger. The
 * month is the UTC calendar month, the same window the token budget uses
 * (packages/ai/src/ledger.ts).
 */

/**
 * US dollars per million tokens (input, output), Anthropic list prices on
 * 2026-11-03. Only for the estimate on screen; Anthropic's invoice is the
 * real figure. Models not listed are shown without a cost.
 */
const PRICES: Record<string, { in: number; out: number }> = {
  'claude-sonnet-5-5': { in: 2, out: 10 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5 },
  'claude-opus-5-5': { in: 4, out: 20 },
};

export interface UsageRow {
  task: AiTask;
  model: string;
  calls: number;
  failed: number;
  tokensIn: number;
  tokensOut: number;
  /** Undefined when the model has no known price (embeddings, fakes). */
  costUsd: number | undefined;
}

export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function monthlyUsage(db: Database, workspaceId: string, now = new Date()) {
  const rows = await db
    .select({
      task: aiCalls.task,
      model: aiCalls.model,
      calls: count(),
      failed: sql<number>`count(*) filter (where ${aiCalls.outcome} <> 'ok')`.mapWith(Number),
      tokensIn: sum(aiCalls.tokensIn).mapWith(Number),
      tokensOut: sum(aiCalls.tokensOut).mapWith(Number),
    })
    .from(aiCalls)
    .where(inWorkspace(aiCalls, workspaceId, gte(aiCalls.createdAt, monthStart(now))))
    .groupBy(aiCalls.task, aiCalls.model)
    .orderBy(aiCalls.task, aiCalls.model);

  const usage: UsageRow[] = rows.map((r) => {
    const price = PRICES[r.model];
    return {
      ...r,
      costUsd: price ? (r.tokensIn * price.in + r.tokensOut * price.out) / 1_000_000 : undefined,
    };
  });
  const tokens = usage.reduce((n, r) => n + r.tokensIn + r.tokensOut, 0);
  const costUsd = usage.reduce((n, r) => n + (r.costUsd ?? 0), 0);
  const reports = await db
    .select({ n: sql<number>`count(distinct ${aiCalls.submissionId})`.mapWith(Number) })
    .from(aiCalls)
    .where(
      and(
        inWorkspace(aiCalls, workspaceId, gte(aiCalls.createdAt, monthStart(now))),
        eq(aiCalls.task, 'understand'),
      ),
    );
  return { rows: usage, tokens, costUsd, reports: reports[0]?.n ?? 0 };
}

/** Sets the workspace's monthly token budget. Zero switches the AI off for it. */
export async function setTokenBudget(db: Database, workspaceId: string, tokens: number) {
  await db
    .update(workspaces)
    .set({ aiMonthlyTokenBudget: tokens })
    .where(eq(workspaces.id, workspaceId));
}
