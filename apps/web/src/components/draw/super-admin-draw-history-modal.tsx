'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Loader2,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

export interface DrawHistoryItem {
  id: string;
  version: number;
  version_number: number;
  draw_scope: 'partner_draw' | 'group_draw' | 'bracket_draw' | string;
  draw_mode: string | null;
  reveal_pace: string | null;
  reveal_status: string | null;
  is_active: boolean;
  rng_seed: string | null;
  redraw_reason: string | null;
  created_at: string;
}

export interface DrawHistoryInspectData {
  event_id: string;
  event_name: string;
  format: string;
  tournament_id: string;
  tournament_name: string;
  event_status: string;
  draws: DrawHistoryItem[];
  active_or_confirmed_matches_count: number;
  unplayed_matches_count: number;
  groups_count: number;
  can_clear_all: boolean;
}

export interface DrawHistoryDeleteResult {
  event_id: string;
  mode: 'single' | 'clear_all';
  deleted_count: number;
  remaining_draws_count: number;
  reset_unplayed_schedule: boolean;
  event_status: string;
}

interface DrawCategoryOption {
  event_id: string;
  event_name: string;
  format: string;
  category_type: string;
  draws_count: number;
}

export interface SuperAdminDrawHistoryModalProps {
  open: boolean;
  onClose: () => void;
  eventId?: string | null;
  tournamentId?: string | null;
  tournamentName?: string | null;
  onDeleted?: (result: DrawHistoryDeleteResult) => void;
}

function formatPaceVi(pace: string | null | undefined): string {
  switch (pace) {
    case 'ceremony_10m':
      return '🎬 Lễ trực tiếp từng đội';
    case 'dramatic_9_5s':
      return '🔥 Kịch tính 9.5s';
    case 'fast_5s':
      return '⚡ Nhanh gọn 5s';
    default:
      return pace || 'Mặc định';
  }
}

function formatScopeVi(scope: string | null | undefined): string {
  switch (scope) {
    case 'group_draw':
      return 'Chia bảng';
    case 'bracket_draw':
      return 'Chia nhánh KO';
    default:
      return 'Ghép cặp Partner';
  }
}

function formatDateTimeVi(iso: string): string {
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

function clearLocalDrawCaches(eventId: string) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`pickgo_seen_draw_${eventId}`);
    window.localStorage.removeItem(`pickgo_seen_group_draw_${eventId}`);
    window.localStorage.removeItem(`pickgo_bracket_cache_${eventId}`);
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function mapDeleteErrorVi(raw: string): string {
  if (raw.includes('FORBIDDEN_PLATFORM_ADMIN_ONLY')) {
    return 'Chỉ Super Admin mới có quyền xóa lịch sử bốc thăm.';
  }
  if (raw.includes('CANNOT_CLEAR_DRAWS_WITH_PLAYED_MATCHES')) {
    return 'Giải đã có trận đang đấu hoặc đã chốt kết quả — không thể dọn sạch toàn bộ lịch sử.';
  }
  if (raw.includes('CANNOT_DELETE_ACTIVE_DRAW_WITH_PLAYED_MATCHES')) {
    return 'Không thể xóa lượt bốc thăm đang dùng vì giải đã có trận đấu đang diễn ra hoặc đã chốt.';
  }
  if (raw.includes('DRAW_NOT_FOUND')) {
    return 'Không tìm thấy lượt bốc thăm này (có thể đã được xóa trước đó).';
  }
  return raw || 'Không thể xóa lịch sử bốc thăm.';
}

