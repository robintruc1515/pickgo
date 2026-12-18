'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Moon,
  RefreshCw,
  Sun,
  Trophy,
  Users,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  checkKnockoutEditSafety,
  computeKoGame4PointDiffHint,
  evaluateTeamMatchResult,
  type TeamBattleSubMatchInput,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import type {
  BracketMatchItem,
  BracketTeamItem,
  PublicBracketAndDrawState,
} from '@/lib/draw/group-draw-types';
import { safeArray } from '@/lib/draw/safe-draw-snapshot';
import type { TeamBattleSubMatchRow } from '@/components/tournaments/team-battle-standings-grid';
import {
  buildBracketWingColumns,
  computeBracketConnectors,
  formatBracketParticipantBadge,
  isFestiveBracketTournament,
  resolveBracketCardTier,
  sanitizeBracketSlotLabel,
  type BracketArenaTheme,
  type BracketCardRect,
  type BracketCardTier,
} from '@/lib/bracket/premium-bracket';
import {
  ArenaBackdropDecor,
  BronzeMedal3Svg,
  ChampionshipTrophySvg,
  LaurelWreathSvg,
  TeamShieldSvg,
} from '@/components/bracket/BracketVisuals';
import { BracketConnectorsSvg } from '@/components/bracket/BracketConnectorsSvg';

const BracketExportModal = dynamic(
  () => import('@/components/bracket/BracketExportModal').then((m) => m.BracketExportModal),
  { ssr: false },
);

const BRACKET_THEME_STORAGE_KEY = 'pickgo_bracket_theme_v1';

export interface ProBracketViewerProps {
  state: PublicBracketAndDrawState;
  isAdmin?: boolean;
  isOfflineCache?: boolean;
  tvMode?: boolean;
  hideGroupStage?: boolean;
  tournamentLogoUrl?: string | null;
  clubLogoUrl?: string | null;
  teamSubMatches?: TeamBattleSubMatchRow[];
  onRefresh?: () => Promise<unknown> | void;
}

interface GroupStandingRow {
  team: BracketTeamItem;
  played: number;
  wins: number;
  losses: number;
  diff: number;
  points: number;
}

function getScoreSummary(m: BracketMatchItem): { s1: string; s2: string } {
  if (!m.game_scores || m.game_scores.length === 0) return { s1: '—', s2: '—' };
  if (m.game_scores.length === 1) {
    return {
      s1: String(m.game_scores[0]!.team1_score),
      s2: String(m.game_scores[0]!.team2_score),
    };
  }
  const w1 = m.game_scores.filter((g) => g.team1_score > g.team2_score).length;
  const w2 = m.game_scores.filter((g) => g.team2_score > g.team1_score).length;
  return { s1: String(w1), s2: String(w2) };
}

