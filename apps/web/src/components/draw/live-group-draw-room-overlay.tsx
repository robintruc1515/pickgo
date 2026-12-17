'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Monitor, Users, Volume2, VolumeX, X } from 'lucide-react';
import { drawAudioEngine } from '@/components/draw/draw-audio-engine';
import { GroupSlotReel, type GroupReelCandidate } from '@/components/draw/group-slot-reel';
import { CeremonyGroupDrawStage } from '@/components/draw/ceremony-group-draw-stage';
import { GroupRevealCard } from '@/components/draw/group-reveal-card';
import { DrawLobbyCountdown } from '@/components/draw/draw-lobby-countdown';
import { useAutoStartCountdownTrigger } from '@/hooks/use-auto-start-countdown-trigger';
import {
  extractSafeGroupDrawSnapshot,
  safeArray,
} from '@/lib/draw/safe-draw-snapshot';
import type {
  CeremonyReactionBroadcast,
  PublicBracketAndDrawState,
} from '@/lib/draw/group-draw-types';

export interface LiveGroupDrawRoomOverlayProps {
  open: boolean;
  onClose: () => void;
  state: PublicBracketAndDrawState;
  currentUserId: string | null;
  onlineCount: number;
  selectedTeamId: string | null;
  onSelectTeamId: (teamId: string | null) => void;
  shouldReplayActiveDraw: boolean;
  onMarkDrawSeen: (version: number) => void;
  onViewBracket: () => void;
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
      | 'draw_schedule_updated'
      | 'ceremony_reaction',
    payload: Record<string, unknown>,
  ) => Promise<void>;
  onRefreshState?: () => Promise<unknown>;
  onPublished?: () => void;
}

