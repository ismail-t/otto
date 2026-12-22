import { createHash } from 'node:crypto';

/**
 * A UUID (version 4 layout) derived from our own IDs. Linear accepts a
 * client-chosen ID on create, so a retried create of the same thing is
 * refused instead of making a second issue, comment or customer request.
 */
export function linearIdFor(kind: string, ...parts: string[]): string {
  const h = createHash('sha256')
    .update(['otto', kind, ...parts].join(':'))
    .digest();
  h[6] = ((h[6] ?? 0) & 0x0f) | 0x40;
  h[8] = ((h[8] ?? 0) & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
