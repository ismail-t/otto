import {
  consoleLogger,
  createIngestApp,
  createPostgresRateLimiter,
  type IngestApp,
  readIngestConfig,
} from '@otto/ingest';
import { checkDraft, sendSubmissionCreated } from '@otto/worker';
import { getRuntime } from './runtime';

const cache = globalThis as typeof globalThis & { __ottoIngest?: IngestApp };

/** How long a submission request waits for Inngest. The sweep catches any miss. */
const SEND_TIMEOUT_MS = 1_500;

export function getIngestApp(): IngestApp {
  if (cache.__ottoIngest) return cache.__ottoIngest;

  const { db, storage, inngest, deps } = getRuntime();
  cache.__ottoIngest = createIngestApp({
    db,
    storage,
    limiter: createPostgresRateLimiter(db, {
      onError: (err) => consoleLogger.error('rate_limiter_failed', { detail: String(err) }),
    }),
    config: readIngestConfig(process.env),
    // Starts the AI pipeline. If Inngest is slow or down, the report is
    // already saved and the five-minute sweep sends the event later.
    onSubmissionCreated: (event) =>
      Promise.race([
        sendSubmissionCreated(inngest, event),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('inngest_send_timeout')), SEND_TIMEOUT_MS),
        ),
      ]),
    // P-07 and "Others reported this too", when the person presses Send.
    followup: ({ workspaceId, projectId, draft }) =>
      checkDraft({ ai: deps.ai, db }, { workspaceId, projectId, draft }),
  });
  return cache.__ottoIngest;
}
