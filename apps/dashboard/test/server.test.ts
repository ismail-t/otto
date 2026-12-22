import { aiCalls, projects, submissionEvents, submissions, users, workspaces } from '@otto/db';
import { seed, seedIds } from '@otto/db/seed';
import { createTestDb, type TestDb } from '@otto/db/testing';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isAllowedEmail, readDashboardConfig } from '../src/server/config';
import { countByView, listInbox, parseInboxFilters, setIgnored } from '../src/server/inbox';
import {
  createProject,
  getProject,
  installSnippet,
  parseAllowedDomains,
  parseSelectors,
  updateProject,
} from '../src/server/projects';
import { getReport } from '../src/server/report';
import { monthlyUsage } from '../src/server/usage';

const filters = (over: Partial<ReturnType<typeof parseInboxFilters>> = {}) => ({
  ...parseInboxFilters({}),
  ...over,
});

describe('sign-in allowlist', () => {
  const allowed = readDashboardConfig({
    AUTH_ALLOWED_EMAIL_DOMAINS: ' AUX.co.za, @example.org ',
  }).allowedEmailDomains;

  it('reads a comma-separated list of domains', () => {
    expect(allowed).toEqual(['aux.co.za', 'example.org']);
  });

  it('allows exact domains only, whatever the case', () => {
    expect(isAllowedEmail('Ismail@AUX.co.za', allowed)).toBe(true);
    expect(isAllowedEmail('a@example.org', allowed)).toBe(true);
  });

  it('refuses look-alikes, subdomains and other domains', () => {
    for (const email of [
      'a@mail.aux.co.za',
      'a@aux.co.za.evil.com',
      'a@evil-aux.co.za',
      'a@gmail.com',
      'aux.co.za',
      '@aux.co.za',
    ]) {
      expect(isAllowedEmail(email, allowed), email).toBe(false);
    }
  });

  it('lets nobody in when no domains are set', () => {
    expect(isAllowedEmail('a@aux.co.za', readDashboardConfig({}).allowedEmailDomains)).toBe(false);
  });
});

