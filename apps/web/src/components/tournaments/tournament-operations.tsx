'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  Shuffle,
  CalendarClock,
  ClipboardCheck,
  KeyRound,
  Loader2,
  Check,
  CheckCircle2,
  Lock,
  Trophy,
  X,
  Copy,
  AlertTriangle,
  ArrowRight,
  Clock,
  Crown,
  ExternalLink,
  FileText,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Swords,
  Trash2,
  UserCheck,
  UserPlus,
  Video,
  ArrowLeftRight,
  Layers,
  Sparkles,
} from 'lucide-react';
import { buildPublicAppUrl, getPublicAppUrl } from '@/lib/app-url';
import { isMlbMlpCategory, isTeamBattle4Category } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import type { TeamBattleSubMatchRow } from '@/components/tournaments/team-battle-standings-grid';
import { isCourtOperational } from '@/lib/tournaments/dynamic-courts';
import {
  randomDraw,
  serpentineDraw,
  generateRoundRobinMatches,
  generateKnockoutBracket,
  initKingsCourt,
  generateDualMeetSchedule,
  generateTeamRoundRobin,
  computeStandings,
  scheduleMatches,
  optimizeRoundRobinCourtSchedule,
  evaluateScheduleFairness,
  parseMlbMlpConfig,
  parseScoringRules,
  parseDrawRules,
  type UUID,
  type Team as EngineTeam,
  type Match as EngineMatch,
  type Court as EngineCourt,
  type ScoringRules,
  type DualMeetSubEvent,
  type SquadTeam,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLiveGroupDrawRoom } from '@/hooks/use-live-group-draw-room';
import { MatchListSection, type MatchTeamMember } from '@/components/tournaments/match-list-section';
import type { LivestreamPlatform } from '@/lib/livestream-embed';
import { splitDoublesTeamName } from '@/components/tournaments/team-players-stack';
import {
  formatGuestSkillLevelVi,
  formatPartnerGenderVi,
  isFuzzyVietnameseNameMatch,
  normalizeVnNameForFuzzyMatch,
} from '@/lib/tournaments/guest-partner';
import type {
  PlayerMatchSummary,
  TappedPlayerTarget,
} from '@/components/tournaments/tournament-player-profile-sheet';
import {
  StandingsTableCard,
  type StandingsTeamMember,
} from '@/components/tournaments/standings-table-card';
import { formatStandingsClubPost } from '@/lib/social/club-post-share';

