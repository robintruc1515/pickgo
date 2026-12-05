'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Mail, Lock, Loader2, ShieldCheck, RotateCcw } from 'lucide-react';
import { getClientBrowserEnvironment } from '@/lib/in-app-browser';
import { InAppBrowserGuard, InAppOAuthModal } from '@/components/pwa/in-app-browser-guard';
import {
  LAST_LOGIN_EMAIL_STORAGE_KEY,
  OTP_LENGTH,
  OTP_RESEND_COOLDOWN_SECONDS,
  applyOtpInput,
  isOtpComplete,
  sanitizeNextPath,
} from '@/lib/auth/login-helpers';

const EMPTY_OTP_DIGITS = Array.from({ length: OTP_LENGTH }, () => '');

function readRedirectTarget(fallback = '/dashboard'): string {
  if (typeof window === 'undefined') return fallback;
  const params = new URLSearchParams(window.location.search);
  return sanitizeNextPath(params.get('next') ?? params.get('redirect'), fallback);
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

  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const router = useRouter();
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

    const safeNext = readRedirectTarget('');
    const callbackUrl = safeNext
      ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`
      : `${window.location.origin}/auth/callback`;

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
    const nextPath = readRedirectTarget('/dashboard');
    router.push(nextPath);
    router.refresh();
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
    const nextPath = readRedirectTarget('/dashboard');
    router.push(nextPath);
    router.refresh();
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
    <div className="min-h-[100dvh] flex flex-col bg-gradient-to-b from-[#ECFDF5] via-[#F8FAFC] to-[#F1F5F9] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <InAppBrowserGuard />

      <div className="flex-1 flex items-center justify-center px-4 py-4">
        <div className="w-full max-w-[366px] sm:max-w-[400px] rounded-3xl border border-slate-200/80 bg-white px-5 py-6 sm:p-7 shadow-[0_14px_34px_-14px_rgba(15,61,46,0.12)] space-y-4">
          {/* 1. Compact Hero */}
          <div className="text-center space-y-2">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl overflow-hidden shadow-sm ring-1 ring-black/5">
              <img src="/icon.svg" alt="PickGo" className="w-14 h-14 rounded-2xl object-cover" />
            </div>
            <div className="space-y-0.5">
              <h1 className="text-[22px] leading-tight font-extrabold tracking-tight text-[#0F172A]">
                Đăng nhập PickGo
              </h1>
              <p className="text-[14px] leading-snug text-slate-500">
                Lên sân, Kết nối &amp; Giải đấu Pickleball
              </p>
            </div>
          </div>

          {/* 2. Primary CTA #1 — Google 1-Tap */}
          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={isBusy}
            className="w-full min-h-[52px] flex items-center justify-center gap-3 px-4 rounded-xl bg-white border border-slate-200/90 shadow-sm hover:bg-slate-50 active:scale-[0.99] transition text-[15px] font-semibold text-slate-800 disabled:opacity-50"
          >
            {loadingAction === 'google' ? (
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
                    className="inline-flex items-center gap-1 font-semibold text-[#0F3D2E] hover:underline disabled:text-slate-400 disabled:no-underline"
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
                    className="font-semibold text-slate-500 hover:text-slate-800 hover:underline disabled:opacity-50"
                  >
                    Đổi email
                  </button>
                </div>
              </form>
            )
          ) : (
            <form onSubmit={handlePasswordLogin} className="space-y-3">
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
                  className="text-xs font-medium text-slate-400 hover:text-slate-600 transition underline-offset-2 hover:underline"
                >
                  Đăng nhập bằng mật khẩu
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => switchAuthMode('otp')}
                  className="text-xs font-medium text-[#0F3D2E] hover:underline transition underline-offset-2"
                >
                  Quay lại đăng nhập bằng mã OTP 6 số
                </button>
              )}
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
