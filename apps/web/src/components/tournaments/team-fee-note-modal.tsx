'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2, NotebookPen, Wallet, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { TeamFeeStatus } from './tournament-operations';

export interface TeamFeeModalTarget {
  id: string;
  name: string;
  fee_status: TeamFeeStatus;
  fee_paid_amount: number | null;
  fee_note: string | null;
  fee_marked_by?: string | null;
  fee_marked_by_name?: string | null;
  fee_marked_at?: string | null;
}

export interface TeamFeeUpdatedPayload {
  team_id: string;
  fee_status: TeamFeeStatus;
  fee_paid_amount: number | null;
  fee_note: string | null;
  fee_marked_by: string | null;
  fee_marked_by_name: string | null;
  fee_marked_at: string | null;
}

const FEE_STATUS_OPTIONS: Array<{
  value: TeamFeeStatus;
  label: string;
  activeClass: string;
}> = [
  {
    value: 'paid',
    label: '✓ Đã đóng đủ',
    activeClass: 'bg-[#16A34A] text-white border-[#16A34A]',
  },
  {
    value: 'partial',
    label: '◐ Đóng 1 phần',
    activeClass: 'bg-[#C9A227] text-white border-[#C9A227]',
  },
  {
    value: 'unpaid',
    label: '☐ Chưa đóng',
    activeClass: 'bg-slate-800 text-white border-slate-800',
  },
  {
    value: 'waived',
    label: '🎁 Miễn phí / Tài trợ',
    activeClass: 'bg-[#0F3D2E] text-white border-[#0F3D2E]',
  },
];

const QUICK_NOTES = [
  'Đã CK đủ',
  'Đóng tiền mặt tại sân',
  'Hẹn đóng tại bàn BTC',
  'Khách mời / Miễn phí',
];

