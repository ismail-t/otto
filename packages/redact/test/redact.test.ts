import { describe, expect, it } from 'vitest';
import { createRedactor, ibanValid, luhnValid, redactText, redactUrl, saIdValid } from '../src';
import { redactSubmission } from '../src/evidence';

const at = '2026-12-21T10:00:00.000Z';

describe('checksums', () => {
  it('validates Luhn, SA ID numbers and IBANs', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(saIdValid('8001015009087')).toBe(true);
    expect(saIdValid('8013015009087')).toBe(false); // month 13
    expect(ibanValid('GB82 WEST 1234 5698 7654 32')).toBe(true);
    expect(ibanValid('GB82 WEST 1234 5698 7654 33')).toBe(false);
  });
});

describe('redactText', () => {
  it.each([
    ['email', 'contact jane.doe+otto@example.co.za now', 'contact [email] now'],
    ['Visa card', 'card 4111 1111 1111 1111 declined', 'card [card] declined'],
    ['card with hyphens', 'paid with 5555-5555-5555-4444', 'paid with [card]'],
    ['SA ID number', 'my ID is 8001015009087', 'my ID is [id-number]'],
    ['IBAN', 'send to GB82 WEST 1234 5698 7654 32 please', 'send to [iban] please'],
    ['international phone', 'call +27 82 123 4567', 'call [phone]'],
    ['SA local phone', 'call 082 123 4567 after 5', 'call [phone] after 5'],
    [
      'JWT',
      'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghijk here',
      'token [token] here',
    ],
    ['Bearer header', 'Authorization: Bearer abc123def456ghi', 'Authorization: Bearer [token]'],
    ['password assignment', 'login failed password=hunter2hunter', 'login failed password=[token]'],
    ['Stripe key', 'key sk_live_51Habcdefghijklmnop', 'key [token]'],
    ['AWS key', 'AKIAIOSFODNN7EXAMPLE leaked', '[token] leaked'],
    ['Neon password', 'postgres://u:npg_wKn0zS4aVorX@host/db', 'postgres://u:[token]@host/db'],
  ])('redacts %s', (_label, input, expected) => {
    expect(redactText(input)).toBe(expected);
  });

  it.each([
    ['a millisecond timestamp', 'at 1766300000000 the request failed'],
    ['an order number that fails Luhn', 'order 4111111111111112 not found'],
    ['a short number', 'error code 500 on row 12345'],
    ['an ISO date', 'since 2026-12-21'],
    ['a UUID', 'id 0193e000-0009-7000-8000-000000000001'],
    ['a version number', 'app 2026.12.1 build 4521'],
  ])('keeps %s', (_label, input) => {
    expect(redactText(input)).toBe(input);
  });

  it('counts what it redacts', () => {
    const r = createRedactor();
    r.text('a@b.co and c@d.co, card 4111111111111111');
    expect(r.counts).toEqual({ email: 2, card: 1 });
  });
});

describe('redactUrl', () => {
  it('empties query values and keeps keys [C-06]', () => {
    expect(redactUrl('https://app.example.com/reports?filter=acme&email=a@b.co')).toBe(
      'https://app.example.com/reports?filter=&email=',
    );
  });

  it('handles relative URLs', () => {
    expect(redactUrl('/api/export?token=abc')).toBe('/api/export?token=');
  });

  it('drops fragments that carry values, keeps plain anchors', () => {
    expect(redactUrl('https://x.test/cb#access_token=abc&state=1')).toBe('https://x.test/cb');
    expect(redactUrl('https://x.test/docs#install')).toBe('https://x.test/docs#install');
  });

  it('redacts secrets and PII in the path but keeps UUIDs', () => {
    expect(redactUrl('https://x.test/reset/a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8')).toBe(
      'https://x.test/reset/[token]',
    );
    expect(redactUrl('https://x.test/users/jane@example.com/edit')).toBe(
      'https://x.test/users/%5Bemail%5D/edit',
    );
    const withUuid = 'https://x.test/items/0193e000-0009-7000-8000-000000000001';
    expect(redactUrl(withUuid)).toBe(withUuid);
  });
});

describe('redactSubmission [A-05]', () => {
  it('redacts text, console, network, trail, element and env', () => {
    const { value, counts } = redactSubmission({
      text: 'Charged twice on 4111 1111 1111 1111, email me at jane@example.com',
      url: 'https://app.test/billing?invoice=INV-9',
      evidence: {
        env: {
          url: 'https://app.test/billing?invoice=INV-9',
          title: 'Billing for jane@example.com',
          viewport: { width: 1, height: 1 },
          pixelRatio: 1,
        },
        element: {
          selector: 'button[data-user="jane@example.com"]',
          tagName: 'BUTTON',
          text: 'Pay',
          boundingBox: { x: 0, y: 0, width: 1, height: 1 },
        },
        console: [
          {
            level: 'error',
            message: 'Auth failed for Bearer abcdef123456',
            stack: 'at pay (a.js:1)',
            at,
          },
        ],
        network: [
          { method: 'POST', url: '/api/pay?card=4111111111111111', status: 500, durationMs: 9, at },
        ],
        trail: [
          { kind: 'route_change', from: '/login?next=/x', to: '/billing?invoice=INV-9', at },
          { kind: 'click', selector: '#pay', text: 'Pay jane@example.com', at },
        ],
        annotations: [{ kind: 'text', at: [1, 2], text: 'my card 4111111111111111' }],
      },
    });

    const json = JSON.stringify(value);
    expect(json).not.toContain('jane@example.com');
    expect(json).not.toContain('4111');
    expect(json).not.toContain('abcdef123456');
    expect(json).not.toContain('INV-9');
    expect(value.text).toBe('Charged twice on [card], email me at [email]');
    expect(value.evidence.network[0]?.url).toBe('/api/pay?card=');
    expect(counts.email).toBe(4);
    expect(counts.card).toBe(2);
    expect(counts.token).toBe(1);
  });
});
