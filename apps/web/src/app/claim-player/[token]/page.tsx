'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Calendar, CheckCircle2, Loader2, MapPin, Trophy, UserCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { formatDateVN } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';

interface ClaimLinkPreview {
  found: boolean;
  status?: 'active' | 'claimed' | 'revoked' | 'expired';
  tournament_id?: string;
  tournament_name?: string;
  tournament_slug?: string;
  tournament_logo_url?: string | null;
  club_name?: string | null;
  start_date?: string | null;
  start_time?: string | null;
  venue_name?: string | null;
  category_name?: string | null;
  team_name?: string | null;
  player_name?: string;
  expires_at?: string;
}

export default function ClaimPlayerByLinkPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [preview, setPreview] = useState<ClaimLinkPreview | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [doneSlug, setDoneSlug] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const [{ data: prev }, { data: auth }] = await Promise.all([
        supabase.rpc('get_public_player_claim_link_preview', { p_token: token }),
        supabase.auth.getUser(),
      ]);
      if (!active) return;
      setPreview((prev as unknown as ClaimLinkPreview) ?? { found: false });
      setIsLoggedIn(Boolean(auth.user));
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [supabase, token]);

  const handleAccept = async () => {
    if (!isLoggedIn) {
      router.push(`/login?next=${encodeURIComponent(`/claim-player/${token}`)}`);
      return;
    }
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase.rpc('accept_tournament_player_claim_link', {
      p_token: token,
    });
    setBusy(false);
    if (error) {
      const m = error.message;
      setErr(
        m.includes('LINK_EXPIRED')
          ? 'Liên kết này đã hết hạn. Vui lòng xin BTC cấp lại link mới.'
          : m.includes('LINK_NOT_ACTIVE')
            ? 'Liên kết này đã được sử dụng hoặc đã bị thu hồi.'
            : `Lỗi: ${m}`,
      );
      return;
    }
    const res = data as unknown as { tournament_slug?: string };
    if (res?.tournament_slug) {
      setDoneSlug(res.tournament_slug);
      setTimeout(() => {
        router.push(`/live/${res.tournament_slug}?tab=schedule`);
      }, 900);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="h-64 w-full max-w-sm animate-pulse rounded-3xl bg-slate-200" />
      </div>
    );
  }

  const isValidActive = preview?.found && preview.status === 'active';

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
      <StandalonePageHeader title="Xác nhận hồ sơ VĐV" fallbackHref="/tournaments" />
      <div className="flex-1 flex items-center justify-center p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-xl text-center space-y-4">
        <div className="mx-auto w-16 h-16 rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center">
          {preview?.tournament_logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={resolveMediaUrl(preview.tournament_logo_url) ?? undefined}
              alt={preview.tournament_name ?? 'Giải đấu'}
              className="w-full h-full object-cover"
            />
          ) : (
            <Trophy className="w-8 h-8 text-[#C9A227]" />
          )}
        </div>

        {!preview?.found ? (
          <>
            <h1 className="text-lg font-bold text-slate-900">Liên kết không tồn tại</h1>
            <p className="text-xs text-slate-500">
              Liên kết xác nhận VĐV này không hợp lệ hoặc đã bị xóa.
            </p>
            <Link
              href="/tournaments"
              prefetch={false}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#0F3D2E] text-sm font-bold text-white"
            >
              Về trang Giải đấu
            </Link>
          </>
        ) : doneSlug ? (
          <div className="space-y-3 py-2">
            <CheckCircle2 className="w-10 h-10 text-[#0F3D2E] mx-auto" />
            <h1 className="text-lg font-extrabold text-[#0F3D2E]">
              Đã đồng bộ tài khoản thành công!
            </h1>
            <p className="text-xs text-slate-600">
              Đang chuyển sang lịch thi đấu cá nhân của bạn (⭐ Trận của tôi)...
            </p>
          </div>
        ) : !isValidActive ? (
          <>
            <h1 className="text-lg font-bold text-slate-900">Liên kết không còn hiệu lực</h1>
            <p className="text-xs text-slate-500">
              Trạng thái:{' '}
              {preview.status === 'claimed'
                ? 'Đã có tài khoản xác nhận'
                : preview.status === 'revoked'
                  ? 'Đã bị BTC thu hồi'
                  : 'Đã hết hạn'}
              .
            </p>
            {preview.tournament_slug && (
              <Link
                href={`/live/${preview.tournament_slug}`}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#0F3D2E] text-sm font-bold text-white"
              >
                Xem trang giải đấu
              </Link>
            )}
          </>
        ) : (
          <>
            <div className="space-y-1">
              {preview.club_name && (
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F3D2E]">
                  {preview.club_name}
                </p>
              )}
              <h1 className="text-lg font-extrabold text-slate-900 leading-snug">
                {preview.tournament_name}
              </h1>
              <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums pt-0.5">
                {preview.start_date && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-[#0F3D2E]" />
                    {formatDateVN(preview.start_date)}
                    {preview.start_time ? ` • ${preview.start_time}` : ''}
                  </span>
                )}
                {preview.venue_name && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#C9A227]" />
                    {preview.venue_name}
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-left space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#0F3D2E] flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5" />
                Vị trí thi đấu dành cho bạn
              </p>
              <p className="text-base font-extrabold text-slate-900">{preview.player_name}</p>
              {(preview.category_name || preview.team_name) && (
                <p className="text-xs text-slate-600">
                  {preview.category_name}
                  {preview.team_name ? ` • Đội: ${preview.team_name}` : ''}
                </p>
              )}
            </div>

            {err && (
              <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                {err}
              </p>
            )}

            <Button
              type="button"
              disabled={busy}
              onClick={() => void handleAccept()}
              className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
              {isLoggedIn
                ? '✓ Xác nhận đây là tôi & Xem lịch đấu'
                : 'Đăng nhập / Đăng ký để nhận vị trí'}
            </Button>
          </>
        )}
      </div>
      </div>
    </div>
  );
}
