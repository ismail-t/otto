import { LINEAR_LINK_KINDS, LINEAR_STATE_TYPES } from '@otto/types';
import { index, integer, pgTable, text, unique, uuid, vector } from 'drizzle-orm/pg-core';
import {
  EMBEDDING_DIMENSIONS,
  oneOf,
  primaryId,
  sameWorkspaceFk,
  timestamps,
  tstz,
} from './_helpers';
import { submissions } from './submissions';
import { workspaceRef } from './tenancy';

/**
 * Local copy of open Linear issues in the connected workspace, with
 * embeddings. Duplicate detection (A-04) searches these, and the nightly
 * reconciliation job compares against them.
 */
export const linearIssues = pgTable(
  'linear_issues',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    linearIssueId: text('linear_issue_id').notNull(),
    identifier: text('identifier').notNull(),
    teamId: text('team_id').notNull(),
    title: text('title').notNull(),
    descriptionExcerpt: text('description_excerpt'),
    stateType: text('state_type', { enum: LINEAR_STATE_TYPES }).notNull(),
    url: text('url').notNull(),
    customerNeedCount: integer('customer_need_count').notNull().default(0),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text('embedding_model'),
    linearUpdatedAt: tstz('linear_updated_at'),
    syncedAt: tstz('synced_at').notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    unique('linear_issues_workspace_issue_unique').on(t.workspaceId, t.linearIssueId),
    oneOf('linear_issues_state_type_check', t.stateType, LINEAR_STATE_TYPES),
    index('linear_issues_state_idx').on(t.workspaceId, t.stateType),
    index('linear_issues_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

/** A submission's link to a Linear issue (L-02, L-03). */
export const linearLinks = pgTable(
  'linear_links',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    submissionId: uuid('submission_id').notNull(),
    linearIssueId: text('linear_issue_id').notNull(),
    linearIdentifier: text('linear_identifier').notNull(),
    kind: text('kind', { enum: LINEAR_LINK_KINDS }).notNull(),
    /** Customer Request ID when the submission was attached to the issue. */
    customerNeedId: text('customer_need_id'),
    state: text('state', { enum: LINEAR_STATE_TYPES }),
    syncedAt: tstz('synced_at'),
    ...timestamps(),
  },
  (t) => [
    unique('linear_links_submission_issue_unique').on(t.submissionId, t.linearIssueId),
    sameWorkspaceFk(
      'linear_links_submission_fk',
      t.workspaceId,
      t.submissionId,
      submissions,
    ).onDelete('cascade'),
    oneOf('linear_links_kind_check', t.kind, LINEAR_LINK_KINDS),
    oneOf('linear_links_state_check', t.state, LINEAR_STATE_TYPES),
    index('linear_links_issue_idx').on(t.workspaceId, t.linearIssueId),
  ],
);
