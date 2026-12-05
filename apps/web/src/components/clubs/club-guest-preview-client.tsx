'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Clock,
  Loader2,
  MapPin,
  Shield,
  ShieldAlert,
  UserPlus,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { SuperAdminClubBypassToggle } from './super-admin-club-bypass-toggle';
import { Button } from '@/components/ui/button';

export interface ClubGuestPreviewData {
  found: boolean;
  club?: {
    id: string;
    name: string;
    slug: string;
    logo_url: string | null;
    description: string | null;
    location_label: string | null;
    recruiting_note: string | null;
    is_recruiting: boolean;
    require_member_approval: boolean;
    member_count: number;
  };
  my_status?: 'active' | 'pending' | 'blocked' | 'left' | null;
}

export function ClubGuestPreviewClient({
  preview,
  initialBypassEnabled,
}: {
  preview: ClubGuestPreviewData;
  initialBypassEnabled: boolean;
}) {
  const router = useRouter();
  const supabase = createClient();
  const club = preview.club!;
  const [status, setStatus] = useState(preview.my_status ?? null);
  const [memberCount, setMemberCount] = useState(club.member_count);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const handleRequestJoin = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const { data, error } = await supabase.rpc('request_join_club', {
        p_club_id: club.id,
        p_note: null,
      });
      if (error) {
        const msg =
          error.message.includes('CLUB_MEMBER_BLOCKED') ||
          error.message.includes('USER_BLOCKED_FROM_CLUB')
            ? 'Bạn đã bị chặn và không thể gia nhập CLB này.'
            : error.message.includes('CLUB_NOT_RECRUITING')
              ? 'CLB này hiện đã tạm đóng tuyển thành viên.'
              : `Không thể gửi yêu cầu: ${error.message}`;
        setFeedback({ kind: 'err', text: msg });
        return;
      }

      const res = data as { status?: 'active' | 'pending' | null } | null;
      const nextStatus =
        res?.status ?? (club.require_member_approval ? 'pending' : 'active');
      setStatus(nextStatus);
      if (nextStatus === 'active') {
        setMemberCount((c) => c + 1);
        setFeedback({ kind: 'ok', text: `Chào mừng bạn đã gia nhập ${club.name}!` });
        router.refresh();
      } else {
        setFeedback({
          kind: 'ok',
          text: `Đã gửi đơn xin gia nhập ${club.name}. Chờ Ban Quản trị duyệt!`,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRequest = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const { error } = await supabase.rpc('cancel_join_club_request', {
        p_club_id: club.id,
      });
      if (error) {
        setFeedback({ kind: 'err', text: `Không hủy được đơn: ${error.message}` });
        return;
      }
      setStatus('left');
      setFeedback({ kind: 'ok', text: `Đã hủy đơn xin gia nhập ${club.name}.` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-4 pb-24">
      {/* Banner chuyển nhanh giữa Chế độ Super Admin & góc nhìn Khách */}
      <div
        data-testid="super-admin-guest-preview-banner"
        className="rounded-2xl border border-[#C9A227]/45 bg-[#FFFBEB] p-3.5 shadow-2xs space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-extrabold text-[#0F3D2E]">
            <Shield className="h-4 w-4 shrink-0 text-[#C9A227]" />
            <span>🛡️ Chế độ Super Admin</span>
          </div>
          <Link
            href="/clubs"
            className="inline-flex items-center gap-1 text-xs font-bold text-[#0F3D2E] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Danh sách CLB</span>
          </Link>
        </div>
        <p className="text-[11.5px] leading-snug text-slate-600">
          Bạn đang tắt quyền vào thẳng, nên đang xem trang CLB này dưới góc nhìn người dùng thường. Bật lại bên dưới để vào trực tiếp không cần duyệt.
        </p>
        <div className="border-t border-[#C9A227]/25 pt-2">
          <SuperAdminClubBypassToggle
            variant="inline"
            initialEnabled={initialBypassEnabled}
          />
        </div>
      </div>

      {/* Giao diện Khách / Xin gia nhập giống người dùng thường */}
      <div
        data-testid="club-guest-preview-card"
        className="overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-sm"
      >
        <div className="bg-gradient-to-br from-[#0F3D2E] via-[#134E3A] to-[#0A2B20] px-5 py-6 text-white">
          <div className="flex items-center gap-4">
            {club.logo_url ? (
              <img
                src={resolveMediaUrl(club.logo_url) ?? club.logo_url}
                alt={club.name}
                className="h-16 w-16 shrink-0 rounded-2xl border-2 border-[#C9A227] bg-white object-cover"
              />
            ) : (
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border-2 border-[#C9A227] bg-[#09241B] text-xl font-black text-[#C9A227]">
                {club.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 space-y-1">
              <h1 className="truncate text-lg font-extrabold tracking-tight sm:text-xl">
                {club.name}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-100/90">
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3.5 w-3.5" />
                  {memberCount} thành viên
                </span>
                {club.location_label && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" />
                    {club.location_label}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={
                club.require_member_approval
                  ? 'rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#92400E]'
                  : 'rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-bold text-[#0F3D2E]'
              }
            >
              {club.require_member_approval
                ? '⏳ CLB yêu cầu duyệt thành viên'
                : '🟢 CLB mở tự do'}
            </span>
            {!club.is_recruiting && (
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">
                CLB riêng tư / Tạm đóng tuyển
              </span>
            )}
          </div>

          {(club.description || club.recruiting_note) && (
            <p className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5 text-sm leading-relaxed text-slate-700">
              {club.description || club.recruiting_note}
            </p>
          )}

          {feedback && (
            <div
              className={
                feedback.kind === 'ok'
                  ? 'rounded-2xl border border-emerald-200 bg-[#ECFDF5] p-3 text-xs font-semibold text-[#0F3D2E]'
                  : 'rounded-2xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-[#C81E3A]'
              }
            >
              {feedback.text}
            </div>
          )}

          {status === 'pending' ? (
            <div className="space-y-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-center">
              <Clock className="mx-auto h-6 w-6 text-amber-600" />
              <p className="text-sm font-bold text-amber-900">Đang chờ phê duyệt</p>
              <p className="text-xs text-amber-800">
                Đơn xin gia nhập của bạn đã được gửi tới Ban Quản trị CLB.
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void handleCancelRequest()}
                className="min-h-[44px] w-full rounded-xl border-amber-300 bg-white font-semibold text-amber-900 hover:bg-amber-100"
              >
                {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Hủy đơn xin gia nhập
              </Button>
            </div>
          ) : status === 'blocked' ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-[#C81E3A]">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>Bạn đã bị chặn khỏi CLB này.</span>
            </div>
          ) : !club.is_recruiting ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center text-sm font-semibold text-slate-600">
              CLB này hiện đang riêng tư và chưa mở đăng ký công khai.
            </div>
          ) : (
            <Button
              type="button"
              disabled={busy}
              onClick={() => void handleRequestJoin()}
              className="min-h-[48px] w-full rounded-xl bg-[#C9A227] text-sm font-bold text-[#0F172A] hover:bg-[#D4AF37]"
            >
              {busy ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <UserPlus className="mr-1.5 h-4 w-4" />
              )}
              {club.require_member_approval ? 'Xin gia nhập CLB' : 'Tham gia CLB ngay'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
