import type { EnvInfo } from '@otto/types';
import { scrubUrl } from '../core/dom';

interface Parsed {
  browser?: string;
  browserVersion?: string;
  os?: string;
}

/** A small user-agent reader: enough for a bug report, not a fingerprint. */
export function parseUserAgent(ua: string): Parsed {
  const out: Parsed = {};
  const browsers: [string, RegExp][] = [
    ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/],
    ['Opera', /OPR\/([\d.]+)/],
    ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
    ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
    ['Safari', /Version\/([\d.]+).*Safari/],
  ];
  for (const [name, re] of browsers) {
    const m = re.exec(ua);
    if (m) {
      out.browser = name;
      out.browserVersion = m[1]?.split('.')[0];
      break;
    }
  }
  if (/iPhone|iPad|iPod/.test(ua)) out.os = 'iOS';
  else if (/Android/.test(ua)) out.os = 'Android';
  else if (/Windows/.test(ua)) out.os = 'Windows';
  else if (/Mac OS X|Macintosh/.test(ua)) out.os = 'macOS';
  else if (/CrOS/.test(ua)) out.os = 'ChromeOS';
  else if (/Linux/.test(ua)) out.os = 'Linux';
  return out;
}

/** C-04 */
export function collectEnv(release?: string): EnvInfo {
  const loc = location;
  const env: EnvInfo = {
    url: scrubUrl(loc.href),
    route: scrubUrl(loc.href).replace(loc.origin, '') || '/',
    title: document.title.slice(0, 500) || undefined,
    ...parseUserAgent(navigator.userAgent),
    viewport: { width: Math.round(innerWidth), height: Math.round(innerHeight) },
    pixelRatio: devicePixelRatio || 1,
    locale: navigator.language?.slice(0, 35),
  };
  try {
    env.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    // Not available.
  }
  if (release) env.appVersion = release.slice(0, 100);
  for (const key of Object.keys(env) as (keyof EnvInfo)[]) {
    if (env[key] === undefined) delete env[key];
  }
  return env;
}
