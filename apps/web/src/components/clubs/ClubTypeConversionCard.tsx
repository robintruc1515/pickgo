'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRightLeft, Loader2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { translateClubTypeError, type ClubType } from '@/lib/clubs/club-type';
import { cn } from '@/lib/utils';

export interface ClubTypeConversionCardProps {
  clubId: string;
  clubName: string;
  currentType: ClubType;
  canConvert: boolean;
  onConverted?: (nextType: ClubType) => void;
}

export function ClubTypeConversionCard({
  clubId,
  clubName,
  currentType,
  canConvert,
  onConverted,
}: ClubTypeConversionCardProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  if (!canConvert) return null;

  const targetType: ClubType = currentType === 'community' ? 'venue_host' : 'community';

  const handleConfirm = async () => {
    setBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('convert_club_type', {
        p_club_id: clubId,
        p_target_type: targetType,
        p_reason: reason.trim() || null,
      });
      if (error) {
        setErrorMsg(translateClubTypeError(error.message) ?? error.message);
        return;
      }
      setOpen(false);
      setReason('');
      setOkMsg(
        targetType === 'venue_host'
          ? 'Đã chuyển sang mô hình CLB Chủ Sân!'
          : 'Đã chuyển về mô hình CLB Thường!',
      );
      onConverted?.(targetType);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div
        data-testid="club-type-conversion-card"
        className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5 shadow-2xs"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <h4 className="text-sm font-extrabold text-slate-900">
              {currentType === 'community'
                ? 'Chuyển sang mô hình CLB Chủ Sân'
                : 'Chuyển về mô hình CLB Thường'}
            </h4>
            <p className="text-xs text-slate-500 leading-relaxed">
              {currentType === 'community'
                ? 'Chỉ dành cho chủ cụm sân muốn mở bảng điều hành Xé vé, Cụm sân, Quầy nước & Báo cáo doanh thu.'
                : 'Ẩn giao diện vận hành Cụm Sân và quay về giao diện cộng đồng gọn nhẹ. Dữ liệu lịch sử vẫn được giữ nguyên.'}
            </p>
          </div>
          <button
            type="button"
            data-testid="open-convert-club-type-btn"
            onClick={() => {
              setErrorMsg(null);
              setOpen(true);
            }}
            className={cn(
              'min-h-[44px] px-4 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition',
              currentType === 'community'
                ? 'border-[#C9A227]/60 bg-[#FFFBEB] text-[#8A6D0B] hover:bg-[#FEF3C7]'
                : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100',
            )}
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            <span>
              {currentType === 'community' ? 'Chuyển sang Chủ Sân' : 'Chuyển về CLB Thường'}
            </span>
          </button>
        </div>

        {okMsg && (
          <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5] px-3 py-2 text-xs font-semibold text-[#0F3D2E]">
            {okMsg}
          </div>
        )}
      </div>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4"
          onClick={() => {
            if (!busy) setOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-extrabold text-[#0F3D2E]">
                {targetType === 'venue_host'
                  ? 'Chuyển sang CLB Chủ Sân?'
                  : 'Chuyển về CLB Thường?'}
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={() => setOpen(false)}
                aria-label="Đóng"
                className="min-h-[40px] min-w-[40px] rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 leading-relaxed space-y-1.5">
              <p>
                CLB <strong>{clubName}</strong> sẽ chuyển sang giao diện{' '}
                <strong>
                  {targetType === 'venue_host'
                    ? '🏟️ CLB Chủ Sân (Vận hành Cụm Sân)'
                    : '🏓 CLB Thường (Sinh hoạt & Giải đấu)'}
                </strong>
                .
              </p>
              {targetType === 'venue_host' ? (
                <p className="text-amber-900">
                  Các thao tác tạo sân, mở ca xé vé &amp; quầy nước yêu cầu gói{' '}
                  <strong>CLB Pro</strong>.
                </p>
              ) : (
                <p className="text-amber-900">
                  Cần đóng toàn bộ ca Xé vé đang mở trước khi chuyển. Toàn bộ dữ liệu lịch sử vẫn
                  được bảo toàn.
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700" htmlFor="convert-club-reason">
                Lý do chuyển đổi <span className="font-normal text-slate-400">(tùy chọn)</span>
              </label>
              <input
                id="convert-club-reason"
                type="text"
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="VD: CLB mở rộng vận hành cụm 6 sân"
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900"
              />
            </div>

            {errorMsg && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setOpen(false)}
                className="min-h-[48px] rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busy}
                data-testid="confirm-convert-club-type-btn"
                onClick={() => void handleConfirm()}
                className="min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Xác nhận chuyển</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
