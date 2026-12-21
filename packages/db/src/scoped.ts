import { and, eq, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

/**
 * WHERE clause scoped to one workspace. Every query on a workspace-scoped
 * table should go through this, so forgetting the tenant filter is hard.
 *
 * @example
 * db.select().from(submissions)
 *   .where(inWorkspace(submissions, workspaceId, eq(submissions.status, 'new')))
 */
export function inWorkspace(
  table: { workspaceId: PgColumn },
  workspaceId: string,
  ...conditions: (SQL | undefined)[]
): SQL {
  return and(eq(table.workspaceId, workspaceId), ...conditions) as SQL;
}
