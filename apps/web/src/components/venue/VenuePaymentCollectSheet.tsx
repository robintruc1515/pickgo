'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Undo2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatVnd, type VenuePaymentMethod } from './venue-types';

export interface ActiveVenueRentalAlertItem {
  id: string;
  asset_code: string;
  asset_name: string;
  collateral_type: string;
  deposit_amount_vnd: number;
  estimated_fee_vnd: number;
}

const QUICK_NOTE_CHIPS = [
  'VietQR',
  'MoMo',
  'Tiền mặt tại quầy',
  'Trả hộ bạn',
  'Đã kiểm tra bill',
];

export interface VenuePaymentCollectSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string | null;
  amountVnd: number;
  initialMethod?: VenuePaymentMethod;
  initialNote?: string | null;
  mode?: 'collect' | 'edit';
  confirmLabel?: string;
  busy?: boolean;
  activeRentals?: ActiveVenueRentalAlertItem[];
  onSettleRental?: (
    rentals: ActiveVenueRentalAlertItem[],
    paymentMethod: 'cash' | 'bank_transfer',
    paymentNote: string,
  ) => Promise<void> | void;
  onConfirm: (payload: { paymentMethod: 'cash' | 'bank_transfer'; paymentNote: string }) => Promise<void> | void;
  onUndoUnpaid?: (() => Promise<void> | void) | null;
}

