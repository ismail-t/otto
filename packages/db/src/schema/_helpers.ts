import { sql } from 'drizzle-orm';
import { check, foreignKey, type PgColumn, timestamp, uuid } from 'drizzle-orm/pg-core';
import { uuidv7 } from 'uuidv7';

/**
 * Embedding size for vector columns. Voyage's default output size.
 * Changing model or size needs a migration and a re-embed.
 */
export const EMBEDDING_DIMENSIONS = 1024;

/** UUIDv7 primary key, generated in the app so IDs sort by creation time. */
export const primaryId = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());

export const tstz = (name: string) => timestamp(name, { withTimezone: true });

export const timestamps = () => ({
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/**
 * CHECK constraint limiting a text column to a fixed list. Used instead of
 * Postgres enums, which are awkward to migrate. Values come from the
 * constants in `@otto/types`, never from user input.
 */
export function oneOf(name: string, column: PgColumn, values: readonly string[]) {
  const list = values.map((v) => `'${v.replaceAll("'", "''")}'`).join(', ');
  return check(name, sql`${column} in (${sql.raw(list)})`);
}

/**
 * Foreign key on (workspace_id, parent_id). The database refuses a row that
 * points at a parent in another workspace, so tenant isolation does not rest
 * on application code alone.
 */
export function sameWorkspaceFk(
  name: string,
  workspaceId: PgColumn,
  parentId: PgColumn,
  parent: { workspaceId: PgColumn; id: PgColumn },
) {
  return foreignKey({
    name,
    columns: [workspaceId, parentId],
    foreignColumns: [parent.workspaceId, parent.id],
  });
}
