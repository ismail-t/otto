import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalStorage, type LocalStorage } from '../src/local';

const BASE = 'http://localhost:3000/api/files';
const KEY = 'ws1/proj1/uploads/0193-abc.png';
const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);

describe('local storage', () => {
  let dir: string;
  let clock = new Date('2026-12-22T10:00:00Z');
  let storage: LocalStorage;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'otto-storage-'));
    storage = createLocalStorage({ dir, baseUrl: BASE, secret: 'test-secret' }, () => clock);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const put = async (url: string, body = PNG, type = 'image/png') =>
    storage.handle(new Request(url, { method: 'PUT', headers: { 'content-type': type }, body }));

  it('stores an upload through a signed URL and serves it back', async () => {
    const ticket = await storage.presignPut(KEY, { contentType: 'image/png', contentLength: 8 });
    expect(ticket.url.startsWith(`${BASE}/${KEY}?`)).toBe(true);
    expect((await put(ticket.url)).status).toBe(200);

    const { url } = await storage.presignGet(KEY);
    const res = await storage.handle(new Request(url));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it('refuses a tampered, expired or reused-for-another-key signature', async () => {
    const ticket = await storage.presignPut(KEY, { contentType: 'image/png', contentLength: 8 });
    expect((await put(ticket.url.replace('sig=', 'sig=00'))).status).toBe(403);
    expect((await put(ticket.url.replace(KEY, 'ws1/proj1/uploads/other.png'))).status).toBe(403);

    const { url } = await storage.presignGet(KEY, { expiresInSeconds: 60 });
    clock = new Date(clock.getTime() + 61_000);
    expect((await storage.handle(new Request(url))).status).toBe(403);
  });

  it('refuses an upload of a different type or size than was signed', async () => {
    const ticket = await storage.presignPut(KEY, { contentType: 'image/png', contentLength: 8 });
    expect((await put(ticket.url, PNG, 'image/jpeg')).status).toBe(400);
    expect((await put(ticket.url, new Uint8Array(9))).status).toBe(400);
  });

  it('only accepts keys shaped like ours, so paths cannot escape the folder', async () => {
    await expect(
      storage.presignPut('../etc/passwd.png', { contentType: 'image/png', contentLength: 1 }),
    ).rejects.toThrow();
    const res = await storage.handle(new Request(`${BASE}/..%2F..%2Fsecret.png?op=get`));
    expect(res.status).toBe(404);
    expect(await readdir(dir)).toEqual(['ws1']);
  });

  it('answers CORS preflight, because the widget uploads from client sites', async () => {
    const res = await storage.handle(new Request(`${BASE}/${KEY}`, { method: 'OPTIONS' }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-methods')).toContain('PUT');
  });
});
