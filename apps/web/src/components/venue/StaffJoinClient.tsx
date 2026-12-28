'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  LogIn,
  MapPin,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  translateVenueStaffError,
  VENUE_STAFF_ROLE_META,
  type VenueStaffRole,
} from '@/lib/venue/venue-staff';
import { cn } from '@/lib/utils';

export interface StaffInvitePreviewData {
  found: boolean;
  valid: boolean;
  reason?: string | null;
  club_id?: string;
  club_name?: string;
  club_slug?: string;
  club_logo_url?: string | null;
  club_address?: string | null;
  staff_role?: VenueStaffRole;
  display_title?: string | null;
  expires_at?: string;
  remaining_uses?: number;
}

const INVALID_REASON_VI: Record<string, string> = {
  INVALID_TOKEN: 'Đường dẫn mời không hợp lệ.',
  NOT_FOUND: 'Không tìm thấy lời mời nhân sự này.',
  CLUB_NOT_FOUND: 'Cụm sân không còn hoạt động.',
  REVOKED: 'Link mời này đã được Chủ sân thu hồi.',
  EXPIRED: 'Link mời này đã hết hạn (quá 7 ngày).',
  MAX_USES_REACHED: 'Link mời này đã đạt giới hạn lượt nhận việc.',
  NOT_VENUE_HOST: 'CLB này không còn ở chế độ CLB Chủ Sân.',
  FEATURE_REQUIRES_PRO: 'Gói CLB Pro của cụm sân hiện đang tạm hết hạn.',
};

