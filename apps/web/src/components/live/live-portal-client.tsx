'use client';

import { Fragment, Suspense, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Tv,
  Smartphone,
  Trophy,
  Radio,
  CalendarClock,
  ListOrdered,
  Sparkles,
  Swords,
  Timer,
  UserCheck,
  ScrollText,
  Camera,
} from 'lucide-react';
import {
  computeClubVsClubSummary,
  computeStandings,
  DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
  isCategoryEligibleForPartnerFinder,
  parseClubVsClubBattleConfig,
  parseRandomPartner8RotationConfig,
  parseScoringRules,
  type Match as EngineMatch,
  type ScoringRules,
  type UUID,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { getPublicAppUrl } from '@/lib/app-url';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Badge, statusVariant } from '@/components/ui/badge';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import { MatchListSection } from '@/components/tournaments/match-list-section';
import { TeamPlayersStack } from '@/components/tournaments/team-players-stack';
import {
  StandingsTableCard,
  type StandingsTeamMember,
} from '@/components/tournaments/standings-table-card';
import { formatStandingsClubPost } from '@/lib/social/club-post-share';
import type {
  PlayerMatchSummary,
  TappedPlayerTarget,
} from '@/components/tournaments/tournament-player-profile-sheet';
import type { TeamBattleSubMatchRow } from '@/components/tournaments/team-battle-standings-grid';

const DynamicPanelSkeleton = () => (
  <div className="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3 animate-pulse">
    <div className="h-5 w-44 rounded bg-slate-200/80" />
    <div className="h-24 w-full rounded-xl bg-slate-100" />
  </div>
);

const LiveBlacklistReveal = dynamic(
  () => import('@/components/live/live-blacklist-reveal').then((m) => m.LiveBlacklistReveal),
  { ssr: false },
);
const LiveDrawRoomOverlay = dynamic(
  () => import('@/components/draw/live-draw-room-overlay').then((m) => m.LiveDrawRoomOverlay),
  { ssr: false },
);
const LiveGroupDrawRoomOverlay = dynamic(
  () =>
    import('@/components/draw/live-group-draw-room-overlay').then(
      (m) => m.LiveGroupDrawRoomOverlay,
    ),
  { ssr: false },
);
const ProBracketViewer = dynamic(
  () => import('@/components/bracket/ProBracketViewer').then((m) => m.ProBracketViewer),
  { ssr: false, loading: DynamicPanelSkeleton },
);
const ShareToClubFeedModal = dynamic(
  () => import('@/components/social/share-to-club-feed-modal').then((m) => m.ShareToClubFeedModal),
  { ssr: false },
);
const LivestreamPlayerModal = dynamic(
  () => import('@/components/live/livestream-player-modal').then((m) => m.LivestreamPlayerModal),
  { ssr: false },
);
const TournamentPlayerClaimSheet = dynamic(
  () =>
    import('@/components/live/tournament-player-claim-sheet').then(
      (m) => m.TournamentPlayerClaimSheet,
    ),
  { ssr: false },
);
const TournamentPlayerProfileSheet = dynamic(
  () =>
    import('@/components/tournaments/tournament-player-profile-sheet').then(
      (m) => m.TournamentPlayerProfileSheet,
    ),
  { ssr: false },
);
const TeamBattleStandingsGrid = dynamic(
  () =>
    import('@/components/tournaments/team-battle-standings-grid').then(
      (m) => m.TeamBattleStandingsGrid,
    ),
  { ssr: false, loading: DynamicPanelSkeleton },
);
const TeamBattleMatchCenter = dynamic(
  () =>
    import('@/components/tournaments/team-battle-match-center').then(
      (m) => m.TeamBattleMatchCenter,
    ),
  { ssr: false, loading: DynamicPanelSkeleton },
);
const ClubBattleMatchCenter = dynamic(
  () =>
    import('@/components/tournaments/club-battle-match-center').then(
      (m) => m.ClubBattleMatchCenter,
    ),
  { ssr: false, loading: DynamicPanelSkeleton },
);
const TournamentPartnerFinderSheet = dynamic(
  () =>
    import('@/components/tournaments/TournamentPartnerFinderSheet').then(
      (m) => m.TournamentPartnerFinderSheet,
    ),
  { ssr: false },
);
const RandomPartner8Center = dynamic(
  () =>
    import('@/components/tournaments/random-partner-8-center').then(
      (m) => m.RandomPartner8Center,
    ),
  { ssr: false, loading: DynamicPanelSkeleton },
);
const TournamentPhotoGalleryTab = dynamic(
  () =>
    import('@/components/tournaments/tournament-photo-gallery-tab').then(
      (m) => m.TournamentPhotoGalleryTab,
    ),
  { ssr: false, loading: DynamicPanelSkeleton },
);
import type { TournamentPhotoAlbumSummary, RosterTagOption } from '@/lib/drive-photos/types';
import { useLiveDrawRoom } from '@/hooks/use-live-draw-room';
import { useLiveGroupDrawRoom } from '@/hooks/use-live-group-draw-room';
import {
  extractSafePartnerTeams,
  isGroupOrCeremonyDrawRecord,
} from '@/lib/draw/safe-draw-snapshot';
import {
  formatDateVN,
  isClubVsClubBattleCategory,
  isMlbMlpCategory,
  isRandomPartner8Format,
  isTeamBattle4Category,
  STATUS_LABELS,
} from '@/lib/utils';
import {
  computeLiveCourtEta,
  isCourtOperational,
  isCourtVisibleOnLive,
} from '@/lib/tournaments/dynamic-courts';
import {
  formatScheduleSlotBadge,
  selectCourtLiveQueue,
  type CourtQueueCandidate,
} from '@/lib/tournaments/live-court-queue';
import type { OpMatch, OpRegistration } from '@/components/tournaments/tournament-operations';
import { FestiveHeaderRibbon } from '@/components/festive/christmas-decorations';
import { VenueChangeBanner } from '@/components/tournaments/venue-change-banner';

interface LiveTournament {
  id: string;
  clubId?: string | null;
  name: string;
  slug: string;
  status: string;
  startDate: string;
  startTime?: string | null;
  location: string;
  venueName?: string | null;
  venueAddress?: string | null;
  venueMapsUrl?: string | null;
  venueChangedAt?: string | null;
  previousLocation?: string | null;
  venueChangeNote?: string | null;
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
  team_size?: number;
  team_battle_config?: unknown;
  club_battle_config?: unknown;
  rotation_config?: unknown;
  ranking_rules?: unknown;
  group_count?: number;
  advancing_per_group?: number;
  scoring_rules: unknown;
}

interface LiveCourt {
  id: string;
  name: string;
  is_active?: boolean;
  status?: string | null;
  show_on_live_when_maintenance?: boolean;
  maintenance_note?: string | null;
  livestream_url?: string | null;
  livestream_platform?: string | null;
}

interface LiveTeam {
  id: string;
  category_id: string;
  name: string;
  dress_code_note?: string | null;
  seed: number | null;
  withdrawn: boolean;
}

interface LiveRosterMember {
  team_id: string;
  player_id: string | null;
  profile_id: string | null;
  player_name: string;
  gender?: string | null;
  role?: string | null;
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
  lineup_state?: Record<string, unknown> | null;
  standings_points_a?: number | null;
  standings_points_b?: number | null;
  resolved_by_dreambreaker?: boolean;
  resolution_note?: string | null;
  bracket_meta?: Record<string, unknown> | null;
  team_a_player_ids?: string[] | null;
  team_b_player_ids?: string[] | null;
  team_a_slot_labels?: string[] | null;
  team_b_slot_labels?: string[] | null;
  court_label?: string | null;
  draft_score_a?: number | null;
  draft_score_b?: number | null;
  draft_note?: string | null;
  draft_updated_at?: string | null;
  queue_priority?: number | null;
  promotion_reason?: string | null;
  promoted_at?: string | null;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
}

