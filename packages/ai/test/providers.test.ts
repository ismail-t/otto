import { aiCalls, workspaces } from '@otto/db';
import { seed, seedIds } from '@otto/db/seed';
import { createTestDb } from '@otto/db/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createAnthropicProvider } from '../src/anthropic';
import { createDbLedger } from '../src/ledger';
import { AiInvalidOutputError, AiRefusedError } from '../src/provider';
import { createVoyageProvider, VoyageError } from '../src/voyage';

const schema = z.object({ answer: z.string() });

function anthropicReply(body: Record<string, unknown>) {
  const requests: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) });
    return new Response(
      JSON.stringify({
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-5',
        content: [{ type: 'text', text: '{"answer":"yes"}' }],
        stop_reason: 'end_turn',
        stop_details: null,
        usage: {
          input_tokens: 100,
          output_tokens: 20,
          cache_read_input_tokens: 50,
          cache_creation_input_tokens: 0,
        },
        ...body,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

const req = (model: string) => ({
  task: 'understand' as const,
  model,
  system: 'You turn feedback into tickets.',
  content: [
    { type: 'image' as const, mediaType: 'image/png' as const, base64: 'QUJD' },
    { type: 'text' as const, text: '<report>hi</report>' },
  ],
  schema,
  maxTokens: 1000,
  effort: 'medium' as const,
  input: { secret: 'never sent as such' },
});

describe('Anthropic provider', () => {
  it('asks for structured output with refusal fallbacks, and counts cached tokens as input', async () => {
    const { fetch, requests } = anthropicReply({});
    const p = createAnthropicProvider({ apiKey: 'test', fetch, maxRetries: 0 });
    const result = await p.complete(req('claude-sonnet-5-5'));
    expect(result).toEqual({
      output: { answer: 'yes' },
      model: 'claude-sonnet-5-5',
      tokensIn: 150,
      tokensOut: 20,
    });

    const { body, headers } = requests[0]!;
    expect(body.model).toBe('claude-sonnet-5-5');
    expect(body.fallbacks).toBe('default');
    expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(body.output_config).toMatchObject({ effort: 'medium', format: { type: 'json_schema' } });
    expect(body.system).toEqual([
      {
        type: 'text',
        text: 'You turn feedback into tickets.',
        cache_control: { type: 'ephemeral' },
      },
    ]);
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('input');
    const content = (body.messages as { content: unknown[] }[])[0]!.content;
    expect(content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'QUJD' },
    });
  });

  it('sends no fallbacks for Haiku, which has none', async () => {
    const { fetch, requests } = anthropicReply({ model: 'claude-haiku-5-5' });
    await createAnthropicProvider({ apiKey: 'test', fetch, maxRetries: 0 }).complete(
      req('claude-haiku-5-5'),
    );
    expect(requests[0]!.body).not.toHaveProperty('fallbacks');
  });

  it('turns a refusal into AiRefusedError', async () => {
    const { fetch } = anthropicReply({
      content: [],
      stop_reason: 'refusal',
      stop_details: { type: 'refusal', category: 'cyber', explanation: null },
    });
    const p = createAnthropicProvider({ apiKey: 'test', fetch, maxRetries: 0 });
    await expect(p.complete(req('claude-sonnet-5-5'))).rejects.toBeInstanceOf(AiRefusedError);
  });

  it('turns output that does not match the schema, or a cut-off answer, into AiInvalidOutputError', async () => {
    const bad = anthropicReply({ content: [{ type: 'text', text: '{"answer":42}' }] });
    await expect(
      createAnthropicProvider({ apiKey: 'test', fetch: bad.fetch, maxRetries: 0 }).complete(
        req('claude-sonnet-5-5'),
      ),
    ).rejects.toBeInstanceOf(AiInvalidOutputError);
    const cut = anthropicReply({
      stop_reason: 'max_tokens',
      content: [{ type: 'text', text: '{"ans' }],
    });
    await expect(
      createAnthropicProvider({ apiKey: 'test', fetch: cut.fetch, maxRetries: 0 }).complete(
        req('claude-sonnet-5-5'),
      ),
    ).rejects.toBeInstanceOf(AiInvalidOutputError);
  });
});

describe('Voyage provider', () => {
  it('asks for 1024 dimensions and returns vectors in input order', async () => {
    let sent: Record<string, unknown> = {};
    const fetch = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      const v = (x: number) => new Array(1024).fill(x);
      return new Response(
        JSON.stringify({
          data: [
            { embedding: v(2), index: 1 },
            { embedding: v(1), index: 0 },
          ],
          model: 'voyage-4',
          usage: { total_tokens: 12 },
        }),
      );
    }) as unknown as typeof globalThis.fetch;
    const p = createVoyageProvider({ apiKey: 'k', model: 'voyage-4', fetch });
    const r = await p.embed(['a', 'b'], 'document');
    expect(sent).toMatchObject({
      model: 'voyage-4',
      input_type: 'document',
      output_dimension: 1024,
    });
    expect(r.vectors.map((v) => v[0])).toEqual([1, 2]);
    expect(r.tokens).toBe(12);
  });

  it('throws VoyageError on a failed request', async () => {
    const fetch = (async () =>
      new Response('nope', { status: 429 })) as unknown as typeof globalThis.fetch;
    await expect(
      createVoyageProvider({ apiKey: 'k', model: 'voyage-4', fetch }).embed(['a'], 'query'),
    ).rejects.toBeInstanceOf(VoyageError);
  });
});

describe('database ledger', () => {
  it('sums this month’s tokens for one workspace only, against its budget', async () => {
    const t = await createTestDb();
    await seed(t.db);
    await t.db
      .update(workspaces)
      .set({ aiMonthlyTokenBudget: 1000 })
      .where(eq(workspaces.id, seedIds.aux));
    const now = new Date('2026-12-21T12:00:00Z');
    const ledger = createDbLedger(t.db, () => now);
    const base = {
      task: 'screen' as const,
      model: 'm',
      promptVersion: 'v',
      attempt: 1 as const,
      outcome: 'ok' as const,
    };

    await ledger.record({
      ...base,
      workspaceId: seedIds.aux,
      tokensIn: 100,
      tokensOut: 20,
      input: { text: '[email]' },
    });
    await ledger.record({ ...base, workspaceId: seedIds.demo, tokensIn: 999, tokensOut: 0 });
    await t.db.insert(aiCalls).values({
      ...base,
      workspaceId: seedIds.aux,
      tokensIn: 500,
      tokensOut: 0,
      createdAt: new Date('2026-11-30T23:59:00Z'), // last month
    });

    expect(await ledger.budget(seedIds.aux)).toEqual({ used: 120, limit: 1000 });
    const [row] = await t.db.select().from(aiCalls).where(eq(aiCalls.tokensIn, 100));
    expect(row?.input).toEqual({ text: '[email]' });
    await t.close();
  });
});
