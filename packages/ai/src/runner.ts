import type { AiCallOutcome, AiTask } from '@otto/types';
import type { AiLedger } from './ledger';
import {
  AiInvalidOutputError,
  AiRefusedError,
  type CompleteRequest,
  type CompleteResult,
  type CompletionProvider,
  type EmbeddingProvider,
  type EmbedResult,
} from './provider';

export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };

export interface CallContext {
  workspaceId: string;
  submissionId?: string | null | undefined;
}

/** A call either answers, or says why the caller should fall back. */
export type AiOutcome<T> =
  ({ ok: true } & T) | { ok: false; reason: Exclude<AiCallOutcome, 'ok' | 'error'> };

/**
 * The provider could not be reached or rejected the request (network, 5xx or
 * 429 after the SDK's own retries, bad key). Thrown, not returned, so the job
 * step fails and the job runner retries it later with backoff.
 */
export class AiUnavailableError extends Error {
  override name = 'AiUnavailableError';
}

export interface AiModels {
  /** Understanding and the duplicate judge. */
  main: string;
  /** Screening. */
  fast: string;
}

export interface Ai {
  readonly models: AiModels;
  readonly embeddingModel: string;
  /**
   * One structured model call: budget check, then up to two attempts.
   * `request.input` is the redacted input written to the call log.
   */
  complete<T>(
    ctx: CallContext,
    request: CompleteRequest<T> & { promptVersion: string; input: unknown },
  ): Promise<AiOutcome<CompleteResult<T>>>;
  embed(
    ctx: CallContext,
    texts: string[],
    inputType: 'document' | 'query',
  ): Promise<AiOutcome<EmbedResult>>;
}

export interface AiDeps {
  completion: CompletionProvider;
  embeddings: EmbeddingProvider;
  ledger: AiLedger;
  models: AiModels;
  logger?: Logger;
}

const BUDGET_WARNING = 0.8;

function classify(err: unknown): Exclude<AiCallOutcome, 'ok' | 'over_budget'> {
  if (err instanceof AiInvalidOutputError) return 'invalid_output';
  if (err instanceof AiRefusedError) return 'refused';
  return 'error';
}

function errorCode(err: unknown): string {
  if (err instanceof Error) {
    const status = (err as { status?: unknown }).status;
    return typeof status === 'number' ? `${err.name}:${status}` : `${err.name}:${err.message}`;
  }
  return 'unknown';
}

export function createAi(deps: AiDeps): Ai {
  const log = deps.logger ?? silentLogger;

  /** Returns false, after logging the skip, when the workspace is over budget. */
  async function withinBudget(
    ctx: CallContext,
    task: AiTask,
    model: string,
    promptVersion: string,
  ) {
    const { used, limit } = await deps.ledger.budget(ctx.workspaceId);
    if (used < limit) return true;
    await deps.ledger.record({
      ...ctx,
      task,
      model,
      promptVersion,
      attempt: 1,
      outcome: 'over_budget',
      tokensIn: 0,
      tokensOut: 0,
    });
    log.warn('ai_over_budget', { workspaceId: ctx.workspaceId, task });
    return false;
  }

  async function warnOnThreshold(ctx: CallContext, spent: number) {
    const { used, limit } = await deps.ledger.budget(ctx.workspaceId);
    const before = (used - spent) / limit;
    const after = used / limit;
    if (before < BUDGET_WARNING && after >= BUDGET_WARNING) {
      log.warn('ai_budget_warning', { workspaceId: ctx.workspaceId, percent: 80 });
    }
    if (before < 1 && after >= 1) log.warn('ai_budget_exhausted', { workspaceId: ctx.workspaceId });
  }

  async function attempts<R extends { tokensIn: number; tokensOut: number; model: string }>(
    ctx: CallContext,
    meta: { task: AiTask; model: string; promptVersion: string; input: unknown },
    run: () => Promise<R>,
    outputOf: (r: R) => unknown,
  ): Promise<AiOutcome<R>> {
    if (!(await withinBudget(ctx, meta.task, meta.model, meta.promptVersion))) {
      return { ok: false, reason: 'over_budget' };
    }
    let last: Exclude<AiCallOutcome, 'ok' | 'error' | 'over_budget'> = 'invalid_output';
    for (const attempt of [1, 2] as const) {
      const started = Date.now();
      try {
        const result = await run();
        await deps.ledger.record({
          ...ctx,
          task: meta.task,
          model: result.model,
          promptVersion: meta.promptVersion,
          attempt,
          outcome: 'ok',
          input: meta.input,
          output: outputOf(result),
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
          latencyMs: Date.now() - started,
        });
        await warnOnThreshold(ctx, result.tokensIn + result.tokensOut);
        return { ok: true, ...result };
      } catch (err) {
        const outcome = classify(err);
        await deps.ledger.record({
          ...ctx,
          task: meta.task,
          model: meta.model,
          promptVersion: meta.promptVersion,
          attempt,
          outcome,
          error: errorCode(err),
          input: meta.input,
          tokensIn: 0,
          tokensOut: 0,
          latencyMs: Date.now() - started,
        });
        log.warn('ai_call_failed', {
          workspaceId: ctx.workspaceId,
          submissionId: ctx.submissionId,
          task: meta.task,
          attempt,
          outcome,
          error: errorCode(err),
        });
        if (outcome === 'error') throw new AiUnavailableError(errorCode(err), { cause: err });
        last = outcome;
      }
    }
    return { ok: false, reason: last };
  }

  return {
    models: deps.models,
    embeddingModel: deps.embeddings.model,
    complete(ctx, request) {
      const { promptVersion, input } = request;
      return attempts(
        ctx,
        { task: request.task, model: request.model, promptVersion, input },
        () => deps.completion.complete(request),
        (r) => r.output,
      );
    },
    embed(ctx, texts, inputType) {
      return attempts(
        ctx,
        {
          task: 'embed',
          model: deps.embeddings.model,
          promptVersion: 'embed-v1',
          input: { texts },
        },
        async () => {
          const r = await deps.embeddings.embed(texts, inputType);
          return { ...r, tokensIn: r.tokens, tokensOut: 0 };
        },
        () => ({ count: texts.length }),
      );
    },
  };
}
