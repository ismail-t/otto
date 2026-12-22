import type { ImageMediaType, ReportInput } from '@otto/ai';
import {
  type Database,
  evidence,
  hostAccounts,
  inWorkspace,
  reporters,
  submissions,
  workspaces,
} from '@otto/db';
import { redactText } from '@otto/redact';
import { redactSubmission } from '@otto/redact/evidence';
import type { Storage } from '@otto/storage';
import type { WorkspaceSettings } from '@otto/types';
import { and, eq } from 'drizzle-orm';
import type { Logger } from './deps';

export interface SubmissionIds {
  submissionId: string;
  workspaceId: string;
}

export interface LoadedReport {
  report: ReportInput;
  submission: { type: string | null; status: string; screenshotKey: string | null };
  account: { mrrMinor: number | null };
}

/** Anthropic accepts images up to 5 MB; masked screenshots are far smaller. */
const SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;

const MEDIA_TYPES: Record<string, ImageMediaType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

/**
 * Loads a report for the models. The text and evidence are redacted again
 * here (ingest already did it once), and the reporter's identity is left out
 * entirely: only the account's plan goes to a model.
 */
export async function loadReport(
  db: Database,
  ids: SubmissionIds,
): Promise<LoadedReport | undefined> {
  const [row] = await db
    .select({
      text: submissions.text,
      type: submissions.type,
      status: submissions.status,
      source: submissions.source,
      url: submissions.url,
      followups: submissions.followups,
      createdAt: submissions.createdAt,
      ev: evidence,
      plan: hostAccounts.plan,
      mrrCents: hostAccounts.mrrCents,
    })
    .from(submissions)
    .innerJoin(
      evidence,
      and(
        eq(evidence.submissionId, submissions.id),
        eq(evidence.workspaceId, submissions.workspaceId),
      ),
    )
    .leftJoin(
      reporters,
      and(
        eq(reporters.id, submissions.reporterId),
        eq(reporters.workspaceId, submissions.workspaceId),
      ),
    )
    .leftJoin(
      hostAccounts,
      and(
        eq(hostAccounts.id, reporters.hostAccountId),
        eq(hostAccounts.workspaceId, submissions.workspaceId),
      ),
    )
    .where(inWorkspace(submissions, ids.workspaceId, eq(submissions.id, ids.submissionId)));
  if (!row) return undefined;

  const ev = row.ev;
  const env = ev.env ?? { url: row.url, viewport: { width: 0, height: 0 }, pixelRatio: 1 };
  const { value } = redactSubmission({
    text: row.text,
    url: row.url,
    evidence: {
      env,
      element: ev.element ?? undefined,
      console: ev.console,
      network: ev.network,
      trail: ev.trail,
      context: ev.context ?? undefined,
    },
  });
  const e = value.evidence;

  const report: ReportInput = {
    text: value.text,
    reporterType: (row.type as ReportInput['reporterType']) ?? null,
    source: row.source,
    url: value.url,
    pageTitle: e.env.title,
    submittedAt: row.createdAt.toISOString(),
    element: e.element
      ? {
          selector: e.element.selector,
          text: e.element.text,
          tagName: e.element.tagName,
          componentName: e.element.componentName,
        }
      : undefined,
    env: {
      browser: e.env.browser,
      browserVersion: e.env.browserVersion,
      os: e.env.os,
      viewport: e.env.viewport.width ? e.env.viewport : undefined,
      locale: e.env.locale,
      appVersion: e.env.appVersion,
    },
    console: e.console.map(({ level, message, stack, unhandled }) => ({
      level,
      message,
      stack,
      unhandled,
    })),
    network: e.network.map(({ method, url, status, durationMs }) => ({
      method,
      url,
      status,
      durationMs,
    })),
    trail: e.trail,
    context: e.context,
    account: row.plan ? { plan: row.plan } : undefined,
    followups: row.followups.map((f) => ({
      question: f.question,
      answer: f.answer ? redactText(f.answer) : undefined,
    })),
  };

  return {
    report,
    submission: { type: row.type, status: row.status, screenshotKey: ev.screenshotKey },
    account: { mrrMinor: row.mrrCents },
  };
}

/**
 * Fetches the masked screenshot for the vision model. Any problem (no
 * storage, expired object, too large) means the model works without it.
 */
export async function loadScreenshot(
  storage: Storage,
  key: string,
  logger: Logger,
  ids: SubmissionIds,
  doFetch: typeof fetch = fetch,
): Promise<ReportInput['screenshot']> {
  const mediaType = MEDIA_TYPES[key.split('.').pop()?.toLowerCase() ?? ''];
  if (!mediaType) return undefined;
  try {
    const { url } = await storage.presignGet(key, { expiresInSeconds: 300 });
    const res = await doFetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > SCREENSHOT_MAX_BYTES) throw new Error('too_large');
    return { mediaType, base64: Buffer.from(bytes).toString('base64') };
  } catch (err) {
    logger.warn('screenshot_unavailable', {
      ...ids,
      error: err instanceof Error ? err.message : 'unknown',
    });
    return undefined;
  }
}

export async function loadSettings(db: Database, workspaceId: string): Promise<WorkspaceSettings> {
  const [ws] = await db
    .select({ settings: workspaces.settings })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return ws?.settings ?? {};
}
