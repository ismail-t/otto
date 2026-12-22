import { index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { primaryId, timestamps, tstz } from './_helpers';
import { users } from './tenancy';

/*
 * Dashboard sign-in (Better Auth). These three tables, like `users`, belong to
 * a person, not a tenant, so they carry no workspace_id (approved exception,
 * milestone 5). Column names follow Better Auth's model; the dashboard maps
 * its `session`, `account` and `verification` models onto them.
 */

/** A signed-in browser. IP tracking is off, so `ipAddress` stays empty. */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: tstz('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    ...timestamps(),
  },
  (t) => [index('auth_sessions_user_idx').on(t.userId)],
);

/** How a user signs in (email link now, Google later). Holds no passwords. */
export const authAccounts = pgTable(
  'auth_accounts',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: tstz('access_token_expires_at'),
    refreshTokenExpiresAt: tstz('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    ...timestamps(),
  },
  (t) => [index('auth_accounts_user_idx').on(t.userId)],
);

/** Short-lived email-link tokens, stored hashed. */
export const authVerifications = pgTable(
  'auth_verifications',
  {
    id: primaryId(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    ...timestamps(),
  },
  (t) => [index('auth_verifications_identifier_idx').on(t.identifier)],
);
