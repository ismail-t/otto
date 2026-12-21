import {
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

async function post<T>(core: Core, path: string, body: unknown): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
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

export function submit(core: Core, payload: unknown): Promise<SubmissionReceipt> {
  return post<SubmissionReceipt>(core, '/v1/submissions', payload);
}
