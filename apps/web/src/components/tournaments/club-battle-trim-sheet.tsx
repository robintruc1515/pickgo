'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Loader2,
  Minus,
  Plus,
  Scissors,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  CLUB_BATTLE_CATEGORY_META,
  CLUB_BATTLE_PART1_CATEGORY_ORDER,
  estimateClubBattleDurationMinutes,
  inferClubBattleCategoryFromKey,
  suggestBalancedMatchTrims,
  type ClubBattlePart1Category,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { TeamBattleSubMatchRow } from '@/components/tournaments/team-battle-standings-grid';

export const CLUB_BATTLE_TRIM_REASON_PRESETS = [
  'Rút gọn đảm bảo thời lượng',
  '2 đội thống nhất cắt bớt',
  'VĐV bận/rút lui',
] as const;

export interface ClubBattleTrimSheetProps {
  open: boolean;
  onClose: () => void;
  eventId: string;
  part1Matches: TeamBattleSubMatchRow[];
  activeCourtsCount: number;
  part2BonusPoints: number;
  playerNameMap: Map<string, string>;
  teamAName: string;
  teamBName: string;
  onCancelled: (notice: string) => void | Promise<void>;
}

const CANCELLABLE_STATUSES = new Set(['scheduled', 'pending', 'calling']);

