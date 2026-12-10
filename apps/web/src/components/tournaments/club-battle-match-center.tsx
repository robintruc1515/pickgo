'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Flame,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import {
  CLUB_BATTLE_RELAY_LABELS,
  computeClubVsClubSummary,
  DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
  evaluateTeamBattleRelayState,
  parseClubVsClubBattleConfig,
  type ClubBattleLineupSlots,
  type ClubBattleRelayTurnRecord,
  type ClubBattleRosterPlayer,
  type PickleballCourtPlayer,
  type PickleballLiveStateJson,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ClubBattleLineupBuilder } from '@/components/tournaments/club-battle-lineup-builder';
import {
  TournamentLandscapeRefereeModal,
  type TournamentRefereeMatchInput,
} from '@/components/tournaments/tournament-landscape-referee-modal';
import type { TeamBattleSubMatchRow } from '@/components/tournaments/team-battle-standings-grid';
import type {
  TeamBattleParentMatchCardItem,
  TeamBattleRosterPerson,
} from '@/components/tournaments/team-battle-match-center';
import type { DynamicCourtItem } from '@/lib/tournaments/dynamic-courts';

export interface ClubBattleMatchCenterProps {
  tournamentId: string;
  eventId: string;
  isAdmin: boolean;
  clubBattleConfig?: unknown;
  courts: DynamicCourtItem[];
  teams: Array<{
    id: string;
    name: string;
    members?: TeamBattleRosterPerson[];
  }>;
  parentMatch: TeamBattleParentMatchCardItem | null;
  initialSubMatches: TeamBattleSubMatchRow[];
  onRefreshParent?: () => void;
}

interface ClubBattleRosterRow {
  id: string;
  team_id: string;
  roster_players: Array<{ player_id: string; name: string; gender: string }>;
  lineup_slots: ClubBattleLineupSlots;
  lineup_locked: boolean;
}

type Part1Filter = 'ALL' | 'MD' | 'WD' | 'XD' | 'MS';

