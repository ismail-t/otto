import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { shared } from './vite.shared.ts';

// ui.js: the panel, an ES module the loader imports on first open.
// Budget: < 30 KB gzipped (ui.js and its static imports). The screenshot
// library is a separate chunk, loaded only when a screenshot is taken.
// Not lib mode: lib mode leaves ES output unminified.
export default defineConfig({
  ...shared,
  plugins: [preact({ devToolsEnabled: false, prefreshEnabled: false }), tailwindcss()],
  build: {
    ...shared.build,
    modulePreload: false,
    rollupOptions: {
      input: { ui: 'src/ui/index.tsx' },
      preserveEntrySignatures: 'strict',
      output: {
        format: 'es',
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
      },
    },
  },
});
