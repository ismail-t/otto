import type { FeedbackType, Severity, SubmissionStatus } from '@otto/types';

/** Words the dashboard shows for each status (D-01). */
export const STATUS_LABELS: Record<SubmissionStatus, string> = {
  new: 'New',
  processing: 'Processing',
  triaged: 'Ready for Linear',
  needs_info: 'Needs info',
  sent_to_linear: 'Sent to Linear',
  merged: 'Merged',
  ignored: 'Ignored',
  failed: 'Needs triage',
};

export const STATUS_TONES: Record<
  SubmissionStatus,
  'neutral' | 'accent' | 'warn' | 'danger' | 'outline'
> = {
  new: 'outline',
  processing: 'outline',
  triaged: 'accent',
  needs_info: 'warn',
  sent_to_linear: 'neutral',
  merged: 'neutral',
  ignored: 'neutral',
  failed: 'danger',
};

export const TYPE_LABELS: Record<FeedbackType, string> = {
  bug: 'Bug',
  idea: 'Idea',
  question: 'Question',
  praise: 'Praise',
};

export const SEVERITY_LABELS: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/** Linear's priority names, 0 to 4. */
export const PRIORITY_LABELS = ['No priority', 'Urgent', 'High', 'Medium', 'Low'] as const;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "5m", "3h", "2d", then a date. Short, for table cells. */
export function shortAge(date: Date, now = new Date()): string {
  const ms = now.getTime() - date.getTime();
  if (ms < MINUTE) return 'just now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h ago`;
  if (ms < 7 * DAY) return `${Math.floor(ms / DAY)}d ago`;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function fullDate(date: Date): string {
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  });
}
