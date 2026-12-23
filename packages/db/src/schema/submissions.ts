import {
  ACTOR_TYPES,
  type Annotation,
  type AttachmentRef,
  type ConsoleEntry,
  DUPLICATE_DECISIONS,
  DUPLICATE_VERDICTS,
  type ElementInfo,
  type EnvInfo,
  FEEDBACK_TYPES,
  type Followup,
  type NetworkEntry,
  type ReproStep,
  SCREEN_REASONS,
  SENTIMENTS,
  SEVERITIES,
  SUBMISSION_SOURCES,
  SUBMISSION_STATUSES,
  type TrailAction,
  type Traits,
  TYPE_SOURCES,
} from '@otto/types';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import {
  EMBEDDING_DIMENSIONS,
  oneOf,
  primaryId,
  sameWorkspaceFk,
  timestamps,
  tstz,
} from './_helpers';
import { promptEvents } from './prompts';
import { reporters } from './reporters';
import { projects, users, workspaceRef } from './tenancy';

/**
 * One piece of feedback. `text` is always the redacted text: regex redaction
 * runs inside the ingest request, so unredacted text is never stored.
 */
export const submissions = pgTable(
  'submissions',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    projectId: uuid('project_id').notNull(),
    reporterId: uuid('reporter_id'),
    /** Short reference shown to the reporter, e.g. OT-4F7K2M (N-03). */
    ref: text('ref').notNull(),
    /** Widget-generated ID that makes retries idempotent. */
    clientId: text('client_id'),
    /** Null until the reporter picks one or the AI infers it (W-06). */
    type: text('type', { enum: FEEDBACK_TYPES }),
    typeSource: text('type_source', { enum: TYPE_SOURCES }),
    text: text('text').notNull(),
    /** Text in the workspace language when the original is in another (A-08). */
    translatedText: text('translated_text'),
    /** BCP 47 language of `text`. */
    language: text('language'),
    status: text('status', { enum: SUBMISSION_STATUSES }).notNull().default('new'),
    source: text('source', { enum: SUBMISSION_SOURCES }).notNull().default('manual'),
    promptEventId: uuid('prompt_event_id'),
    url: text('url').notNull(),
    /** P-07 follow-up questions and answers. */
    followups: jsonb('followups').$type<Followup[]>().notNull().default([]),
    /*
     * "Others reported this too": the issue offered (Otto's linear_issues.id)
     * and whether the person said it was the same. No foreign key, like
     * duplicate_of_submission_id: the issue copy can be removed without
     * touching feedback; the worker treats a missing issue as no answer.
     */
    knownIssueId: uuid('known_issue_id'),
    knownIssueSame: boolean('known_issue_same'),
    /** Linear priority, 0 (none) to 4 (low). */
    priority: integer('priority'),
    /** Why screening ignored this report (A-06). Set with status `ignored`. */
    screenReason: text('screen_reason', { enum: SCREEN_REASONS }),
    /**
     * The AI could not process this report (invalid output twice, or the
     * workspace is over its token budget). It still goes to Linear, labelled
     * "needs triage", with the reporter's own words.
     */
    needsTriage: boolean('needs_triage').notNull().default(false),
    processedAt: tstz('processed_at'),
    ...timestamps(),
  },
  (t) => [
    unique('submissions_workspace_id_id_unique').on(t.workspaceId, t.id),
    unique('submissions_workspace_ref_unique').on(t.workspaceId, t.ref),
    unique('submissions_project_client_unique').on(t.projectId, t.clientId),
    sameWorkspaceFk('submissions_project_fk', t.workspaceId, t.projectId, projects).onDelete(
      'cascade',
    ),
    sameWorkspaceFk('submissions_reporter_fk', t.workspaceId, t.reporterId, reporters).onDelete(
      'cascade',
    ),
    sameWorkspaceFk('submissions_prompt_event_fk', t.workspaceId, t.promptEventId, promptEvents),
    oneOf('submissions_type_check', t.type, FEEDBACK_TYPES),
    oneOf('submissions_type_source_check', t.typeSource, TYPE_SOURCES),
    oneOf('submissions_status_check', t.status, SUBMISSION_STATUSES),
    oneOf('submissions_source_check', t.source, SUBMISSION_SOURCES),
    oneOf('submissions_screen_reason_check', t.screenReason, SCREEN_REASONS),
    check('submissions_priority_check', sql`${t.priority} between 0 and 4`),
    index('submissions_inbox_idx').on(t.workspaceId, t.status, t.createdAt.desc()),
    index('submissions_project_created_idx').on(t.projectId, t.createdAt.desc()),
    index('submissions_reporter_idx').on(t.reporterId),
  ],
);

/**
 * Captured context for a submission, one-to-one. Kept apart from submissions
 * so inbox queries never load these large blobs. File columns hold storage
 * object keys, never signed URLs (those expire).
 */
