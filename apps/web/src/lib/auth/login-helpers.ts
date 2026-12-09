export const LAST_LOGIN_EMAIL_STORAGE_KEY = 'pickgo_last_login_email';
export const OTP_LENGTH = 6;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 400;

/**
 * Only allow relative internal paths (starting with `/` and not `//`)
 * to preserve deep-link redirects without exposing open-redirect risk.
 */
export function sanitizeNextPath(
  rawNext: string | null | undefined,
  fallback = '/dashboard',
): string {
  if (!rawNext) return fallback;
  const trimmed = rawNext.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }
  return trimmed;
}

/**
 * Resolves the post-login destination safely while never looping back to `/` or `/login`.
 */
export function resolvePostLoginRedirect(
  rawNext: string | null | undefined,
  fallback = '/dashboard',
): string {
  const sanitized = sanitizeNextPath(rawNext, fallback);
  if (
    sanitized === '/' ||
    sanitized === '/login' ||
    sanitized.startsWith('/login?') ||
    sanitized.startsWith('/login/')
  ) {
    return fallback;
  }
  return sanitized;
}

/**
 * Extracts normalized pathname (without trailing slash except `/`) and prevents
 * redirecting a request back onto its own current pathname.
 */
export function isSamePathnameRedirect(
  currentPathname: string,
  targetPathOrUrl: string,
): boolean {
  const normalizePath = (p: string): string => {
    const clean = p.split('?')[0]?.split('#')[0]?.trim() || '/';
    if (clean.length > 1 && clean.endsWith('/')) {
      return clean.replace(/\/+$/, '');
    }
    return clean;
  };

  let targetPathname = targetPathOrUrl;
  if (targetPathOrUrl.includes('://')) {
    try {
      targetPathname = new URL(targetPathOrUrl).pathname;
    } catch {
      targetPathname = targetPathOrUrl;
    }
  }

  return normalizePath(currentPathname) === normalizePath(targetPathname);
}

/**
 * Normalizes Supabase auth cookies to persist for 400 days across Safari/PWA reloads,
 * while preserving cookie deletions (`value === ''` or `maxAge === 0`).
 */
export function withPersistentSessionCookieOptions<
  T extends {
    maxAge?: number;
    sameSite?: 'lax' | 'strict' | 'none' | boolean;
    path?: string;
    secure?: boolean;
    httpOnly?: boolean;
    domain?: string;
  },
>(
  value: string,
  options: T | undefined,
  isProduction: boolean,
): T & { maxAge: number; sameSite: 'lax'; path: string; httpOnly?: boolean; secure?: boolean } {
  const isDeletion = value === '' || options?.maxAge === 0;
  const explicitHttpOnly =
    typeof options?.httpOnly === 'boolean' ? { httpOnly: options.httpOnly } : { httpOnly: false };

  if (isDeletion) {
    return {
      ...(options ?? ({} as T)),
      ...explicitHttpOnly,
      maxAge: 0,
      sameSite: 'lax' as const,
      path: '/',
      ...(isProduction ? { secure: true } : {}),
    };
  }

  return {
    ...(options ?? ({} as T)),
    ...explicitHttpOnly,
    maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
    sameSite: 'lax' as const,
    path: '/',
    ...(isProduction ? { secure: true } : {}),
  };
}

/**
 * Determines whether a request runs over HTTPS (direct or behind reverse proxy),
 * ensuring `Secure` cookies are set on `https://pickgo.live` while never breaking
 * local HTTP testing (`http://localhost:PORT`).
 */
export function isRequestSecure(
  urlOrOrigin: string | null | undefined,
  forwardedProto?: string | null,
): boolean {
  const proto = forwardedProto?.split(',')[0]?.trim().toLowerCase();
  if (proto === 'https') return true;
  if (proto === 'http') return false;
  return Boolean(urlOrOrigin?.trim().toLowerCase().startsWith('https://'));
}

/**
 * Checks whether a cookie string (`document.cookie` or `Cookie` header) contains
 * at least one non-empty Supabase session token cookie (`sb-*-auth-token*`),
 * ignoring PKCE `code-verifier`-only cookies.
 */
export function hasSupabaseSessionCookie(cookieHeader: string | null | undefined): boolean {
  if (!cookieHeader) return false;
  const pairs = cookieHeader.split(';');
  for (const rawPair of pairs) {
    const eqIdx = rawPair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = rawPair.slice(0, eqIdx).trim();
    const val = rawPair.slice(eqIdx + 1).trim();
    if (!name.startsWith('sb-') || !val) continue;
    if (name.includes('code-verifier')) continue;
    return true;
  }
  return false;
}

/**
 * Detects transient network / upstream errors from `supabase.auth.getUser()`
 * (`AuthRetryableFetchError`, network timeouts, status 0, or HTTP 5xx) so
 * middleware and SSR guards never log the user out on temporary network blips.
 */
export function isRetryableSupabaseAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as {
    name?: string;
    message?: string;
    status?: number;
    code?: string;
  };
  if (err.name === 'AuthRetryableFetchError') return true;
  if (typeof err.status === 'number' && (err.status === 0 || err.status >= 500)) {
    return true;
  }
  const msg = (err.message ?? '').toLowerCase();
  return (
    msg.includes('fetch failed') ||
    msg.includes('load failed') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout')
  );
}

export function extractOtpDigits(raw: string, length = OTP_LENGTH): string {
  return raw.replace(/\D/g, '').slice(0, length);
}

/**
 * Applies single-digit entry, deletion, or multi-digit paste/autofill across 6 OTP boxes
 * and returns the normalized 6-slot digit array plus the next input index to focus.
 */
export function applyOtpInput(
  currentDigits: string[],
  index: number,
  rawValue: string,
): { digits: string[]; nextFocusIndex: number } {
  const digits = Array.from({ length: OTP_LENGTH }, (_, idx) => {
    const val = currentDigits[idx] ?? '';
    return /^\d$/.test(val) ? val : '';
  });

  if (index < 0 || index >= OTP_LENGTH) {
    return { digits, nextFocusIndex: 0 };
  }

  const cleaned = extractOtpDigits(rawValue, OTP_LENGTH);

  if (!cleaned) {
    digits[index] = '';
    return { digits, nextFocusIndex: index };
  }

  if (cleaned.length >= OTP_LENGTH) {
    for (let i = 0; i < OTP_LENGTH; i++) {
      digits[i] = cleaned[i] ?? '';
    }
    return { digits, nextFocusIndex: OTP_LENGTH - 1 };
  }

  if (cleaned.length > 1) {
    for (let offset = 0; offset < cleaned.length && index + offset < OTP_LENGTH; offset++) {
      digits[index + offset] = cleaned[offset] ?? '';
    }
    return {
      digits,
      nextFocusIndex: Math.min(index + cleaned.length, OTP_LENGTH - 1),
    };
  }

  digits[index] = cleaned;
  return {
    digits,
    nextFocusIndex: Math.min(index + 1, OTP_LENGTH - 1),
  };
}

export function isOtpComplete(digits: string[]): boolean {
  return digits.length === OTP_LENGTH && digits.every((d) => /^\d$/.test(d));
}