export function SuperAdminDrawHistoryModal({
  open,
  onClose,
  eventId = null,
  tournamentId = null,
  tournamentName = null,
  onDeleted,
}: SuperAdminDrawHistoryModalProps) {
  const supabase = createClient();

  const [categoryOptions, setCategoryOptions] = useState<DrawCategoryOption[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(eventId);
  const [inspect, setInspect] = useState<DrawHistoryInspectData | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyDelete, setBusyDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [resetUnplayedSchedule, setResetUnplayedSchedule] = useState(true);
  const [reason, setReason] = useState('');
  const [pendingAction, setPendingAction] = useState<
    { mode: 'single'; draw: DrawHistoryItem } | { mode: 'clear_all' } | null
  >(null);

  const loadInspection = useCallback(
    async (targetEventId: string) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase as any).rpc(
          'admin_inspect_draw_history_delete',
          { p_event_id: targetEventId },
        );
        if (error) {
          setErrorMsg(mapDeleteErrorVi(String(error.message ?? '')));
          setInspect(null);
          return;
        }
        setInspect((data as DrawHistoryInspectData) ?? null);
      } catch (err: unknown) {
        setErrorMsg(
          err instanceof Error ? mapDeleteErrorVi(err.message) : 'Lỗi tải lịch sử bốc thăm.',
        );
      } finally {
        setLoading(false);
      }
    },
    [supabase],
  );

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setPendingAction(null);
    setResetUnplayedSchedule(true);
    setReason('');

    if (eventId) {
      setSelectedEventId(eventId);
      setCategoryOptions([]);
      void loadInspection(eventId);
      return;
    }

    if (tournamentId) {
      setLoading(true);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      void (supabase as any)
        .rpc('admin_list_tournament_draw_events', { p_tournament_id: tournamentId })
        .then(
          ({
            data,
            error,
          }: {
            data: { categories?: DrawCategoryOption[] } | null;
            error: { message?: string } | null;
          }) => {
            if (error) {
              setLoading(false);
              setErrorMsg(mapDeleteErrorVi(String(error.message ?? '')));
              return;
            }
            const cats = Array.isArray(data?.categories) ? data.categories : [];
            setCategoryOptions(cats);
            const preferred =
              cats.find((c) => c.draws_count > 0)?.event_id ?? cats[0]?.event_id ?? null;
            setSelectedEventId(preferred);
            if (preferred) {
              void loadInspection(preferred);
            } else {
              setLoading(false);
              setInspect(null);
            }
          },
        );
    }
  }, [eventId, loadInspection, open, supabase, tournamentId]);

  if (!open) return null;

  const activeEventId = selectedEventId ?? eventId;
  const draws = Array.isArray(inspect?.draws) ? inspect.draws : [];

  const handleConfirmDelete = async () => {
    if (!activeEventId || !pendingAction || busyDelete) return;
    setBusyDelete(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const resetFlag =
        pendingAction.mode === 'clear_all'
          ? resetUnplayedSchedule
          : Boolean(pendingAction.draw.is_active && inspect?.can_clear_all && resetUnplayedSchedule);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('admin_delete_draw_history', {
        p_event_id: activeEventId,
        p_mode: pendingAction.mode,
        p_draw_id: pendingAction.mode === 'single' ? pendingAction.draw.id : null,
        p_reset_unplayed_schedule: resetFlag,
        p_reason: reason.trim() || null,
      });

      if (error) {
        setErrorMsg(mapDeleteErrorVi(String(error.message ?? '')));
        return;
      }

      const res = data as DrawHistoryDeleteResult;
      clearLocalDrawCaches(activeEventId);
      setPendingAction(null);
      setReason('');
      setSuccessMsg(
        res.remaining_draws_count === 0
          ? `Đã xóa ${res.deleted_count} lượt bốc thăm — Nội dung sẵn sàng cho Lần quay #1`
          : `Đã xóa ${res.deleted_count} lượt bốc thăm (còn ${res.remaining_draws_count} lượt).`,
      );
      await loadInspection(activeEventId);
      if (tournamentId) {
        setCategoryOptions((prev) =>
          prev.map((c) =>
            c.event_id === activeEventId
              ? { ...c, draws_count: res.remaining_draws_count }
              : c,
          ),
        );
      }
      onDeleted?.(res);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? mapDeleteErrorVi(err.message) : 'Không thể xóa lịch sử bốc thăm.',
      );
    } finally {
      setBusyDelete(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Quản lý và xóa lịch sử bốc thăm"
      data-testid="super-admin-draw-history-modal"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-[#C9A227]/40 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Nordic Pine Header */}
        <div className="shrink-0 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#FDE68A]">
              <Shield className="h-3.5 w-3.5 text-[#C9A227]" />
              <span>Super Admin • Dọn lịch sử bốc thăm</span>
            </div>
            <h3 className="truncate text-sm sm:text-base font-extrabold text-white mt-0.5">
              {inspect?.tournament_name || tournamentName || 'Quản lý các lượt bốc thăm'}
            </h3>
            {inspect?.event_name && (
              <p className="truncate text-xs text-emerald-100/85">
                Nội dung: {inspect.event_name}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 space-y-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {/* Category selector when opened from /admin?tab=tournaments */}
          {categoryOptions.length > 1 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-slate-600">Chọn nội dung thi đấu:</p>
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {categoryOptions.map((cat) => {
                  const active = cat.event_id === activeEventId;
                  return (
                    <button
                      key={cat.event_id}
                      type="button"
                      onClick={() => {
                        setSelectedEventId(cat.event_id);
                        setPendingAction(null);
                        setSuccessMsg(null);
                        void loadInspection(cat.event_id);
                      }}
                      className={cn(
                        'shrink-0 min-h-[38px] rounded-xl border px-3 py-1.5 text-xs font-bold transition whitespace-nowrap',
                        active
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
                      )}
                    >
                      {cat.event_name} ({cat.draws_count})
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs font-semibold text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-[#0F3D2E]" />
              Đang kiểm tra lịch sử bốc thăm &amp; trận đấu...
            </div>
          ) : (
            <>
              {errorMsg && (
                <div className="rounded-2xl border border-[#C81E3A]/30 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-[#C81E3A]">
                  {errorMsg}
                </div>
              )}

              {successMsg && (
                <div
                  data-testid="draw-history-delete-success"
                  className="flex items-center gap-2 rounded-2xl border border-emerald-300 bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-bold text-[#0F3D2E]"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span>{successMsg}</span>
                </div>
              )}

              {/* Active / Confirmed matches lock warning */}
              {inspect && inspect.active_or_confirmed_matches_count > 0 && (
                <div
                  data-testid="draw-history-played-warning"
                  className="flex items-start gap-2.5 rounded-2xl border border-[#C81E3A]/40 bg-red-50 px-3.5 py-3 text-xs text-[#991B1B]"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[#C81E3A] mt-0.5" />
                  <p className="font-semibold leading-relaxed">
                    Giải đã có{' '}
                    <strong className="tabular-nums">
                      {inspect.active_or_confirmed_matches_count}
                    </strong>{' '}
                    trận đang đấu/đã chốt — chỉ được xóa các bản quay cũ (
                    <strong>Bản cũ</strong>), khóa nút dọn sạch toàn bộ để bảo vệ kết quả thi đấu.
                  </p>
                </div>
              )}

              {/* Inline Confirmation Banner */}
              {pendingAction && (
                <div
                  data-testid="draw-history-confirm-box"
                  className="rounded-2xl border-2 border-[#C81E3A] bg-[#FFF5F5] p-3.5 space-y-3"
                >
                  <p className="text-xs font-extrabold text-[#991B1B]">
                    {pendingAction.mode === 'clear_all'
                      ? `Xác nhận xóa toàn bộ ${draws.length} lượt bốc thăm để reset về Lần quay #1?`
                      : `Xác nhận xóa Lần quay #${pendingAction.draw.version_number} (${pendingAction.draw.is_active ? 'Đang dùng' : 'Bản cũ'})?`}
                  </p>
                  <div className="space-y-1">
                    <label
                      htmlFor="super-admin-delete-draw-reason"
                      className="block text-[11px] font-bold text-slate-700"
                    >
                      Lý do dọn lịch sử (tùy chọn với Super Admin)
                    </label>
                    <input
                      id="super-admin-delete-draw-reason"
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="VD: Dọn các lượt quay thử trước giờ khai mạc..."
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busyDelete}
                      onClick={() => setPendingAction(null)}
                      className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      data-testid="confirm-delete-draw-history-btn"
                      disabled={busyDelete}
                      onClick={() => void handleConfirmDelete()}
                      className="min-h-[44px] flex-1 rounded-xl bg-[#C81E3A] px-3 text-xs font-extrabold text-white hover:bg-red-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                    >
                      {busyDelete ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                      Xác nhận xóa
                    </button>
                  </div>
                </div>
              )}

              {/* Draw History List */}
              {draws.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-6 text-center space-y-1.5">
                  <History className="h-7 w-7 mx-auto text-emerald-700" />
                  <p className="text-sm font-extrabold text-[#0F3D2E]">
                    Chưa có lượt bốc thăm nào
                  </p>
                  <p className="text-xs text-slate-500">
                    Lần bốc thăm tiếp theo sẽ bắt đầu sạch từ <strong>Lần quay #1</strong>.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-extrabold text-[#0F3D2E]">
                      Lịch sử các lượt quay ({draws.length} lượt)
                    </span>
                    {inspect && (
                      <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                        {inspect.groups_count} bảng • {inspect.unplayed_matches_count} trận chưa đấu
                      </span>
                    )}
                  </div>

                  {draws.map((d) => {
                    const lockSingleDelete =
                      Boolean(d.is_active) &&
                      Boolean(inspect && inspect.active_or_confirmed_matches_count > 0);
                    return (
                      <div
                        key={d.id}
                        data-testid={`draw-history-row-${d.version_number}`}
                        className={cn(
                          'flex items-center justify-between gap-2.5 rounded-2xl border p-3',
                          d.is_active
                            ? 'border-[#C9A227]/60 bg-[#FFFDF5]'
                            : 'border-slate-200 bg-white',
                        )}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-lg bg-[#0F3D2E] px-2 py-0.5 text-[11px] font-extrabold text-[#FDE68A] tabular-nums">
                              Lần #{d.version_number}
                            </span>
                            <span
                              className={cn(
                                'rounded-full px-2 py-0.5 text-[10px] font-extrabold',
                                d.is_active
                                  ? 'bg-emerald-100 text-[#0F3D2E]'
                                  : 'bg-slate-100 text-slate-600',
                              )}
                            >
                              {d.is_active ? 'Đang dùng' : 'Bản cũ'}
                            </span>
                            <span className="text-[10px] font-bold text-slate-500">
                              {formatScopeVi(d.draw_scope)} • {formatPaceVi(d.reveal_pace)}
                            </span>
                          </div>
                          <p className="font-mono text-[11px] text-slate-600 truncate">
                            Seed: {d.rng_seed || '—'}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {formatDateTimeVi(d.created_at)}
                            {d.redraw_reason ? ` • Lý do: ${d.redraw_reason}` : ''}
                          </p>
                        </div>

                        <button
                          type="button"
                          data-testid={`delete-single-draw-btn-${d.id}`}
                          disabled={lockSingleDelete || busyDelete}
                          title={
                            lockSingleDelete
                              ? 'Không thể xóa bản đang dùng khi đã có trận đấu'
                              : `Xóa Lần #${d.version_number}`
                          }
                          aria-label={`Xóa Lần #${d.version_number}`}
                          onClick={() => setPendingAction({ mode: 'single', draw: d })}
                          className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-red-200 bg-red-50 text-[#C81E3A] hover:bg-red-100 disabled:opacity-35 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Clear All Reset Section */}
              {draws.length > 0 && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetUnplayedSchedule}
                      disabled={!inspect?.can_clear_all}
                      onChange={(e) => setResetUnplayedSchedule(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0F3D2E] focus:ring-[#0F3D2E]"
                    />
                    <span className="text-xs font-semibold text-slate-700 leading-snug">
                      Xóa kèm bảng đấu &amp; lịch chưa thi đấu (giữ nguyên 100% danh sách đội &amp;
                      VĐV đã đăng ký)
                    </span>
                  </label>

                  <button
                    type="button"
                    data-testid="clear-all-draws-btn"
                    disabled={!inspect?.can_clear_all || busyDelete}
                    onClick={() => setPendingAction({ mode: 'clear_all' })}
                    className="min-h-[48px] w-full rounded-xl bg-[#C81E3A] px-4 text-xs font-extrabold text-white shadow-xs hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>
                      🗑️ Xóa tất cả ({draws.length} lượt) về Lần #1
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
