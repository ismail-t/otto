/**
 * Smoke test for the ingest API against a running server (`pnpm dev`).
 * Uses the seed project key, so the target database must be seeded.
 * Creates real rows in that database, marked with the text "[smoke test]".
 *
 *   pnpm smoke:ingest            # http://localhost:3000
 *   APP_URL=https://… pnpm smoke:ingest
 */
import { loadEnv } from '@otto/db';
import { SEED_PUBLIC_KEYS } from '@otto/db/seed';
import type { SubmissionReceipt, UploadTicket } from '@otto/types';

loadEnv();
const base = (process.env.SMOKE_URL ?? process.env.APP_URL ?? 'http://localhost:3000').replace(
  /\/$/,
  '',
);
const origin = 'http://localhost:3000';
const key = SEED_PUBLIC_KEYS.auxWebsite;
const headers = { 'content-type': 'application/json', origin, 'x-otto-key': key };

// 1×1 transparent PNG
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
}
const timing = (res: Response) =>
  res.headers.get('server-timing')?.replace('total;dur=', '') ?? '?';

const health = await fetch(`${base}/v1/health`).catch(() => undefined);
if (!health) {
  console.error(`No server at ${base}. Start it with \`pnpm dev\` first.`);
  process.exit(1);
}
check('health', health.ok, `${health.status}`);

const preflight = await fetch(`${base}/v1/submissions`, {
  method: 'OPTIONS',
  headers: {
    origin,
    'access-control-request-method': 'POST',
    'access-control-request-headers': 'content-type, x-otto-key',
  },
});
check(
  'CORS preflight',
  preflight.status === 204 && preflight.headers.get('access-control-allow-origin') === origin,
);

let screenshotKey: string | undefined;
const ticketRes = await fetch(`${base}/v1/uploads`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ contentType: 'image/png', contentLength: PNG.byteLength }),
});
if (ticketRes.status === 503) {
  console.log('SKIP  screenshot upload (R2 not configured)');
} else {
  check('upload ticket', ticketRes.status === 201, `${ticketRes.status}, ${timing(ticketRes)} ms`);
  const ticket = (await ticketRes.json()) as UploadTicket;
  const put = await fetch(ticket.url, { method: 'PUT', headers: ticket.headers, body: PNG });
  check('PUT screenshot to R2', put.ok, `${put.status}`);
  if (put.ok) screenshotKey = ticket.key;

  const wrongSize = await fetch(ticket.url, {
    method: 'PUT',
    headers: ticket.headers,
    body: new Uint8Array(PNG.byteLength + 10),
  });
  check('R2 rejects a file of a different size', !wrongSize.ok, `${wrongSize.status}`);
}

const body = {
  clientId: `smoke_${Date.now()}`,
  text: '[smoke test] Export fails; contact smoke@example.com',
  anonymousId: 'anon_smoke_test',
  ...(screenshotKey ? { screenshotKey } : {}),
  evidence: {
    env: {
      url: `${origin}/reports?filter=x`,
      viewport: { width: 1280, height: 800 },
      pixelRatio: 1,
    },
    console: [],
    network: [],
    trail: [{ kind: 'click', selector: '#export', text: 'Export', at: new Date().toISOString() }],
  },
};
const created = await fetch(`${base}/v1/submissions`, {
  method: 'POST',
  headers,
  body: JSON.stringify(body),
});
const receipt = (await created.json()) as SubmissionReceipt;
check(
  'submission created',
  created.status === 201,
  `${created.status}, ref ${receipt.ref}, ${timing(created)} ms`,
);

const retry = await fetch(`${base}/v1/submissions`, {
  method: 'POST',
  headers,
  body: JSON.stringify(body),
});
const again = (await retry.json()) as SubmissionReceipt;
check(
  'retry is idempotent',
  retry.status === 200 && again.ref === receipt.ref,
  `${retry.status}, ${timing(retry)} ms`,
);

const evil = await fetch(`${base}/v1/submissions`, {
  method: 'POST',
  headers: { ...headers, origin: 'https://evil.test' },
  body: JSON.stringify({ ...body, clientId: `smoke_evil_${Date.now()}` }),
});
check('foreign origin rejected', evil.status === 403, `${evil.status}`);

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
