import { authSessions, users } from '@otto/db';
import { createTestDb, type TestDb } from '@otto/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Auth, createAuth, type SignInLink } from '../src/server/auth';
import { readDashboardConfig } from '../src/server/config';

const APP = 'http://localhost:3000';

describe('email-link sign-in', () => {
  let h: TestDb;
  let auth: Auth;
  const sent: SignInLink[] = [];

  beforeAll(async () => {
    h = await createTestDb();
    const config = readDashboardConfig({
      APP_URL: APP,
      AUTH_SECRET: 'test-secret-test-secret-test-secret-0123',
      AUTH_ALLOWED_EMAIL_DOMAINS: 'aux.co.za',
    });
    auth = createAuth(h.db, config, async (link) => {
      sent.push(link);
    });
  });
  afterAll(() => h.close());

  const requestLink = (email: string) =>
    auth.handler(
      new Request(`${APP}/api/auth/sign-in/magic-link`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: APP },
        body: JSON.stringify({ email, callbackURL: '/' }),
      }),
    );

  it('sends a link to an AUX address and signs the person in with it', async () => {
    expect((await requestLink('new.person@aux.co.za')).status).toBe(200);
    expect(sent).toHaveLength(1);
    const link = sent[0]!;
    expect(link.email).toBe('new.person@aux.co.za');

    const res = await auth.handler(new Request(link.url, { redirect: 'manual' }));
    expect(res.status).toBe(302);
    expect(res.headers.get('set-cookie')).toMatch(/otto\.session_token=/);

    const [user] = await h.db.select().from(users).where(eq(users.email, 'new.person@aux.co.za'));
    // Our IDs are UUIDv7, like every other table.
    expect(user?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    const sessions = await h.db
      .select()
      .from(authSessions)
      .where(eq(authSessions.userId, user!.id));
    expect(sessions).toHaveLength(1);
    // IP tracking is off: no raw IPs in the database.
    expect(sessions[0]?.ipAddress ?? '').toBe('');
  });

  it('works only once', async () => {
    const res = await auth.handler(new Request(sent[0]!.url, { redirect: 'manual' }));
    expect(res.headers.get('location')).toContain('error');
  });

  it('sends nothing to other domains and creates no account', async () => {
    const before = sent.length;
    expect((await requestLink('someone@gmail.com')).status).toBe(200);
    expect(sent).toHaveLength(before);
    const rows = await h.db.select().from(users).where(eq(users.email, 'someone@gmail.com'));
    expect(rows).toHaveLength(0);
  });
});
