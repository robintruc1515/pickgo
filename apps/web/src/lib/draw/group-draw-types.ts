import type {
  CeremonyOrderMode,
  CeremonyPublicView,
  CeremonyState,
  GroupDrawGroup,
  GroupDrawPotEntry,
  GroupDrawRevealPace,
  GroupDrawRule,
  KnockoutDrawSlot,
  ProBracketMatchSpec,
} from '@tournament-os/engine';

export type DrawScope = 'partner_draw' | 'group_draw' | 'bracket_draw';

export interface BracketTeamMember {
  player_id: string;
  name: string;
  avatar_url: string | null;
  gender?: string | null;
  role?: string | null;
}

export interface BracketTeamItem {
  id: string;
  name: string;
  seed: number | null;
  withdrawn?: boolean;
  members: BracketTeamMember[];
}

export interface BracketGroupItem {
  id: string;
  name: string;
  display_order: number;
  team_ids: string[];
}

export interface BracketGameScore {
  game_number: number;
  team1_score: number;
  team2_score: number;
}

export interface BracketMatchMeta {
  stage?: 'group' | 'knockout';
  group_code?: string;
  match_code?: string;
  round_name?: string;
  bracket_wing?: 'left' | 'right' | 'center';
  is_bye?: boolean;
  is_third_place?: boolean;
  source_label_a?: string;
  source_label_b?: string;
  source_group_code_a?: string | null;
  source_rank_a?: number | null;
  source_group_code_b?: string | null;
  source_rank_b?: number | null;
  winner_next_match_code?: string | null;
  winner_next_slot?: 1 | 2 | null;
  loser_next_match_code?: string | null;
  loser_next_slot?: 1 | 2 | null;
  turn_number?: number;
  slot_label?: string | null;
  team_score_a?: number;
  team_score_b?: number;
  total_points_a?: number;
  total_points_b?: number;
  total_point_diff_a?: number;
  needs_playoff_or_draw?: boolean;
  resolution_method?: string;
  resolution_note?: string | null;
}

export interface BracketMatchItem {
  id: string;
  group_id: string | null;
  bracket_round: number | null;
  bracket_position: number | null;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  winner_id: string | null;
  loser_id: string | null;
  status: 'pending' | 'scheduled' | 'in_progress' | 'completed' | 'walkover' | 'cancelled';
  walkover: boolean;
  court_id: string | null;
  court_name: string | null;
  scheduled_time?: string | null;
  feeder_match1_id: string | null;
  feeder_match2_id: string | null;
  feeder_match1_slot: 'winner' | 'loser' | null;
  feeder_match2_slot: 'winner' | 'loser' | null;
  bracket_meta: BracketMatchMeta;
  resolution_note?: string | null;
  version: number;
  game_scores: BracketGameScore[];
}

export interface GroupDrawGroupWithMatches extends GroupDrawGroup {
  capacity?: number;
  matches: Array<{
    round: number;
    matchIndex: number;
    team1Id: string;
    team2Id: string;
    slotLabel?: string;
  }>;
}

export interface GroupDrawResultSnapshot {
  format: 'rr_to_ko' | 'knockout';
  ruleUsed: GroupDrawRule;
  rngSeed: string;
  groupCount: number;
  advancePerGroup: number;
  hasThirdPlace: boolean;
  groups: GroupDrawGroupWithMatches[];
  bracketSlots: KnockoutDrawSlot[];
  potBreakdown: GroupDrawPotEntry[];
  decoyGroupCodes: Record<string, string>;
  bracketMatches: ProBracketMatchSpec[];
}

export interface ActiveGroupDrawRecord {
  id: string;
  event_id: string;
  draw_scope: DrawScope;
  group_draw_rule: GroupDrawRule | null;
  reveal_status: 'idle' | 'lobby' | 'revealing' | 'published';
  reveal_pace: GroupDrawRevealPace;
  reveal_started_at: string | null;
  scheduled_start_at?: string | null;
  auto_start_on_countdown?: boolean;
  ceremony_duration_seconds?: number;
  ceremony_state?: CeremonyState | null;
  ceremony_public_view?: CeremonyPublicView | null;
  rng_seed: string;
  version_number: number;
  redraw_reason: string | null;
  reason: string | null;
  config_snapshot: {
    groupCount?: number;
    advancePerGroup?: number;
    hasThirdPlace?: boolean;
    seededTeamIds?: string[];
    ceremonyOrderMode?: CeremonyOrderMode;
    ceremonyDurationSeconds?: number;
  };
  result_snapshot: GroupDrawResultSnapshot | null;
  created_at: string;
}

export interface PublicBracketAndDrawState {
  server_now?: string;
  event: {
    id: string;
    name: string;
    format: 'round_robin' | 'knockout' | 'rr_to_ko' | string;
    category_type: string;
    group_count: number;
    advancing_per_group: number;
    team_size?: number;
    team_battle_config?: Record<string, unknown> | null;
    tournament_id: string;
    tournament_name: string;
    tournament_slug: string | null;
    start_date: string | null;
    club_id: string | null;
    club_name: string | null;
    club_logo_url: string | null;
  };
  active_draw: ActiveGroupDrawRecord | null;
  teams: BracketTeamItem[];
  groups: BracketGroupItem[];
  matches: BracketMatchItem[];
}

export interface GroupDrawPresenceMember {
  instanceId: string;
  userId: string | null;
  teamId: string | null;
  role: 'player' | 'spectator' | 'director';
  joinedAt: string;
}

export interface GroupDrawStartedBroadcast {
  drawId: string;
  versionNumber: number;
  rngSeed: string;
  revealPace: GroupDrawRevealPace;
  revealStartedAt: string;
  ceremonyState?: CeremonyState | null;
  resultSnapshot?: GroupDrawResultSnapshot;
}

export interface CeremonyReactionBroadcast {
  id: string;
  emoji: '🔥' | '😱' | '👏' | '🍀';
  senderId?: string | null;
  createdAt: number;
}
