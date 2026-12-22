import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/*
 * Linear tokens are encrypted at rest with AES-256-GCM. The key comes from
 * ENCRYPTION_KEY (32 bytes as 64 hex characters, or base64). Stored form:
 * `v1.<iv>.<tag>.<ciphertext>`, each part base64url.
 */

export class EncryptionKeyError extends Error {
  constructor() {
    super(
      'ENCRYPTION_KEY must be 32 bytes: 64 hex characters or base64. Run: openssl rand -hex 32',
    );
    this.name = 'EncryptionKeyError';
  }
}

export function parseEncryptionKey(value: string | undefined): Buffer {
  const raw = (value ?? '').trim();
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new EncryptionKeyError();
  return key;
}

/** A stable key for development only, so `pnpm dev` works before ENCRYPTION_KEY is set. */
export function devEncryptionKey(): Buffer {
  return createHash('sha256').update('otto-development-only-key').digest();
}

export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url'));
  return `v1.${parts.join('.')}`;
}

export function decryptSecret(stored: string, key: Buffer): string {
  const [version, iv, tag, data] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || data === undefined)
    throw new Error('Unknown secret format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
