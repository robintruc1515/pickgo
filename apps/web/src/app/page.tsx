import Link from 'next/link';
import { Trophy, Users, Calendar, Wifi, ArrowRight, LogIn } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { BRAND_NAME, BRAND_TAGLINE } from '@/lib/brand';

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-6 bg-gradient-to-b from-green-50 to-white">
      <div className="max-w-2xl text-center space-y-8">
        {/* Logo & Title */}
        <div className="space-y-4">
          <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl zalo-header-gradient text-white shadow-lg">
            <Trophy className="w-10 h-10" />
          </div>
          <h1 className="text-4xl font-bold text-gray-900">{BRAND_NAME}</h1>
          <p className="text-lg text-gray-600">
            {BRAND_TAGLINE}
          </p>
        </div>

        {/* CTA Buttons */}
        <div className="flex flex-wrap items-center justify-center gap-3">
          {user ? (
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-green-600 text-white font-semibold shadow-sm hover:bg-green-700 transition"
            >
              Vào Dashboard
              <ArrowRight className="w-4 h-4" />
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-green-600 text-white font-semibold shadow-sm hover:bg-green-700 transition"
              >
                <LogIn className="w-4 h-4" />
                Đăng nhập để bắt đầu
              </Link>
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-gray-300 bg-white text-gray-700 font-semibold shadow-sm hover:bg-gray-50 transition"
              >
                Vào Dashboard
                <ArrowRight className="w-4 h-4" />
              </Link>
            </>
          )}
        </div>

        {/* Features Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-left">
          <Link
            href="/clubs"
            className="p-4 rounded-xl border border-gray-200 bg-white shadow-sm hover:border-green-300 hover:shadow transition"
          >
            <Users className="w-6 h-6 text-green-600 mb-2" />
            <h3 className="font-semibold text-gray-900">Đa CLB</h3>
            <p className="text-sm text-gray-500">
              Quản lý nhiều CLB, một tài khoản thuộc nhiều CLB.
            </p>
          </Link>
          <Link
            href="/tournaments"
            className="p-4 rounded-xl border border-gray-200 bg-white shadow-sm hover:border-green-300 hover:shadow transition"
          >
            <Calendar className="w-6 h-6 text-green-600 mb-2" />
            <h3 className="font-semibold text-gray-900">Điều hành giải</h3>
            <p className="text-sm text-gray-500">
              Bốc thăm, xếp lịch, nhập điểm, BXH tự động.
            </p>
          </Link>
          <div className="p-4 rounded-xl border border-gray-200 bg-white shadow-sm">
            <Wifi className="w-6 h-6 text-green-600 mb-2" />
            <h3 className="font-semibold text-gray-900">Offline-first</h3>
            <p className="text-sm text-gray-500">
              Trọng tài nhập điểm không cần 4G, tự đồng bộ.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
