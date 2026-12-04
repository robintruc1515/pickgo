import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Supabase Auth middleware: refresh session on every request.
 * Also redirects unauthenticated users away from protected routes.
 */
export async function updateSession(request: NextRequest) {
  // Public routes — no auth check needed (webhook authenticates via x-webhook-secret)
  const publicPaths = [
    '/',
    '/login',
    '/register',
    '/live',
    '/referee',
    '/auth',
    '/join',
    '/claim-player',
    '/invite-btc',
    '/api/push/dispatch',
  ];
  const isPublic = publicPaths.some(
    (path) =>
      request.nextUrl.pathname === path ||
      request.nextUrl.pathname.startsWith(path + '/'),
  );

  // Fast-path: anonymous visitors on public routes with no Supabase auth cookies
  // bypass Supabase client creation and session parsing completely (0ms overhead).
  const hasAuthCookie = request.cookies.getAll().some((c) => c.name.startsWith('sb-'));
  if (isPublic && !hasAuthCookie) {
    return NextResponse.next({ request });
  }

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
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Use local JWT session read in middleware (0ms) instead of blocking every
  // route transition with a network getUser() round-trip. Server layouts still
  // verify getUser() for protected pages.
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
