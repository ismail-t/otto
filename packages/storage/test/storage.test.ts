import { describe, expect, it } from 'vitest';
import {
  createR2Storage,
  createUnconfiguredStorage,
  readR2Config,
  StorageNotConfiguredError,
} from '../src';

const config = {
  endpoint: 'https://acct.eu.r2.cloudflarestorage.com',
  bucket: 'otto-uploads',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'secret',
};
const now = () => new Date('2026-12-21T10:00:00.000Z');

describe('readR2Config', () => {
  const base = {
    R2_ACCOUNT_ID: 'acct',
    R2_ACCESS_KEY_ID: 'id',
    R2_SECRET_ACCESS_KEY: 'secret',
    R2_BUCKET: 'otto-uploads',
  };

  it('uses the EU jurisdiction endpoint by default', () => {
    expect(readR2Config(base)?.endpoint).toBe('https://acct.eu.r2.cloudflarestorage.com');
  });

  it('honours R2_JURISDICTION and R2_ENDPOINT', () => {
    expect(readR2Config({ ...base, R2_JURISDICTION: 'default' })?.endpoint).toBe(
      'https://acct.r2.cloudflarestorage.com',
    );
    expect(readR2Config({ ...base, R2_ENDPOINT: 'http://localhost:9000/' })?.endpoint).toBe(
      'http://localhost:9000',
    );
  });

  it('returns undefined without credentials', () => {
    expect(readR2Config({ ...base, R2_SECRET_ACCESS_KEY: '' })).toBeUndefined();
  });
});

describe('R2 presigning', () => {
  const storage = createR2Storage(config, now);

  it('signs a PUT with content type and length, expiring in 10 minutes [C-01]', async () => {
    const put = await storage.presignPut('ws/proj/uploads/a b.png', {
      contentType: 'image/png',
      contentLength: 1234,
    });
    const url = new URL(put.url);
    expect(url.origin + url.pathname).toBe(
      'https://acct.eu.r2.cloudflarestorage.com/otto-uploads/ws/proj/uploads/a%20b.png',
    );
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    const signed = url.searchParams.get('X-Amz-SignedHeaders')?.split(';');
    expect(signed).toEqual(expect.arrayContaining(['content-length', 'content-type', 'host']));
    expect(put.headers).toEqual({ 'content-type': 'image/png' });
    expect(put.expiresAt.toISOString()).toBe('2026-12-21T10:10:00.000Z');
  });

  it('gives different signatures for different sizes', async () => {
    const a = await storage.presignPut('k', { contentType: 'image/png', contentLength: 1 });
    const b = await storage.presignPut('k', { contentType: 'image/png', contentLength: 2 });
    expect(new URL(a.url).searchParams.get('X-Amz-Signature')).not.toBe(
      new URL(b.url).searchParams.get('X-Amz-Signature'),
    );
  });

  it('signs a short-lived GET', async () => {
    const get = await storage.presignGet('ws/proj/uploads/x.png');
    expect(new URL(get.url).searchParams.get('X-Amz-Expires')).toBe('300');
  });
});

describe('unconfigured storage', () => {
  it('throws a clear error', async () => {
    await expect(
      createUnconfiguredStorage().presignPut('k', { contentType: 'image/png', contentLength: 1 }),
    ).rejects.toBeInstanceOf(StorageNotConfiguredError);
  });
});
