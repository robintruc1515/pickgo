'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpCircle, Loader2, X } from 'lucide-react';

export interface PromoteMatchTarget {
  targetType: 'team_sub_match' | 'match';
  targetId: string;
  slotLabel: string;
  matchupLabel: string;
  categoryLabel?: string | null;
  courtName: string;
  courtHasInProgress: boolean;
}

const REASON_CHIPS = [
  'Đội trận trước đến trễ',
  'VĐV bận / đang nghỉ',
  'Sự cố sân / chấn thương',
  'Đẩy tiến độ sân',
] as const;

export function parsePromoteErrorMessage(rawMessage: string): string {
  const idx = rawMessage.indexOf('TEAM_BUSY_ON_ANOTHER_COURT:');
  if (idx !== -1) {
    const rest = rawMessage.slice(idx + 'TEAM_BUSY_ON_ANOTHER_COURT:'.length).trim();
    const [teamName, courtName] = rest.split(':');
    return `⚠️ Không thể đẩy lên: ${teamName || 'Đội thi đấu'} đang thi đấu tại ${courtName || 'sân khác'}`;
  }
  if (rawMessage.includes('FORBIDDEN_COURT_MISMATCH')) {
    return 'Bạn không có quyền thao tác cho sân này.';
  }
  if (rawMessage.includes('MATCH_TEAMS_NOT_READY')) {
    return 'Trận chưa đủ thông tin 2 đội nên chưa thể đẩy lên trước.';
  }
  if (rawMessage.includes('MATCH_NOT_ELIGIBLE_FOR_PROMOTION')) {
    return 'Trận đang thi đấu hoặc đã hoàn thành, không thể đẩy thứ tự.';
  }
  return rawMessage || 'Không thể đẩy trận lên trước.';
}

interface PromoteMatchModalProps {
  open: boolean;
  target: PromoteMatchTarget | null;
  saving?: boolean;
  errorMsg?: string | null;
  onConfirm: (payload: { reason: string; alsoCallCourt: boolean }) => Promise<void> | void;
  onClose: () => void;
}

export function PromoteMatchModal({
  open,
  target,
  saving = false,
  errorMsg = null,
  onConfirm,
  onClose,
}: PromoteMatchModalProps) {
  const [reason, setReason] = useState<string>(REASON_CHIPS[0]);
  const [alsoCallCourt, setAlsoCallCourt] = useState<boolean>(false);

  useEffect(() => {
    if (!open || !target) return;
    setReason(REASON_CHIPS[0]);
    setAlsoCallCourt(!target.courtHasInProgress);
  }, [open, target]);

  if (!open || !target) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="promote-match-modal"
      className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white text-[#0F172A] shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#0F3D2E] text-white px-4 py-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-black uppercase tracking-wider text-[#FDE68A]">
              ⬆️ Đẩy trận lên trước
            </p>
            <p className="text-sm font-extrabold truncate">
              Đầu hàng đợi {target.courtName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại đẩy trận"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 space-y-1">
            <p className="text-xs font-extrabold text-[#0F3D2E]">
              Đẩy trận{' '}
              <span className="text-[#B45309]">
                {target.slotLabel ? `${target.slotLabel} — ` : ''}
                {target.matchupLabel}
                {target.categoryLabel ? ` (${target.categoryLabel})` : ''}
              </span>{' '}
              lên đầu hàng đợi {target.courtName}
            </p>
            <p className="text-[11px] text-slate-600">
              Khung giờ gốc vẫn được giữ để BTC đối chiếu.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Chọn nhanh lý do
            </p>
            <div className="flex flex-wrap gap-1.5">
              {REASON_CHIPS.map((chip) => {
                const active = reason === chip;
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setReason(chip)}
                    className={`min-h-[38px] px-3 rounded-full text-xs font-bold border transition ${
                      active
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              data-testid="promote-reason-input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Hoặc nhập lý do khác..."
              className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
            />
          </div>

          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer min-h-[48px]">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[#0F172A]">Đẩy lên &amp; Gọi sân luôn</p>
              <p className="text-[11px] text-slate-500">
                {target.courtHasInProgress
                  ? 'Sân đang có trận đấu — khuyên chỉ đẩy lên đầu danh sách chờ'
                  : 'Sân đang trống — chuyển sang trạng thái GỌI SÂN ngay'}
              </p>
            </div>
            <input
              type="checkbox"
              data-testid="promote-call-court-checkbox"
              checked={alsoCallCourt}
              onChange={(e) => setAlsoCallCourt(e.target.checked)}
              className="h-5 w-5 rounded border-slate-300 accent-[#0F3D2E] shrink-0"
            />
          </label>

          {errorMsg && (
            <div
              data-testid="promote-error-banner"
              className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs font-bold text-[#C81E3A] flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{parsePromoteErrorMessage(errorMsg)}</span>
            </div>
          )}

          <p
            data-testid="promote-notify-hint"
            className="rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/20 px-3 py-2 text-[11px] font-bold text-[#0F3D2E]"
          >
            📣 Tự động gửi thông báo đẩy tới 2 đội được đôn lên và Ban Tổ Chức.
          </p>

          <div className="grid grid-cols-2 gap-2.5 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-[48px] rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold"
            >
              Hủy
            </button>
            <button
              type="button"
              data-testid="promote-confirm-btn"
              disabled={saving}
              onClick={() => void onConfirm({ reason, alsoCallCourt })}
              className="min-h-[48px] rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ArrowUpCircle className="w-4 h-4" />
              )}
              <span>Xác nhận đẩy lên trước</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