function formatLiveCountdown(remainingSec: number): string {
  const clamped = Math.max(0, remainingSec);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseRules(raw: unknown): ScoringRules {
  return parseScoringRules(
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null,
  );
}

export function LivePortalClient({
  tournament,
  initialTab = 'live',
  currentUserId = null,
  isPlatformAdmin = false,
  bottomNavUser,
  initialDrawOpen = false,
  initialDrawTvMode = false,
  clubSeasons = [],
  categories,
  courts,
  teams,
  roster = [],
  groups,
  initialMatches,
  initialSubMatches = [],
  initialRegistrations = [],
  standingsSnapshots = [],
  photoAlbums = [],
  initialPhotoId = null,
}: {
  tournament: LiveTournament;
  initialTab?: 'live' | 'standings' | 'schedule' | 'charter' | 'photos';
  currentUserId?: string | null;
  isPlatformAdmin?: boolean;
  bottomNavUser?: {
    activeClubId: string | null;
    userId: string | null;
    userAvatar: string | null;
    userName: string | null;
  };
  initialDrawOpen?: boolean;
  initialDrawTvMode?: boolean;
  clubSeasons?: ClubSeasonOption[];
  categories: LiveCategory[];
  courts: LiveCourt[];
  teams: LiveTeam[];
  roster?: LiveRosterMember[];
  groups: LiveGroup[];
  initialMatches: LiveMatch[];
  initialSubMatches?: TeamBattleSubMatchRow[];
  initialRegistrations?: OpRegistration[];
  standingsSnapshots?: Array<{ category_id: string; version: number; finalized_at: string }>;
  photoAlbums?: TournamentPhotoAlbumSummary[];
  initialPhotoId?: string | null;
}) {
  const router = useRouter();
  const supabase = createClient();
  const [resolvedUserId, setResolvedUserId] = useState<string | null>(
    bottomNavUser?.userId ?? currentUserId ?? null,
  );
  const [resolvedClubId, setResolvedClubId] = useState<string | null>(
    bottomNavUser?.activeClubId ?? tournament.clubId ?? null,
  );
  const [resolvedAvatar, setResolvedAvatar] = useState<string | null>(
    bottomNavUser?.userAvatar ?? null,
  );
  const [resolvedUserName, setResolvedUserName] = useState<string | null>(
    bottomNavUser?.userName ?? null,
  );

  useEffect(() => {
    let active = true;
    const syncAuthSession = async (uid: string | null) => {
      if (!active) return;
      setResolvedUserId(uid);
      if (!uid) {
        setResolvedAvatar(null);
        setResolvedUserName(null);
        return;
      }
      if (!resolvedUserName || !resolvedAvatar || !resolvedClubId) {
        const [profRes, memRes] = await Promise.all([
          supabase
            .from('profiles')
            .select('display_name, full_name, name, avatar_url')
            .eq('id', uid)
            .maybeSingle(),
          supabase
            .from('club_members')
            .select('club_id')
            .eq('user_id', uid)
            .eq('status', 'active')
            .limit(1)
            .maybeSingle(),
        ]);
        if (!active) return;
        const prof = profRes.data as {
          display_name?: string | null;
          full_name?: string | null;
          name?: string | null;
          avatar_url?: string | null;
        } | null;
        if (prof) {
          setResolvedAvatar(prof.avatar_url ?? null);
          setResolvedUserName(prof.display_name || prof.full_name || prof.name || null);
        }
        const memClubId = (memRes.data as { club_id?: string | null } | null)?.club_id ?? null;
        if (memClubId) setResolvedClubId(memClubId);
      }
    };

    void supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user?.id ?? bottomNavUser?.userId ?? currentUserId ?? null;
      void syncAuthSession(uid);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      void syncAuthSession(session?.user?.id ?? null);
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [supabase, bottomNavUser?.userId, currentUserId, resolvedUserName, resolvedAvatar, resolvedClubId]);

  const handleBack = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(resolvedUserId ? '/tournaments' : '/');
  }, [router, resolvedUserId]);

  const [matches, setMatches] = useState<LiveMatch[]>(initialMatches);
  const [subMatches, setSubMatches] = useState<TeamBattleSubMatchRow[]>(initialSubMatches);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [courtsState, setCourtsState] = useState<LiveCourt[]>(courts);
  const [watchingCourtId, setWatchingCourtId] = useState<string | null>(null);
  const [tournamentStatusState, setTournamentStatusState] = useState<string>(tournament.status);
  const [partnerFinderOpen, setPartnerFinderOpen] = useState(false);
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
  const [venueMapsUrlState, setVenueMapsUrlState] = useState<string | null>(
    tournament.venueMapsUrl ?? null,
  );
  const [venueChangedAtState, setVenueChangedAtState] = useState<string | null>(
    tournament.venueChangedAt ?? null,
  );
  const [previousLocationState, setPreviousLocationState] = useState<string | null>(
    tournament.previousLocation ?? null,
  );
  const [venueChangeNoteState, setVenueChangeNoteState] = useState<string | null>(
    tournament.venueChangeNote ?? null,
  );
  const [charterTextState, setCharterTextState] = useState<string | null>(
    tournament.charterText ?? null,
  );
  const [charterUpdatedAtState, setCharterUpdatedAtState] = useState<string | null>(
    tournament.charterUpdatedAt ?? null,
  );
  const initialCategory = categories[0];
  const isInitialGroupOrKo =
    initialCategory?.format === 'rr_to_ko' ||
    initialCategory?.format === 'round_robin_knockout' ||
    initialCategory?.format === 'knockout';
  const isInitialTeamSquad = Boolean(
    initialCategory &&
      ((initialCategory.team_size ?? 2) >= 4 ||
        isTeamBattle4Category(initialCategory) ||
        isClubVsClubBattleCategory(initialCategory) ||
        isMlbMlpCategory(initialCategory)),
  );
  const isInitialPartnerAllowed = Boolean(
    initialCategory?.id && !isInitialGroupOrKo && !isInitialTeamSquad,
  );

  const [tvMode, setTvMode] = useState(Boolean(initialDrawTvMode && isInitialGroupOrKo));
  const [bracketTvMode, setBracketTvMode] = useState(false);
  const [tab, setTab] = useState<'live' | 'standings' | 'bracket' | 'schedule' | 'charter' | 'photos'>(
    initialTab,
  );
  const [onlyMyTeamInSchedule, setOnlyMyTeamInSchedule] = useState(false);
  const [selectedCatId, setSelectedCatId] = useState(categories[0]?.id ?? '');
  const [drawOverlayOpen, setDrawOverlayOpen] = useState<boolean>(
    Boolean(initialDrawOpen && isInitialPartnerAllowed),
  );
  const [drawOverlayTvMode, setDrawOverlayTvMode] = useState<boolean>(
    Boolean(initialDrawTvMode && isInitialPartnerAllowed),
  );
  const [activeDrawPlayerId, setActiveDrawPlayerId] = useState<string | null>(null);
  const [groupDrawOverlayOpen, setGroupDrawOverlayOpen] = useState<boolean>(
    Boolean(initialDrawOpen && isInitialGroupOrKo),
  );
  const [activeGroupTeamId, setActiveGroupTeamId] = useState<string | null>(null);
  const [rosterState, setRosterState] = useState<LiveRosterMember[]>(roster);
  const [claimSheetOpen, setClaimSheetOpen] = useState(false);
  const [tappedPlayer, setTappedPlayer] = useState<TappedPlayerTarget | null>(null);
  const [selectedMlbTeamId, setSelectedMlbTeamId] = useState<string | null>(null);
  const [snapshotsState, setSnapshotsState] = useState(standingsSnapshots);
  const [shareStandingsPayload, setShareStandingsPayload] = useState<{
    title: string;
    content: string;
    metadata: Record<string, unknown>;
  } | null>(null);

  useEffect(() => {
    setSnapshotsState(standingsSnapshots);
  }, [standingsSnapshots]);

  useEffect(() => {
    setRosterState(roster);
  }, [roster]);

  useEffect(() => {
    setCourtsState(courts);
  }, [courts]);

  useEffect(() => {
    setSubMatches(initialSubMatches);
  }, [initialSubMatches]);

  const hasCallingSubMatch = useMemo(
    () => subMatches.some((sm) => sm.status === 'calling' && Boolean(sm.calling_started_at)),
    [subMatches],
  );

  useEffect(() => {
    if (!hasCallingSubMatch) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasCallingSubMatch]);

  const refetchRoster = useCallback(async () => {
    const teamIdsList = teams.map((t) => t.id);
    if (teamIdsList.length === 0) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any)
      .from('team_roster')
      .select('team_id, player_id, profile_id, player_name, gender, role')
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
    if (sp.get('tv') === '1' || sp.get('view') === 'tv') setTvMode(true);
    if (sp.get('tab') === 'bracket') setTab('bracket');
    if (sp.get('tab') === 'charter') setTab('charter');
    if (sp.get('tab') === 'photos') setTab('photos');
    if (sp.get('mine') === '1') {
      setOnlyMyTeamInSchedule(true);
      setTab('schedule');
    }
    if (sp.get('view') === 'bracket-tv') {
      setTab('bracket');
      setBracketTvMode(true);
    }
    if (sp.get('groupDraw') === '1') setGroupDrawOverlayOpen(true);
  }, []);

  const activeCategoryObj = categories.find((c) => c.id === selectedCatId);
  const isGroupOrKoCategory =
    activeCategoryObj?.format === 'rr_to_ko' ||
    activeCategoryObj?.format === 'round_robin_knockout' ||
    activeCategoryObj?.format === 'knockout';
  const isTeamSquadCategory = Boolean(
    activeCategoryObj &&
      ((activeCategoryObj.team_size ?? 2) >= 4 ||
        isTeamBattle4Category(activeCategoryObj) ||
        isClubVsClubBattleCategory(activeCategoryObj) ||
        isMlbMlpCategory(activeCategoryObj)),
  );
  const isPartnerDrawAllowedCategory = Boolean(
    selectedCatId && !isGroupOrKoCategory && !isTeamSquadCategory,
  );

  const {
    roomState: drawRoomState,
    onlineCount: drawOnlineCount,
    onlinePlayerIds: drawOnlinePlayerIds,
    clockOffsetMs: drawClockOffsetMs,
    shouldReplayActiveDraw,
    markDrawSeen,
  } = useLiveDrawRoom({
    eventId: selectedCatId || null,
    currentUserId,
    activePlayerId: activeDrawPlayerId,
    role: activeDrawPlayerId ? 'player' : 'spectator',
    enabled: isPartnerDrawAllowedCategory,
    onDrawStarted: () => {
      if (isPartnerDrawAllowedCategory) {
        setDrawOverlayOpen(true);
      }
    },
  });

  const hasValidPartnerDrawRoom = Boolean(
    isPartnerDrawAllowedCategory &&
      drawRoomState &&
      (!drawRoomState.draw || !isGroupOrCeremonyDrawRecord(drawRoomState.draw)),
  );
  const partnerDrawTeams = useMemo(
    () =>
      hasValidPartnerDrawRoom && drawRoomState?.draw
        ? extractSafePartnerTeams(drawRoomState.draw.snapshot)
        : [],
    [drawRoomState?.draw, hasValidPartnerDrawRoom],
  );

  // Auto-open overlay if iPhone unlocks within the 120s replay window of an unseen partner draw
  useEffect(() => {
    if (
      hasValidPartnerDrawRoom &&
      shouldReplayActiveDraw &&
      drawRoomState?.draw?.reveal_status === 'revealing'
    ) {
      setDrawOverlayOpen(true);
    }
  }, [hasValidPartnerDrawRoom, shouldReplayActiveDraw, drawRoomState?.draw?.reveal_status]);

  const {
    state: groupDrawState,
    isOfflineCache: groupBracketOffline,
    onlineCount: groupOnlineCount,
    clockOffsetMs: groupClockOffsetMs,
    reactions: groupCeremonyReactions,
    shouldReplayActiveDraw: shouldReplayGroupDraw,
    refreshState: refreshGroupDrawState,
    sendBroadcast: sendGroupDrawBroadcast,
    sendReaction: sendGroupCeremonyReaction,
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
        'id, category_id, group_id, round, match_index, team1_id, team2_id, winner_id, status, court_id, scheduled_time, walkover, live_court_state, lineup_state, standings_points_a, standings_points_b, resolved_by_dreambreaker, resolution_note, bracket_meta, team_a_player_ids, team_b_player_ids, team_a_slot_labels, team_b_slot_labels, court_label, draft_score_a, draft_score_b, draft_note, draft_updated_at, queue_priority, promotion_reason, promoted_at, game_scores(game_number, team1_score, team2_score)',
      )
      .eq('tournament_id', tournament.id)
      .order('scheduled_time', { ascending: true, nullsFirst: false })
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
          lineup_state:
            (m as unknown as { lineup_state?: Record<string, unknown> | null }).lineup_state ??
            null,
          standings_points_a:
            (m as unknown as { standings_points_a?: number | null }).standings_points_a ?? null,
          standings_points_b:
            (m as unknown as { standings_points_b?: number | null }).standings_points_b ?? null,
          resolved_by_dreambreaker: Boolean(
            (m as unknown as { resolved_by_dreambreaker?: boolean }).resolved_by_dreambreaker,
          ),
          resolution_note:
            (m as unknown as { resolution_note?: string | null }).resolution_note ?? null,
          bracket_meta:
            (m as unknown as { bracket_meta?: Record<string, unknown> | null }).bracket_meta ??
            null,
          team_a_player_ids:
            (m as unknown as { team_a_player_ids?: string[] | null }).team_a_player_ids ?? [],
          team_b_player_ids:
            (m as unknown as { team_b_player_ids?: string[] | null }).team_b_player_ids ?? [],
          team_a_slot_labels:
            (m as unknown as { team_a_slot_labels?: string[] | null }).team_a_slot_labels ?? [],
          team_b_slot_labels:
            (m as unknown as { team_b_slot_labels?: string[] | null }).team_b_slot_labels ?? [],
          court_label:
            (m as unknown as { court_label?: string | null }).court_label ?? null,
          draft_score_a:
            (m as unknown as { draft_score_a?: number | null }).draft_score_a ?? null,
          draft_score_b:
            (m as unknown as { draft_score_b?: number | null }).draft_score_b ?? null,
          draft_note: (m as unknown as { draft_note?: string | null }).draft_note ?? null,
          draft_updated_at:
            (m as unknown as { draft_updated_at?: string | null }).draft_updated_at ?? null,
          queue_priority:
            (m as unknown as { queue_priority?: number | null }).queue_priority ?? null,
          promotion_reason:
            (m as unknown as { promotion_reason?: string | null }).promotion_reason ?? null,
          promoted_at:
            (m as unknown as { promoted_at?: string | null }).promoted_at ?? null,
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

  const refetchSubMatches = useCallback(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any)
      .from('team_sub_matches')
      .select(
        'id, parent_match_id, event_id, slot_order, sub_code, sub_label, category_type, is_tiebreaker, team_a_player_ids, team_b_player_ids, court_id, scheduled_at, schedule_slot_code, calling_started_at, status, score_a, score_b, winner_side, live_state, substitution_logs, version, draft_score_a, draft_score_b, draft_note, draft_updated_at, queue_priority, promotion_reason, promoted_at',
      )
      .eq('tournament_id', tournament.id)
      .order('scheduled_at', { ascending: true, nullsFirst: false })
      .order('slot_order', { ascending: true });
    if (Array.isArray(data)) {
      setSubMatches(data as TeamBattleSubMatchRow[]);
    }
  }, [supabase, tournament.id]);

  const refetchCourts = useCallback(async () => {
    const { data } = await supabase
      .from('courts')
      .select(
        'id, name, is_active, status, show_on_live_when_maintenance, maintenance_note, livestream_url, livestream_platform',
      )
      .eq('tournament_id', tournament.id)
      .order('display_order', { ascending: true });
    if (Array.isArray(data)) {
      setCourtsState(data as LiveCourt[]);
    }
  }, [supabase, tournament.id]);

  const activeOperationalCourts = useMemo(
    () => courtsState.filter(isCourtOperational),
    [courtsState],
  );
  const visibleLiveCourts = useMemo(
    () => courtsState.filter(isCourtVisibleOnLive),
    [courtsState],
  );
  const remainingLiveQueueCount = useMemo(() => {
    const pendingSubs = subMatches.filter((sm) =>
      ['scheduled', 'calling', 'in_progress'].includes(sm.status),
    ).length;
    if (pendingSubs > 0) return pendingSubs;
    return matches.filter((m) =>
      ['pending', 'scheduled', 'calling', 'in_progress'].includes(m.status),
    ).length;
  }, [matches, subMatches]);
  const liveCourtEta = useMemo(
    () =>
      computeLiveCourtEta({
        activeCourtsCount: activeOperationalCourts.length,
        remainingMatchesCount: remainingLiveQueueCount,
      }),
    [activeOperationalCourts.length, remainingLiveQueueCount],
  );

  const refetchTournamentVenue = useCallback(async () => {
    const { data } = await supabase
      .from('tournaments')
      .select('location, venue_name, venue_address, venue_maps_url, venue_changed_at, previous_location, venue_change_note')
      .eq('id', tournament.id)
      .maybeSingle();
    if (data) {
      const row = data as unknown as {
        location?: string | null;
        venue_name?: string | null;
        venue_address?: string | null;
        venue_maps_url?: string | null;
        venue_changed_at?: string | null;
        previous_location?: string | null;
        venue_change_note?: string | null;
      };
      setVenueNameState(row.venue_name ?? (row.location?.trim() || null));
      setVenueAddressState(row.venue_address ?? null);
      setVenueMapsUrlState(row.venue_maps_url ?? null);
      setVenueChangedAtState(row.venue_changed_at ?? null);
      setPreviousLocationState(row.previous_location ?? null);
      setVenueChangeNoteState(row.venue_change_note ?? null);
    }
  }, [supabase, tournament.id]);

  const liveResyncInFlightRef = useRef(false);
  const liveResyncPendingRef = useRef(false);

  const refetchLiveData = useCallback(async () => {
    if (liveResyncInFlightRef.current) {
      liveResyncPendingRef.current = true;
      return;
    }
    liveResyncInFlightRef.current = true;
    try {
      await Promise.all([
        refetchMatches(),
        refetchSubMatches(),
        refetchCourts(),
        refetchTournamentVenue(),
        isGroupOrKoCategory ? refreshGroupDrawState() : Promise.resolve(),
      ]);
    } finally {
      liveResyncInFlightRef.current = false;
      if (liveResyncPendingRef.current) {
        liveResyncPendingRef.current = false;
        void refetchLiveData();
      }
    }
  }, [
    refetchMatches,
    refetchSubMatches,
    refetchCourts,
    refetchTournamentVenue,
    isGroupOrKoCategory,
    refreshGroupDrawState,
  ]);

  useRealtimeResync(
    `live-portal-${tournament.id}`,
    refetchLiveData,
    [
      { event: '*', table: 'matches', filter: `tournament_id=eq.${tournament.id}` },
      { event: '*', table: 'team_sub_matches', filter: `tournament_id=eq.${tournament.id}` },
      { event: '*', table: 'game_scores' },
      { event: '*', table: 'courts', filter: `tournament_id=eq.${tournament.id}` },
      { event: 'UPDATE', table: 'tournaments', filter: `id=eq.${tournament.id}` },
    ],
    400,
  );

  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const matchById = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);
  const groupNameById = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const selectedCategory = catMap.get(selectedCatId);
  const categoryTeams = useMemo(
    () => teams.filter((t) => t.category_id === selectedCatId && !t.withdrawn),
    [teams, selectedCatId],
  );
  const catMatches = useMemo(
    () => matches.filter((m) => m.category_id === selectedCatId),
    [matches, selectedCatId],
  );
  const courtById = useMemo(() => new Map(courtsState.map((c) => [c.id, c])), [courtsState]);
  const rosterByTeam = useMemo(() => {
    const map = new Map<string, LiveRosterMember[]>();
    for (const r of rosterState) {
      const list = map.get(r.team_id) ?? [];
      list.push(r);
      map.set(r.team_id, list);
    }
    return map;
  }, [rosterState]);
  const playerById = useMemo(() => {
    const map = new Map<string, LiveRosterMember>();
    for (const r of rosterState) {
      if (r.player_id) map.set(r.player_id, r);
    }
    return map;
  }, [rosterState]);
  const subsByParentId = useMemo(() => {
    const map = new Map<string, TeamBattleSubMatchRow[]>();
    for (const sm of subMatches) {
      const list = map.get(sm.parent_match_id) ?? [];
      list.push(sm);
      map.set(sm.parent_match_id, list);
    }
    return map;
  }, [subMatches]);

  const rp8PlayerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of initialRegistrations) {
      const pid = r.player_id ?? r.id;
      if (pid && r.player_name) map.set(pid, r.player_name);
    }
    for (const c of categories) {
      if (!isRandomPartner8Format(c)) continue;
      const cfg = parseRandomPartner8RotationConfig(c.rotation_config);
      for (const s of Object.values(cfg.slots)) {
        if (s?.player_id && s.display_name) map.set(s.player_id, s.display_name);
      }
      for (const rep of cfg.replaced_players ?? []) {
        if (rep.old_player_id && rep.old_display_name && !map.has(rep.old_player_id)) {
          map.set(rep.old_player_id, rep.old_display_name);
        }
        if (rep.new_player_id && rep.new_display_name && !map.has(rep.new_player_id)) {
          map.set(rep.new_player_id, rep.new_display_name);
        }
      }
    }
    return map;
  }, [categories, initialRegistrations]);

  const resolveLiveSideName = useCallback(
    (m: LiveMatch, side: 'a' | 'b') => {
      const teamId = side === 'a' ? m.team1_id : m.team2_id;
      if (teamId) return teamMap.get(teamId) ?? 'TBD';
      const slots = side === 'a' ? (m.team_a_slot_labels ?? []) : (m.team_b_slot_labels ?? []);
      const pids = side === 'a' ? (m.team_a_player_ids ?? []) : (m.team_b_player_ids ?? []);
      if (slots.length === 0 && pids.length === 0) return 'TBD';
      const count = Math.max(slots.length, pids.length);
      const parts: string[] = [];
      for (let i = 0; i < count; i += 1) {
        const s = slots[i];
        const pid = pids[i];
        const nm = pid ? rp8PlayerNameById.get(pid) : undefined;
        if (s && nm) parts.push(`[${s}] ${nm}`);
        else if (nm) parts.push(nm);
        else if (s) parts.push(`[${s}]`);
      }
      return parts.join(' + ') || 'TBD';
    },
    [rp8PlayerNameById, teamMap],
  );

  const myTeamIds = useMemo(() => {
    if (!currentUserId) return new Set<string>();
    return new Set(
      rosterState.filter((r) => r.profile_id === currentUserId).map((r) => r.team_id),
    );
  }, [rosterState, currentUserId]);

  const liveMatches = matches.filter((m) => m.status === 'in_progress');
  const liveSubMatches = subMatches.filter((sm) => sm.status === 'in_progress');
  const liveActiveBadgeCount = liveSubMatches.length > 0 ? liveSubMatches.length : liveMatches.length;

  const subMatchCandidates = useMemo<CourtQueueCandidate<TeamBattleSubMatchRow>[]>(
    () =>
      subMatches.map((sm) => {
        const parent = matchById.get(sm.parent_match_id);
        return {
          item: sm,
          courtId: sm.court_id ?? parent?.court_id ?? null,
          status: sm.status,
          hasBothTeams: Boolean(parent?.team1_id && parent?.team2_id),
          scheduledAt: sm.scheduled_at ?? parent?.scheduled_time ?? null,
          scheduleSlotCode: sm.schedule_slot_code ?? null,
          isGroupStage: parent ? parent.group_id !== null : true,
          slotOrder: sm.slot_order,
          round: parent?.round ?? null,
          matchIndex: parent?.match_index ?? null,
          hasDraft: Boolean(sm.draft_updated_at),
          queuePriority: sm.queue_priority ?? null,
        };
      }),
    [subMatches, matchById],
  );

  const regularMatchCandidates = useMemo<CourtQueueCandidate<LiveMatch>[]>(
    () =>
      matches.map((m) => ({
        item: m,
        courtId: m.court_id,
        status: m.status,
        hasBothTeams: Boolean(
          (m.team1_id && m.team2_id) ||
            ((m.team_a_player_ids?.length ?? 0) > 0 && (m.team_b_player_ids?.length ?? 0) > 0),
        ),
        scheduledAt: m.scheduled_time,
        scheduleSlotCode: null,
        isGroupStage: m.group_id !== null,
        slotOrder: 1,
        round: m.round,
        matchIndex: m.match_index,
        hasDraft: Boolean(m.draft_updated_at),
        queuePriority: m.queue_priority ?? null,
      })),
    [matches],
  );

  const resolveCourtRegularMatchQueue = useCallback(
    (courtId: string) => {
      const queue = selectCourtLiveQueue(regularMatchCandidates, courtId);
      return {
        current: queue[0] ?? null,
        next: queue[1] ?? null,
      };
    },
    [regularMatchCandidates],
  );

  const resolveCourtSubMatchInfo = useCallback(
    (courtId: string) => {
      const queue = selectCourtLiveQueue(subMatchCandidates, courtId);
      const courtSub = queue[0] ?? null;
      if (!courtSub) return null;

      const parent = matchById.get(courtSub.parent_match_id) ?? null;
      const teamAName = teamMap.get(parent?.team1_id ?? '') ?? 'Đội A';
      const teamBName = teamMap.get(parent?.team2_id ?? '') ?? 'Đội B';
      const pairANames = (courtSub.team_a_player_ids ?? [])
        .map((pid) => playerById.get(pid)?.player_name)
        .filter((nm): nm is string => Boolean(nm));
      const pairBNames = (courtSub.team_b_player_ids ?? [])
        .map((pid) => playerById.get(pid)?.player_name)
        .filter((nm): nm is string => Boolean(nm));

      const siblings = subsByParentId.get(courtSub.parent_match_id) ?? [];
      const confirmedA = siblings.filter(
        (s) =>
          !s.is_tiebreaker &&
          (s.status === 'confirmed' || s.status === 'walkover') &&
          s.winner_side === 'a',
      ).length;
      const confirmedB = siblings.filter(
        (s) =>
          !s.is_tiebreaker &&
          (s.status === 'confirmed' || s.status === 'walkover') &&
          s.winner_side === 'b',
      ).length;
      const teamScoreA = parent?.scores[0]?.team1_score ?? confirmedA;
      const teamScoreB = parent?.scores[0]?.team2_score ?? confirmedB;

      let callingRemainingSec: number | null = null;
      if (courtSub.status === 'calling' && courtSub.calling_started_at) {
        const elapsed = Math.floor(
          (nowMs - new Date(courtSub.calling_started_at).getTime()) / 1000,
        );
        callingRemainingSec = 5 * 60 - elapsed;
      }

      const liveState = (courtSub.live_state ?? null) as LiveMatch['live_court_state'];
      const roundLabel =
        (parent?.bracket_meta?.match_code as string | undefined) ||
        (parent?.bracket_meta?.slot_label as string | undefined) ||
        (parent ? `Lượt ${parent.round}` : '');
      const timeSlotBadge = formatScheduleSlotBadge(
        courtSub.scheduled_at ?? parent?.scheduled_time ?? null,
        courtSub.schedule_slot_code ?? null,
      );
      const groupLabel = parent?.group_id
        ? (groupNameById.get(parent.group_id) ?? '')
        : ((parent?.bracket_meta?.round_name as string | undefined) ?? '');

      const nextSub = queue[1] ?? null;
      const nextInfo = nextSub
        ? (() => {
            const nextParent = matchById.get(nextSub.parent_match_id) ?? null;
            return {
              sub: nextSub,
              timeSlotBadge: formatScheduleSlotBadge(
                nextSub.scheduled_at ?? nextParent?.scheduled_time ?? null,
                nextSub.schedule_slot_code ?? null,
              ),
              teamAName: teamMap.get(nextParent?.team1_id ?? '') ?? 'Đội A',
              teamBName: teamMap.get(nextParent?.team2_id ?? '') ?? 'Đội B',
              subLabel: nextSub.sub_label,
            };
          })()
        : null;

      return {
        sub: courtSub,
        parent,
        teamAName,
        teamBName,
        pairANames,
        pairBNames,
        teamScoreA,
        teamScoreB,
        callingRemainingSec,
        liveState,
        roundLabel,
        timeSlotBadge,
        groupLabel,
        next: nextInfo,
      };
    },
    [subMatchCandidates, matchById, teamMap, playerById, subsByParentId, nowMs, groupNameById],
  );

  // --- TV BOARD MODE (16:9 Live Court Board 6-8 Courts + Symmetric 2-Wing Knockout Bracket) ---
  if (tvMode) {
    const hasTvKoTree = Boolean(
      isGroupOrKoCategory &&
        groupDrawState &&
        Array.isArray(groupDrawState.matches) &&
        groupDrawState.matches.some((m) => m.group_id === null),
    );
    const hasTvGroupDraw = Boolean(
      isGroupOrKoCategory &&
        groupDrawState?.active_draw &&
        (groupDrawState.active_draw.reveal_status === 'lobby' ||
          groupDrawState.active_draw.reveal_status === 'revealing' ||
          groupDrawState.active_draw.reveal_status === 'published'),
    );

    return (
      <div
        data-testid="live-tv-mode-container"
        className="min-h-[100dvh] bg-gray-950 text-white p-4 sm:p-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] flex flex-col gap-6"
      >
        <header className="flex items-center justify-between border-b border-gray-800 pb-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#0F3D2E] border border-[#C9A227]/60 overflow-hidden flex items-center justify-center shrink-0">
              {(logoUrl ?? tournament.clubLogoUrl) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resolveMediaUrl(logoUrl ?? tournament.clubLogoUrl) ?? undefined}
                  alt={tournament.name}
                  fetchPriority="high"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Trophy className="w-7 h-7 text-[#C9A227]" />
              )}
            </div>
            <div>
              <p className="text-sm text-emerald-400 font-semibold uppercase tracking-wider">
                {tournament.clubName} • LIVE SCOREBOARD 16:9
              </p>
              <h1 className="text-2xl font-bold">{tournament.name}</h1>
              <p className="text-xs text-gray-300 tabular-nums mt-0.5">
                📅 {formatDateVN(startDateState)}
                {startTimeState ? ` • ⏰ ${startTimeState}` : ''}
                {venueNameState ? ` • 📍 ${venueNameState}` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {hasTvGroupDraw && (
              <Button
                variant="outline"
                onClick={() => setGroupDrawOverlayOpen(true)}
                className="border-[#C9A227]/60 bg-[#0F3D2E] text-[#FDE68A] hover:bg-[#165B43] min-h-[44px]"
              >
                <Sparkles className="w-4 h-4" />
                Lễ Bốc Thăm TV
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => setTvMode(false)}
              className="border-gray-700 bg-gray-900 text-gray-200 hover:bg-gray-800 min-h-[44px]"
            >
              <Smartphone className="w-4 h-4" />
              Chế độ Mobile
            </Button>
          </div>
        </header>

        <div className={hasTvKoTree ? 'space-y-6 flex-1' : 'flex-1'}>
          <VenueChangeBanner
            venueName={venueNameState}
            previousLocation={previousLocationState}
            venueMapsUrl={venueMapsUrlState ?? venueAddressState}
            venueChangeNote={venueChangeNoteState}
            venueChangedAt={venueChangedAtState}
          />
          {selectedCategory && isClubVsClubBattleCategory(selectedCategory) && (() => {
            const cbCatSubs = subMatches.filter((sm) => sm.event_id === selectedCategory.id);
            const cbP1 = cbCatSubs.filter(
              (sm) => sm.sub_code !== 'TEAM_BATTLE_75' && sm.sub_code !== 'EXTRA_RALLY_11',
            );
            const cbP2 = cbCatSubs.find((sm) => sm.sub_code === 'TEAM_BATTLE_75') ?? null;
            const cbCfg =
              parseClubVsClubBattleConfig(
                selectedCategory.club_battle_config ?? selectedCategory.team_battle_config,
              ) ?? DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG;
            const cbSum = computeClubVsClubSummary(cbP1, cbP2, cbCfg);
            const tvParent = catMatches[0] ?? null;
            const tvClubA =
              categoryTeams.find((t) => t.id === tvParent?.team1_id)?.name ??
              categoryTeams[0]?.name ??
              'CLB A';
            const tvClubB =
              categoryTeams.find((t) => t.id === tvParent?.team2_id)?.name ??
              categoryTeams[1]?.name ??
              'CLB B';

            return (
              <section
                data-testid="tv-club-battle-scoreboard"
                className="rounded-2xl border border-[#C9A227]/45 bg-gradient-to-r from-[#0F3D2E] via-[#134B38] to-[#0F3D2E] p-4 shadow-xl"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[#FDE68A]">
                    ⚔️ GIAO LƯU 2 CLB • TỔNG {cbSum.maxTotalPoints} ĐIỂM
                  </span>
                  <span className="text-xs font-bold text-emerald-200 tabular-nums">
                    Phần 1: {cbSum.part1Played}/{cbSum.part1Total}
                    {cbSum.part1CancelledCount > 0 ? ` (${cbSum.part1CancelledCount} đã rút gọn)` : ''} •{' '}
                    {cbSum.part2Enabled
                      ? `Team Battle ${cbCfg.part2_team_battle.target_score}đ: ${cbSum.part2ScoreA}–${cbSum.part2ScoreB}`
                      : 'Không đánh Team Battle'}
                  </span>
                </div>
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
                  <div>
                    <p className="text-lg sm:text-2xl font-extrabold text-white truncate">{tvClubA}</p>
                    <p className="text-xs text-emerald-200 tabular-nums">
                      Đôi/Đơn: {cbSum.part1WinsA} • Team Battle: +{cbSum.part2BonusA}đ
                    </p>
                  </div>
                  <div className="text-4xl sm:text-5xl font-black text-[#FACC15] tabular-nums">
                    {cbSum.totalPointsA} – {cbSum.totalPointsB}
                  </div>
                  <div className="text-right">
                    <p className="text-lg sm:text-2xl font-extrabold text-white truncate">{tvClubB}</p>
                    <p className="text-xs text-emerald-200 tabular-nums">
                      Đôi/Đơn: {cbSum.part1WinsB} • Team Battle: +{cbSum.part2BonusB}đ
                    </p>
                  </div>
                </div>
              </section>
            );
          })()}
          {/* 1. Live Court Board (Dynamic Active Courts) */}
          <section className="space-y-3" data-testid="tv-live-court-board">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#FDE68A] flex items-center gap-2">
                <Radio className="w-4 h-4 text-emerald-400" />
                <span>Sân Đang Thi Đấu Trực Tiếp ({activeOperationalCourts.length} sân đang mở)</span>
              </h2>
              {liveCourtEta.label && (
                <span className="text-xs font-bold text-emerald-300 tabular-nums">
                  Dự kiến xong: {liveCourtEta.label} ({remainingLiveQueueCount} trận còn lại)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {visibleLiveCourts.map((court) => {
                const isMaint = court.status === 'maintenance';
                const subInfo = !isMaint ? resolveCourtSubMatchInfo(court.id) : null;
                const regularQueue =
                  !isMaint && !subInfo ? resolveCourtRegularMatchQueue(court.id) : null;
                const courtMatch = regularQueue?.current ?? null;
                const nextCourtMatch = regularQueue?.next ?? null;
                const activeStatus = subInfo?.sub.status ?? courtMatch?.status ?? null;

                return (
                  <div
                    key={court.id}
                    data-testid={`tv-court-card-${court.id}`}
                    className={`rounded-2xl border p-4 flex flex-col justify-between ${
                      isMaint
                        ? 'bg-gray-900/70 border-amber-500/45'
                        : activeStatus === 'in_progress'
                          ? 'bg-gray-900 border-emerald-500/70 shadow-lg shadow-emerald-950/30'
                          : activeStatus === 'calling'
                            ? 'bg-gray-900 border-[#C9A227]/75 shadow-lg shadow-amber-950/20'
                            : 'bg-gray-900/60 border-gray-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="text-lg font-bold text-emerald-400">{court.name}</span>
                      <div className="flex items-center gap-1.5">
                        {!isMaint && court.livestream_url && (
                          <button
                            type="button"
                            onClick={() => setWatchingCourtId(court.id)}
                            className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2.5 py-1 text-[11px] font-black text-white animate-pulse"
                          >
                            <span>🔴 LIVE</span>
                          </button>
                        )}
                        {isMaint ? (
                          <Badge variant="warning">TẠM NGƯNG</Badge>
                        ) : activeStatus ? (
                          <Badge
                            variant={
                              activeStatus === 'in_progress'
                                ? 'success'
                                : activeStatus === 'calling'
                                  ? 'warning'
                                  : 'info'
                            }
                          >
                            {activeStatus === 'in_progress'
                              ? 'ĐANG ĐẤU'
                              : activeStatus === 'calling'
                                ? subInfo?.callingRemainingSec !== null &&
                                  subInfo?.callingRemainingSec !== undefined
                                  ? `GỌI SÂN ${formatLiveCountdown(subInfo.callingRemainingSec)}`
                                  : 'GỌI SÂN'
                                : 'SẮP ĐẤU'}
                          </Badge>
                        ) : (
                          <Badge variant="default">TRỐNG SÂN</Badge>
                        )}
                      </div>
                    </div>

                    {subInfo ? (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            {subInfo.timeSlotBadge && (
                              <span
                                data-testid={`tv-court-slot-${court.id}`}
                                className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#C9A227]/20 text-[#FDE68A] border border-[#C9A227]/45 font-extrabold tabular-nums"
                              >
                                {subInfo.timeSlotBadge}
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-extrabold ${
                                subInfo.sub.is_tiebreaker
                                  ? 'bg-[#C81E3A] text-white'
                                  : 'bg-[#0F3D2E] text-[#FDE68A] border border-[#C9A227]/45'
                              }`}
                            >
                              <Swords className="w-3 h-3" />
                              <span>{subInfo.sub.sub_label}</span>
                            </span>
                            {subInfo.groupLabel && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-gray-800 text-gray-200 font-bold">
                                {subInfo.groupLabel}
                              </span>
                            )}
                            {subInfo.sub.queue_priority !== null &&
                              subInfo.sub.queue_priority !== undefined && (
                                <span
                                  data-testid={`tv-court-promoted-${court.id}`}
                                  className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500/25 text-amber-200 border border-amber-400/50 font-extrabold"
                                >
                                  ⚡ Đẩy lên sớm
                                </span>
                              )}
                          </div>
                          <span className="font-mono font-bold text-gray-300 tabular-nums">
                            {subInfo.roundLabel ? `${subInfo.roundLabel} • ` : ''}ĐĐ:{' '}
                            <strong className="text-white">
                              {subInfo.teamScoreA}–{subInfo.teamScoreB}
                            </strong>
                          </span>
                        </div>

                        {(subInfo.liveState?.callout_text || subInfo.liveState?.call_text) && (
                          <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F3D2E] border border-[#C9A227]/60 px-2.5 py-1 text-xs font-extrabold text-[#FACC15] tabular-nums">
                            <span>🏓</span>
                            <span>
                              {subInfo.liveState.callout_text || subInfo.liveState.call_text}
                            </span>
                          </div>
                        )}

                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-extrabold text-white truncate">
                                {subInfo.teamAName}
                              </p>
                              <p className="text-[11px] text-gray-400 truncate">
                                {subInfo.pairANames.length > 0
                                  ? subInfo.pairANames.join(' – ')
                                  : 'Chờ xếp cặp'}
                              </p>
                            </div>
                            <span className="w-11 h-11 rounded-lg bg-gray-800 flex items-center justify-center text-2xl font-bold text-emerald-400 font-mono tabular-nums shrink-0">
                              {subInfo.sub.score_a}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-gray-800">
                            <div className="min-w-0">
                              <p className="text-sm font-extrabold text-white truncate">
                                {subInfo.teamBName}
                              </p>
                              <p className="text-[11px] text-gray-400 truncate">
                                {subInfo.pairBNames.length > 0
                                  ? subInfo.pairBNames.join(' – ')
                                  : 'Chờ xếp cặp'}
                              </p>
                            </div>
                            <span className="w-11 h-11 rounded-lg bg-gray-800 flex items-center justify-center text-2xl font-bold text-amber-400 font-mono tabular-nums shrink-0">
                              {subInfo.sub.score_b}
                            </span>
                          </div>
                        </div>

                        {subInfo.next && (
                          <div
                            data-testid={`tv-court-next-${court.id}`}
                            className="pt-2 border-t border-gray-800/80 text-[11px] text-gray-300 flex items-center gap-1.5 min-w-0"
                          >
                            <span className="font-bold text-[#FDE68A] shrink-0">Tiếp theo:</span>
                            <span className="truncate tabular-nums">
                              {subInfo.next.timeSlotBadge ? `${subInfo.next.timeSlotBadge} — ` : ''}
                              <strong className="text-white">
                                {subInfo.next.teamAName} vs {subInfo.next.teamBName}
                              </strong>{' '}
                              ({subInfo.next.subLabel})
                            </span>
                          </div>
                        )}
                      </div>
                    ) : courtMatch ? (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs text-gray-400">
                          <span>
                            {catMap.get(courtMatch.category_id)?.name} • Vòng {courtMatch.round}
                          </span>
                          {courtMatch.scheduled_time && (
                            <span className="px-2 py-0.5 rounded bg-[#C9A227]/20 text-[#FDE68A] font-bold tabular-nums">
                              {formatScheduleSlotBadge(courtMatch.scheduled_time, null)}
                            </span>
                          )}
                        </div>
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
                              teamName={teamMap.get(courtMatch.team1_id ?? '') ?? 'Chờ xác định'}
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
                              teamName={teamMap.get(courtMatch.team2_id ?? '') ?? 'Chờ xác định'}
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
                        {nextCourtMatch && (
                          <div
                            data-testid={`tv-court-next-${court.id}`}
                            className="pt-2 border-t border-gray-800/80 text-[11px] text-gray-300 flex items-center gap-1.5 min-w-0"
                          >
                            <span className="font-bold text-[#FDE68A] shrink-0">Tiếp theo:</span>
                            <span className="truncate tabular-nums">
                              {nextCourtMatch.scheduled_time
                                ? `${formatScheduleSlotBadge(nextCourtMatch.scheduled_time, null)} — `
                                : ''}
                              <strong className="text-white">
                                {resolveLiveSideName(nextCourtMatch, 'a')} vs{' '}
                                {resolveLiveSideName(nextCourtMatch, 'b')}
                              </strong>
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-gray-500 text-center py-6 text-sm">Chưa có trận trên sân</p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* 2. TV Group Standings (Team Battle) */}
          {selectedCategory &&
            isTeamBattle4Category(selectedCategory) &&
            groups.some((g) => g.category_id === selectedCategory.id) && (
            <section data-testid="tv-team-battle-standings">
              <TeamBattleStandingsGrid
                eventId={selectedCategory.id}
                tournamentName={tournament.name}
                tvMode={true}
                advancingPerGroup={selectedCategory.advancing_per_group ?? 2}
                isAdmin={false}
                teamBattleConfig={selectedCategory.team_battle_config ?? null}
                groups={groups
                  .filter((g) => g.category_id === selectedCategory.id)
                  .map((g) => ({
                    id: g.id,
                    name: g.name,
                    teamIds: g.teamIds,
                  }))}
                teams={categoryTeams.map((t) => ({
                  id: t.id,
                  name: t.name,
                  seed: t.seed ?? null,
                }))}
                parentMatches={matches
                  .filter((m) => m.category_id === selectedCategory.id)
                  .map((m) => ({
                    id: m.id,
                    group_id: m.group_id,
                    team1_id: m.team1_id,
                    team2_id: m.team2_id,
                    winner_id: m.winner_id,
                    status: m.status,
                    standings_points_a: m.standings_points_a ?? null,
                    standings_points_b: m.standings_points_b ?? null,
                    resolved_by_dreambreaker: Boolean(m.resolved_by_dreambreaker),
                    bracket_meta: m.bracket_meta ?? null,
                  }))}
                subMatches={subMatches.filter((sm) => sm.event_id === selectedCategory.id)}
              />
            </section>
          )}

          {/* 3. Symmetric 2-Wing Knockout Bracket simultaneously visible in 16:9 TV Mode */}
          {hasTvKoTree && groupDrawState && (
            <section
              data-testid="tv-symmetric-knockout-bracket"
              className="rounded-3xl overflow-hidden border border-slate-800 shadow-2xl"
            >
              <ProBracketViewer
                state={groupDrawState}
                tvMode={true}
                hideGroupStage={true}
                isOfflineCache={groupBracketOffline}
                tournamentLogoUrl={tournament.logoUrl}
                clubLogoUrl={tournament.clubLogoUrl}
                teamSubMatches={subMatches}
                onRefresh={refreshGroupDrawState}
              />
            </section>
          )}
        </div>

        {isGroupOrKoCategory && groupDrawState && groupDrawOverlayOpen && (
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
            isPlatformAdmin={isPlatformAdmin}
            tvMode={true}
            clockOffsetMs={groupClockOffsetMs}
            reactions={groupCeremonyReactions}
            onSendReaction={sendGroupCeremonyReaction}
            onSendBroadcast={sendGroupDrawBroadcast}
            onRefreshState={refreshGroupDrawState}
          />
        )}

        {hasValidPartnerDrawRoom && drawRoomState && drawOverlayOpen && (
          <LiveDrawRoomOverlay
            open={drawOverlayOpen}
            onClose={() => setDrawOverlayOpen(false)}
            roomState={drawRoomState}
            currentUserId={currentUserId}
            onlineCount={drawOnlineCount}
            onlinePlayerIds={drawOnlinePlayerIds}
            shouldReplayActiveDraw={shouldReplayActiveDraw}
            initialTvMode={true}
            clockOffsetMs={drawClockOffsetMs}
            onSelectPlayerId={setActiveDrawPlayerId}
            onMarkDrawSeen={markDrawSeen}
          />
        )}
      </div>
    );
  }

  // --- MOBILE / PUBLIC PORTAL MODE ---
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
    <>
    <div className="bg-[#F8F9FA] overflow-x-clip">
      <header className="relative overflow-hidden bg-white border-b border-[#C9A227]/35 sticky top-0 z-20">
        <FestiveHeaderRibbon />
        <div className="max-w-4xl mx-auto px-3 sm:px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={handleBack}
              aria-label="Quay lại"
              data-testid="live-header-back-btn"
              className="min-w-[44px] min-h-[44px] -ml-1.5 rounded-full flex items-center justify-center text-[#0F3D2E] hover:bg-slate-100 active:bg-slate-200/80 transition shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
              {(logoUrl ?? tournament.clubLogoUrl) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resolveMediaUrl(logoUrl ?? tournament.clubLogoUrl) ?? undefined}
                  alt={tournament.name}
                  fetchPriority="high"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Trophy className="w-5 h-5 text-[#C9A227]" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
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
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 tabular-nums mt-0.5">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span>📅 {formatDateVN(startDateState)}</span>
                  {startTimeState && <span>• ⏰ {startTimeState}</span>}
                </span>
                {venueNameState && (
                  <span className="inline-flex items-center gap-1 min-w-0">
                    <span aria-hidden="true">📍</span>
                    {venueMapsUrlState || (venueAddressState && /^https?:\/\//i.test(venueAddressState)) ? (
                      <a
                        href={venueMapsUrlState || venueAddressState || '#'}
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-dotted text-[#0F3D2E]"
                      >
                        {venueNameState}
                      </a>
                    ) : (
                      <span>{venueNameState}</span>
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
            className="px-2.5 sm:px-3 shrink-0 border-[#0F3D2E]/25 text-[#0F3D2E] hover:bg-[#ECFDF5]"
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

        <div className="max-w-4xl mx-auto px-3 sm:px-4 flex gap-1 border-t border-slate-100 overflow-x-auto no-scrollbar">
          {[
            { id: 'live', label: `Trực tiếp (${liveActiveBadgeCount})`, icon: Radio },
            { id: 'standings', label: 'Bảng xếp hạng', icon: ListOrdered },
            ...(isGroupOrKoCategory
              ? [{ id: 'bracket', label: 'Sơ đồ đấu', icon: Trophy }]
              : []),
            { id: 'schedule', label: 'Lịch & Kết quả', icon: CalendarClock },
            ...(photoAlbums.some((a) => a.synced_count > 0) || tab === 'photos'
              ? [{ id: 'photos', label: 'Ảnh', icon: Camera }]
              : []),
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

      <main className="max-w-4xl mx-auto p-4 pb-6 space-y-6">
        {tournamentStatusState === 'completed' &&
          photoAlbums.some((a) => a.synced_count > 0) &&
          tab !== 'photos' && (
            <button
              type="button"
              onClick={() => setTab('photos')}
              className="w-full rounded-2xl border border-[#C9A227]/60 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3 text-left text-white shadow-sm flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#C9A227]/20 text-[#FDE68A]">
                  <Camera className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#FDE68A]">
                    Album ảnh chính thức đã sẵn sàng!
                  </p>
                  <p className="text-[11px] text-white/85 truncate tabular-nums">
                    {photoAlbums.reduce((sum, a) => sum + (a.synced_count || 0), 0)} khoảnh khắc đẹp · Bấm để xem &amp; tải ảnh gốc HD
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-[#C9A227] px-2.5 py-1 text-[11px] font-extrabold text-[#0F3D2E]">
                Xem ngay
              </span>
            </button>
          )}
        <VenueChangeBanner
          venueName={venueNameState}
          previousLocation={previousLocationState}
          venueMapsUrl={venueMapsUrlState ?? venueAddressState}
          venueChangeNote={venueChangeNoteState}
          venueChangedAt={venueChangedAtState}
        />
        {['draft', 'open', 'registration_open'].includes(tournamentStatusState) &&
          selectedCategory &&
          isCategoryEligibleForPartnerFinder({
            type: selectedCategory.type,
            format: selectedCategory.format,
          }) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#C9A227]/45 bg-[#FEF3C7]/45 px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[#0F3D2E]">
                  🤝 Tìm đồng đội cho nội dung {selectedCategory.name}
                </p>
                <p className="text-[11px] text-slate-700">
                  Ghép cặp nhanh rồi điền thẳng vào phiếu đăng ký.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPartnerFinderOpen(true)}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white"
              >
                Bảng tìm Partner
              </button>
            </div>
          )}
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
                  onClick={() => {
                    setOnlyMyTeamInSchedule(true);
                    setTab('schedule');
                  }}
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
        {hasValidPartnerDrawRoom &&
          drawRoomState?.draw &&
          (drawRoomState.draw.reveal_status === 'lobby' ||
            drawRoomState.draw.reveal_status === 'revealing' ||
            (drawRoomState.draw.reveal_status === 'published' &&
              partnerDrawTeams.length > 0)) && (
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
            {/* Live Court Board (only active operational courts + maintenance notice if enabled) */}
            {visibleLiveCourts.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs">
                  <span
                    data-testid="live-active-courts-summary"
                    className="font-extrabold text-[#0F3D2E] tabular-nums"
                  >
                    🏟️ Đang mở {activeOperationalCourts.length} sân
                  </span>
                  {liveCourtEta.label && (
                    <span
                      data-testid="live-courts-eta"
                      className="font-bold text-slate-600 tabular-nums"
                    >
                      Dự kiến xong: {liveCourtEta.label} ({remainingLiveQueueCount} trận)
                    </span>
                  )}
                </div>
                <div
                  data-testid="live-court-board"
                  className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                >
                {visibleLiveCourts.map((court) => {
                  const isMaint = court.status === 'maintenance';
                  const subInfo = !isMaint ? resolveCourtSubMatchInfo(court.id) : null;
                  const regularQueue =
                    !isMaint && !subInfo ? resolveCourtRegularMatchQueue(court.id) : null;
                  const courtMatch = regularQueue?.current ?? null;
                  const nextCourtMatch = regularQueue?.next ?? null;
                  const activeStatus = subInfo?.sub.status ?? courtMatch?.status ?? null;
                  const hasLive = !isMaint && Boolean(court.livestream_url);

                  return (
                    <Card
                      key={court.id}
                      data-testid={`live-court-card-${court.id}`}
                      className={`border transition ${
                        isMaint
                          ? 'border-amber-300 bg-amber-50/40'
                          : hasLive
                            ? 'border-[#C81E3A]/45 bg-white shadow-sm'
                            : activeStatus === 'in_progress'
                              ? 'border-emerald-300 bg-white shadow-sm'
                              : activeStatus === 'calling'
                                ? 'border-[#C9A227] bg-white shadow-sm'
                                : 'border-slate-200 bg-white'
                      }`}
                    >
                      <CardContent className="p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                            <span className="text-sm font-extrabold text-[#0F3D2E] truncate">
                              {court.name}
                            </span>
                            <Badge
                              variant={
                                isMaint
                                  ? 'warning'
                                  : activeStatus === 'in_progress'
                                    ? 'success'
                                    : activeStatus === 'calling'
                                      ? 'warning'
                                      : activeStatus
                                        ? 'info'
                                        : 'default'
                              }
                            >
                              {isMaint
                                ? 'TẠM NGƯNG'
                                : activeStatus === 'in_progress'
                                  ? 'ĐANG ĐẤU'
                                  : activeStatus === 'calling'
                                    ? subInfo?.callingRemainingSec !== null &&
                                      subInfo?.callingRemainingSec !== undefined
                                      ? `GỌI SÂN • ${formatLiveCountdown(subInfo.callingRemainingSec)}`
                                      : 'GỌI SÂN'
                                    : activeStatus
                                      ? 'SẮP ĐẤU'
                                      : 'TRỐNG SÂN'}
                            </Badge>
                          </div>

                          {hasLive && (
                            <button
                              type="button"
                              onClick={() => setWatchingCourtId(court.id)}
                              data-testid={`watch-live-court-${court.id}`}
                              className="shrink-0 min-h-[44px] px-3 py-1 rounded-full bg-[#C81E3A] hover:bg-[#a91830] text-white text-[11px] font-black tracking-wide inline-flex items-center gap-1.5 shadow-sm"
                            >
                              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                              <span>XEM LIVE</span>
                            </button>
                          )}
                        </div>

                        {subInfo ? (
                          <div className="space-y-2 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                {subInfo.timeSlotBadge && (
                                  <span
                                    data-testid={`live-court-slot-${court.id}`}
                                    className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#C9A227]/15 text-[#0F3D2E] border border-[#C9A227]/45 text-[11px] font-extrabold tabular-nums"
                                  >
                                    {subInfo.timeSlotBadge}
                                  </span>
                                )}
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold ${
                                    subInfo.sub.is_tiebreaker
                                      ? 'bg-[#C81E3A] text-white'
                                      : 'bg-[#ECFDF5] text-[#0F3D2E] border border-[#0F3D2E]/20'
                                  }`}
                                >
                                  <Swords className="w-3 h-3" />
                                  <span>{subInfo.sub.sub_label}</span>
                                </span>
                                {subInfo.groupLabel && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold">
                                    {subInfo.groupLabel}
                                  </span>
                                )}
                                {subInfo.sub.queue_priority !== null &&
                                  subInfo.sub.queue_priority !== undefined && (
                                    <span
                                      data-testid={`live-court-promoted-${court.id}`}
                                      className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-extrabold"
                                    >
                                      ⚡ Đẩy lên sớm
                                    </span>
                                  )}
                              </div>
                              <span className="text-[11px] font-bold text-slate-600 tabular-nums">
                                {subInfo.roundLabel ? `${subInfo.roundLabel} • ` : ''}ĐĐ:{' '}
                                <strong className="text-[#0F172A]">
                                  {subInfo.teamScoreA}–{subInfo.teamScoreB}
                                </strong>
                              </span>
                            </div>

                            {subInfo.callingRemainingSec !== null &&
                              subInfo.sub.status === 'calling' && (
                                <div className="flex items-center gap-1.5 rounded-lg bg-amber-50 border border-[#C9A227]/60 px-2.5 py-1 text-[11px] font-bold text-amber-950 tabular-nums">
                                  <Timer className="w-3.5 h-3.5 text-[#C81E3A] shrink-0" />
                                  <span>
                                    {subInfo.callingRemainingSec > 0
                                      ? `Đếm ngược ra sân: ${formatLiveCountdown(subInfo.callingRemainingSec)}`
                                      : 'Đã quá hạn 05:00 — Chờ BTC xử lý'}
                                  </span>
                                </div>
                              )}

                            {(subInfo.liveState?.callout_text || subInfo.liveState?.call_text) && (
                              <div className="inline-flex items-center gap-1 rounded-md bg-[#0F3D2E] px-2 py-0.5 text-[11px] font-extrabold text-[#FACC15] tabular-nums">
                                <span>🏓</span>
                                <span>
                                  {subInfo.liveState.callout_text || subInfo.liveState.call_text}
                                </span>
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="font-extrabold text-[#0F172A] truncate">
                                  {subInfo.teamAName}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {subInfo.pairANames.length > 0
                                    ? subInfo.pairANames.join(' – ')
                                    : 'Chờ xếp cặp'}
                                </p>
                              </div>
                              <span className="font-mono text-base font-extrabold text-[#0F3D2E] tabular-nums shrink-0">
                                {subInfo.sub.score_a}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                              <div className="min-w-0">
                                <p className="font-extrabold text-[#0F172A] truncate">
                                  {subInfo.teamBName}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {subInfo.pairBNames.length > 0
                                    ? subInfo.pairBNames.join(' – ')
                                    : 'Chờ xếp cặp'}
                                </p>
                              </div>
                              <span className="font-mono text-base font-extrabold text-amber-700 tabular-nums shrink-0">
                                {subInfo.sub.score_b}
                              </span>
                            </div>

                            {subInfo.next && (
                              <div
                                data-testid={`live-court-next-${court.id}`}
                                className="pt-2 border-t border-dashed border-slate-200 flex items-center gap-1.5 text-[11px] text-slate-600 min-w-0"
                              >
                                <span className="font-bold text-[#165B43] shrink-0">
                                  Tiếp theo:
                                </span>
                                <span className="truncate tabular-nums">
                                  {subInfo.next.timeSlotBadge
                                    ? `${subInfo.next.timeSlotBadge} — `
                                    : ''}
                                  <strong className="text-[#0F172A]">
                                    {subInfo.next.teamAName} vs {subInfo.next.teamBName}
                                  </strong>{' '}
                                  ({subInfo.next.subLabel})
                                </span>
                              </div>
                            )}
                          </div>
                        ) : courtMatch ? (
                          <div className="space-y-1.5 text-xs">
                            {courtMatch.scheduled_time && (
                              <div className="flex items-center gap-1.5">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#C9A227]/15 text-[#0F3D2E] border border-[#C9A227]/45 text-[11px] font-extrabold tabular-nums">
                                  {formatScheduleSlotBadge(courtMatch.scheduled_time, null)}
                                </span>
                                <span className="text-[11px] font-semibold text-slate-500 truncate">
                                  {catMap.get(courtMatch.category_id)?.name} • Vòng {courtMatch.round}
                                </span>
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#0F172A] truncate">
                                {resolveLiveSideName(courtMatch, 'a')}
                              </span>
                              <span className="font-mono font-extrabold text-[#0F3D2E] tabular-nums shrink-0">
                                {courtMatch.scores.map((s) => s.team1_score).join(' | ') || '0'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                              <span className="font-bold text-[#0F172A] truncate">
                                {resolveLiveSideName(courtMatch, 'b')}
                              </span>
                              <span className="font-mono font-extrabold text-amber-700 tabular-nums shrink-0">
                                {courtMatch.scores.map((s) => s.team2_score).join(' | ') || '0'}
                              </span>
                            </div>
                            {nextCourtMatch && (
                              <div
                                data-testid={`live-court-next-${court.id}`}
                                className="pt-2 border-t border-dashed border-slate-200 flex items-center gap-1.5 text-[11px] text-slate-600 min-w-0"
                              >
                                <span className="font-bold text-[#165B43] shrink-0">
                                  Tiếp theo:
                                </span>
                                <span className="truncate tabular-nums">
                                  {nextCourtMatch.scheduled_time
                                    ? `${formatScheduleSlotBadge(nextCourtMatch.scheduled_time, null)} — `
                                    : ''}
                                  <strong className="text-[#0F172A]">
                                    {resolveLiveSideName(nextCourtMatch, 'a')} vs{' '}
                                    {resolveLiveSideName(nextCourtMatch, 'b')}
                                  </strong>
                                </span>
                              </div>
                            )}
                          </div>
                        ) : isMaint ? (
                          <p className="text-xs font-medium text-amber-900">
                            {court.maintenance_note || 'Sân đang tạm ngưng để bảo trì / khắc phục thời tiết.'}
                          </p>
                        ) : (
                          <p className="text-xs text-slate-500">
                            {hasLive
                              ? 'Sân đang phát trực tiếp — bấm 🔴 XEM LIVE để theo dõi.'
                              : 'Đang chờ trọng tài bắt đầu trận tiếp theo.'}
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  );
                })}
                </div>
              </div>
            )}

            {(() => {
              const standaloneLiveMatches =
                visibleLiveCourts.length > 0
                  ? liveMatches.filter((m) => !m.court_id || !courtById.has(m.court_id))
                  : liveMatches;

              if (visibleLiveCourts.length === 0 && liveMatches.length === 0) {
                return (
                  <Card>
                    <CardContent className="py-12 text-center text-sm text-gray-500">
                      Hiện chưa có trận nào đang diễn ra trực tiếp.
                    </CardContent>
                  </Card>
                );
              }

              return standaloneLiveMatches.map((m) => {
                const matchCourt = m.court_id ? courtById.get(m.court_id) : null;
                return (
                <Card key={m.id} className="border-emerald-300 shadow-sm">
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-gray-500">
                      <span className="truncate">{catMap.get(m.category_id)?.name}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {matchCourt?.livestream_url && (
                          <button
                            type="button"
                            onClick={() => setWatchingCourtId(matchCourt.id)}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[#C81E3A] px-3 py-1 text-[11px] font-black text-white"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                            <span>XEM LIVE</span>
                          </button>
                        )}
                        {(m.live_court_state?.callout_text || m.live_court_state?.call_text) && (
                          <span className="rounded-md bg-[#0F3D2E] text-[#FACC15] px-2 py-0.5 text-[11px] font-extrabold tabular-nums">
                            {m.live_court_state.callout_text || m.live_court_state.call_text}
                          </span>
                        )}
                        <Badge variant="success">
                          {matchCourt?.name ?? 'Đang đấu'}
                        </Badge>
                      </div>
                    </div>
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <TeamPlayersStack
                          teamName={resolveLiveSideName(m, 'a')}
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
                          teamName={resolveLiveSideName(m, 'b')}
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
                );
              });
            })()}
          </div>
        )}

        {tab === 'bracket' && isGroupOrKoCategory && (
          <div className="space-y-3">
            {groupDrawState ? (
              <ProBracketViewer
                state={groupDrawState}
                isOfflineCache={groupBracketOffline}
                tvMode={bracketTvMode}
                hideGroupStage={Boolean(selectedCategory && isTeamBattle4Category(selectedCategory))}
                tournamentLogoUrl={tournament.logoUrl}
                clubLogoUrl={tournament.clubLogoUrl}
                teamSubMatches={subMatches}
                categoryOptions={categories
                  .filter(
                    (c) =>
                      c.format === 'rr_to_ko' ||
                      c.format === 'round_robin_knockout' ||
                      c.format === 'knockout',
                  )
                  .map((c) => ({
                    id: c.id,
                    name: c.name,
                    teamCount: teams.filter((t) => t.category_id === c.id && !t.withdrawn).length,
                  }))}
                selectedCategoryId={selectedCatId}
                onSelectCategory={setSelectedCatId}
                matchTimeById={new Map(matches.map((m) => [m.id, m.scheduled_time]))}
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
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base w-full sm:w-auto font-semibold text-[#0F172A]"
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

            {selectedCategory && isClubVsClubBattleCategory(selectedCategory) ? (
              <ClubBattleMatchCenter
                tournamentId={tournament.id}
                eventId={selectedCategory.id}
                isAdmin={false}
                clubBattleConfig={
                  selectedCategory.club_battle_config ??
                  selectedCategory.team_battle_config ??
                  null
                }
                courts={courtsState}
                teams={categoryTeams.map((t) => ({
                  id: t.id,
                  name: t.name,
                  members: (rosterByTeam.get(t.id) ?? []).map((mb) => ({
                    player_id: mb.player_id,
                    profile_id: mb.profile_id,
                    name: mb.player_name,
                    gender: mb.gender ?? null,
                    role: mb.role ?? null,
                  })),
                }))}
                parentMatch={
                  catMatches
                    .map((m) => ({
                      id: m.id,
                      category_id: m.category_id,
                      group_id: m.group_id,
                      round: m.round,
                      match_index: m.match_index,
                      team1_id: m.team1_id,
                      team2_id: m.team2_id,
                      winner_id: m.winner_id,
                      status: m.status,
                      lineup_state: m.lineup_state ?? null,
                      standings_points_a: m.standings_points_a ?? null,
                      standings_points_b: m.standings_points_b ?? null,
                      resolved_by_dreambreaker: Boolean(m.resolved_by_dreambreaker),
                      resolution_note: m.resolution_note ?? null,
                      bracket_meta: m.bracket_meta ?? null,
                      scores: m.scores,
                    }))[0] ?? null
                }
                initialSubMatches={subMatches.filter(
                  (sm) => sm.event_id === selectedCategory.id,
                )}
                onRefreshParent={() => {
                  void refetchMatches();
                  void refetchSubMatches();
                }}
              />
            ) : selectedCategory && isRandomPartner8Format(selectedCategory) ? (
              <RandomPartner8Center
                tournamentId={tournament.id}
                tournamentName={tournament.name}
                clubId={tournament.clubId ?? null}
                eventId={selectedCategory.id}
                eventName={selectedCategory.name}
                isAdmin={false}
                initialRotationConfig={selectedCategory.rotation_config ?? null}
                initialRankingRules={selectedCategory.ranking_rules ?? null}
                scoringRules={selectedCategory.scoring_rules ?? null}
                courts={courtsState.map((c, idx) => ({
                  id: c.id,
                  name: c.name,
                  display_order: idx + 1,
                  is_active: c.is_active ?? true,
                  status: c.status ?? null,
                }))}
                initialRegistrations={initialRegistrations.filter(
                  (r) => r.category_id === selectedCategory.id,
                )}
                initialMatches={catMatches.map((m) => ({
                  id: m.id,
                  category_id: m.category_id,
                  group_id: m.group_id,
                  round: m.round,
                  match_index: m.match_index,
                  bracket_round: null,
                  bracket_position: null,
                  team1_id: m.team1_id,
                  team2_id: m.team2_id,
                  winner_id: m.winner_id,
                  loser_id: null,
                  status: m.status,
                  court_id: m.court_id,
                  scheduled_time: m.scheduled_time,
                  walkover: m.walkover,
                  walkover_winner_id: null,
                  feeder_match1_id: null,
                  feeder_match2_id: null,
                  feeder_match1_slot: 'winner',
                  feeder_match2_slot: 'winner',
                  live_court_state: (m.live_court_state ?? null) as OpMatch['live_court_state'],
                  team_a_player_ids: m.team_a_player_ids ?? [],
                  team_b_player_ids: m.team_b_player_ids ?? [],
                  team_a_slot_labels: m.team_a_slot_labels ?? [],
                  team_b_slot_labels: m.team_b_slot_labels ?? [],
                  court_label: m.court_label ?? null,
                  scores: m.scores,
                }))}
                initialSubTab="standings"
                onRefreshParent={() => {
                  void refetchMatches();
                }}
              />
            ) : selectedCategory && isTeamBattle4Category(selectedCategory) ? (
              selectedGroups.length === 0 && !isMlbMlpCategory(selectedCategory) ? (
                <Card>
                  <CardContent className="py-10 text-center text-sm text-slate-500">
                    Ban Tổ Chức chưa thực hiện bốc thăm chia bảng cho nội dung này.
                  </CardContent>
                </Card>
              ) : (
                <TeamBattleStandingsGrid
                  eventId={selectedCategory.id}
                  tournamentName={tournament.name}
                  advancingPerGroup={selectedCategory.advancing_per_group ?? 2}
                  isAdmin={false}
                  teamBattleConfig={selectedCategory.team_battle_config ?? null}
                  onSelectTeam={(tid) => setSelectedMlbTeamId(tid)}
                  groups={selectedGroups.map((g) => ({
                    id: g.id,
                    name: g.name,
                    teamIds: g.teamIds,
                  }))}
                  teams={categoryTeams.map((t) => ({
                    id: t.id,
                    name: t.name,
                    seed: t.seed,
                  }))}
                  parentMatches={catMatches.map((m) => ({
                    id: m.id,
                    group_id: m.group_id,
                    team1_id: m.team1_id,
                    team2_id: m.team2_id,
                    winner_id: m.winner_id,
                    status: m.status,
                    standings_points_a: m.standings_points_a ?? null,
                    standings_points_b: m.standings_points_b ?? null,
                    resolved_by_dreambreaker: Boolean(m.resolved_by_dreambreaker),
                    bracket_meta: m.bracket_meta ?? null,
                  }))}
                  subMatches={subMatches.filter((sm) => sm.event_id === selectedCategory.id)}
                  onChanged={() => {
                    void refetchMatches();
                    void refetchSubMatches();
                  }}
                />
              )
            ) : effectiveGroups.length === 0 ? (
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

                  const standingsMembersByTeam = new Map<string, StandingsTeamMember[]>(
                    Array.from(rosterByTeam.entries()).map(([tid, list]) => [
                      tid,
                      list.map((mb) => ({
                        name: mb.player_name,
                        playerId: mb.player_id,
                        profileId: mb.profile_id,
                      })),
                    ]),
                  );

                  return (
                    <Fragment key={grp.id}>
                    <StandingsTableCard
                      tournamentId={tournament.id}
                      tournamentName={tournament.name}
                      tournamentLogoUrl={logoUrl}
                      clubLogoUrl={tournament.clubLogoUrl ?? null}
                      title={grp.name}
                      standingsRes={res}
                      teamMap={teamMap}
                      teamMembersByTeam={standingsMembersByTeam}
                      onSelectPlayer={(target) => setTappedPlayer(target)}
                      onShareToClub={
                        currentUserId
                          ? () => {
                              const origin = getPublicAppUrl();
                              setShareStandingsPayload(
                                formatStandingsClubPost({
                                  tournamentName: tournament.name,
                                  tournamentSlug: tournament.slug,
                                  categoryName: selectedCategory?.name ?? null,
                                  groupName: grp.name,
                                  isFinalized,
                                  rows: res.standings.map((row) => ({
                                    rank: row.rank,
                                    teamName: teamMap.get(row.teamId) ?? 'Chờ xác định',
                                    won: row.won,
                                    lost: row.lost,
                                    pointsDiff: row.pointsDiff,
                                    standingPoints: row.standingPoints,
                                  })),
                                  origin,
                                }),
                              );
                            }
                          : undefined
                      }
                    />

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
                                    <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                                      <strong>{podium.standingPoints} điểm</strong> · {podium.won} thắng,{' '}
                                      {podium.lost} thua · Hiệu số{' '}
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
          <div className="space-y-4">
            {categories.length > 1 &&
              categories.some(
                (c) =>
                  isClubVsClubBattleCategory(c) ||
                  isTeamBattle4Category(c) ||
                  isRandomPartner8Format(c),
              ) && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {categories.map((c) => {
                  const active = c.id === selectedCatId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedCatId(c.id)}
                      className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold border whitespace-nowrap shrink-0 transition ${
                        active
                          ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {isClubVsClubBattleCategory(c) || isTeamBattle4Category(c)
                        ? `⚔️ ${c.name}`
                        : isRandomPartner8Format(c)
                          ? `🔄 ${c.name}`
                          : c.name}
                    </button>
                  );
                })}
              </div>
            )}

            {selectedCategory && isClubVsClubBattleCategory(selectedCategory) ? (
              <ClubBattleMatchCenter
                tournamentId={tournament.id}
                eventId={selectedCategory.id}
                isAdmin={false}
                clubBattleConfig={
                  selectedCategory.club_battle_config ??
                  selectedCategory.team_battle_config ??
                  null
                }
                courts={courtsState}
                teams={categoryTeams.map((t) => ({
                  id: t.id,
                  name: t.name,
                  members: (rosterByTeam.get(t.id) ?? []).map((mb) => ({
                    player_id: mb.player_id,
                    profile_id: mb.profile_id,
                    name: mb.player_name,
                    gender: mb.gender ?? null,
                    role: mb.role ?? null,
                  })),
                }))}
                parentMatch={
                  catMatches
                    .map((m) => ({
                      id: m.id,
                      category_id: m.category_id,
                      group_id: m.group_id,
                      round: m.round,
                      match_index: m.match_index,
                      team1_id: m.team1_id,
                      team2_id: m.team2_id,
                      winner_id: m.winner_id,
                      status: m.status,
                      lineup_state: m.lineup_state ?? null,
                      standings_points_a: m.standings_points_a ?? null,
                      standings_points_b: m.standings_points_b ?? null,
                      resolved_by_dreambreaker: Boolean(m.resolved_by_dreambreaker),
                      resolution_note: m.resolution_note ?? null,
                      bracket_meta: m.bracket_meta ?? null,
                      scores: m.scores,
                    }))[0] ?? null
                }
                initialSubMatches={subMatches.filter(
                  (sm) => sm.event_id === selectedCategory.id,
                )}
                onRefreshParent={() => {
                  void refetchMatches();
                  void refetchSubMatches();
                }}
              />
            ) : selectedCategory && isRandomPartner8Format(selectedCategory) ? (
              <RandomPartner8Center
                tournamentId={tournament.id}
                tournamentName={tournament.name}
                clubId={tournament.clubId ?? null}
                eventId={selectedCategory.id}
                eventName={selectedCategory.name}
                isAdmin={false}
                initialRotationConfig={selectedCategory.rotation_config ?? null}
                initialRankingRules={selectedCategory.ranking_rules ?? null}
                scoringRules={selectedCategory.scoring_rules ?? null}
                courts={courtsState.map((c, idx) => ({
                  id: c.id,
                  name: c.name,
                  display_order: idx + 1,
                  is_active: c.is_active ?? true,
                  status: c.status ?? null,
                }))}
                initialRegistrations={initialRegistrations.filter(
                  (r) => r.category_id === selectedCategory.id,
                )}
                initialMatches={catMatches.map((m) => ({
                  id: m.id,
                  category_id: m.category_id,
                  group_id: m.group_id,
                  round: m.round,
                  match_index: m.match_index,
                  bracket_round: null,
                  bracket_position: null,
                  team1_id: m.team1_id,
                  team2_id: m.team2_id,
                  winner_id: m.winner_id,
                  loser_id: null,
                  status: m.status,
                  court_id: m.court_id,
                  scheduled_time: m.scheduled_time,
                  walkover: m.walkover,
                  walkover_winner_id: null,
                  feeder_match1_id: null,
                  feeder_match2_id: null,
                  feeder_match1_slot: 'winner',
                  feeder_match2_slot: 'winner',
                  live_court_state: (m.live_court_state ?? null) as OpMatch['live_court_state'],
                  team_a_player_ids: m.team_a_player_ids ?? [],
                  team_b_player_ids: m.team_b_player_ids ?? [],
                  team_a_slot_labels: m.team_a_slot_labels ?? [],
                  team_b_slot_labels: m.team_b_slot_labels ?? [],
                  court_label: m.court_label ?? null,
                  scores: m.scores,
                }))}
                initialSubTab="schedule"
                onRefreshParent={() => {
                  void refetchMatches();
                }}
              />
            ) : selectedCategory && isTeamBattle4Category(selectedCategory) ? (
              <TeamBattleMatchCenter
                tournamentId={tournament.id}
                eventId={selectedCategory.id}
                isAdmin={false}
                currentUserId={currentUserId}
                myTeamIds={myTeamIds}
                onlyMyTeam={onlyMyTeamInSchedule}
                onOnlyMyTeamChange={setOnlyMyTeamInSchedule}
                teamBattleConfig={selectedCategory.team_battle_config ?? null}
                scoringRules={
                  selectedCategory.scoring_rules &&
                  typeof selectedCategory.scoring_rules === 'object'
                    ? (selectedCategory.scoring_rules as Record<string, unknown>)
                    : null
                }
                lateForfeitMinutes={5}
                courts={courtsState}
                groups={selectedGroups.map((g) => ({ id: g.id, name: g.name }))}
                teams={categoryTeams.map((t) => ({
                  id: t.id,
                  name: t.name,
                  dress_code_note: t.dress_code_note ?? null,
                  members: (rosterByTeam.get(t.id) ?? []).map((mb) => ({
                    player_id: mb.player_id,
                    profile_id: mb.profile_id,
                    name: mb.player_name,
                    gender: mb.gender ?? null,
                    role: mb.role ?? null,
                  })),
                }))}
                parentMatches={matches
                  .filter((m) => m.category_id === selectedCategory.id)
                  .map((m) => ({
                    id: m.id,
                    category_id: m.category_id,
                    group_id: m.group_id,
                    round: m.round,
                    match_index: m.match_index,
                    team1_id: m.team1_id,
                    team2_id: m.team2_id,
                    winner_id: m.winner_id,
                    status: m.status,
                    lineup_state: m.lineup_state ?? null,
                    standings_points_a: m.standings_points_a ?? null,
                    standings_points_b: m.standings_points_b ?? null,
                    resolved_by_dreambreaker: Boolean(m.resolved_by_dreambreaker),
                    resolution_note: m.resolution_note ?? null,
                    bracket_meta: m.bracket_meta ?? null,
                    scores: m.scores,
                  }))}
                initialSubMatches={subMatches.filter(
                  (sm) => sm.event_id === selectedCategory.id,
                )}
                onRefreshParent={() => {
                  void refetchMatches();
                  void refetchSubMatches();
                  if (isGroupOrKoCategory) {
                    void refreshGroupDrawState();
                  }
                }}
              />
            ) : (
              <MatchListSection
                title={`Lịch thi đấu (${matches.length} trận)`}
                matches={matches}
                teamMap={teamMap}
                courts={courtsState}
                courtMap={new Map(courtsState.map((c) => [c.id, c.name]))}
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
                tournamentName={tournament.name}
                tournamentSlug={tournament.slug}
                tournamentClubId={tournament.clubId ?? bottomNavUser?.activeClubId ?? null}
                canShareToClub={Boolean(currentUserId)}
                isAdmin={false}
                myTeamIds={myTeamIds}
                initialOnlyMine={onlyMyTeamInSchedule}
                playerScoreMode={playerScoreMode}
                emptyText="Chưa có lịch thi đấu."
              />
            )}
          </div>
        )}

        {tab === 'photos' && (
          <TournamentPhotoGalleryTab
            tournamentId={tournament.id}
            tournamentSlug={tournament.slug}
            albums={photoAlbums}
            currentUserId={resolvedUserId}
            isAdmin={isPlatformAdmin}
            initialPhotoId={initialPhotoId}
            rosterOptions={
              rosterState.reduce<RosterTagOption[]>((acc, r) => {
                if (!r.player_id || acc.some((x) => x.playerId === r.player_id)) return acc;
                acc.push({
                  playerId: r.player_id,
                  profileId: r.profile_id ?? null,
                  displayName: r.player_name,
                  teamName: teams.find((t) => t.id === r.team_id)?.name ?? null,
                  source: 'roster',
                });
                return acc;
              }, [])
            }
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

      <TournamentPlayerClaimSheet
        open={claimSheetOpen}
        tournamentId={tournament.id}
        tournamentSlug={tournament.slug}
        currentUserId={currentUserId}
        onClose={() => setClaimSheetOpen(false)}
        onClaimChanged={() => void refetchRoster()}
      />

      {selectedMlbTeamId && (() => {
        const teamName = teamMap.get(selectedMlbTeamId) ?? 'Đội thi đấu';
        const members = rosterByTeam.get(selectedMlbTeamId) ?? [];
        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setSelectedMlbTeamId(null)}
          >
            <div
              className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3 shadow-xl max-h-[80dvh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#165B43]">
                    Danh sách VĐV đội (Zero PII)
                  </p>
                  <h3 className="text-base font-black text-[#0F172A]">{teamName}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMlbTeamId(null)}
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
                >
                  Đóng
                </button>
              </div>
              <div className="space-y-2">
                {members.length === 0 ? (
                  <p className="text-sm text-slate-500 py-4 text-center">
                    Đội chưa cập nhật danh sách thành viên.
                  </p>
                ) : (
                  members.map((mb, idx) => {
                    const isSub = mb.role === 'substitute';
                    const isCap = mb.role === 'captain';
                    const hasProfile = Boolean(mb.profile_id || mb.player_id);
                    return (
                      <button
                        key={`${mb.player_id ?? mb.player_name}-${idx}`}
                        type="button"
                        onClick={() => {
                          setSelectedMlbTeamId(null);
                          if (mb.profile_id || mb.player_id) {
                            setTappedPlayer({
                              tournamentId: tournament.id,
                              teamId: selectedMlbTeamId,
                              teamName,
                              name: mb.player_name,
                              playerId: mb.player_id ?? null,
                              profileId: mb.profile_id ?? null,
                            });
                          } else {
                            setClaimSheetOpen(true);
                          }
                        }}
                        className="w-full min-h-[48px] rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-emerald-50/50 px-3 py-2 flex items-center justify-between gap-2 text-left"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#0F172A] truncate">
                            {mb.player_name}
                          </p>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            <span className="text-[11px] font-semibold text-slate-500">
                              {mb.gender === 'female' ? 'Nữ' : 'Nam'}
                            </span>
                            {isCap && (
                              <span className="rounded bg-[#C9A227]/20 px-1.5 py-0.5 text-[10px] font-extrabold text-[#0F3D2E]">
                                Đội trưởng
                              </span>
                            )}
                            {isSub && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                                Dự bị
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="text-[11px] font-bold text-[#0F3D2E] shrink-0">
                          {hasProfile ? 'Hồ sơ →' : 'Nhận hồ sơ →'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}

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

      {isGroupOrKoCategory && groupDrawState && groupDrawOverlayOpen && (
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
          isPlatformAdmin={isPlatformAdmin}
          tvMode={tvMode || bracketTvMode}
          clockOffsetMs={groupClockOffsetMs}
          reactions={groupCeremonyReactions}
          onSendReaction={sendGroupCeremonyReaction}
          onSendBroadcast={sendGroupDrawBroadcast}
          onRefreshState={refreshGroupDrawState}
        />
      )}

      {hasValidPartnerDrawRoom && drawRoomState && drawOverlayOpen && (
        <LiveDrawRoomOverlay
          open={drawOverlayOpen}
          onClose={() => setDrawOverlayOpen(false)}
          roomState={drawRoomState}
          currentUserId={currentUserId}
          onlineCount={drawOnlineCount}
          onlinePlayerIds={drawOnlinePlayerIds}
          shouldReplayActiveDraw={shouldReplayActiveDraw}
          initialTvMode={drawOverlayTvMode}
          clockOffsetMs={drawClockOffsetMs}
          onSelectPlayerId={setActiveDrawPlayerId}
          onMarkDrawSeen={markDrawSeen}
        />
      )}

      <ShareToClubFeedModal
        open={Boolean(shareStandingsPayload)}
        onClose={() => setShareStandingsPayload(null)}
        modalTitle="Chia sẻ Bảng xếp hạng lên Tường CLB"
        preferredClubId={tournament.clubId ?? bottomNavUser?.activeClubId ?? null}
        tournamentId={tournament.id}
        postType="tournament_recap"
        initialContent={shareStandingsPayload?.content ?? ''}
        title={shareStandingsPayload?.title ?? null}
        metadata={shareStandingsPayload?.metadata}
      />

      {(() => {
        const watchingCourt = watchingCourtId
          ? courtsState.find((c) => c.id === watchingCourtId) ?? null
          : null;
        const watchingMatch = watchingCourt
          ? liveMatches.find((m) => m.court_id === watchingCourt.id) ??
            matches.find((m) => m.court_id === watchingCourt.id && m.status === 'calling') ??
            matches.find((m) => m.court_id === watchingCourt.id && m.status === 'scheduled') ??
            null
          : null;
        return (
          <LivestreamPlayerModal
            open={Boolean(watchingCourt?.livestream_url)}
            courtName={watchingCourt?.name ?? 'Sân trực tiếp'}
            livestreamUrl={watchingCourt?.livestream_url ?? null}
            match={
              watchingMatch
                ? {
                    team1Name: teamMap.get(watchingMatch.team1_id ?? '') ?? 'TBD',
                    team2Name: teamMap.get(watchingMatch.team2_id ?? '') ?? 'TBD',
                    status: watchingMatch.status,
                    servingSide:
                      watchingMatch.live_court_state?.serving_team ??
                      watchingMatch.live_court_state?.serving_side ??
                      null,
                    scores: watchingMatch.scores,
                    categoryName: catMap.get(watchingMatch.category_id)?.name ?? null,
                    round: watchingMatch.round,
                  }
                : null
            }
            onClose={() => setWatchingCourtId(null)}
          />
        );
      })()}
    </div>
    {partnerFinderOpen && selectedCategory && (
      <TournamentPartnerFinderSheet
        open={partnerFinderOpen}
        onClose={() => setPartnerFinderOpen(false)}
        tournamentId={tournament.id}
        tournamentSlug={tournament.slug}
        categoryId={selectedCategory.id}
        categoryName={selectedCategory.name}
        categoryType={selectedCategory.type}
        isLoggedIn={Boolean(resolvedUserId)}
      />
    )}
    {resolvedUserId && (
      <Suspense fallback={null}>
        <ZaloBottomNav
          activeClubId={resolvedClubId}
          userId={resolvedUserId}
          userAvatar={resolvedAvatar}
          userName={resolvedUserName}
          hidden={bracketTvMode || (drawOverlayOpen && drawOverlayTvMode)}
        />
      </Suspense>
    )}
    </>
  );
}