export function StaffJoinClient({
  clubParam,
  token,
  isLoggedIn,
  preview,
}: {
  clubParam: string;
  token: string;
  isLoggedIn: boolean;
  preview: StaffInvitePreviewData;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [acceptedSlug, setAcceptedSlug] = useState<string | null>(null);

  const roleMeta = preview.staff_role ? VENUE_STAFF_ROLE_META[preview.staff_role] : null;
  const returnPath = `/clubs/${encodeURIComponent(clubParam)}/staff-join/${encodeURIComponent(token)}`;
  const loginHref = `/login?next=${encodeURIComponent(returnPath)}`;

  const handleAccept = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    const { data, error } = await db.rpc('redeem_venue_staff_invite', {
      p_token: token,
    });
    setBusy(false);
    if (error) {
      setErrorMsg(
        translateVenueStaffError(error.message) ??
          'Không thể xác nhận vai trò lúc này. Vui lòng thử lại.',
      );
      return;
    }
    const targetSlug = (data?.club_slug as string | undefined) || preview.club_slug || clubParam;
    setAcceptedSlug(targetSlug);
    window.setTimeout(() => {
      router.replace(`/clubs/${targetSlug}`);
      router.refresh();
    }, 600);
  };

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
      {/* Sticky Header with safe-area */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-lg items-center justify-between px-3">
          <Link
            href="/"
            aria-label="Quay lại"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <span className="text-sm font-extrabold text-[#0F3D2E]">Lời mời Nhân sự Sân</span>
          <Link
            href={isLoggedIn ? '/dashboard' : '/'}
            aria-label="Đóng"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-4 py-6 pb-[calc(2rem+env(safe-area-inset-bottom))]">
        {!preview.found || !preview.valid ? (
          <div className="rounded-3xl border border-rose-200 bg-white p-6 text-center shadow-sm space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-[#C81E3A]">
              <ShieldAlert className="h-7 w-7" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-extrabold text-[#0F172A]">
                Link mời không còn hiệu lực
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {INVALID_REASON_VI[preview.reason ?? ''] ??
                  'Link mời nhân sự đã hết hạn hoặc không hợp lệ. Vui lòng liên hệ Chủ sân để nhận link mới.'}
              </p>
            </div>
            <Link
              href={isLoggedIn ? '/dashboard' : '/'}
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-[#0F3D2E] px-5 text-sm font-extrabold text-white"
            >
              Về trang chủ PickGo
            </Link>
          </div>
        ) : acceptedSlug ? (
          <div className="rounded-3xl border border-emerald-200 bg-white p-6 text-center shadow-sm space-y-3">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#0F3D2E]">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <h1 className="text-lg font-extrabold text-[#0F3D2E]">
              Nhận việc thành công!
            </h1>
            <p className="text-sm text-slate-600">
              Đang chuyển bạn thẳng vào không gian làm việc của <strong>{preview.club_name}</strong>...
            </p>
            <Link
              href={`/clubs/${acceptedSlug}`}
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-[#0F3D2E] px-5 text-sm font-extrabold text-white"
            >
              Vào làm việc ngay
            </Link>
          </div>
        ) : (
          <div className="overflow-hidden rounded-3xl border border-[#C9A227]/40 bg-white shadow-md">
            <div className="bg-gradient-to-br from-[#0F3D2E] to-[#165B43] px-5 py-6 text-white text-center space-y-3">
              <div className="mx-auto h-16 w-16 overflow-hidden rounded-2xl border-2 border-[#C9A227] bg-white/15 flex items-center justify-center text-xl font-extrabold text-[#FDE68A]">
                {preview.club_logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={resolveMediaUrl(preview.club_logo_url) ?? preview.club_logo_url}
                    alt={preview.club_name ?? 'Cụm sân'}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  (preview.club_name ?? 'PG').slice(0, 2).toUpperCase()
                )}
              </div>
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 rounded-full bg-[#C9A227]/25 border border-[#C9A227]/50 px-3 py-0.5 text-[11px] font-extrabold text-[#FDE68A]">
                  <Sparkles className="h-3 w-3" />
                  MỜI THAM GIA ĐỘI NGŨ VẬN HÀNH
                </span>
                <h1 className="text-xl font-extrabold leading-snug">{preview.club_name}</h1>
                {preview.club_address && (
                  <p className="inline-flex items-center justify-center gap-1 text-xs text-emerald-100/90">
                    <MapPin className="h-3.5 w-3.5 text-[#C9A227] shrink-0" />
                    <span>{preview.club_address}</span>
                  </p>
                )}
              </div>
            </div>

            <div className="p-5 space-y-4">
              {roleMeta && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-500">Vai trò được mời</span>
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full border px-3 py-1 text-xs font-extrabold',
                        roleMeta.badgeClass,
                      )}
                    >
                      {roleMeta.emoji} {roleMeta.label}
                    </span>
                  </div>
                  {preview.display_title && (
                    <p className="text-xs font-bold text-[#0F172A]">
                      Chức danh: <span className="text-[#165B43]">{preview.display_title}</span>
                    </p>
                  )}
                  <p className="text-xs text-slate-600 leading-relaxed">{roleMeta.description}</p>
                  <ul className="space-y-1.5 pt-1">
                    {roleMeta.unlockedSummary.map((line) => (
                      <li key={line} className="flex items-start gap-2 text-xs font-semibold text-slate-800">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#165B43] mt-0.5" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="rounded-xl bg-[#FFFBEB] border border-[#C9A227]/35 px-3 py-2 text-[11.5px] font-medium text-amber-950">
                🔒 Quyền nhân sự sân tách biệt hoàn toàn với danh sách thành viên &amp; VĐV của CLB.
                Chủ sân có thể chỉnh quyền hoặc thu hồi bất cứ lúc nào.
              </p>

              {errorMsg && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-[#C81E3A]">
                  {errorMsg}
                </div>
              )}

              {isLoggedIn ? (
                <button
                  type="button"
                  disabled={busy}
                  data-testid="accept-staff-invite-btn"
                  onClick={() => void handleAccept()}
                  className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] px-5 text-sm font-extrabold text-white shadow-sm disabled:opacity-60"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-[#C9A227]" />
                  )}
                  <span>✓ Xác nhận nhận vai trò</span>
                </button>
              ) : (
                <div className="space-y-2">
                  <Link
                    href={loginHref}
                    data-testid="login-to-accept-staff-invite-btn"
                    className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] px-5 text-sm font-extrabold text-white shadow-sm"
                  >
                    <LogIn className="h-4 w-4 text-[#C9A227]" />
                    <span>Đăng nhập để nhận việc</span>
                  </Link>
                  <p className="text-center text-[11px] text-slate-500">
                    Sau khi đăng nhập Google hoặc OTP 6 số, bạn sẽ quay lại đúng trang này.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