export function ClubBattleTrimSheet({
  open,
  onClose,
  eventId,
  part1Matches,
  activeCourtsCount,
  part2BonusPoints,
  playerNameMap,
  teamAName,
  teamBName,
  onCancelled,
}: ClubBattleTrimSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const [activeTab, setActiveTab] = useState<'by_category' | 'manual'>('by_category');
  const [targetsByCat, setTargetsByCat] = useState<Partial<Record<ClubBattlePart1Category, number>>>(
    {},
  );
  const [manualCategoryFilter, setManualCategoryFilter] = useState<'ALL' | ClubBattlePart1Category>(
    'ALL',
  );
  const [manualSelectedIds, setManualSelectedIds] = useState<string[]>([]);
  const [reason, setReason] = useState<string>(CLUB_BATTLE_TRIM_REASON_PRESETS[0]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const activePart1 = useMemo(
    () => part1Matches.filter((m) => m.status !== 'cancelled'),
    [part1Matches],
  );

  const categoryInitialCounts = useMemo(() => {
    const counts = new Map<
      ClubBattlePart1Category,
      { active: number; locked: number; cancellable: number }
    >();
    for (const m of activePart1) {
      const code = inferClubBattleCategoryFromKey(m.sub_code) ?? 'MD';
      const cur = counts.get(code) ?? { active: 0, locked: 0, cancellable: 0 };
      cur.active += 1;
      if (CANCELLABLE_STATUSES.has(m.status)) {
        cur.cancellable += 1;
      } else {
        cur.locked += 1;
      }
      counts.set(code, cur);
    }
    return counts;
  }, [activePart1]);

  useEffect(() => {
    if (!open) return;
    const initTargets: Partial<Record<ClubBattlePart1Category, number>> = {};
    for (const [code, info] of categoryInitialCounts.entries()) {
      initTargets[code] = info.active;
    }
    setTargetsByCat(initTargets);
    setManualSelectedIds([]);
    setManualCategoryFilter('ALL');
    setActiveTab('by_category');
    setReason(CLUB_BATTLE_TRIM_REASON_PRESETS[0]);
    setErrorMsg('');
  }, [open, categoryInitialCounts]);

  const balancedSuggestion = useMemo(
    () => suggestBalancedMatchTrims(activePart1, targetsByCat),
    [activePart1, targetsByCat],
  );

  const activeMatchById = useMemo(
    () => new Map(activePart1.map((m) => [m.id, m])),
    [activePart1],
  );

  const selectedMatchIds = useMemo(() => {
    if (activeTab === 'by_category') {
      return balancedSuggestion.recommendedCancelMatchIds;
    }
    return manualSelectedIds.filter((id) => {
      const m = activeMatchById.get(id);
      return Boolean(m && CANCELLABLE_STATUSES.has(m.status));
    });
  }, [activeTab, balancedSuggestion.recommendedCancelMatchIds, manualSelectedIds, activeMatchById]);

  const remainingPointsAndTime = useMemo(() => {
    const cancelSet = new Set(selectedMatchIds);
    let keptCount = 0;
    let keptPart1Pts = 0;
    for (const m of activePart1) {
      if (cancelSet.has(m.id)) continue;
      keptCount += 1;
      const pts = (m.live_state as { points_per_win?: unknown } | null | undefined)?.points_per_win;
      keptPart1Pts += typeof pts === 'number' && pts > 0 ? Math.floor(pts) : 1;
    }
    const courts = Math.max(1, activeCourtsCount || 1);
    const estMinutes = estimateClubBattleDurationMinutes(keptCount, courts, 15);
    return {
      keptCount,
      estMinutes,
      courts,
      newMaxTotalPoints: keptPart1Pts + part2BonusPoints,
    };
  }, [activePart1, selectedMatchIds, activeCourtsCount, part2BonusPoints]);

  const filteredManualMatches = useMemo(() => {
    if (manualCategoryFilter === 'ALL') return activePart1;
    return activePart1.filter(
      (m) => (inferClubBattleCategoryFromKey(m.sub_code) ?? 'MD') === manualCategoryFilter,
    );
  }, [activePart1, manualCategoryFilter]);

  if (!open) return null;

  const adjustCategoryTarget = (code: ClubBattlePart1Category, delta: number) => {
    const info = categoryInitialCounts.get(code);
    if (!info) return;
    setTargetsByCat((prev) => {
      const cur = prev[code] ?? info.active;
      const next = Math.min(info.active, Math.max(info.locked, cur + delta));
      return { ...prev, [code]: next };
    });
  };

  const toggleManualMatch = (matchId: string) => {
    setManualSelectedIds((prev) =>
      prev.includes(matchId) ? prev.filter((id) => id !== matchId) : [...prev, matchId],
    );
  };

  const handleConfirmTrim = async () => {
    setErrorMsg('');
    if (selectedMatchIds.length === 0) {
      setErrorMsg('Chưa chọn trận nào để hủy.');
      return;
    }
    if (!reason.trim()) {
      setErrorMsg('Vui lòng chọn hoặc nhập lý do rút gọn lịch.');
      return;
    }

    setSubmitting(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('cancel_club_battle_matches', {
        p_event_id: eventId,
        p_match_ids: selectedMatchIds,
        p_reason: reason.trim(),
      });
      if (error) {
        const msg = error.message ?? 'Không thể rút gọn lịch đấu.';
        if (msg.includes('CANNOT_CANCEL_ACTIVE_OR_CONFIRMED_MATCH')) {
          setErrorMsg('Không thể hủy trận đang thi đấu hoặc đã chốt tỷ số.');
        } else if (msg.includes('FORBIDDEN_FORMAT')) {
          setErrorMsg('Chức năng này chỉ áp dụng cho thể thức Giao lưu 2 CLB.');
        } else {
          setErrorMsg(msg);
        }
        return;
      }

      const res = (data ?? {}) as {
        cancelled_count?: number;
        new_total_possible_points?: number;
      };
      const count = res.cancelled_count ?? selectedMatchIds.length;
      const totalPts = res.new_total_possible_points ?? remainingPointsAndTime.newMaxTotalPoints;
      onClose();
      await onCancelled(
        `Đã hủy ${count} trận chưa đấu • Tổng điểm tối đa mới: ${totalPts}đ.`,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      data-testid="club-battle-trim-sheet"
    >
      <div className="w-full max-w-xl max-h-[90dvh] rounded-t-3xl sm:rounded-3xl bg-white flex flex-col overflow-hidden shadow-2xl border border-slate-200">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold flex items-center gap-1.5">
              <Scissors className="w-4 h-4 text-[#C9A227] shrink-0" />
              <span className="truncate">Rút gọn lịch Giao lưu 2 CLB</span>
            </h3>
            <p className="text-[11px] text-emerald-100 mt-0.5 tabular-nums">
              Cân bằng số trận giữa VĐV 2 CLB • Không đụng trận đã đấu
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng rút gọn lịch"
            className="min-w-[40px] min-h-[40px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 space-y-4">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1">
            <button
              type="button"
              data-testid="trim-tab-by-category"
              onClick={() => setActiveTab('by_category')}
              className={`min-h-[44px] rounded-xl px-2.5 text-xs font-extrabold transition ${
                activeTab === 'by_category'
                  ? 'bg-[#0F3D2E] text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white/70'
              }`}
            >
              Rút gọn nhanh theo nội dung
            </button>
            <button
              type="button"
              data-testid="trim-tab-manual"
              onClick={() => setActiveTab('manual')}
              className={`min-h-[44px] rounded-xl px-2.5 text-xs font-extrabold transition ${
                activeTab === 'manual'
                  ? 'bg-[#0F3D2E] text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white/70'
              }`}
            >
              Chọn thủ công từng trận
            </button>
          </div>

          {/* Preview Banner */}
          <div
            data-testid="trim-preview-summary"
            className="rounded-2xl border border-[#0F3D2E]/20 bg-[#ECFDF5] px-3.5 py-2.5 text-xs text-[#0F3D2E] space-y-1 tabular-nums"
          >
            <div className="flex flex-wrap items-center justify-between gap-1 font-extrabold">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-[#165B43]" />
                Còn {remainingPointsAndTime.keptCount} trận (~{remainingPointsAndTime.estMinutes}{' '}
                phút / {remainingPointsAndTime.courts} sân)
              </span>
              <span>Tổng tối đa: {remainingPointsAndTime.newMaxTotalPoints}đ</span>
            </div>
            <p className="text-[11px] font-semibold text-slate-700">
              Đang chọn hủy: <strong className="text-[#C81E3A]">{selectedMatchIds.length}</strong>{' '}
              trận chưa đấu
            </p>
          </div>

          {/* TAB 1: Rút gọn nhanh theo nội dung */}
          {activeTab === 'by_category' && (
            <div className="space-y-3" data-testid="trim-panel-by-category">
              <div className="space-y-2">
                {CLUB_BATTLE_PART1_CATEGORY_ORDER.map((code) => {
                  const info = categoryInitialCounts.get(code);
                  if (!info || info.active === 0) return null;
                  const target = targetsByCat[code] ?? info.active;
                  const cancelN = info.active - target;

                  return (
                    <div
                      key={code}
                      data-testid={`trim-category-row-${code}`}
                      className="rounded-2xl border border-slate-200 bg-white p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
                          {CLUB_BATTLE_CATEGORY_META[code].label}
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          Hiện có {info.active} trận
                          {info.locked > 0 ? ` (${info.locked} đã đấu/đang đấu)` : ''}
                          {cancelN > 0 && (
                            <span className="text-[#C81E3A] font-bold"> • Cắt -{cancelN}</span>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={target <= info.locked}
                          onClick={() => adjustCategoryTarget(code, -1)}
                          data-testid={`trim-dec-${code}`}
                          aria-label={`Giảm số trận ${CLUB_BATTLE_CATEGORY_META[code].label}`}
                          className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 flex items-center justify-center text-slate-800"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span
                          data-testid={`trim-target-${code}`}
                          className="w-9 text-center text-sm font-black text-[#0F3D2E] tabular-nums"
                        >
                          {target}
                        </span>
                        <button
                          type="button"
                          disabled={target >= info.active}
                          onClick={() => adjustCategoryTarget(code, 1)}
                          data-testid={`trim-inc-${code}`}
                          aria-label={`Tăng số trận ${CLUB_BATTLE_CATEGORY_META[code].label}`}
                          className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 flex items-center justify-center text-slate-800"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {balancedSuggestion.zeroMatchPlayerIds.length > 0 && (
                <div
                  data-testid="trim-zero-player-warning"
                  className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    Cảnh báo: Rút gọn mức này sẽ khiến VĐV{' '}
                    {balancedSuggestion.zeroMatchPlayerIds
                      .map((pid) => playerNameMap.get(pid) ?? 'VĐV')
                      .join(', ')}{' '}
                    không còn trận nào trong lịch.
                  </span>
                </div>
              )}

              {selectedMatchIds.length > 0 && (
                <details className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <summary className="cursor-pointer text-xs font-bold text-[#0F3D2E] select-none">
                    Xem trước {selectedMatchIds.length} trận đề xuất hủy & phân bổ VĐV
                  </summary>
                  <div className="pt-2.5 space-y-2.5">
                    <div className="space-y-1">
                      {balancedSuggestion.recommendedCancelMatchIds.map((id) => {
                        const sm = activeMatchById.get(id);
                        if (!sm) return null;
                        const pA = (sm.team_a_player_ids ?? [])
                          .map((pid) => playerNameMap.get(pid) ?? 'VĐV')
                          .join('/');
                        const pB = (sm.team_b_player_ids ?? [])
                          .map((pid) => playerNameMap.get(pid) ?? 'VĐV')
                          .join('/');
                        return (
                          <div
                            key={id}
                            className="text-[11px] rounded-lg bg-white border border-rose-200 px-2.5 py-1.5 flex items-center justify-between gap-2"
                          >
                            <span className="font-bold text-slate-700 truncate">
                              #{sm.slot_order} {sm.sub_label}: {pA || teamAName} vs{' '}
                              {pB || teamBName}
                            </span>
                            <span className="text-[10px] font-extrabold text-[#C81E3A] shrink-0">
                              Đề xuất hủy
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {balancedSuggestion.playerStats.map((ps) => (
                        <span
                          key={ps.playerId}
                          className={`rounded-lg px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                            ps.afterCount === 0
                              ? 'bg-amber-100 text-amber-900 border border-amber-300'
                              : 'bg-white border border-slate-200 text-slate-700'
                          }`}
                        >
                          {playerNameMap.get(ps.playerId) ?? 'VĐV'}: {ps.beforeCount}→
                          {ps.afterCount}
                        </span>
                      ))}
                    </div>
                  </div>
                </details>
              )}
            </div>
          )}

          {/* TAB 2: Chọn thủ công từng trận */}
          {activeTab === 'manual' && (
            <div className="space-y-2.5" data-testid="trim-panel-manual">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {(['ALL', ...CLUB_BATTLE_PART1_CATEGORY_ORDER] as const).map((code) => {
                  const count =
                    code === 'ALL'
                      ? activePart1.length
                      : (categoryInitialCounts.get(code)?.active ?? 0);
                  if (code !== 'ALL' && count === 0) return null;
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setManualCategoryFilter(code)}
                      className={`min-h-[36px] shrink-0 rounded-full px-3 text-xs font-extrabold border ${
                        manualCategoryFilter === code
                          ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {code === 'ALL' ? 'Tất cả' : CLUB_BATTLE_CATEGORY_META[code].label} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                {filteredManualMatches.map((sm) => {
                  const cancellable = CANCELLABLE_STATUSES.has(sm.status);
                  const checked = manualSelectedIds.includes(sm.id);
                  const pA = (sm.team_a_player_ids ?? [])
                    .map((pid) => playerNameMap.get(pid) ?? 'VĐV')
                    .join('/');
                  const pB = (sm.team_b_player_ids ?? [])
                    .map((pid) => playerNameMap.get(pid) ?? 'VĐV')
                    .join('/');

                  return (
                    <button
                      key={sm.id}
                      type="button"
                      disabled={!cancellable}
                      onClick={() => cancellable && toggleManualMatch(sm.id)}
                      data-testid={`trim-manual-item-${sm.sub_code}`}
                      className={`w-full min-h-[48px] rounded-xl border p-2.5 text-left flex items-center gap-2.5 transition ${
                        !cancellable
                          ? 'border-slate-200 bg-slate-50 opacity-55 cursor-not-allowed'
                          : checked
                            ? 'border-[#C81E3A] bg-rose-50/70'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          !cancellable
                            ? 'border-slate-300 bg-slate-200'
                            : checked
                              ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                              : 'border-slate-300 bg-white'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-extrabold text-[#0F172A] truncate">
                          #{sm.slot_order} {sm.sub_label}
                        </p>
                        <p className="text-[11px] text-slate-600 truncate">
                          {pA || teamAName} vs {pB || teamBName}
                        </p>
                      </div>
                      {!cancellable && (
                        <span className="text-[10px] font-bold text-slate-500 shrink-0">
                          Đã/Đang đấu
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Lý do hủy */}
          <div className="space-y-2 pt-1 border-t border-slate-100">
            <p className="text-xs font-extrabold text-[#0F172A]">Lý do hủy / rút gọn:</p>
            <div className="flex flex-wrap gap-1.5">
              {CLUB_BATTLE_TRIM_REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className={`min-h-[36px] rounded-xl border px-2.5 text-[11px] font-bold transition ${
                    reason === preset
                      ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Nhập lý do cụ thể..."
              className="min-h-[44px] bg-white text-base"
            />
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="border-t border-slate-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0">
          <Button
            type="button"
            disabled={submitting || selectedMatchIds.length === 0 || !reason.trim()}
            onClick={() => void handleConfirmTrim()}
            data-testid="confirm-bulk-trim-btn"
            className="w-full min-h-[48px] rounded-xl bg-[#C81E3A] hover:bg-rose-700 text-white font-extrabold text-sm shadow-sm"
          >
            {submitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            ✓ Xác nhận hủy {selectedMatchIds.length} trận
          </Button>
        </div>
      </div>
    </div>
  );
}