const TeamBattleStandingsGrid = dynamic(
  () =>
    import('@/components/tournaments/team-battle-standings-grid').then(
      (m) => m.TeamBattleStandingsGrid,
    ),
  { ssr: false },
);
const CourtManagementPanel = dynamic(
  () =>
    import('@/components/tournaments/court-management-panel').then(
      (m) => m.CourtManagementPanel,
    ),
  { ssr: false },
);
const BlacklistDrawPanel = dynamic(
  () => import('./blacklist-draw-panel').then((m) => m.BlacklistDrawPanel),
  { ssr: false },
);
const LiveDrawDirectorPanel = dynamic(
  () =>
    import('@/components/draw/live-draw-director-panel').then((m) => m.LiveDrawDirectorPanel),
  { ssr: false },
);
const LiveGroupDrawDirectorPanel = dynamic(
  () =>
    import('@/components/draw/live-group-draw-director-panel').then(
      (m) => m.LiveGroupDrawDirectorPanel,
    ),
  { ssr: false },
);
const TournamentOrganizerManager = dynamic(
  () =>
    import('@/components/tournaments/tournament-organizer-manager').then(
      (m) => m.TournamentOrganizerManager,
    ),
  { ssr: false },
);
const ProBracketViewer = dynamic(
  () => import('@/components/bracket/ProBracketViewer').then((m) => m.ProBracketViewer),
  { ssr: false },
);
const PvnaReviewSheet = dynamic(
  () =>
    import('@/components/tournaments/pvna-review-sheet').then((m) => m.PvnaReviewSheet),
  { ssr: false },
);
const CourtLivestreamSheet = dynamic(
  () =>
    import('@/components/tournaments/court-livestream-sheet').then(
      (m) => m.CourtLivestreamSheet,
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
const ShareToClubFeedModal = dynamic(
  () =>
    import('@/components/social/share-to-club-feed-modal').then((m) => m.ShareToClubFeedModal),
  { ssr: false },
);
import { SectionListErrorBoundary } from '@/components/ui/section-list-error-boundary';
import {
  filterTournamentRegistrations,
  type RegistrationStatusFilter,
} from '@/lib/tournaments/tournament-filter';

export interface OpCategory {
  id: string;
  name: string;
  type: string;
  format: string;
  team_size?: number;
  team_battle_config?: unknown;
  club_battle_config?: unknown;
  rotation_config?: unknown;
  ranking_rules?: unknown;
  scoring_rules: unknown;
  draw_rules?: unknown;
  pvna_rules?: unknown;
  group_count: number;
  advancing_per_group: number;
}

export interface OpCourt {
  id: string;
  name: string;
  display_order: number;
  is_active?: boolean;
  status?: string | null;
  show_on_live_when_maintenance?: boolean;
  maintenance_note?: string | null;
  livestream_url?: string | null;
  livestream_platform?: string | null;
}

export interface OpTeamMember {
  id: string;
  name: string;
  avatar_url: string | null;
  gender: string | null;
  role?: string | null;
  roster_id?: string | null;
  player_id?: string | null;
  profile_id?: string | null;
}

export type TeamFeeStatus = 'unpaid' | 'partial' | 'paid' | 'waived';

export interface OpTeam {
  id: string;
  category_id: string;
  name: string;
  dress_code_note?: string | null;
  seed: number | null;
  withdrawn: boolean;
  is_fixed_pair?: boolean;
  members?: OpTeamMember[];
  gender?: string | null;
  fee_status?: TeamFeeStatus | null;
  fee_paid_amount?: number | null;
  fee_note?: string | null;
  fee_marked_by?: string | null;
  fee_marked_by_name?: string | null;
  fee_marked_at?: string | null;
}

function isDoublesCategoryType(catType: string): boolean {
  return ['mens_doubles', 'womens_doubles', 'mixed_doubles', 'open_doubles'].includes(catType);
}

function getTeamMemberCount(t: OpTeam): number {
  if (t.members && t.members.length > 0) return t.members.length;
  if (t.is_fixed_pair) return 2;
  if (t.name.includes(' - ') || t.name.includes(' – ')) return 2;
  return 1;
}

export interface OpGroup {
  id: string;
  category_id: string;
  name: string;
  teamIds: string[];
}

export interface OpStandingsSnapshot {
  category_id: string;
  version: number;
  finalized_at: string;
}

export interface OpMatch {
  id: string;
  category_id: string;
  group_id: string | null;
  bracket_round: number | null;
  bracket_position: number | null;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  team_a_player_ids?: string[] | null;
  team_b_player_ids?: string[] | null;
  team_a_slot_labels?: string[] | null;
  team_b_slot_labels?: string[] | null;
  court_label?: string | null;
  winner_id: string | null;
  loser_id: string | null;
  status: string;
  court_id: string | null;
  scheduled_time: string | null;
  walkover: boolean;
  walkover_winner_id: string | null;
  feeder_match1_id: string | null;
  feeder_match2_id: string | null;
  feeder_match1_slot: 'winner' | 'loser';
  feeder_match2_slot: 'winner' | 'loser';
  live_court_state?: unknown;
  lineup_state?: Record<string, unknown> | null;
  standings_points_a?: number | null;
  standings_points_b?: number | null;
  resolved_by_dreambreaker?: boolean;
  resolution_note?: string | null;
  bracket_meta?: Record<string, unknown> | null;
  version?: number;
  is_confirmed?: boolean;
  submitted_by_user_id?: string | null;
  submitted_by_name?: string | null;
  submitted_by_side?: string | null;
  submitted_at?: string | null;
  rejection_reason?: string | null;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
}

export interface OpSquadMemberSummary {
  slot?: number;
  player_id?: string | null;
  profile_id?: string | null;
  name?: string;
  gender?: string | null;
  role?: string | null;
  is_ghost?: boolean;
}

export interface OpSquadPayload {
  team_name?: string;
  dress_code_note?: string | null;
  fee_amount?: number;
  roster_size?: number;
  members?: OpSquadMemberSummary[];
}

export interface OpRegistration {
  id: string;
  category_id: string | null;
  player_id?: string | null;
  partner_player_id?: string | null;
  partner_is_guest?: boolean;
  preferred_partner_name?: string | null;
  preferred_partner_gender?: string | null;
  preferred_partner_phone?: string | null;
  preferred_partner_skill_level?: string | null;
  blacklist_review_flag?: 'clear' | 'fuzzy_warning' | 'waived' | null;
  pair_mode?: 'pair' | 'solo_looking' | null;
  fee_payment_scope?: 'pair_combined' | 'individual' | 'team_combined' | null;
  team_id?: string | null;
  squad_payload?: Record<string, unknown> | OpSquadPayload | null;
  partner_disputed_at?: string | null;
  partner_dispute_reason?: string | null;
  merged_into_registration_id?: string | null;
  player_name: string;
  gender?: string | null;
  phone: string | null;
  partner_name: string | null;
  bill_image_url: string | null;
  status: string;
  notes: string | null;
  created_at: string;
  pvna_check_status?: string | null;
  pvna_player_rating?: number | null;
  pvna_partner_rating?: number | null;
  pvna_combined_rating?: number | null;
  pvna_code?: string | null;
  pvna_partner_code?: string | null;
  pvna_profile_url?: string | null;
  pvna_partner_profile_url?: string | null;
  pvna_display_name?: string | null;
  pvna_partner_display_name?: string | null;
  pvna_tier_flag?: string | null;
  pvna_flag_note?: string | null;
  pvna_checked_at?: string | null;
  assigned_skill_tier?: string | null;
}

export interface OpRefereeToken {
  id: string;
  token: string;
  pin: string;
  label: string;
  is_active: boolean;
  created_at: string;
}

function parseRules(raw: unknown): ScoringRules {
  return parseScoringRules(
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null,
  );
}

function toEngineMatch(m: OpMatch, tournamentId: string): EngineMatch {
  return {
    id: m.id as UUID,
    categoryId: m.category_id as UUID,
    tournamentId: tournamentId as UUID,
    groupId: (m.group_id as UUID) ?? null,
    bracketPosition:
      m.bracket_round !== null && m.bracket_position !== null
        ? { round: m.bracket_round, position: m.bracket_position }
        : null,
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
    loserId: (m.loser_id as UUID) ?? null,
    status: m.status as EngineMatch['status'],
    courtId: (m.court_id as UUID) ?? null,
    scheduledTime: m.scheduled_time,
    startedAt: null,
    completedAt: null,
    walkover: m.walkover,
    walkoverWinnerId: (m.walkover_winner_id as UUID) ?? null,
    feederMatch1Id: (m.feeder_match1_id as UUID) ?? null,
    feederMatch2Id: (m.feeder_match2_id as UUID) ?? null,
    feederMatch1Slot: m.feeder_match1_slot,
    feederMatch2Slot: m.feeder_match2_slot,
  };
}

/* ------------------------------------------------------------------ */
/* 1. Draw & Standings Panel                                           */
/* ------------------------------------------------------------------ */

export function DrawAndStandingsPanel({
  tournamentId,
  tournamentName,
  tournamentSlug,
  tournamentClubId = null,
  tournamentLogoUrl,
  clubLogoUrl,
  tournamentStatus,
  isAdmin,
  isPlatformAdmin = false,
  categories,
  courts = [],
  teams,
  groups,
  matches,
  teamSubMatches = [],
  registrations = [],
  standingsSnapshots = [],
  viewMode = 'all',
  onCategoryRulesUpdated,
  onTournamentStatusChanged,
  onGoToOperator,
}: {
  tournamentId: string;
  tournamentName?: string;
  tournamentSlug?: string;
  tournamentClubId?: string | null;
  tournamentLogoUrl?: string | null;
  clubLogoUrl?: string | null;
  tournamentStatus?: string;
  isAdmin: boolean;
  isPlatformAdmin?: boolean;
  categories: OpCategory[];
  courts?: OpCourt[];
  teams: OpTeam[];
  groups: OpGroup[];
  matches: OpMatch[];
  teamSubMatches?: TeamBattleSubMatchRow[];
  registrations?: OpRegistration[];
  standingsSnapshots?: OpStandingsSnapshot[];
  viewMode?: 'all' | 'draw' | 'standings';
  onCategoryRulesUpdated?: (categoryId: string, nextRules: Record<string, unknown>) => void;
  onTournamentStatusChanged?: (nextStatus: string) => void;
  onGoToOperator?: () => void;
}) {
  const router = useRouter();
  const supabase = createClient();

  const [catId, setCatId] = useState(categories[0]?.id ?? '');
  const [useSerpentine, setUseSerpentine] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [tappedPlayer, setTappedPlayer] = useState<TappedPlayerTarget | null>(null);
  const [snapshotsState, setSnapshotsState] = useState<OpStandingsSnapshot[]>(standingsSnapshots);
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeFeedback, setFinalizeFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [shareStandingsPayload, setShareStandingsPayload] = useState<{
    title: string;
    content: string;
    metadata: Record<string, unknown>;
  } | null>(null);

  useEffect(() => {
    setSnapshotsState(standingsSnapshots);
  }, [standingsSnapshots]);

  const category = categories.find((c) => c.id === catId);
  const catTeams = teams.filter((t) => t.category_id === catId && !t.withdrawn);
  const catGroups = groups.filter((g) => g.category_id === catId);
  const catMatches = matches.filter((m) => m.category_id === catId);
  const [courtsState, setCourtsState] = useState<OpCourt[]>(courts);
  const [livestreamCourtId, setLivestreamCourtId] = useState<string | null>(null);
  useEffect(() => {
    setCourtsState(courts);
  }, [courts]);

  const activeLivestreamCourt =
    courtsState.find((c) => c.id === livestreamCourtId) ?? null;

  const teamMap = new Map(teams.map((t) => [t.id, t.name]));
  const courtMap = new Map(courtsState.map((c) => [c.id, c.name]));

  const isGroupOrKoFormat =
    category?.format === 'rr_to_ko' ||
    category?.format === 'round_robin_knockout' ||
    category?.format === 'knockout';
  const {
    state: groupBracketState,
    isOfflineCache: groupBracketOffline,
    refreshState: refreshGroupBracket,
  } = useLiveGroupDrawRoom({
    eventId: category?.id ?? null,
    role: 'director',
    enabled: Boolean(category && isGroupOrKoFormat),
  });

  const handleGenerateDraw = async () => {
    if (!category) return;
    setError('');
    if (catTeams.length < 2) {
      setError('Cần ít nhất 2 đội để tiến hành bốc thăm.');
      return;
    }

    const isDoubles = isDoublesCategoryType(category.type);
    const teamMemberCounts: Record<string, number> = Object.fromEntries(
      catTeams.map((t) => [t.id, getTeamMemberCount(t)]),
    );
    const mlbCfg = parseMlbMlpConfig(category.team_battle_config);
    const isSquadFormat = Boolean(mlbCfg || isTeamBattle4Category(category));

    const isSpecialSquadFormat = [
      'team_round_robin',
      'club_dual_meet',
      'kings_court',
    ].includes(category.format);
    if (mlbCfg) {
      const underSizedCount = catTeams.filter(
        (t) => teamMemberCounts[t.id] < mlbCfg.min_roster_size,
      ).length;
      if (underSizedCount > 0) {
        setError(
          `Hiện có ${underSizedCount} đội MLB chưa đủ tối thiểu ${mlbCfg.min_roster_size} VĐV (2 Nam – 2 Nữ). Vui lòng kiểm tra đội hình trước khi tạo lịch.`,
        );
        return;
      }
    } else if (isSquadFormat) {
      const underSizedCount = catTeams.filter((t) => teamMemberCounts[t.id] < 4).length;
      if (underSizedCount > 0) {
        setError(
          `Hiện có ${underSizedCount} đội chưa đủ 4 VĐV (2 Nam – 2 Nữ). Vui lòng kiểm tra đội hình trước khi tạo lịch.`,
        );
        return;
      }
    } else if (isDoubles && !isSpecialSquadFormat) {
      const unpairedCount = catTeams.filter((t) => teamMemberCounts[t.id] !== 2).length;
      if (unpairedCount > 0) {
        setError(
          `Nội dung Đôi hiện có ${unpairedCount} VĐV lẻ chưa ghép cặp. Vui lòng hoàn tất Bốc thăm ghép cặp thành các đội 2 người trước khi tạo lịch.`,
        );
        return;
      }
    }

    setRunning(true);
    try {
      // Clear existing groups, king's court rounds & matches for this category if re-drawing
      await supabase.from('matches').delete().eq('category_id', category.id);
      await supabase.from('groups').delete().eq('category_id', category.id);
      if (category.format === 'kings_court') {
        await supabase.from('kings_court_rounds').delete().eq('category_id', category.id);
      }

      const engineTeams: EngineTeam[] = catTeams.map((t) => ({
        id: t.id as UUID,
        categoryId: category.id as UUID,
        tournamentId: tournamentId as UUID,
        playerIds: [],
        seed: t.seed,
        name: t.name,
        withdrawn: t.withdrawn,
      }));

      const rules = parseRules(category.scoring_rules);

      if (category.format === 'knockout') {
        const bracket = generateKnockoutBracket(
          engineTeams,
          category.id as UUID,
          tournamentId as UUID,
        );
        const rows = bracket.matches.map((m) => ({
          id: m.id,
          category_id: category.id,
          tournament_id: tournamentId,
          bracket_round: m.bracketPosition?.round ?? m.round,
          bracket_position: m.bracketPosition?.position ?? m.matchIndex,
          round: m.round,
          match_index: m.matchIndex,
          team1_id: m.team1Id,
          team2_id: m.team2Id,
          winner_id: m.winnerId,
          status: m.status,
          walkover: m.walkover,
          walkover_winner_id: m.walkoverWinnerId,
          feeder_match1_id: m.feederMatch1Id,
          feeder_match2_id: m.feederMatch2Id,
          feeder_match1_slot: m.feederMatch1Slot,
          feeder_match2_slot: m.feederMatch2Slot,
        }));
        const { error: mErr } = await supabase.from('matches').insert(rows);
        if (mErr) throw mErr;
      } else if (category.format === 'round_robin') {
        // Round Robin chuẩn PickGo: 1 bảng chung duy nhất, KHÔNG tạo bản ghi groups "Bảng A"
        const singleGroup = {
          id: category.id as UUID,
          categoryId: category.id as UUID,
          name: category.name,
          teamIds: engineTeams.map((t) => t.id),
        };
        const allMatches = generateRoundRobinMatches(
          singleGroup,
          category.id as UUID,
          tournamentId as UUID,
          rules,
          {
            teamSize: isDoubles || isSquadFormat || Boolean(mlbCfg) ? 2 : 1,
            teamMemberCounts,
          },
        );

        if (allMatches.length > 0) {
          const { error: mErr } = await supabase.from('matches').insert(
            allMatches.map((m) => ({
              id: m.id,
              category_id: category.id,
              tournament_id: tournamentId,
              group_id: null,
              round: m.round,
              match_index: m.matchIndex,
              team1_id: m.team1Id,
              team2_id: m.team2Id,
              status: m.status,
            })),
          );
          if (mErr) throw mErr;

          if (isSquadFormat) {
            await Promise.all(
              allMatches.map((m) =>
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (supabase as any).rpc('spawn_mlb_sub_matches', {
                  p_parent_match_id: m.id,
                }),
              ),
            );
          }
        }
      } else if (category.format === 'kings_court') {
        const courtCount = Math.max(1, courts.length || Math.floor(catTeams.length / 2));
        const kcState = initKingsCourt(
          catTeams.map((t) => ({ id: t.id, name: t.name, withdrawn: t.withdrawn })),
          { courtCount },
        );
        const activeCourts = kcState.courtAssignments.filter((c) => c.team1Id || c.team2Id);
        if (activeCourts.length > 0) {
          const { error: kcErr } = await supabase.from('kings_court_rounds').insert(
            activeCourts.map((c) => ({
              tournament_id: tournamentId,
              category_id: category.id,
              round_number: 1,
              court_number: c.courtNumber,
              is_king_court: c.isKingCourt,
              team1_id: c.team1Id,
              team2_id: c.team2Id,
              status: 'pending',
            })),
          );
          if (kcErr) throw kcErr;

          const { error: mErr } = await supabase.from('matches').insert(
            activeCourts.map((c, idx) => {
              const isBye = Boolean(c.team1Id && !c.team2Id);
              return {
                id: crypto.randomUUID(),
                category_id: category.id,
                tournament_id: tournamentId,
                group_id: null,
                round: 1,
                match_index: idx + 1,
                team1_id: c.team1Id,
                team2_id: c.team2Id,
                court_id: courts[c.courtNumber - 1]?.id ?? null,
                status: isBye ? 'walkover' : 'pending',
                walkover: isBye,
                walkover_winner_id: isBye ? c.team1Id : null,
              };
            }),
          );
          if (mErr) throw mErr;
        }
      } else if (category.format === 'club_dual_meet') {
        const subEvent: DualMeetSubEvent =
          category.type === 'mens_singles' ||
          category.type === 'womens_doubles' ||
          category.type === 'mixed_doubles'
            ? category.type
            : 'mens_doubles';
        const half = Math.ceil(catTeams.length / 2);
        const clubAPairs = catTeams.slice(0, half).map((t) => ({
          id: t.id,
          clubId: 'clubA' as const,
          subEvent,
          playerIds: (t.members ?? []).map((m) => m.id || m.name),
          label: t.name,
        }));
        const clubBPairs = catTeams.slice(half).map((t) => ({
          id: t.id,
          clubId: 'clubB' as const,
          subEvent,
          playerIds: (t.members ?? []).map((m) => m.id || m.name),
          label: t.name,
        }));
        const dualMatches = generateDualMeetSchedule(
          clubAPairs,
          clubBPairs,
          Math.max(1, courts.length || 4),
        );
        if (dualMatches.length > 0) {
          const { error: mErr } = await supabase.from('matches').insert(
            dualMatches.map((dm) => ({
              id: crypto.randomUUID(),
              category_id: category.id,
              tournament_id: tournamentId,
              group_id: null,
              round: dm.slotIndex,
              match_index: dm.matchNumber,
              team1_id: dm.clubAPairId,
              team2_id: dm.clubBPairId,
              court_id: courts[dm.courtIndex - 1]?.id ?? null,
              status: 'pending',
            })),
          );
          if (mErr) throw mErr;
        }
      } else if (category.format === 'team_round_robin') {
        const squadTeams: SquadTeam[] = catTeams.map((t) => {
          const realPlayers = (t.members ?? []).map((m, idx) => ({
            id: m.id || `${t.id}-p-${idx}`,
            name: m.name,
            gender: (m.gender === 'female' ? 'female' : 'male') as 'male' | 'female',
          }));
          const players =
            realPlayers.length >= 2
              ? realPlayers
              : [
                  { id: `${t.id}-m1`, name: `${t.name} Nam 1`, gender: 'male' as const },
                  { id: `${t.id}-m2`, name: `${t.name} Nam 2`, gender: 'male' as const },
                  { id: `${t.id}-f1`, name: `${t.name} Nữ 1`, gender: 'female' as const },
                  { id: `${t.id}-f2`, name: `${t.name} Nữ 2`, gender: 'female' as const },
                ];
          return { id: t.id, name: t.name, players };
        });
        const ties = generateTeamRoundRobin(squadTeams);
        const matchRows: Array<{
          id: string;
          category_id: string;
          tournament_id: string;
          group_id: null;
          round: number;
          match_index: number;
          team1_id: string;
          team2_id: string;
          status: 'pending';
        }> = [];
        let runningMatchIndex = 1;
        for (const tie of ties) {
          for (const _sub of tie.subMatches) {
            matchRows.push({
              id: crypto.randomUUID(),
              category_id: category.id,
              tournament_id: tournamentId,
              group_id: null,
              round: tie.round,
              match_index: runningMatchIndex++,
              team1_id: tie.team1Id,
              team2_id: tie.team2Id,
              status: 'pending',
            });
          }
        }
        if (matchRows.length > 0) {
          const { error: mErr } = await supabase.from('matches').insert(matchRows);
          if (mErr) throw mErr;
        }
      } else {
        const safeGroupCount = Math.min(category.group_count, engineTeams.length);
        const drawnGroups = useSerpentine
          ? serpentineDraw({
              teams: engineTeams,
              groupCount: safeGroupCount,
              useSerpentineSeeding: true,
            })
          : randomDraw({
              teams: engineTeams,
              groupCount: safeGroupCount,
              useSerpentineSeeding: false,
            });

        // Insert groups
        const { error: gErr } = await supabase.from('groups').insert(
          drawnGroups.map((g, idx) => ({
            id: g.id,
            category_id: category.id,
            name: g.name,
            display_order: idx,
          })),
        );
        if (gErr) throw gErr;

        // Insert group_teams
        const gtRows = drawnGroups.flatMap((g) =>
          g.teamIds.map((tid) => ({ group_id: g.id, team_id: tid })),
        );
        const { error: gtErr } = await supabase.from('group_teams').insert(gtRows);
        if (gtErr) throw gtErr;

        // Generate round-robin matches for each group
        const allMatches = drawnGroups.flatMap((g) =>
          generateRoundRobinMatches(
            g,
            category.id as UUID,
            tournamentId as UUID,
            rules,
          ),
        );

        if (allMatches.length > 0) {
          const { error: mErr } = await supabase.from('matches').insert(
            allMatches.map((m) => ({
              id: m.id,
              category_id: category.id,
              tournament_id: tournamentId,
              group_id: m.groupId,
              round: m.round,
              match_index: m.matchIndex,
              team1_id: m.team1Id,
              team2_id: m.team2Id,
              status: m.status,
            })),
          );
          if (mErr) throw mErr;
        }
      }

      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi bốc thăm.');
    } finally {
      setRunning(false);
    }
  };

  const handleWalkover = async (teamId: string, teamName: string) => {
    if (!confirm(`Xác nhận đội "${teamName}" bỏ cuộc? Các trận chưa đấu sẽ xử thua.`)) {
      return;
    }
    setRunning(true);
    const rules = parseRules(category?.scoring_rules);
    await supabase.rpc('apply_walkover', {
      p_team_id: teamId,
      p_default_score: rules.walkoverScore,
    });
    setRunning(false);
    router.refresh();
  };

  return (
    <div className="space-y-6">
      {viewMode !== 'standings' && (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Shuffle className="w-4 h-4 text-[#0F3D2E]" />
            Bốc thăm chia bảng & Sinh cặp đấu
          </CardTitle>
          <CardDescription>
            Sử dụng thuật toán Circle Method (vòng tròn) & Seeding Bracket (loại trực tiếp).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-end">
            <div className="space-y-1.5 flex-1 w-full">
              <Label>Chọn nội dung</Label>
              <select
                value={catId}
                onChange={(e) => setCatId(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({teams.filter((t) => t.category_id === c.id && !t.withdrawn).length} đội)
                  </option>
                ))}
              </select>
            </div>

            {!isTeamBattle4Category(category) &&
              category?.format !== 'knockout' &&
              category?.format !== 'round_robin' &&
              category?.format !== 'kings_court' &&
              category?.format !== 'club_dual_meet' &&
              category?.format !== 'team_round_robin' && (
              <label className="flex items-center gap-2 text-sm text-gray-700 h-10 px-2">
                <input
                  type="checkbox"
                  checked={useSerpentine}
                  onChange={(e) => setUseSerpentine(e.target.checked)}
                  className="rounded border-slate-300 accent-[#0F3D2E]"
                />
                Chia hạt giống Serpentine
              </label>
            )}

            {isAdmin && !isTeamBattle4Category(category) && (
              <Button
                onClick={handleGenerateDraw}
                disabled={running || !category}
                className="w-full sm:w-auto whitespace-normal h-auto min-h-[44px] py-2.5 text-center"
              >
                {running ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Shuffle className="w-4 h-4" />
                )}
                {(() => {
                  const dr = parseDrawRules(
                    category?.draw_rules && typeof category.draw_rules === 'object'
                      ? (category.draw_rules as Record<string, unknown>)
                      : null,
                  );
                  if (category?.format === 'kings_court') {
                    return catMatches.length > 0
                      ? "Tạo lại Vòng 1 Vua Sân (King's Court)"
                      : "Khởi tạo Vòng 1 Vua Sân (King's Court)";
                  }
                  if (category?.format === 'club_dual_meet') {
                    return catMatches.length > 0
                      ? 'Tạo lại lịch Giao lưu 2 CLB'
                      : 'Tạo lịch Giao lưu 2 CLB';
                  }
                  if (category?.format === 'team_round_robin') {
                    return catMatches.length > 0
                      ? 'Tạo lại lịch Đồng đội Đa nội dung'
                      : 'Tạo lịch Đồng đội Đa nội dung';
                  }
                  if (category?.format === 'round_robin') {
                    if (dr.rr_variant === 'random_partner') {
                      return catMatches.length > 0
                        ? 'Sinh lại lịch đấu'
                        : 'Sinh lịch từ các cặp đã quay';
                    }
                    return catMatches.length > 0
                      ? 'Sinh lại lịch đấu'
                      : 'Chốt các cặp đã đăng ký & Sinh lịch đấu';
                  }
                  return catMatches.length > 0 ? 'Bốc thăm lại' : 'Tiến hành bốc thăm';
                })()}
              </Button>
            )}
          </div>

          {category?.format === 'round_robin' && (() => {
            const dr = parseDrawRules(
              category.draw_rules && typeof category.draw_rules === 'object'
                ? (category.draw_rules as Record<string, unknown>)
                : null,
            );
            const soloRegs = registrations.filter(
              (r) =>
                r.category_id === category.id &&
                r.status === 'approved' &&
                !r.partner_name &&
                !r.partner_player_id,
            );
            if (dr.rr_variant !== 'random_partner' && soloRegs.length > 0) {
              return (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    Cảnh báo: có <strong>{soloRegs.length}</strong> đơn đã duyệt đăng ký lẻ chưa có đồng đội (
                    {soloRegs.map((s) => s.player_name).join(', ')}).
                  </span>
                </div>
              );
            }
            return null;
          })()}

          {category && !isTeamBattle4Category(category) && (
            <LiveDrawDirectorPanel
              eventId={category.id}
              isAdmin={isAdmin}
              isPlatformAdmin={isPlatformAdmin}
              onPublished={() => router.refresh()}
            />
          )}

          {category && isGroupOrKoFormat && (
            <LiveGroupDrawDirectorPanel
              eventId={category.id}
              format={category.format}
              tournamentId={tournamentId}
              clubId={groupBracketState?.event.club_id ?? null}
              isAdmin={isAdmin}
              isPlatformAdmin={isPlatformAdmin}
              teamPvnaRatings={(() => {
                const map: Record<string, number> = {};
                for (const reg of registrations ?? []) {
                  if (reg.category_id !== category.id || !reg.team_id) continue;
                  const val =
                    reg.pvna_combined_rating ??
                    reg.pvna_player_rating ??
                    reg.pvna_partner_rating ??
                    null;
                  if (typeof val === 'number' && val > 0) {
                    map[reg.team_id] = val;
                  }
                }
                return map;
              })()}
              onPublished={() => {
                void refreshGroupBracket();
                router.refresh();
              }}
            />
          )}

          {category && (
            <BlacklistDrawPanel
              tournamentId={tournamentId}
              tournamentStatus={tournamentStatus}
              categoryId={category.id}
              categoryType={category.type}
              rawDrawRules={category.draw_rules}
              isAdmin={isAdmin}
            />
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
              {error}
            </div>
          )}
        </CardContent>
      </Card>
      )}

      {/* Category switcher in Standings mode when >= 2 categories */}
      {viewMode === 'standings' && categories.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {categories.map((c) => {
            const cDrafts = matches.filter(
              (m) => m.category_id === c.id && m.status === 'submitted',
            ).length;
            const active = c.id === catId;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setCatId(c.id);
                  setFinalizeFeedback(null);
                }}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 transition ${
                  active
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span>{c.name}</span>
                {cDrafts > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-amber-950 text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums">
                    {cDrafts}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Banner nhắc tóm tắt gọn ở đầu tab Xếp hạng (không lặp danh sách trận nháp) */}
      {viewMode !== 'draw' && isAdmin && category && (() => {
        const pendingDraftCount = catMatches.filter((m) => m.status === 'submitted').length;
        if (pendingDraftCount === 0) return null;
        return (
          <div
            data-testid="standings-pending-drafts-banner"
            className="rounded-2xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs"
          >
            <div className="flex items-center gap-2 min-w-0 text-xs font-semibold text-amber-950">
              <Clock className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="tabular-nums">
                Còn <strong>{pendingDraftCount} trận nháp</strong> chưa tính vào BXH
              </span>
            </div>
            {onGoToOperator && (
              <button
                type="button"
                onClick={onGoToOperator}
                data-testid="standings-go-to-operator-btn"
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold px-3 shrink-0 transition-colors"
              >
                <span>Mở tab Tỷ số để duyệt</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        );
      })()}

      {/* Team Battle 4-Player / MLB Standings */}
      {viewMode !== 'draw' &&
        category &&
        isTeamBattle4Category(category) &&
        (catGroups.length > 0 || isMlbMlpCategory(category)) && (
          <TeamBattleStandingsGrid
            eventId={category.id}
            advancingPerGroup={category.advancing_per_group || 2}
            isAdmin={isAdmin}
            teamBattleConfig={category.team_battle_config ?? null}
            groups={catGroups.map((g) => ({
              id: g.id,
              name: g.name,
              teamIds: g.teamIds,
            }))}
            teams={catTeams.map((t) => ({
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
            subMatches={teamSubMatches.filter((sm) => sm.event_id === category.id)}
            onChanged={() => {
              void refreshGroupBracket();
              router.refresh();
            }}
          />
        )}

      {/* Pro Bracket & Group Stage Viewer (only for rr_to_ko & knockout) */}
      {viewMode !== 'draw' && category && isGroupOrKoFormat && groupBracketState && (
        <ProBracketViewer
          state={groupBracketState}
          isAdmin={isAdmin}
          isOfflineCache={groupBracketOffline}
          hideGroupStage={isTeamBattle4Category(category)}
          tournamentLogoUrl={tournamentLogoUrl}
          clubLogoUrl={clubLogoUrl}
          teamSubMatches={teamSubMatches}
          onRefresh={() => {
            void refreshGroupBracket();
            router.refresh();
          }}
        />
      )}

      {/* Bảng xếp hạng: Round Robin luôn 1 bảng chung (không hiện "Bảng A"); rr_to_ko 2 người hiện từng bảng */}
      {viewMode !== 'draw' &&
        category &&
        !isTeamBattle4Category(category) &&
        (category.format === 'round_robin' ? catTeams.length > 0 : catGroups.length > 0) &&
        (() => {
        const pendingDraftCount = catMatches.filter((m) => m.status === 'submitted').length;
        const incompleteMatchCount = catMatches.filter((m) =>
          ['pending', 'scheduled', 'calling', 'in_progress'].includes(m.status),
        ).length;
        const completedMatchCount = catMatches.filter((m) =>
          ['completed', 'walkover'].includes(m.status),
        ).length;
        const latestSnapshot =
          snapshotsState.find((s) => s.category_id === category.id) ?? null;
        const isFinalized =
          Boolean(latestSnapshot) &&
          pendingDraftCount === 0 &&
          incompleteMatchCount === 0 &&
          completedMatchCount > 0;
        const canFinalize =
          pendingDraftCount === 0 &&
          incompleteMatchCount === 0 &&
          completedMatchCount > 0;

        const targetGroups =
          category.format === 'round_robin'
            ? [
                {
                  id: 'single-table',
                  name: `Bảng xếp hạng — ${category.name}`,
                  teamIds: catTeams.map((t) => t.id),
                },
              ]
            : catGroups;

        const rules = parseRules(category.scoring_rules);
        const isSingle = category.format === 'round_robin';
        const engineMatches = catMatches.map((m) => ({
          ...toEngineMatch(m, tournamentId),
          groupId: ((isSingle ? 'single-table' : m.group_id) as UUID) ?? null,
        }));

        const groupEntries = targetGroups.map((grp) => ({
          grp,
          standingsRes: computeStandings(
            engineMatches,
            grp.id as UUID,
            grp.teamIds as UUID[],
            rules,
          ),
        }));

        const handleFinalizeStandings = async () => {
          if (finalizing || !canFinalize) return;
          setFinalizing(true);
          setFinalizeFeedback(null);
          try {
            const payloadRows = groupEntries.flatMap(({ grp, standingsRes }) =>
              standingsRes.standings.map((s) => ({
                group_id: grp.id,
                group_name: grp.name,
                rank: s.rank,
                team_id: s.teamId,
                team_name: teamMap.get(s.teamId) ?? 'TBD',
                played: s.played,
                won: s.won,
                lost: s.lost,
                points_for: s.pointsScored,
                points_against: s.pointsConceded,
                points_diff: s.pointsDiff,
                standing_points: s.standingPoints,
                tie_break_note: s.tieBreakNote ?? null,
              })),
            );

            const { data, error: finErr } = await supabase.rpc(
              'finalize_event_standings_summary',
              {
                p_tournament_id: tournamentId,
                p_event_id: category.id,
                p_standings_rows: payloadRows,
              },
            );
            if (finErr) throw new Error(finErr.message);

            const res = data as {
              snapshot_version?: number;
              finalized_at?: string;
              tournament_status?: string;
              tournament_auto_completed?: boolean;
            } | null;

            const nextSnap: OpStandingsSnapshot = {
              category_id: category.id,
              version: res?.snapshot_version ?? ((latestSnapshot?.version ?? 0) + 1),
              finalized_at: res?.finalized_at ?? new Date().toISOString(),
            };
            setSnapshotsState((prev) => [
              nextSnap,
              ...prev.filter((p) => p.category_id !== category.id),
            ]);
            if (res?.tournament_status) {
              onTournamentStatusChanged?.(res.tournament_status);
            }
            setFinalizeFeedback({
              type: 'ok',
              text: res?.tournament_auto_completed
                ? `Đã chốt & tổng kết BXH chính thức (v${nextSnap.version}) — Giải đấu đã tự động chuyển sang Hoàn thành!`
                : `Đã chốt & tổng kết BXH chính thức (phiên bản v${nextSnap.version}) và đồng bộ lên Live Portal!`,
            });
            router.refresh();
          } catch (err) {
            setFinalizeFeedback({
              type: 'err',
              text:
                err instanceof Error
                  ? err.message
                  : 'Không thể tổng kết Bảng xếp hạng.',
            });
          } finally {
            setFinalizing(false);
          }
        };

        return (
        <div className="space-y-4">
          {/* Status Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
            <div className="flex items-center gap-2 min-w-0">
              {isFinalized ? (
                <span
                  data-testid="standings-finalized-badge"
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-extrabold text-[#0F3D2E]"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  Đã tổng kết chính thức (v{latestSnapshot!.version})
                </span>
              ) : (
                <span
                  data-testid="standings-provisional-badge"
                  className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-bold text-amber-900"
                >
                  BXH Tạm tính
                </span>
              )}
              {isFinalized && latestSnapshot?.finalized_at && (
                <span className="text-[11px] text-slate-500">
                  {new Date(latestSnapshot.finalized_at).toLocaleString('vi-VN', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              )}
            </div>

            {pendingDraftCount > 0 && (
              <p className="text-[11px] font-medium text-amber-800">
                Điểm nháp của VĐV chưa được cộng vào BXH cho đến khi BTC bấm duyệt.
              </p>
            )}
          </div>

          <div
            className={`grid grid-cols-1 gap-4 ${
              category.format !== 'round_robin' && catGroups.length > 1 ? 'lg:grid-cols-2' : ''
            }`}
          >
            {groupEntries.map(({ grp, standingsRes }) => {
              const standingsMembersByTeam = new Map<string, StandingsTeamMember[]>(
                teams
                  .filter((t) => t.members && t.members.length > 0)
                  .map((t) => [
                    t.id,
                    t.members!.map((mb) => ({
                      name: mb.name,
                      avatarUrl: mb.avatar_url,
                      gender: mb.gender,
                      rosterId: mb.roster_id ?? null,
                      playerId: mb.player_id ?? null,
                      profileId: mb.profile_id ?? null,
                    })),
                  ]),
              );
              return (
                <StandingsTableCard
                  key={grp.id}
                  tournamentId={tournamentId}
                  tournamentName={tournamentName}
                  tournamentLogoUrl={tournamentLogoUrl}
                  clubLogoUrl={clubLogoUrl}
                  title={grp.name}
                  standingsRes={standingsRes}
                  teamMap={teamMap}
                  teamMembersByTeam={standingsMembersByTeam}
                  isAdmin={isAdmin}
                  onSelectPlayer={(target) => setTappedPlayer(target)}
                  onWalkover={isAdmin ? (tid, tname) => void handleWalkover(tid, tname) : undefined}
                  onShareToClub={() => {
                    const origin = getPublicAppUrl();
                    setShareStandingsPayload(
                      formatStandingsClubPost({
                        tournamentName: tournamentName || 'Giải đấu PickGo',
                        tournamentSlug,
                        categoryName: category.name,
                        groupName: grp.name,
                        isFinalized,
                        rows: standingsRes.standings.map((row) => ({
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
                  }}
                />
              );
            })}
          </div>

          {/* Nút Chốt & Tổng kết BXH chính thức */}
          {isAdmin && catMatches.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2.5">
              {finalizeFeedback && (
                <div
                  className={`rounded-xl px-3 py-2 text-xs font-medium border ${
                    finalizeFeedback.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {finalizeFeedback.text}
                </div>
              )}

              {canFinalize ? (
                <Button
                  type="button"
                  disabled={finalizing}
                  onClick={() => void handleFinalizeStandings()}
                  data-testid="finalize-standings-btn"
                  className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold text-sm"
                >
                  {finalizing ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                  ) : (
                    <Trophy className="w-4 h-4 mr-1.5 text-[#C9A227]" />
                  )}
                  {isFinalized
                    ? 'Cập nhật lại Tổng kết BXH chính thức'
                    : 'Chốt & Tổng kết BXH chính thức'}
                </Button>
              ) : (
                <div className="space-y-1.5">
                  <Button
                    type="button"
                    disabled
                    data-testid="finalize-standings-locked-btn"
                    className="w-full min-h-[46px] rounded-xl bg-slate-100 text-slate-400 border border-slate-200 font-bold text-sm cursor-not-allowed hover:bg-slate-100"
                  >
                    <Lock className="w-4 h-4 mr-1.5" />
                    Chốt &amp; Tổng kết BXH
                  </Button>
                  <p className="text-[11px] text-slate-500 text-center">
                    {[
                      pendingDraftCount > 0 ? `Còn ${pendingDraftCount} trận nháp chờ duyệt` : null,
                      incompleteMatchCount > 0
                        ? `Còn ${incompleteMatchCount} trận chưa đấu xong`
                        : null,
                      completedMatchCount === 0 ? 'Chưa có trận hoàn thành nào' : null,
                    ]
                      .filter(Boolean)
                      .join(' • ')}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
        );
      })()}

      {/* Danh sách trận đấu (2-row stacked cards + filters + Zalo copy + quick edit) */}
      {catMatches.length > 0 && (
        <MatchListSection
          title={`Danh sách trận đấu (${catMatches.length} trận)`}
          matches={catMatches}
          teamMap={teamMap}
          courtMap={courtMap}
          courts={courts}
          rosterByTeam={
            new Map(
              teams
                .filter((t) => t.members && t.members.length > 0)
                .map((t) => [t.id, t.members!.map((mb) => mb.name)]),
            )
          }
          teamMembersByTeam={
            new Map<string, MatchTeamMember[]>(
              teams
                .filter((t) => t.members && t.members.length > 0)
                .map((t) => [t.id, t.members!]),
            )
          }
          tournamentId={tournamentId}
          tournamentName={tournamentName}
          tournamentSlug={tournamentSlug}
          tournamentClubId={tournamentClubId}
          canShareToClub={true}
          categoryMap={new Map(categories.map((c) => [c.id, c.name]))}
          scoringRulesByCategory={
            new Map(
              categories.map((c) => [
                c.id,
                parseScoringRules(c.scoring_rules as Record<string, unknown> | null | undefined),
              ]),
            )
          }
          onRulesUpdated={onCategoryRulesUpdated}
          isAdmin={isAdmin}
        />
      )}

      <TournamentPlayerProfileSheet
        target={tappedPlayer}
        isAdmin={isAdmin}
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

      <ShareToClubFeedModal
        open={Boolean(shareStandingsPayload)}
        onClose={() => setShareStandingsPayload(null)}
        modalTitle="Chia sẻ Bảng xếp hạng lên Tường CLB"
        preferredClubId={tournamentClubId}
        tournamentId={tournamentId}
        postType="tournament_recap"
        initialContent={shareStandingsPayload?.content ?? ''}
        title={shareStandingsPayload?.title ?? null}
        metadata={shareStandingsPayload?.metadata}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Scheduler Panel (Conflict-Free Court Assignment)                 */
/* ------------------------------------------------------------------ */

export function SchedulerPanel({
  tournamentId,
  tournamentName,
  tournamentSlug,
  tournamentClubId = null,
  startDate,
  isAdmin,
  categories,
  courts,
  matches,
  teamSubMatches = [],
  teams,
  onGoToDraw,
  onCategoryRulesUpdated,
}: {
  tournamentId: string;
  tournamentName?: string;
  tournamentSlug?: string;
  tournamentClubId?: string | null;
  startDate: string;
  isAdmin: boolean;
  categories: OpCategory[];
  courts: OpCourt[];
  matches: OpMatch[];
  teamSubMatches?: TeamBattleSubMatchRow[];
  teams: OpTeam[];
  onGoToDraw?: () => void;
  onCategoryRulesUpdated?: (categoryId: string, nextRules: Record<string, unknown>) => void;
}) {
  const router = useRouter();
  const supabase = createClient();

  const [startTimeLocal, setStartTimeLocal] = useState(`${startDate}T08:00`);
  const [avgMinutes, setAvgMinutes] = useState(15);
  const [breakMinutes, setBreakMinutes] = useState(15);
  const [scheduling, setScheduling] = useState(false);
  const [clearingAssignments, setClearingAssignments] = useState(false);
  const [deletingDraft, setDeletingDraft] = useState(false);
  const [confirmDeleteDraft, setConfirmDeleteDraft] = useState(false);
  const [scheduleResult, setScheduleResult] = useState<{
    type: 'success' | 'empty' | 'error';
    text: string;
  } | null>(null);

  const [courtsState, setCourtsState] = useState<OpCourt[]>(courts);
  const [livestreamCourtId, setLivestreamCourtId] = useState<string | null>(null);
  useEffect(() => {
    setCourtsState(courts);
  }, [courts]);

  const activeLivestreamCourt =
    courtsState.find((c) => c.id === livestreamCourtId) ?? null;

  const teamMap = new Map(teams.map((t) => [t.id, t.name]));
  const courtMap = new Map(courtsState.map((c) => [c.id, c.name]));
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const unpairedPlayersCount = teams.filter((t) => {
    if (t.withdrawn) return false;
    const cat = catMap.get(t.category_id);
    if (!cat || !isDoublesCategoryType(cat.type)) return false;
    return getTeamMemberCount(t) !== 2;
  }).length;

  const hasStartedMatches = matches.some(
    (m) =>
      ['in_progress', 'completed', 'walkover', 'submitted', 'confirmed'].includes(m.status) ||
      m.scores.length > 0,
  );
  const canDeleteDraftSchedule = matches.length > 0 && !hasStartedMatches;
  const hasAssignedCourtsOrTimes =
    matches.some((m) => Boolean(m.court_id || m.scheduled_time)) && !hasStartedMatches;

  const handleClearCourtAssignments = async () => {
    if (clearingAssignments || !hasAssignedCourtsOrTimes) return;
    setClearingAssignments(true);
    setScheduleResult(null);
    try {
      const { error } = await supabase
        .from('matches')
        .update({ court_id: null, scheduled_time: null, status: 'pending' })
        .eq('tournament_id', tournamentId)
        .in('status', ['pending', 'scheduled']);

      if (error) {
        setScheduleResult({ type: 'error', text: `Lỗi xóa phân sân: ${error.message}` });
        return;
      }
      setScheduleResult({
        type: 'success',
        text: 'Đã xóa phân sân & giờ dự kiến. Bạn có thể chọn giờ mới và bấm Tự động xếp lịch lại.',
      });
      router.refresh();
    } finally {
      setClearingAssignments(false);
    }
  };

  const handleDeleteDraftSchedule = async () => {
    if (deletingDraft || !canDeleteDraftSchedule) return;
    setDeletingDraft(true);
    setScheduleResult(null);
    try {
      const catIdsWithMatches = Array.from(new Set(matches.map((m) => m.category_id)));
      let totalDeleted = 0;
      for (const cid of catIdsWithMatches) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase as any).rpc('delete_draft_schedule', {
          p_event_id: cid,
        });
        if (error) {
          setScheduleResult({
            type: 'error',
            text: `Không thể xóa lịch chưa đấu: ${error.message}`,
          });
          return;
        }
        totalDeleted += Number((data as { deleted_count?: number } | null)?.deleted_count ?? 0);
      }
      setConfirmDeleteDraft(false);
      setScheduleResult({
        type: 'success',
        text: `Đã xóa sạch ${totalDeleted} trận chưa đấu. Hãy vào tab Bốc thăm để ghép cặp / sinh lại lịch.`,
      });
      router.refresh();
    } finally {
      setDeletingDraft(false);
    }
  };
  const [datePartRaw, timePartRaw] = startTimeLocal.split('T');
  const datePart = datePartRaw || startDate;
  const timePart = (timePartRaw || '08:00').slice(0, 5);

  const addMinutesToStartTime = (deltaMins: number) => {
    const base = new Date(`${datePart}T${timePart}:00`);
    if (Number.isNaN(base.getTime())) return;
    base.setMinutes(base.getMinutes() + deltaMins);
    const yyyy = base.getFullYear();
    const mm = String(base.getMonth() + 1).padStart(2, '0');
    const dd = String(base.getDate()).padStart(2, '0');
    const hh = String(base.getHours()).padStart(2, '0');
    const mi = String(base.getMinutes()).padStart(2, '0');
    setStartTimeLocal(`${yyyy}-${mm}-${dd}T${hh}:${mi}`);
  };

  const pendingMatchesCount = matches.filter(
    (m) => m.team1_id && m.team2_id && m.status !== 'completed' && m.status !== 'walkover',
  ).length;

  const roundRobinCategoryIds = useMemo(
    () =>
      new Set(
        categories
          .filter(
            (c) =>
              c.format === 'round_robin' &&
              !isTeamBattle4Category(c) &&
              !isMlbMlpCategory(c),
          )
          .map((c) => c.id),
      ),
    [categories],
  );

  const reoptimizableRoundRobinCount = useMemo(
    () =>
      matches.filter(
        (m) =>
          roundRobinCategoryIds.has(m.category_id) &&
          Boolean(m.team1_id && m.team2_id) &&
          ['pending', 'scheduled', 'calling'].includes(m.status),
      ).length,
    [matches, roundRobinCategoryIds],
  );

  const liveFairnessReport = useMemo(() => {
    const operationalCourts = courtsState.filter(isCourtOperational);
    const evalCourts = (operationalCourts.length > 0 ? operationalCourts : courtsState).map(
      (c) => ({ id: c.id, name: c.name }),
    );
    const evalMatches = matches
      .filter((m) => Boolean(m.team1_id && m.team2_id && m.court_id && m.scheduled_time))
      .map((m) => ({
        id: m.id,
        matchCode: m.id,
        team1Id: m.team1_id,
        team2Id: m.team2_id,
        courtId: m.court_id,
        scheduledTime: m.scheduled_time,
        round: m.round,
      }));
    if (evalMatches.length === 0) return null;
    return evaluateScheduleFairness(evalMatches, evalCourts);
  }, [matches, courtsState]);

  const handleAutoSchedule = async (opts?: { reoptimizeOnlyUnplayed?: boolean; rngSeed?: number }) => {
    setScheduleResult(null);
    const activeCourts = courtsState.filter(isCourtOperational);
    if (activeCourts.length === 0) {
      setScheduleResult({ type: 'error', text: 'Chưa có sân thi đấu nào đang mở.' });
      return;
    }

    setScheduling(true);
    try {
      const startIsoBase = new Date(`${datePart}T${timePart}:00`).toISOString();
      const engineCourts: EngineCourt[] = activeCourts.map((c) => ({
        id: c.id as UUID,
        tournamentId: tournamentId as UUID,
        name: c.name,
      }));
      const fairCourts = activeCourts.map((c) => ({ id: c.id, name: c.name }));

      const unplayedUpdates: Array<{
        matchId: string;
        courtId: string;
        scheduledTime: string;
        round?: number;
        matchIndex?: number;
        isBackToBack?: boolean;
      }> = [];

      let rollingStartIso = startIsoBase;
      let latestFairnessSummary: ReturnType<typeof evaluateScheduleFairness> | null = null;

      const byCat = new Map<string, OpMatch[]>();
      for (const m of matches) {
        if (!m.team1_id || !m.team2_id) continue;
        if (m.status === 'cancelled') continue;
        const arr = byCat.get(m.category_id) ?? [];
        arr.push(m);
        byCat.set(m.category_id, arr);
      }

      for (const [catId, catMatches] of byCat.entries()) {
        if (roundRobinCategoryIds.has(catId)) {
          // Group by group_id if there are multiple groups; otherwise optimize whole pool together
          const groupBuckets = new Map<string, OpMatch[]>();
          for (const m of catMatches) {
            const gKey = m.group_id ?? '__single__';
            const arr = groupBuckets.get(gKey) ?? [];
            arr.push(m);
            groupBuckets.set(gKey, arr);
          }

          for (const bucketMatches of groupBuckets.values()) {
            const teamIdSet = new Set<string>();
            for (const m of bucketMatches) {
              if (m.team1_id) teamIdSet.add(m.team1_id);
              if (m.team2_id) teamIdSet.add(m.team2_id);
            }
            const bucketTeams = Array.from(teamIdSet).map((id) => ({
              id,
              name: teamMap.get(id) ?? 'Đội',
            }));
            if (bucketTeams.length < 2) continue;

            const fairRes = optimizeRoundRobinCourtSchedule({
              teams: bucketTeams,
              courts: fairCourts,
              startTime: rollingStartIso,
              matchDurationMinutes: avgMinutes,
              minRestMinutes: breakMinutes,
              rngSeed: opts?.rngSeed,
              existingMatches: bucketMatches.map((m) => ({
                id: m.id,
                team1Id: m.team1_id,
                team2Id: m.team2_id,
                round: m.round,
                matchIndex: m.match_index,
                status: m.status,
                courtId: m.court_id,
                scheduledTime: m.scheduled_time,
              })),
            });

            latestFairnessSummary = fairRes.fairnessReport;
            for (const sm of fairRes.matches) {
              if (!sm.matchId) continue;
              unplayedUpdates.push({
                matchId: sm.matchId,
                courtId: sm.courtId,
                scheduledTime: sm.startTime,
                round: sm.round,
                matchIndex: sm.matchIndex,
                isBackToBack: sm.backToBackTeamIds.length > 0,
              });
              if (sm.estimatedEndTime > rollingStartIso) {
                rollingStartIso = sm.estimatedEndTime;
              }
            }
          }
        } else if (!opts?.reoptimizeOnlyUnplayed) {
          const engineMatches = bucketToEngine(catMatches, tournamentId);
          const slots = scheduleMatches(engineMatches, {
            courts: engineCourts,
            startTime: rollingStartIso,
            avgMatchMinutes: avgMinutes,
            breakMinutes,
          });
          for (const slot of slots) {
            unplayedUpdates.push({
              matchId: slot.matchId,
              courtId: slot.courtId,
              scheduledTime: slot.startTime,
              isBackToBack: slot.isConsecutive,
            });
            if (slot.estimatedEndTime > rollingStartIso) {
              rollingStartIso = slot.estimatedEndTime;
            }
          }
        }
      }

      if (unplayedUpdates.length === 0) {
        setScheduleResult({
          type: 'empty',
          text: opts?.reoptimizeOnlyUnplayed
            ? 'Không còn trận chưa đấu nào cần tối ưu lại.'
            : 'Chưa có trận chờ — hãy chốt bốc thăm / sinh cặp đấu trước.',
        });
        return;
      }

      // Clear previous unplayed court+time slots first to avoid uq_matches_court_scheduled_time collisions
      const idsToUpdate = unplayedUpdates.map((u) => u.matchId);
      const { error: clearErr } = await supabase
        .from('matches')
        .update({ court_id: null, scheduled_time: null })
        .in('id', idsToUpdate)
        .in('status', ['pending', 'scheduled', 'calling']);
      if (clearErr) {
        throw new Error(clearErr.message);
      }

      const CHUNK_SIZE = 10;
      for (let i = 0; i < unplayedUpdates.length; i += CHUNK_SIZE) {
        const chunk = unplayedUpdates.slice(i, i + CHUNK_SIZE);
        await Promise.all(
          chunk.map(async (u) => {
            const patch: {
              court_id: string;
              scheduled_time: string;
              status: 'scheduled';
              round?: number;
              match_index?: number;
            } = {
              court_id: u.courtId,
              scheduled_time: u.scheduledTime,
              status: 'scheduled',
            };
            if (typeof u.round === 'number') patch.round = u.round;
            if (typeof u.matchIndex === 'number') patch.match_index = u.matchIndex;

            const { error: upErr } = await supabase
              .from('matches')
              .update(patch)
              .eq('id', u.matchId)
              .in('status', ['pending', 'scheduled', 'calling']);
            if (upErr) throw new Error(upErr.message);
          }),
        );
      }

      const distinctTimes = Array.from(
        new Set(unplayedUpdates.map((s) => s.scheduledTime)),
      ).sort();
      const firstHm = distinctTimes[0]
        ? new Date(distinctTimes[0]).toLocaleTimeString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : timePart;
      const lastStartMs = distinctTimes[distinctTimes.length - 1]
        ? new Date(distinctTimes[distinctTimes.length - 1]).getTime() + avgMinutes * 60_000
        : 0;
      const lastHm = lastStartMs
        ? new Date(lastStartMs).toLocaleTimeString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : '';

      const b2bSummary = latestFairnessSummary
        ? `Đánh liền lượt: ${latestFairnessSummary.totalBackToBack} lần (tối đa ${latestFairnessSummary.maxBackToBackPerTeam}/đội) • Chia sân chênh ≤ ${latestFairnessSummary.courtSpreadMax}.`
        : `Đánh liên tiếp: ${unplayedUpdates.filter((u) => u.isBackToBack).length} trận.`;

      setScheduleResult({
        type: 'success',
        text: `${opts?.reoptimizeOnlyUnplayed ? 'Đã tối ưu lại' : 'Đã xếp lịch'} ${unplayedUpdates.length} trận • ${distinctTimes.length} lượt sân (${firstHm}${lastHm ? ` → ${lastHm}` : ''}) • ${b2bSummary}`,
      });
      router.refresh();
    } catch (err) {
      setScheduleResult({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi khi xếp lịch.',
      });
    } finally {
      setScheduling(false);
    }
  };

  function bucketToEngine(list: OpMatch[], tourId: string): EngineMatch[] {
    return list.map((m) => toEngineMatch(m, tourId));
  }

  const scheduledMatches = matches
    .filter((m) => m.scheduled_time !== null)
    .sort((a, b) => (a.scheduled_time ?? '').localeCompare(b.scheduled_time ?? ''));

  return (
    <div className="space-y-6">
      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#0F3D2E]" />
              Xếp lịch thi đấu chống trùng sân & đội
            </CardTitle>
            <CardDescription>
              Tự động phân bổ sân trống sớm nhất, đảm bảo VĐV có thời gian nghỉ giữa 2 trận.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* 1. Giờ bắt đầu (Date + Time grid chống tràn iOS + Quick pills + +15p) */}
            <div className="space-y-2 min-w-0">
              <Label className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Giờ bắt đầu
              </Label>
              <div className="grid grid-cols-2 gap-2 w-full max-w-full min-w-0">
                <input
                  type="date"
                  aria-label="Ngày bắt đầu"
                  data-testid="schedule-date-input"
                  value={datePart}
                  onChange={(e) => setStartTimeLocal(`${e.target.value || startDate}T${timePart}`)}
                  className="w-full max-w-full min-w-0 box-border min-h-[46px] rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
                />
                <input
                  type="time"
                  aria-label="Giờ bắt đầu"
                  data-testid="schedule-time-input"
                  value={timePart}
                  onChange={(e) => setStartTimeLocal(`${datePart}T${e.target.value || '08:00'}`)}
                  className="w-full max-w-full min-w-0 box-border min-h-[46px] rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {['06:00', '07:30', '14:00', '17:30', '19:00'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setStartTimeLocal(`${datePart}T${preset}`)}
                    data-testid={`schedule-time-preset-${preset}`}
                    className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold tabular-nums transition-colors ${
                      timePart === preset
                        ? 'bg-[#0F3D2E] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => addMinutesToStartTime(15)}
                  data-testid="schedule-time-plus-15"
                  className="min-h-[44px] px-3 rounded-xl text-xs font-semibold tabular-nums bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
                >
                  +15p
                </button>
              </div>
            </div>

            {/* 2. Thời lượng TB (phút/trận) */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Thời lượng TB (phút/trận)
              </Label>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[12, 15, 20, 25, 30].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setAvgMinutes(mins)}
                      data-testid={`avg-minutes-pill-${mins}`}
                      className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold tabular-nums transition-colors ${
                        avgMinutes === mins
                          ? 'bg-[#0F3D2E] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {mins}p
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setAvgMinutes((v) => Math.max(5, v - 1))}
                    disabled={avgMinutes <= 5}
                    aria-label="Giảm thời lượng TB"
                    data-testid="avg-minutes-minus"
                    className="w-[38px] h-[38px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 disabled:opacity-40"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span
                    data-testid="avg-minutes-value"
                    className="min-w-[42px] text-center text-sm font-bold text-[#0F3D2E] tabular-nums"
                  >
                    {avgMinutes}p
                  </span>
                  <button
                    type="button"
                    onClick={() => setAvgMinutes((v) => Math.min(60, v + 1))}
                    disabled={avgMinutes >= 60}
                    aria-label="Tăng thời lượng TB"
                    data-testid="avg-minutes-plus"
                    className="w-[38px] h-[38px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 disabled:opacity-40"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* 3. Nghỉ tối thiểu (phút) */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Nghỉ tối thiểu (phút)
              </Label>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[0, 5, 10, 15, 20].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setBreakMinutes(mins)}
                      data-testid={`break-minutes-pill-${mins}`}
                      className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold tabular-nums transition-colors ${
                        breakMinutes === mins
                          ? 'bg-[#0F3D2E] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {mins === 0 ? '0p (Liên tục)' : `${mins}p`}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setBreakMinutes((v) => Math.max(0, v - 1))}
                    disabled={breakMinutes <= 0}
                    aria-label="Giảm nghỉ tối thiểu"
                    data-testid="break-minutes-minus"
                    className="w-[38px] h-[38px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 disabled:opacity-40"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span
                    data-testid="break-minutes-value"
                    className="min-w-[42px] text-center text-sm font-bold text-[#0F3D2E] tabular-nums"
                  >
                    {breakMinutes}p
                  </span>
                  <button
                    type="button"
                    onClick={() => setBreakMinutes((v) => Math.min(60, v + 1))}
                    disabled={breakMinutes >= 60}
                    aria-label="Tăng nghỉ tối thiểu"
                    data-testid="break-minutes-plus"
                    className="w-[38px] h-[38px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 disabled:opacity-40"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* 4. Full-width CTA, Unpaired Guard & Draft Schedule Reset */}
            <div className="space-y-2.5 pt-1">
              {unpairedPlayersCount > 0 && (
                <div
                  data-testid="unpaired-doubles-warning"
                  className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs sm:text-sm text-amber-950 space-y-2.5"
                >
                  <p className="font-medium leading-snug">
                    ⚠️ Hiện có <strong>{unpairedPlayersCount}</strong> VĐV lẻ chưa được ghép thành đội 2 người. Hãy bốc thăm ghép cặp trước để tạo lịch thi đấu theo đội.
                  </p>
                  {onGoToDraw && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={onGoToDraw}
                      data-testid="go-to-draw-btn"
                      className="min-h-[40px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-xs"
                    >
                      <Shuffle className="w-3.5 h-3.5 mr-1.5" />
                      🎲 Đi tới Bốc thăm ghép cặp
                    </Button>
                  )}
                </div>
              )}

              <Button
                type="button"
                onClick={() => void handleAutoSchedule()}
                disabled={scheduling || unpairedPlayersCount > 0}
                data-testid="auto-schedule-submit-btn"
                className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-sm disabled:opacity-45"
              >
                {scheduling && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
                Tự động xếp lịch ({pendingMatchesCount} trận chờ)
              </Button>

              {reoptimizableRoundRobinCount >= 2 && hasAssignedCourtsOrTimes !== undefined && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    void handleAutoSchedule({
                      reoptimizeOnlyUnplayed: true,
                      rngSeed: Date.now(),
                    })
                  }
                  disabled={scheduling || unpairedPlayersCount > 0}
                  data-testid="reoptimize-unplayed-schedule-btn"
                  className="w-full min-h-[44px] rounded-xl border-[#C9A227]/60 bg-amber-50/70 hover:bg-amber-100 text-[#0F3D2E] font-bold text-xs"
                >
                  <Sparkles className="w-3.5 h-3.5 mr-1.5 text-[#C9A227]" />
                  ✨ Tối ưu lại lịch chưa đấu ({reoptimizableRoundRobinCount} trận)
                </Button>
              )}

              {liveFairnessReport && (
                <div
                  data-testid="schedule-fairness-card"
                  className="rounded-2xl border border-[#0F3D2E]/20 bg-[#ECFDF5]/60 p-3 space-y-2"
                >
                  <p className="text-xs font-extrabold text-[#0F3D2E] flex items-center justify-between gap-2">
                    <span>📊 Chỉ số công bằng lịch đấu</span>
                    <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                      {liveFairnessReport.totalSlots} lượt sân
                    </span>
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl bg-white border border-emerald-100 px-2 py-2">
                      <p className="text-[10px] font-semibold text-slate-500">Đánh liền lượt</p>
                      <p className="text-xs font-extrabold text-[#0F3D2E] tabular-nums mt-0.5">
                        {liveFairnessReport.totalBackToBack === 0
                          ? '0 lần ✓'
                          : `${liveFairnessReport.totalBackToBack} lần (tối đa ${liveFairnessReport.maxBackToBackPerTeam}/đội)`}
                      </p>
                    </div>
                    <div className="rounded-xl bg-white border border-emerald-100 px-2 py-2">
                      <p className="text-[10px] font-semibold text-slate-500">Nghỉ tối đa</p>
                      <p className="text-xs font-extrabold text-[#0F3D2E] tabular-nums mt-0.5">
                        {liveFairnessReport.maxConsecutiveRestSlots} lượt
                      </p>
                    </div>
                    <div className="rounded-xl bg-white border border-emerald-100 px-2 py-2">
                      <p className="text-[10px] font-semibold text-slate-500">Chia sân</p>
                      <p className="text-xs font-extrabold text-[#0F3D2E] tabular-nums mt-0.5">
                        Đều (chênh ≤ {liveFairnessReport.courtSpreadMax})
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {hasAssignedCourtsOrTimes && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleClearCourtAssignments()}
                  disabled={clearingAssignments}
                  data-testid="clear-court-assignments-btn"
                  className="w-full min-h-[44px] rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold text-xs"
                >
                  {clearingAssignments ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                  ) : (
                    <Trash2 className="w-4 h-4 mr-1.5 text-slate-500" />
                  )}
                  Xóa phân sân &amp; Xếp lại
                </Button>
              )}

              {canDeleteDraftSchedule && !confirmDeleteDraft && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConfirmDeleteDraft(true)}
                  data-testid="delete-draft-schedule-btn"
                  className="w-full min-h-[44px] rounded-xl border-red-200 text-[#C81E3A] hover:bg-red-50 font-semibold text-xs"
                >
                  <Trash2 className="w-4 h-4 mr-1.5" />
                  Xóa lịch chưa đấu ({matches.length} trận)
                </Button>
              )}

              {canDeleteDraftSchedule && confirmDeleteDraft && (
                <div
                  data-testid="confirm-delete-draft-banner"
                  className="p-3 rounded-xl bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <span className="text-xs font-medium text-red-900">
                    Xóa toàn bộ <strong>{matches.length}</strong> trận chưa đấu để ghép cặp / xếp lịch lại?
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDraft(false)}
                      disabled={deletingDraft}
                      className="min-h-[34px] px-3 rounded-lg text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteDraftSchedule()}
                      disabled={deletingDraft}
                      data-testid="confirm-delete-draft-submit"
                      className="min-h-[34px] px-3 rounded-lg bg-[#C81E3A] text-white text-xs font-semibold hover:bg-[#a91830] inline-flex items-center gap-1"
                    >
                      {deletingDraft && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Xác nhận xóa</span>
                    </button>
                  </div>
                </div>
              )}

              {scheduleResult && (
                <div
                  data-testid="auto-schedule-result-banner"
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-medium border ${
                    scheduleResult.type === 'success'
                      ? 'bg-[#ECFDF5] border-emerald-200 text-[#0F3D2E]'
                      : scheduleResult.type === 'empty'
                        ? 'bg-[#FEF3C7] border-amber-200 text-[#92400E]'
                        : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {scheduleResult.text}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <CourtManagementPanel
        tournamentId={tournamentId}
        isAdmin={isAdmin}
        courts={courtsState}
        matches={matches}
        subMatches={teamSubMatches}
        teamMap={teamMap}
        onCourtsChanged={() => router.refresh()}
        onAutoScheduleOpenCourts={() => void handleAutoSchedule()}
        onOpenLivestream={(courtId) => setLivestreamCourtId(courtId)}
      />

      <MatchListSection
        title={`Lịch thi đấu (${matches.length} trận)`}
        matches={matches}
        teamMap={teamMap}
        courtMap={courtMap}
        courts={courtsState}
        categoryMap={new Map(categories.map((c) => [c.id, c.name]))}
        rosterByTeam={
          new Map(
            teams
              .filter((t) => t.members && t.members.length > 0)
              .map((t) => [t.id, t.members!.map((mb) => mb.name)]),
          )
        }
        teamMembersByTeam={
          new Map<string, MatchTeamMember[]>(
            teams
              .filter((t) => t.members && t.members.length > 0)
              .map((t) => [t.id, t.members!]),
          )
        }
        tournamentId={tournamentId}
        tournamentName={tournamentName}
        tournamentSlug={tournamentSlug}
        tournamentClubId={tournamentClubId}
        canShareToClub={true}
        scoringRulesByCategory={
          new Map(
            categories.map((c) => [
              c.id,
              parseScoringRules(c.scoring_rules as Record<string, unknown> | null | undefined),
            ]),
          )
        }
        onRulesUpdated={onCategoryRulesUpdated}
        isAdmin={isAdmin}
        emptyText="Chưa có trận nào được tạo."
      />

      <CourtLivestreamSheet
        court={
          activeLivestreamCourt
            ? {
                id: activeLivestreamCourt.id,
                name: activeLivestreamCourt.name,
                livestream_url: activeLivestreamCourt.livestream_url ?? null,
                livestream_platform: (activeLivestreamCourt.livestream_platform as LivestreamPlatform | null | undefined) ?? null,
              }
            : null
        }
        onClose={() => setLivestreamCourtId(null)}
        onSaved={(updated) => {
          setCourtsState((prev) =>
            prev.map((c) =>
              c.id === updated.court_id
                ? {
                    ...c,
                    livestream_url: updated.livestream_url,
                    livestream_platform: updated.livestream_platform,
                  }
                : c,
            ),
          );
          router.refresh();
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 3. Registrations Approval Panel                                     */
/* ------------------------------------------------------------------ */

interface ClubPickerCandidate {
  user_id: string | null;
  player_id: string | null;
  display_name: string;
  avatar_url: string | null;
  gender: string | null;
  is_club_member: boolean;
  is_ghost: boolean;
  already_in_event: boolean;
}

export function RegistrationsPanel({
  tournamentId,
  isAdmin,
  categories,
  registrations,
}: {
  tournamentId: string;
  isAdmin: boolean;
  categories: OpCategory[];
  registrations: OpRegistration[];
}) {
  const router = useRouter();
  const supabase = createClient();
  const [processingIds, setProcessingIds] = useState<Set<string>>(() => new Set());
  const [statusOverrides, setStatusOverrides] = useState<Record<string, 'approved' | 'rejected'>>({});
  const [partnerOverrides, setPartnerOverrides] = useState<
    Record<string, { partnerPlayerId: string; partnerName: string; linkedExisting: boolean }>
  >({});
  const [pvnaOverrides, setPvnaOverrides] = useState<
    Record<string, Partial<OpRegistration>>
  >({});
  const [pvnaFilter, setPvnaFilter] = useState<
    'all' | 'ok' | 'over_cap' | 'needs_check' | 'unverified'
  >('all');
  const [sortByPvna, setSortByPvna] = useState(false);
  const [pvnaScanning, setPvnaScanning] = useState(false);
  const [pvnaReviewReg, setPvnaReviewReg] = useState<OpRegistration | null>(null);
  const [notice, setNotice] = useState<{ type: 'error' | 'info' | 'success'; text: string } | null>(null);
  const [regTab, setRegTab] = useState<'pairs' | 'review'>('pairs');
  const [regSearch, setRegSearch] = useState('');
  const [regStatusFilter, setRegStatusFilter] = useState<RegistrationStatusFilter>('all');

  // Modal state for "Gắn vào VĐV có sẵn trong CLB"
  const [linkingReg, setLinkingReg] = useState<OpRegistration | null>(null);
  const [clubCandidates, setClubCandidates] = useState<ClubPickerCandidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [selectedCandidateKey, setSelectedCandidateKey] = useState<string>('');

  // Private payment bill preview modal state
  const [billPreview, setBillPreview] = useState<{
    teamLabel: string;
    url: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const handleOpenBillPreview = async (reg: OpRegistration, teamLabel: string) => {
    const raw = (reg.bill_image_url ?? '').trim();
    if (!raw) return;
    setBillPreview({ teamLabel, url: null, loading: true, error: null });
    try {
      if (raw.startsWith('private-financials:')) {
        const objectPath = raw.slice('private-financials:'.length);
        const { data, error } = await supabase.storage
          .from('private-financials')
          .createSignedUrl(objectPath, 300);
        if (error || !data?.signedUrl) {
          throw new Error(error?.message || 'Không lấy được link ảnh biên lai bảo mật.');
        }
        setBillPreview({ teamLabel, url: data.signedUrl, loading: false, error: null });
        return;
      }
      if (/^https?:\/\//i.test(raw)) {
        setBillPreview({
          teamLabel,
          url: resolveMediaUrl(raw) ?? raw,
          loading: false,
          error: null,
        });
        return;
      }
      const { data, error } = await supabase.storage
        .from('registration-bills')
        .createSignedUrl(raw, 300);
      if (!error && data?.signedUrl) {
        setBillPreview({ teamLabel, url: data.signedUrl, loading: false, error: null });
        return;
      }
      const resolved = resolveMediaUrl(raw);
      setBillPreview({
        teamLabel,
        url: resolved,
        loading: false,
        error: resolved ? null : 'Không thể mở ảnh biên lai.',
      });
    } catch (err) {
      setBillPreview({
        teamLabel,
        url: null,
        loading: false,
        error: err instanceof Error ? err.message : 'Lỗi tải ảnh biên lai.',
      });
    }
  };

  const catMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );

  const catObjMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );

  const mergedRegistrations = registrations.map((r) => {
    const pOv = partnerOverrides[r.id];
    const pvnaOv = pvnaOverrides[r.id];
    return {
      ...r,
      ...(pvnaOv ?? {}),
      status: (statusOverrides[r.id] ?? r.status) as OpRegistration['status'],
      partner_player_id: pOv ? pOv.partnerPlayerId : r.partner_player_id,
      partner_name: pOv ? pOv.partnerName : r.partner_name,
      partner_is_guest: pOv?.linkedExisting ? false : r.partner_is_guest,
    };
  });

  const activeNonMerged = mergedRegistrations.filter((r) => !r.merged_into_registration_id);
  const reviewRegs = activeNonMerged.filter(
    (r) =>
      r.blacklist_review_flag === 'waived' ||
      r.blacklist_review_flag === 'fuzzy_warning' ||
      Boolean(r.partner_disputed_at),
  );
  const pairRegs = activeNonMerged.filter((r) => !r.partner_disputed_at);
  const visibleRegs = regTab === 'review' ? reviewRegs : pairRegs;
  const filteredRegs = useMemo(() => {
    const base = filterTournamentRegistrations(visibleRegs, {
      search: regSearch,
      statusFilter: regStatusFilter,
      categoryMap: catMap,
      includePhone: isAdmin,
    });

    const byPvna = base.filter((r) => {
      if (pvnaFilter === 'all') return true;
      const flag = r.pvna_tier_flag ?? 'unverified';
      if (pvnaFilter === 'ok') return flag === 'ok' || flag === 'approved_exception';
      if (pvnaFilter === 'over_cap') return flag === 'over_cap';
      if (pvnaFilter === 'needs_check') {
        return flag === 'warn_near_cap' || flag === 'mismatch_name' || r.pvna_check_status === 'ambiguous';
      }
      if (pvnaFilter === 'unverified') {
        return !r.pvna_check_status || r.pvna_check_status === 'unchecked' || r.pvna_check_status === 'not_found' || flag === 'unverified';
      }
      return true;
    });

    if (!sortByPvna) return byPvna;
    return [...byPvna].sort((a, b) => {
      const ra = a.pvna_combined_rating ?? a.pvna_player_rating ?? -1;
      const rb = b.pvna_combined_rating ?? b.pvna_player_rating ?? -1;
      return rb - ra;
    });
  }, [visibleRegs, regSearch, regStatusFilter, catMap, isAdmin, pvnaFilter, sortByPvna]);

  const hasRegFilterActive =
    Boolean(regSearch.trim()) || regStatusFilter !== 'all' || pvnaFilter !== 'all';
  const clearRegFilters = () => {
    setRegSearch('');
    setRegStatusFilter('all');
    setPvnaFilter('all');
  };

  const handleBatchPvnaScan = async (forceRefresh = false) => {
    if (pvnaScanning || !isAdmin) return;
    setPvnaScanning(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/tournaments/${tournamentId}/registrations/pvna-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          forceRefresh,
          onlyUnchecked: !forceRefresh,
          limit: 20,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: 'error', text: `Quét PVNA thất bại: ${json.error || res.statusText}` });
        return;
      }
      if (Array.isArray(json.results) && json.results.length > 0) {
        setPvnaOverrides((prev) => {
          const next = { ...prev };
          for (const item of json.results) {
            next[item.registrationId] = {
              pvna_check_status: item.checkStatus,
              pvna_player_rating: item.playerRating,
              pvna_partner_rating: item.partnerRating,
              pvna_combined_rating: item.combinedRating,
              pvna_code: item.pvnaCode,
              pvna_partner_code: item.partnerPvnaCode,
              pvna_profile_url: item.pvnaProfileUrl,
              pvna_partner_profile_url: item.partnerPvnaProfileUrl,
              pvna_display_name: item.pvnaDisplayName,
              pvna_partner_display_name: item.partnerPvnaDisplayName,
              pvna_tier_flag: item.tierFlag,
              pvna_flag_note: item.flagNote,
              pvna_checked_at: item.checkedAt,
              assigned_skill_tier: item.assignedSkillTier,
            };
          }
          return next;
        });
      }
      setNotice({
        type: 'success',
        text:
          json.checkedCount > 0
            ? `Đã quét PVNA ${json.checkedCount} đơn (Cache: ${json.cacheHits}): ${json.okCount} đạt trình · ${json.overCapCount} vượt trần · ${json.warnCount} cần kiểm tra · ${json.unverifiedCount} chưa có PVNA.`
            : 'Tất cả đơn đăng ký đã được kiểm tra PVNA. Bấm "Quét lại" nếu muốn cập nhật mới từ PVNA.',
      });
      router.refresh();
    } catch {
      setNotice({ type: 'error', text: 'Lỗi kết nối khi quét điểm PVNA.' });
    } finally {
      setPvnaScanning(false);
    }
  };

  const setItemProcessing = (id: string, busy: boolean) => {
    setProcessingIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleOpenLinkClubModal = async (reg: OpRegistration) => {
    if (!reg.category_id) return;
    setNotice(null);
    setLinkingReg(reg);
    setCandidateSearch('');
    setSelectedCandidateKey('');
    setLoadingCandidates(true);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('list_club_members_for_event_picker', {
      p_event_id: reg.category_id,
    });

    setLoadingCandidates(false);
    if (error) {
      setNotice({ type: 'error', text: `Không thể tải danh bạ CLB: ${error.message}` });
      setLinkingReg(null);
      return;
    }

    const payload = (data ?? {}) as { members?: ClubPickerCandidate[] };
    const members = (payload.members ?? []).filter(
      (m) => !(reg.player_id && m.player_id && m.player_id === reg.player_id),
    );
    setClubCandidates(members);

    // Preselect best fuzzy match that is not already in the event
    const guestLabel = reg.preferred_partner_name || reg.partner_name || '';
    const autoMatch = members.find(
      (m) => !m.already_in_event && isFuzzyVietnameseNameMatch(guestLabel, m.display_name),
    );
    if (autoMatch) {
      setSelectedCandidateKey(autoMatch.player_id ?? `user:${autoMatch.user_id}`);
    }
  };

  const filteredCandidates = useMemo(() => {
    if (!linkingReg) return [];
    const guestLabel = linkingReg.preferred_partner_name || linkingReg.partner_name || '';
    const q = normalizeVnNameForFuzzyMatch(candidateSearch);

    return clubCandidates
      .filter((m) => {
        if (!q) return true;
        return normalizeVnNameForFuzzyMatch(m.display_name).includes(q);
      })
      .map((m) => ({
        member: m,
        isFuzzySuggested: Boolean(
          guestLabel && isFuzzyVietnameseNameMatch(guestLabel, m.display_name),
        ),
      }))
      .sort((a, b) => {
        if (a.member.already_in_event !== b.member.already_in_event) {
          return a.member.already_in_event ? 1 : -1;
        }
        if (a.isFuzzySuggested !== b.isFuzzySuggested) {
          return a.isFuzzySuggested ? -1 : 1;
        }
        return a.member.display_name.localeCompare(b.member.display_name, 'vi');
      });
  }, [linkingReg, clubCandidates, candidateSearch]);

  const handleApprove = async (
    reg: OpRegistration,
    linkTarget?: { playerId: string | null; userId: string | null; displayName: string },
  ) => {
    if (!reg.category_id || processingIds.has(reg.id)) return;
    if (reg.pvna_tier_flag === 'over_cap') {
      setNotice({
        type: 'info',
        text: 'Đơn này đang gắn cờ Vượt trần PVNA. Vui lòng xem chi tiết và bấm "Duyệt đặc cách vượt trần" (kèm lý do) trước khi duyệt đội.',
      });
      setPvnaReviewReg(reg);
      return;
    }
    setNotice(null);
    setItemProcessing(reg.id, true);

    try {
      const { data, error } = await supabase.rpc('approve_registration', {
        p_registration_id: reg.id,
        p_existing_partner_player_id: linkTarget?.playerId ?? null,
        p_existing_partner_user_id: linkTarget?.userId ?? null,
      });

      if (error) {
        setNotice({ type: 'error', text: `Không thể duyệt đơn: ${error.message}` });
        return;
      }

      const res = (data ?? {}) as {
        status?: string;
        code?: string;
        message?: string;
        partner_player_id?: string | null;
        created_ghost_player_id?: string | null;
        linked_existing_club_player?: boolean;
        team_name?: string;
      };

      if (res.code === 'PLAYER_ALREADY_IN_EVENT') {
        setNotice({
          type: 'info',
          text: 'VĐV này đã có trong danh sách thi đấu.',
        });
        return;
      }

      if (res.status === 'error') {
        setNotice({
          type: 'error',
          text: res.message || `Không thể duyệt đơn (${res.code ?? 'ERROR'}).`,
        });
        return;
      }

      const resolvedPartnerName =
        linkTarget?.displayName || reg.preferred_partner_name || reg.partner_name || '';

      setStatusOverrides((prev) => ({ ...prev, [reg.id]: 'approved' }));
      if (res.partner_player_id) {
        setPartnerOverrides((prev) => ({
          ...prev,
          [reg.id]: {
            partnerPlayerId: res.partner_player_id as string,
            partnerName: resolvedPartnerName,
            linkedExisting: Boolean(res.linked_existing_club_player),
          },
        }));
      }
      setLinkingReg(null);

      const isSquad =
        Boolean(reg.squad_payload && typeof reg.squad_payload === 'object') ||
        reg.fee_payment_scope === 'team_combined';
      const squadLabel =
        (reg.squad_payload as OpSquadPayload | null)?.team_name ||
        res.team_name ||
        reg.player_name;

      setNotice({
        type: 'success',
        text:
          res.status === 'already_approved'
            ? 'Đơn này đã được duyệt trước đó.'
            : isSquad
              ? `Đã duyệt đội ${squadLabel} (4 VĐV) vào danh sách thi đấu chính thức!`
              : res.created_ghost_player_id
                ? `Đã duyệt, tự tạo hồ sơ Ghost Player cho ${resolvedPartnerName} và thêm đội ${res.team_name ?? ''} vào giải!`
                : res.linked_existing_club_player
                  ? `Đã gắn đồng đội vào hồ sơ CLB ${resolvedPartnerName} và duyệt đội vào giải!`
                  : `Đã duyệt & thêm ${reg.player_name}${resolvedPartnerName ? ` - ${resolvedPartnerName}` : ''} vào giải.`,
      });
      router.refresh();
    } finally {
      setItemProcessing(reg.id, false);
    }
  };

  const handleReject = async (regId: string) => {
    if (processingIds.has(regId)) return;
    setNotice(null);
    setItemProcessing(regId, true);
    try {
      await supabase
        .from('registrations')
        .update({ status: 'rejected' } as never)
        .eq('id', regId);
      setStatusOverrides((prev) => ({ ...prev, [regId]: 'rejected' }));
      router.refresh();
    } finally {
      setItemProcessing(regId, false);
    }
  };

  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle className="text-base flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-[#0F3D2E]" />
          Đơn đăng ký công khai ({activeNonMerged.length})
        </CardTitle>
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'pairs' as const, label: `Danh sách cặp đăng ký (${pairRegs.length})` },
            { id: 'review' as const, label: `Cần kiểm tra (${reviewRegs.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setRegTab(t.id)}
              data-testid={`registration-subtab-${t.id}`}
              className={`min-h-[36px] px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                regTab === t.id
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {visibleRegs.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                value={regSearch}
                onChange={(e) => setRegSearch(e.target.value)}
                placeholder={
                  isAdmin
                    ? 'Tìm tên VĐV, đồng đội, nội dung hoặc SĐT...'
                    : 'Tìm tên VĐV, đồng đội hoặc nội dung...'
                }
                data-testid="registration-search-input"
                className="w-full min-h-[42px] pl-9 pr-10 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
              />
              {regSearch.length > 0 && (
                <button
                  type="button"
                  onClick={() => setRegSearch('')}
                  aria-label="Xóa từ khóa tìm kiếm đăng ký"
                  data-testid="clear-registration-search-btn"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap -mx-1 px-1 pb-0.5">
              {(
                [
                  { key: 'all', label: 'Tất cả' },
                  { key: 'pending', label: 'Chờ duyệt' },
                  { key: 'approved', label: 'Đã duyệt' },
                  { key: 'rejected', label: 'Từ chối' },
                ] as const
              ).map((st) => (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setRegStatusFilter(st.key)}
                  data-testid={`registration-status-filter-${st.key}`}
                  className={`min-h-[32px] px-3 rounded-full text-xs font-semibold transition-colors shrink-0 ${
                    regStatusFilter === st.key
                      ? 'bg-[#0F3D2E] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            {isAdmin && (
              <div className="pt-1.5 border-t border-slate-100 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={pvnaScanning}
                    onClick={() => void handleBatchPvnaScan(false)}
                    data-testid="batch-pvna-scan-btn"
                    className="min-h-[40px] px-3 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 transition"
                  >
                    {pvnaScanning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5 text-[#C9A227]" />
                    )}
                    {pvnaScanning ? 'Đang quét PVNA...' : 'Quét PVNA tự động'}
                  </button>
                  <button
                    type="button"
                    disabled={pvnaScanning}
                    onClick={() => void handleBatchPvnaScan(true)}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Quét lại
                  </button>
                  <button
                    type="button"
                    onClick={() => setSortByPvna((v) => !v)}
                    className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold transition ${
                      sortByPvna
                        ? 'border-[#C9A227] bg-amber-50 text-[#0F3D2E]'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {sortByPvna ? 'Đang xếp điểm PVNA ↓' : 'Xếp điểm PVNA ↓'}
                  </button>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap -mx-1 px-1 pb-0.5">
                  {(
                    [
                      { key: 'all', label: 'PVNA: Tất cả' },
                      { key: 'ok', label: '🟢 Đạt trình' },
                      { key: 'over_cap', label: '🔴 Vượt trần' },
                      { key: 'needs_check', label: '🟡 Cần kiểm tra' },
                      { key: 'unverified', label: '⚪ Chưa có PVNA' },
                    ] as const
                  ).map((pf) => (
                    <button
                      key={pf.key}
                      type="button"
                      onClick={() => setPvnaFilter(pf.key)}
                      data-testid={`pvna-filter-${pf.key}`}
                      className={`min-h-[32px] px-2.5 rounded-full text-[11px] font-bold transition-colors shrink-0 ${
                        pvnaFilter === pf.key
                          ? 'bg-[#165B43] text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {pf.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {notice && (
          <div
            data-testid="registration-approval-notice"
            className={`px-3 py-2.5 rounded-xl text-xs font-medium border ${
              notice.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : notice.type === 'info'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
            }`}
          >
            {notice.text}
          </div>
        )}
        <SectionListErrorBoundary
          resetKey={`${regTab}|${regSearch}|${regStatusFilter}`}
          message="Không thể hiển thị danh sách đăng ký với bộ lọc hiện tại."
          onResetFilters={clearRegFilters}
        >
        {filteredRegs.length === 0 ? (
          <div
            data-testid="registration-filter-empty-state"
            className="py-8 px-4 text-center space-y-3 rounded-2xl border border-dashed border-slate-200 bg-slate-50/50"
          >
            <p className="text-sm font-medium text-slate-600">
              {visibleRegs.length === 0
                ? 'Không có đơn đăng ký nào trong mục này.'
                : 'Không tìm thấy đơn đăng ký nào khớp bộ lọc'}
            </p>
            {visibleRegs.length > 0 && hasRegFilterActive && (
              <button
                type="button"
                onClick={clearRegFilters}
                data-testid="clear-registration-filters-btn"
                className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-[#0F3D2E] shadow-2xs transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Xóa bộ lọc</span>
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {filteredRegs.map((r) => {
              const squadObj =
                r.squad_payload && typeof r.squad_payload === 'object'
                  ? (r.squad_payload as OpSquadPayload)
                  : null;
              const isSquadReg = Boolean(squadObj) || r.fee_payment_scope === 'team_combined';
              const squadMembers = Array.isArray(squadObj?.members) ? squadObj!.members! : [];
              const squadTeamName = (squadObj?.team_name ?? '').trim();
              const squadDressNote = (squadObj?.dress_code_note ?? '').trim();
              const squadFeeAmount =
                typeof squadObj?.fee_amount === 'number' ? squadObj.fee_amount : null;

              const isGuestUnlinked = Boolean(
                !isSquadReg && r.partner_is_guest && !r.partner_player_id,
              );
              const isGuestApprovedGhost = Boolean(
                !isSquadReg && r.partner_is_guest && r.partner_player_id,
              );
              const guestDisplayName = r.preferred_partner_name || r.partner_name;
              const guestGenderLabel = formatPartnerGenderVi(r.preferred_partner_gender);
              const guestSkillLabel = formatGuestSkillLevelVi(r.preferred_partner_skill_level);
              const primaryLabel = isSquadReg
                ? squadTeamName || r.player_name || 'Đội Team Battle'
                : `${r.player_name ?? 'VĐV'}${guestDisplayName ? ` & ${guestDisplayName}` : ''}`;

              return (
                <div
                  key={r.id}
                  data-testid={`registration-row-${r.id}`}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-sm"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-gray-900">
                        {isSquadReg ? `⚔️ ${primaryLabel}` : primaryLabel}
                      </span>
                      <Badge
                        variant={
                          r.status === 'approved'
                            ? 'success'
                            : r.status === 'rejected'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {r.status === 'approved'
                          ? 'Đã duyệt'
                          : r.status === 'rejected'
                            ? 'Từ chối'
                            : 'Chờ duyệt'}
                      </Badge>
                      {isSquadReg && (
                        <span
                          data-testid={`squad-badge-${r.id}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/25 text-[#0F3D2E] text-[11px] font-bold"
                        >
                          <Swords className="w-3 h-3" />
                          Đội {squadObj?.roster_size ?? (squadMembers.length || 4)} VĐV
                          {squadFeeAmount
                            ? ` • ${squadFeeAmount.toLocaleString('vi-VN')}đ`
                            : ''}
                        </span>
                      )}
                      {isGuestUnlinked && (
                        <span
                          data-testid={`guest-partner-badge-${r.id}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-[#C9A227]/60 text-amber-950 text-[11px] font-bold"
                        >
                          <UserPlus className="w-3 h-3 text-[#0F3D2E]" />
                          Khách mới (Chưa có app)
                        </span>
                      )}
                      {isGuestApprovedGhost && (
                        <span
                          data-testid={`ghost-created-badge-${r.id}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 border border-emerald-200 text-[#0F3D2E] text-[11px] font-bold"
                        >
                          Ghost Player (Chưa có app)
                        </span>
                      )}
                      {r.blacklist_review_flag === 'fuzzy_warning' && (
                        <span
                          data-testid={`fuzzy-blacklist-badge-${r.id}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#C81E3A] text-white text-[11px] font-bold"
                        >
                          <AlertTriangle className="w-3 h-3" />
                          Nghi trùng Blacklist Top 3
                        </span>
                      )}
                      {r.blacklist_review_flag === 'waived' && (
                        <Badge variant="success">✓ Đã miễn trừ</Badge>
                      )}
                      {r.partner_disputed_at && (
                        <Badge variant="danger">
                          ⚠️ Partner báo tách cặp
                        </Badge>
                      )}
                    </div>

                    <p className="text-xs text-gray-500">
                      Nội dung: {catMap.get(r.category_id ?? '') ?? 'Chưa chọn'}
                      {isAdmin && r.phone ? (
                        <>
                          {' • '}
                          <a
                            href={`tel:${r.phone}`}
                            className="font-semibold text-amber-800 hover:underline"
                            title="Số điện thoại bảo mật (chỉ BTC Giải nhìn thấy)"
                          >
                            SĐT Đội trưởng/VĐV: {r.phone}
                          </a>
                        </>
                      ) : null}
                      {r.notes && !isSquadReg ? ` • Ghi chú: ${r.notes}` : ''}
                    </p>

                    {/* Chi tiết đội hình 4 VĐV Team Battle */}
                    {isSquadReg && (
                      <div
                        data-testid={`squad-details-${r.id}`}
                        className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2 text-xs"
                      >
                        {squadMembers.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {squadMembers.map((mb, idx) => {
                              const isCapt = mb.role === 'captain' || idx === 0;
                              const isFemale = mb.gender === 'female';
                              return (
                                <span
                                  key={`${r.id}-sq-${idx}`}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 font-semibold text-slate-800"
                                >
                                  {isCapt && <Crown className="w-3 h-3 text-[#C9A227]" />}
                                  <span>{mb.name || `VĐV ${idx + 1}`}</span>
                                  <span
                                    className={`text-[10.5px] font-bold ${
                                      isFemale ? 'text-[#C81E3A]' : 'text-[#0F3D2E]'
                                    }`}
                                  >
                                    {isFemale ? '♀ Nữ' : '♂ Nam'}
                                  </span>
                                  {mb.is_ghost && (
                                    <span className="text-[10px] font-normal text-slate-400">
                                      (Ghost)
                                    </span>
                                  )}
                                </span>
                              );
                            })}
                          </div>
                        )}
                        {(squadDressNote || r.notes) && (
                          <p className="text-[11.5px] font-medium text-amber-900">
                            🎄 Trang phục / Phụ kiện Noel:{' '}
                            <strong>{squadDressNote || r.notes}</strong>
                          </p>
                        )}
                      </div>
                    )}

                    {/* Nút xem ảnh bill chuyển khoản cho BTC */}
                    {isAdmin && r.bill_image_url && (
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() => void handleOpenBillPreview(r, primaryLabel)}
                          data-testid={`view-reg-bill-${r.id}`}
                          className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-xl border border-[#C9A227]/55 bg-[#FFFDF7] hover:bg-amber-50 text-xs font-bold text-[#0F3D2E] transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5 text-[#C9A227]" />
                          <span>🧾 Xem ảnh bill chuyển khoản</span>
                        </button>
                      </div>
                    )}

                    {/* Inline PVNA Rating & Tiering Badge */}
                    {isAdmin && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {(() => {
                          const flag = r.pvna_tier_flag ?? 'unverified';
                          const flagStyle =
                            flag === 'over_cap'
                              ? 'bg-rose-50 border-[#C81E3A]/40 text-[#C81E3A]'
                              : flag === 'warn_near_cap' || flag === 'mismatch_name'
                                ? 'bg-amber-50 border-[#C9A227]/60 text-amber-900'
                                : flag === 'ok' || flag === 'approved_exception'
                                  ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
                                  : 'bg-slate-50 border-slate-200 text-slate-600';
                          const flagLabel =
                            flag === 'over_cap'
                              ? '🔴 Vượt trần PVNA'
                              : flag === 'warn_near_cap'
                                ? '🟡 Sát trần PVNA'
                                : flag === 'mismatch_name'
                                  ? '🟡 Khác tên PVNA'
                                  : flag === 'approved_exception'
                                    ? '✓ Đặc cách PVNA'
                                    : flag === 'ok'
                                      ? '🟢 Đạt trình PVNA'
                                      : '⚪ Chưa có PVNA';
                          const hasAnyRating =
                            r.pvna_player_rating !== null && r.pvna_player_rating !== undefined;
                          const hasPartnerRating =
                            r.pvna_partner_rating !== null && r.pvna_partner_rating !== undefined;
                          return (
                            <>
                              <span
                                data-testid={`pvna-badge-${r.id}`}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-bold tabular-nums ${flagStyle}`}
                              >
                                {flagLabel}
                                {hasAnyRating && (
                                  <span>
                                    · {Number(r.pvna_player_rating).toFixed(2)}
                                    {hasPartnerRating
                                      ? ` + ${Number(r.pvna_partner_rating).toFixed(2)}`
                                      : ''}
                                    {r.pvna_combined_rating !== null &&
                                    r.pvna_combined_rating !== undefined &&
                                    hasPartnerRating
                                      ? ` = ${Number(r.pvna_combined_rating).toFixed(2)}`
                                      : ''}
                                  </span>
                                )}
                              </span>
                              {r.assigned_skill_tier && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#0F3D2E]/10 text-[#0F3D2E] text-[11px] font-bold">
                                  Trình {r.assigned_skill_tier}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => setPvnaReviewReg(r)}
                                data-testid={`open-pvna-review-${r.id}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[#0F3D2E]/25 bg-white hover:bg-emerald-50 text-[#0F3D2E] text-[11px] font-bold transition"
                              >
                                Đối chiếu PVNA
                              </button>
                            </>
                          );
                        })()}
                      </div>
                    )}

                    {/* Chi tiết đồng đội chưa có app PickGo */}
                    {r.partner_is_guest && guestDisplayName && (
                      <div
                        data-testid={`guest-partner-details-${r.id}`}
                        className="px-2.5 py-2 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs text-slate-700 flex flex-wrap items-center gap-x-2.5 gap-y-1"
                      >
                        <span>
                          Đồng đội khách: <strong className="text-[#0F3D2E]">{guestDisplayName}</strong>
                        </span>
                        {guestGenderLabel && (
                          <span className="px-1.5 py-0.5 rounded-md bg-white border border-slate-200 font-semibold text-slate-700">
                            {guestGenderLabel}
                          </span>
                        )}
                        {guestSkillLabel && (
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-100/80 text-[#0F3D2E] font-semibold">
                            {guestSkillLabel}
                          </span>
                        )}
                        {isAdmin && r.preferred_partner_phone && (
                          <a
                            href={`tel:${r.preferred_partner_phone}`}
                            className="font-semibold text-amber-900 hover:underline"
                          >
                            SĐT ĐĐ: {r.preferred_partner_phone}
                          </a>
                        )}
                      </div>
                    )}

                    {/* Cảnh báo đỏ khi dính fuzzy_warning Blacklist */}
                    {r.blacklist_review_flag === 'fuzzy_warning' && (
                      <div
                        data-testid={`fuzzy-blacklist-alert-${r.id}`}
                        className="px-2.5 py-2 rounded-xl bg-red-50 border border-[#C81E3A]/30 text-xs text-[#C81E3A]"
                      >
                        <strong>Cảnh báo Blacklist:</strong> Tên đồng đội khách gần trùng với VĐV
                        nằm trong danh sách Blacklist Top 3 cùng người đăng ký. Vui lòng đối chiếu
                        hoặc gắn vào hồ sơ CLB trước khi duyệt.
                      </div>
                    )}
                  </div>

                  {isAdmin && r.status === 'pending' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        disabled={processingIds.has(r.id)}
                        onClick={() => handleApprove(r)}
                        data-testid={`approve-reg-${r.id}`}
                        className="min-h-[40px] bg-[#0F3D2E] hover:bg-[#165B43] text-white"
                      >
                        {processingIds.has(r.id) ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        {processingIds.has(r.id)
                          ? 'Đang duyệt...'
                          : isSquadReg
                            ? 'Duyệt đội (4 VĐV)'
                            : isGuestUnlinked
                              ? 'Duyệt & Tạo Ghost Player'
                              : 'Duyệt & Thêm đội'}
                      </Button>

                      {isGuestUnlinked && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={processingIds.has(r.id)}
                          onClick={() => handleOpenLinkClubModal(r)}
                          data-testid={`link-club-partner-btn-${r.id}`}
                          className="min-h-[40px] border-[#0F3D2E]/30 text-[#0F3D2E] hover:bg-emerald-50"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          Gắn vào VĐV CLB
                        </Button>
                      )}

                      <Button
                        size="sm"
                        variant="outline"
                        disabled={processingIds.has(r.id)}
                        onClick={() => handleReject(r.id)}
                        className="min-h-[40px]"
                      >
                        <X className="w-3.5 h-3.5" />
                        Từ chối
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        </SectionListErrorBoundary>

        {/* Modal gắn đồng đội khách vào hồ sơ VĐV có sẵn trong CLB */}
        {linkingReg && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Gắn đồng đội vào VĐV có sẵn trong CLB"
            data-testid="link-club-partner-modal"
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-2xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl border border-slate-200 overflow-hidden max-h-[85vh] flex flex-col">
              <div className="px-4 py-3.5 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-[#C9A227] uppercase tracking-wider">
                    Chống trùng hồ sơ CLB
                  </p>
                  <h3 className="text-sm sm:text-base font-bold truncate">
                    Gắn đồng đội cho {linkingReg.player_name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setLinkingReg(null)}
                  aria-label="Đóng"
                  className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3 overflow-y-auto flex-1">
                <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-slate-800">
                  Tên khách khai báo:{' '}
                  <strong className="text-[#0F3D2E]">
                    {linkingReg.preferred_partner_name || linkingReg.partner_name}
                  </strong>
                  {linkingReg.preferred_partner_gender
                    ? ` (${linkingReg.preferred_partner_gender === 'female' ? 'Nữ' : 'Nam'})`
                    : ''}
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={candidateSearch}
                    onChange={(e) => setCandidateSearch(e.target.value)}
                    placeholder="Tìm nhanh VĐV trong danh bạ CLB..."
                    className="pl-9 min-h-[44px] text-base"
                  />
                </div>

                {loadingCandidates ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
                    <span>Đang tải danh bạ CLB...</span>
                  </div>
                ) : filteredCandidates.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-500">
                    Không tìm thấy VĐV phù hợp trong danh bạ CLB. Bạn có thể đóng hộp thoại và bấm{' '}
                    <strong>Duyệt & Tạo Ghost Player</strong>.
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {filteredCandidates.map(({ member, isFuzzySuggested }) => {
                      const key = member.player_id ?? `user:${member.user_id}`;
                      const isChosen = selectedCandidateKey === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          disabled={member.already_in_event}
                          onClick={() => setSelectedCandidateKey(key)}
                          className={`w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left text-xs sm:text-sm transition-colors ${
                            member.already_in_event
                              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                              : isChosen
                                ? 'bg-emerald-50 text-[#0F3D2E] font-bold'
                                : 'bg-white hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0 truncate">
                            <span>{member.display_name}</span>
                            {member.gender === 'male'
                              ? ' · Nam'
                              : member.gender === 'female'
                                ? ' · Nữ'
                                : ''}
                            {member.is_ghost && (
                              <span className="ml-1.5 text-[10px] text-slate-500">(Ghost)</span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {member.already_in_event ? (
                              <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[10px] font-semibold">
                                Đã có đội
                              </span>
                            ) : isFuzzySuggested ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                                Gợi ý trùng tên
                              </span>
                            ) : null}
                            {isChosen && !member.already_in_event && (
                              <Check className="w-4 h-4 text-[#0F3D2E]" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setLinkingReg(null)}
                  className="min-h-[44px]"
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  data-testid="confirm-link-club-partner-btn"
                  disabled={!selectedCandidateKey || processingIds.has(linkingReg.id)}
                  onClick={() => {
                    const picked = clubCandidates.find(
                      (c) => (c.player_id ?? `user:${c.user_id}`) === selectedCandidateKey,
                    );
                    if (!picked) return;
                    void handleApprove(linkingReg, {
                      playerId: picked.player_id,
                      userId: picked.user_id,
                      displayName: picked.display_name,
                    });
                  }}
                  className="min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] text-white"
                >
                  {processingIds.has(linkingReg.id) && (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  )}
                  Gắn hồ sơ & Duyệt đội
                </Button>
              </div>
            </div>
          </div>
        )}
        {/* Modal Đối chiếu & Phân trình PVNA (Lazy-loaded) */}
        {pvnaReviewReg && (
          <PvnaReviewSheet
            tournamentId={tournamentId}
            registration={pvnaReviewReg}
            isDoubles={
              (catObjMap.get(pvnaReviewReg.category_id ?? '')?.type ?? 'doubles') !== 'singles' ||
              Boolean(pvnaReviewReg.partner_name)
            }
            maxIndividualRating={
              (() => {
                const raw = catObjMap.get(pvnaReviewReg.category_id ?? '')?.pvna_rules as
                  | { max_individual_rating?: number | null }
                  | undefined;
                return raw?.max_individual_rating ?? null;
              })()
            }
            maxPairRating={
              (() => {
                const raw = catObjMap.get(pvnaReviewReg.category_id ?? '')?.pvna_rules as
                  | { max_pair_rating?: number | null }
                  | undefined;
                return raw?.max_pair_rating ?? null;
              })()
            }
            onClose={() => setPvnaReviewReg(null)}
            onUpdated={(updated) => {
              setPvnaOverrides((prev) => ({
                ...prev,
                [updated.id]: {
                  ...(prev[updated.id] ?? {}),
                  ...updated,
                },
              }));
              router.refresh();
            }}
          />
        )}

        {/* Modal xem ảnh biên lai chuyển khoản (Private Financials / Registration Bills) */}
        {billPreview && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Ảnh biên lai chuyển khoản"
            data-testid="registration-bill-preview-modal"
            onClick={() => setBillPreview(null)}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-2xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
            >
              <div className="px-4 py-3 bg-[#0F3D2E] text-white flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-[#FDE68A] uppercase">
                    Biên lai đóng lệ phí
                  </p>
                  <p className="text-sm font-bold truncate">{billPreview.teamLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setBillPreview(null)}
                  aria-label="Đóng"
                  className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 flex flex-col items-center justify-center min-h-[240px] bg-slate-50">
                {billPreview.loading ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
                    <span>Đang tạo đường dẫn bảo mật...</span>
                  </div>
                ) : billPreview.error ? (
                  <p className="text-xs font-medium text-[#C81E3A] text-center">
                    {billPreview.error}
                  </p>
                ) : billPreview.url ? (
                  <div className="space-y-3 w-full flex flex-col items-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={billPreview.url}
                      alt={`Bill ${billPreview.teamLabel}`}
                      className="max-h-[65dvh] w-auto rounded-xl border border-slate-200 object-contain bg-white"
                    />
                    <a
                      href={billPreview.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#0F3D2E] hover:underline"
                    >
                      <span>Mở ảnh kích thước gốc</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* 4. Referee Tokens Panel                                             */
/* ------------------------------------------------------------------ */
/*  Referee Tokens & Multi-Court Assignment Panel                      */
/* ------------------------------------------------------------------ */

export interface RefereeCourtAssignmentRow {
  id: string;
  referee_session_id: string;
  court_id: string;
  assigned_at?: string | null;
}

export function RefereeTokensPanel({
  tournamentId,
  tokens,
  courts = [],
  assignments = [],
}: {
  tournamentId: string;
  tokens: OpRefereeToken[];
  courts?: Array<{ id: string; name: string; is_active?: boolean; status?: string | null }>;
  assignments?: RefereeCourtAssignmentRow[];
}) {
  const router = useRouter();
  const supabase = createClient();

  const [label, setLabel] = useState('Trọng tài Sân 1');
  const [createCourtIds, setCreateCourtIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [assignmentsState, setAssignmentsState] = useState<RefereeCourtAssignmentRow[]>(assignments);
  const [opNotice, setOpNotice] = useState<string | null>(null);
  const [opError, setOpError] = useState<string | null>(null);

  // Edit / Reassign modal state
  const [editingToken, setEditingToken] = useState<OpRefereeToken | null>(null);
  const [draftCourtIds, setDraftCourtIds] = useState<string[]>([]);
  const [draftReason, setDraftReason] = useState('');
  const [savingAssign, setSavingAssign] = useState(false);

  // Quick merge modal state
  const [mergeSource, setMergeSource] = useState<OpRefereeToken | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [merging, setMerging] = useState(false);

  useEffect(() => {
    setAssignmentsState(assignments);
  }, [assignments]);

  const operationalCourts = useMemo(
    () =>
      courts.filter(
        (c) => c.is_active !== false && c.status !== 'maintenance' && c.status !== 'disabled',
      ),
    [courts],
  );

  const courtNameMap = useMemo(
    () => new Map(courts.map((c) => [c.id, c.name])),
    [courts],
  );

  const courtIdsBySession = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const row of assignmentsState) {
      const list = map.get(row.referee_session_id) ?? [];
      if (!list.includes(row.court_id)) list.push(row.court_id);
      map.set(row.referee_session_id, list);
    }
    return map;
  }, [assignmentsState]);

  const toggleCreateCourt = (courtId: string) => {
    setCreateCourtIds((prev) =>
      prev.includes(courtId) ? prev.filter((id) => id !== courtId) : [...prev, courtId],
    );
  };

  const toggleDraftCourt = (courtId: string) => {
    setDraftCourtIds((prev) =>
      prev.includes(courtId) ? prev.filter((id) => id !== courtId) : [...prev, courtId],
    );
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setOpError(null);
    setOpNotice(null);
    const { data: created, error: createErr } = await supabase
      .from('referee_tokens')
      .insert({
        tournament_id: tournamentId,
        label: label.trim() || 'Trọng tài',
        court_id: createCourtIds[0] ?? null,
      })
      .select('id')
      .single();

    if (createErr) {
      setOpError(createErr.message);
      setCreating(false);
      return;
    }

    if (created?.id && createCourtIds.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: rpcErr } = await (supabase as any).rpc('reassign_referee_courts', {
        p_tournament_id: tournamentId,
        p_referee_session_id: created.id,
        p_court_ids: createCourtIds,
        p_reason: 'Phân sân khi tạo mã trọng tài',
      });
      if (rpcErr) {
        setOpError(rpcErr.message);
      } else {
        setAssignmentsState((prev) => [
          ...prev,
          ...createCourtIds.map((cid) => ({
            id: `local-${created.id}-${cid}`,
            referee_session_id: created.id,
            court_id: cid,
          })),
        ]);
      }
    }

    setCreateCourtIds([]);
    setCreating(false);
    setOpNotice('Đã tạo mã trọng tài mới.');
    router.refresh();
  };

  const openReassignSheet = (tok: OpRefereeToken) => {
    const current = courtIdsBySession.get(tok.id) ?? [];
    setEditingToken(tok);
    setDraftCourtIds(current);
    setDraftReason('');
    setOpError(null);
  };

  const handleSaveReassign = async () => {
    if (!editingToken) return;
    setSavingAssign(true);
    setOpError(null);
    setOpNotice(null);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('reassign_referee_courts', {
      p_tournament_id: tournamentId,
      p_referee_session_id: editingToken.id,
      p_court_ids: draftCourtIds,
      p_reason: draftReason.trim() || null,
    });

    setSavingAssign(false);
    if (error) {
      setOpError(error.message || 'Không thể cập nhật phân sân trọng tài.');
      return;
    }

    setAssignmentsState((prev) => [
      ...prev.filter((r) => r.referee_session_id !== editingToken.id),
      ...draftCourtIds.map((cid) => ({
        id: `local-${editingToken.id}-${cid}`,
        referee_session_id: editingToken.id,
        court_id: cid,
      })),
    ]);
    const assignedLabel =
      draftCourtIds.length > 0
        ? draftCourtIds.map((id) => courtNameMap.get(id) ?? 'Sân').join(', ')
        : 'Tất cả sân';
    setOpNotice(`Đã cập nhật sân phụ trách cho ${editingToken.label}: ${assignedLabel}. Link & PIN giữ nguyên.`);
    setEditingToken(null);
    router.refresh();
  };

  const openMergeModal = (tok: OpRefereeToken) => {
    const firstTarget = tokens.find((other) => other.id !== tok.id);
    setMergeSource(tok);
    setMergeTargetId(firstTarget?.id ?? '');
    setOpError(null);
  };

  const handleConfirmMerge = async () => {
    if (!mergeSource || !mergeTargetId) return;
    setMerging(true);
    setOpError(null);
    setOpNotice(null);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('merge_referee_courts', {
      p_tournament_id: tournamentId,
      p_from_referee_session_id: mergeSource.id,
      p_to_referee_session_id: mergeTargetId,
      p_reason: 'Gộp sân sang trọng tài khác',
    });

    setMerging(false);
    if (error) {
      setOpError(error.message || 'Không thể gộp sân.');
      return;
    }

    const movedCourtIds = courtIdsBySession.get(mergeSource.id) ?? [];
    setAssignmentsState((prev) => {
      const remaining = prev.filter((r) => r.referee_session_id !== mergeSource.id);
      const existingTargetSet = new Set(
        remaining.filter((r) => r.referee_session_id === mergeTargetId).map((r) => r.court_id),
      );
      const added = movedCourtIds
        .filter((cid) => !existingTargetSet.has(cid))
        .map((cid) => ({
          id: `local-${mergeTargetId}-${cid}`,
          referee_session_id: mergeTargetId,
          court_id: cid,
        }));
      return [...remaining, ...added];
    });

    const targetLabel = tokens.find((t) => t.id === mergeTargetId)?.label ?? 'trọng tài kia';
    setOpNotice(`Đã gộp toàn bộ sân của ${mergeSource.label} sang ${targetLabel} mà không làm mất phiên chấm điểm.`);
    setMergeSource(null);
    router.refresh();
  };

  const handleDeleteToken = async (id: string) => {
    await supabase.from('referee_tokens').delete().eq('id', id);
    router.refresh();
  };

  const copyLink = (tok: OpRefereeToken) => {
    const url = buildPublicAppUrl(`/referee/${tok.token}`);
    navigator.clipboard.writeText(`${url}\nMã PIN: ${tok.pin}`);
    setCopiedId(tok.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="space-y-6">
      <TournamentOrganizerManager tournamentId={tournamentId} />

      {opNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-[#0F3D2E] flex items-center justify-between gap-2">
          <span>✓ {opNotice}</span>
          <button type="button" onClick={() => setOpNotice(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {opError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700 flex items-center justify-between gap-2">
          <span>{opError}</span>
          <button type="button" onClick={() => setOpError(null)} className="text-red-700 hover:text-red-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#0F3D2E]" />
            Cấp mã truy cập Trọng tài (PIN / Link)
          </CardTitle>
          <CardDescription>
            Trọng tài mở link và nhập mã PIN 6 số để chấm điểm 1 chạm, hỗ trợ phụ trách 1 hoặc nhiều sân cùng lúc.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateToken} className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Nhãn (VD: Trọng tài Sân 1-2)"
                className="flex-1 h-11 text-base"
              />
              <Button type="submit" disabled={creating} className="min-h-[44px]">
                {creating && <Loader2 className="w-4 h-4 animate-spin" />}
                Tạo mã trọng tài
              </Button>
            </div>
            {operationalCourts.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-600">
                  Chọn nhanh sân phụ trách (bỏ trống = xem được tất cả sân):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {operationalCourts.map((c) => {
                    const selected = createCourtIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleCreateCourt(c.id)}
                        className={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-bold transition ${
                          selected
                            ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0F3D2E]/40'
                        }`}
                      >
                        {selected ? '✓ ' : ''}
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Danh sách mã đang hoạt động ({tokens.length})</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-gray-100">
          {tokens.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-500">Chưa có mã trọng tài nào.</p>
          ) : (
            tokens.map((t) => {
              const assignedIds = courtIdsBySession.get(t.id) ?? [];
              const assignedNames = assignedIds.map((id) => courtNameMap.get(id)).filter(Boolean) as string[];
              return (
                <div key={t.id} className="py-3.5 flex flex-col gap-3 text-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-semibold text-gray-900">{t.label}</p>
                        {assignedNames.length > 0 ? (
                          assignedNames.map((name) => (
                            <span
                              key={name}
                              className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-[#0F3D2E]"
                            >
                              {name}
                            </span>
                          ))
                        ) : (
                          <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                            Tất cả sân
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 font-mono">
                        PIN: <strong className="text-[#0F3D2E] text-sm">{t.pin}</strong> • /referee/{t.token.slice(0, 12)}...
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {operationalCourts.length > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-[44px] border-[#0F3D2E]/30 text-[#0F3D2E] hover:bg-emerald-50 font-semibold"
                          onClick={() => openReassignSheet(t)}
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          Đổi / Gộp sân
                        </Button>
                      )}
                      {tokens.length >= 2 && assignedIds.length >= 1 && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-[44px] border-[#C9A227]/60 text-amber-900 bg-amber-50/70 hover:bg-amber-100 font-semibold"
                          onClick={() => openMergeModal(t)}
                        >
                          <Layers className="w-3.5 h-3.5" />
                          Gộp nhanh
                        </Button>
                      )}
                      <Button size="sm" variant="outline" className="min-h-[44px]" onClick={() => copyLink(t)}>
                        <Copy className="w-3.5 h-3.5" />
                        {copiedId === t.id ? 'Đã copy!' : 'Copy Link & PIN'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="min-h-[44px] text-[#C81E3A] hover:bg-[#C81E3A]/10"
                        onClick={() => handleDeleteToken(t.id)}
                      >
                        Thu hồi
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* Modal: Reassign / Multi-Court */}
      {editingToken && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-[#C9A227]/30 overflow-hidden">
            <div className="flex items-center justify-between bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white">
              <div>
                <h3 className="text-base font-bold">Đổi / Gộp sân phụ trách</h3>
                <p className="text-xs text-emerald-100">{editingToken.label} • Giữ nguyên Link & PIN</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingToken(null)}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700">
                  Chọn 1 hoặc nhiều sân trọng tài này phụ trách (bỏ chọn hết = xem tất cả sân):
                </p>
                <div className="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                  {operationalCourts.map((c) => {
                    const checked = draftCourtIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className={`flex items-center gap-2 rounded-xl border p-3 text-sm font-semibold cursor-pointer min-h-[44px] ${
                          checked
                            ? 'border-[#0F3D2E] bg-emerald-50 text-[#0F3D2E]'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDraftCourt(c.id)}
                          className="h-4 w-4 accent-[#0F3D2E]"
                        />
                        <span className="truncate">{c.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">Lý do điều phối (ghi Audit Log)</label>
                <Input
                  value={draftReason}
                  onChange={(e) => setDraftReason(e.target.value)}
                  placeholder="VD: Gộp sân cuối buổi, điều trọng tài sang Sân 3"
                  className="h-11 text-base"
                />
              </div>

              <div className="flex items-center gap-2 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingToken(null)}
                  disabled={savingAssign}
                  className="min-h-[48px] px-4 rounded-xl"
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  onClick={handleSaveReassign}
                  disabled={savingAssign}
                  className="flex-1 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
                >
                  {savingAssign && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
                  Lưu phân sân ({draftCourtIds.length} sân)
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Quick Merge into Another Referee */}
      {mergeSource && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-[#C9A227]/30 overflow-hidden">
            <div className="flex items-center justify-between bg-[#0F3D2E] px-4 py-3.5 text-white">
              <div>
                <h3 className="text-base font-bold">Gộp nhanh sang trọng tài khác</h3>
                <p className="text-xs text-emerald-100">Chuyển toàn bộ sân của {mergeSource.label}</p>
              </div>
              <button
                type="button"
                onClick={() => setMergeSource(null)}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">Chọn trọng tài nhận sân:</label>
                <select
                  value={mergeTargetId}
                  onChange={(e) => setMergeTargetId(e.target.value)}
                  className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-base font-medium text-slate-900"
                >
                  {tokens
                    .filter((other) => other.id !== mergeSource.id)
                    .map((other) => (
                      <option key={other.id} value={other.id}>
                        {other.label} (PIN: {other.pin})
                      </option>
                    ))}
                </select>
              </div>
              <div className="flex items-center gap-2 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setMergeSource(null)}
                  disabled={merging}
                  className="min-h-[48px] px-4 rounded-xl"
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  onClick={handleConfirmMerge}
                  disabled={merging || !mergeTargetId}
                  className="flex-1 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
                >
                  {merging && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
                  Xác nhận gộp sân
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
