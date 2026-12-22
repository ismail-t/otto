import { createAnthropicProvider } from './anthropic';
import { createFakeCompletion, createFakeEmbeddings } from './fake';
import type { AiLedger } from './ledger';
import { type Ai, createAi, type Logger } from './runner';
import { createVoyageProvider } from './voyage';

export interface AiConfig {
  completion: 'anthropic' | 'fake';
  embeddings: 'voyage' | 'fake';
  mainModel: string;
  fastModel: string;
  embeddingModel: string;
  anthropicApiKey?: string | undefined;
  embeddingsApiKey?: string | undefined;
}

type Env = Record<string, string | undefined>;

/**
 * Reads the AI settings. Without keys, the fake providers are used so local
 * dev and tests work offline; set AI_PROVIDER=anthropic to use credentials
 * from `ant auth login` instead of ANTHROPIC_API_KEY.
 */
export function readAiConfig(env: Env): AiConfig {
  const completion =
    env.AI_PROVIDER === 'fake'
      ? 'fake'
      : env.AI_PROVIDER === 'anthropic' || env.ANTHROPIC_API_KEY
        ? 'anthropic'
        : 'fake';
  const embeddings =
    env.EMBEDDINGS_PROVIDER === 'fake' || !env.EMBEDDINGS_API_KEY ? 'fake' : 'voyage';
  return {
    completion,
    embeddings,
    mainModel: env.AI_MODEL_MAIN || 'claude-sonnet-5-5',
    fastModel: env.AI_MODEL_FAST || 'claude-haiku-5-5',
    embeddingModel: env.EMBEDDINGS_MODEL || 'voyage-4',
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    embeddingsApiKey: env.EMBEDDINGS_API_KEY || undefined,
  };
}

export function createAiFromConfig(config: AiConfig, ledger: AiLedger, logger?: Logger): Ai {
  if (config.completion === 'fake' || config.embeddings === 'fake') {
    logger?.warn('ai_fake_provider', {
      completion: config.completion,
      embeddings: config.embeddings,
      hint: 'Set ANTHROPIC_API_KEY and EMBEDDINGS_API_KEY in .env.local for real AI results',
    });
  }
  return createAi({
    completion:
      config.completion === 'anthropic'
        ? createAnthropicProvider({ apiKey: config.anthropicApiKey })
        : createFakeCompletion(),
    embeddings:
      config.embeddings === 'voyage' && config.embeddingsApiKey
        ? createVoyageProvider({ apiKey: config.embeddingsApiKey, model: config.embeddingModel })
        : createFakeEmbeddings(),
    ledger,
    models: { main: config.mainModel, fast: config.fastModel },
    ...(logger ? { logger } : {}),
  });
}
