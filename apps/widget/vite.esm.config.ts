import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { shared } from './vite.shared.ts';

// The npm entry (W-02): `import { Otto } from '@otto/widget'`.
export default defineConfig({
  ...shared,
  plugins: [preact({ devToolsEnabled: false, prefreshEnabled: false }), tailwindcss()],
  build: {
    ...shared.build,
    outDir: 'dist/esm',
    modulePreload: false,
    rollupOptions: {
      input: { index: 'src/index.ts' },
      preserveEntrySignatures: 'strict',
      output: {
        format: 'es',
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
      },
    },
  },
});
