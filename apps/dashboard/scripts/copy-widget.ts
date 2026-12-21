/**
 * Copies the built widget (apps/widget/dist) into public/w/v1/, where the
 * install snippet loads it from: <script async src="https://…/w/v1/loader.js">.
 * The copy is generated (git-ignored); rebuild the widget to refresh it.
 */
import { cpSync, existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const from = resolve(import.meta.dirname, '../../widget/dist');
const to = resolve(import.meta.dirname, '../public/w/v1');

if (!existsSync(resolve(from, 'loader.js'))) {
  console.error('Widget not built. Run: pnpm --filter @otto/widget build');
  process.exit(1);
}
rmSync(to, { recursive: true, force: true });
cpSync(from, to, {
  recursive: true,
  // The npm build is not served.
  filter: (src) => !src.startsWith(resolve(from, 'esm')),
});
console.log('Widget copied to public/w/v1');
