import { EMBEDDING_DIMENSIONS } from '@otto/db';
import type { EmbeddingProvider, EmbedResult } from './provider';

export interface VoyageOptions {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class VoyageError extends Error {
  override name = 'VoyageError';
  constructor(readonly status: number) {
    super(`Voyage embeddings request failed with status ${status}`);
  }
}

interface VoyageResponse {
  data: { embedding: number[]; index: number }[];
  model: string;
  usage: { total_tokens: number };
}

/** Voyage embeddings over its REST API, at the dimension the database stores. */
export function createVoyageProvider(options: VoyageOptions): EmbeddingProvider {
  const doFetch = options.fetch ?? fetch;
  return {
    name: 'voyage',
    model: options.model,
    async embed(texts, inputType): Promise<EmbedResult> {
      const res = await doFetch('https://api.voyageai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          input: texts,
          model: options.model,
          input_type: inputType,
          output_dimension: EMBEDDING_DIMENSIONS,
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
      });
      if (!res.ok) throw new VoyageError(res.status);
      const body = (await res.json()) as VoyageResponse;
      const vectors = [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      if (
        vectors.length !== texts.length ||
        vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)
      ) {
        throw new VoyageError(502);
      }
      return { vectors, model: body.model, tokens: body.usage.total_tokens };
    },
  };
}
