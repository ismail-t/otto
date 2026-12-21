/**
 * Origin allowlist check. Entries are origins (`https://app.example.com`,
 * `http://localhost:5173`) or a subdomain wildcard (`https://*.example.com`,
 * which matches any subdomain but not the bare domain). Scheme and port must
 * match exactly; host comparison ignores case.
 *
 * This stops other sites from submitting from a browser. It is not
 * authentication: non-browser clients can send any Origin header.
 */
export function isOriginAllowed(origin: string | undefined, allowed: readonly string[]): boolean {
  if (!origin || origin === 'null') return false;
  const actual = parseOrigin(origin);
  if (!actual) return false;

  return allowed.some((entry) => {
    const wildcard = entry.includes('://*.');
    const expected = parseOrigin(wildcard ? entry.replace('://*.', '://wildcard.') : entry);
    if (!expected) return false;
    if (expected.protocol !== actual.protocol || expected.port !== actual.port) return false;
    if (!wildcard) return expected.hostname === actual.hostname;
    const suffix = expected.hostname.slice('wildcard'.length); // ".example.com"
    return actual.hostname.endsWith(suffix) && actual.hostname.length > suffix.length;
  });
}

function parseOrigin(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    return url;
  } catch {
    return undefined;
  }
}
