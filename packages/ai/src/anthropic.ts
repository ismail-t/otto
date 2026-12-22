import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import {
  AiInvalidOutputError,
  AiRefusedError,
  type CompleteRequest,
  type CompleteResult,
  type CompletionProvider,
  type ContentBlock,
} from './provider';

export interface AnthropicOptions {
  apiKey?: string;
  /** Per request, in milliseconds. The SDK retries 429s and 5xx on its own. */
  timeoutMs?: number;
  /** For tests. */
  fetch?: typeof fetch;
  maxRetries?: number;
}

/**
 * Server-side refusal fallbacks are on for every model that supports them
 * (Sonnet and Opus); Haiku has none. On a refusal the API re-runs the same
 * request on Anthropic's recommended fallback model within the same call.
 */
const supportsFallbacks = (model: string) => !model.includes('haiku');

function toBlocks(content: ContentBlock[]): Anthropic.Beta.BetaContentBlockParam[] {
  return content.map((block) =>
    block.type === 'text'
      ? { type: 'text', text: block.text }
      : {
          type: 'image',
          source: { type: 'base64', media_type: block.mediaType, data: block.base64 },
        },
  );
}

export function createAnthropicProvider(options: AnthropicOptions = {}): CompletionProvider {
  const client = new Anthropic({
    ...(options.apiKey ? { apiKey: options.apiKey } : {}),
    timeout: options.timeoutMs ?? 60_000,
    maxRetries: options.maxRetries ?? 2,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });

  return {
    name: 'anthropic',
    async complete<T>(request: CompleteRequest<T>): Promise<CompleteResult<T>> {
      let message: Awaited<ReturnType<typeof client.beta.messages.parse>>;
      try {
        message = await client.beta.messages.parse({
          model: request.model,
          max_tokens: request.maxTokens,
          system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: toBlocks(request.content) }],
          output_config: {
            format: betaZodOutputFormat(request.schema),
            effort: request.effort,
          },
          ...(supportsFallbacks(request.model)
            ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
            : {}),
        });
      } catch (err) {
        // The SDK throws its own API errors (kept as they are) or a parse error
        // when the text does not match the schema.
        if (err instanceof Anthropic.APIError) throw err;
        throw new AiInvalidOutputError(err instanceof Error ? err.name : 'parse_failed');
      }

      if (message.stop_reason === 'refusal') {
        throw new AiRefusedError(message.stop_details?.category ?? 'refusal');
      }
      if (message.stop_reason === 'max_tokens') throw new AiInvalidOutputError('max_tokens');
      const output = message.parsed_output as T | null;
      if (output == null) throw new AiInvalidOutputError('no_output');

      const u = message.usage;
      return {
        output,
        model: message.model,
        tokensIn:
          u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        tokensOut: u.output_tokens,
      };
    },
  };
}
