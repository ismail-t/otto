import { type Database, PUBLIC_KEY_PATTERN, projects } from '@otto/db';
import { eq } from 'drizzle-orm';

export interface ProjectInfo {
  id: string;
  workspaceId: string;
  allowedDomains: string[];
}

export interface ProjectResolver {
  /** Active project for a public key, or null when the key is unknown or archived. */
  resolve(publicKey: string): Promise<ProjectInfo | null>;
}

/** Unknown keys are cached briefly so a flood of bad keys does not hit the database. */
const NEGATIVE_TTL_MS = 10_000;
const MAX_ENTRIES = 5_000;

/**
 * Looks projects up by public key, with an in-memory cache. A change to a
 * project's allowed domains takes effect within the TTL (60 s by default).
 */
export function createProjectResolver(
  db: Database,
  ttlMs: number,
  now: () => number = Date.now,
): ProjectResolver {
  const cache = new Map<string, { value: ProjectInfo | null; expiresAt: number }>();

  return {
    async resolve(publicKey) {
      if (!PUBLIC_KEY_PATTERN.test(publicKey)) return null;
      const hit = cache.get(publicKey);
      if (hit && hit.expiresAt > now()) return hit.value;

      const [row] = await db
        .select({
          id: projects.id,
          workspaceId: projects.workspaceId,
          allowedDomains: projects.allowedDomains,
          archivedAt: projects.archivedAt,
        })
        .from(projects)
        .where(eq(projects.publicKey, publicKey))
        .limit(1);

      const value =
        row && !row.archivedAt
          ? { id: row.id, workspaceId: row.workspaceId, allowedDomains: row.allowedDomains }
          : null;

      if (cache.size >= MAX_ENTRIES) cache.clear();
      cache.set(publicKey, { value, expiresAt: now() + (value ? ttlMs : NEGATIVE_TTL_MS) });
      return value;
    },
  };
}
