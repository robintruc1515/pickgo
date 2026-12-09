export const CANONICAL_APP_URL = 'https://pickgo.live';
/**
 * Only redirect legacy `*.vercel.app` production aliases in Next.js middleware.
 * IMPORTANT: Never include `www.pickgo.live` or `pickgo.live` here — apex <-> www
 * redirection is managed at Vercel's Edge Domain Router, and redirecting `www.pickgo.live`
 * in middleware creates an infinite 308 ping-pong loop on Safari iOS when Vercel routes
 * `pickgo.live` -> `www.pickgo.live`.
 */
export const LEGACY_REDIRECT_HOSTS = new Set<string>([
  'pickgo-eight.vercel.app',
]);

export interface AppUrlOverrides {
  envUrl?: string | null;
  windowOrigin?: string | null;
  windowHostname?: string | null;
  windowPathname?: string | null;
  windowSearch?: string | null;
}

function normalizeHostname(rawHost: string | null | undefined): string {
  if (!rawHost) return '';
  // Support multi-value x-forwarded-host headers
  const first = rawHost.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!first) return '';
  if (first.startsWith('[')) {
    const endBracket = first.indexOf(']');
    return endBracket >= 0 ? first.slice(0, endBracket + 1) : first;
  }
  return first.replace(/:\d+$/, '');
}

export function isVercelAppHostname(hostname?: string | null): boolean {
  const host = normalizeHostname(hostname);
  return host === 'vercel.app' || host.endsWith('.vercel.app');
}

export function isLocalhostHostname(hostname?: string | null): boolean {
  const host = normalizeHostname(hostname);
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export function isPickgoLiveHostname(hostname?: string | null): boolean {
  const host = normalizeHostname(hostname);
  return host === 'pickgo.live' || host === 'www.pickgo.live';
}

function sanitizeConfiguredOrigin(rawUrl: string | null | undefined): string | null {
  const trimmed = rawUrl?.trim().replace(/\/+$/, '') ?? '';
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const host = normalizeHostname(parsed.hostname);
    if (isVercelAppHostname(host)) {
      return null;
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getPublicAppUrl(overrides?: AppUrlOverrides): string {
  const winHost =
    overrides && 'windowHostname' in overrides
      ? normalizeHostname(overrides.windowHostname)
      : typeof window !== 'undefined'
        ? normalizeHostname(window.location.hostname)
        : '';

  const winOrigin =
    overrides && 'windowOrigin' in overrides
      ? (overrides.windowOrigin ?? '').trim().replace(/\/+$/, '')
      : typeof window !== 'undefined'
        ? window.location.origin.replace(/\/+$/, '')
        : '';

  // Allow localhost origin during local development testing
  if (isLocalhostHostname(winHost) && winOrigin) {
    return winOrigin;
  }

  // Keep the active official production host (`pickgo.live` or `www.pickgo.live`)
  // so OAuth PKCE cookies and callbacks never split across apex vs www.
  if (isPickgoLiveHostname(winHost) && winOrigin.startsWith('https://')) {
    return winOrigin;
  }

  const rawEnv =
    overrides && 'envUrl' in overrides
      ? overrides.envUrl
      : process.env.NEXT_PUBLIC_APP_URL;
  const configuredOrigin = sanitizeConfiguredOrigin(rawEnv);

  // Never trust window.location.origin on any *.vercel.app deployment
  if (isVercelAppHostname(winHost)) {
    return configuredOrigin ?? CANONICAL_APP_URL;
  }

  return configuredOrigin ?? CANONICAL_APP_URL;
}

export function buildPublicAppUrl(path: string, overrides?: AppUrlOverrides): string {
  const base = getPublicAppUrl(overrides);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export function getCanonicalCurrentPageUrl(overrides?: AppUrlOverrides): string {
  const pathname =
    overrides && 'windowPathname' in overrides
      ? (overrides.windowPathname ?? '/')
      : typeof window !== 'undefined'
        ? window.location.pathname
        : '/';
  const search =
    overrides && 'windowSearch' in overrides
      ? (overrides.windowSearch ?? '')
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  return buildPublicAppUrl(`${pathname}${search}`, overrides);
}

export function getLegacyHostRedirectUrl(
  rawHost: string | null | undefined,
  pathname: string,
  search = '',
): string | null {
  const host = normalizeHostname(rawHost);
  if (!host || !LEGACY_REDIRECT_HOSTS.has(host)) {
    return null;
  }
  const canonicalHost = normalizeHostname(new URL(CANONICAL_APP_URL).hostname);
  if (host === canonicalHost) {
    return null;
  }
  const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const normalizedSearch = search && !search.startsWith('?') ? `?${search}` : search;
  return `${CANONICAL_APP_URL}${normalizedPath}${normalizedSearch}`;
}