export function VenuePaymentCollectSheet({
  open,
  onClose,
  title,
  subtitle,
  amountVnd,
  initialMethod = 'bank_transfer',
  initialNote = '',
  mode = 'collect',
  confirmLabel,
  busy = false,
  activeRentals = [],
  onSettleRental,
  onConfirm,
  onUndoUnpaid,
}: VenuePaymentCollectSheetProps) {
  const [method, setMethod] = useState<'cash' | 'bank_transfer'>(
    initialMethod === 'cash' ? 'cash' : 'bank_transfer',
  );
  const [note, setNote] = useState<string>(initialNote ?? '');
  const [rentalOverride, setRentalOverride] = useState(false);
  const [settlingRentals, setSettlingRentals] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMethod(initialMethod === 'cash' ? 'cash' : 'bank_transfer');
    setNote(initialNote ?? '');
    setRentalOverride(false);
  }, [open, initialMethod, initialNote]);

  if (!open) return null;

  const hasUnreturnedAlert = mode === 'collect' && activeRentals.length > 0;
  const blockedByRental = hasUnreturnedAlert && !rentalOverride;
  const rentalCodesLabel = activeRentals.map((r) => r.asset_code).join(', ');
  const rentalFeeTotal = activeRentals.reduce(
    (sum, r) => sum + Math.max(0, Number(r.estimated_fee_vnd) || 0),
    0,
  );

  const appendChip = (chip: string) => {
    setNote((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return chip;
      if (trimmed.toLowerCase().includes(chip.toLowerCase())) return trimmed;
      return `${trimmed} • ${chip}`.slice(0, 300);
    });
  };

  const buttonText =
    confirmLabel ??
    (mode === 'edit'
      ? `Lưu cập nhật • ${method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'}`
      : `Xác nhận đã thu ${formatVnd(amountVnd)}`);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-[2px]"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="venue-payment-collect-sheet"
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-4 sm:p-5 pb-6 shadow-2xl space-y-4 border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-[#0F3D2E] leading-snug">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Đóng"
            className="min-h-[44px] min-w-[44px] -mt-1 -mr-1 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Hard-stop Rental Return Alert */}
        {hasUnreturnedAlert && (
          <div
            data-testid="rental-hard-stop-banner"
            className="rounded-2xl border-2 border-[#C81E3A] bg-rose-50 p-3.5 space-y-2.5"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-5 w-5 text-[#C81E3A] shrink-0 mt-0.5" />
              <div className="min-w-0 text-xs leading-snug text-rose-950">
                <p className="font-black text-[#C81E3A]">
                  ⚠️ CẢNH BÁO: Khách đang thuê {activeRentals.length} đồ ({rentalCodesLabel}) — Đã thu lại chưa?
                </p>
                {rentalFeeTotal > 0 && (
                  <p className="mt-0.5 font-bold tabular-nums">
                    Phí thuê tạm tính: {formatVnd(rentalFeeTotal)}
                  </p>
                )}
              </div>
            </div>
            <div className="space-y-1.5">
              {onSettleRental && (
                <button
                  type="button"
                  disabled={busy || settlingRentals}
                  data-testid="settle-rentals-one-tap-btn"
                  onClick={async () => {
                    setSettlingRentals(true);
                    try {
                      await onSettleRental(activeRentals, method, note.trim());
                    } finally {
                      setSettlingRentals(false);
                    }
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-[#C81E3A] hover:brightness-105 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  {settlingRentals ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>✓ Đã thu lại &amp; Hoàn cọc (+{formatVnd(rentalFeeTotal)})</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy || settlingRentals}
                data-testid="override-rental-alert-btn"
                onClick={() => setRentalOverride((v) => !v)}
                className={cn(
                  'w-full min-h-[40px] rounded-xl border text-[11px] font-bold transition',
                  rentalOverride
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                    : 'border-rose-300 bg-white text-rose-900',
                )}
              >
                {rentalOverride
                  ? '✓ Đã xác nhận bỏ qua — cho phép thu vé trước'
                  : 'Vẫn thu vé (Khách đánh tiếp chưa trả đồ)'}
              </button>
            </div>
          </div>
        )}

        {/* Amount Highlight */}
        <div className="rounded-2xl bg-[#0F3D2E] px-4 py-3 text-white flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-emerald-100">
            {mode === 'edit' ? 'Số tiền giao dịch' : 'Tổng cần thu'}
          </span>
          <span className="text-xl font-extrabold tabular-nums text-[#FDE68A]">
            {formatVnd(amountVnd)}
          </span>
        </div>

        {/* Payment Method Toggle Buttons */}
        <div className="space-y-2">
          <p className="text-xs font-extrabold text-slate-700">Chọn phương thức thanh toán</p>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              data-testid="pay-method-cash-btn"
              disabled={busy}
              onClick={() => setMethod('cash')}
              className={cn(
                'min-h-[56px] rounded-2xl border-2 px-3 py-2.5 flex flex-col items-center justify-center gap-0.5 text-sm font-extrabold transition',
                method === 'cash'
                  ? 'bg-[#ECFDF5] border-[#0F3D2E] text-[#0F3D2E] shadow-xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300',
              )}
            >
              <span>💵 Tiền mặt</span>
              <span className="text-[10.5px] font-semibold opacity-80">Thu tại quầy</span>
            </button>

            <button
              type="button"
              data-testid="pay-method-transfer-btn"
              disabled={busy}
              onClick={() => setMethod('bank_transfer')}
              className={cn(
                'min-h-[56px] rounded-2xl border-2 px-3 py-2.5 flex flex-col items-center justify-center gap-0.5 text-sm font-extrabold transition',
                method === 'bank_transfer'
                  ? 'bg-sky-50 border-sky-700 text-sky-950 shadow-xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300',
              )}
            >
              <span>🏦 Chuyển khoản</span>
              <span className="text-[10.5px] font-semibold opacity-80">VietQR / Ví điện tử</span>
            </button>
          </div>
        </div>

        {/* Cashier Note + Quick Chips */}
        <div className="space-y-2">
          <label className="block text-xs font-extrabold text-slate-700" htmlFor="venue-pay-note">
            Ghi chú thu ngân <span className="font-normal text-slate-400">(không bắt buộc)</span>
          </label>
          <input
            id="venue-pay-note"
            type="text"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="VD: CK VCB, trả hộ Minh, đã check bill..."
            className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-base font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/15"
          />
          <div className="flex flex-wrap gap-1.5">
            {QUICK_NOTE_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={busy}
                onClick={() => appendChip(chip)}
                className="min-h-[34px] rounded-full border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold text-slate-700 hover:bg-emerald-50 hover:border-emerald-200 hover:text-[#0F3D2E] transition"
              >
                + {chip}
              </button>
            ))}
          </div>
        </div>

        {/* Actions */}
        <div className="space-y-2 pt-1">
          <button
            type="button"
            data-testid="pay-confirm-btn"
            disabled={busy || settlingRentals || blockedByRental}
            onClick={() => void onConfirm({ paymentMethod: method, paymentNote: note.trim() })}
            className="w-full min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-50 shadow-sm"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{blockedByRental ? 'Vui lòng thu lại đồ hoặc bấm xác nhận bỏ qua' : buttonText}</span>
          </button>

          {onUndoUnpaid && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onUndoUnpaid()}
              className="w-full min-h-[44px] rounded-2xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[#C81E3A] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Đặt lại Chưa thu</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
