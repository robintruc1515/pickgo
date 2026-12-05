import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import {
  resolvePostLoginRedirect,
  withPersistentSessionCookieOptions,
} from '@/lib/auth/login-helpers';
import type { Database } from '@/lib/supabase/database.types';

/**
 * Auth callback handler:
 * - Nhận code từ OAuth provider
 * - Đổi code lấy session và gắn cookie trực tiếp lên NextResponse.redirect (maxAge 400 ngày)
 * - Redirect tới `next`/`redirect` hoặc `/dashboard` (tuyệt đối không quay về `/` hay `/login`)
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const rawNext = searchParams.get('next') ?? searchParams.get('redirect');
  const forwardedHost = request.headers.get('x-forwarded-host');
  const isLocalEnv = process.env.NODE_ENV === 'development';
  const baseOrigin =
    !isLocalEnv && forwardedHost ? `https://${forwardedHost}` : origin;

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
          withPersistentSessionCookieOptions(value, options, !isLocalEnv),
        );
      });
      return response;
    }
  }

  return NextResponse.redirect(`${baseOrigin}/login?error=auth_callback_failed`);
}
