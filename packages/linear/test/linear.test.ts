import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  authorizeUrl,
  createLinearApi,
  decryptSecret,
  EncryptionKeyError,
  encryptSecret,
  exchangeCode,
  type IssueReport,
  isAlreadyExists,
  issueDescription,
  issueLabels,
  issuePriority,
  issueTitle,
  LinearAuthError,
  LinearUnavailableFeatureError,
  linearIdFor,
  mergeBody,
  parseEncryptionKey,
  readLinearConfig,
  refreshTokens,
  retrying,
  revokeToken,
  signWebhook,
  verifyWebhook,
  withRetry,
} from '../src';
import { createFakeLinear, type FakeLinear, fakeAccessToken } from '../src/testing';

const KEY = parseEncryptionKey('a'.repeat(64));

describe('token encryption', () => {
  it('round-trips and never stores the token in the clear', () => {
    const stored = encryptSecret('lin_oauth_secret', KEY);
    expect(stored).not.toContain('lin_oauth_secret');
    expect(stored.startsWith('v1.')).toBe(true);
    expect(decryptSecret(stored, KEY)).toBe('lin_oauth_secret');
    // Same input, different ciphertext (fresh IV each time).
    expect(encryptSecret('lin_oauth_secret', KEY)).not.toBe(stored);
  });

  it('refuses a tampered value or a wrong key', () => {
    const stored = encryptSecret('secret', KEY);
    const tampered = `${stored.slice(0, -2)}AA`;
    expect(() => decryptSecret(tampered, KEY)).toThrow();
    expect(() => decryptSecret(stored, parseEncryptionKey('b'.repeat(64)))).toThrow();
  });

  it('needs a 32-byte key, and production must set one', () => {
    expect(() => parseEncryptionKey('short')).toThrow(EncryptionKeyError);
    expect(parseEncryptionKey(Buffer.alloc(32, 1).toString('base64'))).toHaveLength(32);
    const env = { LINEAR_CLIENT_ID: 'id', LINEAR_CLIENT_SECRET: 's' };
    expect(readLinearConfig(env, 'http://localhost:3000')?.encryptionKey).toHaveLength(32);
    expect(() =>
      readLinearConfig({ ...env, NODE_ENV: 'production' }, 'https://otto.example'),
    ).toThrow(EncryptionKeyError);
    expect(readLinearConfig({}, 'http://localhost:3000')).toBeUndefined();
  });
});

describe('stable Linear IDs', () => {
  it('gives the same UUID for the same thing, and a different one otherwise', () => {
    const a = linearIdFor('issue', 'sub-1');
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(linearIdFor('issue', 'sub-1')).toBe(a);
    expect(linearIdFor('issue', 'sub-2')).not.toBe(a);
    expect(linearIdFor('comment', 'sub-1')).not.toBe(a);
  });
});