describe('dashboard data', () => {
  let h: TestDb;
  let userId: string;

  beforeAll(async () => {
    h = await createTestDb();
    await seed(h.db);
    const [u] = await h.db
      .insert(users)
      .values({ email: 'tester@aux.co.za', name: 'Tester' })
      .returning();
    userId = u!.id;
  });
  afterAll(() => h.close());

  describe('inbox', () => {
    it('ignores unknown filter values in the URL', () => {
      expect(
        parseInboxFilters({
          view: 'nope',
          type: 'bogus',
          severity: 'high',
          page: '-3',
          project: 'x',
        }),
      ).toEqual({ view: 'open', severity: 'high', page: 1 });
    });

    it('counts reports per tab', async () => {
      expect(await countByView(h.db, seedIds.aux)).toEqual({
        open: 5,
        sent: 3,
        merged: 1,
        ignored: 1,
        all: 10,
      });
    });

    it('lists open reports, newest first, with the AI title and account', async () => {
      const { rows, total } = await listInbox(h.db, seedIds.aux, filters());
      expect(total).toBe(5);
      const dates = rows.map((r) => r.createdAt.getTime());
      expect(dates).toEqual([...dates].sort((a, b) => b - a));
      const triaged = rows.find((r) => r.status === 'triaged');
      expect(triaged?.title).toBe('Contact form confirms sending but no reply email arrives');
      expect(rows.some((r) => r.accountName)).toBe(true);
    });

    it('searches words, references and titles, and filters by type', async () => {
      const byRef = await listInbox(h.db, seedIds.aux, filters({ view: 'all', q: 'ot-000010' }));
      expect(byRef.rows.map((r) => r.ref)).toEqual(['OT-000010']);
      const byTitle = await listInbox(
        h.db,
        seedIds.aux,
        filters({ view: 'all', q: 'reply email' }),
      );
      expect(byTitle.rows.map((r) => r.ref)).toContain('OT-000010');
      const bugs = await listInbox(h.db, seedIds.aux, filters({ view: 'all', type: 'bug' }));
      expect(bugs.rows.every((r) => r.type === 'bug')).toBe(true);
      // LIKE wildcards in a search are taken literally.
      expect((await listInbox(h.db, seedIds.aux, filters({ view: 'all', q: '%' }))).total).toBe(0);
    });

    it('never shows one workspace’s reports in another', async () => {
      const demo = await listInbox(h.db, seedIds.demo, filters({ view: 'all' }));
      expect(demo.total).toBe(0);
      expect(await getReport(h.db, seedIds.demo, 'OT-000010')).toBeUndefined();
    });

    it('ignores and restores in bulk, recording who did it', async () => {
      const open = await listInbox(h.db, seedIds.aux, filters());
      const target = open.rows.filter((r) => r.status === 'new' || r.status === 'triaged');
      const ids = target.map((r) => r.id);
      expect(ids).toHaveLength(2);

      expect(await setIgnored(h.db, seedIds.aux, ids, true, userId)).toBe(2);
      const after = await h.db.select().from(submissions).where(inArray(submissions.id, ids));
      expect(after.every((s) => s.status === 'ignored')).toBe(true);

      expect(await setIgnored(h.db, seedIds.aux, ids, false, userId)).toBe(2);
      const restored = await h.db.select().from(submissions).where(inArray(submissions.id, ids));
      // Restoring never re-runs the AI: both go to "Ready for Linear", and the
      // one the AI never read is flagged for a person to triage.
      expect(restored.map((s) => s.status)).toEqual(['triaged', 'triaged']);
      const neverRead = restored.find((s) => s.id === target.find((r) => r.status === 'new')?.id);
      expect(neverRead?.needsTriage).toBe(true);

      const events = await h.db
        .select()
        .from(submissionEvents)
        .where(
          and(
            inArray(submissionEvents.submissionId, ids),
            eq(submissionEvents.kind, 'status_changed'),
          ),
        );
      expect(events).toHaveLength(4);
      expect(events.every((e) => e.actorUserId === userId && e.actorType === 'user')).toBe(true);
    });

    it('leaves reports already in Linear alone, and other workspaces untouched', async () => {
      const sent = await listInbox(h.db, seedIds.aux, filters({ view: 'sent' }));
      const ids = sent.rows.map((r) => r.id);
      expect(await setIgnored(h.db, seedIds.aux, ids, true, userId)).toBe(0);
      const open = await listInbox(h.db, seedIds.aux, filters());
      expect(await setIgnored(h.db, seedIds.demo, [open.rows[0]!.id], true, userId)).toBe(0);
    });
  });

  describe('report page', () => {
    it('loads the report with its evidence and AI write-up', async () => {
      const report = await getReport(h.db, seedIds.aux, 'OT-000010');
      expect(report?.ai?.reproSteps).toHaveLength(1);
      expect(report?.evidence?.env?.url).toContain('/contact');
      expect(report?.projectName).toBe('AUX website');
    });
  });

  describe('projects', () => {
    it('turns typed addresses into origins and refuses paths', () => {
      expect(
        parseAllowedDomains('app.example.com\nhttps://*.example.com/, http://localhost:5173\n\n'),
      ).toEqual({
        domains: ['https://app.example.com', 'https://*.example.com', 'http://localhost:5173'],
        invalid: [],
      });
      expect(
        parseAllowedDomains('https://example.com/app\nftp://x.com\nnot a url').invalid,
      ).toEqual(['https://example.com/app', 'ftp://x.com', 'not a url']);
    });

    it('refuses selectors that could break out of a style rule', () => {
      expect(parseSelectors('.balance\n#card }\n\n.balance')).toEqual({
        selectors: ['.balance'],
        invalid: ['#card }'],
      });
    });

    it('creates a project with a live key and keeps branding it does not edit', async () => {
      const id = await createProject(h.db, seedIds.aux, 'Client site');
      const created = await getProject(h.db, seedIds.aux, id);
      expect(created?.publicKey).toMatch(/^pk_live_/);
      await h.db
        .update(projects)
        .set({ branding: { strings: { send: 'Go' }, launcher: { label: 'Help' } } })
        .where(eq(projects.id, id));

      expect(
        await updateProject(h.db, seedIds.aux, id, {
          name: 'Client site',
          allowedDomains: ['https://client.example'],
          privacyMasks: { selectors: ['.secret'], screenshots: false },
          branding: { displayName: 'Client', launcher: { position: 'bottom-left' } },
        }),
      ).toBe(true);
      const saved = await getProject(h.db, seedIds.aux, id);
      expect(saved?.branding).toEqual({
        strings: { send: 'Go' },
        displayName: 'Client',
        launcher: { label: 'Help', position: 'bottom-left' },
      });
      expect(saved?.privacyMasks).toEqual({ selectors: ['.secret'], screenshots: false });
      // P-07: follow-ups are on until turned off, and other prompt settings stay.
      expect(saved?.promptSettings.followups).toBeUndefined();
      await updateProject(h.db, seedIds.aux, id, {
        name: 'Client site',
        allowedDomains: ['https://client.example'],
        privacyMasks: { selectors: [] },
        branding: {},
        followups: false,
      });
      const off = await getProject(h.db, seedIds.aux, id);
      expect(off?.promptSettings.followups).toBe(false);
      expect(off?.promptSettings.maxPerSession).toBe(saved?.promptSettings.maxPerSession);

      // The same project can't be reached through another workspace.
      expect(await getProject(h.db, seedIds.demo, id)).toBeUndefined();
      expect(
        await updateProject(h.db, seedIds.demo, id, {
          name: 'x',
          allowedDomains: [],
          privacyMasks: { selectors: [] },
          branding: {},
        }),
      ).toBe(false);
    });

    it('builds the install snippet from the app URL and key', () => {
      expect(installSnippet('https://otto.aux.co.za', 'pk_live_abc')).toBe(
        '<script async src="https://otto.aux.co.za/w/v1/loader.js" data-project="pk_live_abc"></script>',
      );
    });
  });

  describe('AI usage', () => {
    it('adds up this month by step and estimates the cost', async () => {
      const [sub] = await h.db
        .select({ id: submissions.id })
        .from(submissions)
        .where(eq(submissions.ref, 'OT-000010'));
      const now = new Date('2026-12-15T12:00:00Z');
      const base = { workspaceId: seedIds.aux, promptVersion: 'v1', attempt: 1 };
      await h.db.insert(aiCalls).values([
        {
          ...base,
          submissionId: sub!.id,
          task: 'understand',
          model: 'claude-sonnet-5-5',
          outcome: 'ok',
          tokensIn: 1_000_000,
          tokensOut: 100_000,
          createdAt: now,
        },
        {
          ...base,
          submissionId: sub!.id,
          task: 'screen',
          model: 'claude-haiku-5-5',
          outcome: 'ok',
          tokensIn: 2_000_000,
          tokensOut: 0,
          createdAt: now,
        },
        {
          ...base,
          submissionId: sub!.id,
          task: 'embed',
          model: 'voyage-4',
          outcome: 'ok',
          tokensIn: 500,
          tokensOut: 0,
          createdAt: now,
        },
        {
          ...base,
          submissionId: sub!.id,
          task: 'understand',
          model: 'claude-sonnet-5-5',
          outcome: 'error',
          tokensIn: 0,
          tokensOut: 0,
          createdAt: now,
        },
        // Last month, and another workspace: both left out.
        {
          ...base,
          task: 'understand',
          model: 'claude-sonnet-5-5',
          outcome: 'ok',
          tokensIn: 9_000_000,
          tokensOut: 0,
          createdAt: new Date('2026-11-30T23:59:00Z'),
        },
        {
          ...base,
          workspaceId: seedIds.demo,
          task: 'screen',
          model: 'claude-haiku-5-5',
          outcome: 'ok',
          tokensIn: 9_000_000,
          tokensOut: 0,
          createdAt: now,
        },
      ]);

      const usage = await monthlyUsage(h.db, seedIds.aux, now);
      // Sonnet: 1M in × $2 + 0.1M out × $10 = $3. Haiku: 2M in × $0.10 = $0.20.
      expect(usage.costUsd).toBeCloseTo(3.2, 6);
      expect(usage.tokens).toBe(1_000_000 + 100_000 + 2_000_000 + 500);
      expect(usage.reports).toBe(1);
      const understand = usage.rows.find((r) => r.task === 'understand');
      expect(understand).toMatchObject({ calls: 2, failed: 1 });
      expect(usage.rows.find((r) => r.task === 'embed')?.costUsd).toBeUndefined();
      const [ws] = await h.db.select().from(workspaces).where(eq(workspaces.id, seedIds.aux));
      expect(ws?.aiMonthlyTokenBudget).toBeGreaterThan(0);
    });
  });
});
