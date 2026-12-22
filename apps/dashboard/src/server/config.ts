/** Dashboard settings read from the environment (see .env.example). */
export interface DashboardConfig {
  /** Public URL of the dashboard, e.g. http://localhost:3000. No trailing slash. */
  appUrl: string;
  production: boolean;
  authSecret: string | undefined;
  /** Lower-case email domains allowed to sign in. Empty means nobody can. */
  allowedEmailDomains: string[];
  /** Test-only: append sign-in links to this file as JSON lines. */
  devMailbox: string | undefined;
}

export function readDashboardConfig(env: Record<string, string | undefined>): DashboardConfig {
  return {
    appUrl: (env.APP_URL || 'http://localhost:3000').replace(/\/+$/, ''),
    production: env.NODE_ENV === 'production',
    authSecret: env.AUTH_SECRET || undefined,
    allowedEmailDomains: (env.AUTH_ALLOWED_EMAIL_DOMAINS ?? '')
      .split(',')
      .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
      .filter(Boolean),
    devMailbox: env.AUTH_DEV_MAILBOX || undefined,
  };
}

/** True when the email's domain is exactly one of the allowed domains (no subdomains). */
export function isAllowedEmail(email: string, allowed: readonly string[]): boolean {
  const at = email.lastIndexOf('@');
  if (at < 1) return false;
  return allowed.includes(
    email
      .slice(at + 1)
      .trim()
      .toLowerCase(),
  );
}
