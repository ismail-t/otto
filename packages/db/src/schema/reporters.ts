import type { Traits } from '@otto/types';
import { sql } from 'drizzle-orm';
import { check, integer, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { primaryId, sameWorkspaceFk, timestamps, tstz } from './_helpers';
import { projects, workspaceRef } from './tenancy';

/**
 * A customer account of the host product, from `identify(user, account)`
 * (C-08). Named host_accounts so it never collides with auth tables.
 * Maps to a Linear Customer (L-05).
 */
export const hostAccounts = pgTable(
  'host_accounts',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    projectId: uuid('project_id').notNull(),
    externalId: text('external_id').notNull(),
    name: text('name'),
    plan: text('plan'),
    mrrCents: integer('mrr_cents'),
    currency: text('currency').notNull().default('USD'),
    traits: jsonb('traits').$type<Traits>().notNull().default({}),
    linearCustomerId: text('linear_customer_id'),
    ...timestamps(),
  },
  (t) => [
    unique('host_accounts_workspace_id_id_unique').on(t.workspaceId, t.id),
    unique('host_accounts_project_external_unique').on(t.projectId, t.externalId),
    sameWorkspaceFk('host_accounts_project_fk', t.workspaceId, t.projectId, projects).onDelete(
      'cascade',
    ),
    check('host_accounts_mrr_check', sql`${t.mrrCents} >= 0`),
  ],
);

/**
 * The end user who gave feedback (W-09). Identified through `identify()`
 * (external_id) or anonymous (anonymous_id, a first-party ID the widget keeps
 * in localStorage). Deleting a reporter deletes their submissions (GDPR, POPIA).
 */
export const reporters = pgTable(
  'reporters',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    projectId: uuid('project_id').notNull(),
    externalId: text('external_id'),
    anonymousId: text('anonymous_id'),
    email: text('email'),
    name: text('name'),
    traits: jsonb('traits').$type<Traits>().notNull().default({}),
    hostAccountId: uuid('host_account_id'),
    signedUpAt: tstz('signed_up_at'),
    lastSeenAt: tstz('last_seen_at'),
    ...timestamps(),
  },
  (t) => [
    unique('reporters_workspace_id_id_unique').on(t.workspaceId, t.id),
    unique('reporters_project_external_unique').on(t.projectId, t.externalId),
    unique('reporters_project_anonymous_unique').on(t.projectId, t.anonymousId),
    sameWorkspaceFk('reporters_project_fk', t.workspaceId, t.projectId, projects).onDelete(
      'cascade',
    ),
    sameWorkspaceFk('reporters_host_account_fk', t.workspaceId, t.hostAccountId, hostAccounts),
    check(
      'reporters_identity_check',
      sql`${t.externalId} is not null or ${t.anonymousId} is not null`,
    ),
  ],
);
