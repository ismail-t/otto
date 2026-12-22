import type { NextConfig } from 'next';

const config: NextConfig = {
  // Internal packages ship TypeScript source; Next compiles them.
  transpilePackages: [
    '@otto/ai',
    '@otto/db',
    '@otto/ingest',
    '@otto/linear',
    '@otto/redact',
    '@otto/storage',
    '@otto/types',
    '@otto/worker',
  ],
  poweredByHeader: false,
  // Keep Next's dev-only button clear of the sidebar's Sign out.
  devIndicators: { position: 'bottom-right' },
  // The end-to-end tests build into their own folder, so they can run beside `pnpm dev`.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Don't generate AGENTS.md: project rules for agents live in the root CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    const cors = { key: 'access-control-allow-origin', value: '*' };
    return [
      // The widget runs on client sites. ui.js and watch.js are loaded as
      // modules, so they need CORS. Fixed names are cached briefly so releases
      // roll out fast; hashed chunks never change.
      {
        source: '/w/v1/:file(loader.js|ui.js|watch.js)',
        headers: [cors, { key: 'cache-control', value: 'public, max-age=300' }],
      },
      {
        source: '/w/v1/chunks/:file*',
        headers: [cors, { key: 'cache-control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
};

export default config;
