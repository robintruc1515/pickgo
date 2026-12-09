'use client';

import { useState } from 'react';
import { ArrowLeftRight, Check, Loader2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  getCourtOccupancyStatus,
  isCourtOperational,
  type DynamicCourtItem,
  type DynamicCourtMatchRef,
  type DynamicCourtSubMatchRef,
} from '@/lib/tournaments/dynamic-courts';

interface ConflictPromptState {
  newCourtId: string;
  newCourtName: string;
  conflictLabel: string;
  conflictStatus: string;
}

interface CourtReassignSheetProps {
  open: boolean;
  tournamentId: string;
  tournamentSlug?: string | null;
  targetType: 'match' | 'sub_match';
  targetId: string;
  matchLabel: string;
  currentCourtId: string | null;
  courts: DynamicCourtItem[];
  matches: DynamicCourtMatchRef[];
  subMatches?: DynamicCourtSubMatchRef[];
  teamMap: Map<string, string>;
  onClose: () => void;
  onSuccess?: (result: {
    newCourtId: string | null;
    newCourtName: string | null;
    swapped: boolean;
  }) => void;
}

export function CourtReassignSheet({
  open,
  tournamentId,
  tournamentSlug = null,
  targetType,
  targetId,
  matchLabel,
  currentCourtId,
  courts,
  matches,
  subMatches = [],
  teamMap,
  onClose,
  onSuccess,
}: CourtReassignSheetProps) {
  const supabase = createClient();
  const [busyCourtId, setBusyCourtId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictPromptState | null>(null);

  if (!open) return null;

  const submitReassign = async (newCourtId: string | null, swapIfOccupied: boolean) => {
    setBusyCourtId(newCourtId ?? '__queue__');
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('reassign_match_court', {
        p_target_type: targetType,
        p_target_id: targetId,
        p_new_court_id: newCourtId,
        p_swap_if_occupied: swapIfOccupied,
        p_reason: reason.trim() || null,
      });

      if (error) {
        if (error.message.includes('COURT_INACTIVE_OR_MAINTENANCE')) {
          setErrorMsg('Sân này đang tạm khóa hoặc đã ẩn. Hãy mở lại sân hoặc chọn sân khác.');
        } else if (error.message.includes('MATCH_ALREADY_FINISHED')) {
          setErrorMsg('Trận đấu đã kết thúc, không thể đổi sân.');
        } else {
          setErrorMsg(`Không thể đổi sân: ${error.message}`);
        }
        return;
      }

      const payload = (data ?? {}) as {
        reassigned?: boolean;
        conflict?: boolean;
        new_court_id?: string | null;
        new_court_name?: string | null;
        old_court_name?: string | null;
        conflict_label?: string | null;
        conflict_status?: string | null;
        swapped?: boolean;
        notify_user_ids?: string[];
      };

      if (payload.conflict && newCourtId) {
        setConflict({
          newCourtId,
          newCourtName: payload.new_court_name ?? 'Sân đích',
          conflictLabel: payload.conflict_label ?? 'Trận đang giữ sân',
          conflictStatus: payload.conflict_status ?? 'in_progress',
        });
        return;
      }

      const notifyUserIds = Array.isArray(payload.notify_user_ids)
        ? payload.notify_user_ids
        : [];
      if (notifyUserIds.length > 0 && newCourtId) {
        void fetch(`/api/tournaments/${tournamentId}/courts/notify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userIds: notifyUserIds,
            oldCourtName: payload.old_court_name ?? null,
            newCourtName: payload.new_court_name ?? null,
            matchLabel,
            tournamentSlug,
            swapped: Boolean(payload.swapped),
          }),
        }).catch(() => undefined);
      }

      setConflict(null);
      onSuccess?.({
        newCourtId: payload.new_court_id ?? newCourtId,
        newCourtName: payload.new_court_name ?? null,
        swapped: Boolean(payload.swapped),
      });
      onClose();
    } finally {
      setBusyCourtId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Đổi sân thi đấu"
        data-testid="court-reassign-sheet"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              ⇄ Đổi sân nhanh 1 chạm
            </p>
            <h3 className="text-sm sm:text-base font-extrabold truncate">{matchLabel}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto space-y-3">
          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-[#C81E3A]">
              {errorMsg}
            </div>
          )}

          {conflict && (
            <div
              data-testid="court-swap-conflict-banner"
              className="rounded-2xl border-2 border-[#C9A227] bg-amber-50 p-3.5 space-y-2.5"
            >
              <div className="space-y-1">
                <p className="text-xs font-extrabold text-amber-950">
                  ⚠️ {conflict.newCourtName} đang có trận{' '}
                  {conflict.conflictStatus === 'in_progress' ? 'Đang đấu' : 'Đang gọi'}
                </p>
                <p className="text-xs text-amber-900">
                  Trận giữ sân: <strong>{conflict.conflictLabel}</strong>. Bạn có muốn{' '}
                  <strong>Hoán đổi 2 sân</strong> trong 1 lần bấm (giữ nguyên toàn bộ tỷ số)?
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConflict(null)}
                  disabled={Boolean(busyCourtId)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700"
                >
                  Chọn sân khác
                </button>
                <button
                  type="button"
                  data-testid="confirm-swap-courts-btn"
                  disabled={Boolean(busyCourtId)}
                  onClick={() => void submitReassign(conflict.newCourtId, true)}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                >
                  {busyCourtId === conflict.newCourtId ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowLeftRight className="w-4 h-4 text-[#C9A227]" />
                  )}
                  <span>Hoán đổi 2 sân</span>
                </button>
              </div>
            </div>
          )}

          <div>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ghi chú đổi sân (tuỳ chọn, vd: Sân trơn / chuyển sân trống)"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
            />
          </div>

          <div className="space-y-2">
            {courts.map((court) => {
              const occ = getCourtOccupancyStatus(court, matches, subMatches, teamMap);
              const operational = isCourtOperational(court);
              const isCurrent = court.id === currentCourtId;
              const isBusy = busyCourtId === court.id;

              return (
                <button
                  key={court.id}
                  type="button"
                  disabled={!operational || isCurrent || Boolean(busyCourtId)}
                  data-testid={`reassign-court-option-${court.id}`}
                  onClick={() => void submitReassign(court.id, false)}
                  className={`w-full min-h-[52px] rounded-2xl border px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition ${
                    isCurrent
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                      : !operational
                        ? 'border-slate-200 bg-slate-100/80 text-slate-400 opacity-75 cursor-not-allowed'
                        : 'border-slate-200 bg-white hover:border-[#0F3D2E]/50 hover:bg-slate-50 active:scale-[0.99]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-extrabold truncate">{court.name}</span>
                      {isCurrent && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-[#0F3D2E] px-2 py-0.5 text-[10px] font-bold text-white">
                          <Check className="w-3 h-3" />
                          Sân hiện tại
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-semibold text-slate-600 truncate mt-0.5">
                      {occ.badgeLabel}
                    </p>
                  </div>

                  {!isCurrent && operational && (
                    <span className="shrink-0 rounded-xl bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-[#0F3D2E]">
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : occ.hasInProgress || occ.hasCalling ? (
                        'Hoán đổi'
                      ) : (
                        'Chọn sân'
                      )}
                    </span>
                  )}
                </button>
              );
            })}

            {currentCourtId && (
              <button
                type="button"
                disabled={Boolean(busyCourtId)}
                data-testid="reassign-to-queue-btn"
                onClick={() => void submitReassign(null, false)}
                className="w-full min-h-[44px] rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5"
              >
                {busyCourtId === '__queue__' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <span>⏳ Đưa trận về hàng chờ (Chưa gán sân)</span>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
