'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Volume2,
  VolumeX,
  X,
  Tv,
  Smartphone,
  Search,
  Sparkles,
  Lock,
  ShieldCheck,
  Users,
  CheckCircle2,
  Share2,
} from 'lucide-react';
import {
  REVEAL_PACE_SPECS,
  getSkillTierLabelVi,
  type PartnerDrawPlayer,
  type PartnerDrawTeam,
} from '@tournament-os/engine';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import { drawAudioEngine } from '@/components/draw/draw-audio-engine';
import { PartnerSlotReel } from '@/components/draw/partner-slot-reel';
import { PartnerRevealCard } from '@/components/draw/partner-reveal-card';
import { DrawLobbyCountdown } from '@/components/draw/draw-lobby-countdown';
const PartnerShareCard9x16 = dynamic(
  () => import('@/components/draw/partner-share-card-9x16').then((m) => m.PartnerShareCard9x16),
  { ssr: false },
);
import {
  normalizeRevealPace,
  type PublicDrawPlayer,
  type PublicDrawRoomState,
} from '@/lib/draw/types';
import {
  extractSafePartnerTeams,
  isGroupOrCeremonyDrawRecord,
  safeArray,
  safeParseJsonValue,
} from '@/lib/draw/safe-draw-snapshot';

export interface LiveDrawRoomOverlayProps {
  open: boolean;
  onClose: () => void;
  roomState: PublicDrawRoomState;
  currentUserId: string | null;
  onlineCount: number;
  onlinePlayerIds: string[];
  shouldReplayActiveDraw: boolean;
  initialTvMode?: boolean;
  clockOffsetMs?: number;
  onSelectPlayerId?: (playerId: string | null) => void;
  onMarkDrawSeen: (version: number) => void;
}

function toEnginePlayer(p: PublicDrawPlayer): PartnerDrawPlayer {
  return {
    id: p.player_id,
    userId: p.user_id,
    displayName: p.display_name,
    gender: p.gender ?? null,
    avatarUrl: p.avatar_url ?? null,
    skillTier: p.skill_tier ?? 'intermediate',
    pvnaRating: p.pvna_rating ?? null,
    activeFrameKey: p.active_frame_key ?? null,
  };
}

