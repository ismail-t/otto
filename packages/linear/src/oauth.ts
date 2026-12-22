import type { LinearConfig } from './config';

/*
 * Linear OAuth 2.0 (L-01), from linear.app/developers/oauth-2-0-authentication:
 * actor=app so issues show as created by Otto; access tokens last 24 hours
 * and come with a 30-day refresh token that each refresh renews.
 */

/**
 * `write` covers labels and issue relations; `customer:write` covers customer
 * requests (L-03). Both need the app actor.
 */
export const LINEAR_SCOPES = [
  'read',
  'write',
  'issues:create',
  'comments:create',
  'customer:write',
];

export interface LinearTokens {
  accessToken: string;
  refreshToken: string | undefined;
  expiresAt: Date;
  scopes: string[];
}

export class LinearOAuthError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
  ) {
    super(`Linear OAuth failed: ${code}`);
    this.name = 'LinearOAuthError';
  }
}

export function authorizeUrl(config: LinearConfig, state: string): string {
  const url = new URL(`${config.oauthUrl}/oauth/authorize`);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', LINEAR_SCOPES.join(','));
  url.searchParams.set('state', state);
  url.searchParams.set('actor', 'app');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string | string[];
  error?: string;
}

async function tokenRequest(
  config: LinearConfig,
  body: Record<string, string>,
  fetchFn: typeof fetch,
  now: Date,
): Promise<LinearTokens> {
  const res = await fetchFn(`${config.apiUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...body,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !json.access_token) {
    throw new LinearOAuthError(json.error ?? 'token_request_failed', res.status);
  }
  const scopes = Array.isArray(json.scope) ? json.scope : (json.scope ?? '').split(/[ ,]+/);
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: new Date(now.getTime() + (json.expires_in ?? 86_399) * 1000),
    scopes: scopes.filter(Boolean),
  };
}

export function exchangeCode(
  config: LinearConfig,
  code: string,
  fetchFn: typeof fetch = fetch,
  now = new Date(),
): Promise<LinearTokens> {
  return tokenRequest(
    config,
    { grant_type: 'authorization_code', code, redirect_uri: config.redirectUri },
    fetchFn,
    now,
  );
}

/** Each refresh returns a new refresh token too: store both. */
export function refreshTokens(
  config: LinearConfig,
  refreshToken: string,
  fetchFn: typeof fetch = fetch,
  now = new Date(),
): Promise<LinearTokens> {
  return tokenRequest(
    config,
    { grant_type: 'refresh_token', refresh_token: refreshToken },
    fetchFn,
    now,
  );
}

/** Best effort: a token Linear already revoked is fine. */
export async function revokeToken(
  config: LinearConfig,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchFn(`${config.apiUrl}/oauth/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
    });
    return res.ok || res.status === 400;
  } catch {
    return false;
  }
}
