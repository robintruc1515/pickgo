'use client';

import { Fragment, useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  Tv,
  Smartphone,
  Trophy,
  Radio,
  CalendarClock,
  ListOrdered,
  Sparkles,
  UserCheck,
  ScrollText,
} from 'lucide-react';
import {
  computeStandings,
  parseScoringRules,
  type Match as EngineMatch,
  type ScoringRules,
  type UUID,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Badge, statusVariant } from '@/components/ui/badge';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  GhostPlayerSheet,
  type GhostPlayerSummary,
} from '@/components/social/ghost-player-sheet';
import { LiveBlacklistReveal } from '@/components/live/live-blacklist-reveal';
import { LiveDrawRoomOverlay } from '@/components/draw/live-draw-room-overlay';
import { LiveGroupDrawRoomOverlay } from '@/components/draw/live-group-draw-room-overlay';
import { ProBracketViewer } from '@/components/bracket/ProBracketViewer';
import { MatchListSection } from '@/components/tournaments/match-list-section';
import {
  splitDoublesTeamName,
  TeamPlayersStack,
} from '@/components/tournaments/team-players-stack';
import { TournamentPlayerClaimSheet } from '@/components/live/tournament-player-claim-sheet';
import {
  TournamentPlayerProfileSheet,
  type PlayerMatchSummary,
  type TappedPlayerTarget,
} from '@/components/tournaments/tournament-player-profile-sheet';
import { useLiveDrawRoom } from '@/hooks/use-live-draw-room';
import { useLiveGroupDrawRoom } from '@/hooks/use-live-group-draw-room';
import { formatDateVN, STATUS_LABELS } from '@/lib/utils';

interface LiveTournament {
  id: string;
  name: string;
  slug: string;
  status: string;
  startDate: string;
  startTime?: string | null;
  location: string;
  venueName?: string | null;
  venueAddress?: string | null;
  clubName: string;
  logoUrl?: string | null;
  clubLogoUrl?: string | null;
  playerScoreMode?: 'director_only' | 'player_submit_confirm';
  charterText?: string | null;
  charterUpdatedAt?: string | null;
}

interface ClubSeasonOption {
  id: string;
  name: string;
  shortLabel: string;
  slug: string;
  startDate: string;
  status: string;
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

interface LiveRosterMember {
  team_id: string;
  player_id: string | null;
  profile_id: string | null;
  player_name: string;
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
  live_court_state?: {
    serving_side?: 'a' | 'b';
    serving_team?: 'a' | 'b';
    server_number?: 1 | 2;
    callout_text?: string;
    call_text?: string;
  } | null;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
}

function parseRules(raw: unknown): ScoringRules {
  return parseScoringRules(
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null,
  );
}

function formatTieBreakMethod(method: string): string {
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
      return 'Tổng điểm ghi được';
    default:
      return 'Chỉ số phụ';
  }
}

