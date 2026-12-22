import { defineConfig } from 'vite';
import { shared } from './vite.shared.ts';

// watch.js: the friction watcher (P-01), an ES module the loader imports a few
// seconds after the page, only for projects with prompts on. Budget: < 4 KB
// gzipped, with no chunks of its own (it must not pull in the panel).
export default defineConfig({
  ...shared,
  build: {
    ...shared.build,
    modulePreload: false,
    rollupOptions: {
      input: { watch: 'src/watch/index.ts' },
      preserveEntrySignatures: 'strict',
      output: {
        format: 'es',
        entryFileNames: '[name].js',
        inlineDynamicImports: true,
      },
    },
  },
});
