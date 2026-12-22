import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeCompletion, createFakeEmbeddings } from '../src/fake';
import { createMemoryLedger } from '../src/ledger';
import { AiInvalidOutputError, AiRefusedError, type CompletionProvider } from '../src/provider';
import { AiUnavailableError, createAi, type Logger } from '../src/runner';
import { ctx, WS } from './fixtures';

const schema = z.object({ answer: z.string() });
const request = {
  task: 'screen' as const,
  model: 'claude-haiku-5-5',
  system: 'sys',
  content: [{ type: 'text' as const, text: 'hello' }],
  schema,
  maxTokens: 100,
  effort: 'low' as const,
  promptVersion: 'test-v1',
  input: { text: 'hello' },
};

function scripted(...steps: (() => unknown)[]): CompletionProvider & { calls: number } {
  const p = {
    name: 'scripted',
    calls: 0,
    async complete<T>() {
      const step = steps[p.calls++];
      if (!step) throw new Error('no more steps');
      return { output: step() as T, model: 'm', tokensIn: 10, tokensOut: 5 };
    },
  };
  return p;
}

function setup(completion: CompletionProvider, limit?: number, logger?: Logger) {
  const ledger = createMemoryLedger(limit);
  const ai = createAi({
    completion,
    embeddings: createFakeEmbeddings(),
    ledger,
    models: { main: 'main', fast: 'fast' },
    ...(logger ? { logger } : {}),
  });
  return { ai, ledger };
}

describe('createAi', () => {
  it('returns the output and logs the redacted input with token counts', async () => {
    const { ai, ledger } = setup(scripted(() => ({ answer: 'yes' })));
    const result = await ai.complete(ctx, request);
    expect(result).toMatchObject({
      ok: true,
      output: { answer: 'yes' },
      tokensIn: 10,
      tokensOut: 5,
    });
    expect(ledger.calls).toEqual([
      expect.objectContaining({
        workspaceId: WS,
        task: 'screen',
        promptVersion: 'test-v1',
        attempt: 1,
        outcome: 'ok',
        input: { text: 'hello' },
        output: { answer: 'yes' },
        tokensIn: 10,
        tokensOut: 5,
      }),
    ]);
  });

  it('retries once after invalid output, then succeeds', async () => {
    const p = scripted(
      () => {
        throw new AiInvalidOutputError('parse_failed');
      },
      () => ({ answer: 'second time' }),
    );
    const { ai, ledger } = setup(p);
    const result = await ai.complete(ctx, request);
    expect(result).toMatchObject({ ok: true, output: { answer: 'second time' } });
    expect(ledger.calls.map((c) => [c.attempt, c.outcome])).toEqual([
      [1, 'invalid_output'],
      [2, 'ok'],
    ]);
  });

  it('falls back after two failed attempts and never tries a third time', async () => {
    const fail = () => {
      throw new AiRefusedError('cyber');
    };
    const p = scripted(fail, fail, () => ({ answer: 'never' }));
    const { ai } = setup(p);
    expect(await ai.complete(ctx, request)).toEqual({ ok: false, reason: 'refused' });
    expect(p.calls).toBe(2);
  });

  it('throws AiUnavailableError for API failures, so the job step is retried later', async () => {
    const p = scripted(() => {
      throw Object.assign(new Error('overloaded'), { status: 529 });
    });
    const { ai, ledger } = setup(p);
    await expect(ai.complete(ctx, request)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(ledger.calls[0]).toMatchObject({ outcome: 'error', error: 'Error:529' });
  });

  it('skips the call when the workspace is over its monthly budget', async () => {
    const p = scripted(() => ({ answer: 'yes' }));
    const { ai, ledger } = setup(p, 0);
    expect(await ai.complete(ctx, request)).toEqual({ ok: false, reason: 'over_budget' });
    expect(p.calls).toBe(0);
    expect(ledger.calls).toEqual([
      expect.objectContaining({ outcome: 'over_budget', tokensIn: 0 }),
    ]);
  });

  it('warns once when spending crosses 80% and 100% of the budget', async () => {
    const warnings: string[] = [];
    const logger: Logger = { info() {}, error() {}, warn: (m) => warnings.push(m) };
    // Each call costs 15 tokens; the limit is 40.
    const p = scripted(...Array.from({ length: 4 }, () => () => ({ answer: 'ok' })));
    const { ai } = setup(p, 40, logger);
    await ai.complete(ctx, request); // 15
    await ai.complete(ctx, request); // 30
    await ai.complete(ctx, request); // 45: crosses 80% and 100%
    expect(await ai.complete(ctx, request)).toEqual({ ok: false, reason: 'over_budget' });
    expect(warnings.filter((w) => w.startsWith('ai_budget'))).toEqual([
      'ai_budget_warning',
      'ai_budget_exhausted',
    ]);
  });

  it('validates fake output against the schema, like the real provider', async () => {
    const fake = createFakeCompletion({ screen: () => ({ wrong: true }) });
    const { ai } = setup(fake);
    expect(await ai.complete(ctx, request)).toEqual({ ok: false, reason: 'invalid_output' });
  });

  it('embeds through the same budget and log', async () => {
    const { ai, ledger } = setup(scripted());
    const result = await ai.embed(ctx, ['Export fails'], 'document');
    expect(result.ok && result.vectors[0]).toHaveLength(1024);
    expect(ledger.calls[0]).toMatchObject({
      task: 'embed',
      outcome: 'ok',
      input: { texts: ['Export fails'] },
    });
  });
});