export function LivePortalClient({
  tournament,
  initialTab = 'live',
  currentUserId = null,
  initialDrawOpen = false,
  initialDrawTvMode = false,
  clubSeasons = [],
  categories,
  courts,
  teams,
  roster = [],
  groups,
  initialMatches,
  standingsSnapshots = [],
}: {
  tournament: LiveTournament;
  initialTab?: 'live' | 'standings' | 'schedule' | 'charter';
  currentUserId?: string | null;
  initialDrawOpen?: boolean;
  initialDrawTvMode?: boolean;
  clubSeasons?: ClubSeasonOption[];
  categories: LiveCategory[];
  courts: LiveCourt[];
  teams: LiveTeam[];
  roster?: LiveRosterMember[];
  groups: LiveGroup[];
  initialMatches: LiveMatch[];
  standingsSnapshots?: Array<{ category_id: string; version: number; finalized_at: string }>;
}) {
  const supabase = createClient();
  const [matches, setMatches] = useState<LiveMatch[]>(initialMatches);
  const [tournamentStatusState, setTournamentStatusState] = useState<string>(tournament.status);
  const [logoUrl, setLogoUrl] = useState<string | null>(tournament.logoUrl ?? null);
  const [playerScoreMode, setPlayerScoreMode] = useState<'director_only' | 'player_submit_confirm'>(
    tournament.playerScoreMode ?? 'director_only',
  );
  const [startDateState, setStartDateState] = useState(tournament.startDate);
  const [startTimeState, setStartTimeState] = useState<string | null>(tournament.startTime ?? null);
  const [venueNameState, setVenueNameState] = useState<string | null>(
    tournament.venueName ?? (tournament.location?.trim() || null),
  );
  const [venueAddressState, setVenueAddressState] = useState<string | null>(
    tournament.venueAddress ?? null,
  );
  const [charterTextState, setCharterTextState] = useState<string | null>(
    tournament.charterText ?? null,
  );
  const [charterUpdatedAtState, setCharterUpdatedAtState] = useState<string | null>(
    tournament.charterUpdatedAt ?? null,
  );
  const [tvMode, setTvMode] = useState(false);
  const [bracketTvMode, setBracketTvMode] = useState(false);
  const [tab, setTab] = useState<'live' | 'standings' | 'bracket' | 'schedule' | 'charter'>(
    initialTab,
  );
  const [selectedCatId, setSelectedCatId] = useState(categories[0]?.id ?? '');
  const [ghostPlayer, setGhostPlayer] = useState<GhostPlayerSummary | null>(null);
  const [drawOverlayOpen, setDrawOverlayOpen] = useState<boolean>(initialDrawOpen);
  const [drawOverlayTvMode, setDrawOverlayTvMode] = useState<boolean>(initialDrawTvMode);
  const [activeDrawPlayerId, setActiveDrawPlayerId] = useState<string | null>(null);
  const [groupDrawOverlayOpen, setGroupDrawOverlayOpen] = useState<boolean>(false);
  const [activeGroupTeamId, setActiveGroupTeamId] = useState<string | null>(null);
  const [rosterState, setRosterState] = useState<LiveRosterMember[]>(roster);
  const [claimSheetOpen, setClaimSheetOpen] = useState(false);
  const [tappedPlayer, setTappedPlayer] = useState<TappedPlayerTarget | null>(null);
  const [snapshotsState, setSnapshotsState] = useState(standingsSnapshots);

  useEffect(() => {
    setSnapshotsState(standingsSnapshots);
  }, [standingsSnapshots]);

  useEffect(() => {
    setRosterState(roster);
  }, [roster]);

  const refetchRoster = useCallback(async () => {
    const teamIdsList = teams.map((t) => t.id);
    if (teamIdsList.length === 0) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any)
      .from('team_roster')
      .select('team_id, player_id, profile_id, player_name')
      .in('team_id', teamIdsList)
      .eq('is_active', true);
    if (Array.isArray(data)) {
      setRosterState(data as LiveRosterMember[]);
    }
  }, [supabase, teams]);

  useEffect(() => {
    if (!currentUserId) return;
    const channel = supabase
      .channel(`live-my-claims-${tournament.id}-${currentUserId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'standings_snapshots',
          filter: `tournament_id=eq.${tournament.id}`,
        },
        (payload) => {
          const snap = payload.new as {
            category_id?: string;
            version?: number;
            finalized_at?: string;
          };
          if (snap.category_id && typeof snap.version === 'number' && snap.finalized_at) {
            setSnapshotsState((prev) => [
              {
                category_id: snap.category_id!,
                version: snap.version!,
                finalized_at: snap.finalized_at!,
              },
              ...prev.filter((p) => p.category_id !== snap.category_id),
            ]);
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'tournament_player_claims',
          filter: `claimant_user_id=eq.${currentUserId}`,
        },
        () => {
          void refetchRoster();
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, tournament.id, currentUserId, refetchRoster]);

  useEffect(() => {
    setTournamentStatusState(tournament.status);
  }, [tournament.status]);

  useEffect(() => {
    setLogoUrl(tournament.logoUrl ?? null);
  }, [tournament.logoUrl]);

  useEffect(() => {
    setPlayerScoreMode(tournament.playerScoreMode ?? 'director_only');
  }, [tournament.playerScoreMode]);

  useEffect(() => {
    setCharterTextState(tournament.charterText ?? null);
    setCharterUpdatedAtState(tournament.charterUpdatedAt ?? null);
  }, [tournament.charterText, tournament.charterUpdatedAt]);

  useEffect(() => {
    const channel = supabase
      .channel(`live-tournament-cfg-${tournament.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'standings_snapshots',
          filter: `tournament_id=eq.${tournament.id}`,
        },
        (payload) => {
          const snap = payload.new as {
            category_id?: string;
            version?: number;
            finalized_at?: string;
          };
          if (snap.category_id && typeof snap.version === 'number' && snap.finalized_at) {
            setSnapshotsState((prev) => [
              {
                category_id: snap.category_id!,
                version: snap.version!,
                finalized_at: snap.finalized_at!,
              },
              ...prev.filter((p) => p.category_id !== snap.category_id),
            ]);
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'tournaments',
          filter: `id=eq.${tournament.id}`,
        },
        (payload) => {
          const nextRow = payload.new as {
            status?: string;
            logo_url?: string | null;
            player_score_mode?: 'director_only' | 'player_submit_confirm';
            start_date?: string;
            start_time?: string | null;
            venue_name?: string | null;
            venue_address?: string | null;
            location?: string | null;
            charter_text?: string | null;
            charter_updated_at?: string | null;
          };
          if (nextRow.status) {
            setTournamentStatusState(nextRow.status);
          }
          if (nextRow.logo_url !== undefined) {
            setLogoUrl(nextRow.logo_url ?? null);
          }
          if (
            nextRow.player_score_mode === 'director_only' ||
            nextRow.player_score_mode === 'player_submit_confirm'
          ) {
            setPlayerScoreMode(nextRow.player_score_mode);
          }
          if (nextRow.start_date) setStartDateState(nextRow.start_date);
          if (nextRow.start_time !== undefined) setStartTimeState(nextRow.start_time ?? null);
          if (nextRow.venue_name !== undefined || nextRow.location !== undefined) {
            setVenueNameState(nextRow.venue_name ?? (nextRow.location?.trim() || null));
          }
          if (nextRow.venue_address !== undefined) {
            setVenueAddressState(nextRow.venue_address ?? null);
          }
          if (nextRow.charter_text !== undefined) {
            setCharterTextState(nextRow.charter_text ?? null);
          }
          if (nextRow.charter_updated_at !== undefined) {
            setCharterUpdatedAtState(nextRow.charter_updated_at ?? null);
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, tournament.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('tab') === 'bracket') setTab('bracket');
    if (sp.get('tab') === 'charter') setTab('charter');
    if (sp.get('view') === 'bracket-tv') {
      setTab('bracket');
      setBracketTvMode(true);
    }
    if (sp.get('groupDraw') === '1') setGroupDrawOverlayOpen(true);
  }, []);

  const {
    roomState: drawRoomState,
    onlineCount: drawOnlineCount,
    onlinePlayerIds: drawOnlinePlayerIds,
    shouldReplayActiveDraw,
    markDrawSeen,
  } = useLiveDrawRoom({
    eventId: selectedCatId || null,
    currentUserId,
    activePlayerId: activeDrawPlayerId,
    role: activeDrawPlayerId ? 'player' : 'spectator',
    enabled: Boolean(selectedCatId),
    onDrawStarted: () => {
      setDrawOverlayOpen(true);
    },
  });

  // Auto-open overlay if iPhone unlocks within the 120s replay window of an unseen draw
  useEffect(() => {
    if (shouldReplayActiveDraw && drawRoomState?.draw?.reveal_status === 'revealing') {
      setDrawOverlayOpen(true);
    }
  }, [shouldReplayActiveDraw, drawRoomState?.draw?.reveal_status]);

  const activeCategoryObj = categories.find((c) => c.id === selectedCatId);
  const isGroupOrKoCategory =
    activeCategoryObj?.format === 'rr_to_ko' ||
    activeCategoryObj?.format === 'round_robin_knockout' ||
    activeCategoryObj?.format === 'knockout';

  const {
    state: groupDrawState,
    isOfflineCache: groupBracketOffline,
    onlineCount: groupOnlineCount,
    shouldReplayActiveDraw: shouldReplayGroupDraw,
    refreshState: refreshGroupDrawState,
    markDrawSeen: markGroupDrawSeen,
  } = useLiveGroupDrawRoom({
    eventId: selectedCatId || null,
    currentUserId,
    activeTeamId: activeGroupTeamId,
    role: activeGroupTeamId ? 'player' : 'spectator',
    enabled: Boolean(selectedCatId && isGroupOrKoCategory),
    onGroupDrawStarted: () => {
      setGroupDrawOverlayOpen(true);
    },
  });

  useEffect(() => {
    if (shouldReplayGroupDraw && groupDrawState?.active_draw?.reveal_status === 'revealing') {
      setGroupDrawOverlayOpen(true);
    }
  }, [groupDrawState?.active_draw?.reveal_status, shouldReplayGroupDraw]);

  const refetchMatches = useCallback(async () => {
    const { data } = await supabase
      .from('matches')
      .select(
        'id, category_id, group_id, round, match_index, team1_id, team2_id, winner_id, status, court_id, scheduled_time, walkover, live_court_state, game_scores(game_number, team1_score, team2_score)',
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
          live_court_state: (m as unknown as { live_court_state?: LiveMatch['live_court_state'] }).live_court_state ?? null,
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
          void refetchMatches();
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
          void refetchMatches();
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, tournament.id, refetchMatches]);

  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const rosterByTeam = useMemo(() => {
    const map = new Map<string, LiveRosterMember[]>();
    for (const r of rosterState) {
      const list = map.get(r.team_id) ?? [];
      list.push(r);
      map.set(r.team_id, list);
    }
    return map;
  }, [rosterState]);

  const myTeamIds = useMemo(() => {
    if (!currentUserId) return new Set<string>();
    return new Set(
      rosterState.filter((r) => r.profile_id === currentUserId).map((r) => r.team_id),
    );
  }, [rosterState, currentUserId]);

  const liveMatches = matches.filter((m) => m.status === 'in_progress');

  // --- TV BOARD MODE ---
  if (tvMode) {
    return (
      <div className="min-h-screen bg-gray-950 text-white p-6 flex flex-col">
        <header className="flex items-center justify-between border-b border-gray-800 pb-4 mb-6">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#0F3D2E] border border-[#C9A227]/60 overflow-hidden flex items-center justify-center shrink-0">
              {(logoUrl ?? tournament.clubLogoUrl) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resolveMediaUrl(logoUrl ?? tournament.clubLogoUrl) ?? undefined}
                  alt={tournament.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Trophy className="w-7 h-7 text-[#C9A227]" />
              )}
            </div>
            <div>
              <p className="text-sm text-emerald-400 font-semibold uppercase tracking-wider">
                {tournament.clubName} • LIVE SCOREBOARD
              </p>
              <h1 className="text-2xl font-bold">{tournament.name}</h1>
              <p className="text-xs text-gray-300 tabular-nums mt-0.5">
                📅 {formatDateVN(startDateState)}
                {startTimeState ? ` • ⏰ ${startTimeState}` : ''}
                {venueNameState ? ` • 📍 ${venueNameState}` : ''}
              </p>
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
                    ? 'bg-gray-900 border-emerald-500/70 shadow-lg shadow-emerald-950/30'
                    : 'bg-gray-900/60 border-gray-800'
                }`}
              >
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xl font-bold text-emerald-400">{court.name}</span>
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
                      {(courtMatch.live_court_state?.callout_text ||
                        courtMatch.live_court_state?.call_text) && (
                        <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F3D2E] border border-[#C9A227]/60 px-2.5 py-1 text-xs font-extrabold text-[#FACC15] tabular-nums">
                          <span>🏓 Đọc điểm:</span>
                          <span>
                            {courtMatch.live_court_state.callout_text ||
                              courtMatch.live_court_state.call_text}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-3">
                        <TeamPlayersStack
                          teamName={teamMap.get(courtMatch.team1_id ?? '') ?? 'TBD'}
                          players={(rosterByTeam.get(courtMatch.team1_id ?? '') ?? []).map(
                            (mb) => mb.player_name,
                          )}
                          isServing={
                            courtMatch.live_court_state?.serving_side === 'a' ||
                            courtMatch.live_court_state?.serving_team === 'a'
                          }
                          dark
                          size="lg"
                        />
                        <div className="flex gap-2 shrink-0">
                          {courtMatch.scores.map((s) => (
                            <span
                              key={s.game_number}
                              className="w-11 h-11 rounded-lg bg-gray-800 flex items-center justify-center text-2xl font-bold text-emerald-400 font-mono"
                            >
                              {s.team1_score}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <TeamPlayersStack
                          teamName={teamMap.get(courtMatch.team2_id ?? '') ?? 'TBD'}
                          players={(rosterByTeam.get(courtMatch.team2_id ?? '') ?? []).map(
                            (mb) => mb.player_name,
                          )}
                          isServing={
                            courtMatch.live_court_state?.serving_side === 'b' ||
                            courtMatch.live_court_state?.serving_team === 'b'
                          }
                          dark
                          size="lg"
                        />
                        <div className="flex gap-2 shrink-0">
                          {courtMatch.scores.map((s) => (
                            <span
                              key={s.game_number}
                              className="w-11 h-11 rounded-lg bg-gray-800 flex items-center justify-center text-2xl font-bold text-amber-400 font-mono"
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

        {groupDrawState && (
        <LiveGroupDrawRoomOverlay
          open={groupDrawOverlayOpen}
          onClose={() => setGroupDrawOverlayOpen(false)}
          state={groupDrawState}
          currentUserId={currentUserId}
          onlineCount={groupOnlineCount}
          selectedTeamId={activeGroupTeamId}
          onSelectTeamId={setActiveGroupTeamId}
          shouldReplayActiveDraw={shouldReplayGroupDraw}
          onMarkDrawSeen={markGroupDrawSeen}
          onViewBracket={() => setTab('bracket')}
        />
      )}

      {drawRoomState && (
          <LiveDrawRoomOverlay
            open={drawOverlayOpen}
            onClose={() => setDrawOverlayOpen(false)}
            roomState={drawRoomState}
            currentUserId={currentUserId}
            onlineCount={drawOnlineCount}
            onlinePlayerIds={drawOnlinePlayerIds}
            shouldReplayActiveDraw={shouldReplayActiveDraw}
            initialTvMode={true}
            onSelectPlayerId={setActiveDrawPlayerId}
            onMarkDrawSeen={markDrawSeen}
          />
        )}
      </div>
    );
  }

  // --- MOBILE / PUBLIC PORTAL MODE ---
  const selectedCategory = catMap.get(selectedCatId);
  const categoryTeams = teams.filter((t) => t.category_id === selectedCatId && !t.withdrawn);
  const selectedGroups = groups.filter((g) => g.category_id === selectedCatId);
  const isRoundRobinSingleTable = selectedCategory?.format === 'round_robin';
  const isSingleTableFallback =
    (isRoundRobinSingleTable || selectedGroups.length === 0) && categoryTeams.length > 0;
  const effectiveGroups: LiveGroup[] =
    !isRoundRobinSingleTable && selectedGroups.length > 0
      ? selectedGroups
      : isSingleTableFallback
        ? [
            {
              id: 'single-table',
              category_id: selectedCatId,
              name: selectedCategory?.name
                ? `Bảng xếp hạng — ${selectedCategory.name}`
                : 'Bảng xếp hạng chung',
              teamIds: categoryTeams.map((t) => t.id),
            },
          ]
        : [];

  const switchTabQuery = tab === 'schedule' ? 'matches' : tab;

  return (
    <div className="min-h-screen bg-[#F8F9FA] overflow-x-hidden">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-4xl mx-auto px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
              {(logoUrl ?? tournament.clubLogoUrl) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resolveMediaUrl(logoUrl ?? tournament.clubLogoUrl) ?? undefined}
                  alt={tournament.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Trophy className="w-5 h-5 text-[#C9A227]" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-extrabold text-[#0F3D2E] uppercase">
                  {tournament.clubName}
                </span>
                <Badge variant={statusVariant(tournamentStatusState)}>
                  {STATUS_LABELS[tournamentStatusState] ?? tournamentStatusState}
                </Badge>
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold text-[#0F172A] truncate">
                {tournament.name}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 tabular-nums mt-0.5">
                <span>📅 {formatDateVN(startDateState)}</span>
                {startTimeState && <span>• ⏰ {startTimeState}</span>}
                {venueNameState && (
                  <span>
                    • 📍{' '}
                    {venueAddressState && /^https?:\/\//i.test(venueAddressState) ? (
                      <a
                        href={venueAddressState}
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-dotted text-[#0F3D2E]"
                      >
                        {venueNameState}
                      </a>
                    ) : (
                      venueNameState
                    )}
                  </span>
                )}
              </div>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setTvMode(true)}
            className="shrink-0 border-[#0F3D2E]/25 text-[#0F3D2E] hover:bg-[#ECFDF5]"
          >
            <Tv className="w-4 h-4" />
            TV Board
          </Button>
        </div>

        {/* Season Quick-Switcher Strip */}
        {clubSeasons.length > 1 && (
          <div className="max-w-4xl mx-auto px-4 pb-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {clubSeasons.map((s) => {
              const isCurrent = s.id === tournament.id;
              return (
                <Link
                  key={s.id}
                  href={`/live/${s.slug}?tab=${switchTabQuery}`}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold border transition ${
                    isCurrent
                      ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white shadow-xs'
                      : 'bg-white border-slate-200 text-[#0F172A] hover:border-[#C9A227]'
                  }`}
                >
                  {s.shortLabel}
                </Link>
              );
            })}
          </div>
        )}

        <div className="max-w-4xl mx-auto px-4 flex gap-1 border-t border-slate-100 overflow-x-auto">
          {[
            { id: 'live', label: `Trực tiếp (${liveMatches.length})`, icon: Radio },
            { id: 'standings', label: 'Bảng xếp hạng', icon: ListOrdered },
            ...(isGroupOrKoCategory
              ? [{ id: 'bracket', label: 'Sơ đồ đấu', icon: Trophy }]
              : []),
            { id: 'schedule', label: 'Lịch & Kết quả', icon: CalendarClock },
            ...(charterTextState?.trim() || tab === 'charter'
              ? [{ id: 'charter', label: 'Thể lệ', icon: ScrollText }]
              : []),
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as typeof tab)}
              className={`min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold border-b-2 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                tab === item.id
                  ? 'border-[#0F3D2E] text-[#0F3D2E]'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              <item.icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4 space-y-6">
        {rosterState.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center shrink-0">
                <UserCheck className="w-4 h-4" />
              </span>
              <p className="text-xs text-slate-700 font-medium leading-snug">
                {myTeamIds.size > 0
                  ? 'Đã liên kết tên của bạn trong giải — Lịch cá nhân & hồ sơ đã sẵn sàng!'
                  : 'Có tên trong danh sách Zalo? Xác nhận để mở khóa ⭐ Trận của tôi & lưu kết quả.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {myTeamIds.size > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setTab('schedule')}
                  className="min-h-[38px] rounded-xl bg-[#C9A227] hover:bg-[#D4AF37] text-[#0F3D2E] text-xs font-extrabold"
                >
                  ⭐ Xem trận của tôi
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setClaimSheetOpen(true)}
                  data-testid="open-player-claim-btn"
                  className="min-h-[38px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
                >
                  🙋 Nhận tên của tôi
                </Button>
              )}
            </div>
          </div>
        )}
        {isGroupOrKoCategory &&
          groupDrawState?.active_draw &&
          (groupDrawState.active_draw.reveal_status === 'lobby' ||
            groupDrawState.active_draw.reveal_status === 'revealing' ||
            groupDrawState.active_draw.reveal_status === 'published') && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#C9A227] bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white shadow-md">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#FDE68A]">
                  {groupDrawState.active_draw.reveal_status === 'lobby'
                    ? `Phòng Bốc Thăm Chia Bảng Đang Mở • ${groupOnlineCount} đang xem`
                    : groupDrawState.active_draw.reveal_status === 'revealing'
                      ? '🔥 Đang Quay Chia Bảng Trực Tiếp!'
                      : `🏆 Kết Quả Chia Bảng (Lần #${groupDrawState.active_draw.version_number})`}
                </p>
                <p className="mt-0.5 text-xs text-emerald-100/90">
                  Bấm để vào phòng quay đồng bộ &amp; nhận Thẻ Bảng Đấu 3D của đội bạn
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGroupDrawOverlayOpen(true)}
                className="min-h-[44px] rounded-xl bg-[#C9A227] px-4 text-xs font-extrabold text-[#071D15] shadow"
              >
                Vào Phòng Bốc Thăm
              </button>
            </div>
          )}
        {drawRoomState?.draw &&
          (drawRoomState.draw.reveal_status === 'lobby' ||
            drawRoomState.draw.reveal_status === 'revealing' ||
            (drawRoomState.draw.reveal_status === 'published' &&
              (drawRoomState.draw.snapshot?.teams?.length ?? 0) > 0)) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#C9A227] bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white shadow-md">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#C9A227]" />
                  <p className="text-xs font-extrabold uppercase tracking-wider text-[#FDE68A]">
                    {drawRoomState.draw.reveal_status === 'lobby'
                      ? `Phòng Bốc Thăm Partner Đang Mở • ${drawOnlineCount} đang chờ`
                      : drawRoomState.draw.reveal_status === 'revealing'
                        ? '🔥 Đang Bốc Thăm Chọn Partner Trực Tiếp!'
                        : `🎯 Kết Quả Bốc Thăm Partner (Lần #${drawRoomState.draw.version})`}
                  </p>
                </div>
                <p className="mt-0.5 text-xs text-emerald-100/90">
                  {drawRoomState.draw.reveal_status === 'lobby'
                    ? 'Vào phòng chờ & bật âm thanh ngay để đồng loạt quay tên đồng đội!'
                    : 'Xem thẻ cặp đôi 3D của bạn & tải ảnh 9:16 khoe lên Zalo.'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDrawOverlayTvMode(false);
                    setDrawOverlayOpen(true);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#C9A227] px-3.5 py-2 text-xs font-black text-[#071D15] shadow-sm hover:brightness-105"
                >
                  <Sparkles className="h-4 w-4" />
                  {drawRoomState.draw.reveal_status === 'lobby'
                    ? 'Vào phòng quay'
                    : 'Mở thẻ Partner'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawOverlayTvMode(true);
                    setDrawOverlayOpen(true);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/20"
                >
                  <Tv className="h-4 w-4" />
                  TV
                </button>
              </div>
            </div>
          )}

        <LiveBlacklistReveal categoryId={categories[0]?.id} />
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
                <Card key={m.id} className="border-emerald-300 shadow-sm">
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs text-gray-500">
                      <span>{catMap.get(m.category_id)?.name}</span>
                      <div className="flex items-center gap-1.5">
                        {(m.live_court_state?.callout_text || m.live_court_state?.call_text) && (
                          <span className="rounded-md bg-[#0F3D2E] text-[#FACC15] px-2 py-0.5 text-[11px] font-extrabold tabular-nums">
                            {m.live_court_state.callout_text || m.live_court_state.call_text}
                          </span>
                        )}
                        <Badge variant="success">
                          {courts.find((c) => c.id === m.court_id)?.name ?? 'Đang đấu'}
                        </Badge>
                      </div>
                    </div>
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <TeamPlayersStack
                          teamName={teamMap.get(m.team1_id ?? '') ?? 'TBD'}
                          players={(rosterByTeam.get(m.team1_id ?? '') ?? []).map(
                            (mb) => mb.player_name,
                          )}
                          isServing={
                            m.live_court_state?.serving_side === 'a' ||
                            m.live_court_state?.serving_team === 'a'
                          }
                          onPlayerClick={
                            m.team1_id
                              ? (pl, idx) => {
                                  const mb = rosterByTeam.get(m.team1_id!)?.[idx];
                                  setTappedPlayer({
                                    tournamentId: tournament.id,
                                    teamId: m.team1_id!,
                                    teamName: teamMap.get(m.team1_id!) ?? 'TBD',
                                    name: pl.name,
                                    playerId: mb?.player_id ?? null,
                                    profileId: mb?.profile_id ?? null,
                                  });
                                }
                              : undefined
                          }
                        />
                        <span className="font-mono text-lg font-bold text-[#0F3D2E] shrink-0 tabular-nums">
                          {m.scores.map((s) => s.team1_score).join(' | ') || '0'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3 pt-1 border-t border-slate-100">
                        <TeamPlayersStack
                          teamName={teamMap.get(m.team2_id ?? '') ?? 'TBD'}
                          players={(rosterByTeam.get(m.team2_id ?? '') ?? []).map(
                            (mb) => mb.player_name,
                          )}
                          isServing={
                            m.live_court_state?.serving_side === 'b' ||
                            m.live_court_state?.serving_team === 'b'
                          }
                          onPlayerClick={
                            m.team2_id
                              ? (pl, idx) => {
                                  const mb = rosterByTeam.get(m.team2_id!)?.[idx];
                                  setTappedPlayer({
                                    tournamentId: tournament.id,
                                    teamId: m.team2_id!,
                                    teamName: teamMap.get(m.team2_id!) ?? 'TBD',
                                    name: pl.name,
                                    playerId: mb?.player_id ?? null,
                                    profileId: mb?.profile_id ?? null,
                                  });
                                }
                              : undefined
                          }
                        />
                        <span className="font-mono text-lg font-bold text-amber-700 shrink-0 tabular-nums">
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

        {tab === 'bracket' && isGroupOrKoCategory && (
          <div className="space-y-4">
            {groupDrawState ? (
              <ProBracketViewer
                state={groupDrawState}
                isOfflineCache={groupBracketOffline}
                tvMode={bracketTvMode}
                onRefresh={refreshGroupDrawState}
              />
            ) : (
              <Card>
                <CardContent className="py-10 text-center text-sm text-slate-500">
                  Đang tải sơ đồ cây thi đấu...
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {tab === 'standings' && (() => {
          const catMatches = matches.filter((m) => m.category_id === selectedCatId);
          const pendingDrafts = catMatches.filter((m) => m.status === 'submitted').length;
          const incompleteCount = catMatches.filter((m) =>
            ['pending', 'scheduled', 'calling', 'in_progress'].includes(m.status),
          ).length;
          const completedCount = catMatches.filter((m) =>
            ['completed', 'walkover'].includes(m.status),
          ).length;
          const catSnapshot =
            snapshotsState.find((s) => s.category_id === selectedCatId) ?? null;
          const isFinalized =
            Boolean(catSnapshot) &&
            pendingDrafts === 0 &&
            incompleteCount === 0 &&
            completedCount > 0;

          return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {categories.length > 1 ? (
                <select
                  value={selectedCatId}
                  onChange={(e) => setSelectedCatId(e.target.value)}
                  className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm w-full sm:w-auto font-semibold text-[#0F172A]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-bold text-slate-600">
                  {selectedCategory?.name ?? 'Bảng xếp hạng'}
                </span>
              )}

              {catMatches.length > 0 && (
                isFinalized ? (
                  <span
                    data-testid="live-standings-finalized-badge"
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-extrabold text-[#0F3D2E]"
                  >
                    ✓ Đã tổng kết chính thức
                  </span>
                ) : (
                  <span
                    data-testid="live-standings-provisional-badge"
                    className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-bold text-amber-900"
                  >
                    BXH Tạm tính
                  </span>
                )
              )}
            </div>

            {effectiveGroups.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center text-sm text-slate-500">
                  Nội dung này chưa có đội hoặc trận đấu nào.
                </CardContent>
              </Card>
            ) : (
              <div
                className={`grid grid-cols-1 gap-4 ${
                  effectiveGroups.length > 1 ? 'md:grid-cols-2' : ''
                }`}
              >
                {effectiveGroups.map((grp) => {
                  const rules = parseRules(selectedCategory?.scoring_rules);
                  const engineMatches: EngineMatch[] = matches
                    .filter((m) => m.category_id === selectedCatId)
                    .map((m) => ({
                      id: m.id as UUID,
                      categoryId: m.category_id as UUID,
                      tournamentId: tournament.id as UUID,
                      groupId: ((isSingleTableFallback ? 'single-table' : m.group_id) as UUID) ?? null,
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

                  const tieNotes = res.miniTableResolutions.map((mt) => {
                    const names = mt.resolvedOrder
                      .map((tid) => teamMap.get(tid) ?? 'Đội')
                      .join(' › ');
                    if (mt.method === 'point_diff') {
                      const diffs = mt.resolvedOrder
                        .map((tid) => {
                          const row = res.standings.find((s) => s.teamId === tid);
                          const d = row?.pointsDiff ?? 0;
                          return d > 0 ? `+${d}` : `${d}`;
                        })
                        .join(' so với ');
                      return `${names} (Hiệu số ${diffs})`;
                    }
                    return `${names} (${formatTieBreakMethod(mt.method)})`;
                  });

                  return (
                    <Fragment key={grp.id}>
                    <Card className="border-slate-200 shadow-xs overflow-hidden">
                      <CardHeader className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white py-3 px-4">
                        <CardTitle className="text-sm sm:text-base font-extrabold flex items-center gap-2">
                          <Trophy className="h-4 w-4 text-[#C9A227] shrink-0" />
                          <span>{grp.name}</span>
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="p-0">
                        <table className="w-full table-fixed text-xs sm:text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase text-slate-500">
                              <th className="w-11 py-2.5 pl-3 pr-1 text-left">Hạng</th>
                              <th className="py-2.5 px-1.5 text-left">Đội / Cặp VĐV</th>
                              <th className="w-9 py-2.5 px-1 text-center">Tr</th>
                              <th className="w-12 py-2.5 px-1 text-center">T-B</th>
                              <th className="w-11 py-2.5 px-1 text-center">HS</th>
                              <th className="w-12 py-2.5 pl-1 pr-3 text-right">Điểm</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {res.standings.map((s) => {
                              const members = rosterByTeam.get(s.teamId) ?? [];
                              const rankBadge =
                                s.rank === 1 ? (
                                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#FEF3C7] border border-[#C9A227] text-xs font-extrabold">
                                    🥇
                                  </span>
                                ) : s.rank === 2 ? (
                                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 border border-slate-300 text-xs font-extrabold">
                                    🥈
                                  </span>
                                ) : s.rank === 3 ? (
                                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-orange-50 border border-orange-300 text-xs font-extrabold">
                                    🥉
                                  </span>
                                ) : (
                                  <span className="inline-flex h-6 w-6 items-center justify-center text-xs font-extrabold text-slate-600">
                                    {s.rank}
                                  </span>
                                );

                              return (
                                <tr
                                  key={s.teamId}
                                  className={s.rank <= 3 ? 'bg-[#FFFDF5]/50' : 'bg-white'}
                                >
                                  <td className="py-2.5 pl-3 pr-1 align-middle">{rankBadge}</td>
                                  <td className="py-2.5 px-1.5 align-middle min-w-0">
                                    <div className="font-bold text-[#0F172A] flex flex-wrap items-center gap-x-1 gap-y-0.5">
                                      {(() => {
                                        const tName = teamMap.get(s.teamId) ?? 'TBD';
                                        const displayList =
                                          members.length > 0
                                            ? members.map((mb) => ({
                                                name: mb.player_name,
                                                playerId: mb.player_id,
                                                profileId: mb.profile_id,
                                              }))
                                            : splitDoublesTeamName(tName).map((nm) => ({
                                                name: nm,
                                                playerId: null,
                                                profileId: null,
                                              }));
                                        return displayList.map((mb, pIdx) => (
                                          <span key={`${s.teamId}-st-${pIdx}`} className="inline-flex items-center">
                                            {pIdx > 0 && <span className="text-slate-400 mr-1">–</span>}
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setTappedPlayer({
                                                  tournamentId: tournament.id,
                                                  teamId: s.teamId,
                                                  teamName: tName,
                                                  name: mb.name,
                                                  playerId: mb.playerId,
                                                  profileId: mb.profileId,
                                                })
                                              }
                                              className="py-0.5 px-1 -mx-1 rounded hover:text-[#0F3D2E] hover:bg-emerald-50/70 active:bg-emerald-50 underline decoration-dotted decoration-slate-300 underline-offset-2 text-left"
                                            >
                                              {mb.name}
                                            </button>
                                          </span>
                                        ));
                                      })()}
                                      {s.needsPlayoffOrDraw && (
                                        <span
                                          title="Bằng mọi chỉ số, cần Playoff / Bốc thăm"
                                          className="text-amber-600 shrink-0"
                                        >
                                          ⚠️
                                        </span>
                                      )}
                                    </div>
                                    {members.length > 0 && (
                                      <p className="text-[11px] text-slate-500 truncate">
                                        {members.map((mb, idx) => (
                                          <span key={`${mb.team_id}-${mb.player_name}-${idx}`}>
                                            {idx > 0 ? ' • ' : ''}
                                            {mb.profile_id ? (
                                              <Link
                                                href={`/members/${mb.profile_id}`}
                                                className="font-medium text-[#0F3D2E] hover:underline"
                                              >
                                                {mb.player_name}
                                              </Link>
                                            ) : (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setGhostPlayer({
                                                    name: mb.player_name,
                                                    matchesPlayed: s.played,
                                                    matchesWon: s.won,
                                                  })
                                                }
                                                className="hover:underline text-slate-600"
                                              >
                                                {mb.player_name}
                                              </button>
                                            )}
                                          </span>
                                        ))}
                                      </p>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-1 text-center font-medium text-slate-600">
                                    {s.played}
                                  </td>
                                  <td className="py-2.5 px-1 text-center font-semibold text-slate-700 whitespace-nowrap">
                                    {s.won}-{s.lost}
                                  </td>
                                  <td
                                    className={`py-2.5 px-1 text-center font-bold whitespace-nowrap ${
                                      s.pointsDiff > 0
                                        ? 'text-emerald-700'
                                        : s.pointsDiff < 0
                                          ? 'text-rose-600'
                                          : 'text-slate-500'
                                    }`}
                                  >
                                    {s.pointsDiff > 0 ? `+${s.pointsDiff}` : s.pointsDiff}
                                  </td>
                                  <td className="py-2.5 pl-1 pr-3 text-right font-extrabold text-[#0F3D2E]">
                                    {s.standingPoints}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>

                        {tieNotes.length > 0 && (
                          <div className="border-t border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-[11px] text-slate-600 space-y-0.5">
                            <p className="font-bold text-[#0F3D2E]">⚖️ Phân định khi bằng điểm:</p>
                            {tieNotes.map((note, idx) => (
                              <p key={idx}>{note}</p>
                            ))}
                          </div>
                        )}
                      </CardContent>
                    </Card>

                    {/* Stat Strip (4 thẻ thống kê) & Podium Top 3 (RR v1.0) */}
                    {res.standings.length > 0 && (
                      <div className="space-y-4 mt-3">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                            <p className="text-[11px] font-semibold text-slate-500 uppercase">
                              Tổng số trận
                            </p>
                            <p className="text-lg font-extrabold text-[#0F3D2E] mt-0.5">
                              {engineMatches.filter((m) => m.status === 'completed' || m.status === 'walkover').length}
                              <span className="text-xs font-normal text-slate-400">
                                /{engineMatches.length}
                              </span>
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                            <p className="text-[11px] font-semibold text-slate-500 uppercase">
                              Số cặp VĐV
                            </p>
                            <p className="text-lg font-extrabold text-[#0F3D2E] mt-0.5">
                              {res.standings.length}
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                            <p className="text-[11px] font-semibold text-slate-500 uppercase">
                              Luật tính điểm
                            </p>
                            <p className="text-lg font-extrabold text-[#0F3D2E] mt-0.5">
                              {rules.winPoints}đ/thắng
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                            <p className="text-[11px] font-semibold text-slate-500 uppercase">
                              Hiệu số cao nhất
                            </p>
                            <p className="text-lg font-extrabold text-emerald-700 mt-0.5">
                              {(() => {
                                const maxDiff = Math.max(...res.standings.map((r) => r.pointsDiff));
                                return maxDiff > 0 ? `+${maxDiff}` : `${maxDiff}`;
                              })()}
                            </p>
                          </div>
                        </div>

                        {res.standings.some((r) => r.played > 0) && (
                          <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-[#FFFDF7] to-amber-50/40 p-3.5 space-y-2.5">
                            <p className="text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E] flex items-center gap-1.5">
                              <Trophy className="w-4 h-4 text-[#C9A227]" />
                              Bục Vinh Danh Top 3
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              {res.standings.slice(0, 3).map((podium) => {
                                const medal =
                                  podium.rank === 1 ? '🥇 Vô địch' : podium.rank === 2 ? '🥈 Á quân' : '🥉 Hạng Ba';
                                return (
                                  <div
                                    key={podium.teamId}
                                    className={`rounded-xl border p-3 bg-white shadow-2xs ${
                                      podium.rank === 1
                                        ? 'border-[#C9A227] ring-1 ring-[#C9A227]/30'
                                        : 'border-slate-200'
                                    }`}
                                  >
                                    <p className="text-[11px] font-bold text-[#C9A227]">{medal}</p>
                                    <p className="text-sm font-extrabold text-[#0F3D2E] truncate mt-0.5">
                                      {teamMap.get(podium.teamId) ?? 'TBD'}
                                    </p>
                                    <p className="text-xs text-slate-600 mt-0.5">
                                      <strong>{podium.standingPoints}đ</strong> · {podium.won}-{podium.lost} · HS{' '}
                                      {podium.pointsDiff > 0 ? `+${podium.pointsDiff}` : podium.pointsDiff}
                                    </p>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    </Fragment>
                  );
                })}
              </div>
            )}
          </div>
          );
        })()}

        {tab === 'schedule' && (
          <MatchListSection
            title={`Lịch thi đấu (${matches.length} trận)`}
            matches={matches}
            teamMap={teamMap}
            courtMap={new Map(courts.map((c) => [c.id, c.name]))}
            categoryMap={new Map(categories.map((c) => [c.id, c.name]))}
            rosterByTeam={
              new Map(
                Array.from(rosterByTeam.entries()).map(([tid, list]) => [
                  tid,
                  list.map((mb) => mb.player_name),
                ]),
              )
            }
            teamMembersByTeam={
              new Map(
                Array.from(rosterByTeam.entries()).map(([tid, list]) => [
                  tid,
                  list.map((mb) => ({
                    name: mb.player_name,
                    player_id: mb.player_id,
                    profile_id: mb.profile_id,
                  })),
                ]),
              )
            }
            tournamentId={tournament.id}
            isAdmin={false}
            myTeamIds={myTeamIds}
            playerScoreMode={playerScoreMode}
            emptyText="Chưa có lịch thi đấu."
          />
        )}

        {tab === 'charter' && (
          <Card className="rounded-2xl border-slate-200 bg-white shadow-2xs" data-testid="live-charter-card">
            <CardHeader className="border-b border-slate-100 pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base font-extrabold text-[#0F172A]">
                  <span className="w-8 h-8 rounded-xl bg-[#C9A227]/15 text-[#92400E] flex items-center justify-center shrink-0">
                    <ScrollText className="w-4 h-4" />
                  </span>
                  <span>Thể lệ &amp; Điều lệ giải đấu</span>
                </CardTitle>
                {charterUpdatedAtState && (
                  <span className="text-[11px] font-medium text-slate-500">
                    Cập nhật:{' '}
                    {new Date(charterUpdatedAtState).toLocaleString('vi-VN', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              {charterTextState?.trim() ? (
                <div className="whitespace-pre-line text-[14px] leading-relaxed text-slate-800 break-words">
                  {charterTextState}
                </div>
              ) : (
                <p className="text-sm text-slate-500 py-6 text-center">
                  Ban Tổ Chức chưa công bố thể lệ chi tiết cho giải đấu này.
                </p>
              )}
            </CardContent>
          </Card>
        )}
      </main>

      <GhostPlayerSheet player={ghostPlayer} onClose={() => setGhostPlayer(null)} />

      <TournamentPlayerClaimSheet
        open={claimSheetOpen}
        tournamentId={tournament.id}
        tournamentSlug={tournament.slug}
        currentUserId={currentUserId}
        onClose={() => setClaimSheetOpen(false)}
        onClaimChanged={() => void refetchRoster()}
      />

      <TournamentPlayerProfileSheet
        target={tappedPlayer}
        isAdmin={false}
        matches={
          tappedPlayer
            ? matches
                .filter(
                  (m) =>
                    m.team1_id === tappedPlayer.teamId || m.team2_id === tappedPlayer.teamId,
                )
                .map((m): PlayerMatchSummary => {
                  const isTeam1 = m.team1_id === tappedPlayer.teamId;
                  const oppId = isTeam1 ? m.team2_id : m.team1_id;
                  const oppName = oppId ? (teamMap.get(oppId) ?? 'TBD') : 'Chờ KQ';
                  const scoreText =
                    m.scores.length > 0
                      ? m.scores
                          .map((s) =>
                            isTeam1
                              ? `${s.team1_score}-${s.team2_score}`
                              : `${s.team2_score}-${s.team1_score}`,
                          )
                          .join(', ')
                      : m.status === 'in_progress'
                        ? 'Đang đấu'
                        : 'Chờ đấu';
                  return {
                    id: m.id,
                    round: m.round,
                    status: m.status,
                    opponentName: oppName,
                    isWinner: m.winner_id === tappedPlayer.teamId,
                    scoreText,
                  };
                })
            : []
        }
        onClose={() => setTappedPlayer(null)}
      />

      {groupDrawState && (
        <LiveGroupDrawRoomOverlay
          open={groupDrawOverlayOpen}
          onClose={() => setGroupDrawOverlayOpen(false)}
          state={groupDrawState}
          currentUserId={currentUserId}
          onlineCount={groupOnlineCount}
          selectedTeamId={activeGroupTeamId}
          onSelectTeamId={setActiveGroupTeamId}
          shouldReplayActiveDraw={shouldReplayGroupDraw}
          onMarkDrawSeen={markGroupDrawSeen}
          onViewBracket={() => setTab('bracket')}
        />
      )}

      {drawRoomState && (
        <LiveDrawRoomOverlay
          open={drawOverlayOpen}
          onClose={() => setDrawOverlayOpen(false)}
          roomState={drawRoomState}
          currentUserId={currentUserId}
          onlineCount={drawOnlineCount}
          onlinePlayerIds={drawOnlinePlayerIds}
          shouldReplayActiveDraw={shouldReplayActiveDraw}
          initialTvMode={drawOverlayTvMode}
          onSelectPlayerId={setActiveDrawPlayerId}
          onMarkDrawSeen={markDrawSeen}
        />
      )}
    </div>
  );
}
