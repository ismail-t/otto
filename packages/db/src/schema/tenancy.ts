import {
  type Branding,
  DEFAULT_PROMPT_SETTINGS,
  LINEAR_CONNECTION_STATUSES,
  MEMBER_ROLES,
  type PrivacyMasks,
  type PromptSettings,
  type WorkspaceSettings,
} from '@otto/types';
import { sql } from 'drizzle-orm';
import { boolean, integer, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { oneOf, primaryId, timestamps, tstz } from './_helpers';

/**
 * A tenant. For AUX, one workspace per client: each client has its own Linear
 * workspace, and its sites and apps are projects.
 */
export const workspaces = pgTable('workspaces', {
  id: primaryId(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  /** Data region the workspace's data lives in. Set from DATA_REGION on create. */
  region: text('region').notNull(),
  /** Default 12 months (GDPR, POPIA). */
  retentionDays: integer('retention_days').notNull().default(365),
  aiMonthlyTokenBudget: integer('ai_monthly_token_budget').notNull().default(5_000_000),
  settings: jsonb('settings').$type<WorkspaceSettings>().notNull().default({}),
  ...timestamps(),
});

/** Every workspace-scoped table references its workspace through this column. */
export const workspaceRef = () =>
  uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' });

/**
 * Dashboard users (AUX team). No workspace_id: a person is not a tenant. For
 * now every signed-in AUX user sees every workspace; `members` is kept for
 * roles later (D-06). This is Better Auth's `user` model (see `./auth`).
 */
export const users = pgTable('users', {
  id: primaryId(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  image: text('image'),
  emailVerified: boolean('email_verified').notNull().default(false),
  ...timestamps(),
});

/** D-06 */
export const members = pgTable(
  'members',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: MEMBER_ROLES }).notNull().default('member'),
    ...timestamps(),
  },
  (t) => [
    unique('members_workspace_user_unique').on(t.workspaceId, t.userId),
    oneOf('members_role_check', t.role, MEMBER_ROLES),
  ],
);

/** A site or app that embeds the widget. */
export const projects = pgTable(
  'projects',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    name: text('name').notNull(),
    /** Public key in the install snippet. Only allows submitting (W-01). */
    publicKey: text('public_key').notNull().unique(),
    /** Origins allowed to submit, e.g. `https://app.example.com`. */
    allowedDomains: text('allowed_domains').array().notNull().default(sql`'{}'::text[]`),
    branding: jsonb('branding').$type<Branding>().notNull().default({}),
    privacyMasks: jsonb('privacy_masks').$type<PrivacyMasks>().notNull().default({ selectors: [] }),
    promptSettings: jsonb('prompt_settings')
      .$type<PromptSettings>()
      .notNull()
      .default(DEFAULT_PROMPT_SETTINGS),
    /** Default Linear team for new issues (L-01). */
    linearTeamId: text('linear_team_id'),
    /** Workflow state for new issues. Null means the team's Triage. */
    linearTargetStateId: text('linear_target_state_id'),
    archivedAt: tstz('archived_at'),
    ...timestamps(),
  },
  (t) => [unique('projects_workspace_id_id_unique').on(t.workspaceId, t.id)],
);

/** One Linear OAuth connection per workspace (L-01). Tokens are encrypted at rest. */
export const linearConnections = pgTable(
  'linear_connections',
  {
    id: primaryId(),
    workspaceId: workspaceRef().unique(),
    linearOrgId: text('linear_org_id').notNull(),
    linearOrgName: text('linear_org_name'),
    /** For links to the organization, for example https://linear.app/<url_key>. */
    linearOrgUrlKey: text('linear_org_url_key'),
    accessTokenEnc: text('access_token_enc').notNull(),
    refreshTokenEnc: text('refresh_token_enc'),
    tokenExpiresAt: tstz('token_expires_at'),
    scopes: text('scopes').array().notNull().default(sql`'{}'::text[]`),
    webhookId: text('webhook_id'),
    /**
     * Whether this Linear plan takes Customer Requests (L-03). Null until the
     * first merge tries one; false means merges become comments instead.
     */
    customerRequests: boolean('customer_requests'),
    /** Issues changed after this time are fetched by the next sync. */
    lastSyncedAt: tstz('last_synced_at'),
    /** Error code from the last failed call (for example auth_failed), shown in Settings. */
    lastError: text('last_error'),
    status: text('status', { enum: LINEAR_CONNECTION_STATUSES }).notNull().default('active'),
    connectedByUserId: uuid('connected_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  (t) => [oneOf('linear_connections_status_check', t.status, LINEAR_CONNECTION_STATUSES)],
);
