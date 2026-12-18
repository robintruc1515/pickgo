'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Ghost,
  Loader2,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import {
  TOURNAMENT_DELETE_REASON_CHIPS,
  evaluateTournamentDeleteGuard,
  extractPublicAssetLogoPath,
  isExactTournamentNameMatch,
  translateTournamentDeleteRpcError,
  type TournamentCleanupTarget,
  type TournamentDeleteImpact,
  type TournamentDeleteResult,
} from '@/lib/tournaments/admin-tournament-cleanup';

export type { TournamentCleanupTarget, TournamentDeleteImpact, TournamentDeleteResult };

export function SuperAdminDeleteTournamentModal({
  open,
  target,
  onClose,
  onCompleted,
}: {
  open: boolean;
  target: TournamentCleanupTarget | null;
  onClose: () => void;
  onCompleted: (result: TournamentDeleteResult) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [loadingImpact, setLoadingImpact] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [impact, setImpact] = useState<TournamentDeleteImpact | null>(null);
  const [reason, setReason] = useState<string>('Giải test / diễn tập');
  const [customNote, setCustomNote] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [cleanupOrphanGhosts, setCleanupOrphanGhosts] = useState(false);
  const [submittingMode, setSubmittingMode] = useState<'archive' | 'hard_delete' | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !target) return;
    setImpact(null);
    setImpactError(null);
    setSubmitError(null);
    setReason('Giải test / diễn tập');
    setCustomNote('');
    setConfirmName('');
    setCleanupOrphanGhosts(false);
    setSubmittingMode(null);

    let active = true;
    async function loadImpact() {
      if (!target) return;
      setLoadingImpact(true);
      const { data, error } = await (
        supabase as unknown as {
          rpc: (
            fn: string,
            args: { p_tournament_id: string },
          ) => Promise<{ data: unknown; error: { message: string } | null }>;
        }
      ).rpc('admin_inspect_tournament_delete_impact', { p_tournament_id: target.id });

      if (!active) return;
      setLoadingImpact(false);
      if (error) {
        setImpactError(translateTournamentDeleteRpcError(error.message));
        return;
      }
      const parsed = data as TournamentDeleteImpact | null;
      setImpact(parsed);
      if (parsed) {
        const guard = evaluateTournamentDeleteGuard(parsed);
        setCleanupOrphanGhosts(guard.defaultCleanupGhosts && (parsed.orphan_ghosts_count ?? 0) > 0);
      }
    }

    void loadImpact();
    return () => {
      active = false;
    };
  }, [open, target, supabase]);

  if (!open || !target) return null;

  const guard = impact ? evaluateTournamentDeleteGuard(impact) : null;
  const fullReason = [reason.trim(), customNote.trim()].filter(Boolean).join(' — ') || reason.trim();
  const isArchivedAlready = Boolean(impact?.deleted_at);
  const hardDeleteReady = Boolean(
    impact &&
      guard?.canHardDelete &&
      (!guard.requiresExactNameConfirmation ||
        isExactTournamentNameMatch(confirmName, impact.tournament_name)),
  );

  const callCleanupRpc = async (
    fn: string,
    args: Record<string, unknown>,
  ) =>
    (
      supabase as unknown as {
        rpc: (
          name: string,
          params: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc(fn, args);

  const handleArchive = async () => {
    if (submittingMode) return;
    setSubmittingMode('archive');
    setSubmitError(null);

    const { data, error } = await callCleanupRpc('admin_archive_tournament', {
      p_tournament_id: target.id,
      p_reason: fullReason || 'Super Admin lưu trữ giải đấu',
    });

    setSubmittingMode(null);
    if (error) {
      setSubmitError(translateTournamentDeleteRpcError(error.message));
      return;
    }

    const res = (data ?? {}) as {
      tournament_id?: string;
      tournament_name?: string;
      deleted_at?: string | null;
    };
    onCompleted({
      mode: 'archive',
      tournament_id: res.tournament_id || target.id,
      tournament_name: res.tournament_name || impact?.tournament_name || target.name,
      deleted_at: res.deleted_at ?? new Date().toISOString(),
    });
  };

  const handleHardDelete = async () => {
    if (submittingMode || !hardDeleteReady) return;
    setSubmittingMode('hard_delete');
    setSubmitError(null);

    const { data, error } = await callCleanupRpc('admin_hard_delete_junk_tournament', {
      p_tournament_id: target.id,
      p_reason: fullReason || 'Super Admin xóa giải đấu rác',
      p_cleanup_orphan_ghosts: cleanupOrphanGhosts,
    });

    if (error) {
      setSubmittingMode(null);
      setSubmitError(translateTournamentDeleteRpcError(error.message));
      return;
    }

    const res = (data ?? {}) as {
      tournament_id?: string;
      tournament_name?: string;
      cleaned_ghosts_count?: number;
      logo_url?: string | null;
    };

    // Best-effort cleanup of tournament-owned logo inside public-assets
    const storagePath = extractPublicAssetLogoPath(res.logo_url ?? impact?.logo_url, target.id);
    if (storagePath) {
      try {
        await supabase.storage.from('public-assets').remove([storagePath]);
      } catch {
        // Non-blocking storage cleanup
      }
    }

    setSubmittingMode(null);
    onCompleted({
      mode: 'hard_delete',
      tournament_id: res.tournament_id || target.id,
      tournament_name: res.tournament_name || impact?.tournament_name || target.name,
      cleaned_ghosts_count: res.cleaned_ghosts_count ?? 0,
      logo_url: res.logo_url ?? null,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      onClick={() => {
        if (!submittingMode) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="super-admin-delete-tournament-title"
        data-testid="super-admin-delete-tournament-modal"
        className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-slate-200/80"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Nordic Sporty Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-100 bg-white/95 backdrop-blur px-4 pt-4 pb-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 border border-rose-200 px-2.5 py-0.5 text-[11px] font-extrabold text-[#C81E3A]">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>Super Admin • Dọn giải đấu</span>
            </div>
            <h2
              id="super-admin-delete-tournament-title"
              className="mt-1.5 text-base font-extrabold text-slate-900 line-clamp-2"
            >
              {impact?.tournament_name || target.name}
            </h2>
            {(impact?.club_name || target.clubName) && (
              <p className="text-xs font-medium text-slate-500 mt-0.5">
                CLB: {impact?.club_name || target.clubName}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={Boolean(submittingMode)}
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="min-w-[44px] min-h-[44px] -mr-1.5 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-50 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4">
          {loadingImpact ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs font-semibold text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-[#0F3D2E]" />
              <span>Đang kiểm tra dữ liệu liên quan của giải đấu...</span>
            </div>
          ) : impactError ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-semibold text-[#C81E3A]">
              {impactError}
            </div>
          ) : impact && guard ? (
            <>
              {/* 4 Compact Stat Tiles */}
              <div className="grid grid-cols-4 gap-2" data-testid="tournament-impact-stats">
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-2.5 text-center">
                  <p className="text-[11px] font-bold text-slate-500">Đội</p>
                  <p className="mt-0.5 text-base font-extrabold text-slate-900 tabular-nums">
                    {impact.teams_count}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-2.5 text-center">
                  <p className="text-[11px] font-bold text-slate-500">Đăng ký</p>
                  <p className="mt-0.5 text-base font-extrabold text-slate-900 tabular-nums">
                    {impact.registrations_count}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-2.5 text-center">
                  <p className="text-[11px] font-bold text-slate-500">Trận chốt</p>
                  <p
                    className={cn(
                      'mt-0.5 text-base font-extrabold tabular-nums',
                      impact.confirmed_matches_count > 0 ? 'text-[#C81E3A]' : 'text-[#0F3D2E]',
                    )}
                  >
                    {impact.confirmed_matches_count}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-2.5 text-center">
                  <p className="text-[11px] font-bold text-slate-500">Quỹ / Cúp</p>
                  <p
                    className={cn(
                      'mt-0.5 text-base font-extrabold tabular-nums',
                      impact.financial_entries_count + impact.awards_count > 0
                        ? 'text-[#C81E3A]'
                        : 'text-[#0F3D2E]',
                    )}
                  >
                    {impact.financial_entries_count + impact.awards_count}
                  </p>
                </div>
              </div>

              {/* Dynamic Classification Banner */}
              {guard.isLikelyJunk ? (
                <div
                  data-testid="junk-safe-badge"
                  className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-[#ECFDF5] p-3 text-xs font-semibold text-[#0F3D2E]"
                >
                  <Sparkles className="w-4 h-4 text-[#C9A227] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-extrabold">
                      🧹 Giải rác / Thử nghiệm — An toàn để xóa vĩnh viễn
                    </p>
                    <p className="text-[11px] text-[#165B43] mt-0.5">
                      Giải chưa có trận chốt, sổ quỹ hay cúp danh hiệu. Bạn có thể xóa vĩnh viễn khỏi hệ thống hoặc lưu trữ tạm.
                    </p>
                  </div>
                </div>
              ) : guard.canHardDelete && guard.requiresExactNameConfirmation ? (
                <div
                  data-testid="exact-name-guard-box"
                  className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start gap-2 text-xs font-bold text-amber-950">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      ⚠️ Giải này đã có{' '}
                      <strong className="tabular-nums text-[#C81E3A]">{impact.teams_count} đội</strong>{' '}
                      đăng ký! Nếu thực sự muốn xóa vĩnh viễn, vui lòng gõ chính xác tên giải bên dưới để tránh xóa nhầm:
                    </span>
                  </div>
                  <p className="rounded-xl bg-white/80 border border-amber-200 px-2.5 py-1.5 text-xs font-extrabold text-slate-800 select-all">
                    {impact.tournament_name}
                  </p>
                  <input
                    type="text"
                    value={confirmName}
                    onChange={(e) => setConfirmName(e.target.value)}
                    data-testid="confirm-tournament-name-input"
                    placeholder="Gõ chính xác tên giải đấu để mở nút xóa vĩnh viễn..."
                    className="w-full min-h-[44px] rounded-xl border border-amber-300 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#C81E3A]/30 focus:border-[#C81E3A]"
                  />
                </div>
              ) : !guard.canHardDelete ? (
                <div
                  data-testid="hard-delete-blocked-box"
                  className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 space-y-1.5"
                >
                  <p className="text-xs font-extrabold text-[#C81E3A] flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Khóa Xóa vĩnh viễn — Chỉ cho phép Lưu trữ / Ẩn giải</span>
                  </p>
                  <ul className="list-disc pl-5 space-y-0.5 text-xs text-rose-900">
                    {(impact.block_hard_delete_reasons ?? []).map((msg, i) => (
                      <li key={i}>{msg}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Orphan Ghost Cleanup Option */}
              {guard.canHardDelete && (impact.orphan_ghosts_count ?? 0) > 0 && (
                <label className="flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cleanupOrphanGhosts}
                    onChange={(e) => setCleanupOrphanGhosts(e.target.checked)}
                    data-testid="cleanup-orphan-ghosts-checkbox"
                    className="mt-0.5 h-5 w-5 rounded border-slate-300 text-[#0F3D2E] focus:ring-[#0F3D2E]"
                  />
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="font-bold text-slate-800 flex items-center gap-1.5">
                      <Ghost className="w-3.5 h-3.5 text-[#0F3D2E]" />
                      <span>
                        Dọn kèm {impact.orphan_ghosts_count} Ghost Player rác chỉ thuộc giải này
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Chỉ xóa hồ sơ chưa liên kết tài khoản và không tham gia giải/CLB nào khác.
                    </p>
                  </div>
                </label>
              )}

              {/* Reason Chips + Custom Note */}
              <div className="space-y-2">
                <p className="text-xs font-extrabold text-slate-700">Lý do thực hiện (lưu Nhật ký)</p>
                <div className="flex flex-wrap gap-1.5">
                  {TOURNAMENT_DELETE_REASON_CHIPS.map((chip) => {
                    const selected = reason === chip;
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setReason(chip)}
                        className={cn(
                          'min-h-[36px] rounded-full px-3 text-xs font-bold border transition',
                          selected
                            ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                        )}
                      >
                        {chip}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  placeholder="Ghi chú thêm (tùy chọn)..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
                />
              </div>

              {submitError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A]">
                  {submitError}
                </div>
              )}

              {/* Action Buttons */}
              <div className="space-y-2 pt-1">
                {!isArchivedAlready && (
                  <button
                    type="button"
                    data-testid="modal-archive-tournament-btn"
                    disabled={Boolean(submittingMode)}
                    onClick={() => void handleArchive()}
                    className="w-full min-h-[46px] rounded-2xl border border-[#0F3D2E]/30 bg-[#ECFDF5] px-4 text-sm font-extrabold text-[#0F3D2E] hover:bg-[#D1FAE5] transition flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {submittingMode === 'archive' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Archive className="w-4 h-4" />
                    )}
                    <span>📦 Lưu trữ / Ẩn khỏi danh sách (Khôi phục được)</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="modal-hard-delete-tournament-btn"
                  disabled={!hardDeleteReady || Boolean(submittingMode)}
                  onClick={() => void handleHardDelete()}
                  className={cn(
                    'w-full min-h-[46px] rounded-2xl px-4 text-sm font-extrabold transition flex items-center justify-center gap-2',
                    hardDeleteReady
                      ? 'bg-[#C81E3A] text-white hover:bg-[#A8162E] shadow-sm'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed',
                  )}
                >
                  {submittingMode === 'hard_delete' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Trash2 className="w-4 h-4" />
                  )}
                  <span>
                    {guard.canHardDelete
                      ? '🗑️ Xóa vĩnh viễn giải rác'
                      : '🔒 Đã khóa Xóa vĩnh viễn (Có dữ liệu thật)'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(submittingMode)}
                  onClick={onClose}
                  className="w-full min-h-[44px] rounded-2xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  Hủy bỏ
                </button>
              </div>
            </>
          ) : (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
              <CheckCircle2 className="w-4 h-4 text-[#0F3D2E]" />
              <span>Không có dữ liệu giải đấu.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
