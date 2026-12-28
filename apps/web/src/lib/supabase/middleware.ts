import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import {
  SESSION_COOKIE_MAX_AGE_SECONDS,
  hasSupabaseSessionCookie,
  isRequestSecure,
  isRetryableSupabaseAuthError,
  isSamePathnameRedirect,
  resolvePostLoginRedirect,
  withPersistentSessionCookieOptions,
} from '@/lib/auth/login-helpers';

function copySupabaseCookies(
  source: NextResponse,
  target: NextResponse,
  isSecure: boolean,
): void {
  source.cookies.getAll().forEach((cookie) => {
    const { name, value, ...cookieOpts } = cookie;
    target.cookies.set(
      name,
      value,
      withPersistentSessionCookieOptions(value, cookieOpts, isSecure),
    );
  });
}

/**
 * Purges invalid/corrupted/revoked `sb-*` session cookies (preserving any active PKCE
 * `code-verifier` cookie) so Safari iOS never gets stuck re-sending broken auth chunks.
 */
function clearInvalidSupabaseAuthCookies(
  request: NextRequest,
  target: NextResponse,
  isSecure: boolean,
): void {
  for (const cookie of request.cookies.getAll()) {
    if (!cookie.name.startsWith('sb-') || cookie.name.includes('code-verifier')) {
      continue;
    }
    request.cookies.delete(cookie.name);
    target.cookies.set(
      cookie.name,
      '',
      withPersistentSessionCookieOptions('', { maxAge: 0, httpOnly: false }, isSecure),
    );
  }
}

/**
 * Supabase Auth middleware:
 * - Refreshes session cookies (`path: '/'`, `sameSite: 'lax'`, `maxAge: 400 days`) on every request
 *   so Server Components (`/clubs`, `/feed`, `/dashboard`, `/tournaments`) always receive fresh tokens.
 * - Redirects authenticated visitors on `/` or `/login` to `/dashboard` (or `?redirect`/`?next`),
 *   unless `?reauth=1` was set by a downstream guard to break any Server/Edge session mismatch loop.
 * - Immediately clears broken/revoked `sb-*` auth cookies instead of bouncing between routes.
 * - Never redirects to the same `pathname`, and never logs authenticated users out on transient `AuthRetryableFetchError`.
 */
