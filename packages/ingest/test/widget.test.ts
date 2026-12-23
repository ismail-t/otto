import { evidence, projects } from '@otto/db';
import { seedIds } from '@otto/db/seed';
import type { WidgetConfig } from '@otto/types';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { readIngestConfig } from '../src/config';
import type { Logger } from '../src/errors';
import { KEY, ORIGIN, payload, post, setup } from './setup';

function get(app: Awaited<ReturnType<typeof setup>>['app'], path: string, origin = ORIGIN) {
  return Promise.resolve(app.request(path, { headers: { origin } }));
}

describe('GET /v1/config', () => {
  it('returns the button, masks and the screenshot setting for the key in the query', async () => {
    const s = await setup();
    const res = await get(s.app, `/v1/config?key=${KEY}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const body = (await res.json()) as WidgetConfig;
    expect(body).toEqual({
      branding: {},
      maskSelectors: ['[data-private]', '.billing-details'],
      screenshots: true,
      followups: false, // No follow-up service in this app.
      prompts: {
        rules: [expect.objectContaining({ question: 'Something not working here?' })],
        maxPerSession: 1,
        maxPerUserDays: 7,
        dismissCooldownDays: 30,
        urlBlocklist: ['*/checkout*', '*/payment*'],
      },
    });
  });

  it('sends the button settings only: Otto never takes a project name, colour or wording', async () => {
    const s = await setup();
    await s.db
      .update(projects)
      .set({
        // Settings saved before 2026-12-23 may still hold these.
        branding: {
          displayName: 'Client',
          brandColor: '#2B59C3',
          strings: { send: 'Go' },
          launcher: { label: 'Help us', position: 'bottom-left', hidden: false },
        } as never,
        privacyMasks: { selectors: ['.secret'], screenshots: false },
      })
      .where(eq(projects.id, seedIds.auxWebsite));
    const res = await get(s.app, `/v1/config?key=${KEY}`);
    const body = (await res.json()) as WidgetConfig;
    expect(body.branding).toEqual({ launcher: { position: 'bottom-left', hidden: false } });
    expect(body.screenshots).toBe(false);
    expect(body.maskSelectors).toEqual(['.secret']);
    const text = JSON.stringify(body);
    for (const leak of ['Client', '#2B59C3', 'Go', 'Help us', 'AUX website', 'localhost']) {
      expect(text).not.toContain(leak);
    }
    expect(text).not.toContain(seedIds.auxWebsite);
  });

  it('checks the key and the origin', async () => {
    const s = await setup();
    expect((await get(s.app, '/v1/config')).status).toBe(401);
    expect((await get(s.app, '/v1/config?key=pk_test_nope')).status).toBe(401);
    expect((await get(s.app, `/v1/config?key=${KEY}`, 'https://evil.example')).status).toBe(403);
  });
});

describe('POST /v1/widget-errors', () => {
  function capture() {
    const lines: { message: string; fields?: Record<string, unknown> }[] = [];
    const logger: Logger = {
      info: () => {},
      warn: () => {},
      error: (message, fields) => lines.push({ message, fields }),
    };
    return { lines, logger };
  }

  const report = {
    where: 'capture.console',
    name: 'TypeError',
    message: 'failed for jane@example.com',
    stack: 'TypeError: x\n    at loader.js:1:200',
    version: '0.1.0',
  };

  it('logs a redacted report and stores nothing', async () => {
    const { lines, logger } = capture();
    const s = await setup({ logger });
    // Sent as text/plain, like a beacon, with the key in the query.
    const res = await s.app.request(`/v1/widget-errors?key=${KEY}`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'text/plain' },
      body: JSON.stringify(report),
    });
    expect(res.status).toBe(204);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.message).toBe('widget_error');
    expect(lines[0]?.fields).toMatchObject({ where: 'capture.console', version: '0.1.0' });
    expect(JSON.stringify(lines)).not.toContain('jane@example.com');
  });

  it('rejects unknown fields and bad JSON', async () => {
    const s = await setup();
    const bad = await post(s.app, `/v1/widget-errors?key=${KEY}`, { ...report, url: 'x' });
    expect(bad.status).toBe(400);
    const notJson = await post(s.app, `/v1/widget-errors?key=${KEY}`, '{nope');
    expect(notJson.status).toBe(400);
  });

  it('is rate limited per IP', async () => {
    const s = await setup({
      config: {
        ...readIngestConfig({ IP_HASH_SECRET: 'test' }),
        widgetErrorIpRateLimitPerMinute: 2,
      },
    });
    const send = () => post(s.app, `/v1/widget-errors?key=${KEY}`, report);
    expect((await send()).status).toBe(204);
    expect((await send()).status).toBe(204);
    expect((await send()).status).toBe(429);
  });
});

describe('setContext() values', () => {
  it('are stored on the evidence, redacted', async () => {
    const s = await setup();
    const res = await post(
      s.app,
      '/v1/submissions',
      payload({
        evidence: {
          ...payload().evidence,
          context: { plan: 'pro', seats: 12, beta: true, contact: 'ops@example.com' },
        },
      }),
    );
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const [row] = await s.db.select().from(evidence).where(eq(evidence.submissionId, id));
    expect(row?.context).toEqual({ plan: 'pro', seats: 12, beta: true, contact: '[email]' });
  });

  it('are limited in size', async () => {
    const s = await setup();
    const context = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, i]));
    const res = await post(
      s.app,
      '/v1/submissions',
      payload({ evidence: { ...payload().evidence, context } }),
    );
    expect(res.status).toBe(400);
  });
});
