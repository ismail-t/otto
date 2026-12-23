/**
 * Every model call in Otto goes through this package (CLAUDE.md rules):
 * schema-validated output, one retry then a fallback, a redacted call log and
 * a per-workspace monthly token budget. Inputs must already be redacted, and
 * never include the reporter's identity.
 */
export { createAnthropicProvider } from './anthropic';
export { type AiConfig, createAiFromConfig, readAiConfig } from './config';
export { createFakeCompletion, createFakeEmbeddings, fakeVector } from './fake';
export { type AiCallRecord, type AiLedger, createDbLedger, createMemoryLedger } from './ledger';
export { computePriority, type PriorityInput } from './priority';
export {
  AiInvalidOutputError,
  AiRefusedError,
  type CompletionProvider,
  type EmbeddingProvider,
  type ImageMediaType,
} from './provider';
export { loggableReport, type ReportInput, renderReport } from './report';
export {
  type Ai,
  type AiOutcome,
  AiUnavailableError,
  type CallContext,
  createAi,
  type Logger,
  silentLogger,
} from './runner';
export {
  type Candidate,
  type CandidateKind,
  confirmKnownIssue,
  DEFAULT_THRESHOLDS,
  type DuplicateResult,
  decideDuplicate,
  embeddingText,
  type JudgedCandidate,
  judgeCandidates,
  type Thresholds,
  thresholdsFrom,
} from './tasks/dedupe';
export {
  cleanAsk,
  FOLLOWUP_PROMPT_VERSION,
  type FollowupInput,
  type FollowupResult,
  followupQuestions,
} from './tasks/followup';
export { type ScreenResult, screen, screenByRules } from './tasks/screen';
export {
  checkSteps,
  normalizeUnderstanding,
  reporterWords,
  shortenTitle,
  UNDERSTAND_PROMPT_VERSION,
  type Understanding,
  type UnderstandResult,
  understand,
} from './tasks/understand';
export { createVoyageProvider } from './voyage';
