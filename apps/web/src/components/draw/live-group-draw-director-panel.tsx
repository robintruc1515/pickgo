'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Copy,
  Loader2,
  Monitor,
  Play,
  RefreshCw,
  Send,
  Shield,
  Sparkles,
  Star,
  Trash2,
  Users,
} from 'lucide-react';
import {
  buildCeremonyScheduleConfig,
  CEREMONY_DURATION_PRESETS,
  getRecommendedCeremonyDuration,
  parseTeamBattleConfig,
  type CeremonyDurationPreset,
  type CeremonyOrderMode,
  type CeremonyState,
  type GroupDrawRevealPace,
  type GroupDrawRule,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { publishClubPost } from '@/lib/social/club-post-share';
import { useLiveGroupDrawRoom } from '@/hooks/use-live-group-draw-room';
import { useAutoStartCountdownTrigger } from '@/hooks/use-auto-start-countdown-trigger';
import type { GroupDrawResultSnapshot } from '@/lib/draw/group-draw-types';
import {
  extractSafeGroupDrawSnapshot,
  safeArray,
} from '@/lib/draw/safe-draw-snapshot';
import { LiveGroupDrawRoomOverlay } from '@/components/draw/live-group-draw-room-overlay';
import { SuperAdminPresetDrawModal } from '@/components/draw/super-admin-preset-draw-modal';
import {
  SuperAdminDrawHistoryModal,
  type DrawHistoryItem,
} from '@/components/draw/super-admin-draw-history-modal';
import { DrawLobbySchedulePicker } from '@/components/draw/draw-lobby-schedule-picker';
import { formatScheduleZaloInviteLine } from '@/components/draw/draw-lobby-countdown';
import { buildPublicAppUrl } from '@/lib/app-url';

export interface LiveGroupDrawDirectorPanelProps {
  eventId: string;
  format: string;
  tournamentId: string;
  clubId: string | null;
  isAdmin: boolean;
  isPlatformAdmin?: boolean;
  teamPvnaRatings?: Record<string, number>;
  onPublished?: () => void;
}

export function LiveGroupDrawDirectorPanel({
  eventId,
  format,
  tournamentId,
  clubId,
  isAdmin,
  isPlatformAdmin = false,
  teamPvnaRatings,
  onPublished,
}: LiveGroupDrawDirectorPanelProps) {
  const supabase = createClient();
  const {
    state,
    onlineCount,
    clockOffsetMs,
    reactions,
    autoStartError,
    clearAutoStartError,
    shouldReplayActiveDraw,
    refreshState,
    sendBroadcast,
    sendReaction,
    markDrawSeen,
  } = useLiveGroupDrawRoom({
    eventId,
    role: 'director',
    enabled:
      format === 'rr_to_ko' || format === 'round_robin_knockout' || format === 'knockout',
  });

  const [rule, setRule] = useState<GroupDrawRule>('pot_seeding');
  const [groupCount, setGroupCount] = useState<number>(state?.event.group_count || 2);
  const [advancePerGroup, setAdvancePerGroup] = useState<number>(state?.event.advancing_per_group || 2);
  const [hasThirdPlace, setHasThirdPlace] = useState<boolean>(true);
  const [revealPace, setRevealPace] = useState<GroupDrawRevealPace>('dramatic_9_5s');
  const [ceremonyDurationSeconds, setCeremonyDurationSeconds] = useState<CeremonyDurationPreset>(600);
  const [ceremonyOrderMode, setCeremonyOrderMode] = useState<CeremonyOrderMode>('random_pot');
  const [ceremonyOverlayOpen, setCeremonyOverlayOpen] = useState<boolean>(false);
  const [seededIds, setSeededIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'lobby' | 'spin' | 'publish' | 'feed' | 'courts' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [redrawModalOpen, setRedrawModalOpen] = useState(false);
  const [redrawReason, setRedrawReason] = useState('');
  const [previewSnapshot, setPreviewSnapshot] = useState<GroupDrawResultSnapshot | null>(null);
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [presetArmed, setPresetArmed] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [drawHistoryItems, setDrawHistoryItems] = useState<DrawHistoryItem[]>([]);
  const [scheduledStartAt, setScheduledStartAt] = useState<string | null>(null);
  const [autoStartOnCountdown, setAutoStartOnCountdown] = useState<boolean>(false);
  const [autoStartRedrawReason, setAutoStartRedrawReason] = useState<string>('');
  const [serverRedrawReasonRequired, setServerRedrawReasonRequired] = useState<boolean>(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const isGroupFormat = format === 'rr_to_ko' || format === 'round_robin_knockout';

  const refreshDrawHistory = useCallback(async () => {
    if (!isPlatformAdmin || !eventId) {
      setDrawHistoryItems([]);
      return;
    }
    try {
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
  }, [eventId, isPlatformAdmin, supabase]);

  useEffect(() => {
    void refreshDrawHistory();
  }, [refreshDrawHistory]);

  const refreshPresetStatus = useCallback(async () => {
    if (!isPlatformAdmin || !isGroupFormat || !eventId) {
      setPresetArmed(false);
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data } = await (supabase as any).rpc('admin_get_event_draw_preset', {
        p_event_id: eventId,
      });
      const status = (data as { preset?: { status?: string } | null } | null)?.preset?.status;
      setPresetArmed(status === 'armed');
    } catch {
      setPresetArmed(false);
    }
  }, [eventId, isGroupFormat, isPlatformAdmin, supabase]);

  useEffect(() => {
    void refreshPresetStatus();
  }, [refreshPresetStatus]);

  const teams = useMemo(() => safeArray(state?.teams), [state?.teams]);
  const activeDraw = state?.active_draw ?? null;
  const isLobbyOpen = activeDraw?.reveal_status === 'lobby';
  const effectiveScheduleIso = isLobbyOpen
    ? (activeDraw?.scheduled_start_at ?? null)
    : scheduledStartAt;

  useEffect(() => {
    if (isLobbyOpen) {
      setAutoStartOnCountdown(Boolean(activeDraw?.auto_start_on_countdown));
    }
  }, [isLobbyOpen, activeDraw?.auto_start_on_countdown]);

  useEffect(() => {
    if (activeDraw?.reveal_status === 'revealing') {
      void refreshPresetStatus();
      void refreshDrawHistory();
    }
  }, [activeDraw?.id, activeDraw?.reveal_status, refreshDrawHistory, refreshPresetStatus]);

  useEffect(() => {
    if (autoStartError) {
      setErr(autoStartError);
    }
  }, [autoStartError]);

  useAutoStartCountdownTrigger({
    eventId: (isAdmin || isPlatformAdmin) && (format === 'rr_to_ko' || format === 'round_robin_knockout' || format === 'knockout') ? eventId : null,
    drawId: activeDraw?.id,
    revealStatus: activeDraw?.reveal_status,
    scheduledStartAt: activeDraw?.scheduled_start_at,
    autoStartOnCountdown: Boolean(activeDraw?.auto_start_on_countdown),
    clockOffsetMs,
    isPriorityClient: true,
    onRefreshState: refreshState,
  });
  const effectiveSnapshot = useMemo(
    () => extractSafeGroupDrawSnapshot(previewSnapshot ?? activeDraw?.result_snapshot),
    [previewSnapshot, activeDraw?.result_snapshot],
  );
  const tbConfig = useMemo(
    () => parseTeamBattleConfig(state?.event.team_battle_config),
    [state?.event.team_battle_config],
  );
  const isTeamBattle = Boolean(tbConfig?.enabled);
  const requiredRosterSize = isTeamBattle ? (tbConfig?.roster_size ?? 4) : 2;

  useEffect(() => {
    if (state?.event.group_count && state.event.group_count >= 2) {
      setGroupCount(state.event.group_count);
    }
    if (state?.event.advancing_per_group && state.event.advancing_per_group >= 1) {
      setAdvancePerGroup(state.event.advancing_per_group);
    }
  }, [state?.event.group_count, state?.event.advancing_per_group]);

  const isDoublesIncomplete = useMemo(
    () =>
      !['singles', 'mens_singles', 'womens_singles'].includes(
        state?.event.category_type ?? '',
      ) &&
      teams.length > 0 &&
      teams.some((t) => t.members.length < requiredRosterSize),
    [requiredRosterSize, state?.event.category_type, teams],
  );

  const effectiveSeededIds = useMemo(() => {
    const out = new Set(seededIds);
    for (const t of teams) {
      if (t.seed !== null && t.seed > 0 && seededIds.size === 0) {
        out.add(t.id);
      }
    }
    return out;
  }, [seededIds, teams]);

  // Strict guard: NEVER show for single-table round_robin
  if (format !== 'rr_to_ko' && format !== 'round_robin_knockout' && format !== 'knockout') {
    return null;
  }

  if (!isAdmin && !isPlatformAdmin) return null;

  const drawScope = format === 'knockout' ? 'bracket_draw' : 'group_draw';
  const hasPriorRevealed =
    activeDraw?.reveal_status === 'revealing' || activeDraw?.reveal_status === 'published';
  const requiresAutoStartRedrawReason =
    !isPlatformAdmin &&
    (hasPriorRevealed || serverRedrawReasonRequired || safeArray(state?.groups).length > 0);
  const autoStartPaceLabel =
    revealPace === 'ceremony_10m'
      ? `Lễ ${Math.round(ceremonyDurationSeconds / 60)} phút`
      : revealPace === 'fast_5s'
        ? '5s'
        : '9.5s';

  const buildAutoStartConfigPayload = () => ({
    draw_scope: drawScope,
    group_draw_rule: rule,
    group_count: format === 'knockout' ? 0 : groupCount,
    advance_per_group: format === 'knockout' ? 0 : advancePerGroup,
    has_third_place: hasThirdPlace,
    seeded_team_ids: Array.from(effectiveSeededIds),
    reveal_pace: revealPace,
    ceremony_duration_seconds: ceremonyDurationSeconds,
    ceremony_order_mode: ceremonyOrderMode,
    redraw_reason: autoStartRedrawReason.trim() || null,
  });

  const handleOpenLobby = async () => {
    const wantAutoStart = Boolean(scheduledStartAt && autoStartOnCountdown);
    if (wantAutoStart && Date.parse(scheduledStartAt!) <= Date.now() + clockOffsetMs) {
      setErr('Vui lòng chọn giờ hẹn trong tương lai để bật Tự động quay chia bảng.');
      return;
    }
    if (wantAutoStart && requiresAutoStartRedrawReason && autoStartRedrawReason.trim().length < 5) {
      setErr('Bắt buộc nhập lý do bốc thăm lại (tối thiểu 5 ký tự) trước khi bật Tự động quay.');
      return;
    }

    setBusy('lobby');
    setErr(null);
    setMsg(null);
    clearAutoStartError();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: rpcErr } = await (supabase as any).rpc('open_group_draw_lobby', {
      p_event_id: eventId,
      p_draw_scope: drawScope,
      p_group_draw_rule: rule,
      p_reveal_pace: revealPace,
      p_config: {
        groupCount: format === 'knockout' ? 0 : groupCount,
        advancePerGroup: format === 'knockout' ? 0 : advancePerGroup,
        hasThirdPlace,
        seededTeamIds: Array.from(effectiveSeededIds),
        ...(revealPace === 'ceremony_10m' && isPlatformAdmin
          ? { ceremonyDurationSeconds, ceremonyOrderMode }
          : {}),
      },
      ...(revealPace === 'ceremony_10m' && isPlatformAdmin
        ? { p_ceremony_duration_seconds: ceremonyDurationSeconds }
        : {}),
      p_scheduled_start_at: scheduledStartAt,
      p_auto_start_on_countdown: wantAutoStart,
      p_auto_start_config: wantAutoStart ? buildAutoStartConfigPayload() : null,
    });
    if (rpcErr) {
      setBusy(null);
      const rawMsg = String(rpcErr.message ?? '');
      if (rawMsg.includes('REDRAW_REASON_REQUIRED')) {
        setServerRedrawReasonRequired(true);
        setErr('Giải đã có bản bốc thăm trước đó — vui lòng nhập lý do tối thiểu 5 ký tự để bật Tự động quay.');
      } else if (rawMsg.includes('AUTO_START_REQUIRES_FUTURE_SCHEDULE')) {
        setErr('Giờ hẹn tự động quay phải nằm trong tương lai.');
      } else {
        setErr(rawMsg);
      }
      return;
    }

    await sendBroadcast('group_lobby_opened', {
      eventId,
      scheduled_start_at: scheduledStartAt,
      auto_start_on_countdown: wantAutoStart,
    });
    await fetch(`/api/tournaments/${eventId}/group-draw/notify-lobby`, { method: 'POST' }).catch(() => {});
    await refreshState();
    await refreshDrawHistory();
    setBusy(null);
    setMsg(
      wantAutoStart
        ? 'Đã mở Phòng Chờ & hẹn Tự động quay chia bảng khi đồng hồ về 00:00!'
        : 'Đã mở Phòng Chờ Bốc Thăm Bảng & gửi thông báo tới VĐV!',
    );
  };

  const handleUpdateLiveSchedule = async (
    nextIso: string | null,
    nextAutoStartOverride?: boolean,
  ) => {
    setErr(null);
    clearAutoStartError();
    const targetAutoStart =
      nextIso === null
        ? false
        : typeof nextAutoStartOverride === 'boolean'
          ? nextAutoStartOverride
          : Boolean(activeDraw?.auto_start_on_countdown ?? autoStartOnCountdown);

    if (targetAutoStart && nextIso && Date.parse(nextIso) <= Date.now() + clockOffsetMs) {
      setErr('Vui lòng chọn giờ hẹn trong tương lai để bật Tự động quay.');
      return;
    }
    if (targetAutoStart && requiresAutoStartRedrawReason && autoStartRedrawReason.trim().length < 5) {
      setErr('Bắt buộc nhập lý do bốc thăm lại (tối thiểu 5 ký tự) để bật Tự động quay.');
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: rpcErr } = await (supabase as any).rpc('update_draw_lobby_schedule', {
      p_event_id: eventId,
      p_scheduled_start_at: nextIso,
      p_draw_scope: drawScope,
      p_auto_start_on_countdown: targetAutoStart,
      p_auto_start_config: targetAutoStart ? buildAutoStartConfigPayload() : null,
    });
    if (rpcErr) {
      const rawMsg = String(rpcErr.message ?? '');
      if (rawMsg.includes('REDRAW_REASON_REQUIRED')) {
        setServerRedrawReasonRequired(true);
        setErr('Giải đã có bản bốc thăm trước đó — vui lòng nhập lý do tối thiểu 5 ký tự để bật Tự động quay.');
      } else if (rawMsg.includes('AUTO_START_REQUIRES_FUTURE_SCHEDULE')) {
        setErr('Giờ hẹn tự động quay phải nằm trong tương lai.');
      } else {
        setErr(rawMsg || 'Không thể cập nhật giờ bốc thăm.');
      }
      return;
    }
    setAutoStartOnCountdown(targetAutoStart);
    const serverNow = (data as { server_now?: string } | null)?.server_now;
    await sendBroadcast('draw_schedule_updated', {
      draw_id: activeDraw?.id ?? null,
      scheduled_start_at: nextIso,
      auto_start_on_countdown: targetAutoStart,
      server_now: serverNow,
    });
    await refreshState();
    if (nextIso === null) {
      setMsg('Đã xóa hẹn giờ đếm ngược phòng chờ.');
    } else if (typeof nextAutoStartOverride === 'boolean' && !nextAutoStartOverride) {
      setMsg('⏸ Đã tắt Tự động quay — đồng hồ vẫn đếm ngược chờ BTC bấm nút.');
    } else if (targetAutoStart) {
      setMsg('🤖 Đã cập nhật hẹn giờ & Tự động quay chia bảng lên toàn bộ VĐV & TV!');
    } else {
      setMsg('⏰ Đã cập nhật giờ đếm ngược phòng chờ lên toàn bộ VĐV & màn hình TV!');
    }
  };

  const handleToggleAutoStart = async (next: boolean) => {
    setErr(null);
    if (next && !effectiveScheduleIso) {
      setErr('Vui lòng chọn giờ hẹn trước khi bật Tự động quay.');
      return;
    }
    setAutoStartOnCountdown(next);
    if (isLobbyOpen) {
      if (next && requiresAutoStartRedrawReason && autoStartRedrawReason.trim().length < 5) {
        setErr('Vui lòng nhập lý do bốc thăm lại (≥ 5 ký tự) rồi bấm +5p hoặc Đổi giờ để xác nhận.');
        return;
      }
      await handleUpdateLiveSchedule(activeDraw?.scheduled_start_at ?? null, next);
    }
  };

  const handleCopyLobbyInviteZalo = async () => {
    if (!state?.event.tournament_slug) return;
    const joinUrl = buildPublicAppUrl(`/live/${state.event.tournament_slug}?groupDraw=1`);
    const lines = [
      `🎯 MỜI VÀO PHÒNG CHỜ BỐC THĂM — ${state.event.tournament_name}`,
      `Nội dung: ${state.event.name}`,
    ];
    const schedLine = formatScheduleZaloInviteLine(effectiveScheduleIso);
    if (schedLine) {
      lines.push(schedLine);
    }
    lines.push(`📲 Mở phòng chờ & bật âm thanh: ${joinUrl}`);
    await navigator.clipboard?.writeText(lines.join('\n'));
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 2000);
  };

  const handleExecuteSpin = async (reasonText?: string) => {
    setBusy('spin');
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch(`/api/tournaments/${eventId}/group-draw/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rule,
          revealPace,
          groupCount: format === 'knockout' ? 0 : groupCount,
          advancePerGroup: format === 'knockout' ? 0 : advancePerGroup,
          hasThirdPlace,
          seededTeamIds: Array.from(effectiveSeededIds),
          reason: reasonText ?? null,
          ...(revealPace === 'ceremony_10m' && isPlatformAdmin
            ? { ceremonyOrderMode, ceremonyDurationSeconds }
            : {}),
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        drawId?: string;
        versionNumber?: number;
        rngSeed?: string;
        revealPace?: GroupDrawRevealPace;
        revealStartedAt?: string;
        ceremonyState?: CeremonyState | null;
        resultSnapshot?: GroupDrawResultSnapshot;
      };
      if (!res.ok || !json.drawId || !json.resultSnapshot) {
        setErr(json.error || 'Không thể quay chia bảng.');
        setBusy(null);
        return;
      }

      const effectivePace = json.revealPace ?? revealPace;
      setPreviewSnapshot(json.resultSnapshot);
      if (effectivePace === 'ceremony_10m') {
        await sendBroadcast('group_draw_started', {
          drawId: json.drawId,
          versionNumber: json.versionNumber,
          rngSeed: json.rngSeed,
          revealPace: 'ceremony_10m',
          revealStartedAt: json.revealStartedAt,
          ceremonyState: json.ceremonyState ?? null,
        });
        await refreshState();
        await refreshPresetStatus();
        await refreshDrawHistory();
        setCeremonyOverlayOpen(true);
        setMsg(
          `Đã khởi chạy Lễ bốc thăm 10 phút lần #${json.versionNumber} (Seed: ${json.rngSeed})!`,
        );
      } else {
        await sendBroadcast('group_draw_started', {
          drawId: json.drawId,
          versionNumber: json.versionNumber,
          rngSeed: json.rngSeed,
          revealPace: effectivePace,
          revealStartedAt: json.revealStartedAt,
          resultSnapshot: json.resultSnapshot,
        });
        await refreshState();
        await refreshPresetStatus();
        await refreshDrawHistory();
        setMsg(`Đã quay chia bảng lần #${json.versionNumber} (Seed: ${json.rngSeed})!`);
      }
    } finally {
      setBusy(null);
    }
  };

  const handlePublishBracket = async () => {
    if (!activeDraw?.id) return;
    setBusy('publish');
    setErr(null);
    setMsg(null);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: pubErr } = await (supabase as any).rpc('publish_group_draw_and_bracket', {
      p_event_id: eventId,
      p_draw_id: activeDraw.id,
      p_has_third_place: hasThirdPlace,
    });
    if (pubErr) {
      setBusy(null);
      setErr(pubErr.message);
      return;
    }

    await sendBroadcast('group_draw_published', { drawId: activeDraw.id });
    await refreshState();
    setBusy(null);
    setMsg(
      isTeamBattle
        ? 'Đã chốt Bảng A/B/C/D, sinh 6 lượt vòng bảng (36 trận con) + nhánh Tứ kết/Bán kết/Chung kết/Hạng 3!'
        : 'Đã chốt kết quả chia bảng & sinh Sơ đồ Cây Thi Đấu chính thức!',
    );
    onPublished?.();
  };

  const handleAutoAssignPrimaryCourts = async () => {
    setBusy('courts');
    setErr(null);
    setMsg(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: assignErr } = await (supabase as any).rpc(
      'assign_team_battle_courts_by_turn',
      {
        p_event_id: eventId,
        p_primary_court_count: 6,
      },
    );
    setBusy(null);
    if (assignErr) {
      setErr(assignErr.message);
      return;
    }
    const res = (data ?? {}) as { assigned_sub_matches?: number; primary_courts_used?: number };
    await refreshState();
    setMsg(
      `⚡ Đã gán tự động ${res.assigned_sub_matches ?? 0} trận con lên ${res.primary_courts_used ?? 6} sân chính (Sân 1–${res.primary_courts_used ?? 6}), giữ Sân 7–8 làm dự phòng!`,
    );
    onPublished?.();
  };

  const handleCopyZalo = async () => {
    if (!effectiveSnapshot) return;
    const lines = [
      `🏆 KẾT QUẢ BỐC THĂM CHIA BẢNG — ${state?.event.tournament_name ?? ''}`,
      `Nội dung: ${state?.event.name ?? ''}`,
      `Seed đối chứng: ${effectiveSnapshot.rngSeed}`,
      '',
      ...safeArray(effectiveSnapshot.groups).map(
        (g) =>
          `📌 ${g.name}:\n` +
          safeArray(g.teams).map((t) => `  • ${t.slotCode}: ${t.name}`).join('\n'),
      ),
    ];
    await navigator.clipboard?.writeText(lines.join('\n'));
    setMsg('Đã sao chép bản tin chia bảng chuẩn Zalo!');
  };

  const handlePostClubFeed = async () => {
    if (!clubId || !effectiveSnapshot) return;
    setBusy('feed');
    setErr(null);
    setMsg(null);
    try {
      const summary = safeArray(effectiveSnapshot.groups)
        .map((g) => `${g.name}: ${safeArray(g.teams).map((t) => t.name).join(', ')}`)
        .join(' | ');
      const content = `🏆 Đã chốt kết quả bốc thăm chia bảng ${state?.event.tournament_name ?? ''} (${state?.event.name ?? ''})!\n${summary}\nXem trực tiếp trên PickGo!`;

      const res = await publishClubPost(supabase, {
        clubId,
        tournamentId,
        postType: 'announcement',
        visibility: 'club_only',
        title: `Kết quả chia bảng — ${state?.event.name ?? ''}`,
        content,
        metadata: {
          share_kind: 'group_draw',
          event_id: eventId,
          seed: effectiveSnapshot.rngSeed,
        },
      });
      if (!res.ok) {
        setErr(res.error);
        return;
      }
      setMsg('Đã đăng bảng đấu lên Tường nhà CLB!');
    } finally {
      setBusy(null);
    }
  };

  const tvUrl = state?.event.tournament_slug
    ? `/live/${state.event.tournament_slug}?tab=bracket&view=bracket-tv&groupDraw=1`
    : null;

  return (
    <div className="rounded-2xl border-2 border-[#C9A227]/50 bg-gradient-to-br from-[#F8FAFC] to-[#FFFDF5] p-4 space-y-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-[#C9A227]" />
            Live Group Draw — Bốc thăm Chia bảng &amp; Nhánh đấu
          </h3>
          <p className="text-xs text-slate-600">
            Đồng bộ trực tiếp lên điện thoại VĐV &amp; TV sân ({teams.length} đội tham gia)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isPlatformAdmin && isGroupFormat && (
            <button
              type="button"
              data-testid="super-admin-preset-draw-btn"
              onClick={() => setPresetModalOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#C9A227] bg-[#0F3D2E] px-3 py-1.5 text-xs font-extrabold text-white hover:bg-[#165B43] shadow-xs transition"
            >
              <Shield className="h-3.5 w-3.5 text-[#C9A227]" />
              <span>🛡️ Kịch bản chia bảng (Super Admin)</span>
            </button>
          )}
          {isPlatformAdmin && isGroupFormat && presetArmed && (
            <span
              data-testid="super-admin-preset-armed-badge"
              className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-extrabold text-[#0F3D2E]"
            >
              🛡️ Preset sẵn sàng
            </span>
          )}
          {isPlatformAdmin && (
            <button
              type="button"
              data-testid="super-admin-draw-history-btn"
              onClick={() => setHistoryModalOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#C81E3A]/35 bg-white px-3 py-1.5 text-xs font-extrabold text-[#C81E3A] hover:bg-red-50 shadow-xs transition"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>🛡️ Dọn sạch lịch sử bốc thăm</span>
            </button>
          )}
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-[#0F3D2E]">
            <Users className="h-3.5 w-3.5" />
            {onlineCount} đang chờ
          </span>
          {tvUrl && (
            <>
              <button
                type="button"
                data-testid="copy-group-lobby-zalo-btn"
                onClick={() => void handleCopyLobbyInviteZalo()}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#0F3D2E]/25 bg-white px-3 py-1.5 text-xs font-bold text-[#0F3D2E] hover:bg-slate-50"
              >
                <Copy className="h-3.5 w-3.5 text-[#C9A227]" />
                {copiedInvite ? 'Đã chép mời Zalo' : 'Copy mời phòng chờ Zalo'}
              </button>
              <a
                href={tvUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-xl border border-[#0F3D2E]/25 bg-white px-3 py-1.5 text-xs font-bold text-[#0F3D2E] hover:bg-slate-50"
              >
                <Monitor className="h-3.5 w-3.5 text-[#C9A227]" />
                Màn hình TV Chiếu Sân
              </a>
            </>
          )}
        </div>
      </div>

      {/* Doubles / Team Battle Roster Guard */}
      {isDoublesIncomplete && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-900">
          {isTeamBattle
            ? `⚠️ Còn đội chưa đủ ${requiredRosterSize} VĐV (2 Nam – 2 Nữ). Vui lòng hoàn tất đội hình trước khi mở phòng chia bảng.`
            : '⚠️ Nội dung Đôi còn đội chưa ghép đủ 2 VĐV. Vui lòng hoàn tất bước ghép cặp trước khi mở phòng chia bảng.'}
        </div>
      )}

      {/* 1-Touch Pill Config Controls (NO <input type="number"> / <select>) */}
      <div className="space-y-3">
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700">1. Luật chia bảng</label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {([
              { id: 'open_random', label: 'Ngẫu nhiên 100%', desc: 'Xáo trộn đều toàn bộ đội' },
              { id: 'pot_seeding', label: '⭐ Hạt giống (Pot 1)', desc: 'Rải mỗi bảng 1 hạt giống' },
              { id: 'balanced_club_guard', label: 'Cân trình & Tránh CLB', desc: 'Rải rắn & hạn chế trùng CLB' },
            ] as const).map((opt) => {
              const active = rule === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRule(opt.id)}
                  className={`min-h-[48px] rounded-xl border p-2.5 text-left transition ${
                    active
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] ring-1 ring-[#0F3D2E]'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-extrabold text-[#0F172A]">{opt.label}</div>
                  <div className="text-[11px] text-slate-500">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {(format === 'rr_to_ko' || format === 'round_robin_knockout') && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Số bảng</label>
              <div className="grid grid-cols-4 gap-1.5">
                {[2, 3, 4, 8].map((cnt) => {
                  const disabled = teams.length < cnt * 2;
                  const active = groupCount === cnt;
                  return (
                    <button
                      key={cnt}
                      type="button"
                      disabled={disabled}
                      onClick={() => setGroupCount(cnt)}
                      className={`min-h-[44px] rounded-xl border text-xs font-bold transition disabled:opacity-40 ${
                        active
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {cnt} bảng
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Vé đi tiếp / bảng</label>
              <div className="grid grid-cols-3 gap-1.5">
                {[1, 2, 4].map((adv) => {
                  const active = advancePerGroup === adv;
                  return (
                    <button
                      key={adv}
                      type="button"
                      onClick={() => setAdvancePerGroup(adv)}
                      className={`min-h-[44px] rounded-xl border text-xs font-bold transition ${
                        active
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Top {adv}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700">
            Nhịp độ quay ({isPlatformAdmin ? '3 chế độ' : '2 chế độ'})
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {([
              { id: 'dramatic_9_5s', label: '🔥 Kịch tính (9.5s)' },
              { id: 'fast_5s', label: '⚡ Nhanh gọn (5s)' },
            ] as const).map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`group-draw-pace-${p.id}`}
                onClick={() => setRevealPace(p.id)}
                className={`min-h-[44px] rounded-xl px-2 text-xs font-bold border transition ${
                  revealPace === p.id
                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {isPlatformAdmin && (() => {
            const safeCount = Math.max(2, teams.length);
            const cfg = buildCeremonyScheduleConfig(safeCount, ceremonyDurationSeconds);
            const recommendedDuration = getRecommendedCeremonyDuration(safeCount);
            const secPerTeamLabel = String(cfg.secondsPerTeam).replace('.', ',');
            const totalMmSs = `${String(Math.round(ceremonyDurationSeconds / 60)).padStart(2, '0')}:00`;
            const active = revealPace === 'ceremony_10m';
            return (
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  data-testid="group-draw-pace-ceremony_10m"
                  onClick={() => setRevealPace('ceremony_10m')}
                  className={`w-full min-h-[48px] rounded-xl px-3 py-2.5 text-left border-2 transition space-y-1 ${
                    active
                      ? 'border-[#C9A227] bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white shadow-sm'
                      : 'border-[#C9A227]/45 bg-[#FFFDF5] text-[#0F3D2E] hover:bg-amber-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold flex items-center gap-1.5">
                      <Shield className="h-3.5 w-3.5 text-[#C9A227] shrink-0" />
                      🛡️ 🎬 Lễ bốc thăm lần lượt (Từng đội)
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                        active ? 'bg-[#C9A227] text-[#071D15]' : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      Super Admin
                    </span>
                  </div>
                  <p
                    data-testid="ceremony-duration-preview"
                    className={`text-[11px] tabular-nums ${
                      active ? 'text-emerald-100' : 'text-slate-600'
                    }`}
                  >
                    {cfg.totalTeams} đội (
                    {cfg.finaleAutoLockSeconds > 0
                      ? `${cfg.spinTurnsCount} lượt quay × ${secPerTeamLabel}s + ${cfg.finaleAutoLockSeconds}s tự chốt đội cuối`
                      : `${secPerTeamLabel}s/đội`}
                    ) •{' '}
                    {cfg.spinProfile === 'fast_5s'
                      ? 'Tự dùng nhịp quay gọn 5s'
                      : 'Quay kịch tính 9,5s'}{' '}
                    • Tổng {totalMmSs}
                  </p>
                </button>

                {active && (
                  <div className="rounded-xl border border-[#C9A227]/40 bg-white p-2.5 space-y-2.5">
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-slate-700">
                        Tổng thời lượng phát sóng:
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        {CEREMONY_DURATION_PRESETS.map((preset) => {
                          const mins = Math.round(preset / 60);
                          const isSelected = ceremonyDurationSeconds === preset;
                          const isRecommended = recommendedDuration === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              data-testid={`ceremony-duration-${preset}`}
                              onClick={() => setCeremonyDurationSeconds(preset)}
                              className={`min-h-[44px] rounded-lg border px-2 py-1 text-xs font-extrabold transition flex flex-col items-center justify-center gap-0.5 tabular-nums ${
                                isSelected
                                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              <span>{mins} phút</span>
                              {isRecommended && (
                                <span
                                  className={`rounded-full px-1.5 py-0.2 text-[9px] font-bold ${
                                    isSelected
                                      ? 'bg-[#C9A227] text-[#071D15]'
                                      : 'bg-amber-100 text-amber-900'
                                  }`}
                                >
                                  Gợi ý
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-slate-700">
                        Thứ tự gọi đội lên sân khấu:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                        {([
                          { id: 'random_pot', label: 'Ngẫu nhiên trong rổ' },
                          { id: 'list_order', label: 'Theo thứ tự danh sách' },
                          { id: 'pot_order', label: 'Theo nhóm hạt giống (Pot 1 → Pot 4)' },
                        ] as const).map((ord) => (
                          <button
                            key={ord.id}
                            type="button"
                            onClick={() => setCeremonyOrderMode(ord.id)}
                            className={`min-h-[40px] rounded-lg border px-2.5 text-[11px] font-bold transition ${
                              ceremonyOrderMode === ord.id
                                ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {ord.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={hasThirdPlace}
            onChange={(e) => setHasThirdPlace(e.target.checked)}
            className="h-4 w-4 accent-[#0F3D2E]"
          />
          🥉 Có trận Tranh Hạng 3
        </label>
      </div>

      {/* Quick Seed Toggle */}
      {teams.length > 0 && rule === 'pot_seeding' && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-slate-700">
              Chạm để gắn/bỏ ⭐ Hạt giống (Pot 1 — tối đa 1 hạt giống mỗi bảng):
            </p>
            {teamPvnaRatings && Object.keys(teamPvnaRatings).length > 0 && (
              <button
                type="button"
                data-testid="suggest-pvna-seeds-btn"
                onClick={() => {
                  const ranked = teams
                    .map((t) => ({ id: t.id, rating: teamPvnaRatings[t.id] ?? -1 }))
                    .filter((x) => x.rating > 0)
                    .sort((a, b) => b.rating - a.rating)
                    .slice(0, Math.max(1, groupCount));
                  if (ranked.length === 0) {
                    setMsg('Chưa có đội nào có điểm PVNA để gợi ý hạt giống.');
                    return;
                  }
                  setSeededIds(new Set(ranked.map((r) => r.id)));
                  setMsg(
                    `Đã chọn ${ranked.length} hạt giống Pot 1 theo điểm PVNA cao nhất (rải đều ${groupCount} bảng).`,
                  );
                }}
                className="min-h-[34px] px-2.5 rounded-lg bg-[#0F3D2E] hover:bg-[#165B43] text-white text-[11px] font-bold inline-flex items-center gap-1 transition"
              >
                <Sparkles className="h-3 w-3 text-[#C9A227]" />
                Gợi ý hạt giống theo điểm PVNA
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {teams.map((t) => {
              const active = effectiveSeededIds.has(t.id);
              const pvnaVal = teamPvnaRatings?.[t.id];
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    const next = new Set(effectiveSeededIds);
                    if (next.has(t.id)) next.delete(t.id);
                    else next.add(t.id);
                    setSeededIds(next);
                  }}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold border transition ${
                    active
                      ? 'border-[#C9A227] bg-[#FEF3C7] text-[#92400E]'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  <Star className={`h-3 w-3 ${active ? 'fill-[#C9A227] text-[#C9A227]' : ''}`} />
                  {t.name}
                  {typeof pvnaVal === 'number' && pvnaVal > 0 && (
                    <span className="ml-0.5 text-[10px] font-bold tabular-nums opacity-80">
                      ({pvnaVal.toFixed(2)})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Optional Scheduled Countdown Picker for Draw Lobby */}
      <DrawLobbySchedulePicker
        scheduledStartAt={scheduledStartAt}
        onChangeDraft={(nextIso) => {
          setScheduledStartAt(nextIso);
          if (!nextIso) setAutoStartOnCountdown(false);
        }}
        isLobbyOpen={Boolean(isLobbyOpen)}
        liveScheduledStartAt={activeDraw?.scheduled_start_at ?? null}
        clockOffsetMs={clockOffsetMs}
        busy={busy !== null}
        onUpdateLiveSchedule={handleUpdateLiveSchedule}
        supportAutoStart={true}
        autoStartOnCountdown={autoStartOnCountdown}
        liveAutoStartOnCountdown={Boolean(activeDraw?.auto_start_on_countdown)}
        onToggleAutoStart={handleToggleAutoStart}
        autoStartPaceLabel={autoStartPaceLabel}
        requiresRedrawReason={requiresAutoStartRedrawReason}
        autoStartRedrawReason={autoStartRedrawReason}
        onChangeAutoStartRedrawReason={setAutoStartRedrawReason}
      />

      {/* 3 Clear Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <button
          type="button"
          disabled={busy !== null || teams.length < 2 || isDoublesIncomplete}
          onClick={() => void handleOpenLobby()}
          className="min-h-[48px] rounded-xl border border-[#0F3D2E] bg-white px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#ECFDF5] disabled:opacity-50 flex items-center justify-center gap-1.5"
        >
          {busy === 'lobby' && <Loader2 className="h-4 w-4 animate-spin" />}
          1. Mở Phòng Chờ Bốc Thăm Bảng
        </button>

        <button
          type="button"
          disabled={busy !== null || teams.length < 2 || isDoublesIncomplete}
          onClick={() => {
            if (hasPriorRevealed) setRedrawModalOpen(true);
            else void handleExecuteSpin();
          }}
          className="min-h-[48px] rounded-xl bg-gradient-to-r from-[#FACC15] via-[#C9A227] to-[#A68217] px-3 text-xs font-extrabold text-[#071D15] shadow-md hover:brightness-105 disabled:opacity-50 flex items-center justify-center gap-1.5"
        >
          {busy === 'spin' ? <Loader2 className="h-4 w-4 animate-spin" /> : hasPriorRevealed ? <RefreshCw className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {hasPriorRevealed ? 'Bốc thăm lại (Re-draw)' : '2. QUAY CHIA BẢNG NGAY'}
        </button>

        <button
          type="button"
          disabled={busy !== null || !activeDraw?.id || !effectiveSnapshot}
          onClick={() => void handlePublishBracket()}
          className="min-h-[48px] rounded-xl bg-[#0F3D2E] px-3 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50 flex items-center justify-center gap-1.5"
        >
          {busy === 'publish' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4 text-[#C9A227]" />}
          3. Chốt &amp; Sinh Sơ Đồ Cây Thi Đấu
        </button>
      </div>

      {isPlatformAdmin &&
        activeDraw?.reveal_pace === 'ceremony_10m' &&
        (activeDraw.reveal_status === 'revealing' || activeDraw.reveal_status === 'published') && (
          <button
            type="button"
            data-testid="open-ceremony-director-stage-btn"
            onClick={() => setCeremonyOverlayOpen(true)}
            className="w-full min-h-[48px] rounded-xl border-2 border-[#C9A227] bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 text-xs font-extrabold text-[#FDE68A] hover:brightness-110 flex items-center justify-center gap-2 shadow-sm"
          >
            <Shield className="h-4 w-4 text-[#C9A227]" />
            <span>
              🎬 Mở Sân Khấu &amp; Thanh Đạo Diễn Lễ{' '}
              {Math.round((activeDraw.ceremony_duration_seconds ?? 600) / 60)} Phút
            </span>
          </button>
        )}

      {isTeamBattle && activeDraw?.reveal_status === 'published' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C9A227]/45 bg-[#FFFDF7] px-3.5 py-2.5">
          <div className="text-xs text-slate-700">
            <strong className="text-[#0F3D2E]">⚔️ Điều phối 8 sân theo từng lượt:</strong>{' '}
            6 trận con mỗi lượt gán song song Sân 1–6 (Sân 7–8 làm dự phòng).
          </div>
          <button
            type="button"
            data-testid="auto-assign-6-courts-btn"
            disabled={busy !== null}
            onClick={() => void handleAutoAssignPrimaryCourts()}
            className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-3.5 text-xs font-extrabold text-[#FDE68A] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            {busy === 'courts' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CalendarClock className="h-3.5 w-3.5 text-[#C9A227]" />
            )}
            <span>⚡ Tự động gán 6 sân chính (Sân 1–6) theo từng lượt</span>
          </button>
        </div>
      )}

      {err && (
        <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">
          {err}
        </p>
      )}
      {msg && (
        <p className="rounded-xl bg-[#ECFDF5] border border-emerald-200 px-3 py-2 text-xs font-semibold text-[#0F3D2E]">
          {msg}
        </p>
      )}

      {isPlatformAdmin && drawHistoryItems.length > 0 && (
        <div
          data-testid="super-admin-group-draw-history-box"
          className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-[#0F3D2E]">
              🛡️ Lịch sử các lượt bốc thăm ({drawHistoryItems.length} lượt)
            </span>
            <button
              type="button"
              data-testid="super-admin-clear-group-history-inline-btn"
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

      {/* Preview Columns + Zalo / Club Feed actions */}
      {effectiveSnapshot && Array.isArray(effectiveSnapshot.groups) && effectiveSnapshot.groups.length > 0 && (
        <div className="space-y-3 pt-2 border-t border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#0F3D2E]">
              Kết quả chia bảng (Seed: {effectiveSnapshot.rngSeed})
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleCopyZalo()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy bản tin Bảng đấu Zalo
              </button>
              {clubId && (
                <button
                  type="button"
                  disabled={busy === 'feed'}
                  onClick={() => void handlePostClubFeed()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0F3D2E] px-2.5 py-1.5 text-xs font-bold text-white"
                >
                  <Send className="h-3.5 w-3.5 text-[#C9A227]" />
                  Đăng Auto-Feed CLB
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {effectiveSnapshot.groups.map((g) => (
              <div key={g.code} className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5">
                <p className="text-xs font-extrabold text-[#0F3D2E]">{g.name}</p>
                {g.teams.map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-xs py-0.5">
                    <span className="truncate font-medium text-slate-800">{t.name}</span>
                    <span className="font-mono text-[11px] font-bold text-[#C9A227]">{t.slotCode}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Redraw Reason Modal */}
      {redrawModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setRedrawModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-base font-extrabold text-[#0F172A]">
              Bốc thăm lại (Ghi Nhật ký BTC)
            </h4>
            <p className="text-xs text-slate-600">
              {isPlatformAdmin
                ? 'Giải đấu đã có bản bốc thăm trước đó. Super Admin có thể để trống lý do (hệ thống sẽ tự ghi "Super Admin bốc thăm lại" vào Nhật ký).'
                : 'Giải đấu đã có bản bốc thăm trước đó. Vui lòng nhập lý do tối thiểu 5 ký tự để lưu Nhật ký hệ thống và phát sóng đồng bộ lại cho VĐV.'}
            </p>
            <div className="space-y-1.5">
              <label
                htmlFor="pickgo-group-redraw-reason"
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
                id="pickgo-group-redraw-reason"
                rows={3}
                value={redrawReason}
                onChange={(e) => setRedrawReason(e.target.value)}
                placeholder={
                  isPlatformAdmin
                    ? 'Lý do bốc thăm lại (tùy chọn với Super Admin)'
                    : 'VD: Bổ sung thêm 1 cặp VĐV đăng ký muộn trước giờ khai mạc...'
                }
                className="w-full rounded-xl border border-slate-200 p-3 text-xs text-[#0F172A]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRedrawModalOpen(false)}
                className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!isPlatformAdmin && redrawReason.trim().length < 5}
                onClick={() => {
                  const r = redrawReason.trim();
                  setRedrawModalOpen(false);
                  setRedrawReason('');
                  void handleExecuteSpin(r || undefined);
                }}
                className="min-h-[42px] rounded-xl bg-[#C81E3A] px-4 text-xs font-extrabold text-white disabled:opacity-50"
              >
                Xác nhận quay lại
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Super Admin Pre-arranged Group Draw Modal (NEVER rendered for non-platform admins) */}
      {isPlatformAdmin && isGroupFormat && (
        <SuperAdminPresetDrawModal
          open={presetModalOpen}
          onClose={() => setPresetModalOpen(false)}
          eventId={eventId}
          tournamentId={tournamentId}
          tournamentName={state?.event.tournament_name ?? null}
          onSaved={() => {
            void refreshPresetStatus();
          }}
        />
      )}

      {/* Super Admin Draw History Deletion Modal (NEVER rendered for non-platform admins) */}
      {isPlatformAdmin && (
        <SuperAdminDrawHistoryModal
          open={historyModalOpen}
          onClose={() => setHistoryModalOpen(false)}
          eventId={eventId}
          tournamentId={tournamentId}
          tournamentName={state?.event.tournament_name ?? null}
          onDeleted={(res) => {
            if (res.remaining_draws_count === 0) {
              setPreviewSnapshot(null);
            }
            setMsg(
              res.remaining_draws_count === 0
                ? `Đã xóa ${res.deleted_count} lượt bốc thăm — Nội dung sẵn sàng cho Lần quay #1`
                : `Đã xóa ${res.deleted_count} lượt bốc thăm (còn ${res.remaining_draws_count} lượt).`,
            );
            void refreshState();
            void refreshPresetStatus();
            void refreshDrawHistory();
            onPublished?.();
          }}
        />
      )}

      {isPlatformAdmin && state && (
        <LiveGroupDrawRoomOverlay
          open={ceremonyOverlayOpen}
          onClose={() => setCeremonyOverlayOpen(false)}
          state={state}
          currentUserId={null}
          onlineCount={onlineCount}
          selectedTeamId={null}
          onSelectTeamId={() => {}}
          shouldReplayActiveDraw={shouldReplayActiveDraw}
          onMarkDrawSeen={markDrawSeen}
          onViewBracket={() => setCeremonyOverlayOpen(false)}
          isPlatformAdmin={isPlatformAdmin}
          isAdmin={isAdmin}
          tvMode={false}
          clockOffsetMs={clockOffsetMs}
          reactions={reactions}
          onSendReaction={sendReaction}
          onSendBroadcast={sendBroadcast}
          onRefreshState={refreshState}
          onPublished={onPublished}
        />
      )}
    </div>
  );
}
