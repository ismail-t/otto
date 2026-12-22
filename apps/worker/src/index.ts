/**
 * The AI pipeline (milestone 4): redact → screen → understand → deduplicate →
 * prioritise, as durable Inngest functions. The dashboard serves them at
 * /api/inngest; ingest starts them with `sendSubmissionCreated`.
 */
export { consoleLogger, inlineStep, type Logger, type Step, type WorkerDeps } from './deps';
export {
  createFunctions,
  createInngestClient,
  EVENTS,
  findStuckSubmissions,
  type OttoInngest,
  type SubmissionEventData,
  sendSubmissionCreated,
} from './inngest';
export { loadReport, type SubmissionIds } from './load';
export { dedupeStage, findCandidates, processSubmission, understandStage } from './pipeline';