export function ClubBattleMatchCenter({
  tournamentId,
  eventId,
  isAdmin,
  clubBattleConfig,
  courts,
  teams,
  parentMatch,
  initialSubMatches,
  onRefreshParent,
}: ClubBattleMatchCenterProps) {
  const supabase = useMemo(() => createClient(), []);
  const cbCfg = useMemo(
    () =>
      parseClubVsClubBattleConfig(clubBattleConfig) ??
      DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
    [clubBattleConfig],
  );

  const [subMatches, setSubMatches] = useState<TeamBattleSubMatchRow[]>(initialSubMatches);
  const [rosters, setRosters] = useState<ClubBattleRosterRow[]>([]);
  const [subTab, setSubTab] = useState<'part1' | 'part2'>('part1');
  const [part1Filter, setPart1Filter] = useState<Part1Filter>('ALL');
  const [lineupPanelOpen, setLineupPanelOpen] = useState<boolean>(
    isAdmin && initialSubMatches.length === 0,
  );
  const [activeClubEditIdx, setActiveClubEditIdx] = useState<0 | 1>(0);
  const [generating, setGenerating] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [refereeSubId, setRefereeSubId] = useState<string | null>(null);

  useEffect(() => {
    setSubMatches(initialSubMatches);
  }, [initialSubMatches]);

  const reloadData = useCallback(async () => {
    const [{ data: smRows }, { data: rosterRows }] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('team_sub_matches')
        .select('*')
        .eq('event_id', eventId)
        .order('slot_order', { ascending: true }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('club_battle_rosters')
        .select('id, team_id, roster_players, lineup_slots, lineup_locked')
        .eq('event_id', eventId),
    ]);

    if (Array.isArray(smRows)) {
      setSubMatches(smRows as TeamBattleSubMatchRow[]);
    }
    if (Array.isArray(rosterRows)) {
      setRosters(rosterRows as ClubBattleRosterRow[]);
    }
  }, [supabase, eventId]);

  useEffect(() => {
    void reloadData();
  }, [reloadData]);

  useRealtimeResync(
    `club-battle-${eventId}`,
    reloadData,
    [
      { event: '*', table: 'team_sub_matches', filter: `event_id=eq.${eventId}` },
      { event: '*', table: 'club_battle_rosters', filter: `event_id=eq.${eventId}` },
      { event: '*', table: 'matches', filter: `category_id=eq.${eventId}` },
    ],
  );

  const teamA = teams.find((t) => t.id === parentMatch?.team1_id) ?? teams[0] ?? null;
  const teamB = teams.find((t) => t.id === parentMatch?.team2_id) ?? teams[1] ?? null;
  const teamAName = teamA?.name || 'CLB Đội A';
  const teamBName = teamB?.name || 'CLB Đội B';

  const rosterByTeamId = useMemo(
    () => new Map(rosters.map((r) => [r.team_id, r])),
    [rosters],
  );

  const playerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of teams) {
      for (const m of t.members ?? []) {
        if (m.player_id) map.set(m.player_id, m.name);
      }
    }
    for (const r of rosters) {
      for (const rp of r.roster_players ?? []) {
        if (rp.player_id) map.set(rp.player_id, rp.name);
      }
    }
    return map;
  }, [teams, rosters]);

  const courtMap = useMemo(
    () => new Map(courts.map((c) => [c.id, c.name])),
    [courts],
  );

  const part1Subs = useMemo(
    () =>
      subMatches.filter(
        (sm) => sm.sub_code !== 'TEAM_BATTLE_75' && sm.sub_code !== 'EXTRA_RALLY_11',
      ),
    [subMatches],
  );

  const teamBattleSub = useMemo(
    () => subMatches.find((sm) => sm.sub_code === 'TEAM_BATTLE_75') ?? null,
    [subMatches],
  );

  const extraRallySub = useMemo(
    () => subMatches.find((sm) => sm.sub_code === 'EXTRA_RALLY_11') ?? null,
    [subMatches],
  );

  const summary = useMemo(
    () => computeClubVsClubSummary(part1Subs, teamBattleSub, cbCfg),
    [part1Subs, teamBattleSub, cbCfg],
  );

  const filteredPart1 = useMemo(() => {
    if (part1Filter === 'ALL') return part1Subs;
    return part1Subs.filter((sm) => sm.sub_code.startsWith(`${part1Filter}_`));
  }, [part1Subs, part1Filter]);

  const part1Counts = useMemo(
    () => ({
      ALL: part1Subs.length,
      MD: part1Subs.filter((sm) => sm.sub_code.startsWith('MD_')).length,
      WD: part1Subs.filter((sm) => sm.sub_code.startsWith('WD_')).length,
      XD: part1Subs.filter((sm) => sm.sub_code.startsWith('XD_')).length,
      MS: part1Subs.filter((sm) => sm.sub_code.startsWith('MS_')).length,
    }),
    [part1Subs],
  );

  const relayEval = useMemo(() => {
    const scoreA = teamBattleSub?.score_a ?? 0;
    const scoreB = teamBattleSub?.score_b ?? 0;
    const rawTurns = (
      teamBattleSub?.live_state as { relay_turns?: unknown } | null | undefined
    )?.relay_turns;
    const turns = Array.isArray(rawTurns)
      ? (rawTurns as ClubBattleRelayTurnRecord[])
      : [];
    return evaluateTeamBattleRelayState(scoreA, scoreB, turns, cbCfg);
  }, [teamBattleSub, cbCfg]);

  const masterRosterA = useMemo((): Array<
    PickleballCourtPlayer & { gender?: string | null }
  > => {
    const r = teamA ? rosterByTeamId.get(teamA.id) : null;
    if (r && Array.isArray(r.roster_players) && r.roster_players.length > 0) {
      return r.roster_players.map((p) => ({
        id: p.player_id,
        name: p.name,
        gender: p.gender,
      }));
    }
    return (teamA?.members ?? [])
      .filter((m): m is TeamBattleRosterPerson & { player_id: string } => Boolean(m.player_id))
      .map((m) => ({ id: m.player_id, name: m.name, gender: m.gender }));
  }, [teamA, rosterByTeamId]);

  const masterRosterB = useMemo((): Array<
    PickleballCourtPlayer & { gender?: string | null }
  > => {
    const r = teamB ? rosterByTeamId.get(teamB.id) : null;
    if (r && Array.isArray(r.roster_players) && r.roster_players.length > 0) {
      return r.roster_players.map((p) => ({
        id: p.player_id,
        name: p.name,
        gender: p.gender,
      }));
    }
    return (teamB?.members ?? [])
      .filter((m): m is TeamBattleRosterPerson & { player_id: string } => Boolean(m.player_id))
      .map((m) => ({ id: m.player_id, name: m.name, gender: m.gender }));
  }, [teamB, rosterByTeamId]);

  const handleGenerateSchedule = async () => {
    setActionError('');
    setActionNotice('');
    setGenerating(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc(
        'generate_club_battle_schedule',
        { p_event_id: eventId },
      );
      if (error) {
        const msg = error.message ?? 'Không thể sinh lịch thi đấu 32 trận.';
        if (msg.includes('TWO_CLUB_LINEUPS_REQUIRED') || msg.includes('TWO_CLUB_TEAMS_REQUIRED')) {
          setActionError('Cần lưu đủ đội hình 11 suất của cả 2 CLB trước khi sinh lịch.');
        } else if (msg.includes('SCHEDULE_ALREADY_HAS_RESULTS')) {
          setActionError('Đã có trận đang đánh hoặc đã chốt điểm — không thể sinh đè lịch mới.');
        } else {
          setActionError(msg);
        }
        return;
      }
      setActionNotice('Đã sinh trọn bộ 31 trận Đôi/Đơn + 1 trận Team Battle 75 điểm!');
      setLineupPanelOpen(false);
      await reloadData();
      onRefreshParent?.();
    } finally {
      setGenerating(false);
    }
  };

  const activeRefereeSub = useMemo(
    () => subMatches.find((s) => s.id === refereeSubId) ?? null,
    [subMatches, refereeSubId],
  );

  const refereeModalMatch: TournamentRefereeMatchInput | null = useMemo(() => {
    if (!activeRefereeSub) return null;
    const isRelay75 = activeRefereeSub.sub_code === 'TEAM_BATTLE_75';
    const isExtra11 = activeRefereeSub.sub_code === 'EXTRA_RALLY_11';
    const isSingles = activeRefereeSub.sub_code.startsWith('MS_');

    const mapPids = (
      pids: string[],
      fallbackRoster: Array<PickleballCourtPlayer & { gender?: string | null }>,
    ): PickleballCourtPlayer[] => {
      if (pids.length > 0) {
        return pids.map((pid) => ({
          id: pid,
          name: playerNameMap.get(pid) ?? 'VĐV',
        }));
      }
      return fallbackRoster.slice(0, isSingles ? 1 : 2);
    };

    return {
      id: activeRefereeSub.parent_match_id,
      sub_match_id: activeRefereeSub.id,
      sub_code: activeRefereeSub.sub_code,
      sub_label: activeRefereeSub.sub_label,
      category_id: eventId,
      round: 1,
      match_index: activeRefereeSub.slot_order - 1,
      team1_id: teamA?.id ?? null,
      team2_id: teamB?.id ?? null,
      team1_name: teamAName,
      team2_name: teamBName,
      team1_players: mapPids(activeRefereeSub.team_a_player_ids ?? [], masterRosterA),
      team2_players: mapPids(activeRefereeSub.team_b_player_ids ?? [], masterRosterB),
      squad_roster_a: masterRosterA,
      squad_roster_b: masterRosterB,
      team_battle_relay: isRelay75
        ? {
            enabled: true,
            targetScore: cbCfg.part2_team_battle.target_score,
            pointsPerTurn: cbCfg.part2_team_battle.points_per_turn,
            rotation: cbCfg.part2_team_battle.rotation,
          }
        : null,
      court_name: activeRefereeSub.court_id
        ? courtMap.get(activeRefereeSub.court_id)
        : undefined,
      version: activeRefereeSub.version ?? 1,
      scoring_rules: isRelay75
        ? {
            pointsToWin: cbCfg.part2_team_battle.target_score,
            mustWinByTwo: false,
            gamesPerMatch: 1,
            scoringMode: 'rally',
          }
        : isExtra11
          ? {
              pointsToWin: 11,
              mustWinByTwo: false,
              gamesPerMatch: 1,
              scoringMode: 'rally',
            }
          : {
              pointsToWin: cbCfg.part1_target_score,
              mustWinByTwo: cbCfg.part1_win_by_two,
              gamesPerMatch: 1,
              scoringMode: 'side_out',
            },
      live_court_state:
        (activeRefereeSub.live_state as Partial<PickleballLiveStateJson> | null) ?? null,
      scores: [
        {
          game_number: 1,
          team1_score: activeRefereeSub.score_a ?? 0,
          team2_score: activeRefereeSub.score_b ?? 0,
        },
      ],
    };
  }, [
    activeRefereeSub,
    eventId,
    teamA?.id,
    teamB?.id,
    teamAName,
    teamBName,
    playerNameMap,
    masterRosterA,
    masterRosterB,
    cbCfg,
    courtMap,
  ]);

  const toBuilderRoster = (teamId: string | null | undefined): ClubBattleRosterPlayer[] => {
    if (!teamId) return [];
    const r = rosterByTeamId.get(teamId);
    if (r && Array.isArray(r.roster_players) && r.roster_players.length > 0) {
      return r.roster_players.map((p) => ({
        playerId: p.player_id,
        name: p.name,
        gender: (p.gender as 'male' | 'female' | 'other') ?? 'male',
      }));
    }
    const t = teams.find((tm) => tm.id === teamId);
    return (t?.members ?? [])
      .filter((m): m is TeamBattleRosterPerson & { player_id: string } => Boolean(m.player_id))
      .map((m) => ({
        playerId: m.player_id,
        name: m.name,
        gender: (m.gender as 'male' | 'female' | 'other') ?? 'male',
      }));
  };

  return (
    <div className="space-y-4" data-testid="club-battle-match-center">
      {/* 1. BẢNG ĐIỂM TỔNG 36 ĐIỂM (CLB A vs CLB B) */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0F3D2E] via-[#124A38] to-[#165B43] p-4 text-white shadow-sm border border-[#C9A227]/35 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-extrabold text-[#FDE68A]">
            <Swords className="w-3.5 h-3.5" />
            <span>GIAO LƯU 2 CLB • TỔNG {summary.maxTotalPoints} ĐIỂM</span>
          </div>
          <span className="text-[11px] font-semibold text-emerald-100 tabular-nums">
            Phần 1: {summary.part1Played}/{summary.part1Total} • Phần 2:{' '}
            {summary.part2Played ? 'Đã chốt' : 'Chờ đấu'}
          </span>
        </div>

        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-2xl bg-black/25 border border-white/10 p-3">
          <div className="min-w-0 text-left space-y-0.5">
            <p className="text-xs sm:text-sm font-extrabold text-white truncate">
              {teamAName}
            </p>
            <p className="text-[11px] text-emerald-200 tabular-nums">
              Đôi/Đơn: <strong>{summary.part1WinsA}</strong> • TB75:{' '}
              <strong className="text-[#FDE68A]">+{summary.part2BonusA}đ</strong>
            </p>
            <p className="text-[10px] text-white/60 tabular-nums">
              HS Phần 1: {summary.part1PointDiffA > 0 ? `+${summary.part1PointDiffA}` : summary.part1PointDiffA}
            </p>
          </div>

          <div className="flex flex-col items-center justify-center px-2">
            <div className="text-3xl sm:text-4xl font-black tracking-tight tabular-nums text-[#FACC15]">
              {summary.totalPointsA} – {summary.totalPointsB}
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-200/80">
              / {summary.maxTotalPoints} điểm
            </span>
          </div>

          <div className="min-w-0 text-right space-y-0.5">
            <p className="text-xs sm:text-sm font-extrabold text-white truncate">
              {teamBName}
            </p>
            <p className="text-[11px] text-emerald-200 tabular-nums">
              Đôi/Đơn: <strong>{summary.part1WinsB}</strong> • TB75:{' '}
              <strong className="text-[#FDE68A]">+{summary.part2BonusB}đ</strong>
            </p>
            <p className="text-[10px] text-white/60 tabular-nums">
              HS Phần 1: {summary.part1PointDiffB > 0 ? `+${summary.part1PointDiffB}` : summary.part1PointDiffB}
            </p>
          </div>
        </div>

        {summary.resolutionNote && (
          <div className="rounded-xl bg-[#C9A227]/20 border border-[#C9A227]/40 px-3 py-2 text-xs font-bold text-[#FDE68A] flex items-center gap-2">
            <Trophy className="w-4 h-4 shrink-0" />
            <span>{summary.resolutionNote}</span>
          </div>
        )}
      </div>

      {/* 2. QUẢN LÝ ĐỘI HÌNH 2 CLB & SINH LỊCH (BTC) */}
      {isAdmin && (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setLineupPanelOpen((v) => !v)}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-2 bg-slate-50/80 hover:bg-slate-100/70 transition text-left"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-[#0F3D2E] shrink-0" />
              <span className="text-sm font-extrabold text-[#0F172A] truncate">
                Đội hình 2 CLB ({rosters.length}/2 đã chốt) & Sinh lịch 32 trận
              </span>
            </div>
            {lineupPanelOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            )}
          </button>

          {lineupPanelOpen && (
            <div className="p-4 space-y-4 border-t border-slate-100">
              <div className="grid grid-cols-2 gap-2">
                {[0, 1].map((idx) => {
                  const tm = teams[idx];
                  const active = activeClubEditIdx === idx;
                  const saved = tm ? rosterByTeamId.has(tm.id) : false;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setActiveClubEditIdx(idx as 0 | 1)}
                      className={`min-h-[44px] rounded-xl border px-3 text-xs font-extrabold transition ${
                        active
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {tm?.name || (idx === 0 ? 'CLB 1 (Chưa có)' : 'CLB 2 (Chưa có)')}{' '}
                      {saved ? '✓' : ''}
                    </button>
                  );
                })}
              </div>

              {(() => {
                const editTeam = teams[activeClubEditIdx] ?? null;
                const editRosterRow = editTeam ? rosterByTeamId.get(editTeam.id) : null;
                return (
                  <ClubBattleLineupBuilder
                    key={editTeam?.id ?? `new-club-${activeClubEditIdx}`}
                    eventId={eventId}
                    teamId={editTeam?.id ?? null}
                    initialTeamName={editTeam?.name ?? ''}
                    initialRoster={toBuilderRoster(editTeam?.id)}
                    initialSlots={editRosterRow?.lineup_slots ?? {}}
                    maxCategoriesPerPlayer={cbCfg.max_categories_per_player}
                    lineupLocked={editRosterRow?.lineup_locked ?? false}
                    isAdmin={isAdmin}
                    onSaved={async () => {
                      await reloadData();
                      onRefreshParent?.();
                    }}
                  />
                );
              })()}

              <div className="pt-2 border-t border-slate-100 space-y-2">
                {actionError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A] flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>{actionError}</span>
                  </div>
                )}
                {actionNotice && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#0F3D2E]">
                    {actionNotice}
                  </div>
                )}
                <Button
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGenerateSchedule()}
                  data-testid="generate-club-battle-schedule-btn"
                  className="w-full min-h-[48px] rounded-xl bg-[#C9A227] hover:bg-[#b5911f] text-[#0F3D2E] font-extrabold text-sm"
                >
                  {generating ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <CalendarClock className="w-4 h-4 mr-2" />
                  )}
                  ⚡ Sinh lịch 31 trận Đôi/Đơn + Team Battle 75đ
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. 2 TAB CON: 31 TRẬN ĐÔI & ĐƠN | TEAM BATTLE 75 ĐIỂM */}
      <div className="grid grid-cols-2 gap-2 rounded-2xl bg-white p-1.5 border border-slate-200 shadow-xs">
        <button
          type="button"
          onClick={() => setSubTab('part1')}
          data-testid="club-battle-tab-part1"
          className={`min-h-[44px] rounded-xl px-3 text-xs sm:text-sm font-extrabold transition ${
            subTab === 'part1'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          📋 31 Trận Đôi & Đơn ({part1Subs.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('part2')}
          data-testid="club-battle-tab-part2"
          className={`min-h-[44px] rounded-xl px-3 text-xs sm:text-sm font-extrabold transition ${
            subTab === 'part2'
              ? 'bg-[#C81E3A] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          🔥 Team Battle 75 điểm
        </button>
      </div>

      {/* TAB 1: 31 TRẬN ĐÔI & ĐƠN */}
      {subTab === 'part1' && (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                { id: 'ALL', label: `Tất cả (${part1Counts.ALL})` },
                { id: 'MD', label: `Đôi nam (${part1Counts.MD})` },
                { id: 'WD', label: `Đôi nữ (${part1Counts.WD})` },
                { id: 'XD', label: `Nam nữ (${part1Counts.XD})` },
                { id: 'MS', label: `Đơn nam (${part1Counts.MS})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setPart1Filter(pill.id)}
                className={`min-h-[38px] shrink-0 rounded-full px-3.5 text-xs font-extrabold border transition ${
                  part1Filter === pill.id
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {filteredPart1.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Chưa có lịch 31 trận Phần 1. {isAdmin ? 'Hãy chốt đội hình 2 CLB và bấm Sinh lịch ở trên.' : 'BTC sẽ cập nhật lịch thi đấu sớm nhất.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredPart1.map((sm) => {
                const pANames = (sm.team_a_player_ids ?? [])
                  .map((id) => playerNameMap.get(id) ?? 'VĐV A')
                  .join(' / ');
                const pBNames = (sm.team_b_player_ids ?? [])
                  .map((id) => playerNameMap.get(id) ?? 'VĐV B')
                  .join(' / ');
                const isDone = sm.status === 'confirmed' || sm.status === 'walkover';
                const isLive = sm.status === 'in_progress' || sm.status === 'calling';
                const courtName = sm.court_id ? courtMap.get(sm.court_id) : null;

                return (
                  <div
                    key={sm.id}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 font-extrabold text-[#0F3D2E] tabular-nums">
                          #{sm.slot_order}
                        </span>
                        <span className="font-bold text-slate-700 truncate">
                          {sm.sub_label}
                        </span>
                        {courtName && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                            {courtName}
                          </span>
                        )}
                      </div>
                      <Badge
                        variant={isDone ? 'success' : isLive ? 'warning' : 'default'}
                        className="shrink-0"
                      >
                        {isDone ? 'Đã xong' : isLive ? 'Đang đấu' : 'Chờ đấu'}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 pt-1">
                      <div className="min-w-0">
                        <p
                          className={`text-xs sm:text-sm font-bold truncate ${
                            sm.winner_side === 'a' ? 'text-[#0F3D2E]' : 'text-slate-800'
                          }`}
                        >
                          {pANames || teamAName}
                        </p>
                      </div>
                      <div className="px-2 py-1 rounded-xl bg-slate-100 text-sm sm:text-base font-black text-[#0F172A] tabular-nums">
                        {sm.score_a} – {sm.score_b}
                      </div>
                      <div className="min-w-0 text-right">
                        <p
                          className={`text-xs sm:text-sm font-bold truncate ${
                            sm.winner_side === 'b' ? 'text-[#0F3D2E]' : 'text-slate-800'
                          }`}
                        >
                          {pBNames || teamBName}
                        </p>
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="flex justify-end pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setRefereeSubId(sm.id)}
                          className="min-h-[40px] rounded-xl text-xs font-bold border-[#0F3D2E]/30 text-[#0F3D2E] hover:bg-[#ECFDF5]"
                        >
                          <Play className="w-3.5 h-3.5 mr-1" />
                          Chấm điểm sân ngang
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TEAM BATTLE 75 ĐIỂM */}
      {subTab === 'part2' && (
        <div className="space-y-3" data-testid="club-battle-part2-panel">
          {!teamBattleSub ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Chưa khởi tạo trận Team Battle 75 điểm.
            </div>
          ) : (
            <div className="rounded-2xl border border-[#C9A227]/40 bg-white p-4 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2.5 py-1 text-[11px] font-extrabold text-white">
                    <Flame className="w-3.5 h-3.5" />
                    RALLY {cbCfg.part2_team_battle.target_score} ĐIỂM (+{cbCfg.part2_team_battle.bonus_points}đ)
                  </span>
                </div>
                <Badge
                  variant={
                    teamBattleSub.status === 'confirmed' || teamBattleSub.status === 'walkover'
                      ? 'success'
                      : teamBattleSub.status === 'in_progress'
                        ? 'warning'
                        : 'default'
                  }
                >
                  {teamBattleSub.status === 'confirmed'
                    ? 'Đã xong'
                    : teamBattleSub.status === 'in_progress'
                      ? 'Đang đấu'
                      : 'Sẵn sàng'}
                </Badge>
              </div>

              {/* Tỷ số Rally 75 + Progress Bar */}
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-extrabold text-[#0F172A] truncate">
                    {teamAName}
                  </span>
                  <span className="text-2xl sm:text-3xl font-black text-[#0F3D2E] tabular-nums">
                    {relayEval.scoreA} – {relayEval.scoreB}
                  </span>
                  <span className="text-xs sm:text-sm font-extrabold text-[#0F172A] truncate text-right">
                    {teamBName}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden flex">
                    <div
                      className="h-full bg-[#0F3D2E] transition-all"
                      style={{
                        width: `${Math.min(100, Math.round((relayEval.scoreA / relayEval.targetScore) * 100))}%`,
                      }}
                    />
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden flex">
                    <div
                      className="h-full bg-[#C9A227] transition-all"
                      style={{
                        width: `${Math.min(100, Math.round((relayEval.scoreB / relayEval.targetScore) * 100))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                  <span>
                    Lượt #{relayEval.turnNumber}:{' '}
                    <strong className="text-[#0F3D2E]">{relayEval.currentLabel}</strong>
                  </span>
                  <span>
                    Điểm lượt: <strong>{relayEval.turnPointsA}/{relayEval.pointsPerTurn}</strong> –{' '}
                    <strong>{relayEval.turnPointsB}/{relayEval.pointsPerTurn}</strong>
                  </span>
                </div>
              </div>

              {/* Lộ trình xoay vòng 6 nội dung */}
              <div className="space-y-1.5">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Thứ tự xoay vòng 5 điểm / lượt
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {cbCfg.part2_team_battle.rotation.map((code, rIdx) => {
                    const active = !relayEval.isMatchComplete && relayEval.rotationIndex === rIdx;
                    return (
                      <div
                        key={code}
                        className={`rounded-xl border px-2.5 py-2 text-xs font-bold flex items-center justify-between ${
                          active
                            ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]/30'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <span>
                          {rIdx + 1}. {CLUB_BATTLE_RELAY_LABELS[code]}
                        </span>
                        {active && (
                          <span className="text-[10px] font-black text-[#C81E3A]">ĐANG ĐẤU</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {isAdmin && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="button"
                    onClick={() => setRefereeSubId(teamBattleSub.id)}
                    data-testid="open-team-battle-75-referee-btn"
                    className="flex-1 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-sm"
                  >
                    <Play className="w-4 h-4 mr-1.5" />
                    Mở Bàn Trọng Tài Team Battle 75đ
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void reloadData()}
                    className="min-h-[48px] rounded-xl"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </Button>
                </div>
              )}

              {extraRallySub && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-[#C81E3A]">
                      ⚡ {extraRallySub.sub_label}
                    </p>
                    <p className="text-xs text-slate-700 tabular-nums">
                      Tỷ số: {extraRallySub.score_a} – {extraRallySub.score_b}
                    </p>
                  </div>
                  {isAdmin && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setRefereeSubId(extraRallySub.id)}
                      className="min-h-[44px] bg-[#C81E3A] text-white font-bold"
                    >
                      Chấm Rally 11đ
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <TournamentLandscapeRefereeModal
        open={Boolean(refereeModalMatch)}
        match={refereeModalMatch}
        onClose={() => setRefereeSubId(null)}
        onUpdated={async () => {
          await reloadData();
          onRefreshParent?.();
        }}
        onFinalized={async () => {
          setRefereeSubId(null);
          await reloadData();
          onRefreshParent?.();
        }}
      />
    </div>
  );
}
