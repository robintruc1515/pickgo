import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import {
  CANONICAL_APP_URL,
  getLegacyHostRedirectUrl,
  isLocalhostHostname,
  isVercelAppHostname,
} from '@/lib/app-url';
import {
  isRequestSecure,
  resolvePostLoginRedirect,
  withPersistentSessionCookieOptions,
} from '@/lib/auth/login-helpers';
import type { Database } from '@/lib/supabase/database.types';

function resolveCallbackBaseOrigin(request: NextRequest, fallbackOrigin: string): string {
  const rawForwardedHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const firstHost = rawForwardedHost?.split(',')[0]?.trim() ?? '';

  if (isLocalhostHostname(firstHost || request.nextUrl.hostname)) {
    return fallbackOrigin;
  }

  // Always consolidate legacy / www / production vercel hosts onto canonical https://pickgo.live
  if (
    getLegacyHostRedirectUrl(firstHost || request.nextUrl.hostname, '/') ||
    isVercelAppHostname(firstHost || request.nextUrl.hostname)
  ) {
    return CANONICAL_APP_URL;
  }

  if (firstHost) {
    const proto =
      request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
    return `${proto}://${firstHost}`;
  }

  return fallbackOrigin;
}

/**
 * Auth callback handler (`/auth/callback`):
 * - Exchanges OAuth `code` for Supabase session
 * - Attaches persistent 400-day session cookies (`path: '/'`, `sameSite: 'lax'`, `maxAge: 60*60*24*400`)
 *   directly onto `NextResponse.redirect(...)` on the canonical host
 * - Redirects to `next`/`redirect` or `/dashboard` (never looping back to `/` or `/login`)
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const rawNext = searchParams.get('next') ?? searchParams.get('redirect');
  const baseOrigin = resolveCallbackBaseOrigin(request, origin);
  const isSecure = isRequestSecure(baseOrigin, request.headers.get('x-forwarded-proto'));

  if (code) {
    const pendingCookies: Array<{
      name: string;
      value: string;
      options?: CookieOptions;
    }> = [];

    const supabase = createServerClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co',
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key',
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value, options }) => {
              pendingCookies.push({ name, value, options });
            });
          },
        },
      },
    );

    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      let targetPath = resolvePostLoginRedirect(rawNext, '/dashboard');
      if (targetPath === '/dashboard') {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          const [{ data: prof }, { data: membership }] = await Promise.all([
            supabase
              .from('profiles')
              .select('onboarding_completed_at')
              .eq('id', user.id)
              .maybeSingle(),
            supabase
              .from('club_members')
              .select('club_id')
              .eq('user_id', user.id)
              .eq('status', 'active')
              .order('joined_at', { ascending: true })
              .limit(1)
              .maybeSingle(),
          ]);

          if (prof && !prof.onboarding_completed_at) {
            targetPath = '/onboarding/profile';
          } else if (membership?.club_id) {
            targetPath = `/clubs/${membership.club_id}/chat`;
          }
        }
      }

      const response = NextResponse.redirect(`${baseOrigin}${targetPath}`);
      pendingCookies.forEach(({ name, value, options }) => {
        response.cookies.set(
          name,
          value,
          withPersistentSessionCookieOptions(value, options, isSecure),
        );
      });
      return response;
    }
  }

  return NextResponse.redirect(`${baseOrigin}/login?error=auth_callback_failed`);
}
