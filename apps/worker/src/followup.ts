import { type Ai, type FollowupInput, followupQuestions } from '@otto/ai';
import { redactSubmission } from '@otto/redact/evidence';
import type { FollowupRequest } from '@otto/types';

/**
 * A draft from the widget, as the model sees it. Redacted again here (ingest
 * already did it once). There is no reporter identity in a draft at all.
 */
export function draftReport(draft: FollowupRequest, now: Date): FollowupInput {
  const ev = draft.evidence;
  const { value } = redactSubmission({
    text: draft.text,
    url: ev.env.url,
    evidence: {
      env: ev.env,
      ...(ev.element ? { element: ev.element } : {}),
      console: ev.console ?? [],
      network: ev.network ?? [],
      trail: ev.trail ?? [],
    },
  });
  const e = value.evidence;
  return {
    text: value.text,
    reporterType: draft.type ?? null,
    source: 'manual',
    url: value.url,
    pageTitle: e.env.title,
    submittedAt: now.toISOString(),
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
    console: (e.console ?? []).map(({ level, message, stack, unhandled }) => ({
      level,
      message,
      stack,
      unhandled,
    })),
    network: (e.network ?? []).map(({ method, url, status, durationMs }) => ({
      method,
      url,
      status,
      durationMs,
    })),
    trail: e.trail ?? [],
  };
}

/** P-07: the questions to show for a draft, or none. Never throws on model problems. */
export async function draftFollowups(
  ai: Ai,
  args: { workspaceId: string; draft: FollowupRequest },
  now = new Date(),
): Promise<string[]> {
  const result = await followupQuestions(
    ai,
    { workspaceId: args.workspaceId },
    draftReport(args.draft, now),
  );
  return result.questions;
}
