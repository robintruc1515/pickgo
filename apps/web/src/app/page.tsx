import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Users, Calendar, Wifi } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { BRAND_NAME, BRAND_TAGLINE } from '@/lib/brand';
import { InAppBrowserGuard } from '@/components/pwa/in-app-browser-guard';
import { HomeOneTapLogin } from '@/components/auth/HomeOneTapLogin';

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect('/dashboard');
  }

  return (
    <div className="min-h-[100dvh] flex flex-col bg-gradient-to-b from-[#ECFDF5] via-[#F8FAFC] to-[#F1F5F9] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <InAppBrowserGuard />

      <main className="flex-1 flex flex-col items-center justify-center px-5 py-6">
        <div className="w-full max-w-2xl text-center space-y-6 sm:space-y-8">
          {/* Logo & Title */}
          <div className="space-y-3">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl overflow-hidden shadow-md ring-1 ring-black/5">
              <img src="/icon.svg" alt={BRAND_NAME} className="w-16 h-16 rounded-2xl object-cover" />
            </div>
            <div className="space-y-1">
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
                {BRAND_NAME}
              </h1>
              <p className="text-sm sm:text-base text-slate-600">{BRAND_TAGLINE}</p>
            </div>
          </div>

          {/* 1-Tap Google Auth + 6-digit OTP fallback */}
          <HomeOneTapLogin />

          {/* Features Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left pt-1">
            <Link
              href="/clubs"
              prefetch={false}
              data-testid="home-multi-club-link"
              className="p-4 rounded-2xl border border-slate-200/80 bg-white/95 shadow-xs hover:border-[#0F3D2E]/30 hover:shadow-sm transition"
            >
              <Users className="w-5 h-5 text-[#0F3D2E] mb-2" />
              <h2 className="font-bold text-sm text-[#0F172A]">Đa CLB</h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-snug">
                Quản lý nhiều CLB, một tài khoản thuộc nhiều CLB.
              </p>
            </Link>
            <Link
              href="/tournaments"
              prefetch={false}
              data-testid="home-tournaments-link"
              className="p-4 rounded-2xl border border-slate-200/80 bg-white/95 shadow-xs hover:border-[#0F3D2E]/30 hover:shadow-sm transition"
            >
              <Calendar className="w-5 h-5 text-[#0F3D2E] mb-2" />
              <h2 className="font-bold text-sm text-[#0F172A]">Điều hành giải</h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-snug">
                Bốc thăm, xếp lịch, nhập điểm, BXH tự động.
              </p>
            </Link>
            <div className="p-4 rounded-2xl border border-slate-200/80 bg-white/95 shadow-xs">
              <Wifi className="w-5 h-5 text-[#0F3D2E] mb-2" />
              <h2 className="font-bold text-sm text-[#0F172A]">Offline-first</h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-snug">
                Trọng tài nhập điểm không cần 4G, tự đồng bộ.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
