import { describe, expect, it } from 'vitest';
import { canReset } from '../src/scripts/reset';

describe('db:reset guard', () => {
  it('allows local databases', () => {
    expect(canReset('postgres://u:p@localhost:5432/otto', {})).toBe(true);
    expect(canReset('postgres://u:p@127.0.0.1/otto', {})).toBe(true);
  });

  it('refuses remote databases unless explicitly allowed', () => {
    const neon = 'postgresql://u:p@ep-example.eu-central-1.aws.neon.tech/neondb';
    expect(canReset(neon, {})).toBe(false);
    expect(canReset(neon, { OTTO_ALLOW_DB_RESET: '1' })).toBe(true);
  });
});