export function LiveDrawRoomOverlay({
  open,
  onClose,
  roomState,
  currentUserId,
  onlineCount,
  onlinePlayerIds,
  shouldReplayActiveDraw,
  initialTvMode = false,
  clockOffsetMs = 0,
  onSelectPlayerId,
  onMarkDrawSeen,
}: LiveDrawRoomOverlayProps) {
  const eventId = roomState.event.event_id;
  const players = useMemo(() => safeArray<PublicDrawPlayer>(roomState?.players), [roomState?.players]);
  const draw = roomState?.draw ?? null;
  const isIncompatibleDraw = isGroupOrCeremonyDrawRecord(draw);
  const teams = useMemo(
    () => (isIncompatibleDraw ? [] : extractSafePartnerTeams(draw?.snapshot)),
    [draw?.snapshot, isIncompatibleDraw],
  );
  const reservePlayers = useMemo(() => safeArray(draw?.reserve_players), [draw?.reserve_players]);
  const fixedPairs = useMemo(() => safeArray(roomState?.fixed_pairs), [roomState?.fixed_pairs]);
  const pace = normalizeRevealPace(draw?.reveal_pace);

  // Identify logged-in player automatically or let Ghost Player pick 1-tap
  const matchedAuthPlayer = useMemo(
    () =>
      currentUserId
        ? players.find((p) => p.user_id === currentUserId) ?? null
        : null,
    [currentUserId, players],
  );

  const [pickedGhostId, setPickedGhostId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return window.sessionStorage.getItem(`pickgo_ghost_player_${eventId}`);
    } catch {
      return null;
    }
  });
  const [ghostSearch, setGhostSearch] = useState('');
  const [tvMode, setTvMode] = useState<boolean>(initialTvMode);
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(drawAudioEngine.isUnlocked());
  const [muted, setMuted] = useState<boolean>(drawAudioEngine.isMuted());

  // Animation state for personal reel & TV grid reveal
  const [spinningDrawVersion, setSpinningDrawVersion] = useState<number | null>(null);
  const [reelFinishedVersion, setReelFinishedVersion] = useState<number>(0);
  const [tvRevealStep, setTvRevealStep] = useState<'idle' | 'countdown' | 'revealed'>('idle');
  const [tvCountdown, setTvCountdown] = useState<3 | 2 | 1>(3);
  const [shareTeam, setShareTeam] = useState<PartnerDrawTeam | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setTvMode(initialTvMode);
  }, [initialTvMode]);

  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [tvMode, open]);

  const activePlayer = useMemo(() => {
    if (matchedAuthPlayer) return matchedAuthPlayer;
    if (pickedGhostId) {
      return players.find((p) => p.player_id === pickedGhostId) ?? null;
    }
    return null;
  }, [matchedAuthPlayer, pickedGhostId, players]);

  useEffect(() => {
    onSelectPlayerId?.(activePlayer?.player_id ?? null);
  }, [activePlayer?.player_id, onSelectPlayerId]);

  const myTeam = useMemo(() => {
    if (!activePlayer) return null;
    return (
      teams.find(
        (t) =>
          t?.playerA?.id === activePlayer.player_id ||
          t?.playerB?.id === activePlayer.player_id,
      ) ?? null
    );
  }, [activePlayer, teams]);

  const isReserve = useMemo(() => {
    if (!activePlayer || reservePlayers.length === 0) return false;
    return reservePlayers.some((r) => r?.id === activePlayer.player_id);
  }, [activePlayer, reservePlayers]);

  const fixedPairForActiveInLobby = useMemo(() => {
    if (!activePlayer) return null;
    const fp = fixedPairs.find(
      (p) => p?.playerAId === activePlayer.player_id || p?.playerBId === activePlayer.player_id,
    );
    if (!fp) return null;
    const partnerId = fp.playerAId === activePlayer.player_id ? fp.playerBId : fp.playerAId;
    return players.find((p) => p.player_id === partnerId) ?? null;
  }, [activePlayer, fixedPairs, players]);

  // Trigger synchronized slot reel whenever a new unseen draw starts (or iPhone unlocks within 120s)
  useEffect(() => {
    if (!open || !draw || isIncompatibleDraw) return;
    if (draw.reveal_status !== 'revealing' && draw.reveal_status !== 'published') {
      setSpinningDrawVersion(null);
      setTvRevealStep('idle');
      return;
    }

    if (shouldReplayActiveDraw && reelFinishedVersion < draw.version) {
      if (tvMode) {
        // TV Mode: 3-2-1 countdown then reveal all cards dramatically
        setTvRevealStep('countdown');
        setTvCountdown(3);
        const stepMs = REVEAL_PACE_SPECS[pace].countdownStepMs;
        drawAudioEngine.playCountdownBeep(3);
        const t1 = window.setTimeout(() => {
          setTvCountdown(2);
          drawAudioEngine.playCountdownBeep(2);
        }, stepMs);
        const t2 = window.setTimeout(() => {
          setTvCountdown(1);
          drawAudioEngine.playCountdownBeep(1);
        }, stepMs * 2);
        const t3 = window.setTimeout(() => {
          drawAudioEngine.playRevealFanfare();
          setTvRevealStep('revealed');
          setReelFinishedVersion(draw.version);
          onMarkDrawSeen(draw.version);
        }, stepMs * 3);
        return () => {
          window.clearTimeout(t1);
          window.clearTimeout(t2);
          window.clearTimeout(t3);
        };
      }

      if (myTeam && !myTeam.isFixedPair) {
        setSpinningDrawVersion(draw.version);
      } else if (myTeam?.isFixedPair || isReserve) {
        // Fixed pair: NO fake spin! Show shield card immediately & mark seen
        setSpinningDrawVersion(null);
        setReelFinishedVersion(draw.version);
        onMarkDrawSeen(draw.version);
      }
    } else if (tvMode) {
      setTvRevealStep('revealed');
    }
  }, [
    open,
    draw,
    isIncompatibleDraw,
    shouldReplayActiveDraw,
    reelFinishedVersion,
    tvMode,
    myTeam,
    isReserve,
    pace,
    onMarkDrawSeen,
  ]);

  const handleUnlockAudio = useCallback(async () => {
    const ok = await drawAudioEngine.unlockAudio();
    setAudioUnlocked(ok);
    if (ok && !drawAudioEngine.isMuted()) {
      drawAudioEngine.playCardTick(0.85);
    }
  }, []);

  const handleToggleMute = () => {
    if (!audioUnlocked) {
      void handleUnlockAudio();
    }
    const nextMuted = drawAudioEngine.toggleMuted();
    setMuted(nextMuted);
  };

  const handlePickGhostPlayer = (playerId: string) => {
    setPickedGhostId(playerId);
    try {
      window.sessionStorage.setItem(`pickgo_ghost_player_${eventId}`, playerId);
    } catch {
      // Ignore storage error
    }
    void handleUnlockAudio();
  };

  const handleClearGhostPlayer = () => {
    setPickedGhostId(null);
    try {
      window.sessionStorage.removeItem(`pickgo_ghost_player_${eventId}`);
    } catch {
      // Ignore
    }
  };

  const handleReelComplete = useCallback(() => {
    if (!draw) return;
    setSpinningDrawVersion(null);
    setReelFinishedVersion(draw.version);
    onMarkDrawSeen(draw.version);
  }, [draw, onMarkDrawSeen]);

  const handleReplayPersonalSpin = () => {
    if (!draw || !myTeam || myTeam.isFixedPair) return;
    void handleUnlockAudio();
    setSpinningDrawVersion(draw.version);
  };

  const filteredGhostPlayers = useMemo(() => {
    const q = ghostSearch.trim().toLowerCase();
    if (!q) return players;
    return players.filter((p) => (p?.display_name ?? '').toLowerCase().includes(q));
  }, [ghostSearch, players]);

  const playerEngineMap = useMemo(
    () => new Map(players.map((p) => [p.player_id, toEnginePlayer(p)])),
    [players],
  );

  if (!open || isIncompatibleDraw) return null;

  // Build slot reel inputs for activePlayer
  const reelData = (() => {
    if (!activePlayer || !myTeam?.playerA?.id || !myTeam?.playerB?.id || !draw) return null;
    const isSelfA = myTeam.playerA.id === activePlayer.player_id;
    const selfPlayer = isSelfA ? myTeam.playerA : myTeam.playerB;
    const partnerPlayer = isSelfA ? myTeam.playerB : myTeam.playerA;
    const decoyId = isSelfA ? myTeam.decoyForAId : myTeam.decoyForBId;
    const decoyPlayer = decoyId ? playerEngineMap.get(decoyId) ?? null : null;

    const parsedSnapshot = safeParseJsonValue(draw.snapshot) as
      | { candidatePoolByPlayerId?: Record<string, string[]> }
      | null;
    const poolIds = safeArray<string>(
      parsedSnapshot?.candidatePoolByPlayerId?.[activePlayer.player_id],
    );
    const poolPlayers = poolIds
      .map((id) => playerEngineMap.get(id))
      .filter((p): p is PartnerDrawPlayer => Boolean(p));
    const fallbackPool = players
      .filter((p) => p.player_id !== activePlayer.player_id)
      .map(toEnginePlayer);

    return {
      selfPlayer,
      partnerPlayer,
      decoyPlayer,
      candidatePool: poolPlayers.length > 0 ? poolPlayers : fallbackPool,
    };
  })();

  const isSpinningNow =
    !tvMode &&
    draw !== null &&
    spinningDrawVersion === draw.version &&
    reelData !== null &&
    !myTeam?.isFixedPair;

  const onlineIdSet = new Set(onlinePlayerIds);

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col overflow-hidden bg-gradient-to-b from-[#071D15] via-[#0B2B20] to-[#05120D] text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Phòng Bốc Thăm Partner Trực Tiếp"
    >
      {/* Top Safe-Area Navigation Bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-black/25 px-3 pb-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-md sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              Live Partner Draw • {onlineCount} đang xem
            </span>
          </div>
          <p className="truncate text-sm font-extrabold text-white">
            {roomState.event.tournament_name} — {roomState.event.event_name}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTvMode((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/20"
            title={tvMode ? 'Chuyển sang màn hình Cá nhân' : 'Xem toàn cảnh dạng TV'}
          >
            {tvMode ? (
              <>
                <Smartphone className="h-3.5 w-3.5 text-[#FDE68A]" />
                <span className="hidden sm:inline">Cá nhân</span>
              </>
            ) : (
              <>
                <Tv className="h-3.5 w-3.5 text-[#FDE68A]" />
                <span className="hidden sm:inline">Chế độ TV</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleToggleMute}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20"
            aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-300" /> : <Volume2 className="h-4 w-4 text-[#FDE68A]" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20"
            aria-label="Đóng phòng bốc thăm"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Main Scrollable Stage */}
      <main
        ref={mainScrollRef}
        className="flex flex-1 flex-col items-center justify-start overflow-y-auto px-3 py-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        {/* ==================== VIEW 4: TV / SPECTATOR GRID MODE ==================== */}
        {tvMode ? (
          <div className="w-full max-w-6xl space-y-5 px-1">
            {tvRevealStep === 'countdown' ? (
              <div className="flex flex-col items-center justify-center py-16">
                <div className="relative flex h-36 w-36 items-center justify-center">
                  <span
                    key={`tv-ring-${tvCountdown}`}
                    className="draw-shockwave absolute inset-0 rounded-full border-4 border-[#C9A227]"
                  />
                  <span
                    key={`tv-num-${tvCountdown}`}
                    className="draw-count-pop text-8xl font-black text-[#FDE68A]"
                  >
                    {tvCountdown}
                  </span>
                </div>
                <p className="mt-4 text-lg font-extrabold uppercase tracking-[0.22em] text-emerald-200">
                  Đang mở toàn bộ bảng cặp đôi...
                </p>
              </div>
            ) : teams.length > 0 && draw && (draw.reveal_status === 'revealing' || draw.reveal_status === 'published') ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#C9A227]/40 bg-white/5 px-4 py-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-[#FDE68A]">
                      {roomState.event.club_name ?? 'PickGo'} • Bảng Cặp Chính Thức
                    </p>
                    <h2 className="text-lg font-black text-white sm:text-2xl">
                      {teams.length} Cặp Đôi Thi Đấu (Lần quay #{draw.version})
                    </h2>
                  </div>
                  <div className="flex items-center gap-2 rounded-xl bg-black/35 px-3 py-2 font-mono text-xs text-emerald-300">
                    <ShieldCheck className="h-4 w-4 text-emerald-400" />
                    Seed: {draw.rng_seed}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {teams.map((team, idx) => (
                    <div
                      key={`${team.teamNumber}-${team.playerA?.id ?? idx}-${team.playerB?.id ?? idx}`}
                      className="flex flex-col justify-between rounded-2xl border border-[#C9A227]/45 bg-gradient-to-br from-[#0F3D2E] to-[#081F17] p-4 shadow-xl"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-[#C9A227] px-2.5 py-0.5 text-xs font-black text-[#071D15]">
                          {team.isFixedPair ? `🔒 Cặp #${team.teamNumber}` : `Cặp #${team.teamNumber}`}
                        </span>
                        <span className="text-[11px] font-bold text-emerald-200/80">{team.tag}</span>
                      </div>

                      <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                        <div className="flex flex-col items-center text-center">
                          <AvatarWithFrame
                            src={team.playerA?.avatarUrl}
                            name={team.playerA?.displayName ?? 'VĐV A'}
                            size="md"
                            frame={team.playerA?.activeFrameKey ? { key: team.playerA.activeFrameKey } : null}
                          />
                          <p className="mt-1.5 line-clamp-2 text-xs font-extrabold text-white">
                            {team.playerA?.displayName ?? 'VĐV A'}
                          </p>
                        </div>

                        <span className="text-lg font-black text-[#C9A227]">×</span>

                        <div className="flex flex-col items-center text-center">
                          <AvatarWithFrame
                            src={team.playerB?.avatarUrl}
                            name={team.playerB?.displayName ?? 'VĐV B'}
                            size="md"
                            frame={team.playerB?.activeFrameKey ? { key: team.playerB.activeFrameKey } : null}
                          />
                          <p className="mt-1.5 line-clamp-2 text-xs font-extrabold text-[#FDE68A]">
                            {team.playerB?.displayName ?? 'VĐV B'}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setShareTeam(team)}
                        className="mt-3 flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 text-xs font-bold text-emerald-100 hover:bg-white/20"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        Thẻ 9:16
                      </button>
                    </div>
                  ))}
                </div>

                {reservePlayers.length > 0 && (
                  <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 text-center text-sm text-amber-100">
                    <strong>⏳ Danh sách Dự bị:</strong>{' '}
                    {reservePlayers.map((r) => r?.displayName).filter(Boolean).join(', ')}
                  </div>
                )}
              </>
            ) : (
              /* TV Lobby Waiting Screen */
              <div className="space-y-5 text-center">
                <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-[#C9A227]/60 bg-[#C9A227]/15 px-4 py-1.5 text-xs font-extrabold text-[#FDE68A]">
                  <Sparkles className="h-4 w-4" />
                  PHÒNG CHỜ BỐC THĂM TRỰC TIẾP • {onlineCount} ĐIỆN THOẠI ĐÃ KẾT NỐI
                </div>
                <h2 className="text-2xl font-black text-white sm:text-4xl">
                  Chờ Ban Tổ Chức Bấm Nút Quay!
                </h2>
                <p className="mx-auto max-w-xl text-sm text-emerald-100/80">
                  Mời các VĐV mở đường dẫn giải trên điện thoại và bấm &ldquo;Sẵn sàng &amp; Bật âm thanh&rdquo; để đồng loạt quay tên đồng đội.
                </p>

                <DrawLobbyCountdown
                  scheduledStartAt={draw?.scheduled_start_at ?? null}
                  clockOffsetMs={clockOffsetMs}
                  tvMode={true}
                  audioUnlocked={audioUnlocked}
                  muted={muted}
                />

                <div className="mx-auto flex max-w-4xl flex-wrap justify-center gap-2 pt-2">
                  {players.map((p) => {
                    const isOnline = onlineIdSet.has(p.player_id);
                    return (
                      <div
                        key={p.player_id}
                        className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                          isOnline
                            ? 'border-emerald-400 bg-emerald-500/20 text-white shadow-[0_0_16px_rgba(52,211,153,0.3)]'
                            : 'border-white/15 bg-white/5 text-emerald-100/75'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            isOnline ? 'bg-emerald-400' : 'bg-white/30'
                          }`}
                        />
                        {p.display_name}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : !activePlayer ? (
          /* ==================== VIEW 2: GHOST PLAYER 1-TAP PICKER (ZERO PII) ==================== */
          <div className="my-auto w-full max-w-md space-y-4 rounded-3xl border border-white/15 bg-white/[0.06] p-5 backdrop-blur-md">
            <div className="text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C9A227]/20 px-3 py-1 text-xs font-extrabold text-[#FDE68A]">
                <Users className="h-3.5 w-3.5" />
                Chọn tên của bạn để quay Partner
              </span>
              <h2 className="mt-2 text-lg font-black text-white">Bạn là VĐV nào trong giải?</h2>
              <p className="mt-1 text-xs text-emerald-100/75">
                Chạm 1 lần vào tên mình để màn hình đồng bộ vòng quay riêng (không cần đăng nhập).
              </p>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-200/70" />
              <input
                type="text"
                value={ghostSearch}
                onChange={(e) => setGhostSearch(e.target.value)}
                placeholder="Tìm nhanh tên VĐV..."
                className="min-h-[46px] w-full rounded-2xl border border-white/20 bg-black/30 pl-10 pr-4 text-base text-white placeholder:text-emerald-200/50 focus:border-[#C9A227] focus:outline-none"
              />
            </div>

            <div className="max-h-[42dvh] space-y-2 overflow-y-auto pr-1">
              {filteredGhostPlayers.map((p) => (
                <button
                  key={p.player_id}
                  type="button"
                  onClick={() => handlePickGhostPlayer(p.player_id)}
                  className="flex min-h-[54px] w-full items-center justify-between gap-3 rounded-2xl border border-white/12 bg-white/[0.06] px-3.5 py-2.5 text-left transition hover:border-[#C9A227] hover:bg-white/12 active:scale-[0.99]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <AvatarWithFrame
                      src={p.avatar_url}
                      name={p.display_name}
                      size="sm"
                      frame={p.active_frame_key ? { key: p.active_frame_key } : null}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-white">{p.display_name}</p>
                      <p className="text-[11px] text-emerald-200/75">
                        {p.gender === 'female' ? 'Nữ' : p.gender === 'male' ? 'Nam' : 'VĐV'} •{' '}
                        {getSkillTierLabelVi(p.skill_tier)}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#C9A227]/20 px-2.5 py-1 text-[11px] font-bold text-[#FDE68A]">
                    Chọn
                  </span>
                </button>
              ))}
              {filteredGhostPlayers.length === 0 && (
                <p className="py-6 text-center text-xs text-emerald-200/70">
                  Không tìm thấy VĐV nào khớp từ khóa.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => setTvMode(true)}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-[#C9A227]/50 bg-[#C9A227]/15 px-4 text-xs font-extrabold text-[#FDE68A] hover:bg-[#C9A227]/25"
            >
              <Tv className="h-4 w-4" />
              Xem toàn cảnh dạng TV / Khán giả
            </button>
          </div>
        ) : isSpinningNow && reelData && draw ? (
          /* ==================== ACTIVE PHYSICS SLOT REEL (9.5s or 5s) ==================== */
          <div className="my-auto flex w-full flex-col items-center">
            <PartnerSlotReel
              key={`${draw.id}-${draw.version}-${pace}`}
              selfPlayer={reelData.selfPlayer}
              partnerPlayer={reelData.partnerPlayer}
              decoyPlayer={reelData.decoyPlayer}
              candidatePool={reelData.candidatePool}
              pace={pace}
              rngSeed={draw.rng_seed}
              onComplete={handleReelComplete}
            />
          </div>
        ) : myTeam && draw && (draw.reveal_status === 'revealing' || draw.reveal_status === 'published') ? (
          /* ==================== VIEW 1 & 3: 3D REVEAL CARD (OR FIXED PAIR SHIELD) ==================== */
          <div className="my-auto flex w-full flex-col items-center">
            <PartnerRevealCard
              team={myTeam}
              selfPlayerId={activePlayer.player_id}
              tournamentName={roomState.event.tournament_name}
              eventName={roomState.event.event_name}
              clubName={roomState.event.club_name}
              rngSeed={draw.rng_seed}
              drawVersion={draw.version}
              onOpenShareCard={() => setShareTeam(myTeam)}
              onViewAllPairs={() => setTvMode(true)}
              onReplayAnimation={!myTeam.isFixedPair ? handleReplayPersonalSpin : undefined}
            />
            {!matchedAuthPlayer && (
              <button
                type="button"
                onClick={handleClearGhostPlayer}
                className="mt-3 text-xs font-semibold text-emerald-200/80 underline underline-offset-4 hover:text-white"
              >
                Đổi sang tên VĐV khác
              </button>
            )}
          </div>
        ) : isReserve && draw ? (
          /* ==================== RESERVE PLAYER NOTICE ==================== */
          <div className="my-auto w-full max-w-md space-y-4 rounded-3xl border border-amber-400/40 bg-amber-500/10 p-6 text-center">
            <p className="text-3xl">⏳</p>
            <h2 className="text-lg font-black text-[#FDE68A]">
              {activePlayer.display_name} đang ở Danh sách Dự bị
            </h2>
            <p className="text-xs leading-relaxed text-emerald-100/85">
              Do số lượng VĐV lẻ/chênh lệch giới tính ở lượt quay #{draw.version}, bạn tạm thời nằm trong danh sách dự bị. Vui lòng liên hệ BTC trên sân để ghép bổ sung.
            </p>
            <button
              type="button"
              onClick={() => setTvMode(true)}
              className="min-h-[46px] w-full rounded-2xl bg-[#C9A227] px-4 text-xs font-extrabold text-[#071D15]"
            >
              Xem danh sách tất cả các cặp
            </button>
          </div>
        ) : (
          /* ==================== LOBBY WAITING ROOM (WITH AUDIO UNLOCK CTA) ==================== */
          <div className="my-auto flex w-full max-w-md flex-col items-center space-y-5 rounded-3xl border border-white/15 bg-white/[0.06] p-6 text-center backdrop-blur-md">
            <div className="relative">
              <div className="absolute -inset-2 animate-ping rounded-full bg-[#C9A227]/20" />
              <AvatarWithFrame
                src={activePlayer.avatar_url}
                name={activePlayer.display_name}
                size="xl"
                frame={activePlayer.active_frame_key ? { key: activePlayer.active_frame_key } : null}
              />
            </div>

            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#FDE68A]">
                Xin chào VĐV
              </p>
              <h2 className="mt-1 text-2xl font-black text-white">{activePlayer.display_name}</h2>
              <p className="mt-1 text-xs text-emerald-100/80">
                {getSkillTierLabelVi(activePlayer.skill_tier)} • Nhịp quay BTC chọn:{' '}
                <strong className="text-[#FDE68A]">
                  {pace === 'dramatic_9_5s' ? '🔥 9.5s Kịch tính' : '⚡ 5.0s Nhanh gọn'}
                </strong>
              </p>
            </div>

            {/* Fixed pair shield in Lobby */}
            {fixedPairForActiveInLobby ? (
              <div className="w-full rounded-2xl border border-[#C9A227]/60 bg-[#C9A227]/15 p-4">
                <div className="flex items-center justify-center gap-1.5 text-sm font-extrabold text-[#FDE68A]">
                  <Lock className="h-4 w-4" />
                  Cặp cố định đã khóa
                </div>
                <p className="mt-1 text-xs text-emerald-100/90">
                  Bạn đã được khóa ghép cặp cố định cùng{' '}
                  <strong className="text-white">{fixedPairForActiveInLobby.display_name}</strong>.
                  Khi BTC bấm quay, thẻ cặp của bạn sẽ hiển thị ngay lập tức!
                </p>
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-emerald-100/85">
                Giữ nguyên màn hình này. Ngay khi BTC bấm nút, điện thoại của bạn sẽ tự động đếm ngược <strong>3–2–1</strong> và quay chọn Partner!
              </p>
            )}

            <DrawLobbyCountdown
              scheduledStartAt={draw?.scheduled_start_at ?? null}
              clockOffsetMs={clockOffsetMs}
              tvMode={false}
              audioUnlocked={audioUnlocked}
              muted={muted}
            />

            {/* Web Audio API Gesture Unlock CTA */}
            {audioUnlocked && !muted ? (
              <div className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-emerald-400/50 bg-emerald-500/20 px-4 text-xs font-extrabold text-emerald-200">
                <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                Đã bật âm thanh — Sẵn sàng chờ BTC bấm quay!
              </div>
            ) : (
              <button
                type="button"
                onClick={handleUnlockAudio}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#C9A227] to-[#E2BC42] px-4 text-sm font-black text-[#071D15] shadow-lg active:scale-[0.98]"
              >
                <Volume2 className="h-5 w-5" />
                🔊 Sẵn sàng &amp; Bật âm thanh
              </button>
            )}

            <div className="flex w-full items-center justify-between gap-2 pt-1 text-xs text-emerald-200/80">
              <span>🟢 {onlineCount} thiết bị đang trong phòng</span>
              {!matchedAuthPlayer && (
                <button
                  type="button"
                  onClick={handleClearGhostPlayer}
                  className="font-bold text-[#FDE68A] underline underline-offset-2"
                >
                  Đổi tên VĐV
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      {/* 9:16 Zalo Share Poster Modal */}
      {shareTeam && draw && (
        <PartnerShareCard9x16
          open={Boolean(shareTeam)}
          onClose={() => setShareTeam(null)}
          team={shareTeam}
          selfPlayerId={activePlayer?.player_id ?? null}
          tournamentName={roomState.event.tournament_name}
          eventName={roomState.event.event_name}
          clubName={roomState.event.club_name}
          rngSeed={draw.rng_seed}
          drawVersion={draw.version}
        />
      )}
    </div>
  );
}
