import { uuidv7 } from 'uuidv7';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** Crockford base32: no I, L, O or U, so refs are easy to read aloud. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Uniform random string from `alphabet`, using rejection sampling to avoid bias. */
function randomString(alphabet: string, length: number): string {
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < limit) out += alphabet[byte % alphabet.length];
      if (out.length === length) break;
    }
  }
  return out;
}

export const newId = (): string => uuidv7();

export const PUBLIC_KEY_PATTERN = /^pk_(live|test)_[0-9A-Za-z]{24}$/;

/** Public project key for the install snippet (W-01). Only allows submitting. */
export function generatePublicKey(mode: 'live' | 'test' = 'live'): string {
  return `pk_${mode}_${randomString(BASE62, 24)}`;
}

export const SUBMISSION_REF_PATTERN = /^OT-[0-9A-HJKMNP-TV-Z]{6}$/;

/**
 * Short submission reference for the receipt (N-03), unique per workspace.
 * About a billion values: the caller retries on the rare unique violation.
 */
export function generateRef(): string {
  return `OT-${randomString(CROCKFORD, 6)}`;
}
