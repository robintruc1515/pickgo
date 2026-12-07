import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import {
  resolvePostLoginRedirect,
  withPersistentSessionCookieOptions,
} from '@/lib/auth/login-helpers';

/**
 * Supabase Auth middleware: refresh session on every request (400-day persistent cookie),
 * redirect authenticated visitors on `/` or `/login` directly to `/dashboard` (or `?redirect`/`?next`),
 * and redirect unauthenticated users away from protected routes.
 */
export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  // Public routes — no auth check needed (webhook authenticates via x-webhook-secret)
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
    (path) => pathname === path || pathname.startsWith(path + '/'),
  );
  const isEntryAuthRoute = pathname === '/' || pathname === '/login';

  // Fast-path: anonymous visitors on public routes with no Supabase auth cookies
  // bypass Supabase client creation and session parsing completely (0ms overhead).
  const hasAuthCookie = request.cookies.getAll().some((c) => c.name.startsWith('sb-'));
  if (isPublic && !hasAuthCookie) {
    return NextResponse.next({ request });
  }

  const isProduction = process.env.NODE_ENV === 'production';
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key',
    {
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
              withPersistentSessionCookieOptions(value, options, isProduction),
            ),
          );
        },
      },
    },
  );

  // Entry auth pages (`/` and `/login`) with existing `sb-*` cookies: validate user
  // with Auth server so expired cookies don't bounce into redirect loops.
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
      supabaseResponse.cookies.getAll().forEach((cookie) => {
        const { name, value, ...cookieOpts } = cookie;
        redirectResponse.cookies.set(
          name,
          value,
          withPersistentSessionCookieOptions(value, cookieOpts, isProduction),
        );
      });
      return redirectResponse;
    }

    return supabaseResponse;
  }

  // Use local JWT session read in middleware (0ms) for all other routes; Server layouts still
  // verify getUser() for protected pages.
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', pathname);
    const redirectResponse = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      const { name, value, ...cookieOpts } = cookie;
      redirectResponse.cookies.set(
        name,
        value,
        withPersistentSessionCookieOptions(value, cookieOpts, isProduction),
      );
    });
    return redirectResponse;
  }

  return supabaseResponse;
}
