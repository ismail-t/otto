import { randomBytes, timingSafeEqual } from 'node:crypto';
import { type Database, linearConnections } from '@otto/db';
import { decryptSecret, encryptSecret, type LinearTokens } from '@otto/linear';
import type { LinearConnectionStatus } from '@otto/types';
import { openConnection, type WorkerDeps } from '@otto/worker';
import { and, eq } from 'drizzle-orm';

/** What Settings shows about a workspace's Linear connection. Never tokens. */
export interface LinearStatus {
  status: LinearConnectionStatus;
  orgName: string | null;
  orgUrlKey: string | null;
  /** Null until the first merge tries one. */
  customerRequests: boolean | null;
  lastSyncedAt: Date | null;
  lastError: string | null;
  connectedAt: Date;
}

export async function getLinearStatus(
  db: Database,
  workspaceId: string,
): Promise<LinearStatus | undefined> {
  const [row] = await db
    .select({
      status: linearConnections.status,
      orgName: linearConnections.linearOrgName,
      orgUrlKey: linearConnections.linearOrgUrlKey,
      customerRequests: linearConnections.customerRequests,
      lastSyncedAt: linearConnections.lastSyncedAt,
      lastError: linearConnections.lastError,
      connectedAt: linearConnections.createdAt,
    })
    .from(linearConnections)
    .where(eq(linearConnections.workspaceId, workspaceId));
  return row;
}

/**
 * Stores a new or renewed connection, tokens encrypted. Reconnecting keeps
 * the original connection date, so reports made while the connection was
 * broken are still sent.
 */
export async function saveConnection(
  db: Database,
  key: Buffer,
  input: {
    workspaceId: string;
    userId: string;
    tokens: LinearTokens;
    org: { id: string; name: string; urlKey: string };
  },
) {
  const values = {
    linearOrgId: input.org.id,
    linearOrgName: input.org.name,
    linearOrgUrlKey: input.org.urlKey,
    accessTokenEnc: encryptSecret(input.tokens.accessToken, key),
    refreshTokenEnc: input.tokens.refreshToken
      ? encryptSecret(input.tokens.refreshToken, key)
      : null,
    tokenExpiresAt: input.tokens.expiresAt,
    scopes: input.tokens.scopes,
    status: 'active' as const,
    lastError: null,
    connectedByUserId: input.userId,
  };
  const [existing] = await db
    .select({ orgId: linearConnections.linearOrgId })
    .from(linearConnections)
    .where(eq(linearConnections.workspaceId, input.workspaceId));
  // A different Linear organization starts over: its plan and history differ.
  const reset =
    existing && existing.orgId !== input.org.id
      ? { customerRequests: null, lastSyncedAt: null, createdAt: new Date() }
      : {};
  await db
    .insert(linearConnections)
    .values({ workspaceId: input.workspaceId, ...values })
    .onConflictDoUpdate({ target: linearConnections.workspaceId, set: { ...values, ...reset } });
}

/** Deletes the connection and returns its tokens, so the caller can revoke them. */
export async function removeConnection(
  db: Database,
  key: Buffer,
  workspaceId: string,
): Promise<string[]> {
  const [row] = await db
    .delete(linearConnections)
    .where(eq(linearConnections.workspaceId, workspaceId))
    .returning({
      access: linearConnections.accessTokenEnc,
      refresh: linearConnections.refreshTokenEnc,
    });
  if (!row) return [];
  const tokens: string[] = [];
  for (const enc of [row.access, row.refresh]) {
    if (!enc) continue;
    try {
      tokens.push(decryptSecret(enc, key));
    } catch {
      // Encrypted with an old key: nothing to revoke from here.
    }
  }
  return tokens;
}

/** Linear says the app was uninstalled from an organization. */
export async function markOrgRevoked(db: Database, linearOrgId: string) {
  await db
    .update(linearConnections)
    .set({ status: 'revoked', lastError: 'app_revoked' })
    .where(
      and(eq(linearConnections.linearOrgId, linearOrgId), eq(linearConnections.status, 'active')),
    );
}

/** The connected organization's teams, for the project's team picker. */
export async function linearTeams(
  deps: WorkerDeps,
  workspaceId: string,
): Promise<{ id: string; key: string; name: string }[] | undefined> {
  const open = await openConnection(deps, workspaceId);
  if (!open) return undefined;
  try {
    return await open.api.teams();
  } catch (err) {
    deps.logger.warn('linear_teams_failed', {
      workspaceId,
      error: err instanceof Error ? err.name : 'unknown',
    });
    return undefined;
  }
}

/*
 * OAuth state: a random value in an httpOnly cookie, echoed back by Linear.
 * The cookie also remembers which workspace is being connected.
 */
export const STATE_COOKIE = 'otto_linear_oauth';
export const STATE_MAX_AGE = 10 * 60;

export function newOAuthState(workspaceId: string): { state: string; cookie: string } {
  const state = randomBytes(24).toString('base64url');
  return { state, cookie: `${state}.${workspaceId}` };
}

/** The workspace being connected, when the returned state matches the cookie. */
export function checkOAuthState(
  cookie: string | undefined,
  state: string | null,
): string | undefined {
  if (!cookie || !state) return undefined;
  const dot = cookie.indexOf('.');
  if (dot < 1) return undefined;
  const expected = Buffer.from(cookie.slice(0, dot));
  const got = Buffer.from(state);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return undefined;
  return cookie.slice(dot + 1);
}

/** Plain-English text for the codes in `last_error`. */
export function linearErrorText(code: string | null): string | undefined {
  switch (code) {
    case null:
      return undefined;
    case 'auth_failed':
      return 'Linear stopped accepting Otto’s access. Reconnect to carry on.';
    case 'refresh_failed':
      return 'Otto’s access to Linear expired. Reconnect to carry on.';
    case 'app_revoked':
      return 'Otto was removed from this Linear workspace. Reconnect to carry on.';
    default:
      return 'The last call to Linear failed. Otto will try again.';
  }
}
