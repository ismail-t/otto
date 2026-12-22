import { AI_CALL_OUTCOMES, AI_TASKS } from '@otto/types';
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { oneOf, primaryId, sameWorkspaceFk, tstz } from './_helpers';
import { submissions } from './submissions';
import { workspaceRef } from './tenancy';

/**
 * One attempt at a model call, made through `packages/ai`. Two jobs:
 *
 * - The token ledger: the monthly budget check sums `tokens_in + tokens_out`
 *   for the workspace.
 * - The debugging log the AI guardrails ask for. `input` and `output` hold
 *   only redacted data, are kept here under the workspace's retention rules,
 *   and are deleted with the report. They are never written to stdout logs.
 */
export const aiCalls = pgTable(
  'ai_calls',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    /** Null for calls not about one report (for example a Linear issue embedding). */
    submissionId: uuid('submission_id'),
    task: text('task', { enum: AI_TASKS }).notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    /** 1 for the first attempt, 2 for the single retry. */
    attempt: integer('attempt').notNull().default(1),
    outcome: text('outcome', { enum: AI_CALL_OUTCOMES }).notNull(),
    /** Error class or code only, never content. */
    error: text('error'),
    input: jsonb('input'),
    output: jsonb('output'),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    latencyMs: integer('latency_ms'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    sameWorkspaceFk('ai_calls_submission_fk', t.workspaceId, t.submissionId, submissions).onDelete(
      'cascade',
    ),
    oneOf('ai_calls_task_check', t.task, AI_TASKS),
    oneOf('ai_calls_outcome_check', t.outcome, AI_CALL_OUTCOMES),
    check('ai_calls_attempt_check', sql`${t.attempt} between 1 and 2`),
    index('ai_calls_workspace_created_idx').on(t.workspaceId, t.createdAt),
    index('ai_calls_submission_idx').on(t.submissionId),
  ],
);
