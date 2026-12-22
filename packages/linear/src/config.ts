import { devEncryptionKey, parseEncryptionKey } from './crypto';

export interface LinearConfig {
  clientId: string;
  clientSecret: string;
  /** Where Linear sends people back after they approve, e.g. http://localhost:3000/api/linear/callback */
  redirectUri: string;
  /** linear.app: the authorize page. Overridden by tests with a fake Linear. */
  oauthUrl: string;
  /** api.linear.app: token, revoke and GraphQL endpoints. */
  apiUrl: string;
  /** Signing secret of the OAuth app's webhook. Undefined: webhooks are refused. */
  webhookSecret: string | undefined;
  encryptionKey: Buffer;
}

/** Undefined when the OAuth app is not set up yet (LINEAR_CLIENT_ID and _SECRET). */
export function readLinearConfig(
  env: Record<string, string | undefined>,
  appUrl: string,
): LinearConfig | undefined {
  const clientId = env.LINEAR_CLIENT_ID;
  const clientSecret = env.LINEAR_CLIENT_SECRET;
  if (!clientId || !clientSecret) return undefined;
  const production = env.NODE_ENV === 'production';
  return {
    clientId,
    clientSecret,
    redirectUri: `${appUrl.replace(/\/+$/, '')}/api/linear/callback`,
    oauthUrl: (env.LINEAR_OAUTH_URL || 'https://linear.app').replace(/\/+$/, ''),
    apiUrl: (env.LINEAR_API_URL || 'https://api.linear.app').replace(/\/+$/, ''),
    webhookSecret: env.LINEAR_WEBHOOK_SECRET || undefined,
    // A fixed development key keeps `pnpm dev` simple; production must set one.
    encryptionKey:
      env.ENCRYPTION_KEY || production
        ? parseEncryptionKey(env.ENCRYPTION_KEY)
        : devEncryptionKey(),
  };
}
