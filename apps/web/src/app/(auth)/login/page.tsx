'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createClient,
  ensureBrowserSessionPersisted,
} from '@/lib/supabase/client';
import { getPublicAppUrl } from '@/lib/app-url';
import Link from 'next/link';
import { Mail, Lock, Loader2, ShieldCheck, RotateCcw } from 'lucide-react';
import { getClientBrowserEnvironment } from '@/lib/in-app-browser';
import { InAppBrowserGuard, InAppOAuthModal } from '@/components/pwa/in-app-browser-guard';
import { GoogleOneTapAuth } from '@/components/auth/GoogleOneTapAuth';
import { FestiveSnowfall } from '@/components/festive/festive-snowfall';
import {
  ChristmasFairyLights,
  FestiveHeaderRibbon,
  PickGoSantaWordmark,
  SantaHatIcon,
} from '@/components/festive/christmas-decorations';
import {
  LAST_LOGIN_EMAIL_STORAGE_KEY,
  OTP_LENGTH,
  OTP_RESEND_COOLDOWN_SECONDS,
  applyOtpInput,
  isOtpComplete,
  resolvePostLoginRedirect,
} from '@/lib/auth/login-helpers';

const EMPTY_OTP_DIGITS = Array.from({ length: OTP_LENGTH }, () => '');

function readRedirectTarget(fallback = '/dashboard'): string {
  if (typeof window === 'undefined') return fallback;
  const params = new URLSearchParams(window.location.search);
  return resolvePostLoginRedirect(params.get('redirect') ?? params.get('next'), fallback);
}

