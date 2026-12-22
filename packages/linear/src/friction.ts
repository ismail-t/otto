import { FRICTION_ISSUES, type FrictionKind } from '@otto/types';
import { TITLE_MAX } from './issue';

/*
 * What Otto writes into Linear for friction (P-01 → Linear): a page and
 * element where people keep getting stuck, found from how they use the site
 * rather than from feedback anyone sent. Built only from stored signals, which
 * hold a page without its query, a CSS selector and a redacted error message.
 */

export interface FrictionHotspot {
  kind: FrictionKind;
  /** Host and path, with ID-like parts replaced by `:id`. */
  url: string;
  /** CSS selector of the element, or empty. */
  selector: string;
  /** Repeated errors: the redacted message, or empty. */
  error: string;
  /** Signals in the last `FRICTION_ISSUES.windowDays` days. */
  count: number;
  /** Per-day counts, oldest first, as `YYYY-MM-DD`. */
  days: { day: string; count: number }[];
  projectName: string;
  /** "Something not working here?" on this page and signal, same window. */
  prompts: { shown: number; answered: number; dismissed: number; muted: number };
}

const KIND_TEXT: Partial<Record<FrictionKind, { label: string; explain: string }>> = {
  rage_click: {
    label: 'Rage clicks',
    explain: 'someone clicked the same thing three or more times within a second',
  },
  repeated_error: {
    label: 'Repeated error',
    explain: 'the same error happened twice within 30 seconds',
  },
  failed_request_after_action: {
    label: 'Action failed',
    explain: 'a request failed within 2 seconds of a click',
  },
};

function kindText(kind: FrictionKind) {
  return (
    KIND_TEXT[kind] ?? { label: kind.replaceAll('_', ' '), explain: kind.replaceAll('_', ' ') }
  );
}

/** The path part of `host/path`, for short titles. */
function pathOf(url: string): string {
  const slash = url.indexOf('/');
  return slash === -1 ? '/' : url.slice(slash);
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function code(value: string): string {
  return `\`${value.replaceAll('`', "'").replaceAll('|', '\\|').replaceAll('\n', ' ')}\``;
}

export function frictionTitle(h: Pick<FrictionHotspot, 'kind' | 'url' | 'selector' | 'error'>) {
  const page = pathOf(h.url);
  switch (h.kind) {
    case 'rage_click':
      return clip(`People keep clicking ${h.selector || 'the same thing'} on ${page}`, TITLE_MAX);
    case 'repeated_error':
      return clip(`Repeated error on ${page}: ${h.error || 'unknown error'}`, TITLE_MAX);
    case 'failed_request_after_action':
      return clip(
        h.selector ? `Clicking ${h.selector} fails on ${page}` : `Actions fail on ${page}`,
        TITLE_MAX,
      );
    default:
      return clip(`People get stuck on ${page}`, TITLE_MAX);
  }
}

/** Linear priority from how often it happens: 2 high, 3 medium, 4 low. */
export function frictionPriority(count: number): number {
  if (count >= FRICTION_ISSUES.threshold * 5) return 2;
  if (count >= FRICTION_ISSUES.threshold * 2) return 3;
  return 4;
}

function shortDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function promptLine(p: FrictionHotspot['prompts']): string {
  if (!p.shown) return '';
  const parts = [`${p.answered} sent feedback`, `${p.dismissed} closed it`];
  if (p.muted) parts.push(`${p.muted} asked not to be asked again`);
  return `**When Otto asked “Something not working here?”** on this page: shown ${p.shown} ${
    p.shown === 1 ? 'time' : 'times'
  }; ${parts.join(', ')}. Feedback people sent arrives as its own issue.`;
}

export function frictionDescription(
  h: FrictionHotspot,
  options: { previousIdentifier?: string } = {},
): string {
  const { label, explain } = kindText(h.kind);
  const days = FRICTION_ISSUES.windowDays;
  const parts: string[] = [];
  parts.push(
    `People seem stuck on **${h.url}**: ${label.toLowerCase()} **${h.count} times** in the last ${days} days (${explain}).`,
  );
  if (options.previousIdentifier) {
    parts.push(`This came back after ${options.previousIdentifier} was closed.`);
  }

  const rows: [string, string][] = [
    ['What happened', label],
    ['Page', code(h.url)],
  ];
  if (h.selector) rows.push(['Element', code(h.selector)]);
  if (h.error) rows.push(['Error', code(h.error)]);
  rows.push([`Last ${days} days`, String(h.count)], ['Project', h.projectName]);
  parts.push(['| | |', '| --- | --- |', ...rows.map(([k, v]) => `| ${k} | ${v} |`)].join('\n'));

  if (h.days.length) {
    parts.push(`**By day:** ${h.days.map((d) => `${shortDay(d.day)}: ${d.count}`).join(' · ')}`);
  }
  const prompts = promptLine(h.prompts);
  if (prompts) parts.push(prompts);
  parts.push(
    `---\nFound by Otto from how people use the site, not from feedback anyone sent. Otto checks once a day and adds a comment here, at most once a week, while it keeps happening.`,
  );
  return parts.join('\n\n');
}

export function frictionComment(h: Pick<FrictionHotspot, 'count'>, previousCount: number): string {
  const days = FRICTION_ISSUES.windowDays;
  const trend =
    h.count > previousCount ? 'up from' : h.count < previousCount ? 'down from' : 'same as';
  return `Still happening: **${h.count} times** in the last ${days} days (${trend} ${previousCount} when Otto last checked).`;
}
