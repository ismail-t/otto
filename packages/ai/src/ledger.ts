import { aiCalls, type Database, inWorkspace, workspaces } from '@otto/db';
import type { AiCallOutcome, AiTask } from '@otto/types';
import { eq, gte, sql } from 'drizzle-orm';

export interface AiCallRecord {
  workspaceId: string;
  submissionId?: string | null | undefined;
  task: AiTask;
  model: string;
  promptVersion: string;
  attempt: 1 | 2;
  outcome: AiCallOutcome;
  error?: string;
  input?: unknown;
  output?: unknown;
  tokensIn: number;
  tokensOut: number;
  latencyMs?: number;
}

/** Where calls are recorded, and the source of truth for the monthly token budget. */
export interface AiLedger {
  budget(workspaceId: string): Promise<{ used: number; limit: number }>;
  record(call: AiCallRecord): Promise<void>;
}

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** The `ai_calls` table. The budget is per calendar month, in UTC. */
export function createDbLedger(db: Database, now: () => Date = () => new Date()): AiLedger {
  return {
    async budget(workspaceId) {
      const [ws] = await db
        .select({ limit: workspaces.aiMonthlyTokenBudget })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId));
      const [row] = await db
        .select({
          used: sql<number>`coalesce(sum(${aiCalls.tokensIn} + ${aiCalls.tokensOut}), 0)::int`,
        })
        .from(aiCalls)
        .where(inWorkspace(aiCalls, workspaceId, gte(aiCalls.createdAt, monthStart(now()))));
      return { used: row?.used ?? 0, limit: ws?.limit ?? 0 };
    },
    async record(call) {
      await db.insert(aiCalls).values({
        workspaceId: call.workspaceId,
        submissionId: call.submissionId ?? null,
        task: call.task,
        model: call.model,
        promptVersion: call.promptVersion,
        attempt: call.attempt,
        outcome: call.outcome,
        error: call.error ?? null,
        input: call.input ?? null,
        output: call.output ?? null,
        tokensIn: call.tokensIn,
        tokensOut: call.tokensOut,
        latencyMs: call.latencyMs ?? null,
        createdAt: now(),
      });
    },
  };
}

/** In memory, for tests and the eval run. */
export function createMemoryLedger(limit = Number.MAX_SAFE_INTEGER) {
  const calls: AiCallRecord[] = [];
  const ledger: AiLedger & { calls: AiCallRecord[] } = {
    calls,
    async budget(workspaceId) {
      const used = calls
        .filter((c) => c.workspaceId === workspaceId)
        .reduce((sum, c) => sum + c.tokensIn + c.tokensOut, 0);
      return { used, limit };
    },
    async record(call) {
      calls.push(call);
    },
  };
  return ledger;
}
