'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Palette,
  Plus,
  RotateCcw,
  Timer,
  X,
} from 'lucide-react';
import {
  applyPickleballServeAction,
  checkPickleballSetStatus,
  determineWaterMatchWinner,
  extractPickleballLiveStateJson,
  getPickleballCallout,
  getPickleballCourtTokens,
  getPickleballServeCurve,
  getWaterCapOptions,
  initPickleballServeState,
  normalizeWaterScoringRules,
  PICKLEBALL_COURT_THEMES,
  type PickleballCourtPlayer,
  type PickleballLiveStateJson,
  type PickleballServeAction,
  type PickleballServeState,
  type WaterMatchFormat,
  type WaterScoringRules,
  type WaterSetScore,
  type WaterSide,
} from '@tournament-os/engine';

export interface LandscapeRefereeCourtProps {
  open: boolean;
  matchKey: string;
  matchTitle?: string;
  format: WaterMatchFormat;
  scoringRules?: Partial<WaterScoringRules> | null;
  sets: WaterSetScore[];
  initialLiveState?: Partial<PickleballLiveStateJson> | null;
  teamA: PickleballCourtPlayer[];
  teamB: PickleballCourtPlayer[];
  refereeName?: string | null;
  drinkSummaryText?: string | null;
  finalizeLabel?: string;
  allowRuleEdit?: boolean;
  saving?: boolean;
  isOffline?: boolean;
  offlinePendingCount?: number;
  errorMsg?: string | null;
  onPersist: (payload: {
    sets: WaterSetScore[];
    liveState: PickleballLiveStateJson;
    scoringRules: WaterScoringRules;
  }) => Promise<void> | void;
  onFinalize: (payload: {
    sets: WaterSetScore[];
    liveState: PickleballLiveStateJson;
    scoringRules: WaterScoringRules;
  }) => Promise<void> | void;
  onApplyRules?: (rules: WaterScoringRules) => Promise<void>;
  onClose: () => void;
}

type OverlayKind = null | 'settings' | 'timeout' | 'logs' | 'finish';

function toScoringRulesPayload(s: PickleballServeState): WaterScoringRules {
  return {
    scoring_mode: s.scoringMode,
    rally_scoring: s.scoringMode === 'rally',
    best_of_sets: s.bestOfSets,
    target_score: s.targetScore,
    win_by_two: s.winByTwo,
    cap_score: s.winByTwo ? s.capScore : null,
  };
}

function computeCanonicalStateSig(
  matchKey: string,
  sets: WaterSetScore[],
  rules?: Partial<WaterScoringRules> | null,
  live?: Partial<PickleballLiveStateJson> | null,
): string {
  const r = normalizeWaterScoringRules(rules);
  return JSON.stringify([
    matchKey,
    sets.map((st) => [st.set_number, st.score_a, st.score_b]),
    [r.scoring_mode, r.best_of_sets, r.target_score, r.win_by_two, r.cap_score ?? null],
    live
      ? [
          live.serving_side ?? 'a',
          live.server_number ?? 2,
          live.active_server_player_id ?? null,
          live.positions?.a?.right_player_id ?? null,
          live.positions?.a?.left_player_id ?? null,
          live.positions?.b?.right_player_id ?? null,
          live.positions?.b?.left_player_id ?? null,
          Boolean(live.court_swapped),
          live.court_theme ?? 'us_open_blue',
        ]
      : null,
  ]);
}

