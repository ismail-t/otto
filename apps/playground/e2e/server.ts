/**
 * The API the Playwright tests talk to: the real ingest app (packages/ingest)
 * on an in-memory Postgres (PGlite, seeded), a local stand-in for R2, and the
 * built widget files at /w/v1/, as the dashboard serves them in production.
 *
 * Test-only routes under /__test/ let specs read what was stored.
 */
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import {
  evidence,
  frictionSignals,
  projects,
  promptEvents,
  promptRules,
  reporters,
  submissions,
} from '@otto/db';
import { seed, seedIds } from '@otto/db/seed';
import { createTestDb } from '@otto/db/testing';
import {
  createIngestApp,
  createMemoryRateLimiter,
  type Logger,
  readIngestConfig,
} from '@otto/ingest';
import type { Storage } from '@otto/storage';
import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';

const PORT = Number(process.env.E2E_API_PORT ?? 4318);
const BASE = `http://localhost:${PORT}`;
const WIDGET_DIST = resolve(import.meta.dirname, '../../widget/dist');

const uploads = new Map<string, { type: string; bytes: Uint8Array }>();
const logs: { level: string; message: string; fields?: Record<string, unknown> }[] = [];
/** Drafts the follow-up check received, as the AI would get them (redacted). */
const drafts: unknown[] = [];

const storage: Storage = {
  async presignPut(key, { contentType }) {
    return {
      url: `${BASE}/__uploads/${key}`,
      method: 'PUT',
      headers: { 'content-type': contentType },
      expiresAt: new Date(Date.now() + 600_000),
    };
  },
  async presignGet(key) {
    return {
      url: `${BASE}/__uploads/${key}`,
      method: 'GET',
      headers: {},
      expiresAt: new Date(Date.now() + 300_000),
    };
  },
};

const logger: Logger = {
  info: (message, fields) => logs.push({ level: 'info', message, fields }),
  warn: (message, fields) => logs.push({ level: 'warn', message, fields }),
  error: (message, fields) => logs.push({ level: 'error', message, fields }),
};

const { db } = await createTestDb();
await seed(db);

// P-03: prompts on for the playground's project, for rage clicks only (so the
// other specs, which never triple-click, are never prompted). Billing is blocked.
await db
  .update(projects)
  .set({
    promptSettings: {
      enabled: true,
      maxPerSession: 1,
      maxPerUserDays: 7,
      dismissCooldownDays: 30,
      urlBlocklist: ['*/billing*'],
    },
  })
  .where(eq(projects.id, seedIds.demoApp));
await db.insert(promptRules).values({
  workspaceId: seedIds.demo,
  projectId: seedIds.demoApp,
  name: 'Rage clicks',
  kind: 'friction',
  question: 'Stuck on something?',
  conditions: { frictionKinds: ['rage_click'] },
});

const ingest = createIngestApp({
  db,
  storage,
  limiter: createMemoryRateLimiter(),
  config: {
    ...readIngestConfig({ IP_HASH_SECRET: 'e2e' }),
    ipRateLimitPerMinute: 10_000,
    projectRateLimitPerMinute: 10_000,
    uploadIpRateLimitPerMinute: 10_000,
    widgetErrorIpRateLimitPerMinute: 10_000,
    followupIpRateLimitPerMinute: 10_000,
    followupProjectRateLimitPerMinute: 10_000,
    projectCacheTtlMs: 0,
  },
  logger,
  // Stand-in for the AI: only "It's broken…" counts as vague, and only
  // "billing settings" matches an open issue, so other specs are never asked.
  followup: async ({ draft }) => {
    drafts.push(draft);
    return {
      ask: /^it'?s broken/i.test(draft.text)
        ? {
            question: 'What happened when you pressed it?',
            choices: ['Nothing happened', 'An error showed', 'It saved the wrong thing'],
          }
        : null,
      match: /billing settings/i.test(draft.text)
        ? { id: KNOWN_ISSUE_ID, title: 'Billing settings don’t save' }
        : null,
    };
  },
});

/** The open issue the fake AI matches, in "Others reported this too". */
const KNOWN_ISSUE_ID = '6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, PUT, OPTIONS',
  'access-control-allow-headers': 'content-type',
};
const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json',
};

const app = new Hono();

app.all('/v1/*', (c) => ingest.fetch(c.req.raw));

// The widget files. Cross-origin, so ui.js (a module) needs CORS.
app.get('/w/v1/*', async (c) => {
  const rel = normalize(c.req.path.slice('/w/v1/'.length));
  if (rel.startsWith('..')) return c.notFound();
  try {
    const body = await readFile(join(WIDGET_DIST, rel));
    return new Response(body, {
      headers: {
        ...cors,
        'content-type': TYPES[extname(rel)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      },
    });
  } catch {
    return c.notFound();
  }
});

app.options('/__uploads/*', () => new Response(null, { status: 204, headers: cors }));
app.put('/__uploads/*', async (c) => {
  const key = c.req.path.slice('/__uploads/'.length);
  uploads.set(key, {
    type: c.req.header('content-type') ?? '',
    bytes: new Uint8Array(await c.req.arrayBuffer()),
  });
  return new Response(null, { status: 200, headers: cors });
});

app.get('/__uploads/*', (c) => {
  const upload = uploads.get(c.req.path.slice('/__uploads/'.length));
  if (!upload) return c.notFound();
  return new Response(Buffer.from(upload.bytes), {
    headers: { ...cors, 'content-type': upload.type },
  });
});

app.get('/__test/latest', async (c) => {
  const [row] = await db
    .select({ submission: submissions, evidence, reporter: reporters })
    .from(submissions)
    .leftJoin(evidence, eq(evidence.submissionId, submissions.id))
    .leftJoin(reporters, eq(reporters.id, submissions.reporterId))
    .orderBy(desc(submissions.createdAt))
    .limit(1);
  if (!row) return c.json(null);
  const key = row.evidence?.screenshotKey;
  const upload = key ? uploads.get(key) : undefined;
  return c.json({
    ...row,
    screenshot: upload ? { type: upload.type, bytes: upload.bytes.length } : null,
  });
});

app.get('/__test/count', async (c) => {
  const rows = await db.select({ id: submissions.id }).from(submissions);
  return c.json({ submissions: rows.length });
});

app.get('/__test/logs', (c) => c.json(logs));
app.get('/__test/followup-drafts', (c) => c.json(drafts));
app.get('/__test/prompt-events', async (c) =>
  c.json(
    await db
      .select({
        id: promptEvents.id,
        outcome: promptEvents.outcome,
        frictionKind: promptEvents.frictionKind,
        anonymousId: promptEvents.anonymousId,
      })
      .from(promptEvents)
      .where(eq(promptEvents.projectId, seedIds.demoApp))
      .orderBy(desc(promptEvents.shownAt)),
  ),
);
app.get('/__test/signals', async (c) =>
  c.json(
    await db
      .select({
        kind: frictionSignals.kind,
        url: frictionSignals.url,
        selector: frictionSignals.selector,
        count: frictionSignals.count,
      })
      .from(frictionSignals)
      .where(eq(frictionSignals.projectId, seedIds.demoApp)),
  ),
);

serve({ fetch: app.fetch, port: PORT }, () => {
  console.log(`e2e API on ${BASE}`);
});
