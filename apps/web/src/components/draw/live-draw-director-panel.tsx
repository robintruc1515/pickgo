'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Radio,
  Sparkles,
  CheckCircle2,
  Lock,
  Unlock,
  Copy,
  Check,
  Tv,
  RotateCcw,
  Users,
  AlertTriangle,
  Share2,
  Megaphone,
  Loader2,
  Shield,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { buildPublicAppUrl } from '@/lib/app-url';
import {
  preDrawFeasibilityCheck,
  getSkillTierLabelVi,
  type DrawMode,
  type PartnerDrawPlayer,
  type PartnerFixedPair,
  type RevealPace,
  type UnbalancedStrategy,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { publishClubPost } from '@/lib/social/club-post-share';
import { useLiveDrawRoom } from '@/hooks/use-live-draw-room';
import {
  normalizeDrawMode,
  normalizeRevealPace,
  type DrawExecuteResponse,
} from '@/lib/draw/types';
import {
  extractSafePartnerTeams,
  isGroupOrCeremonyDrawRecord,
  safeArray,
} from '@/lib/draw/safe-draw-snapshot';
import {
  SuperAdminDrawHistoryModal,
  type DrawHistoryItem,
} from '@/components/draw/super-admin-draw-history-modal';
import { DrawLobbySchedulePicker } from '@/components/draw/draw-lobby-schedule-picker';
import { formatScheduleZaloInviteLine } from '@/components/draw/draw-lobby-countdown';

export interface LiveDrawDirectorPanelProps {
  eventId: string;
  isAdmin: boolean;
  isPlatformAdmin?: boolean;
  onPublished?: () => void;
}

const MODE_OPTIONS: Array<{ value: DrawMode; label: string; desc: string }> = [
  { value: 'mixed_random', label: 'Đôi Nam – Nữ', desc: 'Ưu tiên ghép 1 Nam + 1 Nữ' },
  { value: 'open_random', label: 'Ngẫu nhiên 100%', desc: 'Bốc ngẫu nhiên mọi VĐV' },
  { value: 'balanced_tier', label: 'Cân trình', desc: '1 Nhóm trên + 1 Nhóm dưới' },
];

// STRICTLY 2 PACES ONLY — never add 13s or double near-miss mode
const PACE_OPTIONS: Array<{ value: RevealPace; label: string; sub: string }> = [
  {
    value: 'dramatic_9_5s',
    label: '🔥 Kịch tính (9.5s)',
    sub: 'Mặc định • 1 nhịp phanh sát tim',
  },
  {
    value: 'fast_5s',
    label: '⚡ Nhanh gọn (5s)',
    sub: 'Gấp giờ đánh • mở nhanh',
  },
];

const STRATEGY_OPTIONS: Array<{ value: UnbalancedStrategy; label: string }> = [
  { value: 'reserve', label: 'Cho phần dư vào Dự bị' },
  { value: 'same_gender_fallback', label: 'Ghép cùng giới phần dư' },
  { value: 'strict', label: 'Bắt buộc cân bằng 100%' },
];

export function LiveDrawDirectorPanel({
  eventId,
  isAdmin,
  isPlatformAdmin = false,
  onPublished,
}: LiveDrawDirectorPanelProps) {
  const {
    roomState,
    loading,
    onlineCount,
    onlinePlayerIds,
    clockOffsetMs,
    refreshRoomState,
    broadcastEvent,
  } = useLiveDrawRoom({
    eventId,
    role: 'director',
    enabled: Boolean(eventId),
  });

  const [drawMode, setDrawMode] = useState<DrawMode>('mixed_random');
  const [revealPace, setRevealPace] = useState<RevealPace>('dramatic_9_5s');
  const [unbalancedStrategy, setUnbalancedStrategy] = useState<UnbalancedStrategy>('reserve');
  const [fixedPairs, setFixedPairs] = useState<PartnerFixedPair[]>([]);
  const [pendingFirstId, setPendingFirstId] = useState<string | null>(null);
  const [showFixedPicker, setShowFixedPicker] = useState(false);

  const [busyAction, setBusyAction] = useState<'lobby' | 'spin' | 'publish' | 'feed' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'link' | 'zalo' | 'invite' | null>(null);
  const [scheduledStartAt, setScheduledStartAt] = useState<string | null>(null);

  // Redraw confirmation modal state
  const [redrawModalOpen, setRedrawModalOpen] = useState(false);
  const [redrawReason, setRedrawReason] = useState('');
  const [redrawError, setRedrawError] = useState<string | null>(null);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [drawHistoryItems, setDrawHistoryItems] = useState<DrawHistoryItem[]>([]);

  const refreshDrawHistory = useCallback(async () => {
    if (!isPlatformAdmin || !eventId) {
      setDrawHistoryItems([]);
      return;
    }
    try {
      const supabase = createClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data } = await (supabase as any).rpc('admin_inspect_draw_history_delete', {
        p_event_id: eventId,
      });
      const list = Array.isArray((data as { draws?: unknown } | null)?.draws)
        ? ((data as { draws: DrawHistoryItem[] }).draws)
        : [];
      setDrawHistoryItems(list);
    } catch {
      setDrawHistoryItems([]);
    }
  }, [eventId, isPlatformAdmin]);

  useEffect(() => {
    void refreshDrawHistory();
  }, [refreshDrawHistory]);

  const players = useMemo(() => safeArray(roomState?.players), [roomState?.players]);
  const activeDraw = roomState?.draw ?? null;
  const eventInfo = roomState?.event ?? null;

  // Effective fixed pairs: combine user-edited list or server snapshot if user hasn't edited yet
  const [hasEditedFixed, setHasEditedFixed] = useState(false);
  const effectiveFixedPairs = useMemo(() => {
    if (hasEditedFixed) return fixedPairs;
    return safeArray(roomState?.fixed_pairs);
  }, [hasEditedFixed, fixedPairs, roomState?.fixed_pairs]);

  const effectiveMode = useMemo(
    () => (activeDraw && !hasEditedFixed ? normalizeDrawMode(activeDraw.draw_mode) : drawMode),
    [activeDraw, drawMode, hasEditedFixed],
  );
  // Keep user-picked mode/pace in control once they interact
  const [userPickedConfig, setUserPickedConfig] = useState(false);
  const currentMode = userPickedConfig ? drawMode : effectiveMode;
  const currentPace = userPickedConfig
    ? revealPace
    : activeDraw
      ? normalizeRevealPace(activeDraw.reveal_pace)
      : revealPace;

  const enginePlayers: PartnerDrawPlayer[] = useMemo(
    () =>
      players.map((p) => ({
        id: p.player_id,
        userId: p.user_id,
        displayName: p.display_name,
        gender: p.gender ?? null,
        avatarUrl: p.avatar_url ?? null,
        skillTier: p.skill_tier ?? 'intermediate',
        pvnaRating: p.pvna_rating ?? null,
        activeFrameKey: p.active_frame_key ?? null,
      })),
    [players],
  );

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.player_id, p])),
    [players],
  );

  const lockedPlayerIds = useMemo(() => {
    const s = new Set<string>();
    for (const fp of effectiveFixedPairs) {
      s.add(fp.playerAId);
      s.add(fp.playerBId);
    }
    return s;
  }, [effectiveFixedPairs]);

  const genderStats = useMemo(() => {
    let male = 0;
    let female = 0;
    let other = 0;
    for (const p of players) {
      if (lockedPlayerIds.has(p.player_id)) continue;
      if (p.gender === 'male') male += 1;
      else if (p.gender === 'female') female += 1;
      else other += 1;
    }
    return { male, female, other };
  }, [players, lockedPlayerIds]);

  const feasibility = useMemo(
    () =>
      preDrawFeasibilityCheck({
        players: enginePlayers,
        fixedPairs: effectiveFixedPairs,
        mode: currentMode,
        unbalancedStrategy,
        enforceBlacklist: false,
      }),
    [enginePlayers, effectiveFixedPairs, currentMode, unbalancedStrategy],
  );

  const hasPriorReveal =
    activeDraw !== null &&
    !isGroupOrCeremonyDrawRecord(activeDraw) &&
    (activeDraw.reveal_status === 'revealing' || activeDraw.reveal_status === 'published');
  const committedTeams = useMemo(
    () =>
      isGroupOrCeremonyDrawRecord(activeDraw)
        ? []
        : extractSafePartnerTeams(activeDraw?.snapshot),
    [activeDraw],
  );
  const reservePlayers = useMemo(
    () => safeArray(activeDraw?.reserve_players),
    [activeDraw?.reserve_players],
  );

  if (!isAdmin && !isPlatformAdmin) return null;
  const liveRoomPath = eventInfo?.tournament_slug
    ? `/live/${eventInfo.tournament_slug}?draw=1`
    : '';
  const tvRoomPath = eventInfo?.tournament_slug
    ? `/live/${eventInfo.tournament_slug}?draw=1&view=draw-tv`
    : '';

  const handleToggleFixedPlayer = (playerId: string) => {
    if (lockedPlayerIds.has(playerId)) return;
    if (!pendingFirstId) {
      setPendingFirstId(playerId);
      return;
    }
    if (pendingFirstId === playerId) {
      setPendingFirstId(null);
      return;
    }
    setHasEditedFixed(true);
    setFixedPairs([...effectiveFixedPairs, { playerAId: pendingFirstId, playerBId: playerId }]);
    setPendingFirstId(null);
  };

  const handleRemoveFixedPair = (index: number) => {
    setHasEditedFixed(true);
    setFixedPairs(effectiveFixedPairs.filter((_, i) => i !== index));
  };

  const handleOpenLobby = async () => {
    setBusyAction('lobby');
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const supabase = createClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('open_event_draw_lobby', {
        p_event_id: eventId,
        p_draw_mode: currentMode,
        p_reveal_pace: currentPace,
        p_fixed_pairs: effectiveFixedPairs,
        p_scheduled_start_at: scheduledStartAt,
      });

      if (error) {
        setErrorMessage(error.message || 'Không thể mở phòng chờ bốc thăm.');
        return;
      }

      await broadcastEvent('lobby_opened', {
        draw_id: data?.id,
        version: data?.version ?? 1,
        reveal_pace: currentPace,
        scheduled_start_at: scheduledStartAt,
      });

      // Fire non-blocking lobby push notification
      void fetch(`/api/tournaments/${eventId}/draw/notify-lobby`, {
        method: 'POST',
      }).catch(() => {});

      await refreshRoomState();
      await refreshDrawHistory();
      setStatusMessage(
        'Đã mở Phòng Chờ Bốc Thăm & gửi thông báo đến các VĐV! Nhắc mọi người mở điện thoại và bấm "Sẵn sàng & Bật âm thanh".',
      );
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Lỗi mở phòng chờ.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateLiveSchedule = async (nextIso: string | null) => {
    setErrorMessage(null);
    const supabase = createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('update_draw_lobby_schedule', {
      p_event_id: eventId,
      p_scheduled_start_at: nextIso,
      p_draw_scope: 'partner_draw',
    });
    if (error) {
      setErrorMessage(error.message || 'Không thể cập nhật giờ bốc thăm.');
      return;
    }
    const serverNow = (data as { server_now?: string } | null)?.server_now;
    await broadcastEvent('draw_schedule_updated', {
      draw_id: activeDraw?.id ?? null,
      scheduled_start_at: nextIso,
      server_now: serverNow,
    });
    await refreshRoomState();
    setStatusMessage(
      nextIso
        ? '⏰ Đã cập nhật giờ đếm ngược phòng chờ lên toàn bộ điện thoại VĐV & TV!'
        : 'Đã xóa hẹn giờ đếm ngược phòng chờ.',
    );
  };

  const executeSpinNow = async (reasonForRedraw?: string) => {
    setBusyAction('spin');
    setErrorMessage(null);
    setStatusMessage(null);
    setRedrawError(null);
    try {
      const res = await fetch(`/api/tournaments/${eventId}/draw/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          drawMode: currentMode,
          revealPace: currentPace,
          unbalancedStrategy,
          fixedPairs: effectiveFixedPairs,
          redrawReason: reasonForRedraw ?? null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as Partial<DrawExecuteResponse> & {
        error?: string;
      };

      if (!res.ok || !json.ok || !json.draw) {
        const msg = json.error || 'Không thể thực hiện quay bốc thăm.';
        if (redrawModalOpen) {
          setRedrawError(msg);
        } else {
          setErrorMessage(msg);
        }
        return;
      }

      // Broadcast synchronized start trigger to all player phones & TV screens immediately
      await broadcastEvent('draw_started', {
        draw_id: json.draw.id,
        version: json.draw.version,
        reveal_pace: json.draw.reveal_pace,
        reveal_started_at: json.draw.reveal_started_at,
        rng_seed: json.draw.rng_seed,
      });

      setRedrawModalOpen(false);
      setRedrawReason('');
      await refreshRoomState();
      await refreshDrawHistory();
      setStatusMessage(
        `🎯 Đã phát lệnh quay đồng bộ (${currentPace === 'dramatic_9_5s' ? '9.5s kịch tính' : '5s nhanh gọn'}) — Lần quay #${json.draw.version} • Seed: ${json.draw.rng_seed}`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối khi bốc thăm.';
      if (redrawModalOpen) setRedrawError(msg);
      else setErrorMessage(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleClickSpinButton = () => {
    if (hasPriorReveal) {
      setRedrawError(null);
      setRedrawModalOpen(true);
      return;
    }
    void executeSpinNow();
  };

  const handleConfirmRedraw = () => {
    const trimmed = redrawReason.trim();
    if (!isPlatformAdmin && trimmed.length < 5) {
      setRedrawError('Bắt buộc nhập lý do tối thiểu 5 ký tự (VD: VĐV Nam báo nghỉ đột xuất).');
      return;
    }
    void executeSpinNow(trimmed || undefined);
  };

  const handlePublishTeams = async () => {
    if (!activeDraw?.id) return;
    setBusyAction('publish');
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const supabase = createClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('publish_live_draw_teams', {
        p_event_id: eventId,
        p_draw_id: activeDraw.id,
      });
      if (error) {
        setErrorMessage(error.message || 'Không thể chốt danh sách cặp.');
        return;
      }

      await broadcastEvent('draw_published', {
        draw_id: activeDraw.id,
        version: activeDraw.version,
        teams_count: data?.teams_count ?? committedTeams.length,
      });

      await refreshRoomState();
      onPublished?.();
      setStatusMessage(
        `✅ Đã chốt & công bố ${data?.teams_count ?? committedTeams.length} cặp đôi vào hệ thống thi đấu! Bây giờ BTC có thể bấm tạo lịch vòng tròn / nhánh đấu.`,
      );
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Lỗi công bố kết quả.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyLobbyInviteZalo = async () => {
    if (!liveRoomPath || typeof window === 'undefined') return;
    const fullUrl = buildPublicAppUrl(liveRoomPath);
    const activeSched =
      activeDraw?.reveal_status === 'lobby'
        ? (activeDraw.scheduled_start_at ?? null)
        : scheduledStartAt;
    const lines = [
      `🎯 MỜI VÀO PHÒNG CHỜ BỐC THĂM PARTNER — ${eventInfo?.tournament_name ?? 'PickGo'}`,
      `Nội dung: ${eventInfo?.event_name ?? ''}`,
    ];
    const schedLine = formatScheduleZaloInviteLine(activeSched);
    if (schedLine) {
      lines.push(schedLine);
    }
    lines.push(`📲 Vào phòng chờ & bật âm thanh ngay: ${fullUrl}`);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedKey('invite');
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyRoomLink = async () => {
    if (!liveRoomPath || typeof window === 'undefined') return;
    const fullUrl = buildPublicAppUrl(liveRoomPath);
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedKey('link');
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const buildZaloSummaryText = () => {
    const lines = [
      `🎲 KẾT QUẢ BỐC THĂM PARTNER — ${eventInfo?.tournament_name ?? 'PickGo'}`,
      `Nội dung: ${eventInfo?.event_name ?? ''}`,
      `Lần quay #${activeDraw?.version ?? 1} • Seed minh bạch: ${activeDraw?.rng_seed ?? ''}`,
      '────────────────',
      ...committedTeams.map(
        (t) =>
          `${t.isFixedPair ? '🔒' : '🏓'} Cặp #${t.teamNumber}: ${t.playerA?.displayName ?? 'VĐV A'} × ${t.playerB?.displayName ?? 'VĐV B'}${t.isFixedPair ? ' (Cố định)' : ''}`,
      ),
    ];
    if (reservePlayers.length > 0) {
      lines.push(
        `⏳ Dự bị: ${reservePlayers.map((r) => r?.displayName).filter(Boolean).join(', ')}`,
      );
    }
    if (liveRoomPath) {
      lines.push(`📲 Xem thẻ cặp & tải ảnh 9:16: ${buildPublicAppUrl(liveRoomPath)}`);
    }
    return lines.join('\n');
  };

  const handleCopyZaloList = async () => {
    try {
      await navigator.clipboard.writeText(buildZaloSummaryText());
      setCopiedKey('zalo');
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handlePostToClubFeed = async () => {
    if (!eventInfo?.club_id || committedTeams.length === 0) return;
    setBusyAction('feed');
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const supabase = createClient();
      const content = buildZaloSummaryText();
      const res = await publishClubPost(supabase, {
        clubId: eventInfo.club_id,
        tournamentId: eventInfo.tournament_id,
        postType: 'announcement',
        visibility: 'club_only',
        title: `Kết quả bốc thăm ghép cặp — ${eventInfo.event_name}`,
        content,
        metadata: {
          share_kind: 'partner_draw',
          event_id: eventId,
          team_count: committedTeams.length,
        },
      });

      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setStatusMessage('📣 Đã đăng danh sách cặp đôi chính thức lên Tường CLB!');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Lỗi khi đăng lên Tường CLB.');
    } finally {
      setBusyAction(null);
    }
  };

  const statusBadge = (() => {
    switch (activeDraw?.reveal_status) {
      case 'lobby':
        return { label: 'Phòng chờ đang mở', cls: 'bg-amber-100 text-amber-900 border-amber-300' };
      case 'revealing':
        return { label: 'Đang quay / Đã chốt kết quả', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' };
      case 'published':
        return { label: 'Đã công bố chính thức', cls: 'bg-[#0F3D2E] text-[#FDE68A] border-[#C9A227]' };
      default:
        return { label: 'Chưa mở phòng quay', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
    }
  })();

  return (
    <div className="overflow-hidden rounded-2xl border border-[#0F3D2E]/20 bg-white shadow-sm">
      {/* Nordic Pine Header */}
      <div className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C9A227]/20 text-[#FDE68A]">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold tracking-tight text-white sm:text-base">
                Live Partner Draw — Bốc Thăm Đồng Bộ Trên Điện Thoại
              </h3>
              <p className="text-xs text-emerald-100/85">
                {players.length} VĐV đủ điều kiện • Server chốt 100% minh bạch
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isPlatformAdmin && (
              <button
                type="button"
                data-testid="super-admin-partner-draw-history-btn"
                onClick={() => setHistoryModalOpen(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#C9A227]/60 bg-black/25 px-3 py-1 text-[11px] font-extrabold text-[#FDE68A] hover:bg-black/40"
              >
                <Shield className="h-3.5 w-3.5 text-[#C9A227]" />
                <span>Dọn lịch sử quay</span>
              </button>
            )}
            <span className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${statusBadge.cls}`}>
              {statusBadge.label}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/25 px-2.5 py-1 text-[11px] font-bold text-emerald-200">
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
              {onlineCount} thiết bị ({onlinePlayerIds.length} VĐV)
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-4 p-4">
        {loading && players.length === 0 ? (
          <div className="flex items-center justify-center py-6 text-sm text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Đang tải danh sách VĐV phòng bốc thăm...
          </div>
        ) : (
          <>
            {/* Quick Room Links */}
            {liveRoomPath && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 p-2.5">
                <span className="text-xs font-semibold text-slate-600">Đường dẫn trực tiếp:</span>
                <button
                  type="button"
                  onClick={handleCopyRoomLink}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-50"
                >
                  {copiedKey === 'link' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Đã chép link phòng
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy link cho VĐV
                    </>
                  )}
                </button>
                <a
                  href={tvRoomPath}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#0F3D2E]/20 bg-[#ECFDF5] px-3 py-1.5 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-100"
                >
                  <Tv className="h-3.5 w-3.5" />
                  Mở màn hình TV / Máy chiếu
                </a>
                <button
                  type="button"
                  data-testid="copy-partner-lobby-zalo-btn"
                  onClick={handleCopyLobbyInviteZalo}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  {copiedKey === 'invite' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Đã chép mời Zalo
                    </>
                  ) : (
                    <>
                      <Share2 className="h-3.5 w-3.5" />
                      Copy mời phòng chờ Zalo
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Mode Selector */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                1. Chế độ ghép cặp
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {MODE_OPTIONS.map((opt) => {
                  const active = currentMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setUserPickedConfig(true);
                        setDrawMode(opt.value);
                      }}
                      className={`min-h-[48px] rounded-xl border px-3 py-2.5 text-left transition ${
                        active
                          ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-xs font-extrabold">{opt.label}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>

              {/* Unbalanced gender strategy when mixed_random */}
              {currentMode === 'mixed_random' && genderStats.male !== genderStats.female && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                  <p className="text-xs font-bold text-amber-900">
                    Đang chênh lệch giới tính ({genderStats.male} Nam / {genderStats.female} Nữ chưa khóa). Chọn cách xử lý phần dư:
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {STRATEGY_OPTIONS.map((st) => (
                      <button
                        key={st.value}
                        type="button"
                        onClick={() => setUnbalancedStrategy(st.value)}
                        className={`min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                          unbalancedStrategy === st.value
                            ? 'border-amber-700 bg-amber-700 text-white'
                            : 'border-amber-300 bg-white text-amber-900'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Pace Segmented Control — STRICTLY 2 OPTIONS ONLY (9.5s default & 5s fast) */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                2. Nhịp độ vòng quay đồng bộ
              </label>
              <div
                className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1.5"
                role="radiogroup"
                aria-label="Chọn nhịp độ quay"
              >
                {PACE_OPTIONS.map((opt) => {
                  const active = currentPace === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-pace={opt.value}
                      onClick={() => {
                        setUserPickedConfig(true);
                        setRevealPace(opt.value);
                      }}
                      className={`min-h-[50px] rounded-lg px-3 py-2 text-left transition ${
                        active
                          ? 'bg-[#0F3D2E] text-white shadow-sm'
                          : 'bg-transparent text-slate-700 hover:bg-white/70'
                      }`}
                    >
                      <p className="text-xs font-extrabold sm:text-sm">{opt.label}</p>
                      <p
                        className={`mt-0.5 text-[11px] ${
                          active ? 'text-[#FDE68A]' : 'text-slate-500'
                        }`}
                      >
                        {opt.sub}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2-Tap Fixed Pair Locker */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-[#0F3D2E]" />
                  <span className="text-xs font-extrabold text-slate-800">
                    Cặp cố định đã khóa ({effectiveFixedPairs.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowFixedPicker((v) => !v);
                    setPendingFirstId(null);
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-50"
                >
                  {showFixedPicker ? 'Thu gọn' : '+ Khóa cặp 2 chạm'}
                </button>
              </div>

              {effectiveFixedPairs.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {effectiveFixedPairs.map((fp, idx) => {
                    const pA = playerMap.get(fp.playerAId);
                    const pB = playerMap.get(fp.playerBId);
                    return (
                      <span
                        key={`${fp.playerAId}-${fp.playerBId}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/60 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-950"
                      >
                        🔒 {pA?.display_name ?? 'VĐV 1'} × {pB?.display_name ?? 'VĐV 2'}
                        <button
                          type="button"
                          onClick={() => handleRemoveFixedPair(idx)}
                          className="ml-0.5 rounded-full p-0.5 text-amber-800 hover:bg-amber-200"
                          aria-label="Mở khóa cặp"
                        >
                          <Unlock className="h-3 w-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}

              {showFixedPicker && (
                <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                  <p className="text-[11px] font-medium text-slate-600">
                    {pendingFirstId
                      ? `Chạm 1 VĐV nữa để khóa cố định cùng "${playerMap.get(pendingFirstId)?.display_name}":`
                      : 'Chạm VĐV thứ 1, sau đó chạm VĐV thứ 2 để khóa cặp cố định (họ sẽ nhận khiên 🔒 và không chạy vòng quay ảo):'}
                  </p>
                  <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
                    {players.map((p) => {
                      const isLocked = lockedPlayerIds.has(p.player_id);
                      const isPending = pendingFirstId === p.player_id;
                      return (
                        <button
                          key={p.player_id}
                          type="button"
                          disabled={isLocked}
                          onClick={() => handleToggleFixedPlayer(p.player_id)}
                          className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                            isLocked
                              ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through'
                              : isPending
                                ? 'border-[#C9A227] bg-amber-100 text-amber-950 ring-2 ring-[#C9A227]/50'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F3D2E] hover:bg-emerald-50'
                          }`}
                        >
                          {p.display_name}{' '}
                          <span className="text-[10px] opacity-70">
                            ({p.gender === 'female' ? 'Nữ' : p.gender === 'male' ? 'Nam' : '—'})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Live Pre-Draw Feasibility Check */}
            {!feasibility.feasible && players.length > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{feasibility.reason || 'Cấu hình hiện tại chưa thể ghép cặp hợp lệ.'}</span>
              </div>
            )}

            {/* Optional Scheduled Countdown Picker for Draw Lobby */}
            <DrawLobbySchedulePicker
              scheduledStartAt={scheduledStartAt}
              onChangeDraft={setScheduledStartAt}
              isLobbyOpen={activeDraw?.reveal_status === 'lobby'}
              liveScheduledStartAt={activeDraw?.scheduled_start_at ?? null}
              clockOffsetMs={clockOffsetMs}
              busy={busyAction !== null}
              onUpdateLiveSchedule={handleUpdateLiveSchedule}
            />

            {/* 3 Primary Director Buttons (48px mobile tap targets) */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <button
                type="button"
                disabled={busyAction !== null || players.length < 2}
                onClick={handleOpenLobby}
                className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl border border-[#0F3D2E] bg-[#0F3D2E] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-[#165B43] disabled:opacity-50"
              >
                {busyAction === 'lobby' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Radio className="h-4 w-4 text-[#FDE68A]" />
                )}
                1. Mở Phòng Chờ Bốc Thăm
              </button>

              <button
                type="button"
                disabled={busyAction !== null || !feasibility.feasible || players.length < 2}
                onClick={handleClickSpinButton}
                className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#C9A227] to-[#E2BC42] px-4 py-2.5 text-xs font-black text-[#071D15] shadow-md hover:brightness-105 disabled:opacity-50"
              >
                {busyAction === 'spin' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : hasPriorReveal ? (
                  <RotateCcw className="h-4 w-4" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {hasPriorReveal ? '2. Bốc Thăm Lại (Re-draw)' : '2. QUAY CHỌN PARTNER NGAY'}
              </button>

              <button
                type="button"
                disabled={
                  busyAction !== null ||
                  !activeDraw?.id ||
                  committedTeams.length === 0
                }
                onClick={handlePublishTeams}
                className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl border border-emerald-700 bg-emerald-700 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-50"
              >
                {busyAction === 'publish' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {activeDraw?.reveal_status === 'published'
                  ? '3. Đã Công Bố (Đồng bộ lại)'
                  : '3. Chốt & Công bố Bảng Cặp'}
              </button>
            </div>

            {/* Feedback & Error Alerts */}
            {statusMessage && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900">
                {statusMessage}
              </div>
            )}
            {errorMessage && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
                {errorMessage}
              </div>
            )}

            {/* Super Admin Draw History List (NEVER rendered for non-platform admins) */}
            {isPlatformAdmin && drawHistoryItems.length > 0 && (
              <div
                data-testid="super-admin-partner-draw-history-box"
                className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#0F3D2E]">
                    🛡️ Lịch sử các lượt bốc thăm ({drawHistoryItems.length} lượt)
                  </span>
                  <button
                    type="button"
                    data-testid="super-admin-clear-partner-history-inline-btn"
                    onClick={() => setHistoryModalOpen(true)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 text-[11px] font-extrabold text-[#C81E3A] hover:bg-red-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Dọn sạch về Lần #1
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {drawHistoryItems.map((item) => (
                    <div
                      key={item.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 pl-2.5 pr-1 py-1 text-[11px]"
                    >
                      <span className="font-extrabold text-[#0F3D2E] tabular-nums">
                        Lần #{item.version_number}
                      </span>
                      <span
                        className={
                          item.is_active
                            ? 'rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-[#0F3D2E]'
                            : 'rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600'
                        }
                      >
                        {item.is_active ? 'Đang dùng' : 'Bản cũ'}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {item.rng_seed}
                      </span>
                      <button
                        type="button"
                        aria-label={`Xóa Lần #${item.version_number}`}
                        onClick={() => setHistoryModalOpen(true)}
                        className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md text-[#C81E3A] hover:bg-red-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Committed Draw Preview & Zalo / Feed Distribution */}
            {activeDraw && committedTeams.length > 0 && (
              <div className="space-y-3 rounded-2xl border border-[#0F3D2E]/15 bg-[#F8FAFC] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-[#0F3D2E]">
                      Kết quả Lần quay #{activeDraw.version} ({committedTeams.length} cặp)
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 font-mono text-[11px] text-slate-500">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                      Seed: {activeDraw.rng_seed}
                      {activeDraw.redraw_reason ? ` • Lý do: ${activeDraw.redraw_reason}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={handleCopyZaloList}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      {copiedKey === 'zalo' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Đã chép gửi Zalo
                        </>
                      ) : (
                        <>
                          <Share2 className="h-3.5 w-3.5" />
                          Copy gửi Zalo
                        </>
                      )}
                    </button>

                    {eventInfo?.club_id && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={handlePostToClubFeed}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#0F3D2E]/20 bg-[#ECFDF5] px-2.5 py-1.5 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-100 disabled:opacity-50"
                      >
                        {busyAction === 'feed' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Megaphone className="h-3.5 w-3.5" />
                        )}
                        Đăng lên Tường CLB
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {committedTeams.map((team, idx) => (
                    <div
                      key={`${team.teamNumber}-${team.playerA?.id ?? idx}-${team.playerB?.id ?? idx}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-[#0F3D2E] px-1.5 py-0.5 text-[10px] font-extrabold text-[#FDE68A]">
                            #{team.teamNumber}
                          </span>
                          <p className="truncate text-xs font-extrabold text-slate-900">
                            {team.playerA?.displayName ?? 'VĐV A'} × {team.playerB?.displayName ?? 'VĐV B'}
                          </p>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {getSkillTierLabelVi(team.playerA?.skillTier)} •{' '}
                          {getSkillTierLabelVi(team.playerB?.skillTier)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          team.isFixedPair
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {team.isFixedPair ? '🔒 Cố định' : team.tag}
                      </span>
                    </div>
                  ))}
                </div>

                {reservePlayers.length > 0 && (
                  <div className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <Users className="h-4 w-4 shrink-0 text-amber-700" />
                    <span>
                      <strong>Danh sách dự bị:</strong>{' '}
                      {reservePlayers.map((r) => r?.displayName).filter(Boolean).join(', ')}
                    </span>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Mandatory Redraw Reason Modal */}
      {redrawModalOpen && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận bốc thăm lại"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-base font-extrabold text-[#0F3D2E]">
                  Xác nhận Bốc Thăm Lại (Lần #{(activeDraw?.version ?? 1) + 1})
                </h4>
                <p className="mt-1 text-xs text-slate-600">
                  {isPlatformAdmin
                    ? 'Super Admin có thể để trống lý do (hệ thống tự ghi "Super Admin bốc thăm lại" vào Nhật ký BTC).'
                    : 'Để đảm bảo minh bạch, mọi lần quay lại đều tăng phiên bản và ghi lưu vào Nhật ký BTC.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRedrawModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
                aria-label="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-2">
              <label
                htmlFor="pickgo-redraw-reason"
                className="block text-xs font-bold text-slate-700"
              >
                {isPlatformAdmin ? (
                  'Lý do bốc thăm lại (tùy chọn với Super Admin)'
                ) : (
                  <>
                    Lý do bốc thăm lại <span className="text-red-600">*</span>
                  </>
                )}
              </label>
              <textarea
                id="pickgo-redraw-reason"
                rows={3}
                value={redrawReason}
                onChange={(e) => {
                  setRedrawReason(e.target.value);
                  if (redrawError) setRedrawError(null);
                }}
                placeholder={
                  isPlatformAdmin
                    ? 'Lý do bốc thăm lại (tùy chọn với Super Admin)'
                    : 'VD: VĐV Nguyễn Văn A chấn thương báo nghỉ đột xuất, bổ sung VĐV thay thế...'
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base text-slate-900 focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
              />
              {redrawError && (
                <p className="text-xs font-semibold text-red-600">{redrawError}</p>
              )}
            </div>

            <div className="mt-4 flex gap-2.5">
              <button
                type="button"
                onClick={() => setRedrawModalOpen(false)}
                className="min-h-[46px] flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyAction === 'spin'}
                onClick={handleConfirmRedraw}
                className="flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-4 py-2 text-xs font-extrabold text-[#071D15] shadow-sm hover:brightness-105 disabled:opacity-50"
              >
                {busyAction === 'spin' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RotateCcw className="h-4 w-4" />
                )}
                Quay lại ngay ({currentPace === 'dramatic_9_5s' ? '9.5s' : '5s'})
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Super Admin Draw History Deletion Modal (NEVER rendered for non-platform admins) */}
      {isPlatformAdmin && (
        <SuperAdminDrawHistoryModal
          open={historyModalOpen}
          onClose={() => setHistoryModalOpen(false)}
          eventId={eventId}
          tournamentId={eventInfo?.tournament_id ?? null}
          tournamentName={eventInfo?.tournament_name ?? null}
          onDeleted={(res) => {
            setStatusMessage(
              res.remaining_draws_count === 0
                ? `Đã xóa ${res.deleted_count} lượt bốc thăm — Nội dung sẵn sàng cho Lần quay #1`
                : `Đã xóa ${res.deleted_count} lượt bốc thăm (còn ${res.remaining_draws_count} lượt).`,
            );
            void refreshRoomState();
            void refreshDrawHistory();
            onPublished?.();
          }}
        />
      )}
    </div>
  );
}
