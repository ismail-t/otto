/**
 * The AI pipeline (milestone 4): redact → screen → understand → deduplicate →
 * prioritise, then send to Linear (milestone 6), plus friction hotspots to Linear
 * once a day (P-01), as durable Inngest functions. The dashboard serves them at
 * /api/inngest; ingest starts them with `sendSubmissionCreated`.
 */
export { consoleLogger, inlineStep, type Logger, type Step, type WorkerDeps } from './deps';
export { checkDraft, type DraftCheck, draftReport, findKnownIssue } from './followup';
export { type FrictionResult, reportFriction } from './friction';
export {
  createFunctions,
  createInngestClient,
  DEFAULT_LINEAR_SYNC_CRON,
  EVENTS,
  type FunctionOptions,
  findStuckSubmissions,
  type OttoInngest,
  requestLinearSync,
  type SubmissionEventData,
  sendLinearIssuesChanged,
  sendSubmissionCreated,
  sendToLinearNow,
  sendWaiting,
} from './inngest';
export {
  findUnsent,
  type LinearDeps,
  openConnection,
  reconcileWorkspace,
  refreshIssues,
  type SendResult,
  sendToLinear,
  syncWorkspace,
  workspacesForOrg,
} from './linear';
export { loadReport, type SubmissionIds } from './load';
export { dedupeStage, findCandidates, processSubmission, understandStage } from './pipeline';
