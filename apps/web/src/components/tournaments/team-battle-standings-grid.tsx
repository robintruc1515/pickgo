'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, Flame, Loader2, Trophy } from 'lucide-react';
import {
  calculateTeamBattleGroupStandings,
  calculateMlbStandings,
  parseMlbMlpConfig,
  type MlbStandingRow,
  type TeamBattleGroupStandingRow,
  type TeamBattleParentMatchInput,
  type TeamBattleSubMatchInput,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { resolveSubMatchPointWeight } from '@/lib/tournaments/team-battle-frames';

export interface TeamBattleSubMatchRow {
  id: string;
  parent_match_id: string;
  event_id: string;
  slot_order: number;
  sub_code: string;
  sub_label: string;
  category_type: string;
  is_tiebreaker: boolean;
  team_a_player_ids: string[];
  team_b_player_ids: string[];
  court_id: string | null;
  scheduled_at?: string | null;
  schedule_slot_code?: string | null;
  calling_started_at: string | null;
  status: string;
  score_a: number;
  score_b: number;
  winner_side: 'a' | 'b' | null;
  live_state: Record<string, unknown> | null;
  cancelled_reason?: string | null;
  cancelled_by?: string | null;
  cancelled_at?: string | null;
  substitution_logs: Array<{
    timestamp?: string;
    side?: 'a' | 'b';
    player_out_id?: string;
    player_out_name?: string;
    player_in_id?: string;
    player_in_name?: string;
    note?: string | null;
  }>;
  version: number;
}

export interface TeamBattleStandingsGridProps {
  eventId: string;
  advancingPerGroup?: number;
  isAdmin?: boolean;
  teamBattleConfig?: unknown;
  onSelectTeam?: (teamId: string) => void;
  groups: Array<{
    id: string;
    name: string;
    teamIds: string[];
  }>;
  teams: Array<{
    id: string;
    name: string;
    seed?: number | null;
  }>;
  parentMatches: Array<{
    id: string;
    group_id: string | null;
    team1_id: string | null;
    team2_id: string | null;
    winner_id: string | null;
    status: string;
    standings_points_a?: number | null;
    standings_points_b?: number | null;
    resolved_by_dreambreaker?: boolean;
    bracket_meta?: Record<string, unknown> | null;
  }>;
  subMatches: TeamBattleSubMatchRow[];
  onChanged?: () => void;
}

export function TeamBattleStandingsGrid({
  eventId,
  advancingPerGroup = 2,
  isAdmin = false,
  teamBattleConfig,
  onSelectTeam,
  groups,
  teams,
  parentMatches,
  subMatches,
  onChanged,
}: TeamBattleStandingsGridProps) {
  const supabase = createClient();
  const [spawningGroupId, setSpawningGroupId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const mlbConfig = useMemo(() => parseMlbMlpConfig(teamBattleConfig), [teamBattleConfig]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  const effectiveGroups = useMemo(() => {
    if (groups.length > 0) return groups;
    if (mlbConfig && teams.length > 0) {
      return [
        {
          id: 'mlb-single-table',
          name: 'Bảng xếp hạng MLB / MLP',
          teamIds: teams.map((t) => t.id),
        },
      ];
    }
    return [];
  }, [groups, mlbConfig, teams]);

  const mlbGroupTables = useMemo(() => {
    if (!mlbConfig) return [];
    return effectiveGroups.map((g) => {
      const gTeams = g.teamIds
        .map((tid) => teamById.get(tid))
        .filter((t): t is { id: string; name: string; seed?: number | null } => Boolean(t));

      const gParents = parentMatches
        .filter((m) => (g.id === 'mlb-single-table' ? !m.group_id : m.group_id === g.id))
        .map((m) => ({
          id: m.id,
          groupId: m.group_id,
          team1Id: m.team1_id,
          team2Id: m.team2_id,
          winnerId: m.winner_id,
          status: m.status,
          standingsPointsA: m.standings_points_a ?? null,
          standingsPointsB: m.standings_points_b ?? null,
          resolvedByDreambreaker: Boolean(m.resolved_by_dreambreaker),
          isGroupTiebreaker: Boolean(m.bracket_meta?.is_group_tiebreaker),
        }));

      const parentSet = new Set(gParents.map((p) => p.id));
      const gSubs = subMatches
        .filter((s) => s.parent_match_id && parentSet.has(s.parent_match_id))
        .map((sm) => ({
          id: sm.id,
          parentMatchId: sm.parent_match_id,
          slotOrder: sm.slot_order,
          subCode: sm.sub_code,
          isTiebreaker: sm.is_tiebreaker,
          status: sm.status,
          scoreA: sm.score_a,
          scoreB: sm.score_b,
          winnerSide: sm.winner_side,
        }));

      const rows: MlbStandingRow[] = calculateMlbStandings(gTeams, gParents, gSubs, mlbConfig);
      return {
        group: g,
        rows,
      };
    });
  }, [effectiveGroups, mlbConfig, parentMatches, subMatches, teamById]);

  const groupTables = useMemo(() => {
    const engineSubs: TeamBattleSubMatchInput[] = subMatches.map((sm) => ({
      id: sm.id,
      parentMatchId: sm.parent_match_id,
      slotOrder: sm.slot_order,
      subCode: sm.sub_code,
      subLabel: sm.sub_label,
      isTiebreaker: sm.is_tiebreaker,
      status: sm.status as TeamBattleSubMatchInput['status'],
      scoreA: sm.score_a,
      scoreB: sm.score_b,
      winnerSide: sm.winner_side,
      points: resolveSubMatchPointWeight(sm.sub_code, sm.slot_order, true, teamBattleConfig),
    }));

    return groups.map((g) => {
      const gTeams = g.teamIds
        .map((tid) => teamById.get(tid))
        .filter((t): t is { id: string; name: string; seed?: number | null } => Boolean(t));

      const gParents: TeamBattleParentMatchInput[] = parentMatches
        .filter((m) => m.group_id === g.id)
        .map((m) => ({
          id: m.id,
          groupId: m.group_id,
          team1Id: m.team1_id,
          team2Id: m.team2_id,
          winnerId: m.winner_id,
          status: m.status,
          isGroupTiebreaker: Boolean(m.bracket_meta?.is_group_tiebreaker),
        }));

      const parentSet = new Set(gParents.map((p) => p.id));
      const gSubs = engineSubs.filter((s) => s.parentMatchId && parentSet.has(s.parentMatchId));
      const rows = calculateTeamBattleGroupStandings(gTeams, gParents, gSubs);
      const deadlockedRows = rows.filter((r) => r.needsPlayoffOrDraw);

      return {
        group: g,
        rows,
        deadlockedRows,
      };
    });
  }, [groups, parentMatches, subMatches, teamById]);

  const handleSpawnGroupFinalBattle = async (
    groupId: string,
    deadlocked: TeamBattleGroupStandingRow[],
  ) => {
    if (deadlocked.length < 2) return;
    setSpawningGroupId(groupId);
    setNotice(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('spawn_group_tiebreak_final_battle', {
      p_event_id: eventId,
      p_group_id: groupId,
      p_team1_id: deadlocked[0]!.teamId,
      p_team2_id: deadlocked[1]!.teamId,
    });
    setSpawningGroupId(null);
    if (error) {
      setNotice({ type: 'err', text: `Không thể mở trận phụ Final Battle: ${error.message}` });
      return;
    }
    setNotice({
      type: 'ok',
      text: `💥 Đã mở trận phụ FINAL BATTLE (Chạm 11) giữa ${deadlocked[0]!.teamName} vs ${deadlocked[1]!.teamName}!`,
    });
    onChanged?.();
  };

  if (effectiveGroups.length === 0) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-slate-500">
          {mlbConfig
            ? 'Chưa có đội hoặc bảng đấu nào cho nội dung MLB / MLP.'
            : 'Chưa có bảng đấu nào được chốt cho nội dung Đồng đội 4 VĐV.'}
        </CardContent>
      </Card>
    );
  }

  if (mlbConfig) {
    const playoffSpots =
      effectiveGroups.length === 1 && mlbConfig.stage_structure === 'round_robin'
        ? 1
        : advancingPerGroup;

    return (
      <div data-testid="mlb-standings-grid" className="space-y-3">
        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="text-[#0F3D2E]">BXH 3-2-1-0 •</strong> 1. Điểm → 2. Trận thắng → 3.
            HS Trận con → 4. HS Điểm → 5. Đối đầu
          </span>
          <span className="inline-flex items-center gap-1.5 font-bold text-[#0F3D2E]">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#0F3D2E]" />
            {effectiveGroups.length === 1 && mlbConfig.stage_structure === 'round_robin'
              ? 'Vô địch BXH'
              : `Top ${playoffSpots} vào Playoff`}
          </span>
        </div>

        <div className={`grid grid-cols-1 gap-4 ${effectiveGroups.length > 1 ? 'md:grid-cols-2' : ''}`}>
          {mlbGroupTables.map(({ group, rows }) => (
            <Card
              key={group.id}
              data-testid={`mlb-group-card-${group.name}`}
              className="overflow-hidden border-slate-200 bg-white shadow-2xs"
            >
              <CardHeader className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-3.5 py-2.5 text-white flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-sm font-extrabold flex items-center gap-1.5 text-white">
                  <Trophy className="w-4 h-4 text-[#C9A227]" />
                  <span>{group.name}</span>
                </CardTitle>
                <span className="text-[11px] font-bold text-[#FDE68A]">
                  {effectiveGroups.length === 1 && mlbConfig.stage_structure === 'round_robin'
                    ? 'Vòng tròn 3-2-1-0'
                    : `Top ${playoffSpots} đi tiếp`}
                </span>
              </CardHeader>

              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-slate-50 text-[11px] font-extrabold text-slate-600">
                        <th className="py-2 pl-3 pr-1 text-left w-8">#</th>
                        <th className="py-2 px-1.5 text-left">Đội</th>
                        <th className="py-2 px-1 text-center" title="Số trận đã đấu">
                          Tr
                        </th>
                        <th className="py-2 px-1 text-center" title="Thắng-Bại (Thắng-Bại Dreambreaker)">
                          T-B (DB)
                        </th>
                        <th className="py-2 px-1 text-center" title="Hiệu số trận con">
                          HSG
                        </th>
                        <th className="py-2 pl-1 pr-3 text-center" title="Điểm BXH MLB (3-2-1-0)">
                          Đ
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, idx) => {
                        const isAdvancing = row.rank <= playoffSpots;
                        const isCutLine = idx === playoffSpots - 1 && idx < rows.length - 1;
                        const dbPlayed = row.dreambreakerWins + row.dreambreakerLosses;
                        return (
                          <tr
                            key={row.teamId}
                            className={`${
                              isCutLine
                                ? 'border-b-2 border-dashed border-emerald-500'
                                : 'border-b border-slate-100 last:border-b-0'
                            } ${
                              isAdvancing
                                ? 'bg-emerald-50/35 border-l-[3px] border-l-[#0F3D2E]'
                                : 'bg-white'
                            }`}
                          >
                            <td className="py-2.5 pl-2.5 pr-1 font-extrabold tabular-nums">
                              <span
                                className={`inline-flex w-5 h-5 items-center justify-center rounded-full text-[11px] ${
                                  isAdvancing
                                    ? 'bg-[#0F3D2E] text-[#FDE68A]'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {row.rank}
                              </span>
                            </td>
                            <td className="py-2.5 px-1.5 font-bold text-[#0F172A]">
                              <div className="flex items-center gap-1 flex-wrap">
                                {onSelectTeam ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectTeam(row.teamId)}
                                    className="text-left hover:underline truncate max-w-[125px] sm:max-w-[170px]"
                                  >
                                    {row.teamName}
                                  </button>
                                ) : (
                                  <span className="truncate max-w-[125px] sm:max-w-[170px]">
                                    {row.teamName}
                                  </span>
                                )}
                                {row.needsPlayoffOrDraw && (
                                  <span className="rounded bg-amber-100 px-1 py-0.5 text-[9px] font-extrabold text-amber-900">
                                    ⚡ Tie
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-1 text-center font-semibold text-slate-600 tabular-nums">
                              {row.matchesPlayed}
                            </td>
                            <td className="py-2.5 px-1 text-center font-bold text-slate-700 tabular-nums whitespace-nowrap">
                              <span>
                                {row.matchesWon}-{row.matchesLost}
                              </span>
                              {dbPlayed > 0 && (
                                <span className="ml-1 text-[10px] font-extrabold text-[#C9A227]">
                                  ({row.dreambreakerWins}-{row.dreambreakerLosses})
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-1 text-center font-bold text-slate-700 tabular-nums">
                              {row.gameDiff > 0 ? `+${row.gameDiff}` : row.gameDiff}
                            </td>
                            <td className="py-2.5 pl-1 pr-3 text-center tabular-nums">
                              <span className="inline-flex min-w-[26px] h-6 items-center justify-center rounded-md bg-[#0F3D2E] px-1.5 text-xs font-black text-white">
                                {row.standingsPoints}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div data-testid="team-battle-standings-grid" className="space-y-3">
      {notice && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
            notice.type === 'err'
              ? 'border-rose-200 bg-rose-50 text-[#C81E3A]'
              : 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong className="text-[#0F3D2E]">Thứ tự xếp hạng bảng Team Battle:</strong> 1. Điểm ĐĐ
          (tổng trận con thắng) → 2. HS Trận → 3. Thắng ĐĐ → 4. Đối đầu → Final Battle.
        </span>
        <span className="inline-flex items-center gap-1.5 font-bold text-[#0F3D2E]">
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-500" />
          Top {advancingPerGroup} vào Tứ kết
        </span>
      </div>

      <div className={`grid grid-cols-1 gap-4 ${groups.length > 1 ? 'md:grid-cols-2' : ''}`}>
        {groupTables.map(({ group, rows, deadlockedRows }) => (
          <Card
            key={group.id}
            data-testid={`team-battle-group-card-${group.name}`}
            className="overflow-hidden border-slate-200 bg-white shadow-2xs"
          >
            <CardHeader className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-3.5 py-2.5 text-white flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-sm font-extrabold flex items-center gap-1.5 text-white">
                <Trophy className="w-4 h-4 text-[#C9A227]" />
                <span>{group.name}</span>
              </CardTitle>
              <span className="text-[11px] font-bold text-[#FDE68A]">
                Top {advancingPerGroup} đi tiếp
              </span>
            </CardHeader>

            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50 text-[11px] font-extrabold text-slate-600">
                      <th className="py-2 pl-3 pr-1.5 text-left">#</th>
                      <th className="py-2 px-1.5 text-left">Đội</th>
                      <th className="py-2 px-1.5 text-center" title="Tổng số điểm đồng đội (trận con thắng)">
                        Điểm ĐĐ
                      </th>
                      <th className="py-2 px-1.5 text-center" title="Hiệu số trận con thắng - thua">
                        HS Trận
                      </th>
                      <th className="py-2 px-1.5 text-center" title="Tổng số trận đồng đội thắng">
                        Thắng ĐĐ
                      </th>
                      <th className="py-2 pl-1.5 pr-3 text-center" title="Hiệu số điểm nhỏ (tham khảo)">
                        HS Điểm
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => {
                      const isAdvancing = row.rank <= advancingPerGroup;
                      const isCutLine = idx === advancingPerGroup - 1 && idx < rows.length - 1;
                      return (
                        <tr
                          key={row.teamId}
                          className={`${
                            isCutLine
                              ? 'border-b-2 border-emerald-500'
                              : 'border-b border-slate-100 last:border-b-0'
                          } ${isAdvancing ? 'bg-emerald-50/35' : 'bg-white'}`}
                        >
                          <td className="py-2.5 pl-3 pr-1.5 font-extrabold tabular-nums">
                            <span
                              className={`inline-flex w-5 h-5 items-center justify-center rounded-full text-[11px] ${
                                isAdvancing
                                  ? 'bg-[#0F3D2E] text-[#FDE68A]'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {row.rank}
                            </span>
                          </td>
                          <td className="py-2.5 px-1.5 font-bold text-[#0F172A]">
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="truncate max-w-[140px] sm:max-w-[180px]">
                                {row.teamName}
                              </span>
                              {row.needsPlayoffOrDraw && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                                  ⚡ Tie-break
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-1.5 text-center font-black text-sm text-[#0F3D2E] tabular-nums">
                            {row.teamPoints}
                          </td>
                          <td className="py-2.5 px-1.5 text-center font-bold text-slate-700 tabular-nums">
                            {row.subMatchDiff > 0 ? `+${row.subMatchDiff}` : row.subMatchDiff}
                          </td>
                          <td className="py-2.5 px-1.5 text-center font-bold text-slate-700 tabular-nums">
                            {row.teamMatchesWon}/{row.matchesPlayed}
                          </td>
                          <td className="py-2.5 pl-1.5 pr-3 text-center font-semibold text-slate-500 tabular-nums">
                            {row.pointDiff > 0 ? `+${row.pointDiff}` : row.pointDiff}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {deadlockedRows.length >= 2 && (
                <div
                  data-testid={`group-deadlock-banner-${group.id}`}
                  className="border-t border-amber-200 bg-amber-50/90 px-3.5 py-2.5 space-y-2"
                >
                  <p className="text-[11px] font-bold text-amber-950 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#C81E3A] shrink-0 mt-0.5" />
                    <span>
                      {deadlockedRows[0]!.tie_break_note} ({deadlockedRows.map((r) => r.teamName).join(' • ')})
                    </span>
                  </p>
                  {isAdmin && (
                    <button
                      type="button"
                      data-testid={`spawn-group-final-battle-btn-${group.id}`}
                      disabled={spawningGroupId === group.id}
                      onClick={() => void handleSpawnGroupFinalBattle(group.id, deadlockedRows)}
                      className="min-h-[40px] w-full rounded-xl bg-[#C81E3A] hover:bg-[#a91830] px-3 text-xs font-extrabold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      {spawningGroupId === group.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Flame className="w-3.5 h-3.5" />
                      )}
                      <span>
                        💥 Mở trận phụ FINAL BATTLE ({deadlockedRows[0]!.teamName} vs{' '}
                        {deadlockedRows[1]!.teamName})
                      </span>
                    </button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
