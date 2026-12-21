import { createHmac } from 'node:crypto';

/** Client IP from proxy headers when trusted, else `unknown` (one shared bucket). */
export function clientIp(headers: Headers, trustProxyHeaders: boolean): string {
  if (!trustProxyHeaders) return 'unknown';
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || headers.get('x-real-ip')?.trim() || 'unknown';
}

/**
 * Keyed hash of the IP, salted with the UTC date so hashes cannot be linked
 * across days. Raw IPs are never stored or logged.
 */
export function hashIp(ip: string, secret: string, now: Date): string {
  const day = now.toISOString().slice(0, 10);
  return createHmac('sha256', secret).update(`${day}:${ip}`).digest('hex').slice(0, 32);
}
