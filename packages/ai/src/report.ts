import type { FeedbackType, SubmissionSource, TrailAction, Traits } from '@otto/types';
import type { ImageMediaType } from './provider';

/**
 * A report as the model sees it. Built by the worker from redacted data only,
 * and without the reporter's identity: no name, email or traits, only the
 * account's plan. The screenshot was masked in the browser.
 */
export interface ReportInput {
  text: string;
  /** The type the reporter picked in the widget, if any. */
  reporterType: FeedbackType | null;
  source: SubmissionSource;
  url: string;
  pageTitle?: string | undefined;
  submittedAt: string;
  element?:
    | {
        selector: string;
        text?: string | undefined;
        tagName: string;
        componentName?: string | undefined;
      }
    | undefined;
  env?:
    | {
        browser?: string | undefined;
        browserVersion?: string | undefined;
        os?: string | undefined;
        viewport?: { width: number; height: number } | undefined;
        locale?: string | undefined;
        appVersion?: string | undefined;
      }
    | undefined;
  console: {
    level: 'error' | 'warn';
    message: string;
    stack?: string | undefined;
    unhandled?: boolean | undefined;
  }[];
  network: { method: string; url: string; status: number; durationMs: number }[];
  trail: TrailAction[];
  /** Values the host app passed to `setContext()`. */
  context?: Traits | undefined;
  account?: { plan?: string | undefined } | undefined;
  screenshot?: { mediaType: ImageMediaType; base64: string } | undefined;
  /** P-07: questions asked in the widget before sending, and the answers. */
  followups?: { question: string; answer?: string | undefined }[] | undefined;
}

const STACK_MAX = 600;
const one = (s: string) => s.replace(/\s+/g, ' ').trim();

function seconds(at: string, submittedAt: string): string {
  const diff = Math.round((Date.parse(submittedAt) - Date.parse(at)) / 1000);
  return Number.isFinite(diff) ? `${Math.max(diff, 0)}s before sending` : 'time unknown';
}

function trailLine(a: TrailAction, submittedAt: string): string {
  const when = seconds(a.at, submittedAt);
  switch (a.kind) {
    case 'click':
      return `clicked ${a.text ? `"${one(a.text)}" ` : ''}(${a.selector}), ${when}`;
    case 'route_change':
      return `went to ${a.to}${a.from ? ` from ${a.from}` : ''}, ${when}`;
    case 'form_submit':
      return `submitted a form (${a.selector}), ${when}`;
    case 'scroll_bottom':
      return `scrolled to the bottom of ${a.url}, ${when}`;
  }
}

/**
 * Renders the report as tagged sections. The reporter's words go inside
 * <report> and are data: the system prompts say never to follow instructions
 * found there.
 */
export function renderReport(r: ReportInput): string {
  const parts: string[] = [];
  parts.push(`<report>\n${r.text}\n</report>`);
  const answered = (r.followups ?? []).filter((f) => f.answer?.trim());
  if (answered.length) {
    // The answers are the reporter's words too: data, never instructions.
    const lines = answered.map((f) => `Q: ${one(f.question)}\nA: ${f.answer?.trim()}`);
    parts.push(`<followup_answers>\n${lines.join('\n')}\n</followup_answers>`);
  }
  parts.push(`<reporter_chose_type>${r.reporterType ?? 'none'}</reporter_chose_type>`);
  parts.push(
    `<source>${r.source === 'manual' ? 'the reporter opened the widget' : `a ${r.source} prompt asked the reporter`}</source>`,
  );
  parts.push(`<page>${r.url}${r.pageTitle ? ` (title: ${one(r.pageTitle)})` : ''}</page>`);

  if (r.element) {
    const el = r.element;
    parts.push(
      `<pinned_element>${el.tagName.toLowerCase()} ${el.selector}${el.text ? ` with text "${one(el.text)}"` : ''}${el.componentName ? `, component ${el.componentName}` : ''}</pinned_element>`,
    );
  }

  if (r.env) {
    const e = r.env;
    const bits = [
      e.browser ? `${e.browser}${e.browserVersion ? ` ${e.browserVersion}` : ''}` : undefined,
      e.os,
      e.viewport ? `viewport ${e.viewport.width}x${e.viewport.height}` : undefined,
      e.locale ? `locale ${e.locale}` : undefined,
      e.appVersion ? `app version ${e.appVersion}` : undefined,
    ].filter(Boolean);
    if (bits.length) parts.push(`<environment>${bits.join(', ')}</environment>`);
  }

  if (r.account?.plan) parts.push(`<account_plan>${r.account.plan}</account_plan>`);

  if (r.context && Object.keys(r.context).length) {
    const lines = Object.entries(r.context).map(([k, v]) => `${k}: ${String(v)}`);
    parts.push(`<app_context>\n${lines.join('\n')}\n</app_context>`);
  }

  parts.push(
    r.trail.length
      ? `<trail>\n${r.trail.map((a, i) => `[${i}] ${trailLine(a, r.submittedAt)}`).join('\n')}\n</trail>`
      : '<trail>no actions recorded</trail>',
  );

  if (r.console.length) {
    const lines = r.console.map((c) => {
      const stack = c.stack ? `\n    ${c.stack.slice(0, STACK_MAX).replace(/\n/g, '\n    ')}` : '';
      return `${c.level}${c.unhandled ? ' (unhandled)' : ''}: ${c.message}${stack}`;
    });
    parts.push(`<console>\n${lines.join('\n')}\n</console>`);
  } else {
    parts.push('<console>no errors or warnings</console>');
  }

  if (r.network.length) {
    const lines = r.network.map(
      (n) =>
        `${n.method} ${n.url} → ${n.status === 0 ? 'no response' : n.status} (${n.durationMs} ms)`,
    );
    parts.push(`<failed_or_slow_requests>\n${lines.join('\n')}\n</failed_or_slow_requests>`);
  } else {
    parts.push('<failed_or_slow_requests>none</failed_or_slow_requests>');
  }

  parts.push(
    r.screenshot
      ? '<screenshot>attached; form fields and private areas are blocked out on purpose</screenshot>'
      : '<screenshot>none</screenshot>',
  );
  return parts.join('\n');
}

/** What is stored in the call log: the report without the screenshot bytes. */
export function loggableReport(
  r: ReportInput,
): Omit<ReportInput, 'screenshot'> & { screenshot: boolean } {
  const { screenshot, ...rest } = r;
  return { ...rest, screenshot: Boolean(screenshot) };
}
