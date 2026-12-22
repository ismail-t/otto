import { type Database, generatePublicKey, inWorkspace, projects } from '@otto/db';
import type { Branding, PrivacyMasks } from '@otto/types';
import { eq } from 'drizzle-orm';

/*
 * Project setup (D-04): name, allowed domains, privacy masks, branding and
 * the install snippet. The ingest API caches project settings for up to a
 * minute (INGEST_PROJECT_CACHE_TTL_MS), so saved changes reach the widget
 * within that time.
 */

export async function getProject(db: Database, workspaceId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [row] = await db
    .select()
    .from(projects)
    .where(inWorkspace(projects, workspaceId, eq(projects.id, id)));
  return row;
}

export async function createProject(db: Database, workspaceId: string, name: string) {
  const [row] = await db
    .insert(projects)
    .values({ workspaceId, name, publicKey: generatePublicKey('live') })
    .returning({ id: projects.id });
  if (!row) throw new Error('Project was not created');
  return row.id;
}

export interface ProjectSettings {
  name: string;
  allowedDomains: string[];
  privacyMasks: PrivacyMasks;
  branding: Branding;
  /** P-07: ask follow-up questions in the widget when feedback is vague. */
  followups?: boolean;
}

export async function updateProject(
  db: Database,
  workspaceId: string,
  id: string,
  settings: ProjectSettings,
): Promise<boolean> {
  const current = await getProject(db, workspaceId, id);
  if (!current) return false;
  await db
    .update(projects)
    .set({
      name: settings.name,
      allowedDomains: settings.allowedDomains,
      privacyMasks: settings.privacyMasks,
      ...(settings.followups === undefined
        ? {}
        : { promptSettings: { ...current.promptSettings, followups: settings.followups } }),
      // Keep branding fields this form doesn't edit (strings, logo, theme).
      branding: {
        ...current.branding,
        ...settings.branding,
        launcher: { ...current.branding.launcher, ...settings.branding.launcher },
      },
    })
    .where(inWorkspace(projects, workspaceId, eq(projects.id, id)));
  return true;
}

/**
 * Turns what someone typed into origins the ingest API accepts, one per line:
 * `example.com` becomes `https://example.com`; `https://*.example.com` allows
 * subdomains; `http://localhost:5173` is fine for testing. Paths are refused,
 * because only the origin is checked.
 */
export function parseAllowedDomains(input: string): { domains: string[]; invalid: string[] } {
  const domains: string[] = [];
  const invalid: string[] = [];
  for (const raw of input.split(/[\n,]+/)) {
    const entry = raw.trim().replace(/\/+$/, '');
    if (!entry) continue;
    const withScheme = /^[a-z]+:\/\//i.test(entry) ? entry : `https://${entry}`;
    const wildcard = withScheme.includes('://*.');
    try {
      const url = new URL(wildcard ? withScheme.replace('://*.', '://wildcard.') : withScheme);
      const okScheme = url.protocol === 'https:' || url.protocol === 'http:';
      const bare = url.pathname === '/' && !url.search && !url.hash && !url.username;
      const host = url.hostname.includes('.') || url.hostname === 'localhost';
      if (!okScheme || !bare || !host) {
        invalid.push(entry);
        continue;
      }
      const origin = wildcard ? url.origin.replace('://wildcard.', '://*.') : url.origin;
      if (!domains.includes(origin)) domains.push(origin);
    } catch {
      invalid.push(entry);
    }
  }
  return { domains, invalid };
}

/** CSS selectors, one per line. Obviously broken ones are refused. */
export function parseSelectors(input: string): { selectors: string[]; invalid: string[] } {
  const selectors: string[] = [];
  const invalid: string[] = [];
  for (const raw of input.split('\n')) {
    const s = raw.trim();
    if (!s) continue;
    if (s.length > 200 || /[{}<>;]/.test(s)) invalid.push(s);
    else if (!selectors.includes(s)) selectors.push(s);
  }
  return { selectors, invalid };
}

/** The snippet to paste before </body>. The public key only allows sending reports. */
export function installSnippet(appUrl: string, publicKey: string): string {
  return `<script async src="${appUrl}/w/v1/loader.js" data-project="${publicKey}"></script>`;
}

/** The Linear team new issues from this project go to (L-01). Null: none chosen. */
export async function setLinearTeam(
  db: Database,
  workspaceId: string,
  id: string,
  teamId: string | null,
): Promise<boolean> {
  const rows = await db
    .update(projects)
    .set({ linearTeamId: teamId, linearTargetStateId: null })
    .where(inWorkspace(projects, workspaceId, eq(projects.id, id)))
    .returning({ id: projects.id });
  return rows.length === 1;
}
