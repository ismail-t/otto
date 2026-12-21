import {
  evidence,
  hostAccounts,
  reporters,
  SUBMISSION_REF_PATTERN,
  submissionEvents,
  submissions,
} from '@otto/db';
import { seedIds } from '@otto/db/seed';
import type { ApiError, SubmissionReceipt } from '@otto/types';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, DEMO_KEY, ORIGIN, payload, post, setup } from './setup';

type Setup = Awaited<ReturnType<typeof setup>>;

describe('POST /v1/submissions', () => {
  let s: Setup;
  beforeAll(async () => {
    s = await setup();
  });
  afterAll(() => s.close());

  it('stores a submission and returns a receipt [N-03]', async () => {
    const res = await post(s.app, '/v1/submissions', payload({ type: 'bug' }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as SubmissionReceipt;
    expect(body.ref).toMatch(SUBMISSION_REF_PATTERN);
    expect(body.status).toBe('new');

    const [row] = await s.db.select().from(submissions).where(eq(submissions.id, body.id));
    expect(row).toMatchObject({
      workspaceId: seedIds.aux,
      projectId: seedIds.auxWebsite,
      type: 'bug',
      typeSource: 'user',
      source: 'manual',
      status: 'new',
    });
    const [ev] = await s.db.select().from(evidence).where(eq(evidence.submissionId, body.id));
    expect(ev?.trail).toHaveLength(1);
    const events = await s.db
      .select()
      .from(submissionEvents)
      .where(eq(submissionEvents.submissionId, body.id));
    expect(events.map((e) => e.kind)).toEqual(['created']);
    expect(s.events.at(-1)).toEqual({
      submissionId: body.id,
      workspaceId: seedIds.aux,
      projectId: seedIds.auxWebsite,
    });
  });

  it('leaves the type unset when the reporter skips it [W-06]', async () => {
    const res = await post(s.app, '/v1/submissions', payload());
    const { id } = (await res.json()) as SubmissionReceipt;
    const [row] = await s.db.select().from(submissions).where(eq(submissions.id, id));
    expect(row?.type).toBeNull();
    expect(row?.typeSource).toBeNull();
  });

  it('is idempotent on clientId: a retry returns the same receipt', async () => {
    const body = payload();
    const first = await post(s.app, '/v1/submissions', body);
    const second = await post(s.app, '/v1/submissions', body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    const rows = await s.db
      .select()
      .from(submissions)
      .where(eq(submissions.clientId, body.clientId));
    expect(rows).toHaveLength(1);
  });

  it('redacts PII before storing anything [A-05]', async () => {
    const res = await post(
      s.app,
      '/v1/submissions',
      payload({
        text: 'Charged twice on 4111 1111 1111 1111, reach me at jane@example.com or +27 82 123 4567',
        evidence: {
          env: {
            url: `${ORIGIN}/billing?invoice=INV-77&email=jane@example.com`,
            title: 'Billing — jane@example.com',
            viewport: { width: 1, height: 1 },
            pixelRatio: 1,
          },
          console: [{ level: 'error', message: 'auth failed: Bearer abcdef1234567890', at: at() }],
          network: [
            {
              method: 'GET',
              url: '/api/user?email=jane@example.com',
              status: 404,
              durationMs: 9,
              at: at(),
            },
          ],
          trail: [{ kind: 'click', selector: '#id', text: 'ID 8001015009087', at: at() }],
        },
      }),
    );
    const { id } = (await res.json()) as SubmissionReceipt;
    const rows = await s.db.execute(sql`
      select row_to_json(s)::text || row_to_json(e)::text || row_to_json(ev)::text as dump
      from submissions s
      join evidence e on e.submission_id = s.id
      join submission_events ev on ev.submission_id = s.id
      where s.id = ${id}
    `);
    const dump = String((rows.rows[0] as { dump: string }).dump);
    for (const secret of [
      '4111',
      'jane@example.com',
      '82 123 4567',
      'abcdef1234567890',
      'INV-77',
      '8001015009087',
    ]) {
      expect(dump, secret).not.toContain(secret);
    }
    const [row] = await s.db.select().from(submissions).where(eq(submissions.id, id));
    expect(row?.text).toBe('Charged twice on [card], reach me at [email] or [phone]');
    expect(row?.url).toBe(`${ORIGIN}/billing?invoice=&email=`);
    const [ev] = await s.db
      .select()
      .from(submissionEvents)
      .where(eq(submissionEvents.submissionId, id));
    expect(ev?.data).toMatchObject({
      // Emails inside URL query values are emptied, not counted as [email].
      redactions: { card: 1, email: 2, phone: 1, token: 1, 'id-number': 1 },
    });
  });

  it('creates and updates identified reporters and accounts [C-08]', async () => {
    const user = {
      id: 'user_new_1',
      name: 'Nia',
      email: 'nia@acme.test',
      traits: { role: 'owner' },
    };
    const account = { id: 'acc_acme', name: 'Acme', plan: 'pro', mrrCents: 12_000 };
    await post(s.app, '/v1/submissions', payload({ user, account }));
    await post(
      s.app,
      '/v1/submissions',
      payload({ user: { id: 'user_new_1' }, account: { id: 'acc_acme', plan: 'enterprise' } }),
    );

    const [rep] = await s.db.select().from(reporters).where(eq(reporters.externalId, 'user_new_1'));
    // A later identify() without name or email keeps the earlier values.
    expect(rep).toMatchObject({ name: 'Nia', email: 'nia@acme.test', traits: { role: 'owner' } });
    const [acc] = await s.db
      .select()
      .from(hostAccounts)
      .where(eq(hostAccounts.externalId, 'acc_acme'));
    expect(acc).toMatchObject({ name: 'Acme', plan: 'enterprise', mrrCents: 12_000 });
    expect(rep?.hostAccountId).toBe(acc?.id);
  });

  it('keeps one anonymous reporter per anonymousId, with the optional email [W-09]', async () => {
    await post(s.app, '/v1/submissions', payload({ anonymousId: 'anon_same_1' }));
    await post(
      s.app,
      '/v1/submissions',
      payload({ anonymousId: 'anon_same_1', email: 'visitor@x.test' }),
    );
    const rows = await s.db
      .select()
      .from(reporters)
      .where(eq(reporters.anonymousId, 'anon_same_1'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.email).toBe('visitor@x.test');
  });

  it('accepts a submission with no reporter at all', async () => {
    const { anonymousId: _drop, ...body } = payload();
    const res = await post(s.app, '/v1/submissions', body);
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as SubmissionReceipt;
    const [row] = await s.db.select().from(submissions).where(eq(submissions.id, id));
    expect(row?.reporterId).toBeNull();
  });

  it('links a friction prompt and rejects one from another workspace', async () => {
    const ok = await post(
      s.app,
      '/v1/submissions',
      payload({ source: 'friction', promptEventId: '0193e000-0008-7000-8000-000000000001' }),
    );
    expect(ok.status).toBe(201);
    const bad = await post(
      s.app,
      '/v1/submissions',
      payload({ promptEventId: '0193e000-0008-7000-8000-0000000000ff' }),
    );
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as ApiError).error.code).toBe('invalid_prompt_event');
  });

  it('accepts a screenshot key issued for this project and rejects others', async () => {
    const ticket = await post(s.app, '/v1/uploads', {
      contentType: 'image/png',
      contentLength: 2048,
    });
    const { key } = (await ticket.json()) as { key: string };
    const ok = await post(s.app, '/v1/submissions', payload({ screenshotKey: key }));
    expect(ok.status).toBe(201);
    const { id } = (await ok.json()) as SubmissionReceipt;
    const [ev] = await s.db.select().from(evidence).where(eq(evidence.submissionId, id));
    expect(ev?.screenshotKey).toBe(key);

    const foreign = key.replace(seedIds.auxWebsite, seedIds.demoApp);
    for (const screenshotKey of [foreign, 'anything.png', `${key}/../x.png`]) {
      const res = await post(s.app, '/v1/submissions', payload({ screenshotKey }));
      expect(res.status, screenshotKey).toBe(400);
      expect(((await res.json()) as ApiError).error.code).toBe('invalid_screenshot_key');
    }
  });

  it('rejects invalid payloads with field errors', async () => {
    const res = await post(s.app, '/v1/submissions', { ...payload(), text: '', type: 'rant' });
    expect(res.status).toBe(400);
    const body = (await res.json()) as ApiError;
    expect(body.error.code).toBe('invalid_payload');
    expect(Object.keys(body.error.fields ?? {})).toEqual(expect.arrayContaining(['text', 'type']));
  });

  it('rejects typed input values in the trail [C-07]', async () => {
    const body = payload();
    const res = await post(s.app, '/v1/submissions', {
      ...body,
      evidence: {
        ...body.evidence,
        trail: [{ kind: 'click', selector: '#pw', value: 'hunter2', at: at() }],
      },
    });
    expect(res.status).toBe(400);
  });

  it('rejects malformed JSON', async () => {
    const res = await post(s.app, '/v1/submissions', '{"text":');
    expect(res.status).toBe(400);
    expect(((await res.json()) as ApiError).error.code).toBe('invalid_json');
  });

  it('rejects bodies over the size limit with 413', async () => {
    const res = await post(s.app, '/v1/submissions', payload({ text: 'x'.repeat(300 * 1024) }));
    expect(res.status).toBe(413);
    expect(((await res.json()) as ApiError).error.code).toBe('payload_too_large');
  });

  it('keeps workspaces apart: the demo key writes to the demo workspace only', async () => {
    const res = await post(s.app, '/v1/submissions', payload(), { 'x-otto-key': DEMO_KEY });
    const { id } = (await res.json()) as SubmissionReceipt;
    const [row] = await s.db.select().from(submissions).where(eq(submissions.id, id));
    expect(row?.workspaceId).toBe(seedIds.demo);
    expect(row?.projectId).toBe(seedIds.demoApp);
  });
});