export function LiveGroupDrawRoomOverlay({
  open,
  onClose,
  state,
  onlineCount,
  selectedTeamId,
  onSelectTeamId,
  shouldReplayActiveDraw,
  onMarkDrawSeen,
  onViewBracket,
  isPlatformAdmin = false,
  isAdmin = false,
  tvMode = false,
  clockOffsetMs = 0,
  reactions = [],
  onSendReaction,
  onSendBroadcast,
  onRefreshState,
  onPublished,
}: LiveGroupDrawRoomOverlayProps) {
  const [audioUnlocked, setAudioUnlocked] = useState(drawAudioEngine.isUnlocked());
  const [muted, setMuted] = useState(drawAudioEngine.isMuted());
  const [spectatorTvMode, setSpectatorTvMode] = useState(tvMode);
  const [revealDoneVersion, setRevealDoneVersion] = useState<number>(0);

  useEffect(() => {
    if (tvMode) {
      setSpectatorTvMode(true);
    }
  }, [tvMode]);

  const draw = state?.active_draw ?? null;
  const { isAutoStarting } = useAutoStartCountdownTrigger({
    eventId: state?.event?.id,
    drawId: draw?.id,
    revealStatus: draw?.reveal_status,
    scheduledStartAt: draw?.scheduled_start_at,
    autoStartOnCountdown: Boolean(draw?.auto_start_on_countdown),
    clockOffsetMs,
    isPriorityClient: Boolean(tvMode || isAdmin || isPlatformAdmin),
    onRefreshState,
  });
  const safeTeams = useMemo(() => safeArray(state?.teams), [state?.teams]);
  const snapshot = useMemo(
    () => extractSafeGroupDrawSnapshot(draw?.result_snapshot),
    [draw?.result_snapshot],
  );

  const activeTeam = useMemo(() => {
    if (selectedTeamId) {
      return safeTeams.find((t) => t.id === selectedTeamId) ?? safeTeams[0] ?? null;
    }
    return safeTeams[0] ?? null;
  }, [selectedTeamId, safeTeams]);

  const assignment = useMemo(() => {
    if (!snapshot || !activeTeam) return null;
    const decoys = snapshot.decoyGroupCodes ?? {};
    if (snapshot.format === 'knockout') {
      const slot = safeArray<typeof snapshot.bracketSlots[number]>(snapshot.bracketSlots).find(
        (s) => s?.team?.id === activeTeam.id,
      );
      if (!slot) return null;
      return {
        targetCode: slot.wing === 'left' ? 'NHÁNH TRÊN' : 'NHÁNH DƯỚI',
        decoyCode: decoys[activeTeam.id] ?? (slot.wing === 'left' ? 'NHÁNH DƯỚI' : 'NHÁNH TRÊN'),
        slotCode: slot.slotCode,
        group: null,
        wingLabel: slot.wing === 'left' ? 'Nhánh Trên (Trái)' : 'Nhánh Dưới (Phải)',
      };
    }

    for (const g of safeArray(snapshot.groups)) {
      const found = safeArray(g?.teams).find((t) => t?.id === activeTeam.id);
      if (found) {
        return {
          targetCode: g.code,
          decoyCode: decoys[activeTeam.id] ?? g.code,
          slotCode: found.slotCode,
          group: g,
          wingLabel: null,
        };
      }
    }
    return null;
  }, [activeTeam, snapshot]);

  const candidates: GroupReelCandidate[] = useMemo(() => {
    if (!snapshot) return [];
    if (snapshot.format === 'knockout') {
      return [
        { code: 'NHÁNH TRÊN', label: 'NHÁNH TRÊN', sublabel: 'Nửa trái sơ đồ cây' },
        { code: 'NHÁNH DƯỚI', label: 'NHÁNH DƯỚI', sublabel: 'Nửa phải sơ đồ cây' },
      ];
    }
    return safeArray(snapshot.groups).map((g) => ({
      code: g.code,
      label: (g.name ?? g.code).toUpperCase(),
      sublabel: `${safeArray(g.teams).length} đội thi đấu`,
    }));
  }, [snapshot]);

  if (!open || !draw) return null;

  if (draw.reveal_pace === 'ceremony_10m' && draw.reveal_status !== 'lobby') {
    return (
      <CeremonyGroupDrawStage
        state={state}
        onlineCount={onlineCount}
        selectedTeamId={selectedTeamId}
        isPlatformAdmin={isPlatformAdmin}
        isAdmin={isAdmin}
        tvMode={tvMode}
        clockOffsetMs={clockOffsetMs}
        reactions={reactions}
        onSendReaction={onSendReaction}
        onSendBroadcast={onSendBroadcast}
        onRefreshState={onRefreshState}
        onMarkDrawSeen={onMarkDrawSeen}
        onPublished={onPublished}
        onViewBracket={onViewBracket}
        onClose={onClose}
      />
    );
  }

  const isLobby = draw.reveal_status === 'lobby';
  const showReel =
    !spectatorTvMode &&
    assignment !== null &&
    (draw.reveal_status === 'revealing' || shouldReplayActiveDraw) &&
    revealDoneVersion !== draw.version_number;

  const handleUnlockAudio = async () => {
    const ok = await drawAudioEngine.unlockAudio();
    setAudioUnlocked(ok);
    if (ok && !drawAudioEngine.isMuted()) {
      drawAudioEngine.playCardTick(0.85);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 overflow-y-auto bg-gradient-to-b from-[#0F3D2E] via-[#071D15] to-[#04110C] text-white pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] px-4"
    >
      <div className={tvMode ? 'mx-auto max-w-4xl space-y-5' : 'mx-auto max-w-lg space-y-5'}>
        {/* Top bar */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 px-3 py-1 text-xs font-bold text-emerald-200">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              {onlineCount} người đang xem
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMuted(drawAudioEngine.toggleMuted())}
              aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng phòng bốc thăm"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="text-center space-y-1">
          <p className="text-xs font-bold uppercase tracking-widest text-[#FDE68A]">
            {state.event.club_name ?? 'PickGo Pickleball'}
          </p>
          <h2 className="text-xl font-black text-white">{state.event.tournament_name}</h2>
          <p className="text-sm font-medium text-emerald-200">{state.event.name}</p>
        </div>

        {/* Team selector for Ghost Players / Spectators */}
        {safeTeams.length > 0 && !spectatorTvMode && (
          <div className="rounded-2xl border border-[#C9A227]/35 bg-black/25 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#FDE68A] flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" />
                Chọn đội của bạn để quay tìm bảng đấu
              </label>
              <button
                type="button"
                onClick={() => setSpectatorTvMode(true)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-200 underline"
              >
                <Monitor className="h-3 w-3" />
                Xem toàn cảnh TV
              </button>
            </div>
            <select
              value={activeTeam?.id ?? ''}
              onChange={(e) => onSelectTeamId(e.target.value || null)}
              className="w-full h-11 rounded-xl border border-[#C9A227]/40 bg-[#071D15] px-3 text-sm font-bold text-white"
            >
              {safeTeams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} {t.seed ? `(Hạt giống #${t.seed})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        {spectatorTvMode && snapshot ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#FDE68A] uppercase tracking-wide">
                Toàn cảnh kết quả chia bảng
              </h3>
              {!tvMode && (
                <button
                  type="button"
                  onClick={() => setSpectatorTvMode(false)}
                  className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-bold text-white"
                >
                  Quay góc nhìn đội
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {safeArray(snapshot.groups).map((g) => (
                <div
                  key={g.code}
                  className="rounded-2xl border border-[#C9A227]/50 bg-black/30 p-3.5 space-y-2"
                >
                  <p className="text-sm font-black text-[#FDE68A]">{g.name}</p>
                  <div className="space-y-1.5">
                    {safeArray(g.teams).map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-1.5 text-xs"
                      >
                        <span className="font-semibold text-white truncate">{t.name}</span>
                        <span className="font-mono text-[#FDE68A]">{t.slotCode}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : isLobby ? (
          <div className="rounded-3xl border border-[#C9A227]/50 bg-black/30 p-6 text-center space-y-4">
            <p className={tvMode ? 'text-2xl sm:text-3xl font-extrabold text-white' : 'text-lg font-extrabold text-white'}>
              Phòng chờ Bốc thăm Chia bảng đang mở!
            </p>
            <p className={tvMode ? 'text-sm text-emerald-100/80 leading-relaxed' : 'text-xs text-emerald-100/80 leading-relaxed'}>
              Ban Tổ Chức chuẩn bị bấm nút quay. Hãy giữ màn hình sáng và bật âm thanh để cùng đếm ngược 3–2–1!
            </p>
            <DrawLobbyCountdown
              scheduledStartAt={draw.scheduled_start_at ?? null}
              clockOffsetMs={clockOffsetMs}
              tvMode={tvMode}
              audioUnlocked={audioUnlocked}
              muted={muted}
              autoStartOnCountdown={Boolean(draw.auto_start_on_countdown)}
              isAutoStarting={isAutoStarting}
            />
            {!tvMode && (
              <button
                type="button"
                onClick={() => void handleUnlockAudio()}
                className={`w-full min-h-[48px] rounded-2xl px-4 text-sm font-extrabold flex items-center justify-center gap-2 transition ${
                  audioUnlocked
                    ? 'bg-emerald-600/30 border border-emerald-400/50 text-emerald-200'
                    : 'bg-[#C9A227] text-[#071D15] shadow-lg'
                }`}
              >
                <Volume2 className="h-4 w-4" />
                {audioUnlocked ? 'Đã sẵn sàng & Bật âm thanh!' : '🔊 Sẵn sàng & Bật âm thanh'}
              </button>
            )}
          </div>
        ) : showReel && assignment ? (
          <GroupSlotReel
            candidates={candidates}
            targetCode={assignment.targetCode}
            decoyCode={assignment.decoyCode}
            pace={draw.reveal_pace === 'fast_5s' ? 'fast_5s' : 'dramatic_9_5s'}
            runKey={`${draw.id}-${draw.version_number}-${activeTeam?.id ?? 'none'}`}
            onComplete={() => {
              setRevealDoneVersion(draw.version_number);
              onMarkDrawSeen(draw.version_number);
            }}
          />
        ) : assignment && activeTeam && snapshot ? (
          <GroupRevealCard
            tournamentName={state.event.tournament_name}
            eventName={state.event.name}
            clubName={state.event.club_name}
            teamName={activeTeam.name}
            slotCode={assignment.slotCode}
            group={assignment.group}
            wingLabel={assignment.wingLabel}
            rngSeed={draw.rng_seed}
            onViewBracket={() => {
              onClose();
              onViewBracket();
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
