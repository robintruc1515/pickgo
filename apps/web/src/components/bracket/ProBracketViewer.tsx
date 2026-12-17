'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  RefreshCw,
  Trophy,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { checkKnockoutEditSafety } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
const BracketExportModal = dynamic(
  () => import('@/components/bracket/BracketExportModal').then((m) => m.BracketExportModal),
  { ssr: false },
);
import type {
  BracketMatchItem,
  BracketTeamItem,
  PublicBracketAndDrawState,
} from '@/lib/draw/group-draw-types';
import { safeArray } from '@/lib/draw/safe-draw-snapshot';

export interface ProBracketViewerProps {
  state: PublicBracketAndDrawState;
  isAdmin?: boolean;
  isOfflineCache?: boolean;
  tvMode?: boolean;
  hideGroupStage?: boolean;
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
  onRefresh,
}: ProBracketViewerProps) {
  const supabase = createClient();
  const [highlightedTeamId, setHighlightedTeamId] = useState<string | null>(null);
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

  const safeTeams = useMemo(() => safeArray(state?.teams), [state?.teams]);
  const safeMatches = useMemo(() => safeArray(state?.matches), [state?.matches]);
  const safeGroups = useMemo(() => safeArray(state?.groups), [state?.groups]);

  const teamMap = useMemo(
    () => new Map(safeTeams.map((t) => [t.id, t])),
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

  const roundNumbers = useMemo(() => {
    const nums = Array.from(
      new Set(koMatches.map((m) => m.bracket_round ?? m.round)),
    ).sort((a, b) => a - b);
    return nums;
  }, [koMatches]);

  const finalRound = roundNumbers[roundNumbers.length - 1] ?? 1;

  // Compute live group standings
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

  const renderMatchCard = (m: BracketMatchItem) => {
    const t1 = m.team1_id ? teamMap.get(m.team1_id) : null;
    const t2 = m.team2_id ? teamMap.get(m.team2_id) : null;
    const labelA = t1?.name ?? m.bracket_meta?.source_label_a ?? 'Chờ xác định';
    const labelB = t2?.name ?? m.bracket_meta?.source_label_b ?? 'Chờ xác định';
    const { s1, s2 } = getScoreSummary(m);
    const isCompleted = m.status === 'completed' || m.status === 'walkover';
    const isLive = m.status === 'in_progress';
    const isHighlighted = highlightedTeamId !== null && highlightedMatchIds.has(m.id);
    const isDimmed = highlightedTeamId !== null && !highlightedMatchIds.has(m.id);
    const isFinal =
      m.bracket_meta?.match_code === 'CK' || m.bracket_meta?.match_code === 'KO-FINAL';
    const isThird = Boolean(m.bracket_meta?.is_third_place);
    const resolutionText =
      (m.resolution_note ?? m.bracket_meta?.resolution_note ?? '').trim() || null;
    const isTeamBattleEvent = Boolean(
      state.event.team_battle_config &&
        typeof state.event.team_battle_config === 'object' &&
        (state.event.team_battle_config as Record<string, unknown>).enabled === true,
    );
    const totalPtsA = m.bracket_meta?.total_points_a;
    const totalPtsB = m.bracket_meta?.total_points_b;
    const hasTotalPts = typeof totalPtsA === 'number' && typeof totalPtsB === 'number';
    const isPointDiffWin = m.bracket_meta?.resolution_method === 'total_point_diff' && hasTotalPts;
    const needsZeroDiffDecision = Boolean(m.bracket_meta?.needs_playoff_or_draw);

    return (
      <div
        key={m.id}
        className={`rounded-2xl border bg-white p-3 shadow-xs transition-all ${
          isHighlighted
            ? 'border-2 border-[#C9A227] ring-2 ring-[#0F3D2E]/20'
            : isFinal
              ? 'border-2 border-[#C9A227] bg-[#FFFDF5]'
              : isThird
                ? 'border-amber-300 bg-[#FFFBF2]'
                : 'border-slate-200'
        } ${isDimmed ? 'opacity-35' : 'opacity-100'}`}
      >
        <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
          <span className="font-extrabold text-[#0F3D2E] flex items-center gap-1">
            {isFinal && <Trophy className="h-3.5 w-3.5 text-[#C9A227]" />}
            {m.bracket_meta?.match_code ?? `T${m.match_index}`}
            {m.court_name ? ` · ${m.court_name}` : ''}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
              isLive
                ? 'bg-red-100 text-[#C81E3A] animate-pulse'
                : isCompleted
                  ? 'bg-emerald-100 text-[#0F3D2E]'
                  : 'bg-slate-100 text-slate-500'
            }`}
          >
            {isLive ? '● Đang đấu' : m.bracket_meta?.is_bye ? 'Miễn đấu' : isCompleted ? '✓ Xong' : 'Chờ đấu'}
          </span>
        </div>

        {/* Team 1 */}
        <button
          type="button"
          onClick={() => {
            if (m.team1_id) {
              setHighlightedTeamId((prev) => (prev === m.team1_id ? null : m.team1_id));
            }
          }}
          className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
            isCompleted && m.winner_id === m.team1_id
              ? 'border-l-4 border-[#0F3D2E] bg-[#F2FAF6] font-extrabold text-[#0F172A]'
              : isCompleted && m.winner_id && m.winner_id !== m.team1_id
                ? 'text-[#94A3B8]'
                : 'text-[#0F172A] font-semibold'
          }`}
        >
          <span className={`truncate ${!t1 ? 'italic text-slate-400 font-normal' : ''}`}>
            {labelA}
          </span>
          <span className="shrink-0 font-bold tabular-nums">{s1}</span>
        </button>

        {/* Team 2 */}
        <button
          type="button"
          onClick={() => {
            if (m.team2_id) {
              setHighlightedTeamId((prev) => (prev === m.team2_id ? null : m.team2_id));
            }
          }}
          className={`mt-1 w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
            isCompleted && m.winner_id === m.team2_id
              ? 'border-l-4 border-[#0F3D2E] bg-[#F2FAF6] font-extrabold text-[#0F172A]'
              : isCompleted && m.winner_id && m.winner_id !== m.team2_id
                ? 'text-[#94A3B8]'
                : 'text-[#0F172A] font-semibold'
          }`}
        >
          <span className={`truncate ${!t2 ? 'italic text-slate-400 font-normal' : ''}`}>
            {labelB}
          </span>
          <span className="shrink-0 font-bold tabular-nums">{s2}</span>
        </button>

        {isTeamBattleEvent && isPointDiffWin ? (
          <div className="mt-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10.5px] font-extrabold text-[#0F3D2E] tabular-nums">
            ✓ Thắng hiệu số {Math.max(totalPtsA, totalPtsB)}–{Math.min(totalPtsA, totalPtsB)} (+
            {Math.abs(totalPtsA - totalPtsB)})
          </div>
        ) : isTeamBattleEvent && needsZeroDiffDecision ? (
          <div className="mt-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[10.5px] font-bold text-amber-950 tabular-nums">
            ⚖️ Hòa 2–2 (HS 0{hasTotalPts ? `, ${totalPtsA}–${totalPtsB}` : ''}) — Chờ BTC xác nhận Điểm Vàng
          </div>
        ) : resolutionText ? (
          <div className="mt-1.5 rounded-lg border border-[#C9A227]/60 bg-[#FFFDF2] px-2 py-1 text-[10px] font-bold text-[#92400E] leading-snug">
            {resolutionText}
          </div>
        ) : null}

        {isTeamBattleEvent && hasTotalPts && !isPointDiffWin && (
          <div className="mt-1 text-[10px] font-semibold text-slate-500 tabular-nums">
            Tổng điểm 4 game: {totalPtsA}–{totalPtsB} (HS{' '}
            {totalPtsA - totalPtsB > 0 ? `+${totalPtsA - totalPtsB}` : totalPtsA - totalPtsB})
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
            className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 py-1 text-[11px] font-bold text-[#0F3D2E] hover:bg-slate-100"
          >
            {isCompleted ? 'Sửa tỷ số' : 'Nhập tỷ số'}
          </button>
        )}
      </div>
    );
  };

  // Symmetric 2-Wing structure for Desktop / TV (with graceful fallback when bracket_meta is unpopulated)
  const leftWingRounds = roundNumbers
    .filter((r) => r < finalRound)
    .map((r) => {
      const roundMatches = koMatches
        .filter((m) => (m.bracket_round ?? m.round) === r)
        .sort((a, b) => (a.bracket_position ?? a.match_index) - (b.bracket_position ?? b.match_index));
      const hasExplicitWings = roundMatches.some((m) => Boolean(m.bracket_meta?.bracket_wing));
      return {
        round: r,
        matches: hasExplicitWings
          ? roundMatches.filter((m) => m.bracket_meta?.bracket_wing === 'left')
          : roundMatches.slice(0, Math.ceil(roundMatches.length / 2)),
      };
    });

  const rightWingRounds = roundNumbers
    .filter((r) => r < finalRound)
    .reverse()
    .map((r) => {
      const roundMatches = koMatches
        .filter((m) => (m.bracket_round ?? m.round) === r)
        .sort((a, b) => (a.bracket_position ?? a.match_index) - (b.bracket_position ?? b.match_index));
      const hasExplicitWings = roundMatches.some((m) => Boolean(m.bracket_meta?.bracket_wing));
      return {
        round: r,
        matches: hasExplicitWings
          ? roundMatches.filter((m) => m.bracket_meta?.bracket_wing === 'right')
          : roundMatches.slice(Math.ceil(roundMatches.length / 2)),
      };
    });

  const finalMatch =
    koMatches.find(
      (m) => m.bracket_meta?.match_code === 'CK' || m.bracket_meta?.match_code === 'KO-FINAL',
    ) ??
    koMatches.find((m) => (m.bracket_round ?? m.round) === finalRound && !m.bracket_meta?.is_third_place) ??
    null;
  const thirdPlaceMatch = koMatches.find((m) => m.bracket_meta?.is_third_place) ?? null;

  return (
    <div className="space-y-4">
      {isOfflineCache && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
          <WifiOff className="h-4 w-4 shrink-0" />
          Đang xem bản lưu ngoại tuyến — tự cập nhật khi có mạng
        </div>
      )}

      {toastMsg && (
        <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5] px-3 py-2 text-xs font-semibold text-[#0F3D2E]">
          {toastMsg}
        </div>
      )}

      {/* Action toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {highlightedTeamId && (
            <button
              type="button"
              onClick={() => setHighlightedTeamId(null)}
              className="inline-flex items-center gap-1 rounded-full bg-[#0F3D2E] px-3 py-1.5 text-xs font-bold text-white"
            >
              <X className="h-3.5 w-3.5" />
              Bỏ lọc đội ({teamMap.get(highlightedTeamId)?.name})
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {koMatches.length > 0 && (
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#C9A227]/60 bg-[#FFFDF5] px-3 py-2 text-xs font-bold text-[#0F3D2E] hover:bg-[#FEF3C7]"
            >
              <ImageIcon className="h-3.5 w-3.5 text-[#C9A227]" />
              Xuất ảnh Sơ đồ Cây
            </button>
          )}
        </div>
      </div>

      {/* Layer 1: Group Stage Tables (only for rr_to_ko / round_robin_knockout when not hidden) */}
      {!hideGroupStage &&
        (state.event.format === 'rr_to_ko' || state.event.format === 'round_robin_knockout') &&
        groupStandings.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-[#0F3D2E]">
              Vòng Bảng ({groupStandings.length} bảng · Top {state.event.advancing_per_group || 2} đi tiếp)
            </h3>
            {isAdmin && koMatches.length > 0 && (
              <button
                type="button"
                disabled={syncBusy}
                onClick={() => void handleSyncGroupToKnockout()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 py-2 text-xs font-bold text-white hover:bg-[#165B43]"
              >
                {syncBusy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 text-[#C9A227]" />}
                Chốt Vòng bảng → Đẩy đội vào Cây Knockout
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {groupStandings.map(({ group, rows }) => (
              <div key={group.id} className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                <div className="bg-[#0F3D2E] px-3.5 py-2 flex items-center justify-between">
                  <span className="text-xs font-extrabold text-white">{group.name}</span>
                  <span className="text-[11px] font-semibold text-[#FDE68A]">
                    Top {state.event.advancing_per_group || 2} vào Knockout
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
                        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-left transition ${
                          qualifies ? 'border-l-4 border-[#0F3D2E]' : ''
                        } ${isSelected ? 'bg-[#FEF3C7]/60' : 'hover:bg-slate-50'}`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-5 text-center font-bold text-slate-400 tabular-nums">
                            {idx + 1}
                          </span>
                          <span className="font-bold text-[#0F172A] truncate">{r.team.name}</span>
                          {qualifies && (
                            <span className="shrink-0 rounded-full bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-bold text-[#0F3D2E]">
                              Vé KO
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0 text-[11px] font-semibold tabular-nums text-slate-600">
                          <span>{r.wins}T–{r.losses}B</span>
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

      {/* Layer 2: Knockout Bracket */}
      {koMatches.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
              <Trophy className="h-4 w-4 text-[#C9A227]" />
              Sơ đồ Cây Thi đấu
            </h3>
            {!tvMode && (
              <div className="flex items-center gap-1.5 md:hidden">
                <button
                  type="button"
                  onClick={() => setFullTreeMobile((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-[#0F3D2E]"
                >
                  {fullTreeMobile ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                  {fullTreeMobile ? 'Thu gọn từng vòng' : 'Xem toàn cây'}
                </button>
              </div>
            )}
          </div>

          {/* Mobile Round-by-Round Peek (< 768px when not fullTreeMobile & not tvMode) */}
          {!tvMode && !fullTreeMobile && (
            <div className="md:hidden space-y-3">
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {roundNumbers.map((r) => {
                  const firstM = koMatches.find((m) => (m.bracket_round ?? m.round) === r);
                  const label =
                    r === finalRound && thirdPlaceMatch
                      ? 'Chung kết & Hạng 3'
                      : firstM?.bracket_meta?.round_name ?? `Vòng ${r}`;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setActiveRound(r)}
                      className={`shrink-0 rounded-xl px-3 py-2 text-xs font-bold transition ${
                        activeRound === r
                          ? 'bg-[#0F3D2E] text-white'
                          : 'bg-white border border-slate-200 text-slate-600'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* Active round (86%) + Next round peek (14%) */}
              <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2">
                {roundNumbers
                  .filter((r) => r >= activeRound)
                  .slice(0, 2)
                  .map((r, idx) => {
                    const rMatches = koMatches
                      .filter((m) => (m.bracket_round ?? m.round) === r)
                      .sort((a, b) => (a.bracket_position ?? a.match_index) - (b.bracket_position ?? b.match_index));
                    return (
                      <div
                        key={r}
                        className={`shrink-0 snap-start space-y-2.5 ${
                          idx === 0 ? 'w-[86%]' : 'w-[78%] opacity-75'
                        }`}
                      >
                        <div className="flex items-center gap-1 text-xs font-bold text-slate-500">
                          <span>{rMatches[0]?.bracket_meta?.round_name ?? `Vòng ${r}`}</span>
                          {idx === 0 && roundNumbers.includes(r + 1) && (
                            <ArrowRight className="h-3.5 w-3.5 text-[#C9A227]" />
                          )}
                        </div>
                        {rMatches.map((m) => renderMatchCard(m))}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Desktop / TV / Full-Tree Zoomable Symmetric 2-Wing Tree */}
          <div className={`${!tvMode && !fullTreeMobile ? 'hidden md:block' : 'block'}`}>
            {fullTreeMobile && (
              <div className="mb-2 flex items-center justify-end gap-1.5 md:hidden">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
                  className="rounded-lg border border-slate-200 bg-white p-1.5"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold"
                >
                  Khớp màn hình
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.15).toFixed(2))))}
                  className="rounded-lg border border-slate-200 bg-white p-1.5"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-[#F8FAFC] p-4">
              <div
                className="flex items-center justify-center gap-4 min-w-max origin-top-left transition-transform"
                style={{ transform: `scale(${zoom})` }}
              >
                {/* Left Wing */}
                {leftWingRounds.map((col) => (
                  <div key={`left-${col.round}`} className="w-60 space-y-3">
                    <p className="text-center text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E]">
                      {col.matches[0]?.bracket_meta?.round_name ?? `Vòng ${col.round}`}
                    </p>
                    <div className="space-y-4">
                      {col.matches.map((m) => renderMatchCard(m))}
                    </div>
                  </div>
                ))}

                {/* Center: Final + 3rd Place below */}
                <div className="w-64 space-y-4">
                  {finalMatch && (
                    <div className="space-y-2">
                      <p className="text-center text-xs font-black uppercase tracking-wider text-[#C9A227] flex items-center justify-center gap-1">
                        <Trophy className="h-4 w-4" />
                        CHUNG KẾT
                      </p>
                      {renderMatchCard(finalMatch)}
                    </div>
                  )}
                  {thirdPlaceMatch && (
                    <div className="space-y-2 pt-3 border-t border-dashed border-amber-300">
                      <p className="text-center text-[11px] font-bold uppercase tracking-wider text-amber-700">
                        🥉 Tranh Hạng 3
                      </p>
                      {renderMatchCard(thirdPlaceMatch)}
                    </div>
                  )}
                </div>

                {/* Right Wing */}
                {rightWingRounds.map((col) => (
                  <div key={`right-${col.round}`} className="w-60 space-y-3">
                    <p className="text-center text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E]">
                      {col.matches[0]?.bracket_meta?.round_name ?? `Vòng ${col.round}`}
                    </p>
                    <div className="space-y-4">
                      {col.matches.map((m) => renderMatchCard(m))}
                    </div>
                  </div>
                ))}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setEditingMatch(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 space-y-4 shadow-2xl"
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
                className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white"
              >
                {editBusy ? 'Đang lưu...' : 'Xác nhận & Tiến nhánh'}
              </button>
            </div>
          </div>
        </div>
      )}

      <BracketExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        tournamentName={state.event.tournament_name}
        eventName={state.event.name}
        clubName={state.event.club_name}
        rngSeed={state.active_draw?.rng_seed ?? null}
        matches={state.matches}
        teams={state.teams}
      />
    </div>
  );
}
