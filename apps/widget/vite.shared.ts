import { readFileSync } from 'node:fs';
import type { UserConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

/** Settings every widget build shares. */
export const shared: UserConfig = {
  define: { __OTTO_VERSION__: JSON.stringify(pkg.version) },
  build: {
    target: 'es2020',
    outDir: 'dist',
    emptyOutDir: false,
    minify: true,
    sourcemap: true,
    reportCompressedSize: true,
  },
};