export const evidence = pgTable(
  'evidence',
  {
    submissionId: uuid('submission_id').primaryKey(),
    workspaceId: workspaceRef(),
    screenshotKey: text('screenshot_key'),
    annotations: jsonb('annotations').$type<Annotation[]>().notNull().default([]),
    element: jsonb('element').$type<ElementInfo>(),
    console: jsonb('console').$type<ConsoleEntry[]>().notNull().default([]),
    network: jsonb('network').$type<NetworkEntry[]>().notNull().default([]),
    trail: jsonb('trail').$type<TrailAction[]>().notNull().default([]),
    env: jsonb('env').$type<EnvInfo>(),
    /** Host-supplied `setContext()` values, redacted. */
    context: jsonb('context').$type<Traits>(),
    voiceKey: text('voice_key'),
    transcript: text('transcript'),
    attachments: jsonb('attachments').$type<AttachmentRef[]>().notNull().default([]),
    ...timestamps(),
  },
  (t) => [
    sameWorkspaceFk('evidence_submission_fk', t.workspaceId, t.submissionId, submissions).onDelete(
      'cascade',
    ),
  ],
);

/**
 * Output of the "understand" stage (A-01 to A-03). One row per run: follow-up
 * answers and prompt changes re-run the stage, and the latest is `is_current`.
 */
export const aiResults = pgTable(
  'ai_results',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    submissionId: uuid('submission_id').notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    isCurrent: boolean('is_current').notNull().default(true),
    title: text('title'),
    summary: text('summary'),
    reproSteps: jsonb('repro_steps').$type<ReproStep[]>().notNull().default([]),
    expected: text('expected'),
    actual: text('actual'),
    type: text('type', { enum: FEEDBACK_TYPES }),
    severity: text('severity', { enum: SEVERITIES }),
    severityReasons: text('severity_reasons'),
    area: text('area'),
    sentiment: text('sentiment', { enum: SENTIMENTS }),
    language: text('language'),
    actionability: real('actionability'),
    /**
     * A short, neutral description of the problem that other people using the
     * product may see ("Others reported this too"): no names, numbers or details.
     */
    publicTitle: text('public_title'),
    missingInfo: jsonb('missing_info').$type<string[]>().notNull().default([]),
    /** Full validated model output, for debugging. Built from redacted input only. */
    raw: jsonb('raw'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    /** Embedding of title plus summary, for duplicate detection (A-04). */
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text('embedding_model'),
    /** Hash of the embedded text and model, so an unchanged text is not embedded twice. */
    embeddingHash: text('embedding_hash'),
    /*
     * Duplicate detection (A-04). The closest match is either another report
     * or a synced Linear issue (Linear's own issue ID). The report pointer has
     * no foreign key on purpose: deleting a reporter's data (GDPR, POPIA) must
     * not be blocked by, or cascade into, someone else's report. Readers treat
     * a missing target as no match.
     */
    duplicateOfSubmissionId: uuid('duplicate_of_submission_id'),
    duplicateOfLinearIssueId: text('duplicate_of_linear_issue_id'),
    similarity: real('similarity'),
    duplicateVerdict: text('duplicate_verdict', { enum: DUPLICATE_VERDICTS }),
    duplicateDecision: text('duplicate_decision', { enum: DUPLICATE_DECISIONS }),
    ...timestamps(),
  },
  (t) => [
    sameWorkspaceFk(
      'ai_results_submission_fk',
      t.workspaceId,
      t.submissionId,
      submissions,
    ).onDelete('cascade'),
    oneOf('ai_results_type_check', t.type, FEEDBACK_TYPES),
    oneOf('ai_results_severity_check', t.severity, SEVERITIES),
    oneOf('ai_results_sentiment_check', t.sentiment, SENTIMENTS),
    check('ai_results_actionability_check', sql`${t.actionability} between 0 and 1`),
    oneOf('ai_results_duplicate_verdict_check', t.duplicateVerdict, DUPLICATE_VERDICTS),
    oneOf('ai_results_duplicate_decision_check', t.duplicateDecision, DUPLICATE_DECISIONS),
    index('ai_results_duplicate_of_idx').on(t.workspaceId, t.duplicateOfSubmissionId),
    uniqueIndex('ai_results_one_current_idx').on(t.submissionId).where(sql`${t.isCurrent}`),
    index('ai_results_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

/** Edit history shown on the submission detail page (D-02). */
export const submissionEvents = pgTable(
  'submission_events',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    submissionId: uuid('submission_id').notNull(),
    actorType: text('actor_type', { enum: ACTOR_TYPES }).notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** For example status_changed, ai_result, linear_linked, edited. */
    kind: text('kind').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    sameWorkspaceFk(
      'submission_events_submission_fk',
      t.workspaceId,
      t.submissionId,
      submissions,
    ).onDelete('cascade'),
    oneOf('submission_events_actor_type_check', t.actorType, ACTOR_TYPES),
    index('submission_events_submission_idx').on(t.submissionId, t.createdAt),
  ],
);
