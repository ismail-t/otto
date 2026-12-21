export interface IngestConfig {
  /** Submissions per minute per project. */
  projectRateLimitPerMinute: number;
  /** Submissions per minute per client IP. */
  ipRateLimitPerMinute: number;
  /** Upload URL requests per minute per client IP. */
  uploadIpRateLimitPerMinute: number;
  /** Widget error reports per minute per client IP. */
  widgetErrorIpRateLimitPerMinute: number;
  maxBodyBytes: number;
  /** Secret for hashing client IPs; raw IPs are never stored. */
  ipHashSecret: string;
  /** Read the client IP from X-Forwarded-For (true behind Vercel or another proxy). */
  trustProxyHeaders: boolean;
  projectCacheTtlMs: number;
}

const int = (value: string | undefined, fallback: number) => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export function readIngestConfig(env: Record<string, string | undefined>): IngestConfig {
  const production = env.NODE_ENV === 'production';
  const ipHashSecret = env.IP_HASH_SECRET;
  if (production && !ipHashSecret) {
    throw new Error('IP_HASH_SECRET must be set in production.');
  }
  return {
    projectRateLimitPerMinute: int(env.INGEST_RATE_LIMIT_PER_MINUTE, 60),
    ipRateLimitPerMinute: int(env.INGEST_IP_RATE_LIMIT_PER_MINUTE, 10),
    uploadIpRateLimitPerMinute: int(env.INGEST_UPLOAD_IP_RATE_LIMIT_PER_MINUTE, 20),
    widgetErrorIpRateLimitPerMinute: int(env.INGEST_WIDGET_ERROR_IP_RATE_LIMIT_PER_MINUTE, 20),
    maxBodyBytes: int(env.INGEST_MAX_BODY_BYTES, 256 * 1024),
    ipHashSecret: ipHashSecret || 'otto-dev-only-ip-hash-secret',
    trustProxyHeaders: (env.TRUST_PROXY_HEADERS ?? 'true') !== 'false',
    projectCacheTtlMs: int(env.INGEST_PROJECT_CACHE_TTL_MS, 60_000),
  };
}