export function LandscapeRefereeCourt({
  open,
  matchKey,
  matchTitle = 'Sân CLB',
  format,
  scoringRules,
  sets,
  initialLiveState,
  teamA,
  teamB,
  refereeName,
  drinkSummaryText,
  finalizeLabel = 'Chốt kết quả',
  allowRuleEdit = true,
  saving = false,
  isOffline = false,
  offlinePendingCount = 0,
  errorMsg = null,
  onPersist,
  onFinalize,
  onApplyRules,
  onClose,
}: LandscapeRefereeCourtProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevMatchKeyRef = useRef<string>('');
  const prevIncomingSigRef = useRef<string>('');
  const lastLocalSigRef = useRef<string>('');

  const [state, setState] = useState<PickleballServeState>(() =>
    initPickleballServeState({
      format,
      scoringRules,
      teamA,
      teamB,
      sets,
      initialLiveState,
    }),
  );
  const stateRef = useRef<PickleballServeState>(state);
  stateRef.current = state;

  const [overlay, setOverlay] = useState<OverlayKind>(null);
  const [draftRule, setDraftRule] = useState<{
    scoringMode: 'side_out' | 'rally';
    targetScore: number;
    winByTwo: boolean;
    capScore: number | null;
    bestOfSets: 1 | 3;
  }>(() => ({
    scoringMode: state.scoringMode,
    targetScore: state.targetScore,
    winByTwo: state.winByTwo,
    capScore: state.capScore,
    bestOfSets: state.bestOfSets >= 3 ? 3 : 1,
  }));
  const [applyingRules, setApplyingRules] = useState(false);
  const [ruleSaveError, setRuleSaveError] = useState<string | null>(null);
  const [timeoutTeamLabel, setTimeoutTeamLabel] = useState('');
  const [timeoutSeconds, setTimeoutSeconds] = useState(60);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Keep screen awake while referee court is open
  useEffect(() => {
    if (!open || typeof navigator === 'undefined') return;
    const navWithWakeLock = navigator as Navigator & {
      wakeLock?: {
        request: (type: 'screen') => Promise<{ release: () => Promise<void> }>;
      };
    };
    if (!navWithWakeLock.wakeLock) return;

    let sentinel: { release: () => Promise<void> } | null = null;
    let disposed = false;

    const acquireWakeLock = async () => {
      if (disposed || document.visibilityState !== 'visible') return;
      try {
        sentinel = await navWithWakeLock.wakeLock!.request('screen');
      } catch {
        // Ignore browser/battery-saver wakeLock rejections
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void acquireWakeLock();
      }
    };

    void acquireWakeLock();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, [open]);

  const remoteSig = useMemo(
    () => computeCanonicalStateSig(matchKey, sets, scoringRules, initialLiveState),
    [matchKey, sets, initialLiveState, scoringRules],
  );

  // Re-initialize on open / new matchKey, or reconcile genuine external Realtime changes
  useEffect(() => {
    if (!open) return;
    if (prevMatchKeyRef.current !== matchKey) {
      prevMatchKeyRef.current = matchKey;
      prevIncomingSigRef.current = remoteSig;
      lastLocalSigRef.current = remoteSig;
      const fresh = initPickleballServeState({
        format,
        scoringRules,
        teamA,
        teamB,
        sets,
        initialLiveState,
      });
      stateRef.current = fresh;
      setState(fresh);
      setOverlay(null);
      return;
    }

    if (prevIncomingSigRef.current === remoteSig) {
      return;
    }
    prevIncomingSigRef.current = remoteSig;

    // Skip if incoming props match our own latest local write echoing back via Realtime
    if (lastLocalSigRef.current === remoteSig) {
      return;
    }

    lastLocalSigRef.current = remoteSig;
    const prev = stateRef.current;
    const nextHydrated = initPickleballServeState({
      format,
      scoringRules,
      teamA,
      teamB,
      sets,
      initialLiveState,
    });
    const merged: PickleballServeState = {
      ...nextHydrated,
      history: prev.history,
      logs: prev.logs,
      midBannerDismissed: prev.midBannerDismissed,
    };
    stateRef.current = merged;
    setState(merged);
  }, [
    open,
    matchKey,
    remoteSig,
    format,
    scoringRules,
    teamA,
    teamB,
    sets,
    initialLiveState,
  ]);

  // Timeout 60s timer
  useEffect(() => {
    if (overlay !== 'timeout') return;
    const id = window.setInterval(() => {
      setTimeoutSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          setOverlay(null);
          showToast('⏱ Hết 60 giây hội ý!');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [overlay]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  if (!open) return null;

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 2200);
  };

  const dispatchAction = async (
    action: PickleballServeAction,
    shouldPersist = true,
  ) => {
    const nextState = applyPickleballServeAction(stateRef.current, action);
    stateRef.current = nextState;
    setState(nextState);

    if (shouldPersist) {
      const nextLive = extractPickleballLiveStateJson(nextState);
      const nextRules = toScoringRulesPayload(nextState);
      lastLocalSigRef.current = computeCanonicalStateSig(
        matchKey,
        nextState.sets,
        nextRules,
        nextLive,
      );
      await onPersist({
        sets: nextState.sets,
        liveState: nextLive,
        scoringRules: nextRules,
      });
    }
  };

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        if (containerRef.current?.requestFullscreen) {
          await containerRef.current.requestFullscreen();
        }
        const orient = window.screen?.orientation as
          | { lock?: (o: string) => Promise<void> }
          | undefined;
        await orient?.lock?.('landscape').catch(() => {});
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Mobile Safari fallback: already edge-to-edge fixed inset-0
      showToast('Xoay ngang điện thoại để dùng tối đa màn hình sân ngang!');
    }
  };

  const theme = PICKLEBALL_COURT_THEMES[state.courtTheme] ?? PICKLEBALL_COURT_THEMES.us_open_blue;
  const callout = getPickleballCallout(state);
  const setStatus = checkPickleballSetStatus(state);
  const tokens = getPickleballCourtTokens(state);
  const serveCurve = getPickleballServeCurve(tokens);
  const currentSet = state.sets[state.activeSetIdx] ?? {
    set_number: 1,
    score_a: 0,
    score_b: 0,
  };
  const computedWinner = determineWaterMatchWinner(state.sets, state.bestOfSets);

  const leftLogical: WaterSide = state.courtSwapped ? 'b' : 'a';
  const rightLogical: WaterSide = state.courtSwapped ? 'a' : 'b';
  const isLeftServing = state.servingSide === leftLogical;

  const modeLbl = state.scoringMode === 'side_out' ? '🌍 Quốc tế' : '⚡ Rally';
  const finLbl = state.winByTwo
    ? state.capScore
      ? `${state.targetScore} Cách 2 (Trần ${state.capScore})`
      : `${state.targetScore} Cách 2`
    : `Chạm ${state.targetScore}`;

  const playerMap = new Map([...state.teamA, ...state.teamB].map((p) => [p.id, p]));
  const getPName = (id: string | null, fb = 'VĐV') =>
    (id && playerMap.get(id)?.name) || fb;

  const winTeamNames =
    computedWinner === 'a'
      ? state.teamA.map((p) => p.name).join(' – ')
      : state.teamB.map((p) => p.name).join(' – ');
  const loseTeamNames =
    computedWinner === 'a'
      ? state.teamB.map((p) => p.name).join(' – ')
      : state.teamA.map((p) => p.name).join(' – ');

  const renderThumbRail = (logicalSide: WaterSide, posLabel: 'TRÁI' | 'PHẢI') => {
    const teamArr = logicalSide === 'a' ? state.teamA : state.teamB;
    const score = logicalSide === 'a' ? currentSet.score_a : currentSet.score_b;
    const isServing = state.servingSide === logicalSide;
    const oppSide: WaterSide = logicalSide === 'a' ? 'b' : 'a';

    const srvNumBadge =
      state.format === 'doubles' && state.scoringMode === 'side_out'
        ? ` ${state.serverNumber}`
        : '';

    let faultSubtext = '';
    if (state.format === 'doubles' && state.serverNumber === 1) {
      const oppPos = state.positions[oppSide];
      const partnerId =
        oppPos.right_player_id === state.activeServerPlayerId
          ? oppPos.left_player_id
          : oppPos.right_player_id;
      faultSubtext = `Chuyển Giao 2 (${getPName(partnerId, 'Đồng đội')})`;
    } else {
      faultSubtext = `Đổi giao → ${getPName(state.positions[logicalSide].right_player_id, 'VĐV')} (G1)`;
    }

    return (
      <aside className="flex flex-col justify-between gap-1.5 rounded-2xl border border-white/10 bg-[#0B221A] p-2 sm:w-[150px] sm:shrink-0 sm:rounded-none sm:border-y-0 sm:border-l-0 sm:border-r md:w-[162px]">
        <div className="space-y-1 text-center">
          <div className="flex items-center justify-center gap-1 text-[9px] font-extrabold uppercase tracking-wider text-emerald-300/80">
            <span>ĐỘI {posLabel}</span>
            <span className="text-white/40">({logicalSide.toUpperCase()})</span>
          </div>
          <div className="truncate text-xs font-extrabold text-white">
            {teamArr.map((p) => p.name).join(' – ')}
          </div>
          {isServing ? (
            <div className="rounded-full bg-[#C9A227] px-2 py-0.5 text-center text-[10px] font-black text-[#0F3D2E] shadow-xs">
              🏓 GIAO{srvNumBadge}
            </div>
          ) : (
            <div className="rounded-full bg-white/10 px-2 py-0.5 text-center text-[10px] font-bold text-slate-300">
              ĐANG NHẬN
            </div>
          )}
        </div>

        <div
          className={`my-0.5 text-center text-5xl font-black leading-none tabular-nums sm:text-[54px] ${
            isServing ? 'text-[#FACC15]' : 'text-white'
          }`}
        >
          {score}
        </div>

        <div className="space-y-1.5">
          {state.scoringMode === 'rally' ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void dispatchAction({ type: 'RALLY_POINT', side: logicalSide })}
              className="flex min-h-[60px] w-full flex-col items-center justify-center rounded-2xl border border-emerald-400/40 bg-emerald-600 px-2 py-1.5 text-white shadow-lg transition hover:bg-emerald-500 active:scale-95 disabled:opacity-60 sm:min-h-[66px]"
            >
              <span className="text-sm font-black leading-none sm:text-base">+1 ĐIỂM</span>
              <span className="mt-1 text-[10px] font-medium text-emerald-100">
                Đội {posLabel} ghi điểm
              </span>
            </button>
          ) : isServing ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void dispatchAction({ type: 'SERVING_SCORES' })}
              className="flex min-h-[60px] w-full flex-col items-center justify-center rounded-2xl border border-emerald-400/50 bg-emerald-600 px-2 py-1.5 text-white shadow-lg transition hover:bg-emerald-500 active:scale-95 disabled:opacity-60 sm:min-h-[66px]"
            >
              <span className="text-sm font-black leading-none sm:text-base">+1 ĐIỂM</span>
              <span className="mt-1 text-center text-[10px] font-medium leading-tight text-emerald-100">
                {state.format === 'doubles' ? 'Thắng pha → Đổi ô' : 'Thắng pha → +1'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={() => void dispatchAction({ type: 'SERVING_FAULT' })}
              className="flex min-h-[60px] w-full flex-col items-center justify-center rounded-2xl border border-amber-300 bg-amber-500 px-1.5 py-1.5 text-slate-950 shadow-lg transition hover:bg-amber-400 active:scale-95 disabled:opacity-60 sm:min-h-[66px]"
            >
              <span className="text-xs font-black leading-none sm:text-sm">🔄 CHẶN GIAO</span>
              <span className="mt-1 line-clamp-2 text-center text-[9.5px] font-bold leading-tight text-amber-950">
                {faultSubtext}
              </span>
            </button>
          )}

          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              disabled={state.format !== 'doubles' || saving}
              onClick={() => void dispatchAction({ type: 'SWAP_TEAM_BOXES', side: logicalSide })}
              title="Đổi ô Trái ↔ Phải"
              className="flex h-[34px] items-center justify-center rounded-xl bg-white/10 text-[10px] font-bold text-white transition hover:bg-white/20 disabled:opacity-30"
            >
              ⇄ Đổi ô
            </button>
            <button
              type="button"
              onClick={() => {
                setTimeoutTeamLabel(teamArr.map((p) => p.name).join(' – '));
                setTimeoutSeconds(60);
                setOverlay('timeout');
              }}
              title="Hội ý 60 giây"
              className="flex h-[34px] items-center justify-center gap-0.5 rounded-xl bg-white/10 text-[10px] font-bold text-white transition hover:bg-white/20"
            >
              <Timer className="h-3 w-3" />
              <span>60s</span>
            </button>
            <button
              type="button"
              disabled={saving || score <= 0}
              onClick={() =>
                void dispatchAction({ type: 'ADJUST_SCORE_MANUAL', side: logicalSide, delta: -1 })
              }
              title="Trừ 1 điểm chỉnh tay"
              className="flex h-[34px] items-center justify-center gap-0.5 rounded-xl bg-white/10 text-[10px] font-bold text-white transition hover:bg-white/20 disabled:opacity-30"
            >
              <Minus className="h-3 w-3" />1
            </button>
          </div>
        </div>
      </aside>
    );
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[105] !m-0 flex flex-col overflow-hidden bg-[#0A1F18] text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Bàn Điều Khiển Trọng Tài Sân Ngang"
    >
      {/* Portrait Prompt on Narrow Viewports */}
      <div className="flex shrink-0 items-center justify-between gap-2 bg-[#C9A227] px-3 py-1.5 text-[11px] font-extrabold text-[#0F3D2E] sm:hidden">
        <span className="truncate">
          📱 Xoay ngang máy để dùng chuẩn bàn trọng tài sân ngang
        </span>
        <button
          type="button"
          onClick={() => void handleToggleFullscreen()}
          className="shrink-0 rounded-lg bg-[#0F3D2E] px-2 py-0.5 text-[10px] font-extrabold text-white"
        >
          {isFullscreen ? 'Thu nhỏ' : '⛶ Xoay ngang'}
        </button>
      </div>

      {/* A. SLIM TOP HUD BAR (~46px) */}
      <header className="z-20 flex h-[48px] shrink-0 items-center justify-between gap-1.5 border-b border-[#C9A227]/40 bg-[#0F3D2E] px-2.5 pt-[env(safe-area-inset-top)]">
        {/* Left: PickGo + Rule Pill */}
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="hidden shrink-0 rounded-lg border border-[#C9A227]/40 bg-white/10 px-2 py-1 text-[11px] font-black tracking-tight text-[#C9A227] sm:inline-block">
            PickGo
          </span>
          <button
            type="button"
            onClick={() => {
              if (overlay !== 'settings') {
                setDraftRule({
                  scoringMode: state.scoringMode,
                  targetScore: state.targetScore,
                  winByTwo: state.winByTwo,
                  capScore: state.capScore,
                  bestOfSets: state.bestOfSets >= 3 ? 3 : 1,
                });
                setRuleSaveError(null);
              }
              setOverlay((cur) => (cur === 'settings' ? null : 'settings'));
            }}
            className="flex min-h-[34px] items-center gap-1 truncate rounded-lg border border-white/15 bg-black/25 px-2 py-1 text-[11px] font-bold text-white transition hover:bg-black/40"
          >
            <span className="truncate">{modeLbl} • {finLbl}</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-[#C9A227]" />
          </button>
          {(isOffline || offlinePendingCount > 0) && (
            <span className="shrink-0 rounded-lg border border-amber-400/50 bg-amber-500/20 px-2 py-1 text-[10px] font-bold text-amber-200">
              📡 Ngoại tuyến • Đã lưu tạm
            </span>
          )}
        </div>

        {/* Center: Official Referee Callout */}
        <div className="flex shrink-0 items-center gap-2 rounded-xl border border-[#C9A227]/40 bg-black/30 px-2.5 py-1">
          <div className="text-lg font-black leading-none tracking-tight text-[#FACC15] tabular-nums sm:text-2xl">
            {callout.formatted}
          </div>
          <div className="hidden h-5 w-px bg-white/20 md:block" />
          <div className="hidden max-w-[210px] truncate text-[11px] font-bold text-emerald-100 md:block">
            {callout.prompt}
          </div>
          {setStatus.finished ? (
            <span className="rounded bg-[#C9A227] px-1.5 py-0.5 text-[9px] font-black text-[#0F3D2E]">
              THẮNG
            </span>
          ) : setStatus.isDeuce ? (
            <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[9px] font-black text-amber-950">
              ⚡ CÁCH 2
            </span>
          ) : setStatus.isMatchPoint ? (
            <span className="rounded bg-red-500 px-1.5 py-0.5 text-[9px] font-black text-white">
              🔥 MP
            </span>
          ) : null}
        </div>

        {/* Right Quick Controls */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={state.history.length === 0 || saving}
            onClick={() => void dispatchAction({ type: 'UNDO' })}
            title="Hoàn tác pha vừa bấm"
            className="flex h-[34px] items-center gap-1 rounded-lg bg-white/10 px-2 text-[11px] font-bold text-white transition hover:bg-white/20 disabled:opacity-35"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Lùi</span>
            <span className="text-[#C9A227] tabular-nums">({state.history.length})</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void dispatchAction({ type: 'TOGGLE_COURT_SWAP' })}
            title="Đổi bên sân Trái ↔ Phải"
            className="flex h-[34px] items-center gap-1 rounded-lg bg-white/10 px-2 text-[11px] font-bold text-white transition hover:bg-white/20"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Đổi sân</span>
          </button>

          <button
            type="button"
            onClick={() => setOverlay((cur) => (cur === 'logs' ? null : 'logs'))}
            title="Nhật ký pha bóng"
            className="hidden h-[34px] items-center gap-1 rounded-lg bg-white/10 px-2 text-[11px] font-bold text-white transition hover:bg-white/20 sm:flex"
          >
            <History className="h-3.5 w-3.5" />
            <span className="text-[#C9A227] tabular-nums">{state.logs.length}</span>
          </button>

          <button
            type="button"
            disabled={!computedWinner || saving}
            onClick={() => setOverlay('finish')}
            className={`flex h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-black transition disabled:opacity-45 ${
              setStatus.finished
                ? 'finish-btn-glow bg-[#FACC15] text-[#0F3D2E]'
                : 'bg-[#C9A227] text-[#0F3D2E] hover:bg-amber-400'
            }`}
          >
            <Check className="h-3.5 w-3.5" />
            <span>Chốt</span>
          </button>

          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            title="Toàn màn hình"
            className="hidden h-[34px] w-[34px] items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 sm:flex"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Thu gọn"
            className="flex h-[34px] w-[34px] items-center justify-center rounded-lg bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Multi-set Bo3 Bar */}
      {state.bestOfSets > 1 && (
        <div className="flex shrink-0 items-center justify-center gap-1.5 border-b border-white/10 bg-[#0A291F] px-3 py-1.5">
          {state.sets.map((s, idx) => (
            <button
              key={s.set_number}
              type="button"
              onClick={() => void dispatchAction({ type: 'SWITCH_SET', setIdx: idx }, false)}
              className={`min-h-[28px] rounded-lg px-2.5 text-[11px] font-bold transition ${
                state.activeSetIdx === idx
                  ? 'bg-[#C9A227] text-[#0F3D2E]'
                  : 'bg-white/10 text-slate-200 hover:bg-white/20'
              }`}
            >
              Ván {s.set_number} ({s.score_a}–{s.score_b})
            </button>
          ))}
          {state.sets.length < 3 && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void dispatchAction({ type: 'ADD_SET' })}
              className="flex min-h-[28px] items-center gap-0.5 rounded-lg border border-dashed border-[#C9A227]/60 px-2 text-[11px] font-bold text-[#C9A227]"
            >
              <Plus className="h-3 w-3" /> Ván {state.sets.length + 1}
            </button>
          )}
        </div>
      )}

      {/* B. MAIN ARENA (Portrait stacks Court + 2-col Rails; Landscape runs 3-column horizontal) */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-slate-900 sm:flex-row sm:overflow-hidden">
        {/* Left Rail on Desktop/Landscape */}
        <div className="hidden sm:flex">{renderThumbRail(leftLogical, 'TRÁI')}</div>

        {/* CENTER REALISTIC PICKLEBALL COURT (44ft x 20ft) */}
        <section
          style={{ backgroundColor: theme.surround }}
          className="court-surround-texture relative flex min-h-[225px] flex-1 select-none flex-col items-center justify-center overflow-hidden p-2.5 sm:min-h-0 sm:p-4"
        >
          {/* Floating Status / Alerts */}
          {errorMsg && (
            <div className="absolute top-1.5 left-1/2 z-40 max-w-[90%] -translate-x-1/2 rounded-full border border-red-300 bg-red-600/95 px-3 py-1 text-center text-[11px] font-bold text-white shadow-lg">
              {errorMsg}
            </div>
          )}

          {!errorMsg && setStatus.showMidSwap && (
            <div className="absolute top-1.5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-white/50 bg-[#C9A227] px-3 py-1 text-[11px] font-extrabold text-[#0F3D2E] shadow-lg">
              <span>🔄 Chạm nửa trận ({setStatus.halfMark}đ) — Đổi sân?</span>
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'TOGGLE_COURT_SWAP' })}
                className="rounded-full bg-[#0F3D2E] px-2 py-0.5 text-[10px] font-bold text-white"
              >
                ⇄ Đổi ngay
              </button>
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'DISMISS_MID_BANNER' }, false)}
                className="font-black text-[#0F3D2E]/70 hover:text-[#0F3D2E]"
              >
                ✕
              </button>
            </div>
          )}

          {!errorMsg && !setStatus.showMidSwap && currentSet.score_a === 0 && currentSet.score_b === 0 && (
            <div className="absolute top-1.5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#C9A227]/60 bg-slate-900/90 px-2.5 py-1 text-[10px] font-bold text-white shadow-lg">
              <span className="text-[#C9A227]">Giao đầu:</span>
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'SET_FIRST_SERVER', side: leftLogical })}
                className={`rounded-full px-2 py-0.5 transition ${
                  isLeftServing
                    ? 'bg-[#C9A227] font-black text-[#0F3D2E]'
                    : 'bg-white/10 text-white'
                }`}
              >
                Đội Trái
              </button>
              <button
                type="button"
                onClick={() => void dispatchAction({ type: 'SET_FIRST_SERVER', side: rightLogical })}
                className={`rounded-full px-2 py-0.5 transition ${
                  !isLeftServing
                    ? 'bg-[#C9A227] font-black text-[#0F3D2E]'
                    : 'bg-white/10 text-white'
                }`}
              >
                Đội Phải
              </button>
            </div>
          )}

          {/* 44ft x 20ft COURT CANVAS */}
          <div
            style={{ backgroundColor: theme.court }}
            className="relative flex aspect-[44/20] w-full max-w-[640px] max-h-[265px] items-stretch overflow-visible border-[3px] border-white shadow-2xl"
          >
            {/* LEFT HALF (22ft) */}
            <div className="relative flex h-full w-1/2">
              <div className="flex h-full w-[68.2%] flex-col border-r-[2.5px] border-white">
                {/* Top-Left = Odd/Left box */}
                <div
                  style={{
                    backgroundColor:
                      (isLeftServing && callout.info.serverBox === 'left')
                        ? 'rgba(250, 204, 21, 0.16)'
                        : (!isLeftServing && callout.info.receiverBox === 'left')
                          ? 'rgba(255, 255, 255, 0.12)'
                          : 'transparent',
                  }}
                  className="relative flex h-1/2 w-full items-center border-b-[2.5px] border-white p-1.5"
                >
                  <span className="absolute top-1 left-1.5 text-[8px] font-extrabold uppercase tracking-wider text-white/60 sm:text-[9px]">
                    Ô TRÁI (Lẻ)
                  </span>
                </div>
                {/* Bottom-Left = Even/Right box */}
                <div
                  style={{
                    backgroundColor:
                      (isLeftServing && callout.info.serverBox === 'right')
                        ? 'rgba(250, 204, 21, 0.16)'
                        : (!isLeftServing && callout.info.receiverBox === 'right')
                          ? 'rgba(255, 255, 255, 0.12)'
                          : 'transparent',
                  }}
                  className="relative flex h-1/2 w-full items-center p-1.5"
                >
                  <span className="absolute bottom-1 left-1.5 text-[8px] font-extrabold uppercase tracking-wider text-white/60 sm:text-[9px]">
                    Ô PHẢI (Chẵn)
                  </span>
                </div>
              </div>
              <div
                style={{ backgroundColor: theme.kitchen }}
                className="relative flex h-full w-[31.8%] items-center justify-center"
              >
                <span className="writing-vertical pointer-events-none text-[9px] font-black uppercase tracking-[0.25em] text-white/25">
                  KITCHEN
                </span>
              </div>
            </div>

            {/* 3D CENTER NET */}
            <div className="pointer-events-none absolute top-[-10px] bottom-[-10px] left-1/2 z-20 flex w-[10px] -translate-x-1/2 flex-col items-center">
              <div className="h-[10px] w-[10px] shrink-0 rounded-full border-2 border-slate-400 bg-slate-950 shadow-md" />
              <div className="net-mesh-vertical relative flex w-[8px] flex-1 justify-center border-x border-white/80 shadow-[4px_0_10px_rgba(0,0,0,0.45)]">
                <div className="h-full w-[3px] bg-white shadow-xs" />
              </div>
              <div className="h-[10px] w-[10px] shrink-0 rounded-full border-2 border-slate-400 bg-slate-950 shadow-md" />
            </div>

            {/* RIGHT HALF (22ft) */}
            <div className="relative flex h-full w-1/2">
              <div
                style={{ backgroundColor: theme.kitchen }}
                className="relative flex h-full w-[31.8%] items-center justify-center"
              >
                <span className="writing-vertical pointer-events-none text-[9px] font-black uppercase tracking-[0.25em] text-white/25">
                  KITCHEN
                </span>
              </div>
              <div className="flex h-full w-[68.2%] flex-col border-l-[2.5px] border-white">
                {/* Top-Right = Even/Right box */}
                <div
                  style={{
                    backgroundColor:
                      (!isLeftServing && callout.info.serverBox === 'right')
                        ? 'rgba(250, 204, 21, 0.16)'
                        : (isLeftServing && callout.info.receiverBox === 'right')
                          ? 'rgba(255, 255, 255, 0.12)'
                          : 'transparent',
                  }}
                  className="relative flex h-1/2 w-full items-center justify-end border-b-[2.5px] border-white p-1.5"
                >
                  <span className="absolute top-1 right-1.5 text-[8px] font-extrabold uppercase tracking-wider text-white/60 sm:text-[9px]">
                    Ô PHẢI (Chẵn)
                  </span>
                </div>
                {/* Bottom-Right = Odd/Left box */}
                <div
                  style={{
                    backgroundColor:
                      (!isLeftServing && callout.info.serverBox === 'left')
                        ? 'rgba(250, 204, 21, 0.16)'
                        : (isLeftServing && callout.info.receiverBox === 'left')
                          ? 'rgba(255, 255, 255, 0.12)'
                          : 'transparent',
                  }}
                  className="relative flex h-1/2 w-full items-center justify-end p-1.5"
                >
                  <span className="absolute bottom-1 right-1.5 text-[8px] font-extrabold uppercase tracking-wider text-white/60 sm:text-[9px]">
                    Ô TRÁI (Lẻ)
                  </span>
                </div>
              </div>
            </div>

            {/* SVG DIAGONAL SERVE CURVE + ANIMATED BALL */}
            {serveCurve && (
              <svg
                viewBox="0 0 500 240"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible"
              >
                <defs>
                  <marker
                    id="pickgoGoldArrow"
                    markerWidth="9"
                    markerHeight="9"
                    refX="7"
                    refY="4.5"
                    orient="auto"
                  >
                    <path d="M0,1 L8,4.5 L0,8 Z" fill="#FACC15" />
                  </marker>
                </defs>
                <path
                  d={serveCurve.d}
                  fill="none"
                  stroke="#FACC15"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  className="serve-path-dash"
                  markerEnd="url(#pickgoGoldArrow)"
                />
                <circle r="5.5" fill="#FACC15" stroke="#0F3D2E" strokeWidth="1.5">
                  <animateMotion dur="1.4s" repeatCount="indefinite" path={serveCurve.d} />
                </circle>
              </svg>
            )}

            {/* INTERACTIVE PLAYER TOKENS */}
            <div className="pointer-events-none absolute inset-0 z-30">
              {tokens.map((t) => {
                let ringClass = 'bg-slate-900/90 border-2 border-white/80 text-white';
                if (t.isServer) {
                  ringClass =
                    'bg-[#0F3D2E] border-[2.5px] border-[#FACC15] text-white server-token-glow';
                } else if (t.isReceiver) {
                  ringClass =
                    'bg-slate-900/90 border-2 border-dashed border-emerald-300 text-white';
                } else if (t.isReceiverPartner) {
                  ringClass =
                    'bg-slate-900/80 border-2 border-sky-300/80 text-white';
                }

                const srvNum =
                  state.format === 'doubles' && state.scoringMode === 'side_out'
                    ? ` ${state.serverNumber}`
                    : '';

                return (
                  <button
                    key={t.playerId}
                    type="button"
                    onClick={() =>
                      void dispatchAction({ type: 'SWAP_TEAM_BOXES', side: t.logicalSide })
                    }
                    title="Chạm để đổi ô 2 người đội này"
                    style={{ left: `${t.xPct}%`, top: `${t.yPct}%` }}
                    className={`pointer-events-auto absolute min-w-[56px] max-w-[115px] -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-xl px-2 py-1 text-center shadow-lg transition-all duration-300 hover:scale-105 ${ringClass}`}
                  >
                    {t.isServer && (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-[#FACC15] px-1.5 py-0.5 text-[8px] font-black text-[#0F3D2E] shadow">
                        🏓 GIAO{srvNum}
                      </span>
                    )}
                    {t.isReceiver && (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-emerald-400 px-1.5 py-0.5 text-[8px] font-black text-[#0F3D2E] shadow">
                        ↘ NHẬN
                      </span>
                    )}
                    {t.isReceiverPartner && (
                      <span className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-slate-900/90 px-1 text-[7px] font-bold text-sky-200">
                        SÁT LƯỚI
                      </span>
                    )}
                    <div className="truncate whitespace-nowrap text-[10px] font-extrabold leading-tight sm:text-[11px]">
                      {t.name}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-2 text-[9px] font-extrabold uppercase tracking-wider text-white/80 sm:text-[10px]">
            <span>🪑 {refereeName ? `TT: ${refereeName}` : 'Tự bắt điểm (Mép lưới)'}</span>
            <span className="text-white/40">•</span>
            <span>{matchTitle}</span>
            <span className="hidden text-white/40 sm:inline">•</span>
            <span className="hidden text-emerald-200 sm:inline">{callout.prompt}</span>
          </div>
        </section>

        {/* Right Rail on Desktop/Landscape */}
        <div className="hidden sm:flex">{renderThumbRail(rightLogical, 'PHẢI')}</div>

        {/* Portrait Mobile 2-Column Thumb Controls */}
        <div className="grid grid-cols-2 gap-2 p-2.5 sm:hidden">
          {renderThumbRail(leftLogical, 'TRÁI')}
          {renderThumbRail(rightLogical, 'PHẢI')}
        </div>
      </div>

      {/* OVERLAYS INSIDE CONSOLE */}
      {overlay === 'settings' && (
        <div
          className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-950/75 p-3 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOverlay(null);
          }}
        >
          <div className="w-full max-w-[480px] space-y-3 rounded-2xl bg-white p-4 text-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-sm font-extrabold text-[#0F3D2E]">
                ⚙️ Cài đặt Luật &amp; Mặt Sân
              </h3>
              <button
                type="button"
                onClick={() => setOverlay(null)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600"
              >
                ✕
              </button>
            </div>

            {allowRuleEdit && (() => {
              const normalizedStateBestOf: 1 | 3 = state.bestOfSets >= 3 ? 3 : 1;
              const eff = onApplyRules
                ? draftRule
                : {
                    scoringMode: state.scoringMode,
                    targetScore: state.targetScore,
                    winByTwo: state.winByTwo,
                    capScore: state.capScore,
                    bestOfSets: normalizedStateBestOf,
                  };

              const updateRuleField = (patch: Partial<typeof eff>) => {
                if (onApplyRules) {
                  setRuleSaveError(null);
                  setDraftRule((prev) => {
                    const next = { ...prev, ...patch };
                    if (patch.winByTwo === false) next.capScore = null;
                    if (patch.targetScore && next.capScore && next.capScore <= patch.targetScore) {
                      next.capScore = null;
                    }
                    return next;
                  });
                } else {
                  void dispatchAction({
                    type: 'UPDATE_RULE',
                    scoringMode: patch.scoringMode,
                    targetScore: patch.targetScore,
                    winByTwo: patch.winByTwo,
                    capScore: patch.capScore,
                    bestOfSets: patch.bestOfSets,
                  });
                }
              };

              return (
                <div className="space-y-3 text-xs">
                  {ruleSaveError && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
                      {ruleSaveError}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="font-bold text-slate-500">Chế độ chơi</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateRuleField({ scoringMode: 'side_out' })}
                        className={`min-h-[42px] rounded-xl border px-2.5 py-2 text-xs font-extrabold ${
                          eff.scoringMode === 'side_out'
                            ? 'border-[#C9A227] bg-[#0F3D2E] text-[#C9A227]'
                            : 'border-slate-200 bg-slate-100 text-slate-700'
                        }`}
                      >
                        🌍 Quốc tế (Side-out)
                      </button>
                      <button
                        type="button"
                        onClick={() => updateRuleField({ scoringMode: 'rally' })}
                        className={`min-h-[42px] rounded-xl border px-2.5 py-2 text-xs font-extrabold ${
                          eff.scoringMode === 'rally'
                            ? 'border-[#C9A227] bg-[#0F3D2E] text-[#C9A227]'
                            : 'border-slate-200 bg-slate-100 text-slate-700'
                        }`}
                      >
                        ⚡ Rally
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="font-bold text-slate-500">Mốc điểm</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[11, 15, 21].map((pts) => (
                        <button
                          key={pts}
                          type="button"
                          onClick={() =>
                            updateRuleField({
                              targetScore: pts,
                              capScore:
                                eff.capScore && eff.capScore <= pts ? null : eff.capScore,
                            })
                          }
                          className={`min-h-[42px] rounded-xl border px-2 py-2 text-xs font-extrabold ${
                            eff.targetScore === pts
                              ? 'border-[#C9A227] bg-[#0F3D2E] text-[#C9A227]'
                              : 'border-slate-200 bg-slate-100 text-slate-700'
                          }`}
                        >
                          {pts} điểm
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="font-bold text-slate-500">Luật kết thúc</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateRuleField({ winByTwo: false, capScore: null })}
                        className={`min-h-[42px] rounded-xl border px-2.5 py-2 text-xs font-extrabold ${
                          !eff.winByTwo
                            ? 'border-[#C9A227] bg-[#0F3D2E] text-[#C9A227]'
                            : 'border-slate-200 bg-slate-100 text-slate-700'
                        }`}
                      >
                        Chạm điểm
                      </button>
                      <button
                        type="button"
                        onClick={() => updateRuleField({ winByTwo: true })}
                        className={`min-h-[42px] rounded-xl border px-2.5 py-2 text-xs font-extrabold ${
                          eff.winByTwo
                            ? 'border-[#C9A227] bg-[#0F3D2E] text-[#C9A227]'
                            : 'border-slate-200 bg-slate-100 text-slate-700'
                        }`}
                      >
                        Cách 2 điểm
                      </button>
                    </div>

                    {eff.winByTwo && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {getWaterCapOptions(eff.targetScore).map((capOpt) => (
                          <button
                            key={capOpt ?? 'none'}
                            type="button"
                            onClick={() => updateRuleField({ capScore: capOpt })}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                              eff.capScore === capOpt
                                ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                                : 'border-slate-200 bg-slate-50 text-slate-600'
                            }`}
                          >
                            {capOpt === null ? 'Không trần (∞)' : `Trần ${capOpt}`}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="font-bold text-slate-500">Số set</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateRuleField({ bestOfSets: 1 })}
                        className={`min-h-[42px] rounded-xl border px-2.5 py-2 text-xs font-extrabold ${
                          eff.bestOfSets === 1
                            ? 'border-[#C9A227] bg-[#0F3D2E] text-[#C9A227]'
                            : 'border-slate-200 bg-slate-100 text-slate-700'
                        }`}
                      >
                        1 set (Bo1)
                      </button>
                      <button
                        type="button"
                        onClick={() => updateRuleField({ bestOfSets: 3 })}
                        className={`min-h-[42px] rounded-xl border px-2.5 py-2 text-xs font-extrabold ${
                          eff.bestOfSets === 3
                            ? 'border-[#C9A227] bg-[#0F3D2E] text-[#C9A227]'
                            : 'border-slate-200 bg-slate-100 text-slate-700'
                        }`}
                      >
                        3 set (Bo3)
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
              <button
                type="button"
                onClick={() =>
                  void dispatchAction({
                    type: 'SET_COURT_THEME',
                    theme:
                      state.courtTheme === 'us_open_blue'
                        ? 'nordic_pickgo'
                        : 'us_open_blue',
                  })
                }
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-200"
              >
                <Palette className="h-3.5 w-3.5 text-[#0F3D2E]" />
                <span>Đổi màu sân: {theme.name}</span>
              </button>

              {onApplyRules && allowRuleEdit ? (
                <button
                  type="button"
                  disabled={applyingRules}
                  onClick={async () => {
                    setApplyingRules(true);
                    setRuleSaveError(null);
                    try {
                      const nextPayload: WaterScoringRules = {
                        scoring_mode: draftRule.scoringMode,
                        rally_scoring: draftRule.scoringMode === 'rally',
                        best_of_sets: draftRule.bestOfSets,
                        target_score: draftRule.targetScore,
                        win_by_two: draftRule.winByTwo,
                        cap_score: draftRule.winByTwo ? draftRule.capScore : null,
                      };
                      await onApplyRules(nextPayload);
                      await dispatchAction({
                        type: 'UPDATE_RULE',
                        scoringMode: draftRule.scoringMode,
                        targetScore: draftRule.targetScore,
                        winByTwo: draftRule.winByTwo,
                        capScore: draftRule.winByTwo ? draftRule.capScore : null,
                        bestOfSets: draftRule.bestOfSets,
                      });
                      setOverlay(null);
                    } catch (err) {
                      setRuleSaveError(
                        err instanceof Error ? err.message : 'Không thể cập nhật luật thi đấu.',
                      );
                    } finally {
                      setApplyingRules(false);
                    }
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-5 py-2 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50"
                >
                  {applyingRules && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{applyingRules ? 'Đang lưu...' : '✓ Áp dụng luật'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setOverlay(null)}
                  className="min-h-[44px] rounded-xl bg-[#0F3D2E] px-5 py-2 text-xs font-extrabold text-white"
                >
                  Xong
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {overlay === 'timeout' && (
        <div className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-[320px] space-y-3 rounded-3xl border-2 border-[#C9A227] bg-[#0F3D2E] p-5 text-center text-white shadow-2xl">
            <div className="text-xs font-bold uppercase tracking-wider text-[#C9A227]">
              ⏱ HỘI Ý / TIMEOUT
            </div>
            <div className="text-sm font-extrabold">
              Đội xin hội ý: {timeoutTeamLabel}
            </div>
            <div className="text-6xl font-black text-[#FACC15] tabular-nums">
              {timeoutSeconds}s
            </div>
            <button
              type="button"
              onClick={() => setOverlay(null)}
              className="min-h-[44px] w-full rounded-xl bg-[#C9A227] text-xs font-black text-[#0F3D2E]"
            >
              Tiếp tục trận đấu
            </button>
          </div>
        </div>
      )}

      {overlay === 'logs' && (
        <div
          className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-950/75 p-3 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOverlay(null);
          }}
        >
          <div className="flex max-h-[82vh] w-full max-w-[460px] flex-col rounded-2xl bg-slate-900 p-4 text-white shadow-2xl ring-1 ring-white/15">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="text-sm font-extrabold text-[#FACC15]">
                📜 Nhật ký pha bóng trực tiếp ({state.logs.length} pha)
              </h3>
              <button
                type="button"
                onClick={() => setOverlay(null)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-xs font-bold"
              >
                ✕
              </button>
            </div>
            <div className="mt-2.5 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {state.logs.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">
                  Chưa có pha bóng nào. Bấm +1 ĐIỂM hoặc CHẶN GIAO trên sân.
                </p>
              ) : (
                state.logs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center gap-2 rounded-lg border border-slate-700/60 bg-slate-800/80 px-2.5 py-1.5 text-xs"
                  >
                    <span className="shrink-0 text-[10px] text-slate-400 tabular-nums">
                      {log.timeLabel}
                    </span>
                    <span
                      className={`font-medium ${
                        log.kind === 'fault'
                          ? 'text-amber-300'
                          : log.kind === 'undo'
                            ? 'text-slate-400'
                            : log.kind === 'info'
                              ? 'text-sky-200'
                              : 'text-emerald-300'
                      }`}
                    >
                      {log.text}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {overlay === 'finish' && computedWinner && (
        <div
          className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOverlay(null);
          }}
        >
          <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-5 text-slate-900 shadow-2xl">
            <div className="text-center">
              <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-amber-800">
                Kiểm tra trước khi chốt
              </span>
              <h3 className="mt-2 text-lg font-extrabold text-[#0F3D2E]">
                Đội thắng: {winTeamNames}
              </h3>
              <div className="my-2 text-4xl font-black text-slate-900 tabular-nums">
                {currentSet.score_a} – {currentSet.score_b}
              </div>
              {drinkSummaryText ? (
                <p className="text-xs text-slate-600">
                  Đội thua: <strong>{loseTeamNames}</strong> {drinkSummaryText}
                </p>
              ) : (
                <p className="text-xs text-slate-600">
                  Đội thua: <strong>{loseTeamNames}</strong>
                </p>
              )}
              {!setStatus.finished && (
                <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900">
                  Lưu ý: Tỷ số chưa đạt mốc <strong>{finLbl}</strong> — xác nhận nếu dừng trận sớm.
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => void dispatchAction({ type: 'FLIP_SET_SCORE' })}
              className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 hover:bg-slate-200"
            >
              <ArrowLeftRight className="h-4 w-4" />
              Đảo ngược tỷ số (Nếu bấm nhầm bên)
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setOverlay(null)}
                className="min-h-[48px] rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                Quay lại
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  void onFinalize({
                    sets: state.sets,
                    liveState: extractPickleballLiveStateJson(state),
                    scoringRules: toScoringRulesPayload(state),
                  })
                }
                className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] text-xs font-extrabold text-white disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {finalizeLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {toastMsg && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-[120] -translate-x-1/2 whitespace-nowrap rounded-full border border-[#C9A227]/50 bg-slate-950/95 px-3.5 py-1.5 text-[11px] font-bold text-white shadow-xl">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
