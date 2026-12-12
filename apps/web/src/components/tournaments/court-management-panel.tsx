'use client';

import { useState } from 'react';
import {
  Check,
  Loader2,
  Lock,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Unlock,
  Video,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { translateClubEntitlementError } from '@/lib/clubs/club-entitlements';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  getCourtOccupancyStatus,
  isCourtOperational,
  type DynamicCourtItem,
  type DynamicCourtMatchRef,
  type DynamicCourtSubMatchRef,
} from '@/lib/tournaments/dynamic-courts';

interface PendingTogglePrompt {
  court: DynamicCourtItem;
  pendingCount: number;
  action: 'maintenance' | 'disable';
}

interface CourtManagementPanelProps {
  tournamentId: string;
  isAdmin: boolean;
  courts: DynamicCourtItem[];
  matches: DynamicCourtMatchRef[];
  subMatches?: DynamicCourtSubMatchRef[];
  teamMap: Map<string, string>;
  onCourtsChanged?: () => void;
  onAutoScheduleOpenCourts?: () => void;
  onOpenLivestream?: (courtId: string) => void;
}

export function CourtManagementPanel({
  tournamentId,
  isAdmin,
  courts,
  matches,
  subMatches = [],
  teamMap,
  onCourtsChanged,
  onAutoScheduleOpenCourts,
  onOpenLivestream,
}: CourtManagementPanelProps) {
  const supabase = createClient();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [editingCourtId, setEditingCourtId] = useState<string | null>(null);
  const [editNameValue, setEditNameValue] = useState('');
  const [pendingPrompt, setPendingPrompt] = useState<PendingTogglePrompt | null>(null);
  const [showOnLiveWhenMaint, setShowOnLiveWhenMaint] = useState(true);
  const [maintNote, setMaintNote] = useState('');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const activeCount = courts.filter(isCourtOperational).length;
  const totalCount = courts.length;

  const lastRemovableActiveCourt = [...courts]
    .reverse()
    .find((c) => {
      if (!isCourtOperational(c)) return false;
      const occ = getCourtOccupancyStatus(c, matches, subMatches, teamMap);
      return !occ.hasInProgress;
    });

  const handleAddCourt = async (count = 1) => {
    setBusyKey('add');
    setNotice(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('add_tournament_court', {
        p_tournament_id: tournamentId,
        p_name: null,
        p_count: count,
      });
      if (error) {
        const friendly = translateClubEntitlementError(error.message);
        setNotice({ type: 'err', text: friendly ?? `Không thể thêm sân: ${error.message}` });
        return;
      }
      setNotice({ type: 'ok', text: `Đã thêm ${count} sân mới vào giải đấu.` });
      onCourtsChanged?.();
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveRename = async (courtId: string) => {
    const clean = editNameValue.trim();
    if (!clean) return;
    setBusyKey(`rename:${courtId}`);
    setNotice(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('rename_tournament_court', {
        p_court_id: courtId,
        p_name: clean,
      });
      if (error) {
        setNotice({ type: 'err', text: `Không thể đổi tên sân: ${error.message}` });
        return;
      }
      setEditingCourtId(null);
      setNotice({ type: 'ok', text: `Đã đổi tên thành "${clean}".` });
      onCourtsChanged?.();
    } finally {
      setBusyKey(null);
    }
  };

  const executeStatusChange = async ({
    court,
    action,
    reassignMode = 'queue',
    showOnLive = false,
    note = '',
  }: {
    court: DynamicCourtItem;
    action: 'activate' | 'maintenance' | 'disable' | 'delete';
    reassignMode?: 'queue' | 'redistribute';
    showOnLive?: boolean;
    note?: string;
  }) => {
    setBusyKey(`status:${court.id}`);
    setNotice(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('set_tournament_court_status', {
        p_court_id: court.id,
        p_action: action,
        p_reassign_mode: reassignMode,
        p_show_on_live: showOnLive,
        p_note: note.trim() || null,
      });
      if (error) {
        if (error.message.includes('COURT_HAS_IN_PROGRESS_MATCH')) {
          setNotice({
            type: 'err',
            text: `${court.name} đang có trận Đang đấu. Hãy dùng nút ⇄ Đổi sân để chuyển trận đang đấu sang sân khác trước.`,
          });
        } else {
          setNotice({ type: 'err', text: `Lỗi cập nhật sân: ${error.message}` });
        }
        return;
      }

      const res = (data ?? {}) as {
        deleted?: boolean;
        soft_disabled?: boolean;
        moved_matches_count?: number;
      };

      setPendingPrompt(null);
      setMaintNote('');
      if (res.deleted) {
        setNotice({ type: 'ok', text: `Đã xóa ${court.name}.` });
      } else if (res.soft_disabled) {
        setNotice({
          type: 'ok',
          text: `${court.name} đã có lịch sử trận nên được chuyển sang Đã ẩn (không xóa dữ liệu).`,
        });
      } else if (action === 'activate') {
        setNotice({ type: 'ok', text: `Đã mở lại ${court.name}.` });
      } else {
        const moved = res.moved_matches_count ?? 0;
        setNotice({
          type: 'ok',
          text:
            moved > 0
              ? `Đã tạm khóa ${court.name} và chuyển ${moved} trận chưa đánh ${reassignMode === 'redistribute' ? 'sang các sân trống' : 'về hàng chờ'}.`
              : `Đã tạm khóa ${court.name}.`,
        });
      }
      onCourtsChanged?.();
    } finally {
      setBusyKey(null);
    }
  };

  const handleRequestLock = (court: DynamicCourtItem, action: 'maintenance' | 'disable') => {
    const occ = getCourtOccupancyStatus(court, matches, subMatches, teamMap);
    if (occ.hasInProgress) {
      setNotice({
        type: 'err',
        text: `${court.name} đang có trận Đang đấu (${occ.occupiedLabel ?? ''}). Hãy chuyển trận sang sân khác trước khi tạm khóa.`,
      });
      return;
    }
    if (occ.pendingCount > 0 || action === 'maintenance') {
      setPendingPrompt({ court, pendingCount: occ.pendingCount, action });
      setShowOnLiveWhenMaint(action === 'maintenance');
      return;
    }
    void executeStatusChange({ court, action, reassignMode: 'queue' });
  };

  const handleQuickDecrement = () => {
    if (!lastRemovableActiveCourt) return;
    const occ = getCourtOccupancyStatus(lastRemovableActiveCourt, matches, subMatches, teamMap);
    if (occ.hasHistory) {
      void handleRequestLock(lastRemovableActiveCourt, 'disable');
    } else if (occ.pendingCount > 0) {
      setPendingPrompt({
        court: lastRemovableActiveCourt,
        pendingCount: occ.pendingCount,
        action: 'disable',
      });
    } else {
      void executeStatusChange({
        court: lastRemovableActiveCourt,
        action: 'delete',
        reassignMode: 'queue',
      });
    }
  };

  return (
    <Card data-testid="court-management-panel" className="border-slate-200 bg-white">
      <CardHeader className="pb-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2 text-[#0F3D2E]">
              <span>🏟️ Quản lý Sân thi đấu</span>
              <span
                data-testid="court-active-counter"
                className="rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 px-2.5 py-0.5 text-xs font-extrabold text-[#0F3D2E] tabular-nums"
              >
                Đang mở: {activeCount} / Tổng: {totalCount} sân
              </span>
            </CardTitle>
            <CardDescription className="mt-0.5">
              Thêm/bớt sân, đổi tên, tạm khóa sân mưa/hỏng giữa giải mà không mất lịch sử trận.
            </CardDescription>
          </div>

          {isAdmin && (
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5">
                <button
                  type="button"
                  data-testid="court-stepper-minus"
                  disabled={!lastRemovableActiveCourt || Boolean(busyKey) || activeCount <= 1}
                  onClick={handleQuickDecrement}
                  aria-label="Giảm 1 sân"
                  className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-white disabled:opacity-35"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="px-2 text-xs font-extrabold text-[#0F3D2E] tabular-nums">
                  {activeCount} sân
                </span>
                <button
                  type="button"
                  data-testid="court-stepper-plus"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleAddCourt(1)}
                  aria-label="Tăng 1 sân"
                  className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center text-[#0F3D2E] hover:bg-white disabled:opacity-35"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              <Button
                type="button"
                size="sm"
                data-testid="add-court-btn"
                disabled={Boolean(busyKey)}
                onClick={() => void handleAddCourt(1)}
                className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
              >
                {busyKey === 'add' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                ) : (
                  <Plus className="w-3.5 h-3.5 mr-1" />
                )}
                Thêm sân
              </Button>
            </div>
          )}
        </div>

        {isAdmin && onAutoScheduleOpenCourts && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              data-testid="reschedule-open-courts-btn"
              onClick={onAutoScheduleOpenCourts}
              className="min-h-[40px] px-3 rounded-xl border border-[#C9A227]/60 bg-amber-50 hover:bg-amber-100 text-xs font-extrabold text-amber-950 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#0F3D2E]" />
              <span>⚡ Tự động xếp lại sân trống ({activeCount} sân đang mở)</span>
            </button>
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-2.5">
        {notice && (
          <div
            data-testid="court-management-notice"
            className={`rounded-xl border px-3 py-2 text-xs font-bold ${
              notice.type === 'err'
                ? 'border-red-200 bg-red-50 text-[#C81E3A]'
                : 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
            }`}
          >
            {notice.text}
          </div>
        )}

        {pendingPrompt && (
          <div
            data-testid="court-lock-confirm-banner"
            className="rounded-2xl border-2 border-[#C9A227] bg-amber-50 p-3.5 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="text-xs font-extrabold text-amber-950">
                  {pendingPrompt.action === 'maintenance'
                    ? `⛔ Tạm khóa ${pendingPrompt.court.name} (Mưa / Hỏng)`
                    : `Ẩn ${pendingPrompt.court.name}`}
                </p>
                <p className="text-xs text-amber-900">
                  {pendingPrompt.pendingCount > 0
                    ? `Hiện có ${pendingPrompt.pendingCount} trận chưa đánh trên sân này. Bạn muốn xử lý thế nào?`
                    : 'Xác nhận tạm khóa sân này khỏi danh sách xếp lịch mới.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingPrompt(null)}
                className="p-1 text-amber-800 hover:text-amber-950"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pendingPrompt.action === 'maintenance' && (
              <div className="space-y-2">
                <input
                  type="text"
                  value={maintNote}
                  onChange={(e) => setMaintNote(e.target.value)}
                  placeholder="Lý do (tuỳ chọn: Sân ướt mưa / hỏng lưới)"
                  className="w-full min-h-[40px] rounded-xl border border-amber-200 bg-white px-3 text-base sm:text-xs text-slate-900"
                />
                <label className="flex items-center gap-2 text-xs font-semibold text-amber-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showOnLiveWhenMaint}
                    onChange={(e) => setShowOnLiveWhenMaint(e.target.checked)}
                    className="rounded border-amber-400"
                  />
                  <span>Hiện nhãn &quot;TẠM NGƯNG&quot; cho khán giả trên Live Portal</span>
                </label>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                data-testid="court-lock-confirm-queue"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  void executeStatusChange({
                    court: pendingPrompt.court,
                    action: pendingPrompt.action,
                    reassignMode: 'queue',
                    showOnLive: showOnLiveWhenMaint,
                    note: maintNote,
                  })
                }
                className="min-h-[40px] flex-1 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
              >
                {pendingPrompt.pendingCount > 0
                  ? `Chuyển ${pendingPrompt.pendingCount} trận về hàng chờ`
                  : 'Xác nhận tạm khóa'}
              </Button>
              {pendingPrompt.pendingCount > 0 && activeCount > 1 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="court-lock-confirm-redistribute"
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    void executeStatusChange({
                      court: pendingPrompt.court,
                      action: pendingPrompt.action,
                      reassignMode: 'redistribute',
                      showOnLive: showOnLiveWhenMaint,
                      note: maintNote,
                    })
                  }
                  className="min-h-[40px] flex-1 rounded-xl border-[#0F3D2E]/30 bg-white text-[#0F3D2E] text-xs font-bold"
                >
                  Tự phân bổ sang sân trống
                </Button>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {courts.map((court) => {
            const occ = getCourtOccupancyStatus(court, matches, subMatches, teamMap);
            const operational = isCourtOperational(court);
            const isEditing = editingCourtId === court.id;
            const isBusy = busyKey === `status:${court.id}` || busyKey === `rename:${court.id}`;

            return (
              <div
                key={court.id}
                data-testid={`court-row-${court.id}`}
                className={`rounded-2xl border p-3 space-y-2 transition ${
                  !operational
                    ? 'border-slate-200 bg-slate-50/90'
                    : occ.hasInProgress
                      ? 'border-emerald-300 bg-emerald-50/25'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  {isEditing ? (
                    <div className="flex items-center gap-1.5 flex-1 min-w-0">
                      <input
                        type="text"
                        value={editNameValue}
                        onChange={(e) => setEditNameValue(e.target.value)}
                        data-testid={`court-rename-input-${court.id}`}
                        className="min-h-[40px] flex-1 min-w-0 rounded-xl border border-[#0F3D2E] bg-white px-2.5 text-base sm:text-sm font-bold text-[#0F172A]"
                        autoFocus
                      />
                      <button
                        type="button"
                        data-testid={`court-rename-save-${court.id}`}
                        disabled={isBusy}
                        onClick={() => void handleSaveRename(court.id)}
                        className="min-w-[40px] min-h-[40px] rounded-xl bg-[#0F3D2E] text-white flex items-center justify-center shrink-0"
                        aria-label="Lưu tên sân"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingCourtId(null)}
                        className="min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 bg-white text-slate-600 flex items-center justify-center shrink-0"
                        aria-label="Hủy đổi tên"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-sm font-extrabold truncate ${
                              operational ? 'text-[#0F172A]' : 'text-slate-500 line-through'
                            }`}
                          >
                            {court.name}
                          </span>
                          <span className="text-[11px] font-bold text-slate-600 truncate">
                            {occ.badgeLabel}
                          </span>
                        </div>
                      </div>

                      {isAdmin && (
                        <button
                          type="button"
                          data-testid={`court-rename-btn-${court.id}`}
                          onClick={() => {
                            setEditingCourtId(court.id);
                            setEditNameValue(court.name);
                          }}
                          aria-label={`Đổi tên ${court.name}`}
                          className="min-w-[38px] min-h-[38px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600 shrink-0"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </>
                  )}
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {operational ? (
                      <button
                        type="button"
                        data-testid={`court-lock-btn-${court.id}`}
                        disabled={isBusy}
                        onClick={() => handleRequestLock(court, 'maintenance')}
                        className="min-h-[38px] px-2.5 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-[11px] font-bold text-amber-900 inline-flex items-center gap-1"
                      >
                        <Lock className="w-3 h-3" />
                        <span>Tạm khóa (Mưa/Hỏng)</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid={`court-unlock-btn-${court.id}`}
                        disabled={isBusy}
                        onClick={() =>
                          void executeStatusChange({ court, action: 'activate' })
                        }
                        className="min-h-[38px] px-2.5 rounded-xl border border-emerald-200 bg-[#ECFDF5] hover:bg-emerald-100 text-[11px] font-bold text-[#0F3D2E] inline-flex items-center gap-1"
                      >
                        <Unlock className="w-3 h-3" />
                        <span>Mở lại sân</span>
                      </button>
                    )}

                    {onOpenLivestream && operational && (
                      <button
                        type="button"
                        data-testid={`court-livestream-btn-${court.id}`}
                        onClick={() => onOpenLivestream(court.id)}
                        className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 ${
                          court.livestream_url
                            ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                            : 'border-slate-200 bg-white text-[#0F3D2E] hover:bg-slate-50'
                        }`}
                      >
                        <Video className="w-3 h-3" />
                        <span>{court.livestream_url ? 'Live / Overlay' : 'Live / OBS'}</span>
                      </button>
                    )}

                    {!occ.hasHistory && (
                      <button
                        type="button"
                        data-testid={`court-delete-btn-${court.id}`}
                        disabled={isBusy || activeCount <= 1}
                        onClick={() =>
                          void executeStatusChange({
                            court,
                            action: 'delete',
                            reassignMode: 'queue',
                          })
                        }
                        className="min-h-[38px] px-2.5 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-[11px] font-bold text-[#C81E3A] inline-flex items-center gap-1 disabled:opacity-35 ml-auto"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Xóa</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