function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(amount)}đ`;
}

function formatFeeTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function translateFeeRpcError(rawMessage: string): string {
  const msg = rawMessage || '';
  if (msg.includes('FORBIDDEN_TOURNAMENT_ORGANIZER_ONLY')) {
    return 'Chỉ Ban Tổ Chức giải đấu hoặc Super Admin mới có quyền cập nhật lệ phí.';
  }
  if (msg.includes('UNAUTHENTICATED')) {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng tải lại trang.';
  }
  if (msg.includes('FEE_NOTE_TOO_LONG')) {
    return 'Ghi chú thu phí tối đa 500 ký tự.';
  }
  if (msg.includes('INVALID_FEE_AMOUNT')) {
    return 'Số tiền đã thu phải là số không âm.';
  }
  if (msg.includes('TEAM_NOT_FOUND')) {
    return 'Không tìm thấy đội thi đấu này.';
  }
  return msg || 'Không thể lưu trạng thái lệ phí. Vui lòng thử lại.';
}

export function TeamFeeNoteModal({
  open,
  team,
  defaultFeeAmount,
  onClose,
  onSaved,
}: {
  open: boolean;
  team: TeamFeeModalTarget | null;
  defaultFeeAmount?: number | null;
  onClose: () => void;
  onSaved: (updated: TeamFeeUpdatedPayload) => void;
}) {
  const [status, setStatus] = useState<TeamFeeStatus>('unpaid');
  const [amountInput, setAmountInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !team) return;
    setStatus(team.fee_status ?? 'unpaid');
    setAmountInput(
      team.fee_paid_amount != null && Number.isFinite(team.fee_paid_amount)
        ? String(team.fee_paid_amount)
        : '',
    );
    setNoteInput(team.fee_note ?? '');
    setError('');
  }, [open, team]);

  if (!open || !team) return null;

  const trimmedAmount = amountInput.replace(/[^\d]/g, '').trim();
  const parsedAmount = trimmedAmount.length > 0 ? Number.parseInt(trimmedAmount, 10) : null;
  const remainingChars = 500 - noteInput.length;

  const handleSelectStatus = (next: TeamFeeStatus) => {
    setStatus(next);
    if (next === 'paid' && !trimmedAmount && defaultFeeAmount && defaultFeeAmount > 0) {
      setAmountInput(String(defaultFeeAmount));
    }
    if (next === 'waived' && !trimmedAmount) {
      setAmountInput('0');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    if (parsedAmount !== null && (!Number.isFinite(parsedAmount) || parsedAmount < 0)) {
      setError('Số tiền đã thu không hợp lệ.');
      return;
    }
    if (noteInput.trim().length > 500) {
      setError('Ghi chú thu phí tối đa 500 ký tự.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const supabase = createClient();
      const { data, error: rpcError } = await (supabase as unknown as {
        rpc: (
          fn: string,
          args: {
            p_team_id: string;
            p_fee_status: TeamFeeStatus;
            p_fee_paid_amount: number | null;
            p_fee_note: string | null;
          },
        ) => Promise<{
          data: TeamFeeUpdatedPayload | null;
          error: { message: string } | null;
        }>;
      }).rpc('update_team_fee_status', {
        p_team_id: team.id,
        p_fee_status: status,
        p_fee_paid_amount: parsedAmount,
        p_fee_note: noteInput.trim() || null,
      });

      if (rpcError || !data) {
        setError(translateFeeRpcError(rpcError?.message ?? ''));
        setSaving(false);
        return;
      }

      onSaved(data);
    } catch (err) {
      setError(
        translateFeeRpcError(err instanceof Error ? err.message : 'Lỗi kết nối máy chủ.'),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={() => {
        if (!saving) onClose();
      }}
      data-testid="team-fee-note-modal"
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-slate-100 px-4 py-3.5 flex items-center justify-between gap-3 rounded-t-3xl">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#0F3D2E] text-white flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-[#0F3D2E] truncate">
                Thu phí &amp; Ghi chú BTC
              </h3>
              <p className="text-xs text-slate-500 truncate">{team.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Đóng hộp thoại thu phí"
            data-testid="close-fee-modal-btn"
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          {/* Status selector */}
          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wide text-slate-600">
              Trạng thái lệ phí
            </label>
            <div className="grid grid-cols-2 gap-2">
              {FEE_STATUS_OPTIONS.map((opt) => {
                const isSelected = status === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSelectStatus(opt.value)}
                    data-testid={`fee-status-option-${opt.value}`}
                    className={cn(
                      'min-h-[44px] px-3 rounded-xl border text-xs font-bold transition-all text-left flex items-center justify-between gap-1.5',
                      isSelected
                        ? `${opt.activeClass} shadow-xs`
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
                    )}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Paid amount */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="team-fee-amount-input"
                className="text-xs font-bold uppercase tracking-wide text-slate-600"
              >
                Số tiền đã thu (VNĐ)
              </label>
              {defaultFeeAmount && defaultFeeAmount > 0 ? (
                <button
                  type="button"
                  onClick={() => setAmountInput(String(defaultFeeAmount))}
                  className="text-[11px] font-bold text-[#0F3D2E] hover:underline tabular-nums"
                >
                  Điền mức {formatVnd(defaultFeeAmount)}
                </button>
              ) : null}
            </div>
            <input
              id="team-fee-amount-input"
              type="text"
              inputMode="numeric"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value.replace(/[^\d]/g, ''))}
              placeholder={
                defaultFeeAmount && defaultFeeAmount > 0
                  ? `VD: ${defaultFeeAmount}`
                  : 'Để trống hoặc nhập số tiền thực thu...'
              }
              data-testid="fee-amount-input"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-base font-semibold text-slate-900 tabular-nums placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
            />
            {parsedAmount !== null && parsedAmount > 0 && (
              <p className="text-[11px] font-semibold text-[#165B43] tabular-nums">
                Hiển thị: {formatVnd(parsedAmount)}
              </p>
            )}
          </div>

          {/* Organizer note */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="team-fee-note-input"
                className="text-xs font-bold uppercase tracking-wide text-slate-600 inline-flex items-center gap-1"
              >
                <NotebookPen className="w-3.5 h-3.5 text-[#C9A227]" />
                Ghi chú thu phí nội bộ BTC
              </label>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {remainingChars} ký tự
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_NOTES.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setNoteInput(chip)}
                  className="px-2.5 py-1 min-h-[32px] rounded-full bg-amber-50 hover:bg-amber-100 border border-[#C9A227]/35 text-[11px] font-semibold text-amber-900 transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>

            <textarea
              id="team-fee-note-input"
              rows={3}
              maxLength={500}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="VD: Đã CK VCB ngày 15/12, Còn thiếu 200k đóng tại sân..."
              data-testid="fee-note-textarea"
              className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
            />
          </div>

          {/* Last confirmation audit info */}
          {(team.fee_marked_by_name || team.fee_marked_at) && (
            <div
              data-testid="fee-audit-info"
              className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 px-3 py-2 text-[11.5px] text-emerald-950"
            >
              Đã xác nhận bởi{' '}
              <strong>{team.fee_marked_by_name || 'BTC'}</strong>
              {team.fee_marked_at ? (
                <> lúc <span className="tabular-nums">{formatFeeTimestamp(team.fee_marked_at)}</span></>
              ) : null}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-[#C81E3A]/30 px-3 py-2 text-xs font-semibold text-[#C81E3A]"
            >
              {error}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-bold text-slate-700 transition"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="save-fee-note-btn"
              className="flex-1 min-h-[48px] px-4 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Lưu trạng thái &amp; ghi chú</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
