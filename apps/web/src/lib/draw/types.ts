import type {
  DrawMode,
  PartnerDrawOutput,
  PartnerDrawTeam,
  PartnerFixedPair,
  RevealPace,
} from '@tournament-os/engine';

export type RevealStatus = 'idle' | 'lobby' | 'revealing' | 'published';

export interface PublicDrawPlayer {
  player_id: string;
  user_id: string | null;
  display_name: string;
  gender: 'male' | 'female' | 'other' | null;
  avatar_url: string | null;
  skill_tier: string | null;
  pvna_rating: number | null;
  active_frame_key: string | null;
}

export interface PublicDrawEventInfo {
  event_id: string;
  event_name: string;
  event_type: string;
  event_format: string;
  tournament_id: string;
  tournament_name: string;
  tournament_slug: string;
  tournament_status: string;
  club_id: string | null;
  club_name: string | null;
  club_slug: string | null;
  draw_rules?: {
    team_formation_mode?: string;
    enforce_blacklist?: boolean;
    blacklist_series_key?: string | null;
    blacklist_top_n?: number;
    blacklist_scope?: string;
    blacklist_last_n_seasons?: number | null;
    deadlock_fallback_policy?: string;
  } | null;
}

export interface PublicDrawSnapshot {
  algorithmVersion?: string;
  mode?: DrawMode;
  rngSeed?: string;
  teams: PartnerDrawTeam[];
  reservePlayers?: Array<{
    id: string;
    userId?: string | null;
    displayName: string;
    gender?: 'male' | 'female' | 'other' | null;
    avatarUrl?: string | null;
    skillTier?: string | null;
    pvnaRating?: number | null;
    activeFrameKey?: string | null;
  }>;
  candidatePoolByPlayerId?: Record<string, string[]>;
}

export interface PublicDrawRecord {
  id: string;
  version: number;
  draw_mode: DrawMode;
  reveal_status: RevealStatus;
  reveal_pace: RevealPace;
  reveal_started_at: string | null;
  scheduled_start_at?: string | null;
  auto_start_on_countdown?: boolean;
  rng_seed: string;
  redraw_reason: string | null;
  fixed_pairs: PartnerFixedPair[];
  reserve_players: Array<{
    id: string;
    displayName: string;
    gender?: string | null;
    avatarUrl?: string | null;
    skillTier?: string | null;
  }>;
  snapshot: PublicDrawSnapshot;
}

export interface PublicDrawRoomState {
  server_now?: string;
  event: PublicDrawEventInfo;
  draw: PublicDrawRecord | null;
  players: PublicDrawPlayer[];
  fixed_pairs: PartnerFixedPair[];
}

export interface DrawPresenceMember {
  presenceKey: string;
  player_id: string | null;
  user_id: string | null;
  role: 'player' | 'spectator' | 'director';
  joined_at: string;
}

export interface DrawStartedBroadcastPayload {
  draw_id: string;
  version: number;
  reveal_pace: RevealPace;
  reveal_started_at: string;
  rng_seed?: string;
}

export interface DrawExecuteResponse {
  ok: boolean;
  draw: {
    id: string;
    version: number;
    rng_seed: string;
    draw_mode: DrawMode;
    reveal_pace: RevealPace;
    reveal_status: RevealStatus;
    reveal_started_at: string;
    redraw_reason: string | null;
  };
  result: PartnerDrawOutput;
}

export function normalizeRevealPace(raw: string | null | undefined): RevealPace {
  return raw === 'fast_5s' ? 'fast_5s' : 'dramatic_9_5s';
}

export function normalizeDrawMode(raw: string | null | undefined): DrawMode {
  if (raw === 'open_random' || raw === 'balanced_tier' || raw === 'mixed_random') {
    return raw;
  }
  return 'mixed_random';
}
