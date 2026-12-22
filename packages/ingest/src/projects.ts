import { type Database, PUBLIC_KEY_PATTERN, projects, promptRules } from '@otto/db';
import {
  type Branding,
  CORE_FRICTION_KINDS,
  DEFAULT_PROMPT_QUESTION,
  type PrivacyMasks,
  type PromptSettings,
  type WidgetPromptRule,
} from '@otto/types';
import { and, asc, eq, isNull } from 'drizzle-orm';

export interface ProjectInfo {
  id: string;
  workspaceId: string;
  name: string;
  allowedDomains: string[];
  branding: Branding;
  privacyMasks: PrivacyMasks;
  promptSettings: PromptSettings;
  /** Active friction rules (P-05), as the widget gets them. */
  promptRules: WidgetPromptRule[];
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
          name: projects.name,
          allowedDomains: projects.allowedDomains,
          branding: projects.branding,
          privacyMasks: projects.privacyMasks,
          promptSettings: projects.promptSettings,
          archivedAt: projects.archivedAt,
        })
        .from(projects)
        .where(eq(projects.publicKey, publicKey))
        .limit(1);

      let value: ProjectInfo | null = null;
      if (row && !row.archivedAt) {
        const { archivedAt: _, ...info } = row;
        value = { ...info, promptRules: await activeRules(db, row.workspaceId, row.id) };
      }

      if (cache.size >= MAX_ENTRIES) cache.clear();
      cache.set(publicKey, { value, expiresAt: now() + (value ? ttlMs : NEGATIVE_TTL_MS) });
      return value;
    },
  };
}

const CORE = new Set<string>(CORE_FRICTION_KINDS);

/** Active friction rules for a project, oldest first, with only the kinds the widget detects. */
export async function activeRules(
  db: Database,
  workspaceId: string,
  projectId: string,
): Promise<WidgetPromptRule[]> {
  const rows = await db
    .select({
      id: promptRules.id,
      question: promptRules.question,
      conditions: promptRules.conditions,
      sampleRate: promptRules.sampleRate,
      delayMs: promptRules.delayMs,
    })
    .from(promptRules)
    .where(
      and(
        eq(promptRules.workspaceId, workspaceId),
        eq(promptRules.projectId, projectId),
        eq(promptRules.kind, 'friction'),
        eq(promptRules.active, true),
        isNull(promptRules.archivedAt),
      ),
    )
    .orderBy(asc(promptRules.createdAt));
  return rows
    .map((r) => ({
      id: r.id,
      question: r.question.trim() || DEFAULT_PROMPT_QUESTION,
      kinds: (r.conditions.frictionKinds ?? CORE_FRICTION_KINDS).filter((k) => CORE.has(k)),
      include: r.conditions.urlPatterns ?? [],
      exclude: r.conditions.excludeUrlPatterns ?? [],
      plans: r.conditions.accountPlans ?? [],
      sampleRate: r.sampleRate,
      delayMs: r.delayMs,
    }))
    .filter((r) => r.kinds.length > 0 && r.sampleRate > 0);
}
