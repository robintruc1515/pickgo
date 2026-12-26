'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Flame,
  Image as ImageIcon,
  Loader2,
  Moon,
  Share2,
  Sun,
  Trophy,
  X,
} from 'lucide-react';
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
  draft_score_a?: number | null;
  draft_score_b?: number | null;
  draft_note?: string | null;
  draft_updated_at?: string | null;
  queue_priority?: number | null;
  promotion_reason?: string | null;
  promoted_at?: string | null;
  live_state: Record<string, unknown> | null;
  lineup_metadata?: Record<string, unknown> | null;
  lineup_updated_by_role?: string | null;
  lineup_updated_at?: string | null;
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
  tournamentName?: string;
  tvMode?: boolean;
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
  tournamentName = 'Bảng Xếp Hạng Team Battle',
  tvMode = false,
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
  const [theme, setTheme] = useState<'arena' | 'light'>('arena');
  const [detailTeam, setDetailTeam] = useState<{
    groupId: string;
    groupName: string;
    row: TeamBattleGroupStandingRow;
  } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState<'16:9' | '9:16' | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('pickgo_bracket_theme_v1');
      if (saved === 'light' || saved === 'arena') setTheme(saved);
    } catch {
      // ignore
    }
    const onThemeEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<'arena' | 'light'>).detail;
      if (detail === 'arena' || detail === 'light') setTheme(detail);
    };
    window.addEventListener('pickgo-arena-theme-change', onThemeEvent);
    return () => window.removeEventListener('pickgo-arena-theme-change', onThemeEvent);
  }, []);

  const toggleTheme = () => {
    const next = theme === 'arena' ? 'light' : 'arena';
    setTheme(next);
    try {
      window.localStorage.setItem('pickgo_bracket_theme_v1', next);
    } catch {
      // ignore
    }
    window.dispatchEvent(new CustomEvent('pickgo-arena-theme-change', { detail: next }));
  };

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

  const isArena = theme === 'arena';
  const nextStageLabel = groups.length <= 2 ? 'Bán kết' : 'Tứ kết';

  const exportStandingsPng = async (aspect: '16:9' | '9:16') => {
    setExportBusy(aspect);
    try {
      const w = aspect === '16:9' ? 1920 : 1080;
      const h = aspect === '16:9' ? 1080 : 1920;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#050D1E');
      bg.addColorStop(0.55, '#0A1A3A');
      bg.addColorStop(1, '#071329');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(245, 197, 66, 0.55)';
      ctx.lineWidth = 3;
      ctx.strokeRect(24, 24, w - 48, h - 48);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#F5C542';
      ctx.font = '800 24px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.fillText('BẢNG XẾP HẠNG CHÍNH THỨC • PICKGO ARENA', w / 2, 82);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 40px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.fillText(tournamentName.slice(0, 48), w / 2, 134);

      const cols = aspect === '16:9' && groupTables.length > 1 ? 2 : 1;
      const padX = 64;
      const gap = 36;
      const cardW = (w - padX * 2 - gap * (cols - 1)) / cols;
      const startY = 180;

      groupTables.forEach((tbl, gIdx) => {
        const col = gIdx % cols;
        const rowBlock = Math.floor(gIdx / cols);
        const gx = padX + col * (cardW + gap);
        const cardH = Math.max(240, 120 + tbl.rows.length * 64);
        const gy = startY + rowBlock * (cardH + 34);

        ctx.fillStyle = 'rgba(11, 28, 56, 0.9)';
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(gx, gy, cardW, cardH, 20);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#0E2A56';
        ctx.beginPath();
        ctx.roundRect(gx, gy, cardW, 56, [20, 20, 0, 0]);
        ctx.fill();

        ctx.textAlign = 'left';
        ctx.fillStyle = '#FDE68A';
        ctx.font = '900 24px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText(`🏆 ${tbl.group.name}`, gx + 24, gy + 36);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#BAE6FD';
        ctx.font = '700 18px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText(`Top ${advancingPerGroup} vào ${nextStageLabel}`, gx + cardW - 24, gy + 36);

        ctx.textAlign = 'left';
        ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
        ctx.font = '700 16px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText('#   ĐỘI', gx + 24, gy + 88);
        ctx.textAlign = 'right';
        ctx.fillText('ĐIỂM ĐĐ   •   HS TRẬN   •   HS ĐIỂM', gx + cardW - 24, gy + 88);

        tbl.rows.forEach((r, idx) => {
          const ry = gy + 104 + idx * 60;
          const isQual = r.rank <= advancingPerGroup;
          ctx.fillStyle = isQual ? 'rgba(245, 197, 66, 0.14)' : 'rgba(255, 255, 255, 0.04)';
          ctx.beginPath();
          ctx.roundRect(gx + 16, ry, cardW - 32, 50, 12);
          ctx.fill();
          if (isQual) {
            ctx.fillStyle = '#F5C542';
            ctx.fillRect(gx + 16, ry + 6, 5, 38);
          }

          ctx.textAlign = 'left';
          ctx.fillStyle = isQual ? '#FDE68A' : '#94A3B8';
          ctx.font = '900 20px "Be Vietnam Pro", system-ui, sans-serif';
          ctx.fillText(`${r.rank}`, gx + 34, ry + 32);

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 21px "Be Vietnam Pro", system-ui, sans-serif';
          ctx.fillText(r.teamName.slice(0, 22), gx + 70, ry + 32);

          const sDiff = r.subMatchDiff > 0 ? `+${r.subMatchDiff}` : `${r.subMatchDiff}`;
          const pDiff = r.pointDiff > 0 ? `+${r.pointDiff}` : `${r.pointDiff}`;
          ctx.textAlign = 'right';
          ctx.fillStyle = isQual ? '#F5C542' : '#E2E8F0';
          ctx.font = '900 20px "Be Vietnam Pro", system-ui, sans-serif';
          ctx.fillText(`${r.teamPoints}đ   |   ${sDiff}   |   ${pDiff}`, gx + cardW - 32, ry + 32);
        });
      });

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return;
      const fileName = `pickgo-standings-${aspect.replace(':', 'x')}.png`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExportBusy(null);
    }
  };

  return (
    <div
      data-testid="team-battle-standings-grid"
      data-bracket-theme={theme}
      className={`rounded-3xl p-3 sm:p-4 space-y-3 transition-colors ${
        isArena
          ? 'border border-sky-400/25 bg-gradient-to-b from-[#050D1E] via-[#0A1A3A] to-[#071329] text-white shadow-xl'
          : 'space-y-3'
      }`}
    >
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

      <div
        className={`rounded-2xl border px-3.5 py-2.5 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
          isArena
            ? 'border-white/15 bg-white/5 text-slate-200'
            : 'border-slate-200 bg-white text-slate-600'
        }`}
      >
        <div className="space-y-0.5">
          <span>
            <strong className={isArena ? 'text-[#FDE68A]' : 'text-[#0F3D2E]'}>
              Thứ tự xếp hạng Team Battle:
            </strong>{' '}
            1. Điểm ĐĐ → 2. HS Trận → 3. Thắng ĐĐ → 4. Đối đầu → Final Battle.
          </span>
          <div className="flex items-center gap-1.5 font-bold">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-400" />
            <span className={isArena ? 'text-emerald-300' : 'text-[#0F3D2E]'}>
              Top {advancingPerGroup} vào {nextStageLabel}
            </span>
            <span className="opacity-65">· Chạm tên đội để xem chi tiết</span>
          </div>
        </div>

        {!tvMode && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="standings-theme-toggle"
              onClick={toggleTheme}
              className={`min-h-[34px] inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-bold transition ${
                isArena
                  ? 'border border-white/20 bg-white/10 text-white hover:bg-white/20'
                  : 'border border-slate-300 bg-slate-50 text-[#0F3D2E]'
              }`}
            >
              {isArena ? (
                <Sun className="w-3.5 h-3.5 text-[#F5C542]" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-[#0F3D2E]" />
              )}
              <span>{isArena ? 'Nền sáng' : 'Sân khấu Pro'}</span>
            </button>

            <button
              type="button"
              data-testid="standings-export-open-btn"
              onClick={() => setExportOpen(true)}
              className="min-h-[34px] inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#F5C542] to-[#D99B16] px-2.5 py-1 text-xs font-black text-[#050D1E]"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Xuất ảnh BXH HD</span>
            </button>
          </div>
        )}
      </div>

      <div className={`grid grid-cols-1 gap-4 ${groups.length > 1 ? 'md:grid-cols-2' : ''}`}>
        {groupTables.map(({ group, rows, deadlockedRows }) => (
          <Card
            key={group.id}
            data-testid={`team-battle-group-card-${group.name}`}
            className={`overflow-hidden shadow-2xs ${
              isArena
                ? 'border border-sky-400/35 bg-[#0B1C38]/85 text-white'
                : 'border-slate-200 bg-white'
            }`}
          >
            <CardHeader
              className={`px-3.5 py-2.5 text-white flex flex-row items-center justify-between space-y-0 ${
                isArena
                  ? 'bg-gradient-to-r from-[#0E2A56] to-[#071836] border-b border-sky-400/30'
                  : 'bg-gradient-to-r from-[#0F3D2E] to-[#165B43]'
              }`}
            >
              <CardTitle className="text-sm font-extrabold flex items-center gap-1.5 text-white">
                <Trophy className="w-4 h-4 text-[#F5C542]" />
                <span>{group.name}</span>
              </CardTitle>
              <span className="text-[11px] font-bold text-[#FDE68A]">
                Top {advancingPerGroup} vào {nextStageLabel}
              </span>
            </CardHeader>

            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr
                      className={`border-b text-[11px] font-extrabold ${
                        isArena
                          ? 'border-white/10 bg-white/5 text-sky-200'
                          : 'border-slate-100 bg-slate-50 text-slate-600'
                      }`}
                    >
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
                          onClick={() => setDetailTeam({ groupId: group.id, groupName: group.name, row })}
                          className={`cursor-pointer transition ${
                            isCutLine
                              ? 'border-b-2 border-emerald-400'
                              : isArena
                                ? 'border-b border-white/10 last:border-b-0'
                                : 'border-b border-slate-100 last:border-b-0'
                          } ${
                            isArena
                              ? isAdvancing
                                ? 'bg-[#F5C542]/10 hover:bg-[#F5C542]/20'
                                : 'hover:bg-white/5'
                              : isAdvancing
                                ? 'bg-emerald-50/35 hover:bg-emerald-50/60'
                                : 'bg-white hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 pl-3 pr-1.5 font-extrabold tabular-nums">
                            <span
                              className={`inline-flex w-5 h-5 items-center justify-center rounded-full text-[11px] ${
                                isAdvancing
                                  ? isArena
                                    ? 'bg-[#F5C542] text-[#050D1E]'
                                    : 'bg-[#0F3D2E] text-[#FDE68A]'
                                  : isArena
                                    ? 'bg-white/10 text-slate-300'
                                    : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {row.rank}
                            </span>
                          </td>
                          <td className={`py-2.5 px-1.5 font-bold ${isArena ? 'text-white' : 'text-[#0F172A]'}`}>
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="truncate max-w-[140px] sm:max-w-[180px] underline-offset-2 hover:underline">
                                {row.teamName}
                              </span>
                              {row.needsPlayoffOrDraw && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                                  ⚡ Tie-break
                                </span>
                              )}
                            </div>
                          </td>
                          <td
                            className={`py-2.5 px-1.5 text-center font-black text-sm tabular-nums ${
                              isArena ? 'text-[#F5C542]' : 'text-[#0F3D2E]'
                            }`}
                          >
                            {row.teamPoints}
                          </td>
                          <td
                            className={`py-2.5 px-1.5 text-center font-bold tabular-nums ${
                              isArena ? 'text-slate-200' : 'text-slate-700'
                            }`}
                          >
                            {row.subMatchDiff > 0 ? `+${row.subMatchDiff}` : row.subMatchDiff}
                          </td>
                          <td
                            className={`py-2.5 px-1.5 text-center font-bold tabular-nums ${
                              isArena ? 'text-slate-200' : 'text-slate-700'
                            }`}
                          >
                            {row.teamMatchesWon}/{row.matchesPlayed}
                          </td>
                          <td
                            className={`py-2.5 pl-1.5 pr-3 text-center font-semibold tabular-nums ${
                              isArena ? 'text-slate-300' : 'text-slate-500'
                            }`}
                          >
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

      {/* Team Detail Bottom Sheet */}
      {detailTeam && (() => {
        const teamParents = parentMatches.filter(
          (m) =>
            m.group_id === detailTeam.groupId &&
            (m.team1_id === detailTeam.row.teamId || m.team2_id === detailTeam.row.teamId),
        );
        return (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="tb-standings-team-sheet"
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4"
            onClick={() => setDetailTeam(null)}
          >
            <div
              className="w-full max-w-md max-h-[82dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[#F5C542]/40 bg-gradient-to-b from-[#0A1A3A] to-[#050D1E] text-white p-4 pb-7 sm:pb-5 space-y-3 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold text-[#F5C542]">
                    {detailTeam.groupName} • Hạng #{detailTeam.row.rank}
                  </span>
                  <h3 className="text-base font-black text-white">{detailTeam.row.teamName}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailTeam(null)}
                  className="rounded-full p-1.5 text-slate-300 hover:bg-white/10"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-4 gap-2 rounded-2xl border border-white/15 bg-white/5 p-2.5 text-center text-xs tabular-nums">
                <div>
                  <div className="text-[10px] text-slate-300">Điểm ĐĐ</div>
                  <div className="font-black text-[#F5C542] text-sm">{detailTeam.row.teamPoints}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-300">HS Trận</div>
                  <div className="font-bold text-white text-sm">
                    {detailTeam.row.subMatchDiff > 0 ? `+${detailTeam.row.subMatchDiff}` : detailTeam.row.subMatchDiff}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-300">Thắng ĐĐ</div>
                  <div className="font-bold text-white text-sm">
                    {detailTeam.row.teamMatchesWon}/{detailTeam.row.matchesPlayed}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-300">HS Điểm</div>
                  <div className="font-bold text-white text-sm">
                    {detailTeam.row.pointDiff > 0 ? `+${detailTeam.row.pointDiff}` : detailTeam.row.pointDiff}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                {teamParents.map((pm) => {
                  const isSideA = pm.team1_id === detailTeam.row.teamId;
                  const oppId = isSideA ? pm.team2_id : pm.team1_id;
                  const oppName = (oppId ? teamById.get(oppId)?.name : null) ?? 'Chờ xác định';
                  const pSubs = subMatches
                    .filter((sm) => sm.parent_match_id === pm.id)
                    .sort((a, b) => a.slot_order - b.slot_order);
                  return (
                    <div key={pm.id} className="rounded-xl border border-white/10 bg-white/5 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-extrabold">
                        <span>vs {oppName}</span>
                        <span className="text-[#FDE68A]">
                          {pm.status === 'completed'
                            ? pm.winner_id === detailTeam.row.teamId
                              ? '✓ Thắng'
                              : pm.winner_id === null
                                ? 'Hòa'
                                : 'Thua'
                            : 'Chờ đấu'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {pSubs.map((sm) => {
                          const myScore = isSideA ? sm.score_a : sm.score_b;
                          const oppScore = isSideA ? sm.score_b : sm.score_a;
                          const done = sm.status === 'confirmed' || sm.status === 'walkover';
                          return (
                            <span
                              key={sm.id}
                              className="rounded-md bg-[#061126] border border-white/15 px-2 py-0.5 text-[10.5px] font-bold tabular-nums text-slate-200"
                            >
                              {sm.sub_code}: {done ? `${myScore}–${oppScore}` : '—'}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Standings HD PNG Export Modal */}
      {exportOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
          onClick={() => setExportOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-[#F5C542]/40 bg-gradient-to-b from-[#0A1A3A] to-[#050D1E] text-white p-5 pb-7 sm:pb-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <ImageIcon className="h-5 w-5 text-[#F5C542]" />
                Xuất ảnh BXH HD
              </h3>
              <button
                type="button"
                onClick={() => setExportOpen(false)}
                className="rounded-full p-1.5 text-slate-300 hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-300">
              Xuất bảng xếp hạng PNG sắc nét chuẩn <strong className="text-[#FDE68A]">PickGo Arena</strong>.
            </p>
            <div className="space-y-2.5">
              <button
                type="button"
                data-testid="export-standings-16x9-btn"
                disabled={exportBusy !== null}
                onClick={() => void exportStandingsPng('16:9')}
                className="w-full min-h-[48px] rounded-2xl border border-sky-400/50 bg-[#0E2A56] px-4 text-xs font-extrabold text-white flex items-center justify-center gap-2 hover:bg-[#153B75]"
              >
                {exportBusy === '16:9' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4 text-[#38BDF8]" />}
                Ảnh BXH Ngang 16:9 (1920×1080)
              </button>
              <button
                type="button"
                data-testid="export-standings-9x16-btn"
                disabled={exportBusy !== null}
                onClick={() => void exportStandingsPng('9:16')}
                className="w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#FACC15] via-[#F5C542] to-[#D99B16] px-4 text-xs font-extrabold text-[#050D1E] flex items-center justify-center gap-2"
              >
                {exportBusy === '9:16' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
                Ảnh BXH Dọc Story 9:16 (1080×1920)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
