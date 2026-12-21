import { defineConfig } from 'vite';
import { shared } from './vite.shared.ts';

// loader.js: a classic script for the <script> tag. Budget: < 5 KB gzipped.
export default defineConfig({
  ...shared,
  build: {
    ...shared.build,
    emptyOutDir: true,
    lib: {
      entry: 'src/loader.ts',
      formats: ['iife'],
      name: 'OttoLoader',
      fileName: () => 'loader.js',
    },
  },
});