export function ProBracketViewer({
  state,
  isAdmin = false,
  isOfflineCache = false,
  tvMode = false,
  hideGroupStage = false,
  tournamentLogoUrl = null,
  clubLogoUrl = null,
  teamSubMatches = [],
  onRefresh,
}: ProBracketViewerProps) {
  const supabase = createClient();
  const [highlightedTeamId, setHighlightedTeamId] = useState<string | null>(null);
  const [activeRound, setActiveRound] = useState<number>(1);
  const [fullTreeMobile, setFullTreeMobile] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
  const [theme, setTheme] = useState<BracketArenaTheme>('arena');
  const [groupsExpanded, setGroupsExpanded] = useState<boolean>(false);
  const [logoImgError, setLogoImgError] = useState<boolean>(false);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [syncBusy, setSyncBusy] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Admin quick score modal state
  const [editingMatch, setEditingMatch] = useState<BracketMatchItem | null>(null);
  const [editS1, setEditS1] = useState<string>('11');
  const [editS2, setEditS2] = useState<string>('7');
  const [overrideReason, setOverrideReason] = useState<string>('');
  const [editBusy, setEditBusy] = useState<boolean>(false);
  const [editErr, setEditErr] = useState<string | null>(null);

  // Refs & layout state for SVG connector lines
  const bracketCanvasRef = useRef<HTMLDivElement | null>(null);
  const cardElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const [connectorLayout, setConnectorLayout] = useState<{
    width: number;
    height: number;
    rects: Map<string, BracketCardRect>;
  }>({
    width: 0,
    height: 0,
    rects: new Map(),
  });

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(BRACKET_THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'arena') {
        setTheme(saved);
      }
    } catch {
      // ignore storage errors
    }

    const onThemeEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<BracketArenaTheme>).detail;
      if (detail === 'arena' || detail === 'light') {
        setTheme(detail);
      }
    };
    window.addEventListener('pickgo-arena-theme-change', onThemeEvent);
    return () => window.removeEventListener('pickgo-arena-theme-change', onThemeEvent);
  }, []);

  const toggleTheme = () => {
    const next: BracketArenaTheme = theme === 'arena' ? 'light' : 'arena';
    setTheme(next);
    try {
      window.localStorage.setItem(BRACKET_THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent('pickgo-arena-theme-change', { detail: next }));
  };

  const safeTeams = useMemo(() => safeArray(state?.teams), [state?.teams]);
  const safeMatches = useMemo(() => safeArray(state?.matches), [state?.matches]);
  const safeGroups = useMemo(() => safeArray(state?.groups), [state?.groups]);

  const teamMap = useMemo(() => new Map(safeTeams.map((t) => [t.id, t])), [safeTeams]);

  const groupMatches = useMemo(
    () => safeMatches.filter((m) => m.group_id !== null),
    [safeMatches],
  );

  const koMatches = useMemo(
    () => safeMatches.filter((m) => m.group_id === null),
    [safeMatches],
  );

  const {
    roundNumbers,
    finalRound,
    leftWingRounds,
    rightWingRounds,
    finalMatch,
    thirdPlaceMatch,
  } = useMemo(() => buildBracketWingColumns(koMatches), [koMatches]);

  useEffect(() => {
    if (roundNumbers.length > 0 && !roundNumbers.includes(activeRound)) {
      setActiveRound(roundNumbers[0]!);
    }
  }, [activeRound, roundNumbers]);

  const isTeamBattleEvent = Boolean(
    state.event.team_battle_config &&
      typeof state.event.team_battle_config === 'object' &&
      (state.event.team_battle_config as Record<string, unknown>).enabled === true,
  );

  const isFestive = useMemo(
    () => isFestiveBracketTournament(state.event.tournament_name, state.event.start_date),
    [state.event.start_date, state.event.tournament_name],
  );

  const resolvedLogoUrl = useMemo(
    () =>
      resolveMediaUrl(tournamentLogoUrl) ||
      resolveMediaUrl(clubLogoUrl) ||
      resolveMediaUrl(state.event.club_logo_url) ||
      null,
    [clubLogoUrl, state.event.club_logo_url, tournamentLogoUrl],
  );

  const participantBadgeText = useMemo(
    () =>
      formatBracketParticipantBadge(safeTeams, {
        teamSize: state.event.team_size,
        isTeamBattle: isTeamBattleEvent,
        categoryType: state.event.category_type,
      }),
    [isTeamBattleEvent, safeTeams, state.event.category_type, state.event.team_size],
  );

  // Live Group Standings
  const groupStandings = useMemo(() => {
    return safeGroups.map((g) => {
      const gTeams = safeArray<string>(g.team_ids)
        .map((tid) => teamMap.get(tid))
        .filter((t): t is BracketTeamItem => Boolean(t));
      const gMatches = groupMatches.filter((m) => m.group_id === g.id);

      const rows: GroupStandingRow[] = gTeams.map((team) => {
        let played = 0;
        let wins = 0;
        let losses = 0;
        let diff = 0;

        for (const m of gMatches) {
          if (m.status !== 'completed' && m.status !== 'walkover') continue;
          if (m.team1_id !== team.id && m.team2_id !== team.id) continue;
          played += 1;
          if (m.winner_id === team.id) wins += 1;
          else losses += 1;

          for (const gs of safeArray(m.game_scores)) {
            if (m.team1_id === team.id) diff += gs.team1_score - gs.team2_score;
            else diff += gs.team2_score - gs.team1_score;
          }
        }

        return { team, played, wins, losses, diff, points: wins * 2 };
      });

      rows.sort((a, b) => b.wins - a.wins || b.diff - a.diff || a.team.name.localeCompare(b.team.name));
      return { group: g, rows };
    });
  }, [groupMatches, safeGroups, teamMap]);

  // Path Highlighting helper
  const highlightedMatchIds = useMemo(() => {
    if (!highlightedTeamId) return new Set<string>();
    const set = new Set<string>();
    for (const m of koMatches) {
      if (m.team1_id === highlightedTeamId || m.team2_id === highlightedTeamId) {
        set.add(m.id);
      }
    }
    return set;
  }, [highlightedTeamId, koMatches]);

  // Group sub-matches by parent match for Team Battle live hints (2-1 -> Game 4)
  const subMatchesByParent = useMemo(() => {
    const map = new Map<string, TeamBattleSubMatchRow[]>();
    for (const sm of teamSubMatches) {
      const list = map.get(sm.parent_match_id) ?? [];
      list.push(sm);
      map.set(sm.parent_match_id, list);
    }
    return map;
  }, [teamSubMatches]);

  const measureConnectors = useCallback(() => {
    const container = bracketCanvasRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    if (cRect.width === 0 || cRect.height === 0) return;

    const scale = fullTreeMobile ? zoom : 1;
    const rects = new Map<string, BracketCardRect>();

    cardElMapRef.current.forEach((el, matchId) => {
      if (!el || !el.isConnected) return;
      const eRect = el.getBoundingClientRect();
      if (eRect.width === 0 || eRect.height === 0) return;
      rects.set(matchId, {
        left: (eRect.left - cRect.left) / scale,
        top: (eRect.top - cRect.top) / scale,
        width: eRect.width / scale,
        height: eRect.height / scale,
      });
    });

    setConnectorLayout({
      width: container.offsetWidth,
      height: container.offsetHeight,
      rects,
    });
  }, [fullTreeMobile, zoom]);

  useLayoutEffect(() => {
    measureConnectors();
    const container = bracketCanvasRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureConnectors());
    ro.observe(container);
    return () => ro.disconnect();
  }, [measureConnectors, koMatches, theme, tvMode, fullTreeMobile, groupsExpanded, highlightedTeamId]);

  const svgConnectors = useMemo(
    () =>
      computeBracketConnectors({
        leftWingRounds,
        rightWingRounds,
        finalMatch,
        thirdPlaceMatch,
        rects: connectorLayout.rects,
        highlightedMatchIds,
      }),
    [
      connectorLayout.rects,
      finalMatch,
      highlightedMatchIds,
      leftWingRounds,
      rightWingRounds,
      thirdPlaceMatch,
    ],
  );

  const safetyCheck = useMemo(() => {
    if (!editingMatch) return null;
    const s1Num = Number(editS1);
    const s2Num = Number(editS2);
    if (!Number.isFinite(s1Num) || !Number.isFinite(s2Num) || s1Num === s2Num) return null;
    const newWinnerId = s1Num > s2Num ? editingMatch.team1_id : editingMatch.team2_id;

    const safetyMatches = koMatches.map((m) => ({
      id: m.id,
      matchCode: m.bracket_meta?.match_code ?? m.id,
      status: m.status,
      winnerId: m.winner_id,
      winnerNextMatchCode: m.bracket_meta?.winner_next_match_code ?? null,
      loserNextMatchCode: m.bracket_meta?.loser_next_match_code ?? null,
    }));

    return checkKnockoutEditSafety(safetyMatches, editingMatch.id, newWinnerId);
  }, [editS1, editS2, editingMatch, koMatches]);

  const handleSyncGroupToKnockout = async () => {
    setSyncBusy(true);
    setToastMsg(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('sync_group_standings_to_knockout', {
      p_event_id: state.event.id,
    });
    setSyncBusy(false);
    if (error) {
      setToastMsg(`Lỗi đồng bộ: ${error.message}`);
      return;
    }
    setToastMsg('Đã đẩy các đội nhất/nhì bảng vào nhánh Knockout!');
    await onRefresh?.();
  };

  const handleSaveMatchScore = async () => {
    if (!editingMatch) return;
    const n1 = Number(editS1);
    const n2 = Number(editS2);
    if (!Number.isFinite(n1) || !Number.isFinite(n2) || n1 === n2) {
      setEditErr('Tỷ số hai đội không được bằng nhau.');
      return;
    }
    if (safetyCheck?.requiresDirectorOverride && overrideReason.trim().length < 5) {
      setEditErr('Trận vòng sau đã đấu! Vui lòng nhập lý do Trưởng BTC ghi đè (tối thiểu 5 ký tự).');
      return;
    }

    const winnerId = n1 > n2 ? editingMatch.team1_id : editingMatch.team2_id;
    setEditBusy(true);
    setEditErr(null);

    const idemp = `pro-bracket-${editingMatch.id}-v${editingMatch.version}-${Date.now()}`;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: scoreErr } = await (supabase as any).rpc('submit_match_score', {
      p_idempotency_key: idemp,
      p_match_id: editingMatch.id,
      p_scores: [{ game_number: 1, team1_score: n1, team2_score: n2 }],
      p_winner_id: winnerId,
      p_status: 'completed',
      p_expected_version: editingMatch.version,
      p_reason: editingMatch.status === 'completed' ? overrideReason.trim() || 'Cập nhật tỷ số nhánh' : null,
    });

    if (scoreErr) {
      setEditBusy(false);
      setEditErr(scoreErr.message);
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: advErr } = await (supabase as any).rpc('advance_knockout_match_progression', {
      p_match_id: editingMatch.id,
      p_force_override: Boolean(safetyCheck?.requiresDirectorOverride),
      p_override_reason: overrideReason.trim() || null,
    });

    setEditBusy(false);
    if (advErr) {
      setEditErr(advErr.message);
      return;
    }

    setEditingMatch(null);
    setOverrideReason('');
    await onRefresh?.();
  };

  const renderTierBanner = (tier: BracketCardTier, label: string) => {
    if (tier === 'final') {
      return (
        <div className="mb-2 flex flex-col items-center">
          <ChampionshipTrophySvg className="w-9 h-9 drop-shadow-[0_0_16px_rgba(245,197,66,0.75)] -mb-1" />
          <div className="relative inline-flex items-center justify-center">
            <span
              aria-hidden="true"
              className="hidden sm:block h-3.5 w-3 -mr-1.5 bg-[#9F1239] border-y border-l border-[#F5C542]/70 skew-y-12 rounded-l-xs"
            />
            <span className="relative z-10 rounded-full bg-gradient-to-b from-[#C81E3A] to-[#7F0E22] border border-[#F5C542] px-5 py-1 text-[11px] font-black uppercase tracking-wider text-white shadow-[0_0_18px_rgba(200,30,58,0.65)]">
              {label}
            </span>
            <span
              aria-hidden="true"
              className="hidden sm:block h-3.5 w-3 -ml-1.5 bg-[#9F1239] border-y border-r border-[#F5C542]/70 -skew-y-12 rounded-r-xs"
            />
          </div>
        </div>
      );
    }

    if (tier === 'third_place') {
      return (
        <div className="mb-2 flex items-center justify-center gap-1.5">
          <LaurelWreathSvg className="w-4 h-4 text-[#D4934A]" />
          <BronzeMedal3Svg className="w-6 h-6 shrink-0" />
          <span className="rounded-full bg-gradient-to-b from-[#7C2D12] to-[#431407] border border-[#D4934A]/80 px-3 py-0.5 text-[10.5px] font-black uppercase tracking-wider text-[#FDE68A] shadow-[0_0_14px_rgba(212,147,74,0.4)]">
            {label}
          </span>
          <LaurelWreathSvg mirror className="w-4 h-4 text-[#D4934A]" />
        </div>
      );
    }

    if (tier === 'semifinal') {
      return (
        <div className="mb-2 flex items-center justify-center gap-1">
          <LaurelWreathSvg className="w-4 h-4 text-[#F5C542]" />
          <span className="rounded-full bg-gradient-to-b from-[#1E88E5] to-[#0D47A1] border border-sky-300/80 px-4 py-1 text-[11px] font-black uppercase tracking-wider text-white shadow-[0_0_16px_rgba(56,189,248,0.5)]">
            {label}
          </span>
          <LaurelWreathSvg mirror className="w-4 h-4 text-[#F5C542]" />
        </div>
      );
    }

    return (
      <div className="mb-2 flex items-center justify-center">
        <span
          className={`rounded-full px-3.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider ${
            theme === 'arena'
              ? 'border border-sky-300/40 bg-sky-950/60 text-sky-200'
              : 'border border-slate-300 bg-slate-100 text-[#0F3D2E]'
          }`}
        >
          {label}
        </span>
      </div>
    );
  };

  const renderMatchCard = (m: BracketMatchItem, registerRef = false) => {
    const t1 = m.team1_id ? teamMap.get(m.team1_id) : null;
    const t2 = m.team2_id ? teamMap.get(m.team2_id) : null;
    const labelA = sanitizeBracketSlotLabel(
      t1?.name ?? m.bracket_meta?.source_label_a,
      'Chờ xác định',
    );
    const labelB = sanitizeBracketSlotLabel(
      t2?.name ?? m.bracket_meta?.source_label_b,
      'Chờ xác định',
    );
    const { s1, s2 } = getScoreSummary(m);
    const isCompleted = m.status === 'completed' || m.status === 'walkover';
    const isLive = m.status === 'in_progress';
    const isHighlighted = highlightedTeamId !== null && highlightedMatchIds.has(m.id);
    const isDimmed = highlightedTeamId !== null && !highlightedMatchIds.has(m.id);
    const tier = resolveBracketCardTier(m, finalRound);
    const resolutionText =
      (m.resolution_note ?? m.bracket_meta?.resolution_note ?? '').trim() || null;

    const totalPtsA = m.bracket_meta?.total_points_a;
    const totalPtsB = m.bracket_meta?.total_points_b;
    const hasTotalPts = typeof totalPtsA === 'number' && typeof totalPtsB === 'number';
    const isPointDiffWin = m.bracket_meta?.resolution_method === 'total_point_diff' && hasTotalPts;
    const needsZeroDiffDecision = Boolean(m.bracket_meta?.needs_playoff_or_draw);

    // Optional live Game 4 hint when 2-1 in Team Battle KO
    const childSubs = subMatchesByParent.get(m.id) ?? [];
    let game4HintText: string | null = null;
    if (isTeamBattleEvent && !isCompleted && childSubs.length > 0) {
      const evalInput: TeamBattleSubMatchInput[] = childSubs.map((s) => ({
        id: s.id,
        parentMatchId: s.parent_match_id,
        slotOrder: s.slot_order,
        subCode: s.sub_code,
        subLabel: s.sub_label,
        isTiebreaker: s.is_tiebreaker,
        status: s.status as TeamBattleSubMatchInput['status'],
        scoreA: s.score_a,
        scoreB: s.score_b,
      }));
      const ev = evaluateTeamMatchResult('knockout', evalInput, {
        expectedKnockoutSubMatches: 4,
        koDreambreakerEnabled: false,
      });
      const hint = computeKoGame4PointDiffHint({
        teamAName: labelA,
        teamBName: labelB,
        teamScoreA: ev.teamScoreA,
        teamScoreB: ev.teamScoreB,
        totalPointsA: ev.totalPointsA,
        totalPointsB: ev.totalPointsB,
        regularCompletedCount: ev.regularCompletedCount,
        expectedKnockoutSubMatches: 4,
      });
      game4HintText = hint?.text ?? null;
    }

    const isArena = theme === 'arena';

    const cardSurfaceClass = isArena
      ? tier === 'final'
        ? 'bg-gradient-to-b from-[#541118]/95 via-[#300B12]/95 to-[#1E080D]/95 border-2 border-[#F5C542] shadow-lg md:shadow-[0_0_38px_rgba(245,197,66,0.42),inset_0_0_20px_rgba(245,197,66,0.15)]'
        : tier === 'semifinal'
          ? 'bg-gradient-to-b from-[#0E2A56]/95 to-[#071836]/95 border-2 border-sky-400/80 shadow-md md:shadow-[0_0_24px_rgba(56,189,248,0.32)]'
          : tier === 'third_place'
            ? 'bg-gradient-to-b from-[#2E1E16]/95 to-[#1A120E]/95 border-2 border-[#D4934A]/80 shadow-md md:shadow-[0_0_22px_rgba(212,147,74,0.28)]'
            : 'bg-[#0B1C38]/95 md:bg-[#0B1C38]/85 md:backdrop-blur-md border border-sky-400/35 shadow-sm md:shadow-md'
      : tier === 'final'
        ? 'bg-[#FFFDF5] border-2 border-[#C9A227] shadow-lg'
        : tier === 'semifinal'
          ? 'bg-white border-2 border-sky-500 shadow-md'
          : tier === 'third_place'
            ? 'bg-[#FFFBF2] border-2 border-amber-500 shadow-md'
            : 'bg-white border border-slate-300 shadow-xs';

    const statusBadgeClass = isArena
      ? isLive
        ? 'bg-emerald-500/20 border border-emerald-400/60 text-emerald-300 animate-pulse'
        : isCompleted
          ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-200'
          : 'bg-white/10 border border-white/15 text-slate-300'
      : isLive
        ? 'bg-red-100 text-[#C81E3A] animate-pulse'
        : isCompleted
          ? 'bg-emerald-100 text-[#0F3D2E]'
          : 'bg-slate-100 text-slate-600';

    const winnerName =
      isCompleted && m.winner_id
        ? sanitizeBracketSlotLabel(teamMap.get(m.winner_id)?.name, 'Đội vô địch')
        : null;

    const renderTeamRow = (
      side: 1 | 2,
      teamObj: BracketTeamItem | null | undefined,
      teamId: string | null,
      label: string,
      scoreStr: string,
    ) => {
      const isWinner = isCompleted && Boolean(teamId) && m.winner_id === teamId;
      const isLoser = isCompleted && Boolean(m.winner_id) && m.winner_id !== teamId;
      const shieldVariant =
        tier === 'final'
          ? 'crown'
          : tier === 'semifinal'
            ? side === 1
              ? 'gold'
              : 'silver'
            : 'seed';

      return (
        <button
          type="button"
          onClick={() => {
            if (teamId) {
              setHighlightedTeamId((prev) => (prev === teamId ? null : teamId));
            }
          }}
          className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
            isArena
              ? isWinner
                ? 'border-l-4 border-[#F5C542] bg-[#F5C542]/15 text-white font-extrabold'
                : isLoser
                  ? 'text-slate-400/70 bg-white/[0.03]'
                  : 'text-white hover:bg-white/10 bg-white/[0.05]'
              : isWinner
                ? 'border-l-4 border-[#0F3D2E] bg-[#F2FAF6] font-extrabold text-[#0F172A]'
                : isLoser
                  ? 'text-slate-400 bg-slate-50/70'
                  : 'text-[#0F172A] hover:bg-slate-50 bg-slate-50/60'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <TeamShieldSvg variant={shieldVariant} />
            <span
              className={`leading-tight line-clamp-2 ${
                tier === 'final' ? 'text-sm sm:text-[15px] font-bold' : 'text-xs sm:text-[13px] font-bold'
              } ${!teamObj ? (isArena ? 'italic text-slate-300/80 font-medium' : 'italic text-slate-500 font-medium') : ''}`}
            >
              {label}
            </span>
          </div>
          <span
            className={`shrink-0 min-w-[36px] rounded-lg px-2 py-1 text-center font-extrabold tabular-nums ${
              tier === 'final' ? 'text-sm' : 'text-xs'
            } ${
              isArena
                ? isWinner
                  ? 'bg-[#F5C542] text-[#050D1E]'
                  : tier === 'final'
                    ? 'bg-[#061126]/90 border border-[#F5C542]/45 text-[#FDE68A]'
                    : 'bg-[#061126] border border-white/15 text-white'
                : isWinner
                  ? 'bg-[#0F3D2E] text-white'
                  : 'bg-white border border-slate-200 text-slate-800'
            }`}
          >
            {scoreStr}
          </span>
        </button>
      );
    };

    return (
      <div
        key={m.id}
        data-testid={`bracket-card-${m.bracket_meta?.match_code ?? m.id}`}
        data-bracket-tier={tier}
        ref={
          registerRef
            ? (el) => {
                if (el) cardElMapRef.current.set(m.id, el);
                else cardElMapRef.current.delete(m.id);
              }
            : undefined
        }
        className={`relative z-10 rounded-2xl transition-all ${tier === 'final' ? 'p-3.5' : 'p-3'} ${cardSurfaceClass} ${
          isHighlighted ? 'ring-2 ring-[#F5C542] shadow-[0_0_28px_rgba(245,197,66,0.75)]' : ''
        } ${isDimmed ? 'opacity-30' : 'opacity-100'}`}
      >
        {isArena && tier === 'final' && (
          <div
            aria-hidden="true"
            className="bracket-hero-halo pointer-events-none absolute -inset-3 -z-10 rounded-3xl blur-xl"
            style={{
              background:
                'radial-gradient(circle, rgba(245,197,66,0.32) 0%, rgba(200,30,58,0.16) 55%, transparent 80%)',
            }}
          />
        )}

        <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
          <span
            className={`font-extrabold flex items-center gap-1 ${
              isArena
                ? tier === 'final'
                  ? 'text-[#FDE68A]'
                  : tier === 'third_place'
                    ? 'text-[#FDBA74]'
                    : 'text-sky-200'
                : 'text-[#0F3D2E]'
            }`}
          >
            {m.bracket_meta?.match_code ?? `T${m.match_index}`}
            {m.court_name ? ` · ${m.court_name}` : ''}
          </span>
          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBadgeClass}`}>
            {isLive
              ? '● Đang đấu'
              : m.bracket_meta?.is_bye
                ? 'Miễn đấu (BYE)'
                : isCompleted
                  ? '✓ Xong'
                  : 'Chờ đấu'}
          </span>
        </div>

        <div className="space-y-1.5">
          {renderTeamRow(1, t1, m.team1_id, labelA, s1)}
          {renderTeamRow(2, t2, m.team2_id, labelB, s2)}
        </div>

        {/* Team Battle Point Diff / Game 4 Hint / BTC Golden Point badges */}
        {isTeamBattleEvent && isPointDiffWin ? (
          <div
            className={`mt-2 rounded-lg px-2 py-1 text-[10.5px] font-extrabold tabular-nums ${
              isArena
                ? 'border border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                : 'border border-emerald-300 bg-emerald-50 text-[#0F3D2E]'
            }`}
          >
            ✓ Thắng hiệu số {Math.max(totalPtsA, totalPtsB)}–{Math.min(totalPtsA, totalPtsB)} (+
            {Math.abs(totalPtsA - totalPtsB)})
          </div>
        ) : isTeamBattleEvent && needsZeroDiffDecision ? (
          <div
            className={`mt-2 rounded-lg px-2 py-1 text-[10.5px] font-bold tabular-nums ${
              isArena
                ? 'border border-amber-400/60 bg-amber-500/20 text-[#FDE68A]'
                : 'border border-amber-300 bg-amber-50 text-amber-950'
            }`}
          >
            ⚖️ Hòa 2–2 (HS 0{hasTotalPts ? `, ${totalPtsA}–${totalPtsB}` : ''}) — Chờ BTC xác nhận Điểm Vàng
          </div>
        ) : game4HintText ? (
          <div
            className={`mt-2 rounded-lg px-2 py-1 text-[10px] font-bold leading-snug ${
              isArena
                ? 'border border-[#F5C542]/45 bg-[#F5C542]/15 text-[#FDE68A]'
                : 'border border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            💡 {game4HintText}
          </div>
        ) : resolutionText ? (
          <div
            className={`mt-2 rounded-lg px-2 py-1 text-[10px] font-bold leading-snug ${
              isArena
                ? 'border border-[#F5C542]/40 bg-white/10 text-[#FDE68A]'
                : 'border border-[#C9A227]/60 bg-[#FFFDF2] text-[#92400E]'
            }`}
          >
            {resolutionText}
          </div>
        ) : null}

        {isTeamBattleEvent && hasTotalPts && !isPointDiffWin && (
          <div
            className={`mt-1 text-[10px] font-semibold tabular-nums ${
              isArena ? 'text-slate-300/80' : 'text-slate-500'
            }`}
          >
            Tổng điểm 4 game: {totalPtsA}–{totalPtsB} (HS{' '}
            {totalPtsA - totalPtsB > 0 ? `+${totalPtsA - totalPtsB}` : totalPtsA - totalPtsB})
          </div>
        )}

        {/* Champion Spotlight Strip on Completed Championship Match */}
        {tier === 'final' && winnerName && (
          <div
            data-testid="bracket-champion-banner"
            className="mt-2.5 rounded-xl bg-gradient-to-r from-[#F5C542] via-[#FDE68A] to-[#D99B16] px-2.5 py-1.5 text-center text-[11px] font-black text-[#050D1E] shadow-[0_0_16px_rgba(245,197,66,0.55)]"
          >
            🏆 NHÀ VÔ ĐỊCH: {winnerName}
          </div>
        )}

        {isAdmin && !isTeamBattleEvent && m.team1_id && m.team2_id && !m.bracket_meta?.is_bye && (
          <button
            type="button"
            onClick={() => {
              setEditingMatch(m);
              setEditS1(m.game_scores?.[0] ? String(m.game_scores[0].team1_score) : '11');
              setEditS2(m.game_scores?.[0] ? String(m.game_scores[0].team2_score) : '7');
              setEditErr(null);
            }}
            className={`mt-2 w-full min-h-[34px] rounded-xl py-1 text-[11px] font-extrabold transition ${
              isArena
                ? 'border border-white/20 bg-white/10 text-white hover:bg-white/20'
                : 'border border-slate-200 bg-slate-50 text-[#0F3D2E] hover:bg-slate-100'
            }`}
          >
            {isCompleted ? 'Sửa tỷ số' : 'Nhập tỷ số'}
          </button>
        )}
      </div>
    );
  };

  const isArena = theme === 'arena';

  return (
    <div
      data-testid="pro-bracket-stage"
      data-bracket-theme={theme}
      className={`relative overflow-hidden rounded-3xl transition-colors ${
        isArena
          ? 'border border-sky-400/25 bg-gradient-to-b from-[#050D1E] via-[#0A1A3A] to-[#071329] text-white shadow-2xl'
          : 'border border-slate-200 bg-[#F8FAFC] text-[#0F172A] shadow-sm'
      } ${tvMode ? 'p-4 sm:p-6' : 'p-3 sm:p-5'} space-y-4`}
    >
      <ArenaBackdropDecor isFestive={isFestive} theme={theme} />

      {/* Broadcast / Arena Header */}
      <div className="relative z-10 grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-3 pb-3 border-b border-white/10">
        {/* Left: Broadcast Title + Knock-out Ribbon */}
        <div className="flex flex-col items-start gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              className={`text-lg sm:text-xl md:text-2xl font-black italic uppercase tracking-wide ${
                isArena ? 'text-white drop-shadow-[0_2px_10px_rgba(56,189,248,0.35)]' : 'text-[#0F3D2E]'
              }`}
            >
              SƠ ĐỒ THI ĐẤU
            </h2>
            <span className="-skew-x-12 rounded-md bg-gradient-to-r from-[#F5C542] to-[#D99B16] px-2.5 py-0.5 text-[10.5px] font-black uppercase tracking-wider text-[#0A1628] shadow-sm">
              <span className="inline-block skew-x-12">VÒNG KNOCK-OUT</span>
            </span>
          </div>
          <p className={`text-xs font-semibold truncate max-w-full ${isArena ? 'text-sky-200/85' : 'text-slate-600'}`}>
            {state.event.name}
          </p>
        </div>

        {/* Center: Dynamic Tournament Logo */}
        <div className="flex flex-col items-center justify-center text-center order-first md:order-none">
          {resolvedLogoUrl && !logoImgError ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={resolvedLogoUrl}
              alt={state.event.tournament_name}
              onError={() => setLogoImgError(true)}
              className="h-14 sm:h-16 md:h-20 w-auto object-contain drop-shadow-[0_0_20px_rgba(245,197,66,0.45)]"
            />
          ) : (
            <div className="h-14 w-14 rounded-2xl border border-[#F5C542]/50 bg-[#0E2A56]/70 flex items-center justify-center shadow-[0_0_20px_rgba(245,197,66,0.3)]">
              <ChampionshipTrophySvg className="w-9 h-9" />
            </div>
          )}
          <span
            className={`mt-1 text-[11px] font-extrabold tracking-wide uppercase max-w-[260px] truncate ${
              isArena ? 'text-[#FDE68A]' : 'text-[#0F3D2E]'
            }`}
          >
            {state.event.tournament_name}
          </span>
        </div>

        {/* Right: Participant Glass Badge + Arena Actions */}
        <div className="flex flex-wrap items-center justify-start md:justify-end gap-2">
          <div
            data-testid="bracket-participant-badge"
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-black tracking-wide ${
              isArena
                ? 'border border-[#F5C542]/55 bg-[#0B1C38]/95 md:bg-white/10 md:backdrop-blur-md text-[#FDE68A]'
                : 'border border-[#C9A227]/60 bg-amber-50 text-[#0F3D2E]'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-[#F5C542]" />
            <span>{participantBadgeText}</span>
          </div>

          <button
            type="button"
            data-testid="bracket-theme-toggle"
            aria-pressed={isArena}
            onClick={toggleTheme}
            className={`min-h-[36px] inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold transition ${
              isArena
                ? 'border border-white/20 bg-white/10 text-slate-100 hover:bg-white/20'
                : 'border border-slate-300 bg-white text-[#0F3D2E] hover:bg-slate-100'
            }`}
          >
            {isArena ? <Sun className="h-3.5 w-3.5 text-[#F5C542]" /> : <Moon className="h-3.5 w-3.5 text-[#0F3D2E]" />}
            <span>{isArena ? 'Nền sáng' : 'Sân khấu Pro'}</span>
          </button>

          {!tvMode && koMatches.length > 0 && (
            <button
              type="button"
              data-testid="bracket-full-tree-toggle"
              onClick={() => setFullTreeMobile((v) => !v)}
              className={`md:hidden min-h-[36px] inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold transition ${
                isArena
                  ? 'border border-sky-400/40 bg-sky-500/15 text-sky-100'
                  : 'border border-slate-300 bg-white text-[#0F3D2E]'
              }`}
            >
              {fullTreeMobile ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              <span>{fullTreeMobile ? 'Từng vòng' : 'Toàn cảnh'}</span>
            </button>
          )}

          {koMatches.length > 0 && (
            <button
              type="button"
              data-testid="bracket-export-open-btn"
              onClick={() => setExportOpen(true)}
              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#F5C542] to-[#D99B16] px-3 py-1.5 text-xs font-black text-[#050D1E] shadow-[0_0_14px_rgba(245,197,66,0.35)] hover:brightness-105"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>Xuất ảnh HD</span>
            </button>
          )}
        </div>
      </div>

      {/* Offline & Action Feedback */}
      <div className="relative z-10 space-y-2">
        {isOfflineCache && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" />
            Đang xem bản lưu ngoại tuyến — tự cập nhật khi có mạng
          </div>
        )}

        {toastMsg && (
          <div className="rounded-xl border border-emerald-400/50 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200">
            {toastMsg}
          </div>
        )}

        {highlightedTeamId && (
          <div className="flex items-center justify-between">
            <button
              type="button"
              data-testid="bracket-clear-highlight-btn"
              onClick={() => setHighlightedTeamId(null)}
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#F5C542] to-[#D99B16] px-3.5 py-1.5 text-xs font-black text-[#050D1E] shadow-[0_0_14px_rgba(245,197,66,0.55)]"
            >
              <span>🔍 Đang theo dõi: {teamMap.get(highlightedTeamId)?.name}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Layer 1: Collapsible Group Stage Tables (only for rr_to_ko / round_robin_knockout when not hidden) */}
      {!hideGroupStage &&
        (state.event.format === 'rr_to_ko' || state.event.format === 'round_robin_knockout') &&
        groupStandings.length > 0 && (
        <div
          className={`relative z-10 rounded-2xl border md:backdrop-blur-md p-3 space-y-3 ${
            isArena ? 'bg-[#0B1C38]/95 md:bg-white/5 border-white/10' : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setGroupsExpanded((v) => !v)}
              className={`inline-flex items-center gap-1.5 text-xs sm:text-sm font-extrabold ${
                isArena ? 'text-white' : 'text-[#0F3D2E]'
              }`}
            >
              <span>
                Vòng Bảng ({groupStandings.length} bảng · Top {state.event.advancing_per_group || 2} đi tiếp)
              </span>
              {groupsExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {isAdmin && koMatches.length > 0 && (
              <button
                type="button"
                disabled={syncBusy}
                onClick={() => void handleSyncGroupToKnockout()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F3D2E] border border-[#F5C542]/45 px-3 py-1.5 text-xs font-bold text-white hover:bg-[#165B43]"
              >
                {syncBusy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 text-[#F5C542]" />}
                Chốt Vòng bảng → Đẩy đội vào Cây Knockout
              </button>
            )}
          </div>

          {groupsExpanded && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {groupStandings.map(({ group, rows }) => (
                <div
                  key={group.id}
                  className={`rounded-2xl border overflow-hidden ${
                    isArena ? 'border-white/15 bg-[#071329]/80' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div
                    className={`px-3.5 py-2 flex items-center justify-between ${
                      isArena ? 'bg-[#0E2A56]' : 'bg-[#0F3D2E]'
                    }`}
                  >
                    <span className="text-xs font-extrabold text-white">{group.name}</span>
                    <span className="text-[11px] font-semibold text-[#FDE68A]">
                      Top {state.event.advancing_per_group || 2} vào Knockout
                    </span>
                  </div>
                  <div className={`divide-y ${isArena ? 'divide-white/10' : 'divide-slate-100'}`}>
                    {rows.map((r, idx) => {
                      const qualifies = idx < (state.event.advancing_per_group || 2);
                      const isSelected = highlightedTeamId === r.team.id;
                      return (
                        <button
                          key={r.team.id}
                          type="button"
                          onClick={() =>
                            setHighlightedTeamId((prev) => (prev === r.team.id ? null : r.team.id))
                          }
                          className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-left transition ${
                            qualifies ? 'border-l-4 border-[#F5C542]' : ''
                          } ${
                            isSelected
                              ? 'bg-[#F5C542]/20'
                              : isArena
                                ? 'hover:bg-white/5 text-white'
                                : 'hover:bg-slate-50 text-[#0F172A]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-5 text-center font-bold text-slate-400 tabular-nums">
                              {idx + 1}
                            </span>
                            <span className="font-bold truncate">{r.team.name}</span>
                            {qualifies && (
                              <span
                                className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                  isArena
                                    ? 'bg-emerald-500/20 text-emerald-200'
                                    : 'bg-[#ECFDF5] text-[#0F3D2E]'
                                }`}
                              >
                                Vé KO
                              </span>
                            )}
                          </div>
                          <div
                            className={`flex items-center gap-3 shrink-0 text-[11px] font-semibold tabular-nums ${
                              isArena ? 'text-slate-300' : 'text-slate-600'
                            }`}
                          >
                            <span>{r.wins}T–{r.losses}B</span>
                            <span>{r.diff >= 0 ? `+${r.diff}` : r.diff}</span>
                            <span className={`font-extrabold ${isArena ? 'text-[#F5C542]' : 'text-[#0F3D2E]'}`}>
                              {r.points}đ
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Layer 2: Knockout Bracket */}
      {koMatches.length > 0 && (
        <div className="relative z-10 space-y-3">
          {/* Mobile Round-by-Round Peek (< 768px when not fullTreeMobile & not tvMode) */}
          {!tvMode && !fullTreeMobile && (
            <div className="md:hidden space-y-3">
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {roundNumbers.map((r) => {
                  const firstM = koMatches.find((m) => (m.bracket_round ?? m.round) === r);
                  const isFinTab = r === finalRound;
                  const label =
                    isFinTab && thirdPlaceMatch
                      ? '🏆 Chung kết & Hạng 3'
                      : isFinTab
                        ? '🏆 Chung kết'
                        : firstM?.bracket_meta?.round_name ?? `Vòng ${r}`;
                  const active = activeRound === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setActiveRound(r)}
                      className={`shrink-0 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                        active
                          ? isFinTab
                            ? 'bg-gradient-to-r from-[#C81E3A] to-[#7F0E22] border border-[#F5C542] text-white shadow-[0_0_12px_rgba(245,197,66,0.4)]'
                            : isArena
                              ? 'bg-[#1E88E5] border border-sky-300/70 text-white shadow-[0_0_12px_rgba(56,189,248,0.4)]'
                              : 'bg-[#0F3D2E] text-white'
                          : isFinTab
                            ? isArena
                              ? 'bg-white/10 border border-[#F5C542]/50 text-[#FDE68A]'
                              : 'bg-amber-50 border border-[#C9A227] text-[#0F3D2E]'
                            : isArena
                              ? 'bg-white/10 border border-white/15 text-slate-200'
                              : 'bg-white border border-slate-200 text-slate-700'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* Active round (88%) + Next round peek */}
              <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2">
                {roundNumbers
                  .filter((r) => r >= activeRound)
                  .slice(0, 2)
                  .map((r, idx) => {
                    const rMatches = koMatches
                      .filter((m) => (m.bracket_round ?? m.round) === r)
                      .sort((a, b) => (a.bracket_position ?? a.match_index) - (b.bracket_position ?? b.match_index));
                    const roundLabel =
                      r === finalRound && thirdPlaceMatch
                        ? 'CHUNG KẾT & TRANH HẠNG 3'
                        : rMatches[0]?.bracket_meta?.round_name ?? `Vòng ${r}`;
                    return (
                      <div
                        key={r}
                        className={`shrink-0 snap-start space-y-2.5 ${
                          idx === 0 ? 'w-[88%]' : 'w-[78%] opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-extrabold">
                          <span className={isArena ? 'text-sky-200' : 'text-[#0F3D2E]'}>{roundLabel}</span>
                          {idx === 0 && roundNumbers.includes(r + 1) && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-[#F5C542]">
                              <span>Tiếp theo</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                        {rMatches.map((m) => {
                          const t = resolveBracketCardTier(m, finalRound);
                          return (
                            <div key={m.id}>
                              {(t === 'final' || t === 'third_place') &&
                                renderTierBanner(t, t === 'final' ? 'CHUNG KẾT' : 'TRANH HẠNG 3')}
                              {renderMatchCard(m, false)}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Desktop / TV / Mobile Full-Tree Zoomable Symmetric 2-Wing Tree + Luminous SVG Connectors */}
          <div className={`${!tvMode && !fullTreeMobile ? 'hidden md:block' : 'block'}`}>
            {fullTreeMobile && (
              <div className="mb-2 flex items-center justify-end gap-1.5 md:hidden">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
                  className={`rounded-lg border p-1.5 ${
                    isArena ? 'border-white/20 bg-white/10 text-white' : 'border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                    isArena ? 'border-white/20 bg-white/10 text-white' : 'border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  Khớp màn hình
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.15).toFixed(2))))}
                  className={`rounded-lg border p-1.5 ${
                    isArena ? 'border-white/20 bg-white/10 text-white' : 'border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="overflow-x-auto pb-2">
              <div
                ref={bracketCanvasRef}
                className="relative flex items-center justify-center gap-8 md:gap-12 min-w-max mx-auto px-3 py-4 origin-top-left transition-transform"
                style={fullTreeMobile ? { transform: `scale(${zoom})` } : undefined}
              >
                <BracketConnectorsSvg
                  width={connectorLayout.width}
                  height={connectorLayout.height}
                  connectors={svgConnectors}
                  theme={theme}
                />

                {/* Left Wing */}
                {leftWingRounds.map((col) => {
                  const firstMatch = col.matches[0];
                  const colTier = firstMatch ? resolveBracketCardTier(firstMatch, finalRound) : 'early';
                  const colTitle =
                    colTier === 'semifinal'
                      ? 'BÁN KẾT'
                      : firstMatch?.bracket_meta?.round_name ?? `Vòng ${col.round}`;
                  return (
                    <div key={`left-${col.round}`} className="relative z-10 w-[256px] space-y-3">
                      {renderTierBanner(colTier, colTitle)}
                      <div className="space-y-5">
                        {col.matches.map((m) => renderMatchCard(m, true))}
                      </div>
                    </div>
                  );
                })}

                {/* Center: Championship Hero + 3rd Place below */}
                <div className="relative z-10 w-[292px] md:w-[306px] space-y-5">
                  {finalMatch && (
                    <div>
                      {renderTierBanner('final', 'CHUNG KẾT')}
                      {renderMatchCard(finalMatch, true)}
                    </div>
                  )}
                  {thirdPlaceMatch && (
                    <div
                      className={`pt-4 border-t border-dashed ${
                        isArena ? 'border-[#F5C542]/40' : 'border-amber-400'
                      }`}
                    >
                      {renderTierBanner('third_place', 'TRANH HẠNG 3')}
                      {renderMatchCard(thirdPlaceMatch, true)}
                    </div>
                  )}
                </div>

                {/* Right Wing */}
                {rightWingRounds.map((col) => {
                  const firstMatch = col.matches[0];
                  const colTier = firstMatch ? resolveBracketCardTier(firstMatch, finalRound) : 'early';
                  const colTitle =
                    colTier === 'semifinal'
                      ? 'BÁN KẾT'
                      : firstMatch?.bracket_meta?.round_name ?? `Vòng ${col.round}`;
                  return (
                    <div key={`right-${col.round}`} className="relative z-10 w-[256px] space-y-3">
                      {renderTierBanner(colTier, colTitle)}
                      <div className="space-y-5">
                        {col.matches.map((m) => renderMatchCard(m, true))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Quick Score & Lock Guard Modal */}
      {editingMatch && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          onClick={() => setEditingMatch(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white text-[#0F172A] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-base font-extrabold text-[#0F3D2E]">
              Cập nhật tỷ số {editingMatch.bracket_meta?.match_code ?? ''}
            </h4>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700 truncate block">
                  {teamMap.get(editingMatch.team1_id ?? '')?.name ?? 'Đội 1'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={editS1}
                  onChange={(e) => setEditS1(e.target.value)}
                  className="w-full h-11 rounded-xl border border-slate-200 px-3 text-center text-lg font-black tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700 truncate block">
                  {teamMap.get(editingMatch.team2_id ?? '')?.name ?? 'Đội 2'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={editS2}
                  onChange={(e) => setEditS2(e.target.value)}
                  className="w-full h-11 rounded-xl border border-slate-200 px-3 text-center text-lg font-black tabular-nums"
                />
              </div>
            </div>

            {safetyCheck?.requiresDirectorOverride && (
              <div className="rounded-xl border border-red-300 bg-red-50 p-3 space-y-2 text-xs text-red-800">
                <p className="font-extrabold flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-[#C81E3A]" />
                  Cảnh báo khóa sửa điểm vòng kế tiếp!
                </p>
                <p>
                  Trận vòng sau (<strong>{safetyCheck.impactedMatchCodes.join(', ')}</strong>) đã có trạng thái đang đấu hoặc đã xong. Trưởng BTC cần nhập lý do ghi đè để lưu Nhật ký:
                </p>
                <input
                  type="text"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Nhập lý do sửa kết quả (tối thiểu 5 ký tự)..."
                  className="w-full h-10 rounded-lg border border-red-200 bg-white px-2.5 text-xs text-[#0F172A]"
                />
              </div>
            )}

            {editErr && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                {editErr}
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEditingMatch(null)}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={editBusy}
                onClick={() => void handleSaveMatchScore()}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] text-xs font-extrabold text-white hover:bg-[#165B43]"
              >
                {editBusy ? 'Đang lưu & đẩy nhánh...' : 'Lưu kết quả'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HD PNG Export Modal */}
      <BracketExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        tournamentName={state.event.tournament_name}
        eventName={state.event.name}
        clubName={state.event.club_name}
        rngSeed={state.active_draw?.rng_seed ?? null}
        tournamentLogoUrl={tournamentLogoUrl}
        clubLogoUrl={clubLogoUrl ?? state.event.club_logo_url}
        startDate={state.event.start_date}
        teamSize={state.event.team_size}
        categoryType={state.event.category_type}
        isTeamBattle={isTeamBattleEvent}
        matches={safeMatches}
        teams={safeTeams}
      />
    </div>
  );
}
