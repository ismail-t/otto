import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** The seeded Demo app project, shown as "Northwind" (packages/db seed). */
const DEFAULT_KEY = 'pk_test_seedDemoApp0000000000001';

/** Fake host API: one endpoint that fails, one that is slow. */
function hostApi(): Plugin {
  const handler = (
    req: { url?: string },
    res: { statusCode: number; setHeader(n: string, v: string): void; end(b?: string): void },
    next: () => void,
  ) => {
    const url = req.url ?? '';
    if (url.startsWith('/api/export')) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end('{"error":"export failed for filtered report"}');
      return;
    }
    if (url.startsWith('/api/slow')) {
      setTimeout(() => {
        res.setHeader('content-type', 'application/json');
        res.end('{"rows":[]}');
      }, 3200);
      return;
    }
    next();
  };
  return {
    name: 'playground-host-api',
    configureServer: (server) => void server.middlewares.use(handler),
    configurePreviewServer: (server) => void server.middlewares.use(handler),
  };
}

/** Fills %OTTO_URL% and %OTTO_KEY% in the HTML pages. */
function ottoSnippet(): Plugin {
  const url = (process.env.OTTO_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  const key = process.env.OTTO_KEY ?? DEFAULT_KEY;
  return {
    name: 'playground-otto-snippet',
    transformIndexHtml: (html) => html.replaceAll('%OTTO_URL%', url).replaceAll('%OTTO_KEY%', key),
  };
}

export default defineConfig({
  plugins: [react(), hostApi(), ottoSnippet()],
  build: {
    rollupOptions: { input: { index: 'index.html', consent: 'consent.html', perf: 'perf.html' } },
  },
});
