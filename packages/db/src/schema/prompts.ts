import {
  FRICTION_KINDS,
  type FrictionKind,
  PROMPT_OUTCOMES,
  PROMPT_RULE_KINDS,
  type PromptConditions,
} from '@otto/types';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { oneOf, primaryId, sameWorkspaceFk, timestamps, tstz } from './_helpers';
import { reporters } from './reporters';
import { projects, workspaceRef } from './tenancy';

/** P-05. Archive rules instead of deleting them, so prompt history stays intact. */
export const promptRules = pgTable(
  'prompt_rules',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    projectId: uuid('project_id').notNull(),
    name: text('name').notNull(),
    kind: text('kind', { enum: PROMPT_RULE_KINDS }).notNull(),
    conditions: jsonb('conditions').$type<PromptConditions>().notNull().default({}),
    question: text('question').notNull(),
    sampleRate: real('sample_rate').notNull().default(1),
    delayMs: integer('delay_ms').notNull().default(0),
    active: boolean('active').notNull().default(true),
    archivedAt: tstz('archived_at'),
    ...timestamps(),
  },
  (t) => [
    unique('prompt_rules_workspace_id_id_unique').on(t.workspaceId, t.id),
    sameWorkspaceFk('prompt_rules_project_fk', t.workspaceId, t.projectId, projects).onDelete(
      'cascade',
    ),
    oneOf('prompt_rules_kind_check', t.kind, PROMPT_RULE_KINDS),
    check('prompt_rules_sample_rate_check', sql`${t.sampleRate} >= 0 and ${t.sampleRate} <= 1`),
    check('prompt_rules_delay_check', sql`${t.delayMs} >= 0`),
  ],
);

/** A proactive prompt that was shown, and what the user did with it (P-06). */
export const promptEvents = pgTable(
  'prompt_events',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    projectId: uuid('project_id').notNull(),
    ruleId: uuid('rule_id'),
    reporterId: uuid('reporter_id'),
    anonymousId: text('anonymous_id'),
    url: text('url').notNull(),
    frictionKind: text('friction_kind', { enum: FRICTION_KINDS }).$type<FrictionKind>(),
    shownAt: tstz('shown_at').notNull().defaultNow(),
    outcome: text('outcome', { enum: PROMPT_OUTCOMES }),
    outcomeAt: tstz('outcome_at'),
    ...timestamps(),
  },
  (t) => [
    unique('prompt_events_workspace_id_id_unique').on(t.workspaceId, t.id),
    sameWorkspaceFk('prompt_events_project_fk', t.workspaceId, t.projectId, projects).onDelete(
      'cascade',
    ),
    sameWorkspaceFk('prompt_events_rule_fk', t.workspaceId, t.ruleId, promptRules),
    sameWorkspaceFk('prompt_events_reporter_fk', t.workspaceId, t.reporterId, reporters).onDelete(
      'cascade',
    ),
    oneOf('prompt_events_outcome_check', t.outcome, PROMPT_OUTCOMES),
    oneOf('prompt_events_friction_kind_check', t.frictionKind, FRICTION_KINDS),
    index('prompt_events_reporter_shown_idx').on(t.reporterId, t.shownAt),
    index('prompt_events_anonymous_shown_idx').on(t.projectId, t.anonymousId, t.shownAt),
  ],
);

/**
 * Friction hotspots by page and element, logged even when no prompt shows.
 * One row per (project, kind, url, selector, error, day), upserted with a
 * running count. The worker turns busy ones into Linear issues.
 */
export const frictionSignals = pgTable(
  'friction_signals',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind', { enum: FRICTION_KINDS }).notNull(),
    /** Normalised URL path, query stripped. */
    url: text('url').notNull(),
    /** Empty string when the signal is not tied to an element. */
    selector: text('selector').notNull().default(''),
    /** Repeated errors: the redacted message. Empty string otherwise. */
    error: text('error').notNull().default(''),
    /** UTC day the signals were seen. */
    day: date('day').notNull().default(sql`current_date`),
    count: integer('count').notNull().default(1),
    firstSeenAt: tstz('first_seen_at').notNull().defaultNow(),
    lastSeenAt: tstz('last_seen_at').notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    unique('friction_signals_key_unique').on(
      t.projectId,
      t.kind,
      t.url,
      t.selector,
      t.error,
      t.day,
    ),
    index('friction_signals_project_day_idx').on(t.projectId, t.day),
    sameWorkspaceFk('friction_signals_project_fk', t.workspaceId, t.projectId, projects).onDelete(
      'cascade',
    ),
    oneOf('friction_signals_kind_check', t.kind, FRICTION_KINDS),
    check('friction_signals_count_check', sql`${t.count} > 0`),
  ],
);

/**
 * P-01 → Linear: the Linear issue for one hotspot (project, kind, page,
 * element, error). `generation` goes up when the problem comes back after its
 * issue was closed: the new issue is linked to the old one.
 */
export const frictionIssues = pgTable(
  'friction_issues',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind', { enum: FRICTION_KINDS }).notNull(),
    url: text('url').notNull(),
    selector: text('selector').notNull().default(''),
    error: text('error').notNull().default(''),
    generation: integer('generation').notNull().default(1),
    linearIssueId: text('linear_issue_id').notNull(),
    linearIdentifier: text('linear_identifier').notNull(),
    /** Signals in the week counted when the issue was made or last commented on. */
    lastCount: integer('last_count').notNull(),
    lastReportedAt: tstz('last_reported_at').notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    unique('friction_issues_workspace_id_id_unique').on(t.workspaceId, t.id),
    unique('friction_issues_key_unique').on(t.projectId, t.kind, t.url, t.selector, t.error),
    sameWorkspaceFk('friction_issues_project_fk', t.workspaceId, t.projectId, projects).onDelete(
      'cascade',
    ),
    oneOf('friction_issues_kind_check', t.kind, FRICTION_KINDS),
  ],
);
