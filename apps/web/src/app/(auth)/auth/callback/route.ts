import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

/**
 * Auth callback handler:
 * - Nhận code từ OAuth provider hoặc Magic Link
 * - Đổi code lấy session
 * - Redirect tới dashboard (hoặc trang được chỉ định)
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const next = searchParams.get('next') ?? '/dashboard';

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      let targetPath = next;
      if (next === '/dashboard') {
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

      // Redirect to intended destination
      const forwardedHost = request.headers.get('x-forwarded-host');
      const isLocalEnv = process.env.NODE_ENV === 'development';

      if (isLocalEnv) {
        return NextResponse.redirect(`${origin}${targetPath}`);
      } else if (forwardedHost) {
        return NextResponse.redirect(`https://${forwardedHost}${targetPath}`);
      } else {
        return NextResponse.redirect(`${origin}${targetPath}`);
      }
    }
  }

  // Auth failed → back to login with error
  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}
