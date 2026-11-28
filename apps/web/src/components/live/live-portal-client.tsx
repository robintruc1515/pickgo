'use client';

import { useEffect, useState, useCallback } from 'react';
import { Tv, Smartphone, Trophy, Radio, CalendarClock, ListOrdered } from 'lucide-react';
import {
  computeStandings,
  DEFAULT_SCORING_RULES,
  type Match as EngineMatch,
  type ScoringRules,
  type UUID,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Badge, statusVariant } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { STATUS_LABELS } from '@/lib/utils';

interface LiveTournament {
  id: string;
  name: string;
  slug: string;
  status: string;
  startDate: string;
  location: string;
  clubName: string;
}

interface LiveCategory {
  id: string;
  name: string;
  type: string;
  format: string;
  scoring_rules: unknown;
}

interface LiveCourt {
  id: string;
  name: string;
}

interface LiveTeam {
  id: string;
  category_id: string;
  name: string;
  seed: number | null;
  withdrawn: boolean;
}

interface LiveGroup {
  id: string;
  category_id: string;
  name: string;
  teamIds: string[];
}

interface LiveMatch {
  id: string;
  category_id: string;
  group_id: string | null;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  winner_id: string | null;
  status: string;
  court_id: string | null;
  scheduled_time: string | null;
  walkover: boolean;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
}

function parseRules(raw: unknown): ScoringRules {
  if (!raw || typeof raw !== 'object') return DEFAULT_SCORING_RULES;
  return { ...DEFAULT_SCORING_RULES, ...(raw as Partial<ScoringRules>) };
}

