import { createHmac, timingSafeEqual } from 'node:crypto';

/*
 * Linear webhook checks (L-04), from linear.app/developers/webhooks: the
 * `Linear-Signature` header is the hex HMAC-SHA256 of the raw body with the
 * webhook's signing secret, and `webhookTimestamp` (ms) must be within a
 * minute, so an old delivery can't be replayed.
 */

export const WEBHOOK_TOLERANCE_MS = 60_000;

export interface LinearWebhookPayload {
  action: string;
  type: string;
  organizationId?: string;
  webhookTimestamp: number;
  data?: { id?: string };
}

export type WebhookCheck =
  | { ok: true; payload: LinearWebhookPayload }
  | { ok: false; reason: 'no_secret' | 'bad_signature' | 'bad_body' | 'stale' };

export function verifyWebhook(
  rawBody: string,
  signature: string | null,
  secret: string | undefined,
  now = Date.now(),
): WebhookCheck {
  if (!secret) return { ok: false, reason: 'no_secret' };
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(signature ?? '', 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: 'bad_signature' };
  }
  let payload: LinearWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as LinearWebhookPayload;
  } catch {
    return { ok: false, reason: 'bad_body' };
  }
  if (typeof payload.webhookTimestamp !== 'number') return { ok: false, reason: 'bad_body' };
  if (Math.abs(now - payload.webhookTimestamp) > WEBHOOK_TOLERANCE_MS) {
    return { ok: false, reason: 'stale' };
  }
  return { ok: true, payload };
}

/** For tests and the fake Linear: signs a body the way Linear does. */
export function signWebhook(rawBody: string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}
