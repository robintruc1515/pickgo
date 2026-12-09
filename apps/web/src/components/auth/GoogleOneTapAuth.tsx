'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Script from 'next/script';
import { Loader2 } from 'lucide-react';
import {
  createClient,
  ensureBrowserSessionPersisted,
} from '@/lib/supabase/client';
import { getClientBrowserEnvironment } from '@/lib/in-app-browser';
import { clampGisButtonWidth, generateGoogleNonce } from '@/lib/google-nonce';
import {
  LAST_LOGIN_EMAIL_STORAGE_KEY,
  resolvePostLoginRedirect,
  sanitizeNextPath,
} from '@/lib/auth/login-helpers';

export interface GoogleCredentialResponse {
  credential: string;
  select_by?: string;
  clientId?: string;
}

export interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void | Promise<void>;
  nonce?: string;
  auto_select?: boolean;
  cancel_on_tap_outside?: boolean;
  itp_support?: boolean;
  use_fedcm_for_prompt?: boolean;
  context?: 'signin' | 'signup' | 'use';
}

export interface GooglePromptMomentNotification {
  isDisplayMoment: () => boolean;
  isDisplayed: () => boolean;
  isNotDisplayed: () => boolean;
  getNotDisplayedReason: () => string;
  isSkippedMoment: () => boolean;
  getSkippedReason: () => string;
  isDismissedMoment: () => boolean;
  getDismissedReason: () => string;
}

export interface GsiButtonConfiguration {
  type?: 'standard' | 'icon';
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  logo_alignment?: 'left' | 'center';
  width?: number;
  locale?: string;
}

