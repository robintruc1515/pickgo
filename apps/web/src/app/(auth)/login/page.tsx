'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Mail, Lock, Loader2 } from 'lucide-react';
import { getClientBrowserEnvironment } from '@/lib/in-app-browser';
import { InAppBrowserGuard, InAppOAuthModal } from '@/components/pwa/in-app-browser-guard';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [mode, setMode] = useState<'password' | 'magic'>('password');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [oauthModalOpen, setOauthModalOpen] = useState(false);
  const [deviceOs, setDeviceOs] = useState<'ios' | 'android' | 'other'>('other');
  const router = useRouter();
  const supabase = createClient();

  const handleGoogleLogin = async () => {
    const env = getClientBrowserEnvironment();
    if (env.isInAppBrowser) {
      setDeviceOs(env.os);
      setOauthModalOpen(true);
      return;
    }

    setLoading(true);
    setError('');
    const rawNext = new URLSearchParams(window.location.search).get('next');
    const safeNext = rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;
    const callbackUrl = safeNext
      ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`
      : `${window.location.origin}/auth/callback`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: callbackUrl,
      },
    });
    if (error) {
      setError(error.message);
      setLoading(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;

    setLoading(true);
    setError('');
    setMessage('');

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      const next = new URLSearchParams(window.location.search).get('next') || '/dashboard';
      router.push(next);
      router.refresh();
    }
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;

    setLoading(true);
    setError('');
    setMessage('');

    const rawNext = new URLSearchParams(window.location.search).get('next');
    const safeNext = rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;
    const callbackUrl = safeNext
      ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`
      : `${window.location.origin}/auth/callback`;

    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        emailRedirectTo: callbackUrl,
      },
    });

    setLoading(false);
    if (error) {
      setError(error.message);
    } else {
      setOtpSent(true);
      setOtpCode('');
      setMessage(
        'Đã gửi email chứa liên kết đăng nhập & mã OTP 6 số. Bạn có thể bấm link trong email hoặc nhập trực tiếp mã 6 số bên dưới.',
      );
    }
  };

  const handleVerifyEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    const cleanToken = otpCode.trim();
    if (!cleanEmail || cleanToken.length !== 6) return;

    setLoading(true);
    setError('');
    setMessage('');

    const { error } = await supabase.auth.verifyOtp({
      email: cleanEmail,
      token: cleanToken,
      type: 'email',
    });

    if (error) {
      setError('Mã OTP không hợp lệ hoặc đã hết hạn. Vui lòng kiểm tra lại hoặc gửi lại mã mới.');
      setLoading(false);
      return;
    }

    const rawNext = new URLSearchParams(window.location.search).get('next');
    const safeNext =
      rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/clubs';
    router.push(safeNext);
    router.refresh();
  };

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-[#ECFDF5] via-white to-[#F8FAFC] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <InAppBrowserGuard />
      <div className="flex-1 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-5">
        {/* Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl zalo-header-gradient text-white shadow">
            <img src="/icon.svg" alt="PickGo" className="w-14 h-14 rounded-2xl" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#0F172A]">Đăng nhập PickGo</h1>
          <p className="text-sm text-slate-500">Lên sân, Kết nối &amp; Giải đấu Pickleball</p>
        </div>

        {/* Google OAuth */}
        <button
          onClick={handleGoogleLogin}
          disabled={loading}
          className="w-full min-h-[48px] flex items-center justify-center gap-3 px-4 py-3 border border-slate-200 rounded-xl bg-white text-slate-800 font-semibold shadow-xs hover:bg-slate-50 transition disabled:opacity-50"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          Đăng nhập nhanh bằng Google
        </button>

        {/* Toggle Email / Password & Magic Link */}
        {!showEmailForm ? (
          <button
            type="button"
            onClick={() => setShowEmailForm(true)}
            className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-600 transition"
          >
            Đăng nhập bằng Email hoặc Magic Link
          </button>
        ) : (
          <div className="space-y-4 pt-1 border-t border-slate-100">
            <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode('password');
                  setError('');
                  setMessage('');
                }}
                className={`min-h-[38px] rounded-lg transition ${
                  mode === 'password'
                    ? 'bg-white text-[#0F3D2E] shadow-xs'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Email &amp; Mật khẩu
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('magic');
                  setOtpSent(false);
                  setOtpCode('');
                  setError('');
                  setMessage('');
                }}
                className={`min-h-[38px] rounded-lg transition ${
                  mode === 'magic'
                    ? 'bg-white text-[#0F3D2E] shadow-xs'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Email OTP / Magic Link
              </button>
            </div>

            {mode === 'password' ? (
              <form onSubmit={handlePasswordLogin} className="space-y-3">
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email của bạn"
                    required
                    disabled={loading}
                    className="w-full min-h-[48px] pl-10 pr-4 py-3 border border-slate-200 rounded-xl text-base focus:outline-none focus:ring-2 focus:ring-[#0F3D2E] disabled:opacity-50"
                  />
                </div>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mật khẩu"
                    required
                    disabled={loading}
                    className="w-full min-h-[48px] pl-10 pr-4 py-3 border border-slate-200 rounded-xl text-base focus:outline-none focus:ring-2 focus:ring-[#0F3D2E] disabled:opacity-50"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading || !email.trim() || !password}
                  className="w-full min-h-[48px] flex items-center justify-center gap-2 px-4 py-3 bg-[#0F3D2E] text-white font-bold rounded-xl hover:bg-[#165B43] transition disabled:opacity-50"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Đăng nhập
                </button>
              </form>
            ) : (
              <div className="space-y-3">
                <form onSubmit={handleMagicLink} className="space-y-3">
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email của bạn"
                      required
                      disabled={loading}
                      className="w-full min-h-[48px] pl-10 pr-4 py-3 border border-slate-200 rounded-xl text-base focus:outline-none focus:ring-2 focus:ring-[#0F3D2E] disabled:opacity-50"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading || !email.trim()}
                    className="w-full min-h-[48px] flex items-center justify-center gap-2 px-4 py-3 bg-[#0F3D2E] text-white font-bold rounded-xl hover:bg-[#165B43] transition disabled:opacity-50"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    {otpSent ? 'Gửi lại mã / liên kết' : 'Gửi mã OTP & liên kết đăng nhập'}
                  </button>
                </form>

                {otpSent && (
                  <form
                    onSubmit={handleVerifyEmailOtp}
                    className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3"
                  >
                    <label className="block text-xs font-semibold text-[#0F3D2E]">
                      Nhập mã OTP 6 số từ email
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      disabled={loading}
                      className="w-full min-h-[48px] px-4 py-2.5 border border-emerald-300 bg-white rounded-xl text-center text-lg font-extrabold tracking-[0.35em] text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E] disabled:opacity-50"
                    />
                    <button
                      type="submit"
                      disabled={loading || otpCode.trim().length !== 6}
                      className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 bg-[#0F3D2E] text-white text-sm font-bold rounded-xl hover:bg-[#165B43] transition disabled:opacity-50"
                    >
                      {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                      Xác nhận mã 6 số
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        )}

        {/* Messages */}
        {message && (
          <div className="p-3 rounded-lg bg-green-50 border border-green-200 text-green-800 text-sm">
            {message}
          </div>
        )}
        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm">
            {error}
          </div>
        )}
      </div>
      </div>
      <InAppOAuthModal
        open={oauthModalOpen}
        os={deviceOs}
        onClose={() => setOauthModalOpen(false)}
        onSwitchToMagicLink={() => {
          setOauthModalOpen(false);
          setShowEmailForm(true);
          setMode('magic');
        }}
      />
    </div>
  );
}
