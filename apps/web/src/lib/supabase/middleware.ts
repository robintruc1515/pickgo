import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import {
  SESSION_COOKIE_MAX_AGE_SECONDS,
  hasSupabaseSessionCookie,
  isRequestSecure,
  isRetryableSupabaseAuthError,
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
 * Supabase Auth middleware:
 * - Refreshes session cookies (`path: '/'`, `sameSite: 'lax'`, `maxAge: 400 days`) on every request
 *   so Server Components (`/clubs`, `/feed`, `/dashboard`, `/tournaments`) always receive fresh tokens.
 * - Redirects authenticated visitors on `/` or `/login` to `/dashboard` (or `?redirect`/`?next`).
 * - Never logs authenticated users out when `getUser()` encounters a transient `AuthRetryableFetchError`.
 * - Copies all `supabaseResponse.cookies` onto every `NextResponse.redirect`.
 */
export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  // Public routes — anonymous visitors allowed (webhooks authenticate via secret headers)
  const publicPaths = [
    '/',
    '/login',
    '/register',
    '/live',
    '/overlay',
    '/referee',
    '/auth',
    '/join',
    '/claim-player',
    '/invite-btc',
    '/news',
    '/api/push/dispatch',
    '/api/cron/news-bot',
  ];
  const isPublic = publicPaths.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
  const isEntryAuthRoute = pathname === '/' || pathname === '/login';

  // Fast-path: anonymous visitors on public routes with no Supabase auth cookies
  const rawCookieHeader = request.headers.get('cookie');
  const hasAnySbCookie = request.cookies.getAll().some((c) => c.name.startsWith('sb-'));
  const hasSessionCookie = hasSupabaseSessionCookie(rawCookieHeader);

  if (isPublic && !hasAnySbCookie) {
    return NextResponse.next({ request });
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
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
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
  // verify user with Auth server so expired cookies don't bounce into redirect loops.
  if (isEntryAuthRoute) {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      const rawRedirect =
        request.nextUrl.searchParams.get('redirect') ??
        request.nextUrl.searchParams.get('next');
      const targetPath = resolvePostLoginRedirect(rawRedirect, '/dashboard');
      const redirectResponse = NextResponse.redirect(new URL(targetPath, request.url));
      copySupabaseCookies(supabaseResponse, redirectResponse, isSecure);
      return redirectResponse;
    }

    return supabaseResponse;
  }

  // Public non-entry pages (`/live`, `/register`, `/news`, etc.):
  // refresh session if present without ever blocking access.
  if (isPublic) {
    if (hasSessionCookie) {
      await supabase.auth.getUser();
    }
    return supabaseResponse;
  }

  // Protected routes (`/clubs`, `/clubs/:path*`, `/feed`, `/dashboard`, `/tournaments`, etc.):
  // Always call `getUser()` in middleware so expired access tokens are refreshed and persisted
  // into `request.cookies` + `supabaseResponse.cookies` BEFORE Server Components render.
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (user) {
    return supabaseResponse;
  }

  // Transient network / upstream AuthRetryableFetchError resilience:
  // NEVER bounce an authenticated user to `/login` on temporary network hiccups.
  if (isRetryableSupabaseAuthError(userError)) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.user || hasSessionCookie) {
      return supabaseResponse;
    }
  }

  const loginUrl = request.nextUrl.clone();
  const desiredNext = `${pathname}${request.nextUrl.search}`;
  loginUrl.pathname = '/login';
  loginUrl.search = '';
  loginUrl.searchParams.set('next', desiredNext);

  const redirectResponse = NextResponse.redirect(loginUrl);
  copySupabaseCookies(supabaseResponse, redirectResponse, isSecure);
  return redirectResponse;
}
