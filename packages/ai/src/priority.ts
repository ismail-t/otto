import { SEVERITY_TO_LINEAR_PRIORITY, type Severity, type WorkspaceSettings } from '@otto/types';

export const DEFAULT_MANY_REPORTS = 5;
/** 1000.00 a month, in minor units, in the account's own currency. */
export const DEFAULT_HIGH_MRR_MINOR = 100_000;

export interface PriorityInput {
  /** Null when the AI could not assess the report ("needs triage"). */
  severity: Severity | null;
  /** Reports of this problem, this one included. */
  reportCount: number;
  /** Monthly revenue of the reporter's account, in minor units, when known. */
  mrrMinor: number | null;
}

/**
 * A-03. Linear priority (1 urgent … 4 low, 0 none) from the severity, raised
 * one level when many people report the problem or the account pays a lot.
 * It never goes above urgent, and an unassessed report gets none (0), so a
 * person sets it.
 */
export function computePriority(input: PriorityInput, settings?: WorkspaceSettings | null): number {
  if (!input.severity) return 0;
  const base = SEVERITY_TO_LINEAR_PRIORITY[input.severity];
  const many = settings?.priority?.manyReports ?? DEFAULT_MANY_REPORTS;
  const highMrr = settings?.priority?.highMrrMinor ?? DEFAULT_HIGH_MRR_MINOR;
  const raise = input.reportCount >= many || (input.mrrMinor ?? 0) >= highMrr;
  return raise ? Math.max(1, base - 1) : base;
}
