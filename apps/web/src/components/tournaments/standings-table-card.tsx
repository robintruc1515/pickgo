'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Share2, Trophy } from 'lucide-react';
import type { StandingsResult } from '@tournament-os/engine';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { splitDoublesTeamName } from '@/components/tournaments/team-players-stack';
import type { TappedPlayerTarget } from '@/components/tournaments/tournament-player-profile-sheet';
import { cn } from '@/lib/utils';

export interface StandingsTeamMember {
  name: string;
  avatarUrl?: string | null;
  gender?: string | null;
  rosterId?: string | null;
  playerId?: string | null;
  profileId?: string | null;
}

interface StandingsTableCardProps {
  tournamentId: string;
  tournamentName?: string;
  tournamentLogoUrl?: string | null;
  clubLogoUrl?: string | null;
  title: string;
  standingsRes: StandingsResult;
  teamMap: Map<string, string>;
  teamMembersByTeam: Map<string, StandingsTeamMember[]>;
  isAdmin?: boolean;
  onSelectPlayer?: (target: TappedPlayerTarget) => void;
  onWalkover?: (teamId: string, teamName: string) => void;
  onShareToClub?: () => void;
}

export function formatTieBreakMethodVN(method: string): string {
  switch (method) {
    case 'head_to_head':
      return 'Đối đầu trực tiếp';
    case 'mini_table':
      return 'Bảng phụ các đội bằng điểm';
    case 'game_diff':
      return 'Hiệu số ván';
    case 'point_diff':
    case 'points_diff':
      return 'Hiệu số điểm';
    case 'points_scored':
      return 'Tổng điểm ghi';
    default:
      return 'Chỉ số phụ';
  }
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  return `${parts[0]!.slice(0, 1)}${parts[parts.length - 1]!.slice(0, 1)}`.toUpperCase();
}

