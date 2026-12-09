'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Mail } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { getClientBrowserEnvironment } from '@/lib/in-app-browser';
import { InAppOAuthModal } from '@/components/pwa/in-app-browser-guard';
import { GoogleOneTapAuth } from '@/components/auth/GoogleOneTapAuth';
import { getPublicAppUrl } from '@/lib/app-url';
import { resolvePostLoginRedirect } from '@/lib/auth/login-helpers';

function readHomeRedirectTarget(): string {
  if (typeof window === 'undefined') return '/dashboard';
  const params = new URLSearchParams(window.location.search);
  return resolvePostLoginRedirect(params.get('redirect') ?? params.get('next'), '/dashboard');
}

export function HomeOneTapLogin() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [oauthModalOpen, setOauthModalOpen] = useState(false);
  const [deviceOs, setDeviceOs] = useState<'ios' | 'android' | 'other'>('other');

  const supabase = useMemo(() => createClient(), []);

  const handleFallbackGoogleOAuth = async () => {
    const env = getClientBrowserEnvironment();
    if (env.isInAppBrowser) {
      setDeviceOs(env.os);
      setOauthModalOpen(true);
      return;
    }

    setBusy(true);
    setError('');

    const safeNext = readHomeRedirectTarget();
    const callbackUrl = `${getPublicAppUrl()}/auth/callback?next=${encodeURIComponent(safeNext)}`;

    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: callbackUrl,
      },
    });

    if (oauthError) {
      setError(oauthError.message);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="w-full max-w-[340px] mx-auto space-y-3">
        <GoogleOneTapAuth
          disabled={busy}
          loadingFallback={busy}
          onFallbackOAuthClick={handleFallbackGoogleOAuth}
          onError={setError}
          onBusyChange={setBusy}
        />

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-[13px] font-medium text-[#C81E3A] text-left"
          >
            {error}
          </div>
        )}

        <div className="pt-0.5 text-center">
          <Link
            href="/login"
            prefetch={false}
            className="inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold text-[#0F3D2E] hover:text-[#165B43] hover:underline underline-offset-4 transition py-1"
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>Hoặc đăng nhập bằng mã 6 số qua Email</span>
          </Link>
        </div>
      </div>

      <InAppOAuthModal
        open={oauthModalOpen}
        os={deviceOs}
        onClose={() => setOauthModalOpen(false)}
        onSwitchToMagicLink={() => {
          setOauthModalOpen(false);
          window.location.assign('/login');
        }}
      />
    </>
  );
}
