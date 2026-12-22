import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../next.config';

/**
 * Every widget entry the dashboard serves at /w/v1/ runs on client sites, so
 * each needs the CORS header. watch.js once shipped without it, and browsers
 * blocked the friction watcher on every real site.
 */
describe('widget files served from /w/v1/', () => {
  it('send CORS headers for every widget entry', async () => {
    // One Vite config per served entry: vite.<name>.config.ts → <name>.js (esm is the npm build).
    const entries = readdirSync(resolve(import.meta.dirname, '../../widget'))
      .map((f) => /^vite\.(\w+)\.config\.ts$/.exec(f)?.[1])
      .filter((name): name is string => Boolean(name) && name !== 'esm')
      .map((name) => `${name}.js`);
    expect(entries).toEqual(expect.arrayContaining(['loader.js', 'ui.js', 'watch.js']));

    const rules = (await config.headers?.()) ?? [];
    const rule = rules.find((r) => r.source.startsWith('/w/v1/:file('));
    const cors = rule?.headers.find((h) => h.key === 'access-control-allow-origin');
    expect(cors?.value).toBe('*');
    const served = /\(([^)]+)\)/.exec(rule?.source ?? '')?.[1]?.split('|') ?? [];
    for (const entry of entries) expect(served).toContain(entry);
  });
});
