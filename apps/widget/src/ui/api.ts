import {
  FOLLOWUP_LIMITS,
  type FollowupAsk,
  type FollowupRequest,
  type FollowupResponse,
  type KnownIssueMatch,
  PUBLIC_KEY_HEADER,
  type SubmissionReceipt,
  UPLOAD_CONTENT_TYPES,
  type UploadContentType,
  type UploadTicket,
} from '@otto/types';
import type { Core } from '../core/types';

export type FailureKind = 'offline' | 'rate_limited' | 'rejected' | 'server';

export class ApiFailure extends Error {
  constructor(
    readonly kind: FailureKind,
    readonly status = 0,
  ) {
    super(`Otto API: ${kind}${status ? ` (${status})` : ''}`);
    this.name = 'ApiFailure';
  }
}

const TIMEOUT_MS = 15_000;

async function post<T>(core: Core, path: string, body: unknown, timeout = TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let res: Response;
  try {
    res = await fetch(`${core.apiUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [PUBLIC_KEY_HEADER]: core.projectKey },
      body: JSON.stringify(body),
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch {
    throw new ApiFailure('offline');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 429) throw new ApiFailure('rate_limited', 429);
  if (res.status >= 500) throw new ApiFailure('server', res.status);
  if (!res.ok) throw new ApiFailure('rejected', res.status);
  return (await res.json()) as T;
}

/** Uploads a screenshot straight to storage with a presigned URL; returns its key. */
export async function uploadScreenshot(core: Core, blob: Blob): Promise<string> {
  const contentType = (UPLOAD_CONTENT_TYPES as readonly string[]).includes(blob.type)
    ? (blob.type as UploadContentType)
    : 'image/jpeg';
  const ticket = await post<UploadTicket>(core, '/v1/uploads', {
    contentType,
    contentLength: blob.size,
  });
  let res: Response;
  try {
    res = await fetch(ticket.url, {
      method: ticket.method,
      headers: ticket.headers,
      body: blob,
      credentials: 'omit',
    });
  } catch {
    throw new ApiFailure('offline');
  }
  if (!res.ok) throw new ApiFailure('server', res.status);
  return ticket.key;
}

export interface DraftCheck {
  ask: FollowupAsk | null;
  match: KnownIssueMatch | null;
}

const isText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max;

/**
 * P-07 and "Others reported this too", when the person presses Send. Never
 * throws and never waits more than a few seconds: any problem means nothing
 * to ask, and the feedback goes.
 */
export async function checkDraft(core: Core, draft: FollowupRequest): Promise<DraftCheck> {
  const none: DraftCheck = { ask: null, match: null };
  try {
    const res = await post<FollowupResponse>(
      core,
      '/v1/followups',
      draft,
      FOLLOWUP_LIMITS.timeoutMs,
    );
    const a = res.ask;
    const m = res.match;
    return {
      ask:
        a && isText(a.question, FOLLOWUP_LIMITS.questionMaxLength)
          ? {
              question: a.question,
              choices: (Array.isArray(a.choices) ? a.choices : [])
                .filter((c) => isText(c, FOLLOWUP_LIMITS.choiceMaxLength))
                .slice(0, FOLLOWUP_LIMITS.choices),
            }
          : null,
      match: m && isText(m.id, 64) && isText(m.title, 120) ? { id: m.id, title: m.title } : null,
    };
  } catch {
    return none;
  }
}

export function submit(core: Core, payload: unknown): Promise<SubmissionReceipt> {
  return post<SubmissionReceipt>(core, '/v1/submissions', payload);
}