export function LivePortalClient({
  tournament,
  categories,
  courts,
  teams,
  groups,
  initialMatches,
}: {
  tournament: LiveTournament;
  categories: LiveCategory[];
  courts: LiveCourt[];
  teams: LiveTeam[];
  groups: LiveGroup[];
  initialMatches: LiveMatch[];
}) {
  const supabase = createClient();
  const [matches, setMatches] = useState<LiveMatch[]>(initialMatches);
  const [tvMode, setTvMode] = useState(false);
  const [tab, setTab] = useState<'live' | 'standings' | 'schedule'>('live');
  const [selectedCatId, setSelectedCatId] = useState(categories[0]?.id ?? '');

  const refetchMatches = useCallback(async () => {
    const { data } = await supabase
      .from('matches')
      .select(
        'id, category_id, group_id, round, match_index, team1_id, team2_id, winner_id, status, court_id, scheduled_time, walkover, game_scores(game_number, team1_score, team2_score)',
      )
      .eq('tournament_id', tournament.id)
      .order('round', { ascending: true })
      .order('match_index', { ascending: true });

    if (data) {
      setMatches(
        data.map((m) => ({
          id: m.id,
          category_id: m.category_id,
          group_id: m.group_id,
          round: m.round,
          match_index: m.match_index,
          team1_id: m.team1_id,
          team2_id: m.team2_id,
          winner_id: m.winner_id,
          status: m.status,
          court_id: m.court_id,
          scheduled_time: m.scheduled_time,
          walkover: m.walkover,
          scores: (
            (m.game_scores as unknown as Array<{
              game_number: number;
              team1_score: number;
              team2_score: number;
            }>) ?? []
          ).sort((a, b) => a.game_number - b.game_number),
        })),
      );
    }
  }, [supabase, tournament.id]);

  useRealtimeResync(
    `live-portal-${tournament.id}`,
    refetchMatches,
    [
      { event: '*', table: 'matches', filter: `tournament_id=eq.${tournament.id}` },
      { event: '*', table: 'game_scores' },
    ],
  );

  // Supabase Realtime subscription
  useEffect(() => {
    const channel = supabase
      .channel(`live_tournament_${tournament.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'matches',
          filter: `tournament_id=eq.${tournament.id}`,
        },
        () => {
          refetchMatches();
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_scores',
        },
        () => {
          refetchMatches();
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, tournament.id, refetchMatches]);

  const teamMap = new Map(teams.map((t) => [t.id, t.name]));
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const liveMatches = matches.filter((m) => m.status === 'in_progress');

  // --- TV BOARD MODE (Toàn màn hình tại sân) ---
  if (tvMode) {
    return (
      <div className="min-h-screen bg-gray-950 text-white p-6 flex flex-col">
        <header className="flex items-center justify-between border-b border-gray-800 pb-4 mb-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-green-600 flex items-center justify-center">
              <Trophy className="w-7 h-7" />
            </div>
            <div>
              <p className="text-sm text-green-400 font-semibold uppercase tracking-wider">
                {tournament.clubName} • LIVE SCOREBOARD
              </p>
              <h1 className="text-2xl font-bold">{tournament.name}</h1>
            </div>
          </div>
          <Button
            variant="outline"
            onClick={() => setTvMode(false)}
            className="border-gray-700 bg-gray-900 text-gray-200 hover:bg-gray-800"
          >
            <Smartphone className="w-4 h-4" />
            Chế độ Mobile
          </Button>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 flex-1">
          {courts.map((court) => {
            const courtMatch =
              liveMatches.find((m) => m.court_id === court.id) ??
              matches.find((m) => m.court_id === court.id && m.status === 'scheduled');

            return (
              <div
                key={court.id}
                className={`rounded-2xl border p-6 flex flex-col justify-between ${
                  courtMatch?.status === 'in_progress'
                    ? 'bg-gray-900 border-green-500/70 shadow-lg shadow-green-950/30'
                    : 'bg-gray-900/60 border-gray-800'
                }`}
              >
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xl font-bold text-green-400">{court.name}</span>
                  {courtMatch ? (
                    <Badge variant={courtMatch.status === 'in_progress' ? 'success' : 'info'}>
                      {courtMatch.status === 'in_progress' ? 'ĐANG ĐẤU' : 'SẮP ĐẤU'}
                    </Badge>
                  ) : (
                    <Badge variant="default">TRỐNG SÂN</Badge>
                  )}
                </div>

                {courtMatch ? (
                  <div className="space-y-4">
                    <p className="text-xs text-gray-400">
                      {catMap.get(courtMatch.category_id)?.name} • Vòng {courtMatch.round}
                    </p>
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xl font-semibold truncate">
                          {teamMap.get(courtMatch.team1_id ?? '') ?? 'TBD'}
                        </span>
                        <div className="flex gap-2 shrink-0">
                          {courtMatch.scores.map((s) => (
                            <span
                              key={s.game_number}
                              className="w-11 h-11 rounded-lg bg-gray-800 flex items-center justify-center text-2xl font-bold text-green-400 font-mono"
                            >
                              {s.team1_score}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xl font-semibold truncate">
                          {teamMap.get(courtMatch.team2_id ?? '') ?? 'TBD'}
                        </span>
                        <div className="flex gap-2 shrink-0">
                          {courtMatch.scores.map((s) => (
                            <span
                              key={s.game_number}
                              className="w-11 h-11 rounded-lg bg-gray-800 flex items-center justify-center text-2xl font-bold text-blue-400 font-mono"
                            >
                              {s.team2_score}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-gray-500 text-center py-8">Chưa có trận trên sân</p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // --- MOBILE / PUBLIC PORTAL MODE ---
  const selectedCategory = catMap.get(selectedCatId);
  const selectedGroups = groups.filter((g) => g.category_id === selectedCatId);

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200 sticky top-0 z-20">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-green-600 uppercase">
                {tournament.clubName}
              </span>
              <Badge variant={statusVariant(tournament.status)}>
                {STATUS_LABELS[tournament.status] ?? tournament.status}
              </Badge>
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-gray-900 truncate">
              {tournament.name}
            </h1>
          </div>

          <Button variant="outline" size="sm" onClick={() => setTvMode(true)}>
            <Tv className="w-4 h-4" />
            TV Board
          </Button>
        </div>

        <div className="max-w-4xl mx-auto px-4 flex gap-1 border-t border-gray-100">
          {[
            { id: 'live', label: `Trực tiếp (${liveMatches.length})`, icon: Radio },
            { id: 'standings', label: 'Bảng xếp hạng', icon: ListOrdered },
            { id: 'schedule', label: 'Lịch & Kết quả', icon: CalendarClock },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id as typeof tab)}
              className={`px-3 py-2.5 text-sm font-medium border-b-2 flex items-center gap-1.5 ${
                tab === item.id
                  ? 'border-green-600 text-green-700'
                  : 'border-transparent text-gray-500'
              }`}
            >
              <item.icon className="w-4 h-4" />
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4 space-y-6">
        {tab === 'live' && (
          <div className="space-y-4">
            {liveMatches.length === 0 ? (
              <Card>
                <CardContent className="py-12 text-center text-sm text-gray-500">
                  Hiện chưa có trận nào đang diễn ra trực tiếp.
                </CardContent>
              </Card>
            ) : (
              liveMatches.map((m) => (
                <Card key={m.id} className="border-green-300 shadow-sm">
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs text-gray-500">
                      <span>{catMap.get(m.category_id)?.name}</span>
                      <Badge variant="success">
                        {courts.find((c) => c.id === m.court_id)?.name ?? 'Đang đấu'}
                      </Badge>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between font-semibold">
                        <span>{teamMap.get(m.team1_id ?? '') ?? 'TBD'}</span>
                        <span className="font-mono text-green-700">
                          {m.scores.map((s) => s.team1_score).join(' | ') || '0'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between font-semibold">
                        <span>{teamMap.get(m.team2_id ?? '') ?? 'TBD'}</span>
                        <span className="font-mono text-blue-700">
                          {m.scores.map((s) => s.team2_score).join(' | ') || '0'}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        )}

        {tab === 'standings' && (
          <div className="space-y-4">
            <select
              value={selectedCatId}
              onChange={(e) => setSelectedCatId(e.target.value)}
              className="h-10 rounded-lg border border-gray-300 bg-white px-3 text-sm w-full sm:w-auto"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            {selectedGroups.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center text-sm text-gray-500">
                  Nội dung này chưa chia bảng hoặc thi đấu loại trực tiếp.
                </CardContent>
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {selectedGroups.map((grp) => {
                  const rules = parseRules(selectedCategory?.scoring_rules);
                  const engineMatches: EngineMatch[] = matches
                    .filter((m) => m.category_id === selectedCatId)
                    .map((m) => ({
                      id: m.id as UUID,
                      categoryId: m.category_id as UUID,
                      tournamentId: tournament.id as UUID,
                      groupId: (m.group_id as UUID) ?? null,
                      bracketPosition: null,
                      round: m.round,
                      matchIndex: m.match_index,
                      team1Id: (m.team1_id as UUID) ?? null,
                      team2Id: (m.team2_id as UUID) ?? null,
                      scores: m.scores.map((s) => ({
                        game: s.game_number,
                        team1Score: s.team1_score,
                        team2Score: s.team2_score,
                      })),
                      winnerId: (m.winner_id as UUID) ?? null,
                      loserId: null,
                      status: m.status as EngineMatch['status'],
                      courtId: (m.court_id as UUID) ?? null,
                      scheduledTime: m.scheduled_time,
                      startedAt: null,
                      completedAt: null,
                      walkover: m.walkover,
                      walkoverWinnerId: null,
                      feederMatch1Id: null,
                      feederMatch2Id: null,
                      feederMatch1Slot: 'winner',
                      feederMatch2Slot: 'winner',
                    }));

                  const res = computeStandings(
                    engineMatches,
                    grp.id as UUID,
                    grp.teamIds as UUID[],
                    rules,
                  );

                  return (
                    <Card key={grp.id}>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base">{grp.name}</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-gray-200 text-xs text-gray-500">
                              <th className="py-2 text-left">#</th>
                              <th className="py-2 text-left">Đội</th>
                              <th className="py-2 text-center">T-B</th>
                              <th className="py-2 text-center">HS</th>
                              <th className="py-2 text-right">Điểm</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {res.standings.map((s) => (
                              <tr key={s.teamId}>
                                <td className="py-2 font-semibold">{s.rank}</td>
                                <td className="py-2 font-medium">{teamMap.get(s.teamId) ?? 'TBD'}</td>
                                <td className="py-2 text-center">
                                  {s.won}-{s.lost}
                                </td>
                                <td className="py-2 text-center">
                                  {s.pointsDiff >= 0 ? `+${s.pointsDiff}` : s.pointsDiff}
                                </td>
                                <td className="py-2 text-right font-bold text-green-700">
                                  {s.standingPoints}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'schedule' && (
          <Card>
            <CardContent className="divide-y divide-gray-100 p-4">
              {matches.length === 0 ? (
                <p className="py-8 text-center text-sm text-gray-500">Chưa có lịch thi đấu.</p>
              ) : (
                matches.map((m) => (
                  <div key={m.id} className="py-3 flex items-center justify-between gap-2 text-sm">
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs text-gray-400">
                        {catMap.get(m.category_id)?.name} •{' '}
                        {courts.find((c) => c.id === m.court_id)?.name ?? 'Chưa xếp sân'}{' '}
                        {m.scheduled_time
                          ? `• ${new Date(m.scheduled_time).toLocaleTimeString('vi-VN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : ''}
                      </p>
                      <p className="font-medium text-gray-900 truncate">
                        {teamMap.get(m.team1_id ?? '') ?? 'TBD'} vs{' '}
                        {teamMap.get(m.team2_id ?? '') ?? 'TBD'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {m.scores.length > 0 && (
                        <span className="font-mono text-xs bg-gray-100 px-2 py-1 rounded">
                          {m.scores.map((s) => `${s.team1_score}-${s.team2_score}`).join(', ')}
                        </span>
                      )}
                      <Badge variant={m.status === 'completed' ? 'success' : 'default'}>
                        {m.status}
                      </Badge>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
