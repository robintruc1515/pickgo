'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Maximize2,
  Minimize2,
  RefreshCw,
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
  computeLinearBracketConnectors,
  formatBracketMatchMetaLine,
  resolveBracketCardTier,
  sanitizeBracketSlotLabel,
  type BracketCardRect,
  type BracketWingColumn,
} from '@/lib/bracket/premium-bracket';
import { BracketConnectorsSvg } from '@/components/bracket/BracketConnectorsSvg';

const BracketExportModal = dynamic(
  () => import('@/components/bracket/BracketExportModal').then((m) => m.BracketExportModal),
  { ssr: false },
);

export interface BracketCategoryOption {
  id: string;
  name: string;
  teamCount?: number;
}

export interface ProBracketViewerProps {
  state: PublicBracketAndDrawState;
  isAdmin?: boolean;
  isOfflineCache?: boolean;
  tvMode?: boolean;
  hideGroupStage?: boolean;
  tournamentLogoUrl?: string | null;
  clubLogoUrl?: string | null;
  teamSubMatches?: TeamBattleSubMatchRow[];
  categoryOptions?: BracketCategoryOption[];
  selectedCategoryId?: string;
  onSelectCategory?: (categoryId: string) => void;
  matchTimeById?: Map<string, string | null>;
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
  if (!m.game_scores || m.game_scores.length === 0) return { s1: '–', s2: '–' };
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

function getRoundDisplayLabel(
  round: number,
  finalRound: number,
  hasThirdPlace: boolean,
  matches: BracketMatchItem[],
): string {
  if (round === finalRound) {
    return hasThirdPlace ? 'Chung kết & Hạng 3' : 'Chung kết';
  }
  if (round === finalRound - 1) return 'Bán kết';
  const metaName = matches[0]?.bracket_meta?.round_name?.trim();
  return metaName || `Vòng ${round}`;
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
  categoryOptions,
  selectedCategoryId,
  onSelectCategory,
  matchTimeById,
  onRefresh,
}: ProBracketViewerProps) {
  const supabase = createClient();
  const [highlightedTeamId, setHighlightedTeamId] = useState<string | null>(null);
  const [showGroupsTab, setShowGroupsTab] = useState<boolean>(false);
  const [activeRound, setActiveRound] = useState<number>(1);
  const [fullTreeMobile, setFullTreeMobile] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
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

  // Desktop / Full-Tree SVG connector refs & layout
  const bracketCanvasRef = useRef<HTMLDivElement | null>(null);
  const cardElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const [connectorLayout, setConnectorLayout] = useState<{
    width: number;
    height: number;
    rects: Map<string, BracketCardRect>;
  }>({ width: 0, height: 0, rects: new Map() });

  // Mobile Round-by-Round Peek SVG connector refs & layout
  const mobileScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileCanvasRef = useRef<HTMLDivElement | null>(null);
  const mobileColRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const mobileCardElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const [mobileConnectorLayout, setMobileConnectorLayout] = useState<{
    width: number;
    height: number;
    rects: Map<string, BracketCardRect>;
  }>({ width: 0, height: 0, rects: new Map() });

  const safeTeams = useMemo(() => safeArray(state?.teams), [state?.teams]);
  const safeMatches = useMemo(() => safeArray(state?.matches), [state?.matches]);
  const safeGroups = useMemo(() => safeArray(state?.groups), [state?.groups]);

  const teamMap = useMemo(() => new Map(safeTeams.map((t) => [t.id, t])), [safeTeams]);
  const activeTeamCount = useMemo(
    () => safeTeams.filter((t) => !t.withdrawn).length,
    [safeTeams],
  );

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

  const mobileRoundColumns = useMemo<BracketWingColumn[]>(() => {
    return roundNumbers.map((r) => {
      const roundItems = koMatches
        .filter((m) => (m.bracket_round ?? m.round) === r)
        .sort((a, b) => {
          const aThird = a.bracket_meta?.is_third_place ? 1 : 0;
          const bThird = b.bracket_meta?.is_third_place ? 1 : 0;
          if (aThird !== bThird) return aThird - bThird;
          return (a.bracket_position ?? a.match_index) - (b.bracket_position ?? b.match_index);
        });
      return { round: r, matches: roundItems };
    });
  }, [koMatches, roundNumbers]);

  const isTeamBattleEvent = Boolean(
    state.event.team_battle_config &&
      typeof state.event.team_battle_config === 'object' &&
      (state.event.team_battle_config as Record<string, unknown>).enabled === true,
  );

  const hasGroupStage =
    !hideGroupStage &&
    (state.event.format === 'rr_to_ko' || state.event.format === 'round_robin_knockout') &&
    safeGroups.length > 0;

  useEffect(() => {
    if (roundNumbers.length > 0 && !roundNumbers.includes(activeRound)) {
      setActiveRound(roundNumbers[0]!);
    }
    if (koMatches.length === 0 && hasGroupStage) {
      setShowGroupsTab(true);
    } else if (koMatches.length > 0 && showGroupsTab && !hasGroupStage) {
      setShowGroupsTab(false);
    }
  }, [activeRound, hasGroupStage, koMatches.length, roundNumbers, showGroupsTab]);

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

      rows.sort(
        (a, b) => b.wins - a.wins || b.diff - a.diff || a.team.name.localeCompare(b.team.name),
      );
      return { group: g, rows };
    });
  }, [groupMatches, safeGroups, teamMap]);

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

  const subMatchesByParent = useMemo(() => {
    const map = new Map<string, TeamBattleSubMatchRow[]>();
    for (const sm of teamSubMatches) {
      const list = map.get(sm.parent_match_id) ?? [];
      list.push(sm);
      map.set(sm.parent_match_id, list);
    }
    return map;
  }, [teamSubMatches]);

  // Measure desktop / full-tree connectors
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

  // Measure mobile peek connectors
  const measureMobileConnectors = useCallback(() => {
    const container = mobileCanvasRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    if (cRect.width === 0 || cRect.height === 0) return;

    const rects = new Map<string, BracketCardRect>();
    mobileCardElMapRef.current.forEach((el, matchId) => {
      if (!el || !el.isConnected) return;
      const eRect = el.getBoundingClientRect();
      if (eRect.width === 0 || eRect.height === 0) return;
      rects.set(matchId, {
        left: eRect.left - cRect.left,
        top: eRect.top - cRect.top,
        width: eRect.width,
        height: eRect.height,
      });
    });

    setMobileConnectorLayout({
      width: container.scrollWidth || container.offsetWidth,
      height: container.scrollHeight || container.offsetHeight,
      rects,
    });
  }, []);

  useLayoutEffect(() => {
    measureConnectors();
    measureMobileConnectors();
    const cleanups: Array<() => void> = [];
    if (typeof ResizeObserver !== 'undefined') {
      if (bracketCanvasRef.current) {
        const ro = new ResizeObserver(() => measureConnectors());
        ro.observe(bracketCanvasRef.current);
        cleanups.push(() => ro.disconnect());
      }
      if (mobileCanvasRef.current) {
        const ro = new ResizeObserver(() => measureMobileConnectors());
        ro.observe(mobileCanvasRef.current);
        cleanups.push(() => ro.disconnect());
      }
    }
    return () => {
      for (const fn of cleanups) fn();
    };
  }, [
    measureConnectors,
    measureMobileConnectors,
    koMatches,
    tvMode,
    fullTreeMobile,
    showGroupsTab,
    highlightedTeamId,
    activeRound,
  ]);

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

  const mobileSvgConnectors = useMemo(
    () =>
      computeLinearBracketConnectors(
        mobileRoundColumns,
        mobileConnectorLayout.rects,
        highlightedMatchIds,
      ),
    [highlightedMatchIds, mobileConnectorLayout.rects, mobileRoundColumns],
  );

  const handleSelectRoundPill = (round: number) => {
    setShowGroupsTab(false);
    setActiveRound(round);
    if (!fullTreeMobile && !tvMode) {
      window.requestAnimationFrame(() => {
        const colEl = mobileColRefs.current.get(round);
        colEl?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
      });
    }
  };

  const handleMobileScroll = () => {
    const scroller = mobileScrollRef.current;
    if (!scroller) return;
    const scrollLeft = scroller.scrollLeft;
    let closestRound = roundNumbers[0] ?? 1;
    let minDist = Number.POSITIVE_INFINITY;
    mobileColRefs.current.forEach((el, r) => {
      const dist = Math.abs(el.offsetLeft - scrollLeft);
      if (dist < minDist) {
        minDist = dist;
        closestRound = r;
      }
    });
    if (closestRound !== activeRound) {
      setActiveRound(closestRound);
    }
  };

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

  const renderMatchCard = (
    m: BracketMatchItem,
    registerMode: 'desktop' | 'mobile' | 'none' = 'none',
  ) => {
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
    const metaLine = formatBracketMatchMetaLine(m, matchTimeById?.get(m.id) ?? null);
    const resolutionText =
      (m.resolution_note ?? m.bracket_meta?.resolution_note ?? '').trim() || null;

    const totalPtsA = m.bracket_meta?.total_points_a;
    const totalPtsB = m.bracket_meta?.total_points_b;
    const hasTotalPts = typeof totalPtsA === 'number' && typeof totalPtsB === 'number';
    const isPointDiffWin = m.bracket_meta?.resolution_method === 'total_point_diff' && hasTotalPts;
    const needsZeroDiffDecision = Boolean(m.bracket_meta?.needs_playoff_or_draw);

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

    const winnerName =
      isCompleted && m.winner_id
        ? sanitizeBracketSlotLabel(teamMap.get(m.winner_id)?.name, 'Đội vô địch')
        : null;

    const refFn =
      registerMode === 'desktop'
        ? (el: HTMLDivElement | null) => {
            if (el) cardElMapRef.current.set(m.id, el);
            else cardElMapRef.current.delete(m.id);
          }
        : registerMode === 'mobile'
          ? (el: HTMLDivElement | null) => {
              if (el) mobileCardElMapRef.current.set(m.id, el);
              else mobileCardElMapRef.current.delete(m.id);
            }
          : undefined;

    const renderTeamRow = (
      teamObj: BracketTeamItem | null | undefined,
      teamId: string | null,
      label: string,
      scoreStr: string,
    ) => {
      const isWinner = isCompleted && Boolean(teamId) && m.winner_id === teamId;
      const isLoser = isCompleted && Boolean(m.winner_id) && m.winner_id !== teamId;
      const isUndecided = !teamObj;

      return (
        <button
          type="button"
          onClick={() => {
            if (teamId) {
              setHighlightedTeamId((prev) => (prev === teamId ? null : teamId));
            }
          }}
          className={`w-full min-h-[34px] flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-left transition ${
            isWinner
              ? 'border-l-[3px] border-[#0F3D2E] bg-[#F2FAF6] font-bold text-[#0F172A]'
              : isLoser
                ? 'border-l-[3px] border-transparent text-slate-400 bg-slate-50/50'
                : 'border-l-[3px] border-transparent text-[#0F172A] hover:bg-slate-50 bg-slate-50/60'
          }`}
        >
          <span
            className={`text-[13.5px] leading-snug truncate ${
              isWinner
                ? 'font-bold text-[#0F172A]'
                : isLoser
                  ? 'font-medium text-slate-400'
                  : isUndecided
                    ? 'font-medium text-slate-500'
                    : 'font-semibold text-[#0F172A]'
            }`}
          >
            {label}
          </span>
          <span
            className={`shrink-0 min-w-[28px] rounded-md px-1.5 py-0.5 text-center text-[13px] font-bold tabular-nums ${
              isWinner
                ? 'bg-[#0F3D2E] text-white'
                : isLoser
                  ? 'text-slate-400'
                  : 'text-slate-700'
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
        ref={refFn}
        className={`relative z-10 rounded-2xl bg-white p-3 shadow-xs transition ${
          tier === 'final'
            ? 'border-2 border-[#C9A227]'
            : 'border border-slate-200/90'
        } ${
          isHighlighted ? 'ring-2 ring-[#0F3D2E]/35 border-[#0F3D2E]' : ''
        } ${isDimmed ? 'opacity-35' : 'opacity-100'}`}
      >
        {(tier === 'final' || tier === 'third_place') && (
          <div className="mb-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-extrabold tracking-wide ${
                tier === 'final'
                  ? 'bg-[#FEF3C7] text-[#92400E] border border-[#C9A227]/50'
                  : 'bg-slate-100 text-slate-700 border border-slate-200'
              }`}
            >
              {tier === 'final' ? '🏆 CHUNG KẾT' : '🥉 TRANH HẠNG 3'}
            </span>
          </div>
        )}

        <div className="mb-2 flex items-center justify-between gap-2 text-[12px]">
          <span className="text-[#0F3D2E] font-bold tabular-nums truncate">
            {metaLine}
          </span>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${
              isLive
                ? 'bg-emerald-100 text-[#0F3D2E]'
                : isCompleted
                  ? 'bg-[#ECFDF5] text-[#0F3D2E]'
                  : 'bg-slate-100 text-slate-600'
            }`}
          >
            {isLive
              ? '● Đang đấu'
              : m.bracket_meta?.is_bye
                ? 'Miễn đấu'
                : isCompleted
                  ? '✓ Đã xong'
                  : 'Chờ đấu'}
          </span>
        </div>

        <div className="space-y-1">
          {renderTeamRow(t1, m.team1_id, labelA, s1)}
          {renderTeamRow(t2, m.team2_id, labelB, s2)}
        </div>

        {isTeamBattleEvent && isPointDiffWin ? (
          <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10.5px] font-bold text-[#0F3D2E] tabular-nums">
            ✓ Thắng hiệu số {Math.max(totalPtsA, totalPtsB)}–{Math.min(totalPtsA, totalPtsB)} (+
            {Math.abs(totalPtsA - totalPtsB)})
          </div>
        ) : isTeamBattleEvent && needsZeroDiffDecision ? (
          <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[10.5px] font-bold text-amber-950 tabular-nums">
            ⚖️ Hòa 2–2 (HS 0{hasTotalPts ? `, ${totalPtsA}–${totalPtsB}` : ''}) — Chờ BTC xác nhận Điểm Vàng
          </div>
        ) : game4HintText ? (
          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-900 leading-snug">
            {game4HintText}
          </div>
        ) : resolutionText ? (
          <div className="mt-2 rounded-lg border border-[#C9A227]/45 bg-[#FFFDF2] px-2 py-1 text-[10px] font-semibold text-[#92400E] leading-snug">
            {resolutionText}
          </div>
        ) : null}

        {isTeamBattleEvent && hasTotalPts && !isPointDiffWin && (
          <div className="mt-1 text-[10px] font-medium text-slate-500 tabular-nums">
            Tổng điểm 4 game: {totalPtsA}–{totalPtsB} (HS{' '}
            {totalPtsA - totalPtsB > 0 ? `+${totalPtsA - totalPtsB}` : totalPtsA - totalPtsB})
          </div>
        )}

        {tier === 'final' && winnerName && (
          <div
            data-testid="bracket-champion-banner"
            className="mt-2 rounded-xl bg-[#FEF3C7] border border-[#C9A227]/60 px-2.5 py-1.5 text-center text-[11px] font-extrabold text-[#0F3D2E]"
          >
            🏆 VÔ ĐỊCH: {winnerName}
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
            className="mt-2 w-full min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 py-1 text-[11px] font-bold text-[#0F3D2E] hover:bg-slate-100 transition"
          >
            {isCompleted ? 'Sửa tỷ số' : 'Nhập tỷ số'}
          </button>
        )}
      </div>
    );
  };

  const singleLineTitle = `${state.event.name}${activeTeamCount > 0 ? ` • ${activeTeamCount} đội` : ''}`;

  return (
    <div
      data-testid="pro-bracket-stage"
      data-bracket-theme="light"
      className="rounded-2xl border border-slate-200/80 bg-[#F8FAFC] text-[#0F172A] shadow-2xs overflow-hidden"
    >
      {/* 1. Compact 44px Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2 min-h-[44px] bg-white border-b border-slate-200/80">
        <div className="min-w-0 flex-1">
          {categoryOptions && categoryOptions.length >= 2 && onSelectCategory ? (
            <select
              aria-label="Chọn nội dung sơ đồ đấu"
              data-testid="bracket-category-select"
              value={selectedCategoryId ?? state.event.id}
              onChange={(e) => onSelectCategory(e.target.value)}
              className="h-9 max-w-full rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 text-[13px] font-bold text-[#0F3D2E] focus:outline-none focus:border-[#0F3D2E] truncate"
            >
              {categoryOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                  {typeof opt.teamCount === 'number' && opt.teamCount > 0
                    ? ` • ${opt.teamCount} đội`
                    : ''}
                </option>
              ))}
            </select>
          ) : (
            <h2 className="text-[14px] font-extrabold text-[#0F3D2E] truncate">
              {singleLineTitle}
            </h2>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!tvMode && koMatches.length > 0 && (
            <button
              type="button"
              data-testid="bracket-full-tree-toggle"
              onClick={() => {
                setShowGroupsTab(false);
                setFullTreeMobile((v) => !v);
              }}
              className={`md:hidden h-9 inline-flex items-center gap-1 rounded-xl border px-2.5 text-[13px] font-semibold whitespace-nowrap transition ${
                fullTreeMobile
                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {fullTreeMobile ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              <span>{fullTreeMobile ? 'Từng vòng' : 'Toàn cảnh'}</span>
            </button>
          )}

          {koMatches.length > 0 && (
            <button
              type="button"
              data-testid="bracket-export-open-btn"
              onClick={() => setExportOpen(true)}
              className="h-9 inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap transition"
            >
              <Download className="h-3.5 w-3.5 text-[#0F3D2E]" />
              <span>Ảnh HD</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. Unified Single Horizontal Pill Strip */}
      {(hasGroupStage || roundNumbers.length > 0) && (
        <div
          data-testid="bracket-round-pills"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar px-3 sm:px-4 pt-3 pb-1"
        >
          {hasGroupStage && (
            <button
              type="button"
              data-testid="bracket-pill-groups"
              onClick={() => {
                setShowGroupsTab(true);
                setFullTreeMobile(false);
              }}
              className={`shrink-0 min-h-[34px] rounded-full px-3.5 text-[12.5px] font-bold border whitespace-nowrap transition ${
                showGroupsTab
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Vòng bảng
            </button>
          )}

          {roundNumbers.map((r) => {
            const rMatches = koMatches.filter((m) => (m.bracket_round ?? m.round) === r);
            const label = getRoundDisplayLabel(r, finalRound, Boolean(thirdPlaceMatch), rMatches);
            const active = !showGroupsTab && activeRound === r;
            return (
              <button
                key={r}
                type="button"
                data-testid={`bracket-pill-round-${r}`}
                onClick={() => handleSelectRoundPill(r)}
                className={`shrink-0 min-h-[34px] rounded-full px-3.5 text-[12.5px] font-bold border whitespace-nowrap transition ${
                  active
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {/* Alerts / Active Highlight */}
      {(isOfflineCache || toastMsg || highlightedTeamId) && (
        <div className="px-3 sm:px-4 pt-2 space-y-2">
          {isOfflineCache && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              <WifiOff className="h-4 w-4 shrink-0" />
              Đang xem bản lưu ngoại tuyến — tự cập nhật khi có mạng
            </div>
          )}

          {toastMsg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-[#0F3D2E]">
              {toastMsg}
            </div>
          )}

          {highlightedTeamId && (
            <button
              type="button"
              data-testid="bracket-clear-highlight-btn"
              onClick={() => setHighlightedTeamId(null)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0F3D2E] px-3 py-1 text-xs font-bold text-white"
            >
              <span>Đang lọc nhánh: {teamMap.get(highlightedTeamId)?.name}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* 3A. Group Stage View (when "Vòng bảng" pill is selected) */}
      {showGroupsTab && hasGroupStage && (
        <div className="p-3 sm:p-4 space-y-3">
          {isAdmin && koMatches.length > 0 && (
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => void handleSyncGroupToKnockout()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#165B43]"
            >
              {syncBusy ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#C9A227]" />
              )}
              <span>Chốt Vòng bảng → Đẩy đội vào Cây Knockout</span>
            </button>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {groupStandings.map(({ group, rows }) => (
              <div
                key={group.id}
                className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs"
              >
                <div className="px-3.5 py-2 bg-[#0F3D2E] flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-white">{group.name}</span>
                  <span className="text-[11px] font-semibold text-[#FDE68A]">
                    Top {state.event.advancing_per_group || 2} đi tiếp
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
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
                        className={`w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-2 text-xs text-left transition ${
                          qualifies ? 'border-l-[3px] border-[#0F3D2E]' : 'border-l-[3px] border-transparent'
                        } ${isSelected ? 'bg-[#ECFDF5]' : 'hover:bg-slate-50'}`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-4 text-center font-bold text-slate-400 tabular-nums">
                            {idx + 1}
                          </span>
                          <span className="font-semibold text-[#0F172A] truncate">
                            {r.team.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0 text-[11px] font-semibold text-slate-500 tabular-nums">
                          <span>
                            {r.wins}T–{r.losses}B
                          </span>
                          <span>{r.diff >= 0 ? `+${r.diff}` : r.diff}</span>
                          <span className="font-extrabold text-[#0F3D2E]">{r.points}đ</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3B. Knockout Bracket Views */}
      {!showGroupsTab && koMatches.length > 0 && (
        <div className="p-3 sm:p-4">
          {/* Mobile Round-by-Round Peek (82% active column + 18% next-column peek with SVG connectors) */}
          {!tvMode && !fullTreeMobile && (
            <div className="md:hidden">
              <div
                ref={mobileScrollRef}
                onScroll={handleMobileScroll}
                className="overflow-x-auto no-scrollbar snap-x snap-mandatory -mx-3 px-3 pb-2"
              >
                <div
                  ref={mobileCanvasRef}
                  className="relative flex items-start gap-6 min-w-max"
                >
                  <BracketConnectorsSvg
                    width={mobileConnectorLayout.width}
                    height={mobileConnectorLayout.height}
                    connectors={mobileSvgConnectors}
                    theme="light"
                    hideDashed={true}
                  />

                  {mobileRoundColumns.map((col) => {
                    const isFinalCol = col.round === finalRound;
                    const winnerMatches = col.matches.filter((m) => !m.bracket_meta?.is_third_place);
                    const thirdMatches = col.matches.filter((m) => Boolean(m.bracket_meta?.is_third_place));
                    const colLabel = getRoundDisplayLabel(
                      col.round,
                      finalRound,
                      Boolean(thirdPlaceMatch),
                      col.matches,
                    );

                    return (
                      <div
                        key={`mob-${col.round}`}
                        ref={(el) => {
                          if (el) mobileColRefs.current.set(col.round, el);
                          else mobileColRefs.current.delete(col.round);
                        }}
                        style={{ width: 'calc(min(82vw, 316px))' }}
                        className="relative z-10 shrink-0 snap-start space-y-2.5"
                      >
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 px-0.5">
                          {colLabel}
                        </div>

                        <div className={`space-y-3 ${isFinalCol ? 'pt-0' : ''}`}>
                          {winnerMatches.map((m) => renderMatchCard(m, 'mobile'))}
                        </div>

                        {thirdMatches.length > 0 && (
                          <div className="pt-3 mt-3 border-t border-dashed border-slate-200 space-y-2.5">
                            {thirdMatches.map((m) => renderMatchCard(m, 'none'))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Desktop / TV / Mobile Full-Tree Symmetric 2-Wing Tree */}
          <div className={`${!tvMode && !fullTreeMobile ? 'hidden md:block' : 'block'}`}>
            {fullTreeMobile && (
              <div className="mb-2 flex items-center justify-end gap-1.5 md:hidden">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700"
                >
                  Khớp
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.15).toFixed(2))))}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="overflow-x-auto pb-2">
              <div
                ref={bracketCanvasRef}
                className="relative flex items-center justify-center gap-8 md:gap-10 min-w-max mx-auto px-2 py-2 origin-top-left transition-transform"
                style={fullTreeMobile ? { transform: `scale(${zoom})` } : undefined}
              >
                <BracketConnectorsSvg
                  width={connectorLayout.width}
                  height={connectorLayout.height}
                  connectors={svgConnectors}
                  theme="light"
                  hideDashed={true}
                />

                {/* Left Wing */}
                {leftWingRounds.map((col) => {
                  const colTitle = getRoundDisplayLabel(
                    col.round,
                    finalRound,
                    Boolean(thirdPlaceMatch),
                    col.matches,
                  );
                  return (
                    <div key={`left-${col.round}`} className="relative z-10 w-[256px] space-y-2.5">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 text-center">
                        {colTitle}
                      </div>
                      <div className="space-y-4">
                        {col.matches.map((m) => renderMatchCard(m, 'desktop'))}
                      </div>
                    </div>
                  );
                })}

                {/* Center: Final + Detached 3rd Place */}
                <div className="relative z-10 w-[276px] md:w-[292px] space-y-4">
                  {finalMatch && renderMatchCard(finalMatch, 'desktop')}
                  {thirdPlaceMatch && (
                    <div className="pt-3 border-t border-dashed border-slate-200">
                      {renderMatchCard(thirdPlaceMatch, 'none')}
                    </div>
                  )}
                </div>

                {/* Right Wing */}
                {rightWingRounds.map((col) => {
                  const colTitle = getRoundDisplayLabel(
                    col.round,
                    finalRound,
                    Boolean(thirdPlaceMatch),
                    col.matches,
                  );
                  return (
                    <div key={`right-${col.round}`} className="relative z-10 w-[256px] space-y-2.5">
                      <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 text-center">
                        {colTitle}
                      </div>
                      <div className="space-y-4">
                        {col.matches.map((m) => renderMatchCard(m, 'desktop'))}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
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

      {/* HD PNG Export Modal (keeps full logo + tournament name on exported poster) */}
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