export function StandingsTableCard({
  tournamentId,
  tournamentName,
  tournamentLogoUrl,
  clubLogoUrl,
  title,
  standingsRes,
  teamMap,
  teamMembersByTeam,
  isAdmin = false,
  onSelectPlayer,
  onWalkover,
  onShareToClub,
}: StandingsTableCardProps) {
  const [logoStage, setLogoStage] = useState<'tournament' | 'club' | 'fallback'>('tournament');

  useEffect(() => {
    setLogoStage('tournament');
  }, [tournamentLogoUrl, clubLogoUrl]);

  const resolvedTournamentLogo = resolveMediaUrl(tournamentLogoUrl);
  const resolvedClubLogo = resolveMediaUrl(clubLogoUrl);

  const activeLogoUrl =
    logoStage === 'tournament'
      ? (resolvedTournamentLogo ?? resolvedClubLogo)
      : logoStage === 'club'
        ? resolvedClubLogo
        : null;

  const handleLogoError = () => {
    if (
      logoStage === 'tournament' &&
      resolvedTournamentLogo &&
      resolvedClubLogo &&
      resolvedClubLogo !== resolvedTournamentLogo
    ) {
      setLogoStage('club');
    } else {
      setLogoStage('fallback');
    }
  };

  const tieNotes = standingsRes.miniTableResolutions.map((mt) => {
    const names = mt.resolvedOrder.map((tid) => teamMap.get(tid) ?? 'Đội').join(' › ');
    if (mt.method === 'point_diff') {
      const diffs = mt.resolvedOrder
        .map((tid) => {
          const row = standingsRes.standings.find((s) => s.teamId === tid);
          const d = row?.pointsDiff ?? 0;
          return d > 0 ? `+${d}` : `${d}`;
        })
        .join(' so với ');
      return `${names} (Hiệu số điểm: ${diffs})`;
    }
    return `${names} (${formatTieBreakMethodVN(mt.method)})`;
  });

  return (
    <Card className="border-slate-200 shadow-xs overflow-hidden rounded-2xl">
      <CardHeader className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white py-3 px-4">
        <div className="flex items-center justify-between gap-2.5 min-w-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div
              data-testid="standings-header-logo"
              className="w-10 h-10 rounded-xl bg-white border border-white/25 overflow-hidden flex items-center justify-center shrink-0 shadow-xs"
            >
              {activeLogoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={activeLogoUrl}
                  alt={tournamentName || title}
                  onError={handleLogoError}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Trophy className="h-5 w-5 text-[#C9A227]" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              {tournamentName && (
                <p className="text-[11px] font-semibold text-emerald-100/90 truncate">
                  {tournamentName}
                </p>
              )}
              <CardTitle className="text-sm sm:text-base font-extrabold leading-snug truncate">
                {title}
              </CardTitle>
            </div>
          </div>
          {onShareToClub && (
            <button
              type="button"
              onClick={onShareToClub}
              data-testid="share-standings-club-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 hover:bg-white/25 px-2.5 py-1.5 text-xs font-bold text-white shrink-0 transition"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Chia sẻ Tường CLB</span>
              <span className="sm:hidden">Tường CLB</span>
            </button>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-0">
        <table className="w-full table-fixed text-xs sm:text-sm" data-testid="standings-table">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-bold text-slate-600">
              <th className="w-11 py-2.5 pl-3 pr-1 text-left">Hạng</th>
              <th className="py-2.5 px-1.5 text-left">Đội</th>
              <th className="hidden sm:table-cell w-12 py-2.5 px-1 text-center">Trận</th>
              <th className="w-12 py-2.5 px-1 text-center">Thắng</th>
              <th className="w-11 py-2.5 px-1 text-center">Thua</th>
              <th className="w-14 py-2.5 px-1 text-center">Hiệu số</th>
              <th className="w-12 py-2.5 pl-1 pr-3 text-right">Điểm</th>
              {isAdmin && onWalkover && <th className="w-8 py-2.5 pr-2 text-right"></th>}
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {standingsRes.standings.map((s) => {
              const tName = teamMap.get(s.teamId) ?? 'Chờ xác định';
              const existingMembers = teamMembersByTeam.get(s.teamId) ?? [];
              const displayList: StandingsTeamMember[] =
                existingMembers.length > 0
                  ? existingMembers
                  : splitDoublesTeamName(tName).map((nm) => ({ name: nm }));

              const rowBgClass =
                s.rank === 1
                  ? 'bg-[#FFFBEB]/80'
                  : s.rank === 2
                    ? 'bg-slate-50/75'
                    : s.rank === 3
                      ? 'bg-orange-50/45'
                      : 'bg-white';

              const rankBadge =
                s.rank === 1 ? (
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#FEF3C7] border border-[#C9A227] text-xs font-extrabold shadow-2xs">
                    🥇
                  </span>
                ) : s.rank === 2 ? (
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 border border-slate-300 text-xs font-extrabold">
                    🥈
                  </span>
                ) : s.rank === 3 ? (
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-orange-50 border border-amber-400/70 text-xs font-extrabold">
                    🥉
                  </span>
                ) : (
                  <span className="inline-flex h-7 w-7 items-center justify-center text-xs font-bold text-slate-600 tabular-nums">
                    {s.rank}
                  </span>
                );

              return (
                <tr key={s.teamId} className={rowBgClass}>
                  <td className="py-2.5 pl-3 pr-1 align-middle">{rankBadge}</td>

                  <td className="py-2.5 px-1.5 align-middle min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      {/* Compact avatar/initials cluster shown cleanly on sm+ to keep 390px crisp */}
                      <div className="hidden sm:flex -space-x-1.5 shrink-0">
                        {displayList.slice(0, 2).map((mb, aIdx) => (
                          <span
                            key={`${s.teamId}-av-${aIdx}`}
                            className="w-6 h-6 rounded-full border border-white bg-[#0F3D2E]/10 text-[#0F3D2E] text-[10px] font-extrabold flex items-center justify-center overflow-hidden shadow-2xs"
                          >
                            {mb.avatarUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={mb.avatarUrl}
                                alt={mb.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              getInitials(mb.name)
                            )}
                          </span>
                        ))}
                      </div>

                      {/* Single-row team / players names (no duplicate secondary line) */}
                      <div className="min-w-0 flex-1 font-bold text-[#0F172A] flex flex-wrap items-center gap-x-1 gap-y-0.5 leading-snug">
                        {displayList.map((mb, pIdx) => (
                          <span
                            key={`${s.teamId}-nm-${pIdx}`}
                            className="inline-flex items-center max-w-full"
                          >
                            {pIdx > 0 && <span className="text-slate-400 mr-1">–</span>}
                            {onSelectPlayer ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectPlayer({
                                    tournamentId,
                                    teamId: s.teamId,
                                    teamName: tName,
                                    name: mb.name,
                                    avatarUrl: mb.avatarUrl ?? null,
                                    gender: mb.gender ?? null,
                                    rosterId: mb.rosterId ?? null,
                                    playerId: mb.playerId ?? null,
                                    profileId: mb.profileId ?? null,
                                  });
                                }}
                                className="py-0.5 px-0.5 -mx-0.5 rounded hover:text-[#0F3D2E] hover:bg-emerald-50/70 active:bg-emerald-50 underline decoration-dotted decoration-slate-300 underline-offset-2 text-left break-words"
                              >
                                {mb.name}
                              </button>
                            ) : (
                              <span className="break-words">{mb.name}</span>
                            )}
                          </span>
                        ))}
                        {s.needsPlayoffOrDraw && (
                          <span
                            title="Bằng mọi chỉ số, cần đấu Playoff hoặc bốc thăm phân hạng"
                            className="text-amber-600 shrink-0"
                          >
                            ⚠️
                          </span>
                        )}
                      </div>
                    </div>
                  </td>

                  <td className="hidden sm:table-cell py-2.5 px-1 text-center font-medium text-slate-600 tabular-nums">
                    {s.played}
                  </td>

                  <td className="py-2.5 px-1 text-center font-semibold text-emerald-700 tabular-nums">
                    {s.won}
                  </td>

                  <td className="py-2.5 px-1 text-center font-medium text-slate-600 tabular-nums">
                    {s.lost}
                  </td>

                  <td
                    className={cn(
                      'py-2.5 px-1 text-center font-bold tabular-nums whitespace-nowrap',
                      s.pointsDiff > 0
                        ? 'text-emerald-700'
                        : s.pointsDiff < 0
                          ? 'text-rose-600'
                          : 'text-slate-500',
                    )}
                  >
                    {s.pointsDiff > 0 ? `+${s.pointsDiff}` : s.pointsDiff}
                  </td>

                  <td className="py-2.5 pl-1 pr-3 text-right align-middle">
                    <span className="inline-flex min-w-[28px] h-7 px-2 items-center justify-center rounded-lg bg-[#0F3D2E] text-white text-xs font-extrabold tabular-nums">
                      {s.standingPoints}
                    </span>
                  </td>

                  {isAdmin && onWalkover && (
                    <td className="py-2.5 pr-2 text-right align-middle">
                      <button
                        type="button"
                        onClick={() => onWalkover(s.teamId, tName)}
                        title="Đánh dấu bỏ cuộc"
                        className="p-1.5 rounded-lg text-amber-600 hover:text-amber-800 hover:bg-amber-50"
                      >
                        <AlertTriangle className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>

        {tieNotes.length > 0 && (
          <div className="border-t border-slate-100 bg-slate-50/75 px-3.5 py-2.5 text-[11px] text-slate-600 space-y-1">
            <p className="font-bold text-[#0F3D2E]">⚖️ Phân định khi bằng điểm:</p>
            {tieNotes.map((note, idx) => (
              <p key={idx}>• {note}</p>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
