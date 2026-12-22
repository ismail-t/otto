import {
  type EnvInfo,
  type FeedbackType,
  type ReproStep,
  SEVERITY_TO_LINEAR_PRIORITY,
  type Severity,
  type SubmissionSource,
  type TrailAction,
} from '@otto/types';

/*
 * What Otto writes into Linear (L-02, L-03). Everything here is built from
 * the redacted report. The reporter is named with their account and plan,
 * never their email address (milestone 6 decision).
 */

export interface IssueReport {
  ref: string;
  /** Link to the report in the Otto dashboard. */
  reportUrl: string;
  text: string;
  translatedText: string | null;
  /** P-07: questions asked in the widget, with the answers. */
  followups?: { question: string; answer?: string | undefined }[];
  type: FeedbackType | null;
  source: SubmissionSource;
  priority: number | null;
  needsTriage: boolean;
  possibleDuplicate: boolean;
  ai: {
    title: string | null;
    summary: string | null;
    reproSteps: ReproStep[];
    expected: string | null;
    actual: string | null;
    severity: Severity | null;
    severityReasons: string | null;
    area: string | null;
    missingInfo: string[];
  } | null;
  reporterName: string | null;
  account: { name: string | null; plan: string | null } | null;
  env: EnvInfo | null;
  trail: TrailAction[];
  topError: string | null;
  failedRequest: string | null;
  /** Linear asset URL of the uploaded screenshot. */
  screenshotUrl: string | null;
}

export const TITLE_MAX = 80;

const TYPE_LABELS: Record<FeedbackType, string> = {
  bug: 'Bug',
  idea: 'Idea',
  question: 'Question',
  praise: 'Praise',
};

/** Label names and colours Otto puts on issues. Created in Linear on first use. */
export const LABEL_COLORS: Record<string, string> = {
  Bug: '#EB5757',
  Idea: '#5E6AD2',
  Question: '#26B5CE',
  Praise: '#4CB782',
  'source:feedback': '#17785A',
  proactive: '#F2994A',
  'possible-duplicate': '#BEC2C8',
  'needs-triage': '#F2C94C',
  /** P-01 → Linear: found from how people use the site, not from feedback. */
  friction: '#E0763C',
};

export function issueLabels(report: IssueReport): string[] {
  const labels = ['source:feedback'];
  if (report.type) labels.unshift(TYPE_LABELS[report.type]);
  if (report.source !== 'manual') labels.push('proactive');
  if (report.possibleDuplicate) labels.push('possible-duplicate');
  if (report.needsTriage) labels.push('needs-triage');
  return labels;
}

/** Linear priority: the pipeline's when set, else from severity, else none. */
export function issuePriority(report: IssueReport): number {
  if (report.priority != null) return report.priority;
  return report.ai?.severity ? SEVERITY_TO_LINEAR_PRIORITY[report.ai.severity] : 0;
}

