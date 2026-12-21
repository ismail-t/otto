import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Finds the monorepo root by walking up to pnpm-workspace.yaml. */
function findRepoRoot(start = process.cwd()): string | undefined {
  let dir = start;
  while (true) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Loads the root .env.local when present. Existing variables win. */
export function loadEnv(): void {
  const root = findRepoRoot();
  const file = root && join(root, '.env.local');
  if (file && existsSync(file)) process.loadEnvFile(file);
}

/** Pooled URL, for the apps. */
export function databaseUrl(): string | undefined {
  return process.env.DATABASE_URL || undefined;
}

/** Direct (non-pooled) URL when set, for migrations and resets. */
export function migrationUrl(): string | undefined {
  return process.env.DATABASE_URL_DIRECT || databaseUrl();
}

export function requireUrl(url: string | undefined): string {
  if (!url) throw new Error('DATABASE_URL is not set. Add it to .env.local.');
  return url;
}
