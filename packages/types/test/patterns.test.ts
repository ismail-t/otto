import { describe, expect, it } from 'vitest';
import { matchesAny, matchesPattern } from '../src/index';

describe('page patterns [P-05, P-06]', () => {
  it('matches whole URLs with * wildcards, ignoring case', () => {
    expect(matchesPattern('https://shop.test/Checkout/pay', '*/checkout*')).toBe(true);
    expect(matchesPattern('https://shop.test/cart', '*/checkout*')).toBe(false);
    expect(matchesPattern('https://app.test/a', 'https://app.test/*')).toBe(true);
    expect(matchesPattern('https://evil.test/a', 'https://app.test/*')).toBe(false);
  });

  it('matches patterns starting with / against the path and query only', () => {
    expect(matchesPattern('https://app.test/settings?tab=', '/settings*')).toBe(true);
    expect(matchesPattern('https://app.test/settings', '/settings')).toBe(true);
    expect(matchesPattern('https://app.test/my/settings', '/settings*')).toBe(false);
    expect(matchesPattern('https://app.test', '/')).toBe(true);
  });

  it('treats regex characters literally and blank patterns as no match', () => {
    expect(matchesPattern('https://app.test/a.b', '/a.b')).toBe(true);
    expect(matchesPattern('https://app.test/aXb', '/a.b')).toBe(false);
    expect(matchesPattern('https://app.test/(x)', '/(x)')).toBe(true);
    expect(matchesPattern('https://app.test/', '  ')).toBe(false);
    expect(matchesAny('https://app.test/x', [])).toBe(false);
  });
});
