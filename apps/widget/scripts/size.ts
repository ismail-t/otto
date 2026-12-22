/**
 * Bundle budgets, enforced in CI (CLAUDE.md, PRD non-functional requirements):
 *   loader.js                          < 5 KB gzipped
 *   ui.js and everything it imports     < 30 KB gzipped (lazy-loaded)
 *   watch.js (friction watcher)          < 4 KB gzipped (lazy, prompts on only)
 * Chunks loaded with a dynamic import (the screenshot library) are reported
 * but not counted: they load only when used.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const dist = resolve(import.meta.dirname, '../dist');
const KB = 1024;
const gz = (file: string) => gzipSync(readFileSync(file), { level: 9 }).length;

/** ui.js plus its static imports, following import chains. */
function staticGraph(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const code = readFileSync(entry, 'utf8');
  for (const m of code.matchAll(
    /(?:^|[;}\s])(?:import|export)\s*(?:[^'"`()]*?from\s*)?["']([^"']+\.js)["']/g,
  )) {
    staticGraph(join(dirname(entry), m[1] as string), seen);
  }
  return seen;
}

function dynamicChunks(files: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const file of files) {
    const code = readFileSync(file, 'utf8');
    for (const m of code.matchAll(/import\(\s*["'`]([^"'`]+\.js)["'`]\s*\)/g)) {
      const target = join(dirname(file), m[1] as string);
      if (!files.has(target)) out.add(target);
    }
  }
  return out;
}

const loader = gz(join(dist, 'loader.js'));
const uiFiles = staticGraph(join(dist, 'ui.js'));
const ui = [...uiFiles].reduce((sum, f) => sum + gz(f), 0);
const lazy = [...dynamicChunks(uiFiles)];

const rows: [string, number, number | null][] = [
  ['loader.js', loader, 5 * KB],
  [`ui.js (+${uiFiles.size - 1} static chunks)`, ui, 30 * KB],
  ['watch.js', gz(join(dist, 'watch.js')), 4 * KB],
  ...lazy.map((f): [string, number, null] => [
    `${f.slice(dist.length + 1)} (on demand)`,
    gz(f),
    null,
  ]),
];

let failed = false;
for (const [name, size, budget] of rows) {
  const over = budget !== null && size >= budget;
  failed ||= over;
  const limit = budget === null ? '' : ` / ${(budget / KB).toFixed(0)} KB`;
  console.log(`${over ? '✗' : '✓'} ${name.padEnd(44)} ${(size / KB).toFixed(2)} KB${limit}`);
}
if (failed) {
  console.error('\nA widget bundle is over budget.');
  process.exit(1);
}
