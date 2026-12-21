import { index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { tstz } from './_helpers';

/**
 * Fixed-window rate limit counters for the ingest API.
 *
 * The one infrastructure table without workspace_id (approved exception):
 * limits per IP are not tied to any workspace. It holds no tenant data, only
 * hashed IPs and project IDs inside `key`. Rows older than a day are pruned.
 */
export const rateLimits = pgTable(
  'rate_limits',
  {
    /** For example `ip:{sha256}` or `project:{uuid}`. */
    key: text('key').notNull(),
    windowStart: tstz('window_start').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'rate_limits_pk', columns: [t.key, t.windowStart] }),
    index('rate_limits_window_idx').on(t.windowStart),
  ],
);
