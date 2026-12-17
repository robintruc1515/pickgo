'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FastForward,
  Loader2,
  Pause,
  Play,
  Shield,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  computeCeremonyLiveTick,
  redactCeremonySnapshotForPublic,
  type CeremonyControlAction,
  type CeremonyPublicView,
  type RevealPace,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { drawAudioEngine } from '@/components/draw/draw-audio-engine';
import { GroupSlotReel, type GroupReelCandidate } from '@/components/draw/group-slot-reel';
import type {
  CeremonyReactionBroadcast,
  PublicBracketAndDrawState,
} from '@/lib/draw/group-draw-types';
import {
  extractSafeGroupDrawSnapshot,
  safeArray,
} from '@/lib/draw/safe-draw-snapshot';

export interface CeremonyGroupDrawStageProps {
  state: PublicBracketAndDrawState;
  onlineCount: number;
  selectedTeamId: string | null;
  isPlatformAdmin?: boolean;
  isAdmin?: boolean;
  tvMode?: boolean;
  clockOffsetMs?: number;
  reactions?: CeremonyReactionBroadcast[];
  onSendReaction?: (emoji: CeremonyReactionBroadcast['emoji']) => Promise<boolean> | void;
  onSendBroadcast?: (
    event:
      | 'group_lobby_opened'
      | 'group_draw_started'
      | 'group_draw_published'
      | 'ceremony_tick_updated'
      | 'ceremony_reaction',
    payload: Record<string, unknown>,
  ) => Promise<void>;
  onRefreshState?: () => Promise<unknown>;
  onMarkDrawSeen?: (version: number) => void;
  onPublished?: () => void;
  onViewBracket: () => void;
  onClose: () => void;
}

function formatClockMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CeremonyGroupDrawStage({
  state,
  onlineCount,
  selectedTeamId,
  isPlatformAdmin = false,
  isAdmin = false,
  tvMode = false,
  clockOffsetMs = 0,
  reactions = [],
  onSendReaction,
  onSendBroadcast,
  onRefreshState,
  onMarkDrawSeen,
  onPublished,
  onViewBracket,
  onClose,
}: CeremonyGroupDrawStageProps) {
  const draw = state?.active_draw ?? null;
  const ceremonyState = draw?.ceremony_state ?? null;
  const safeTeams = useMemo(() => safeArray(state?.teams), [state?.teams]);
  const snapshot = useMemo(
    () => extractSafeGroupDrawSnapshot(draw?.result_snapshot),
    [draw?.result_snapshot],
  );

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [muted, setMuted] = useState<boolean>(drawAudioEngine.isMuted());
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(drawAudioEngine.isUnlocked());
  const [controlBusy, setControlBusy] = useState<CeremonyControlAction | null>(null);
  const [controlErr, setControlErr] = useState<string | null>(null);
  const [confirmRevealAll, setConfirmRevealAll] = useState<boolean>(false);
  const [publishing, setPublishing] = useState<boolean>(false);
  const [exportingRatio, setExportingRatio] = useState<'9:16' | '16:9' | null>(null);
  const [justSettledTeamId, setJustSettledTeamId] = useState<string | null>(null);
  const [reactionCooldown, setReactionCooldown] = useState<boolean>(false);

  const lastFetchKeyRef = useRef<string>('');
  const lastTurnHapticRef = useRef<number>(-1);
  const lastAutoLockKeyRef = useRef<string>('');
  const lastFinishedVersionRef = useRef<number>(0);

  // Screen Wake Lock while live broadcast stage is open
  useEffect(() => {
    let sentinel: { release?: () => Promise<void> } | null = null;
    let active = true;

    const requestLock = async () => {
      try {
        const nav = navigator as unknown as {
          wakeLock?: { request: (type: 'screen') => Promise<{ release?: () => Promise<void> }> };
        };
        if (nav.wakeLock && document.visibilityState === 'visible') {
          sentinel = await nav.wakeLock.request('screen');
          if (!active && sentinel?.release) {
            void sentinel.release();
          }
        }
      } catch {
        // Ignore unsupported browsers / battery saver mode
      }
    };

    void requestLock();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel?.release) {
        void sentinel.release().catch(() => {});
      }
    };
  }, []);

  // 250ms synchronized clock loop
  useEffect(() => {
    if (!ceremonyState || draw?.reveal_status === 'published') return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [ceremonyState, draw?.reveal_status]);

  const serverNowMs = nowMs + clockOffsetMs;

  const liveTick = useMemo(() => {
    if (!ceremonyState || draw?.reveal_status === 'published') {
      const total = safeTeams.length;
      return {
        currentIndex: total,
        phase: 'finished' as const,
        elapsedInTurnMs: 0,
        phaseRemainingMs: 0,
        totalRemainingMs: 0,
        progressPercent: 100,
        revealedCount: total,
        isPaused: false,
        turnDurationMs: 0,
      };
    }
    return computeCeremonyLiveTick(ceremonyState, serverNowMs);
  }, [ceremonyState, draw?.reveal_status, serverNowMs, safeTeams.length]);

  const effectivePublicView: CeremonyPublicView | null = useMemo(() => {
    if (!ceremonyState) return draw?.ceremony_public_view ?? null;
    // Derive exact client-side queue visibility synchronized with server clock & server-provided data
    const serverView = draw?.ceremony_public_view ?? null;
    if (snapshot && isPlatformAdmin && draw?.reveal_status === 'revealing') {
      return redactCeremonySnapshotForPublic(snapshot, ceremonyState, serverNowMs).ceremonyPublicView;
    }
    if (serverView) return serverView;
    if (snapshot) {
      return redactCeremonySnapshotForPublic(snapshot, ceremonyState, serverNowMs).ceremonyPublicView;
    }
    return null;
  }, [ceremonyState, draw?.ceremony_public_view, draw?.reveal_status, isPlatformAdmin, serverNowMs, snapshot]);

  const orderIds = useMemo(
    () =>
      Array.isArray(ceremonyState?.reveal_order_team_ids)
        ? ceremonyState.reveal_order_team_ids
        : safeTeams.map((t) => t.id),
    [ceremonyState?.reveal_order_team_ids, safeTeams],
  );
  const totalTeams = Math.max(1, ceremonyState?.total_teams ?? orderIds.length);
  const currentTeamId =
    liveTick.phase === 'finished' ? null : (orderIds[liveTick.currentIndex] ?? null);

  const teamById = useMemo(() => {
    const map = new Map(safeTeams.map((t) => [t.id, t]));
    return map;
  }, [safeTeams]);

  const currentTeam = currentTeamId ? (teamById.get(currentTeamId) ?? null) : null;
  const currentQueueEntry = useMemo(
    () =>
      currentTeamId
        ? safeArray<CeremonyPublicView['queue'][number]>(effectivePublicView?.queue).find(
            (q) => q.team_id === currentTeamId,
          ) ?? null
        : null,
    [currentTeamId, effectivePublicView?.queue],
  );

  const isSoleRemainingGroup =
    liveTick.phase !== 'finished' &&
    (liveTick.phase === 'auto_lock' ||
      effectivePublicView?.phase === 'auto_lock' ||
      effectivePublicView?.eligible_group_codes.length === 1);
  const effectivePhase = isSoleRemainingGroup ? 'auto_lock' : liveTick.phase;

  // Progressive Zero-Spoiler fetch when entering spinning/settled/auto_lock/finished if current team data hasn't arrived yet
  useEffect(() => {
    if (!draw || !onRefreshState || draw.reveal_status !== 'revealing') return;
    if (isPlatformAdmin && snapshot) return;

    const needsCurrentAssignment =
      (effectivePhase === 'spinning' ||
        effectivePhase === 'settled' ||
        effectivePhase === 'auto_lock') &&
      currentTeamId !== null &&
      !currentQueueEntry?.group_code;
    const needsFinishedData =
      effectivePhase === 'finished' &&
      effectivePublicView?.phase !== 'finished';

    if (!needsCurrentAssignment && !needsFinishedData) return;

    const key = `${draw.id}:${draw.version_number}:${liveTick.currentIndex}:${effectivePhase}`;
    if (lastFetchKeyRef.current === key) return;
    lastFetchKeyRef.current = key;
    void onRefreshState();

    const retry = window.setTimeout(() => {
      if (lastFetchKeyRef.current === key) {
        lastFetchKeyRef.current = '';
      }
    }, 1500);
    return () => window.clearTimeout(retry);
  }, [
    currentQueueEntry?.group_code,
    currentTeamId,
    draw,
    effectivePhase,
    effectivePublicView?.phase,
    isPlatformAdmin,
    liveTick.currentIndex,
    onRefreshState,
    snapshot,
  ]);

  // Highlight newly settled team & haptic when user's own team comes up
  useEffect(() => {
    if (
      effectivePhase === 'intro' &&
      selectedTeamId &&
      currentTeamId === selectedTeamId &&
      lastTurnHapticRef.current !== liveTick.currentIndex
    ) {
      lastTurnHapticRef.current = liveTick.currentIndex;
      drawAudioEngine.triggerHaptic([40, 40, 90]);
    }
  }, [currentTeamId, effectivePhase, liveTick.currentIndex, selectedTeamId]);

  useEffect(() => {
    if ((effectivePhase === 'settled' || effectivePhase === 'auto_lock') && currentTeamId) {
      setJustSettledTeamId(currentTeamId);
      if (effectivePhase === 'auto_lock' && draw) {
        const autoKey = `${draw.id}:${draw.version_number}:${liveTick.currentIndex}`;
        if (lastAutoLockKeyRef.current !== autoKey) {
          lastAutoLockKeyRef.current = autoKey;
          drawAudioEngine.playLockClick();
        }
      }
      const t = window.setTimeout(() => setJustSettledTeamId(null), 5000);
      return () => window.clearTimeout(t);
    }
  }, [currentTeamId, draw, effectivePhase, liveTick.currentIndex]);

  // Final fanfare when all teams finished
  useEffect(() => {
    if (!draw) return;
    if (
      (liveTick.phase === 'finished' || draw.reveal_status === 'published') &&
      lastFinishedVersionRef.current !== draw.version_number
    ) {
      lastFinishedVersionRef.current = draw.version_number;
      drawAudioEngine.playRevealFanfare();
      onMarkDrawSeen?.(draw.version_number);
    }
  }, [draw, liveTick.phase, onMarkDrawSeen]);

  const candidates: GroupReelCandidate[] = useMemo(() => {
    if (!snapshot) return [];
    if (snapshot.format === 'knockout') {
      return [
        { code: 'NHÁNH TRÊN', label: 'NHÁNH TRÊN', sublabel: 'Nửa trái sơ đồ cây' },
        { code: 'NHÁNH DƯỚI', label: 'NHÁNH DƯỚI', sublabel: 'Nửa phải sơ đồ cây' },
      ];
    }
    return (snapshot.groups ?? []).map((g) => ({
      code: g.code,
      label: (g.name ?? `Bảng ${g.code}`).toUpperCase(),
      sublabel: `${g.capacity ?? g.teams.length} đội thi đấu`,
    }));
  }, [snapshot]);

  // Build visible Live Group Grid strictly from revealed teams so far (zero spoiler even for Super Admin stage view!)
  const gridGroups = useMemo(() => {
    if (!snapshot?.groups) return [];
    const isFinished = liveTick.phase === 'finished' || draw?.reveal_status === 'published';
    if (isFinished) {
      return snapshot.groups.map((g) => ({
        code: g.code,
        name: g.name,
        capacity: Math.max(g.capacity ?? 0, g.teams.length),
        teams: g.teams.map((tm) => ({
          id: tm.id,
          name: tm.name,
          slotCode: tm.slotCode,
        })),
      }));
    }

    const revealedByGroup = new Map<string, Array<{ id: string; name: string; slotCode: string }>>();
    for (const q of safeArray<CeremonyPublicView['queue'][number]>(effectivePublicView?.queue)) {
      const showThis =
        q.status === 'revealed' ||
        (q.status === 'current' &&
          (effectivePhase === 'settled' || effectivePhase === 'auto_lock'));
      if (!showThis || !q.group_code || !q.slot_code) continue;
      const tm = teamById.get(q.team_id);
      if (!tm) continue;
      const list = revealedByGroup.get(q.group_code) ?? [];
      list.push({ id: tm.id, name: tm.name, slotCode: q.slot_code });
      revealedByGroup.set(q.group_code, list);
    }

    return snapshot.groups.map((g) => {
      const items = (revealedByGroup.get(g.code) ?? []).sort((a, b) =>
        a.slotCode.localeCompare(b.slotCode, 'vi'),
      );
      return {
        code: g.code,
        name: g.name,
        capacity: Math.max(g.capacity ?? 0, g.teams.length, items.length),
        teams: items,
      };
    });
  }, [draw?.reveal_status, effectivePhase, effectivePublicView?.queue, liveTick.phase, snapshot?.groups, teamById]);

  if (!draw) return null;

  const isOwnTurn = Boolean(selectedTeamId && currentTeamId && selectedTeamId === currentTeamId);
  const currentGroupLabel = currentQueueEntry?.group_code
    ? (snapshot?.groups.find((g) => g.code === currentQueueEntry.group_code)?.name ??
      `Bảng ${currentQueueEntry.group_code}`)
    : null;

  const handleUnlockAudio = async () => {
    const ok = await drawAudioEngine.unlockAudio();
    setAudioUnlocked(ok);
    if (ok && !drawAudioEngine.isMuted()) {
      drawAudioEngine.playCardTick(0.85);
    }
  };

  const handleDirectorAction = async (action: CeremonyControlAction) => {
    if (!isPlatformAdmin || controlBusy) return;
    setControlBusy(action);
    setControlErr(null);
    setConfirmRevealAll(false);
    try {
      const res = await fetch(
        `/api/tournaments/${state.event.id}/group-draw/ceremony-control`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ drawId: draw.id, action }),
        },
      );
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setControlErr(json.error || 'Không thể thực thi lệnh điều khiển.');
        return;
      }
      await onSendBroadcast?.('ceremony_tick_updated', {
        drawId: draw.id,
        action,
      });
      await onRefreshState?.();
    } catch {
      setControlErr('Lỗi kết nối khi điều khiển lễ bốc thăm.');
    } finally {
      setControlBusy(null);
    }
  };

  const handlePublishBracket = async () => {
    if (publishing || (!isPlatformAdmin && !isAdmin)) return;
    setPublishing(true);
    setControlErr(null);
    try {
      const supabase = createClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('publish_group_draw_and_bracket', {
        p_event_id: state.event.id,
        p_draw_id: draw.id,
        p_has_third_place: draw.config_snapshot?.hasThirdPlace ?? true,
      });
      if (error) {
        setControlErr(error.message);
        return;
      }
      await onSendBroadcast?.('group_draw_published', { drawId: draw.id });
      await onRefreshState?.();
      onPublished?.();
    } finally {
      setPublishing(false);
    }
  };

  const handleExportSummaryPng = async (ratio: '9:16' | '16:9') => {
    setExportingRatio(ratio);
    try {
      const isPortrait = ratio === '9:16';
      const w = isPortrait ? 1080 : 1920;
      const h = isPortrait ? 1920 : 1080;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#0F3D2E');
      grad.addColorStop(1, '#071D15');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#C9A227';
      ctx.lineWidth = 6;
      ctx.strokeRect(48, 48, w - 96, h - 96);

      ctx.fillStyle = '#FDE68A';
      ctx.font = 'bold 34px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((state.event.club_name || 'PICKGO PICKLEBALL').toUpperCase(), w / 2, 120);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 50px "Be Vietnam Pro", sans-serif';
      ctx.fillText(state.event.tournament_name.slice(0, 42), w / 2, 190);

      ctx.fillStyle = '#A7F3D0';
      ctx.font = '600 30px "Be Vietnam Pro", sans-serif';
      ctx.fillText(`LỄ BỐC THĂM CHIA BẢNG — ${state.event.name}`, w / 2, 245);

      const cols = isPortrait ? 1 : Math.min(4, Math.max(2, gridGroups.length));
      const padX = 80;
      const gap = 28;
      const cardW = (w - padX * 2 - gap * (cols - 1)) / cols;
      const cardStartY = 300;
      const rowH = isPortrait ? 360 : 620;

      gridGroups.forEach((grp, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = padX + col * (cardW + gap);
        const y = cardStartY + row * (rowH + gap);

        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.beginPath();
        ctx.roundRect(x, y, cardW, rowH - 12, 24);
        ctx.fill();

        ctx.fillStyle = '#C9A227';
        ctx.font = '800 32px "Be Vietnam Pro", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(grp.name.toUpperCase(), x + 26, y + 54);

        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 25px "Be Vietnam Pro", sans-serif';
        safeArray(grp.teams).forEach((tm, tIdx) => {
          ctx.fillText(`${tm.slotCode}  •  ${tm.name}`.slice(0, 34), x + 26, y + 110 + tIdx * 50);
        });
      });

      ctx.fillStyle = '#94A3B8';
      ctx.font = '600 22px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`SEED ĐỐI CHỨNG: ${draw.rng_seed} • PICKGO.LIVE`, w / 2, h - 82);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pickgo-ceremony-${ratio.replace(':', 'x')}-${draw.rng_seed}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExportingRatio(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="ceremony-group-draw-stage"
      className="fixed inset-0 z-50 overflow-y-auto bg-gradient-to-b from-[#0F3D2E] via-[#071D15] to-[#04110C] text-white pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] px-3 sm:px-6"
    >
      {/* Floating Audience Emoji Reactions Overlay */}
      {reactions.length > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 bottom-20 top-24 z-30 overflow-hidden motion-reduce:hidden"
        >
          {reactions.map((r, idx) => (
            <span
              key={r.id}
              className="absolute bottom-0 text-3xl animate-bounce opacity-90"
              style={{
                left: `${12 + ((idx * 17) % 76)}%`,
                transform: `translateY(-${(idx % 4) * 32}px)`,
              }}
            >
              {r.emoji}
            </span>
          ))}
        </div>
      )}

      <div className={tvMode ? 'mx-auto max-w-6xl space-y-4' : 'mx-auto max-w-5xl space-y-4'}>
        {/* Broadcast Header Bar */}
        <div className="rounded-2xl border border-[#C9A227]/45 bg-black/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C81E3A] px-2.5 py-1 text-[11px] font-black tracking-wide text-white uppercase">
              <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
              🎬 LỄ BỐC THĂM TRỰC TIẾP
            </span>
            <span
              data-testid="ceremony-turn-counter"
              className="text-xs sm:text-sm font-extrabold text-[#FDE68A] tabular-nums"
            >
              {liveTick.phase === 'finished'
                ? `HOÀN TẤT ${totalTeams}/${totalTeams} ĐỘI`
                : `ĐỘI ${Math.min(totalTeams, liveTick.currentIndex + 1)}/${totalTeams}`}
            </span>
            {liveTick.isPaused && (
              <span
                data-testid="ceremony-paused-badge"
                className="rounded-full bg-amber-400/20 border border-amber-300/60 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-200"
              >
                ⏸ ĐANG TẠM DỪNG
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span
              data-testid="ceremony-total-clock"
              className="rounded-xl bg-[#0F3D2E] border border-[#C9A227]/50 px-3 py-1.5 text-sm font-black text-[#FDE68A] tabular-nums"
            >
              ⏱ {formatClockMmSs(liveTick.totalRemainingMs)}
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 px-2.5 py-1 text-xs font-bold text-emerald-200 tabular-nums">
              <Users className="h-3.5 w-3.5" />
              {onlineCount} người đang xem
            </span>
            <button
              type="button"
              onClick={() => {
                if (!audioUnlocked) void handleUnlockAudio();
                setMuted(drawAudioEngine.toggleMuted());
              }}
              aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng sân khấu lễ bốc thăm"
              data-testid="close-ceremony-stage-btn"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Tournament subtitle */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#FDE68A]">
              {state.event.club_name ?? 'PickGo Pickleball'} • {state.event.name}
            </p>
            <h2 className="text-lg sm:text-xl font-black text-white">
              {state.event.tournament_name}
            </h2>
          </div>
          {!audioUnlocked && !tvMode && (
            <button
              type="button"
              onClick={() => void handleUnlockAudio()}
              className="min-h-[44px] rounded-xl bg-[#C9A227] px-3.5 text-xs font-extrabold text-[#071D15] inline-flex items-center gap-1.5 shadow"
            >
              <Volume2 className="h-4 w-4" />
              Bật âm thanh sân khấu
            </button>
          )}
        </div>

        {/* Super Admin Live Director Bar (NEVER rendered on TV Mode or non-platform-admin devices) */}
        {isPlatformAdmin && !tvMode && draw.reveal_status === 'revealing' && liveTick.phase !== 'finished' && (
          <div
            data-testid="ceremony-director-controls"
            className="rounded-2xl border-2 border-[#C9A227] bg-[#071D15]/95 p-3 space-y-2.5 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#FDE68A]">
                <Shield className="h-4 w-4 text-[#C9A227]" />
                Đạo diễn phát sóng (Chỉ Super Admin)
              </span>
              <span className="text-[11px] text-emerald-200/80 tabular-nums">
                Đã công bố {liveTick.revealedCount}/{totalTeams} • Tiến độ {liveTick.progressPercent}%
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                disabled={controlBusy !== null}
                onClick={() => void handleDirectorAction(liveTick.isPaused ? 'resume' : 'pause')}
                data-testid="director-pause-resume-btn"
                className="min-h-[44px] rounded-xl border border-[#C9A227]/60 bg-white/10 hover:bg-white/20 px-3 text-xs font-extrabold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {controlBusy === 'pause' || controlBusy === 'resume' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : liveTick.isPaused ? (
                  <Play className="h-4 w-4 text-emerald-300" />
                ) : (
                  <Pause className="h-4 w-4 text-[#FDE68A]" />
                )}
                <span>{liveTick.isPaused ? '▶ Tiếp tục' : '⏸ Tạm dừng'}</span>
              </button>

              {effectivePhase !== 'auto_lock' && (
                <button
                  type="button"
                  disabled={controlBusy !== null || effectivePhase !== 'intro'}
                  onClick={() => void handleDirectorAction('trigger_spin_now')}
                  data-testid="director-trigger-spin-btn"
                  className="min-h-[44px] rounded-xl bg-[#165B43] hover:bg-[#1b6d51] border border-emerald-400/40 px-3 text-xs font-extrabold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                >
                  {controlBusy === 'trigger_spin_now' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4 text-[#FDE68A]" />
                  )}
                  <span>🎲 Quay đội này ngay</span>
                </button>
              )}

              <button
                type="button"
                disabled={controlBusy !== null}
                onClick={() => void handleDirectorAction('next_team_now')}
                data-testid="director-next-team-btn"
                className="min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 px-3 text-xs font-extrabold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {controlBusy === 'next_team_now' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FastForward className="h-4 w-4 text-[#FDE68A]" />
                )}
                <span>
                  {effectivePhase === 'auto_lock'
                    ? '✓ Hoàn tất ngay'
                    : liveTick.currentIndex === totalTeams - 2
                      ? '⏭ Chốt & Tự điền đội cuối'
                      : '⏭ Sang đội kế'}
                </span>
              </button>

              <button
                type="button"
                disabled={controlBusy !== null}
                onClick={() => setConfirmRevealAll((v) => !v)}
                data-testid="director-reveal-all-btn"
                className="min-h-[44px] rounded-xl bg-[#C81E3A] hover:bg-[#a81830] px-3 text-xs font-extrabold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Zap className="h-4 w-4" />
                <span>⚡ Mở hết</span>
              </button>
            </div>

            {confirmRevealAll && (
              <div className="rounded-xl bg-[#C81E3A]/20 border border-[#C81E3A]/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">
                  Xác nhận mở hết kết quả của tất cả các đội còn lại ngay?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmRevealAll(false)}
                    className="min-h-[40px] rounded-lg bg-white/10 px-3 text-xs font-bold text-white"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    data-testid="director-confirm-reveal-all-btn"
                    onClick={() => void handleDirectorAction('reveal_all_now')}
                    className="min-h-[40px] rounded-lg bg-[#C9A227] px-3 text-xs font-black text-[#071D15]"
                  >
                    Xác nhận mở hết
                  </button>
                </div>
              </div>
            )}

            {controlErr && (
              <p className="text-xs font-semibold text-rose-300">{controlErr}</p>
            )}
          </div>
        )}

        {/* Main Stage: Mobile stacked vs TV/Desktop 2-column */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Center Stage (Left 5 cols on desktop/TV) */}
          <div className="lg:col-span-5 space-y-3">
            {liveTick.phase === 'finished' ? (
              <div
                data-testid="ceremony-finished-panel"
                className="rounded-3xl border-2 border-[#C9A227] bg-black/40 p-5 text-center space-y-4 shadow-2xl"
              >
                <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[#C9A227] text-[#071D15] mx-auto">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-bold uppercase tracking-widest text-[#FDE68A]">
                    Lễ bốc thăm hoàn tất
                  </p>
                  <h3 className="text-xl font-black text-white">
                    Đã công bố đủ {totalTeams}/{totalTeams} đội!
                  </h3>
                  <p className="text-xs text-emerald-100/80 font-mono">
                    Seed đối chứng: {draw.rng_seed}
                  </p>
                </div>

                {(isPlatformAdmin || isAdmin) && draw.reveal_status !== 'published' && (
                  <button
                    type="button"
                    disabled={publishing}
                    onClick={() => void handlePublishBracket()}
                    data-testid="ceremony-publish-bracket-btn"
                    className="w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#FACC15] via-[#C9A227] to-[#A68217] px-4 text-sm font-black text-[#071D15] shadow-lg inline-flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {publishing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    <span>Chốt &amp; Sinh Sơ đồ Cây</span>
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={exportingRatio !== null}
                    onClick={() => void handleExportSummaryPng('9:16')}
                    className="min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 px-3 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5"
                  >
                    {exportingRatio === '9:16' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-[#FDE68A]" />
                    )}
                    Ảnh 9:16 Zalo
                  </button>
                  <button
                    type="button"
                    disabled={exportingRatio !== null}
                    onClick={() => void handleExportSummaryPng('16:9')}
                    className="min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 px-3 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5"
                  >
                    {exportingRatio === '16:9' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-[#FDE68A]" />
                    )}
                    Ảnh 16:9 TV
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onViewBracket();
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-[#165B43] hover:bg-[#1b6d51] px-4 text-xs font-extrabold text-white"
                >
                  Xem Bảng đấu &amp; Lịch thi đấu →
                </button>
              </div>
            ) : (
              <div
                data-testid="ceremony-center-stage"
                className={`rounded-3xl bg-black/40 p-4 sm:p-5 space-y-4 shadow-2xl transition ${
                  isOwnTurn
                    ? 'border-2 border-[#C9A227] shadow-[0_0_28px_rgba(201,162,39,0.45)]'
                    : 'border border-white/15'
                }`}
              >
                {isOwnTurn && (
                  <div className="rounded-xl bg-[#C9A227] px-3 py-1.5 text-center text-xs font-black text-[#071D15]">
                    ⚡ SẮP ĐẾN LƯỢT ĐỘI CỦA BẠN!
                  </div>
                )}

                {/* Team Intro Header */}
                <div className="text-center space-y-1.5">
                  <span className="inline-block rounded-full bg-white/10 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-200 tabular-nums">
                    Lượt {liveTick.currentIndex + 1} / {totalTeams}
                    {currentTeam?.seed ? ` • Hạt giống #${currentTeam.seed}` : ''}
                  </span>
                  <h3
                    data-testid="ceremony-current-team-name"
                    className="text-2xl font-black text-white leading-tight"
                  >
                    {currentTeam?.name ?? 'Đang chuẩn bị đội...'}
                  </h3>
                  {currentTeam && currentTeam.members.length > 0 && (
                    <p className="text-xs text-emerald-100/80">
                      {currentTeam.members.map((m) => m.name).join(' • ')}
                    </p>
                  )}
                </div>

                {/* Phase 1: INTRO */}
                {effectivePhase === 'intro' && (
                  <div
                    data-testid="ceremony-phase-intro"
                    className="rounded-2xl border border-[#C9A227]/40 bg-[#071D15]/80 p-4 text-center space-y-3"
                  >
                    <p className="text-xs font-bold uppercase tracking-wider text-[#FDE68A]">
                      {liveTick.isPaused
                        ? 'Đang tạm dừng trước khi quay'
                        : `Quay sau ${Math.max(1, Math.ceil(liveTick.phaseRemainingMs / 1000))}s...`}
                    </p>
                    <div className="inline-flex h-16 w-16 items-center justify-center rounded-full border-4 border-[#C9A227] bg-[#0F3D2E] text-2xl font-black text-[#FDE68A] tabular-nums">
                      {Math.max(0, Math.ceil(liveTick.phaseRemainingMs / 1000))}
                    </div>
                    {effectivePublicView && effectivePublicView.eligible_group_codes.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-slate-300">Các bảng còn suất trống:</p>
                        <div className="flex flex-wrap justify-center gap-1.5">
                          {effectivePublicView.eligible_group_codes.map((code) => (
                            <span
                              key={code}
                              className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-xs font-extrabold text-emerald-200"
                            >
                              {code.length === 1 ? `Bảng ${code}` : code}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Phase 2: SPINNING (never rendered in auto_lock!) */}
                {effectivePhase === 'spinning' && (
                  <div data-testid="ceremony-phase-spinning" className="space-y-2">
                    {currentQueueEntry?.group_code ? (
                      <GroupSlotReel
                        candidates={candidates}
                        targetCode={currentQueueEntry.group_code}
                        decoyCode={
                          currentQueueEntry.decoy_group_code ?? currentQueueEntry.group_code
                        }
                        pace={
                          (ceremonyState?.spin_profile === 'fast_5s' ||
                          (ceremonyState?.spin_seconds != null && ceremonyState.spin_seconds <= 5.5)
                            ? 'fast_5s'
                            : 'dramatic_9_5s') satisfies RevealPace
                        }
                        runKey={`${draw.id}-${draw.version_number}-turn-${liveTick.currentIndex}`}
                        onComplete={() => {
                          // Wait naturally for server timeline transition to settled
                        }}
                      />
                    ) : (
                      <div className="rounded-2xl border border-[#C9A227]/50 bg-[#071D15] p-8 text-center space-y-2">
                        <Loader2 className="h-7 w-7 animate-spin text-[#C9A227] mx-auto" />
                        <p className="text-xs font-bold text-[#FDE68A]">
                          Đang kết nối lồng quay trực tiếp...
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Phase 3: SETTLED */}
                {effectivePhase === 'settled' && (
                  <div
                    data-testid="ceremony-phase-settled"
                    className="rounded-2xl border-2 border-[#C9A227] bg-gradient-to-br from-[#165B43] to-[#071D15] p-5 text-center space-y-2 shadow-lg"
                  >
                    <p className="text-xs font-bold uppercase tracking-widest text-[#FDE68A]">
                      Kết quả bốc thăm
                    </p>
                    <p className="text-2xl font-black text-white">
                      {currentGroupLabel ? currentGroupLabel.toUpperCase() : 'ĐÃ CHỐT BẢNG'}
                      {currentQueueEntry?.slot_code ? ` (${currentQueueEntry.slot_code})` : ''}
                    </p>
                    <p className="text-xs text-emerald-100/90 tabular-nums">
                      Đội kế tiếp sau {Math.max(1, Math.ceil(liveTick.phaseRemainingMs / 1000))}s...
                    </p>
                  </div>
                )}

                {/* Phase 4: AUTO-LOCK (sole remaining group — no spin reel!) */}
                {effectivePhase === 'auto_lock' && (
                  <div
                    data-testid="ceremony-phase-auto-lock"
                    className="rounded-2xl border-2 border-[#C9A227] bg-gradient-to-br from-[#165B43] via-[#0F3D2E] to-[#071D15] p-5 text-center space-y-3 shadow-[0_0_24px_rgba(201,162,39,0.4)]"
                  >
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C9A227] px-3 py-1 text-[11px] font-black uppercase tracking-wider text-[#071D15]">
                      ✨ CHỈ CÒN DUY NHẤT{' '}
                      {currentGroupLabel ? currentGroupLabel.toUpperCase() : '1 BẢNG TRỐNG'}
                    </span>
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-emerald-100/90">
                        Tự động khóa thẳng vào ô trống cuối cùng
                      </p>
                      <p className="text-2xl font-black text-white">
                        {currentGroupLabel ? currentGroupLabel.toUpperCase() : 'CHỐT BẢNG CUỐI'}
                        {currentQueueEntry?.slot_code ? ` (${currentQueueEntry.slot_code})` : ''}
                      </p>
                    </div>
                    <p className="text-xs font-bold text-[#FDE68A] tabular-nums">
                      Hoàn tất toàn bảng sau {Math.max(1, Math.ceil(liveTick.phaseRemainingMs / 1000))}s...
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live Group Grid (Right 7 cols on desktop/TV, stacked below on mobile) */}
          <div className="lg:col-span-7 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#FDE68A]">
                Bảng tổng sắp trực tiếp ({liveTick.revealedCount}/{totalTeams} đội)
              </h4>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="ceremony-live-group-grid">
              {gridGroups.map((g) => {
                const emptySlots = Math.max(0, g.capacity - g.teams.length);
                return (
                  <div
                    key={g.code}
                    className="rounded-2xl border border-[#C9A227]/45 bg-black/35 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-black text-[#FDE68A]">{g.name}</p>
                      <span className="text-[11px] font-bold text-emerald-200/80 tabular-nums">
                        {g.teams.length}/{g.capacity}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {g.teams.map((tm) => {
                        const isJustSettled = justSettledTeamId === tm.id;
                        const isMine = selectedTeamId === tm.id;
                        return (
                          <div
                            key={tm.id}
                            className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs transition ${
                              isJustSettled
                                ? 'bg-[#C9A227]/25 border-2 border-[#C9A227] shadow-[0_0_16px_rgba(201,162,39,0.45)]'
                                : isMine
                                  ? 'bg-emerald-500/20 border border-emerald-400/60'
                                  : 'bg-white/10 border border-transparent'
                            }`}
                          >
                            <span className="font-bold text-white truncate pr-2">{tm.name}</span>
                            <span className="font-mono font-black text-[#FDE68A] shrink-0">
                              {tm.slotCode}
                            </span>
                          </div>
                        );
                      })}
                      {Array.from({ length: emptySlots }).map((_, emptyIdx) => (
                        <div
                          key={`${g.code}-empty-${emptyIdx}`}
                          className="flex items-center justify-between rounded-xl border border-dashed border-white/15 bg-white/[0.03] px-3 py-2 text-xs text-white/35"
                        >
                          <span>Chờ bốc thăm...</span>
                          <span className="font-mono font-bold animate-pulse motion-reduce:animate-none">
                            ?
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Mobile Audience 1-Tap Cheer Bar (not shown in TV Mode) */}
        {!tvMode && onSendReaction && (
          <div className="sticky bottom-2 z-20 mx-auto max-w-md rounded-2xl border border-[#C9A227]/40 bg-[#071D15]/95 backdrop-blur px-3 py-2 flex items-center justify-between gap-2 shadow-xl">
            <span className="text-[11px] font-bold text-emerald-200/90 pl-1">
              Cổ vũ trực tiếp:
            </span>
            <div className="flex items-center gap-1.5">
              {(['🔥', '😱', '👏', '🍀'] as const).map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  disabled={reactionCooldown}
                  onClick={async () => {
                    const sent = await onSendReaction(emoji);
                    if (sent !== false) {
                      setReactionCooldown(true);
                      window.setTimeout(() => setReactionCooldown(false), 1000);
                    }
                  }}
                  aria-label={`Thả biểu cảm ${emoji}`}
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 text-lg flex items-center justify-center transition disabled:opacity-50"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