export default function LoginPage() {
  const [authMode, setAuthMode] = useState<'otp' | 'password'>('otp');
  const [otpStep, setOtpStep] = useState<'email' | 'verify'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpDigits, setOtpDigits] = useState<string[]>(EMPTY_OTP_DIGITS);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [loadingAction, setLoadingAction] = useState<'google' | 'otp-send' | 'otp-verify' | 'password' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [oauthModalOpen, setOauthModalOpen] = useState(false);
  const [deviceOs, setDeviceOs] = useState<'ios' | 'android' | 'other'>('other');
  const [isReviewerMode, setIsReviewerMode] = useState(false);

  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const supabase = useMemo(() => createClient(), []);

  const isBusy = loadingAction !== null;
  const trimmedEmail = email.trim();
  const otpReady = isOtpComplete(otpDigits);

  // Restore last used email from localStorage and surface callback error if redirected from /auth/callback
  useEffect(() => {
    try {
      const savedEmail = window.localStorage.getItem(LAST_LOGIN_EMAIL_STORAGE_KEY);
      if (savedEmail && savedEmail.trim()) {
        setEmail(savedEmail.trim());
      }
    } catch {
      // Ignore storage access errors in strict private modes
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('reviewer') === '1') {
      setIsReviewerMode(true);
      setAuthMode('password');
    }
    if (params.get('error') === 'auth_callback_failed') {
      setError('Không thể hoàn tất đăng nhập. Vui lòng thử lại hoặc dùng mã 6 số qua Email.');
    }
  }, []);

  // Countdown timer for OTP resend
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const persistLastEmail = (value: string) => {
    try {
      window.localStorage.setItem(LAST_LOGIN_EMAIL_STORAGE_KEY, value);
    } catch {
      // Ignore storage write errors
    }
  };

  const focusOtpBox = (index: number) => {
    window.requestAnimationFrame(() => {
      const target = otpInputRefs.current[index];
      if (target) {
        target.focus();
        target.select();
      }
    });
  };

  const handleGoogleLogin = async () => {
    const env = getClientBrowserEnvironment();
    if (env.isInAppBrowser) {
      setDeviceOs(env.os);
      setOauthModalOpen(true);
      return;
    }

    setLoadingAction('google');
    setError('');
    setMessage('');

    const safeNext = readRedirectTarget('/dashboard');
    const callbackUrl = `${getPublicAppUrl()}/auth/callback?next=${encodeURIComponent(safeNext)}`;

    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: callbackUrl,
      },
    });

    if (oauthError) {
      setError(oauthError.message);
      setLoadingAction(null);
    }
  };

  const sendOtpCode = async (isResend = false) => {
    if (!trimmedEmail || isBusy) return;

    setLoadingAction('otp-send');
    setError('');
    setMessage('');

    const { error: otpError } = await supabase.auth.signInWithOtp({
      email: trimmedEmail,
      options: {
        shouldCreateUser: true,
      },
    });

    setLoadingAction(null);

    if (otpError) {
      setError(otpError.message);
      return;
    }

    persistLastEmail(trimmedEmail);
    setOtpStep('verify');
    setOtpDigits(EMPTY_OTP_DIGITS);
    setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
    setMessage(
      isResend
        ? 'Đã gửi lại mã 6 số mới. Vui lòng kiểm tra hộp thư (hoặc thư mục Spam).'
        : 'Đã gửi mã xác nhận 6 số tới email của bạn.',
    );
    focusOtpBox(0);
  };

  const handleSendOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendOtpCode(false);
  };

  const handleVerifyEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = otpDigits.join('');
    if (!trimmedEmail || !isOtpComplete(otpDigits) || isBusy) return;

    setLoadingAction('otp-verify');
    setError('');
    setMessage('');

    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: trimmedEmail,
      token,
      type: 'email',
    });

    if (verifyError) {
      setError('Mã OTP không hợp lệ hoặc đã hết hạn. Vui lòng kiểm tra lại hoặc gửi lại mã mới.');
      setLoadingAction(null);
      return;
    }

    persistLastEmail(trimmedEmail);
    const {
      data: { session: activeSession },
    } = await supabase.auth.getSession();
    await ensureBrowserSessionPersisted(supabase, activeSession);
    const nextPath = readRedirectTarget('/dashboard');
    window.location.assign(nextPath);
  };

  const handleOtpBoxChange = (index: number, rawValue: string) => {
    const { digits, nextFocusIndex } = applyOtpInput(otpDigits, index, rawValue);
    setOtpDigits(digits);
    if (error) setError('');
    if (rawValue.trim() !== '') {
      focusOtpBox(nextFocusIndex);
    }
  };

  const handleOtpBoxPaste = (index: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (!pasted) return;
    e.preventDefault();
    const { digits, nextFocusIndex } = applyOtpInput(otpDigits, index, pasted);
    setOtpDigits(digits);
    if (error) setError('');
    focusOtpBox(nextFocusIndex);
  };

  const handleOtpBoxKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (!otpDigits[index] && index > 0) {
        e.preventDefault();
        const nextDigits = [...otpDigits];
        nextDigits[index - 1] = '';
        setOtpDigits(nextDigits);
        focusOtpBox(index - 1);
      }
      return;
    }
    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      focusOtpBox(index - 1);
      return;
    }
    if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      e.preventDefault();
      focusOtpBox(index + 1);
    }
  };

  const handleChangeEmail = () => {
    setOtpStep('email');
    setOtpDigits(EMPTY_OTP_DIGITS);
    setResendCooldown(0);
    setError('');
    setMessage('');
    window.requestAnimationFrame(() => emailInputRef.current?.focus());
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedEmail || !password || isBusy) return;

    setLoadingAction('password');
    setError('');
    setMessage('');

    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: trimmedEmail,
      password,
    });

    if (signInError) {
      setError(signInError.message);
      setLoadingAction(null);
      return;
    }

    persistLastEmail(trimmedEmail);
    const {
      data: { session: activeSession },
    } = await supabase.auth.getSession();
    await ensureBrowserSessionPersisted(supabase, activeSession);
    const nextPath = readRedirectTarget('/dashboard');
    window.location.assign(nextPath);
  };

  const switchAuthMode = (nextMode: 'otp' | 'password') => {
    setAuthMode(nextMode);
    setError('');
    setMessage('');
    if (nextMode === 'otp') {
      setOtpStep('email');
      setOtpDigits(EMPTY_OTP_DIGITS);
    }
  };

  return (
    <div className="relative min-h-[100dvh] flex flex-col bg-gradient-to-b from-[#ECFDF5] via-[#F8FAFC] to-[#FEF3C7]/35 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <FestiveSnowfall />
      <InAppBrowserGuard />

      <div className="relative z-10 flex-1 flex items-center justify-center px-4 py-4">
        <div className="relative overflow-hidden w-full max-w-[366px] sm:max-w-[400px] rounded-3xl border border-[#C9A227]/35 bg-white shadow-[0_16px_38px_-14px_rgba(15,61,46,0.18)]">
          <FestiveHeaderRibbon />
          <ChristmasFairyLights compact wireTone="pine" className="top-[3px]" />
          <div className="px-5 pt-7 pb-6 sm:p-7 sm:pt-8 space-y-4">
            {/* 1. Compact Festive Hero */}
            <div className="text-center space-y-2">
              <div className="relative inline-flex items-center justify-center">
                <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl overflow-hidden shadow-sm ring-2 ring-[#C9A227]/45">
                  <img src="/icon.svg" alt="PickGo" className="w-14 h-14 rounded-2xl object-cover" />
                </div>
                <SantaHatIcon className="absolute -top-2.5 -left-2.5 w-7 h-6 -rotate-12 drop-shadow-[0_2px_3px_rgba(15,23,42,0.22)]" />
              </div>
              <div className="space-y-1">
                <h1 className="text-[22px] leading-tight font-extrabold tracking-tight text-[#0F172A] inline-flex items-center justify-center gap-1.5 flex-wrap">
                  <span>Đăng nhập</span>
                  <PickGoSantaWordmark textClassName="text-[22px] text-[#0F3D2E]" />
                </h1>
                <p className="text-[13.5px] leading-snug text-slate-600">
                  🎄 Mùa Giáng sinh an lành • Lên sân &amp; Kết nối giải đấu
                </p>
              </div>
            </div>

          {/* 2. Primary CTA #1 — Google One Tap & Direct GIS Sign-In */}
          <GoogleOneTapAuth
            disabled={isBusy}
            loadingFallback={loadingAction === 'google'}
            onFallbackOAuthClick={handleGoogleLogin}
            onError={setError}
            onBusyChange={(busy) => setLoadingAction(busy ? 'google' : null)}
          />

          {/* 3. Hairline Divider */}
          <div className="relative flex items-center py-0.5">
            <div className="flex-grow border-t border-slate-200/80" />
            <span className="shrink-0 px-3 text-xs font-medium text-slate-400">
              {authMode === 'otp' ? 'hoặc dùng mã 6 số qua Email' : 'hoặc đăng nhập bằng mật khẩu'}
            </span>
            <div className="flex-grow border-t border-slate-200/80" />
          </div>

          {/* 4. Passwordless Email 6-Digit OTP Flow OR Hidden Password Flow */}
          {authMode === 'otp' ? (
            otpStep === 'email' ? (
              <form onSubmit={handleSendOtpSubmit} className="space-y-3">
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-slate-400" />
                  <input
                    ref={emailInputRef}
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Nhập email của bạn"
                    required
                    disabled={isBusy}
                    aria-label="Email đăng nhập"
                    className="w-full h-[50px] pl-10 pr-4 rounded-xl border border-slate-200 bg-white text-base text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/20 disabled:opacity-50 transition"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isBusy || !trimmedEmail}
                  className="w-full min-h-[50px] flex items-center justify-center gap-2 px-4 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] active:scale-[0.99] text-white text-[15px] font-semibold shadow-sm transition disabled:opacity-45 disabled:active:scale-100"
                >
                  {loadingAction === 'otp-send' && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Gửi mã xác nhận 6 số</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyEmailOtp} className="space-y-3">
                <p className="text-center text-[13px] text-slate-600 leading-snug">
                  Nhập mã 6 số đã gửi tới{' '}
                  <span className="font-semibold text-[#0F172A] break-all">{trimmedEmail}</span>
                </p>

                <div className="grid grid-cols-6 gap-2" role="group" aria-label="Mã OTP 6 số">
                  {otpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                      maxLength={OTP_LENGTH}
                      value={digit}
                      onChange={(e) => handleOtpBoxChange(idx, e.target.value)}
                      onPaste={(e) => handleOtpBoxPaste(idx, e)}
                      onKeyDown={(e) => handleOtpBoxKeyDown(idx, e)}
                      disabled={isBusy}
                      aria-label={`Chữ số OTP thứ ${idx + 1}`}
                      className="h-[52px] w-full rounded-xl border border-slate-200 bg-slate-50/70 text-center text-[22px] font-extrabold text-[#0F172A] focus:bg-white focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/20 focus:outline-none disabled:opacity-50 transition"
                    />
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={isBusy || !otpReady}
                  className="w-full min-h-[50px] flex items-center justify-center gap-2 px-4 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] active:scale-[0.99] text-white text-[15px] font-semibold shadow-sm transition disabled:opacity-45 disabled:active:scale-100"
                >
                  {loadingAction === 'otp-verify' && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Xác nhận &amp; Vào sân</span>
                </button>

                <div className="flex items-center justify-between pt-0.5 text-xs">
                  <button
                    type="button"
                    disabled={isBusy || resendCooldown > 0}
                    onClick={() => void sendOtpCode(true)}
                    className="min-h-[44px] px-1 inline-flex items-center gap-1 font-semibold text-[#0F3D2E] hover:underline disabled:text-slate-400 disabled:no-underline"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>
                      {resendCooldown > 0 ? `Gửi lại mã (${resendCooldown}s)` : 'Gửi lại mã'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleChangeEmail}
                    className="min-h-[44px] px-2 inline-flex items-center font-semibold text-slate-500 hover:text-slate-800 hover:underline disabled:opacity-50"
                  >
                    Đổi email
                  </button>
                </div>
              </form>
            )
          ) : (
            <form onSubmit={handlePasswordLogin} className="space-y-3">
              {isReviewerMode && (
                <div
                  data-testid="reviewer-mode-badge"
                  className="rounded-xl border border-[#C9A227]/45 bg-[#FEF3C7]/60 px-3 py-2 text-center text-[11px] font-bold text-[#0F3D2E]"
                >
                  Chế độ đăng nhập tài khoản kiểm thử
                </div>
              )}
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-slate-400" />
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email của bạn"
                  required
                  disabled={isBusy}
                  aria-label="Email đăng nhập"
                  className="w-full h-[50px] pl-10 pr-4 rounded-xl border border-slate-200 bg-white text-base text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/20 disabled:opacity-50 transition"
                />
              </div>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-slate-400" />
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mật khẩu"
                  required
                  disabled={isBusy}
                  aria-label="Mật khẩu"
                  className="w-full h-[50px] pl-10 pr-4 rounded-xl border border-slate-200 bg-white text-base text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/20 disabled:opacity-50 transition"
                />
              </div>
              <button
                type="submit"
                disabled={isBusy || !trimmedEmail || !password}
                className="w-full min-h-[50px] flex items-center justify-center gap-2 px-4 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] active:scale-[0.99] text-white text-[15px] font-semibold shadow-sm transition disabled:opacity-45 disabled:active:scale-100"
              >
                {loadingAction === 'password' && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Đăng nhập</span>
              </button>
            </form>
          )}

          {/* Feedback banners */}
          {message && (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-[13px] font-medium text-[#0F3D2E]"
            >
              {message}
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-[#C81E3A]"
            >
              {error}
            </div>
          )}

          {/* 5. Trust line & Hidden Password Toggle */}
          <div className="pt-1 space-y-2.5 border-t border-slate-100">
            <div className="flex items-center justify-center gap-1.5 text-[12px] text-slate-500 text-center">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0F3D2E] shrink-0" />
              <span>Tự động lưu đăng nhập — lần sau mở app là vào ngay</span>
            </div>

            <div className="text-center">
              {authMode === 'otp' ? (
                <button
                  type="button"
                  onClick={() => switchAuthMode('password')}
                  className="min-h-[44px] px-3 inline-flex items-center justify-center text-xs font-medium text-slate-400 hover:text-slate-600 transition underline-offset-2 hover:underline"
                >
                  Đăng nhập bằng mật khẩu
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => switchAuthMode('otp')}
                  className="min-h-[44px] px-3 inline-flex items-center justify-center text-xs font-medium text-[#0F3D2E] hover:underline transition underline-offset-2"
                >
                  Quay lại đăng nhập bằng mã OTP 6 số
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-slate-500 text-center">
              <Link href="/terms" className="underline hover:text-[#0F3D2E]">
                Điều khoản sử dụng
              </Link>
              <span>•</span>
              <Link href="/privacy" className="underline hover:text-[#0F3D2E]">
                Chính sách bảo mật
              </Link>
            </div>
          </div>
          </div>
        </div>
      </div>

      <InAppOAuthModal
        open={oauthModalOpen}
        os={deviceOs}
        onClose={() => setOauthModalOpen(false)}
        onSwitchToMagicLink={() => {
          setOauthModalOpen(false);
          switchAuthMode('otp');
          window.requestAnimationFrame(() => emailInputRef.current?.focus());
        }}
      />
    </div>
  );
}
