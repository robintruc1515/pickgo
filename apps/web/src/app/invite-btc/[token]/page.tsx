'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, ShieldCheck, Trophy } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';

interface InvitePreview {
  found: boolean;
  status?: 'pending' | 'accepted' | 'revoked' | 'expired';
  role?: 'director' | 'coordinator' | 'scorer';
  tournament_id?: string;
  tournament_name?: string;
  club_name?: string | null;
}

const ROLE_LABEL: Record<string, string> = {
  director: 'Trưởng Ban Tổ Chức',
  coordinator: 'Điều phối viên Giải đấu',
  scorer: 'Thư ký Nhập điểm',
};

export default function AcceptBtcInvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const supabase = createClient();
      const [{ data: prev }, { data: auth }] = await Promise.all([
        supabase.rpc('get_public_btc_invite_preview', { p_invite_token: token }),
        supabase.auth.getUser(),
      ]);
      if (!active) return;
      setPreview((prev as unknown as InvitePreview) ?? { found: false });
      setIsLoggedIn(Boolean(auth.user));
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  async function handleAccept() {
    if (!isLoggedIn) {
      router.push(`/login?next=${encodeURIComponent(`/invite-btc/${token}`)}`);
      return;
    }
    setBusy(true);
    setErr(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc('accept_tournament_btc_invite', {
      p_invite_token: token,
    });
    setBusy(false);
    if (error) {
      setErr(error.message);
      return;
    }
    const res = data as unknown as { tournament_id?: string };
    if (res?.tournament_id) {
      router.push(`/tournaments/${res.tournament_id}`);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="h-56 w-full max-w-sm animate-pulse rounded-3xl bg-slate-200" />
      </div>
    );
  }

  const validPending = preview?.found && preview.status === 'pending';

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
      <StandalonePageHeader title="Lời mời Ban Tổ Chức" fallbackHref="/tournaments" />
      <div className="flex-1 flex items-center justify-center p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-xl text-center space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0F3D2E]/10 text-[#0F3D2E]">
          <ShieldCheck className="h-7 w-7" />
        </div>

        {!preview?.found ? (
          <>
            <h1 className="text-lg font-bold text-slate-900">
              Lời mời không tồn tại
            </h1>
            <p className="text-xs text-slate-500">
              Liên kết mời Ban Tổ Chức này không hợp lệ hoặc đã bị xóa.
            </p>
            <Link
              href="/tournaments"
              prefetch={false}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#0F3D2E] text-sm font-bold text-white"
            >
              Về trang Giải đấu
            </Link>
          </>
        ) : !validPending ? (
          <>
            <h1 className="text-lg font-bold text-slate-900">
              Lời mời không còn hiệu lực
            </h1>
            <p className="text-xs text-slate-500">
              Trạng thái hiện tại:{' '}
              {preview.status === 'accepted'
                ? 'Đã được chấp nhận'
                : preview.status === 'revoked'
                  ? 'Đã bị thu hồi'
                  : 'Đã hết hạn'}
              .
            </p>
            <Link
              href="/tournaments"
              prefetch={false}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#0F3D2E] text-sm font-bold text-white"
            >
              Về trang Giải đấu
            </Link>
          </>
        ) : (
          <>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#C9A227]/15 px-3 py-1 text-xs font-bold text-[#8A6D0B]">
              <Trophy className="h-3.5 w-3.5" />
              <span>Lời mời Ban Tổ Chức PickGo</span>
            </div>

            <h1 className="text-xl font-extrabold text-slate-900">
              {preview.tournament_name}
            </h1>
            {preview.club_name && (
              <p className="text-xs font-medium text-slate-500">
                CLB {preview.club_name}
              </p>
            )}

            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-[#0F3D2E]">
              Vai trò được mời:{' '}
              <strong className="font-bold">
                {ROLE_LABEL[preview.role ?? 'coordinator'] ?? preview.role}
              </strong>
            </div>

            {err && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {err}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAccept()}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] px-4 text-sm font-bold text-white hover:bg-[#165B43] disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" />
              {isLoggedIn
                ? busy
                  ? 'Đang xác nhận...'
                  : 'Chấp nhận tham gia BTC'
                : 'Đăng nhập để nhận lời mời'}
            </button>
          </>
        )}
      </div>
      </div>
    </div>
  );
}