export function issueTitle(report: IssueReport): string {
  const title = report.ai?.title?.trim() || firstLine(report.text) || `Feedback ${report.ref}`;
  return clip(title, TITLE_MAX);
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? '';
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** The reporter's words as a markdown quote. */
function quote(text: string): string {
  return text
    .trim()
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

/** Keeps a cell on one line and stops it closing the table. */
function cell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function who(report: Pick<IssueReport, 'reporterName' | 'account'>): string {
  const name = report.reporterName?.trim() || 'Anonymous';
  const account = report.account?.name?.trim();
  const plan = report.account?.plan?.trim();
  if (!account) return name;
  return `${name} (${account}${plan ? `, ${plan} plan` : ''})`;
}

function describeAction(a: TrailAction): string {
  switch (a.kind) {
    case 'click':
      return a.text ? `Clicked “${a.text}”` : `Clicked \`${a.selector}\``;
    case 'route_change':
      return `Went to ${a.to}`;
    case 'form_submit':
      return `Submitted a form (\`${a.selector}\`)`;
    case 'scroll_bottom':
      return `Scrolled to the bottom of ${a.url}`;
  }
}

export function issueDescription(report: IssueReport): string {
  const parts: string[] = [];
  const ai = report.ai;

  if (report.needsTriage) {
    parts.push(
      '**Needs triage:** Otto could not write this up, so here are the sender’s own words.',
    );
  }
  if (ai?.summary) parts.push(ai.summary);

  if (ai && ai.reproSteps.length > 0) {
    const steps = ai.reproSteps.map((s, i) => {
      const from =
        s.source.kind === 'trail'
          ? report.trail[s.source.index]
            ? ` _(${describeAction(report.trail[s.source.index] as TrailAction)})_`
            : ''
          : ` _(they said: “${s.source.quote}”)_`;
      return `${i + 1}. ${s.text}${from}`;
    });
    parts.push(`### Steps to reproduce\n${steps.join('\n')}`);
  }

  if (ai?.expected || ai?.actual) {
    const lines: string[] = [];
    if (ai.expected) lines.push(`**Expected:** ${ai.expected}`);
    if (ai.actual) lines.push(`**What happened:** ${ai.actual}`);
    parts.push(lines.join('\n\n'));
  }

  const said = [`### What they said\n${quote(report.text)}`];
  if (report.translatedText) said.push(`_Translated:_\n${quote(report.translatedText)}`);
  for (const f of report.followups ?? []) {
    said.push(`**${f.question}**\n${f.answer?.trim() ? quote(f.answer) : '_Skipped_'}`);
  }
  said.push(`— ${who(report)}`);
  parts.push(said.join('\n\n'));

  if (report.screenshotUrl) parts.push(`![Screenshot](${report.screenshotUrl})`);

  const env = report.env;
  if (env) {
    const rows: [string, string][] = [['Page', env.url]];
    const browser = [env.browser, env.browserVersion].filter(Boolean).join(' ');
    if (browser || env.os)
      rows.push(['Browser', [browser, env.os && `on ${env.os}`].filter(Boolean).join(' ')]);
    rows.push(['Screen', `${env.viewport.width} × ${env.viewport.height} at ${env.pixelRatio}x`]);
    if (env.appVersion) rows.push(['Release', env.appVersion]);
    if (env.locale) rows.push(['Language', env.locale]);
    if (ai?.area) rows.push(['Area', ai.area]);
    if (ai?.severity)
      rows.push([
        'Severity',
        `${ai.severity}${ai.severityReasons ? `: ${ai.severityReasons}` : ''}`,
      ]);
    parts.push(
      `### Where\n| | |\n|---|---|\n${rows.map(([k, v]) => `| ${k} | ${cell(v)} |`).join('\n')}`,
    );
  }

  const errors: string[] = [];
  if (report.topError) errors.push(`\`\`\`\n${clip(report.topError, 1500)}\n\`\`\``);
  if (report.failedRequest) errors.push(`Failed request: \`${report.failedRequest}\``);
  if (errors.length) parts.push(`### Errors\n${errors.join('\n\n')}`);

  if (ai && ai.missingInfo.length > 0) {
    parts.push(`**Missing:** ${ai.missingInfo.join('; ')}`);
  }

  parts.push(`---\nSent by Otto from [${report.ref}](${report.reportUrl}).`);
  return parts.join('\n\n');
}

/** Body of a customer request (or comment) when a report joins an existing issue (L-03). */
export function mergeBody(
  report: Pick<IssueReport, 'ref' | 'reportUrl' | 'text' | 'reporterName' | 'account' | 'env'>,
  asComment: boolean,
): string {
  const lines = [
    asComment
      ? `Someone else sent this feedback through Otto: ${who(report)}`
      : `${who(report)} via Otto`,
    quote(report.text),
  ];
  if (report.env) {
    const browser = [report.env.browser, report.env.os].filter(Boolean).join(' on ');
    lines.push(`Page: ${report.env.url}${browser ? ` · ${browser}` : ''}`);
  }
  lines.push(`[${report.ref}](${report.reportUrl})`);
  return lines.join('\n\n');
}
