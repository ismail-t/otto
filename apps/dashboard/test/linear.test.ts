import { linearConnections, projects } from '@otto/db';
import { seed, seedIds } from '@otto/db/seed';
import { createTestDb, type TestDb } from '@otto/db/testing';
import { decryptSecret, parseEncryptionKey } from '@otto/linear';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkOAuthState,
  getLinearStatus,
  markOrgRevoked,
  newOAuthState,
  removeConnection,
  saveConnection,
} from '../src/server/linear';
import { getProject, setLinearTeam } from '../src/server/projects';

const KEY = parseEncryptionKey('c'.repeat(64));
const ORG = { id: 'org-1', name: 'AUX', urlKey: 'aux' };
const tokens = (n: number) => ({
  accessToken: `access-${n}`,
  refreshToken: `refresh-${n}`,
  expiresAt: new Date(Date.now() + 86_400_000),
  scopes: ['read', 'write'],
});

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
  await seed(t.db);
});
afterAll(() => t.close());

describe('OAuth state', () => {
  it('accepts only the state it set, and returns the workspace', () => {
    const { state, cookie } = newOAuthState(seedIds.aux);
    expect(checkOAuthState(cookie, state)).toBe(seedIds.aux);
    expect(checkOAuthState(cookie, `${state}x`)).toBeUndefined();
    expect(checkOAuthState(cookie, null)).toBeUndefined();
    expect(checkOAuthState(undefined, state)).toBeUndefined();
    expect(checkOAuthState(newOAuthState(seedIds.aux).cookie, state)).toBeUndefined();
  });
});

describe('Linear connection', () => {
  it('stores tokens encrypted and shows status without them', async () => {
    const [user] = await t.db.query.users.findMany({ limit: 1 });
    await saveConnection(t.db, KEY, {
      workspaceId: seedIds.aux,
      userId: user!.id,
      tokens: tokens(1),
      org: ORG,
    });
    const [row] = await t.db
      .select()
      .from(linearConnections)
      .where(eq(linearConnections.workspaceId, seedIds.aux));
    expect(row!.accessTokenEnc).not.toContain('access-1');
    expect(decryptSecret(row!.accessTokenEnc, KEY)).toBe('access-1');
    const status = await getLinearStatus(t.db, seedIds.aux);
    expect(status).toMatchObject({
      status: 'active',
      orgName: 'AUX',
      orgUrlKey: 'aux',
      customerRequests: null,
    });
    expect(JSON.stringify(status)).not.toMatch(/access|refresh/);
    expect(await getLinearStatus(t.db, seedIds.demo)).toBeUndefined();
  });

  it('keeps the connection date when the same organization reconnects, and resets it for another', async () => {
    const [user] = await t.db.query.users.findMany({ limit: 1 });
    const before = (await getLinearStatus(t.db, seedIds.aux))!;
    await t.db
      .update(linearConnections)
      .set({ status: 'error', lastError: 'auth_failed', customerRequests: false })
      .where(eq(linearConnections.workspaceId, seedIds.aux));

    await saveConnection(t.db, KEY, {
      workspaceId: seedIds.aux,
      userId: user!.id,
      tokens: tokens(2),
      org: ORG,
    });
    const again = (await getLinearStatus(t.db, seedIds.aux))!;
    expect(again).toMatchObject({ status: 'active', lastError: null, customerRequests: false });
    expect(again.connectedAt).toEqual(before.connectedAt);

    await saveConnection(t.db, KEY, {
      workspaceId: seedIds.aux,
      userId: user!.id,
      tokens: tokens(3),
      org: { id: 'org-2', name: 'Other', urlKey: 'other' },
    });
    const other = (await getLinearStatus(t.db, seedIds.aux))!;
    expect(other.customerRequests).toBeNull();
    expect(other.connectedAt.getTime()).toBeGreaterThan(before.connectedAt.getTime());
  });

  it('marks connections revoked when the app is removed from the organization', async () => {
    await markOrgRevoked(t.db, 'org-2');
    expect(await getLinearStatus(t.db, seedIds.aux)).toMatchObject({
      status: 'revoked',
      lastError: 'app_revoked',
    });
  });

  it('disconnects and hands back the tokens to revoke', async () => {
    expect(await removeConnection(t.db, KEY, seedIds.aux)).toEqual(['access-3', 'refresh-3']);
    expect(await getLinearStatus(t.db, seedIds.aux)).toBeUndefined();
    expect(await removeConnection(t.db, KEY, seedIds.aux)).toEqual([]);
  });
});

describe('project team', () => {
  it('sets and clears the team, only inside the workspace', async () => {
    expect(await setLinearTeam(t.db, seedIds.aux, seedIds.auxWebsite, 'team-1')).toBe(true);
    expect((await getProject(t.db, seedIds.aux, seedIds.auxWebsite))?.linearTeamId).toBe('team-1');
    expect(await setLinearTeam(t.db, seedIds.demo, seedIds.auxWebsite, 'team-2')).toBe(false);
    await setLinearTeam(t.db, seedIds.aux, seedIds.auxWebsite, null);
    const [row] = await t.db.select().from(projects).where(eq(projects.id, seedIds.auxWebsite));
    expect(row?.linearTeamId).toBeNull();
  });
});
