/**
 * Deterministic PII redaction (A-05). Runs inside the ingest request, so
 * unredacted text is never stored, and again in the worker before any model
 * call. Each match becomes a typed placeholder such as `[email]`.
 *
 * Patterns favour precision over recall where a false positive would destroy
 * useful debugging context (for example, card numbers must pass Luhn).
 */

export const REDACTION_KINDS = ['email', 'token', 'iban', 'id-number', 'card', 'phone'] as const;
export type RedactionKind = (typeof REDACTION_KINDS)[number];
export type RedactionCounts = Partial<Record<RedactionKind, number>>;

export interface Redactor {
  text(value: string): string;
  /** Like `text`, plus query and fragment values scrubbed and secret-looking path segments removed. */
  url(value: string): string;
  /** Matches found so far. */
  readonly counts: RedactionCounts;
}

const placeholder = (kind: RedactionKind) => `[${kind}]`;

// ---------------------------------------------------------------------------
// Checksums
// ---------------------------------------------------------------------------

export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

/** South African ID: YYMMDD, 4 sequence digits, citizenship 0/1, 1 digit, Luhn check digit. */
export function saIdValid(digits: string): boolean {
  if (!/^\d{13}$/.test(digits)) return false;
  const month = Number(digits.slice(2, 4));
  const day = Number(digits.slice(4, 6));
  const citizenship = digits[10];
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (citizenship !== '0' && citizenship !== '1') return false;
  return luhnValid(digits);
}

/** IBAN mod-97 check. */
export function ibanValid(value: string): boolean {
  const iban = value.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of code) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

// ---------------------------------------------------------------------------
// Patterns, applied in this order
// ---------------------------------------------------------------------------

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;

const TOKEN_PATTERNS: RegExp[] = [
  // JSON Web Tokens
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g,
  // Stripe-style and Otto keys: sk_live_…, pk_test_…, rk_live_…
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  // Anthropic / OpenAI style: sk-ant-…, sk-…
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  // AWS access key IDs
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  // GitHub tokens
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  // Slack tokens
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  // Neon / Postgres passwords inside connection strings
  /\bnpg_[A-Za-z0-9]{8,}/g,
];

/** `Bearer abc…`, `Authorization: Basic …`, `password=…`, `api_key: …` */
const CREDENTIAL_ASSIGNMENT =
  /\b(Bearer|Basic|password|passwd|pwd|secret|token|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)(\s*[:=]\s*|\s+)(?!(?:Bearer|Basic)\b)("?)([^\s"',;&]{6,})\3/gi;

const IBAN_CANDIDATE = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g;

/** Runs of 13 to 19 digits, optionally separated by single spaces or hyphens. */
const DIGIT_RUN = /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g;

/** International numbers (+27 82 123 4567) and South African local numbers (082 123 4567). */
const PHONE_INTERNATIONAL = /(?<![\w+])\+\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,5}(?![\w])/g;
const PHONE_SA_LOCAL = /(?<![\w])0[1-8]\d(?:[ .-]?\d{3})(?:[ .-]?\d{4})(?![\w])/g;

/**
 * Card numbers: 14 to 19 digits, a card network prefix (Visa, Mastercard,
 * Amex, Diners, Discover, JCB, UnionPay) and a valid Luhn check. The prefix
 * rule keeps millisecond timestamps and order numbers out.
 */
const CARD_PREFIX = /^(?:4|5[1-5]|2[2-7]|3[47]|3[0689]|35|6|62)/;
export function looksLikeCard(digits: string): boolean {
  return (
    digits.length >= 14 && digits.length <= 19 && CARD_PREFIX.test(digits) && luhnValid(digits)
  );
}

function countDigits(value: string): number {
  let n = 0;
  for (const ch of value) if (ch >= '0' && ch <= '9') n++;
  return n;
}

export function createRedactor(): Redactor {
  const counts: RedactionCounts = {};
  const bump = (kind: RedactionKind) => {
    counts[kind] = (counts[kind] ?? 0) + 1;
    return placeholder(kind);
  };

  function text(value: string): string {
    if (!value) return value;
    let out = value;

    out = out.replace(EMAIL, () => bump('email'));

    for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, () => bump('token'));
    out = out.replace(
      CREDENTIAL_ASSIGNMENT,
      (match, label: string, sep: string, quote: string, secret: string) =>
        secret.startsWith('[') ? match : `${label}${sep}${quote}${bump('token')}${quote}`,
    );

    out = out.replace(IBAN_CANDIDATE, (match) => (ibanValid(match) ? bump('iban') : match));

    out = out.replace(DIGIT_RUN, (match) => {
      const digits = match.replace(/[ -]/g, '');
      if (digits.length === 13 && saIdValid(digits)) return bump('id-number');
      if (looksLikeCard(digits)) return bump('card');
      return match;
    });

    out = out.replace(PHONE_INTERNATIONAL, (match) => {
      const n = countDigits(match);
      return n >= 8 && n <= 15 ? bump('phone') : match;
    });
    out = out.replace(PHONE_SA_LOCAL, () => bump('phone'));

    return out;
  }

  /** Long opaque path segments (session IDs, reset tokens). UUIDs are kept. */
  const SECRET_SEGMENT = /^(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}$/;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function url(value: string): string {
    if (!value) return value;
    let parsed: URL;
    const relative = !/^[a-z][a-z0-9+.-]*:/i.test(value);
    try {
      parsed = new URL(value, 'http://relative.invalid');
    } catch {
      return text(value);
    }

    const scrubbed = new URLSearchParams();
    for (const key of parsed.searchParams.keys()) scrubbed.set(text(key), '');
    const query = scrubbed.size > 0 ? `?${scrubbed.toString()}` : '';

    const path = parsed.pathname
      .split('/')
      .map((segment) => {
        const decoded = safeDecode(segment);
        if (SECRET_SEGMENT.test(decoded) && !UUID.test(decoded)) return bump('token');
        return text(decoded) === decoded ? segment : encodeURIComponent(text(decoded));
      })
      .join('/');

    // Fragments often carry OAuth tokens (#access_token=…); keep only plain anchors.
    const hash = parsed.hash && !parsed.hash.includes('=') ? text(parsed.hash) : '';

    const origin = relative ? '' : `${parsed.protocol}//${parsed.host}`;
    return `${origin}${path}${query}${hash}`;
  }

  return { text, url, counts };
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Redacts one string. */
export function redactText(value: string): string {
  return createRedactor().text(value);
}

/** Redacts one URL. */
export function redactUrl(value: string): string {
  return createRedactor().url(value);
}