describe('webhook checks', () => {
  const secret = 'whsec_test';
  const now = 1_766_400_000_000;
  const body = JSON.stringify({
    action: 'update',
    type: 'Issue',
    webhookTimestamp: now,
    data: { id: 'i1' },
  });

  it('accepts a correctly signed, fresh delivery', () => {
    const check = verifyWebhook(body, signWebhook(body, secret), secret, now + 1000);
    expect(check).toMatchObject({ ok: true, payload: { type: 'Issue', data: { id: 'i1' } } });
  });

  it('refuses a wrong signature, a changed body, an old delivery or no secret', () => {
    const sig = signWebhook(body, secret);
    expect(verifyWebhook(body, signWebhook(body, 'other'), secret, now)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(verifyWebhook(`${body} `, sig, secret, now)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(verifyWebhook(body, null, secret, now)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verifyWebhook(body, sig, secret, now + 61_000)).toEqual({ ok: false, reason: 'stale' });
    expect(verifyWebhook(body, sig, undefined, now)).toEqual({ ok: false, reason: 'no_secret' });
  });
});

const report = (over: Partial<IssueReport> = {}): IssueReport => ({
  ref: 'OT-ABC123',
  reportUrl: 'https://otto.example/workspaces/aux/reports/OT-ABC123',
  text: 'Export button does nothing\nI clicked it three times.',
  translatedText: null,
  type: 'bug',
  source: 'manual',
  priority: null,
  needsTriage: false,
  possibleDuplicate: false,
  ai: {
    title: 'Export to CSV does nothing on the reports page',
    summary: 'Clicking Export on the reports page does nothing.',
    reproSteps: [
      { text: 'Open the reports page', source: { kind: 'trail', index: 0 } },
      { text: 'Click Export', source: { kind: 'report', quote: 'I clicked it three times' } },
    ],
    expected: 'A CSV downloads',
    actual: 'Nothing happens',
    severity: 'high',
    severityReasons: 'Blocks a core task',
    area: 'Reports',
    missingInfo: [],
  },
  reporterName: 'Ada Park',
  account: { name: 'Northwind', plan: 'pro' },
  env: {
    url: 'https://app.example.com/reports',
    browser: 'Chrome',
    browserVersion: '143',
    os: 'macOS',
    viewport: { width: 1440, height: 900 },
    pixelRatio: 2,
    appVersion: '2026.12.1',
  },
  trail: [{ kind: 'route_change', to: '/reports', at: '2026-12-22T10:00:00Z' }],
  topError: 'TypeError: cannot read properties of undefined',
  failedRequest: 'POST /api/export 500',
  screenshotUrl: 'https://uploads.linear.app/x/shot.png',
  ...over,
});

describe('issue text', () => {
  it('uses the AI title, capped at 80 characters', () => {
    expect(issueTitle(report())).toBe('Export to CSV does nothing on the reports page');
    const long = issueTitle(report({ ai: { ...report().ai!, title: 'x'.repeat(120) } }));
    expect(long).toHaveLength(80);
    expect(issueTitle(report({ ai: null }))).toBe('Export button does nothing');
  });

  it('writes the summary, cited steps, quote, screenshot, environment and a link back', () => {
    const d = issueDescription(report());
    expect(d).toContain('Clicking Export on the reports page does nothing.');
    expect(d).toContain('1. Open the reports page _(Went to /reports)_');
    expect(d).toContain('2. Click Export _(they said: “I clicked it three times”)_');
    expect(d).toContain('> Export button does nothing\n> I clicked it three times.');
    expect(d).toContain('— Ada Park (Northwind, pro plan)');
    expect(d).toContain('![Screenshot](https://uploads.linear.app/x/shot.png)');
    expect(d).toContain('| Browser | Chrome 143 on macOS |');
    expect(d).toContain('Failed request: `POST /api/export 500`');
    expect(d).toContain('[OT-ABC123](https://otto.example/workspaces/aux/reports/OT-ABC123)');
  });

  it('includes follow-up questions and answers under what they said [P-07]', () => {
    const d = issueDescription(
      report({
        followups: [
          { question: 'What were you trying to do?', answer: 'Export the filtered list' },
          { question: 'What did you expect?' },
        ],
      }),
    );
    expect(d).toContain('**What were you trying to do?**\n> Export the filtered list');
    expect(d).toContain('**What did you expect?**\n_Skipped_');
    expect(d.indexOf('What were you trying to do?')).toBeLessThan(d.indexOf('— Ada Park'));
  });

  it('never includes an email address it was not given, and names anonymous reporters as such', () => {
    const d = issueDescription(report({ reporterName: null, account: null }));
    expect(d).toContain('— Anonymous');
    expect(d).not.toMatch(/@[a-z0-9.-]+\.[a-z]{2,}/i);
  });

  it('marks reports the AI could not read, keeping the reporter’s words', () => {
    const r = report({ ai: null, needsTriage: true });
    expect(issueDescription(r)).toContain('**Needs triage:**');
    expect(issueLabels(r)).toContain('needs-triage');
    expect(issuePriority(r)).toBe(0);
  });

  it('labels type, source, proactive prompts and possible duplicates', () => {
    expect(issueLabels(report())).toEqual(['Bug', 'source:feedback']);
    expect(issueLabels(report({ source: 'friction', possibleDuplicate: true }))).toEqual([
      'Bug',
      'source:feedback',
      'proactive',
      'possible-duplicate',
    ]);
  });

  it('maps severity to Linear priority unless the pipeline set one', () => {
    expect(issuePriority(report())).toBe(2);
    expect(issuePriority(report({ priority: 1 }))).toBe(1);
  });

  it('keeps table cells on one line', () => {
    const d = issueDescription(report({ env: { ...report().env!, url: 'https://x.test/a|b' } }));
    expect(d).toContain('| Page | https://x.test/a\\|b |');
  });

  it('writes a customer request, or a comment when those are unavailable', () => {
    const r = report();
    expect(mergeBody(r, false)).toMatch(/^Ada Park \(Northwind, pro plan\) via Otto/);
    expect(mergeBody(r, true)).toMatch(/^Someone else sent this feedback through Otto/);
  });
});

describe('retries', () => {
  it('waits out a rate limit, then succeeds', async () => {
    const fake = createFakeLinear();
    const api = retrying(
      createLinearApi({ accessToken: fakeAccessToken(fake), apiUrl: await fake.listen() }),
      {
        sleep: async () => {},
      },
    );
    fake.state.rateLimitNext = 2;
    expect((await api.teams()).map((t) => t.key)).toEqual(['ENG']);
    expect(fake.state.calls).toEqual(['OttoTeams', 'OttoTeams', 'OttoTeams']);
    await fake.close();
  });

  it('does not retry mistakes', async () => {
    let calls = 0;
    await expect(
      withRetry(async () => {
        calls++;
        throw new Error('bad input');
      }),
    ).rejects.toThrow('bad input');
    expect(calls).toBe(1);
  });
});

describe('Linear API against the fake', () => {
  let fake: FakeLinear;
  let apiUrl: string;
  beforeAll(async () => {
    fake = createFakeLinear();
    apiUrl = await fake.listen();
  });
  afterAll(() => fake.close());

  const config = () => ({
    ...readLinearConfig(
      {
        LINEAR_CLIENT_ID: 'cid',
        LINEAR_CLIENT_SECRET: 'csecret',
        LINEAR_API_URL: apiUrl,
        LINEAR_OAUTH_URL: apiUrl,
      },
      'http://localhost:3000',
    )!,
  });

  it('connects with OAuth as the app, then refreshes and revokes', async () => {
    const url = new URL(authorizeUrl(config(), 'state-1'));
    expect(url.searchParams.get('actor')).toBe('app');
    expect(url.searchParams.get('scope')).toContain('customer:write');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/linear/callback');

    const approved = await fetch(url, { redirect: 'manual' });
    const back = new URL(approved.headers.get('location')!);
    expect(back.searchParams.get('state')).toBe('state-1');
    const tokens = await exchangeCode(config(), back.searchParams.get('code')!);
    expect(tokens.accessToken).toMatch(/^access-/);
    expect(tokens.scopes).toContain('issues:create');
    await expect(exchangeCode(config(), back.searchParams.get('code')!)).rejects.toThrow(
      'invalid_grant',
    );

    const renewed = await refreshTokens(config(), tokens.refreshToken!);
    expect(renewed.accessToken).not.toBe(tokens.accessToken);
    expect(await revokeToken(config(), renewed.accessToken)).toBe(true);
    expect(fake.state.revoked).toContain(renewed.accessToken);
  });

  it('creates an issue with labels and a screenshot, once, however often it is retried', async () => {
    const api = createLinearApi({ accessToken: fakeAccessToken(fake), apiUrl });
    expect(await api.organization()).toMatchObject({ name: 'Otto Test' });
    const bug = await api.ensureLabel('bug', '#000');
    expect(bug).toBe('label-bug');
    const feedback = await api.ensureLabel('source:feedback', '#17785A');
    expect(await api.ensureLabel('source:feedback', '#17785A')).toBe(feedback);

    const asset = await api.uploadFile({
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'image/png',
      filename: 'OT-1.png',
    });
    expect(asset).toMatch(/^https:\/\/uploads\.linear\.app\//);
    expect([...fake.state.uploads.values()][0]?.bytes).toBe(3);

    const id = linearIdFor('issue', 'sub-x');
    const input = {
      id,
      teamId: 'team-eng',
      title: 'T',
      description: 'D',
      priority: 2,
      labelIds: [bug],
    };
    const issue = await api.createIssue(input);
    expect(issue).toMatchObject({ id, identifier: 'ENG-1', stateType: 'triage' });
    const again = await api.createIssue(input).catch((e) => e);
    expect(isAlreadyExists(again)).toBe(true);
    expect(fake.state.issues.size).toBe(1);

    await api.createAttachment({
      id: linearIdFor('a', 'x'),
      issueId: id,
      title: 'OT-1',
      subtitle: 's',
      url: 'https://o/r',
    });
    expect(fake.state.attachments).toHaveLength(1);
  });

  it('falls back when customer requests are not on the plan', async () => {
    const api = createLinearApi({ accessToken: fakeAccessToken(fake), apiUrl });
    const [issue] = [...fake.state.issues.values()];
    await api.createCustomerRequest({
      id: linearIdFor('n', '1'),
      issueId: issue!.id,
      body: 'b',
      attachmentUrl: 'https://o/1',
    });
    expect(fake.state.customerRequests).toHaveLength(1);
    fake.state.customerRequestsEnabled = false;
    await expect(
      api.createCustomerRequest({
        id: linearIdFor('n', '2'),
        issueId: issue!.id,
        body: 'b',
        attachmentUrl: 'https://o/2',
      }),
    ).rejects.toBeInstanceOf(LinearUnavailableFeatureError);
    fake.state.customerRequestsEnabled = true;
  });

  it('reads changed issues, including duplicates marked in Linear', async () => {
    const api = createLinearApi({ accessToken: fakeAccessToken(fake), apiUrl });
    const since = new Date(Date.now() - 60_000);
    const [issue] = [...fake.state.issues.values()];
    fake.update(issue!.id, { stateType: 'canceled', duplicateOfId: 'other-issue' });
    const { issues } = await api.issuesUpdatedSince(since);
    expect(issues[0]).toMatchObject({
      stateType: 'canceled',
      duplicateOfId: 'other-issue',
      customerCount: 1,
    });
    expect((await api.issuesByIds([issue!.id]))[0]?.identifier).toBe('ENG-1');
    expect(await api.issue('missing')).toBeUndefined();
  });

  it('reports a revoked token as an auth error', async () => {
    const api = createLinearApi({ accessToken: 'not-a-token', apiUrl });
    await expect(api.teams()).rejects.toBeInstanceOf(LinearAuthError);
  });
});
