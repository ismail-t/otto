import type { NextConfig } from 'next';

const config: NextConfig = {
  // Internal packages ship TypeScript source; Next compiles them.
  transpilePackages: ['@otto/db', '@otto/ingest', '@otto/redact', '@otto/storage', '@otto/types'],
  poweredByHeader: false,
  // Don't generate AGENTS.md: project rules for agents live in the root CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
