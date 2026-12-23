/**
 * "Your feedback": what this person sent from this browser, kept in
 * localStorage only. Never fetched from the server: `identify()` is not
 * verified, so a server list could be read by anyone claiming a user's ID.
 * No status either: Otto never tells people when something is fixed
 * (decided 2026-12-23).
 */

export interface SentItem {
  ref: string;
  /** What they wrote, shortened. */
  text: string;
  /** Epoch ms. */
  at: number;
  /** The signed-in user's ID, else the anonymous ID: each sees only their own. */
  who: string;
}

const MAX_ITEMS = 20;
const KEEP_MS = 180 * 24 * 60 * 60 * 1000;
export const TEXT_MAX = 500;

const keyFor = (projectKey: string) => `otto.sent.${projectKey}`;

function isItem(v: unknown): v is SentItem {
  const i = v as SentItem;
  return (
    typeof i === 'object' &&
    i !== null &&
    typeof i.ref === 'string' &&
    typeof i.text === 'string' &&
    typeof i.at === 'number' &&
    typeof i.who === 'string'
  );
}

function readAll(projectKey: string, now: number): SentItem[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(keyFor(projectKey)) ?? '[]');
    return Array.isArray(list) ? list.filter(isItem).filter((i) => now - i.at < KEEP_MS) : [];
  } catch {
    // Storage blocked (private mode, sandboxed iframe) or bad JSON: no list.
    return [];
  }
}

/** Newest first. */
export function sentBy(projectKey: string, who: string, now = Date.now()): SentItem[] {
  return readAll(projectKey, now).filter((i) => i.who === who);
}

export function remember(projectKey: string, item: SentItem): void {
  try {
    const list = [
      { ...item, text: item.text.slice(0, TEXT_MAX) },
      ...readAll(projectKey, item.at).filter((i) => i.ref !== item.ref),
    ].slice(0, MAX_ITEMS);
    localStorage.setItem(keyFor(projectKey), JSON.stringify(list));
  } catch {
    // Full or blocked storage: the feedback was still sent.
  }
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "just now", "5 minutes ago", "yesterday", "2 weeks ago". */
export function ago(at: number, now = Date.now()): string {
  const diff = now - at;
  if (diff < 60_000) return 'just now';
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  for (const [unit, ms] of UNITS) {
    if (diff >= ms) return format.format(-Math.floor(diff / ms), unit);
  }
  return 'just now';
}
