import type { AiTask } from '@otto/types';
import type { z } from 'zod';

/**
 * What a model provider must do. `packages/ai` has three: Anthropic (Claude),
 * Voyage (embeddings) and a deterministic fake for tests and keyless dev.
 * Everything passed in here is already redacted.
 */

export type Effort = 'low' | 'medium' | 'high';

export type ContentBlock =
  { type: 'text'; text: string } | { type: 'image'; mediaType: ImageMediaType; base64: string };

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp';

export interface CompleteRequest<T> {
  task: AiTask;
  model: string;
  /** Stable instructions. Kept identical between calls so the prompt cache can hit. */
  system: string;
  content: ContentBlock[];
  schema: z.ZodType<T>;
  maxTokens: number;
  effort: Effort;
  /** The redacted, structured input, for the call log and the fake provider. */
  input?: unknown;
}

export interface Usage {
  tokensIn: number;
  tokensOut: number;
}

export interface CompleteResult<T> extends Usage {
  output: T;
  /** The model that answered (differs from the request when a fallback ran). */
  model: string;
}

export interface EmbedResult {
  vectors: number[][];
  model: string;
  tokens: number;
}

export interface CompletionProvider {
  readonly name: string;
  complete<T>(request: CompleteRequest<T>): Promise<CompleteResult<T>>;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  /** `document` for stored items, `query` for the item being searched with. */
  embed(texts: string[], inputType: 'document' | 'query'): Promise<EmbedResult>;
}

/** The model's answer did not match the schema, or it ran out of tokens. */
export class AiInvalidOutputError extends Error {
  override name = 'AiInvalidOutputError';
}

/** The model declined (stop reason `refusal`), after any server-side fallback. */
export class AiRefusedError extends Error {
  override name = 'AiRefusedError';
}