export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isTwaEntry = request.nextUrl.searchParams.get('source') === 'twa';

  const withTwaCookie = (res: NextResponse): NextResponse => {
    if (isTwaEntry) {
      res.cookies.set('pickgo_android_twa', '1', {
        path: '/',
        sameSite: 'lax',
        httpOnly: false,
      });
    }
    return res;
  };

  // Let `/auth/*` (such as `/auth/callback`) exchange PKCE codes directly without middleware interference
  if (pathname === '/auth' || pathname.startsWith('/auth/')) {
    return withTwaCookie(NextResponse.next({ request }));
  }

  // Fast-path public operational routes & secret-authenticated webhooks:
  // They do not rely on middleware auth refresh (saving a blocking `auth.getUser()` network hop).
  const isPublicAutoStartEndpoint = /^\/api\/tournaments\/[^/]+\/group-draw\/auto-start\/?$/.test(
    pathname,
  );
  const isPublicSocialTvPath = /^\/clubs\/[^/]+\/social\/[^/]+\/tv\/?$/.test(pathname);
  const isPublicStaffJoinPath = /^\/clubs\/[^/]+\/staff-join\/[^/]+\/?$/.test(pathname);
  const skipMiddlewareAuthPaths = [
    '/.well-known',
    '/manifest.webmanifest',
    '/manifest.json',
    '/privacy',
    '/terms',
    '/live',
    '/referee',
    '/overlay',
    '/rankings',
    '/news',
    '/explore',
    '/memories/share',
    '/api/og',
    '/api/push/dispatch',
    '/api/cron/news-bot',
    '/api/cron/cleanup-expired-tournaments',
    '/api/cron/sync-external-rankings',
    '/api/cron/sync-external-avatars',
    '/api/cron/check-club-pro-expiry',
    '/api/cron/daily',
    '/api/referee/promote-match',
  ];
  if (
    isPublicAutoStartEndpoint ||
    isPublicSocialTvPath ||
    skipMiddlewareAuthPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  ) {
    return withTwaCookie(NextResponse.next({ request }));
  }

  // Public routes — anonymous visitors allowed (webhooks authenticate via secret headers)
  const publicPaths = [
    '/',
    '/login',
    '/privacy',
    '/terms',
    '/delete-account',
    '/.well-known',
    '/manifest.webmanifest',
    '/manifest.json',
    '/register',
    '/tournaments/claim',
    '/tournaments/lineup',
    '/live',
    '/overlay',
    '/referee',
    '/rankings',
    '/auth',
    '/join',
    '/claim-player',
    '/invite-btc',
    '/news',
    '/memories/share',
    '/social',
    '/api/og',
    '/api/push/dispatch',
    '/api/cron/news-bot',
    '/api/cron/cleanup-expired-tournaments',
    '/api/cron/sync-external-rankings',
    '/api/cron/sync-external-avatars',
    '/api/cron/daily',
    '/api/referee/promote-match',
    '/api/geo/resolve-maps-link',
  ];
  const isPublic =
    isPublicAutoStartEndpoint ||
    isPublicStaffJoinPath ||
    publicPaths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  const isEntryAuthRoute = pathname === '/' || pathname === '/login';

  // Fast-path: anonymous visitors on public routes with no Supabase auth cookies
  const rawCookieHeader = request.headers.get('cookie');
  const hasAnySbCookie = request.cookies.getAll().some((c) => c.name.startsWith('sb-'));
  const hasSessionCookie = hasSupabaseSessionCookie(rawCookieHeader);

  if (isPublic && !hasAnySbCookie) {
    return withTwaCookie(NextResponse.next({ request }));
  }

  const isSecure = isRequestSecure(
    request.url,
    request.headers.get('x-forwarded-proto'),
  );
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key',
    {
      cookieOptions: {
        maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
        sameSite: 'lax',
        path: '/',
        ...(isSecure ? { secure: true } : {}),
      },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            if (value === '' || options?.maxAge === 0) {
              request.cookies.delete(name);
            } else {
              request.cookies.set(name, value);
            }
          });
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(
              name,
              value,
              withPersistentSessionCookieOptions(value, options, isSecure),
            ),
          );
        },
      },
    },
  );

  // Entry auth pages (`/` and `/login`) with existing `sb-*` cookies:
  // verify user with Auth server and purge broken cookies so expired tokens never bounce into loops.
  if (isEntryAuthRoute) {
    const forceReauth =
      pathname === '/login' && request.nextUrl.searchParams.get('reauth') === '1';

    const {
      data: { user },
      error: entryError,
    } = await supabase.auth.getUser();

    if (!user && hasSessionCookie && !isRetryableSupabaseAuthError(entryError)) {
      clearInvalidSupabaseAuthCookies(request, supabaseResponse, isSecure);
      return withTwaCookie(supabaseResponse);
    }

    if (user && !forceReauth) {
      const rawRedirect =
        request.nextUrl.searchParams.get('redirect') ??
        request.nextUrl.searchParams.get('next');
      const targetPath = resolvePostLoginRedirect(rawRedirect, '/dashboard');
      if (!isSamePathnameRedirect(pathname, targetPath)) {
        const redirectResponse = NextResponse.redirect(new URL(targetPath, request.url));
        copySupabaseCookies(supabaseResponse, redirectResponse, isSecure);
        return withTwaCookie(redirectResponse);
      }
    }

    return withTwaCookie(supabaseResponse);
  }

  // Public non-entry pages (`/live`, `/register`, `/news`, etc.):
  // refresh session if present without ever blocking access, and clean up dead cookies.
  if (isPublic) {
    if (hasSessionCookie) {
      const {
        data: { user },
        error: publicAuthError,
      } = await supabase.auth.getUser();
      if (!user && !isRetryableSupabaseAuthError(publicAuthError)) {
        clearInvalidSupabaseAuthCookies(request, supabaseResponse, isSecure);
      }
    }
    return withTwaCookie(supabaseResponse);
  }

  // Protected routes (`/clubs`, `/clubs/:path*`, `/feed`, `/dashboard`, `/tournaments`, etc.):
  // Always call `getUser()` in middleware so expired access tokens are refreshed and persisted
  // into `request.cookies` + `supabaseResponse.cookies` BEFORE Server Components render.
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (user) {
    return withTwaCookie(supabaseResponse);
  }

  // Transient network / upstream AuthRetryableFetchError resilience:
  // Only pass through when a valid parseable session user exists (matching Server Component `getServerUser()`).
  if (isRetryableSupabaseAuthError(userError)) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.user) {
      return supabaseResponse;
    }
  }

  if (isSamePathnameRedirect(pathname, '/login')) {
    clearInvalidSupabaseAuthCookies(request, supabaseResponse, isSecure);
    return supabaseResponse;
  }

  const loginUrl = request.nextUrl.clone();
  const desiredNext = `${pathname}${request.nextUrl.search}`;
  loginUrl.pathname = '/login';
  loginUrl.search = '';
  loginUrl.searchParams.set('next', desiredNext);

  const redirectResponse = NextResponse.redirect(loginUrl);
  copySupabaseCookies(supabaseResponse, redirectResponse, isSecure);
  if (hasAnySbCookie && !isRetryableSupabaseAuthError(userError)) {
    clearInvalidSupabaseAuthCookies(request, redirectResponse, isSecure);
  }
  return redirectResponse;
}