export interface GoogleAccountsId {
  initialize: (config: GoogleIdConfiguration) => void;
  prompt: (momentListener?: (notification: GooglePromptMomentNotification) => void) => void;
  renderButton: (parent: HTMLElement, options: GsiButtonConfiguration) => void;
  cancel: () => void;
  disableAutoSelect: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

interface GoogleOneTapAuthProps {
  disabled?: boolean;
  loadingFallback?: boolean;
  onFallbackOAuthClick: () => void;
  onError?: (message: string) => void;
  onBusyChange?: (busy: boolean) => void;
}

function readExplicitRedirectPath(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('redirect') ?? params.get('next');
  if (!raw) return '';
  const safe = sanitizeNextPath(raw, '');
  if (!safe || safe === '/' || safe === '/login' || safe.startsWith('/login?') || safe.startsWith('/login/')) {
    return '';
  }
  return safe;
}

export function GoogleOneTapAuth({
  disabled = false,
  loadingFallback = false,
  onFallbackOAuthClick,
  onError,
  onBusyChange,
}: GoogleOneTapAuthProps) {
  const clientId = (process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '').trim();
  const [isInAppBrowser, setIsInAppBrowser] = useState(false);
  const [envChecked, setEnvChecked] = useState(false);
  const [scriptReady, setScriptReady] = useState(false);
  const [scriptFailed, setScriptFailed] = useState(false);
  const [gisRendered, setGisRendered] = useState(false);

  const buttonContainerRef = useRef<HTMLDivElement | null>(null);
  const rawNonceRef = useRef<string>('');
  const onErrorRef = useRef(onError);
  const onBusyChangeRef = useRef(onBusyChange);
  onErrorRef.current = onError;
  onBusyChangeRef.current = onBusyChange;

  const supabase = useMemo(() => createClient(), []);

  // Detect WebView & preloaded GIS script cleanly on mount
  useEffect(() => {
    const env = getClientBrowserEnvironment();
    setIsInAppBrowser(env.isInAppBrowser);
    setEnvChecked(true);

    if (!env.isInAppBrowser && window.google?.accounts?.id) {
      setScriptReady(true);
    }
  }, []);

  const canUseGis = envChecked && Boolean(clientId) && !isInAppBrowser && !scriptFailed;

  useEffect(() => {
    if (!canUseGis || !scriptReady) return;
    const googleId = window.google?.accounts?.id;
    if (!googleId) return;

    let cancelled = false;

    const setupGoogleOneTap = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (cancelled || session?.user) {
          return;
        }

        const { rawNonce, hashedNonce } = await generateGoogleNonce();
        if (cancelled) return;

        rawNonceRef.current = rawNonce;

        googleId.initialize({
          client_id: clientId,
          nonce: hashedNonce,
          auto_select: false,
          cancel_on_tap_outside: true,
          itp_support: true,
          use_fedcm_for_prompt: true,
          callback: async (response: GoogleCredentialResponse) => {
            if (!response.credential) {
              onErrorRef.current?.('Không nhận được thông tin xác thực từ Google. Vui lòng thử lại.');
              return;
            }

            onErrorRef.current?.('');
            onBusyChangeRef.current?.(true);

            const { data, error: idTokenError } = await supabase.auth.signInWithIdToken({
              provider: 'google',
              token: response.credential,
              nonce: rawNonceRef.current,
            });

            if (idTokenError) {
              onErrorRef.current?.(
                'Đăng nhập Google không thành công. Vui lòng thử lại hoặc dùng mã 6 số qua Email.',
              );
              onBusyChangeRef.current?.(false);
              return;
            }

            if (data.user?.email) {
              try {
                window.localStorage.setItem(LAST_LOGIN_EMAIL_STORAGE_KEY, data.user.email);
              } catch {
                // Ignore storage write errors in restricted modes
              }
            }

            // Confirm `sb-*` session cookies are flushed to `document.cookie` before hard navigation
            await ensureBrowserSessionPersisted(supabase, data.session);

            let targetPath = resolvePostLoginRedirect(readExplicitRedirectPath(), '/dashboard');
            if (targetPath === '/dashboard' && data.user) {
              try {
                const [{ data: prof }, { data: membership }] = await Promise.all([
                  supabase
                    .from('profiles')
                    .select('onboarding_completed_at')
                    .eq('id', data.user.id)
                    .maybeSingle(),
                  supabase
                    .from('club_members')
                    .select('club_id')
                    .eq('user_id', data.user.id)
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
              } catch {
                // Fallback cleanly to /dashboard if profile lookup errors
              }
            }

            window.location.assign(targetPath);
          },
        });

        if (buttonContainerRef.current) {
          buttonContainerRef.current.innerHTML = '';
          const containerWidth = buttonContainerRef.current.offsetWidth || 316;
          googleId.renderButton(buttonContainerRef.current, {
            type: 'standard',
            theme: 'outline',
            size: 'large',
            shape: 'rectangular',
            text: 'continue_with',
            locale: 'vi',
            width: clampGisButtonWidth(containerWidth),
          });
          setGisRendered(true);
        }

        googleId.prompt();
      } catch {
        if (!cancelled) {
          setScriptFailed(true);
        }
      }
    };

    void setupGoogleOneTap();

    return () => {
      cancelled = true;
      try {
        window.google?.accounts?.id?.cancel();
      } catch {
        // Ignore cleanup errors if GIS prompt is inactive
      }
    };
  }, [canUseGis, clientId, scriptReady, supabase]);

  return (
    <div className="w-full">
      {canUseGis && (
        <Script
          src="https://accounts.google.com/gsi/client"
          strategy="afterInteractive"
          onLoad={() => setScriptReady(true)}
          onError={() => setScriptFailed(true)}
        />
      )}

      {canUseGis && (
        <div
          ref={buttonContainerRef}
          className={`w-full flex items-center justify-center overflow-hidden ${
            gisRendered ? 'min-h-[44px]' : 'h-0 opacity-0 pointer-events-none'
          } ${disabled ? 'opacity-50 pointer-events-none' : ''}`}
        />
      )}

      {(!canUseGis || !gisRendered) && (
        <button
          type="button"
          onClick={onFallbackOAuthClick}
          disabled={disabled}
          className="w-full min-h-[52px] flex items-center justify-center gap-3 px-4 rounded-xl bg-white border border-slate-200/90 shadow-sm hover:bg-slate-50 active:scale-[0.99] transition text-[15px] font-semibold text-slate-800 disabled:opacity-50"
        >
          {loadingFallback ? (
            <Loader2 className="w-5 h-5 animate-spin text-[#0F3D2E]" />
          ) : (
            <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
          )}
          <span>Tiếp tục với Google</span>
        </button>
      )}
    </div>
  );
}
