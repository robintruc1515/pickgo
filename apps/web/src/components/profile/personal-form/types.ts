import type { PublicSkillTierCode } from '@/components/skill/skill-badges';
import type { ScarPlayerStatsPayload } from '@/lib/scar/types';

export type FormMode = 'tournament' | 'water' | 'scar';
export type ScarFormStatsPayload = ScarPlayerStatsPayload;

export interface FormClubOption {
  club_id: string;
  name: string;
  slug: string;
}

export interface FormSeasonOption {
  tournament_id: string;
  season_label: string;
  short_label: string;
}

export interface FormDotMatch {
  match_id: string;
  result: 'W' | 'L';
  score_for: number;
  score_against: number;
  score_text: string;
  season_label: string;
  short_season_label: string;
  partner_name: string | null;
  opponent_names: string | null;
  played_at: string;
}

export interface SeasonBarItem {
  tournament_id: string;
  season_label: string;
  short_label: string;
  win_rate_pct: number;
  matches_won: number;
  matches_lost: number;
  point_diff: number;
  final_rank: number | null;
  rank_badge_label: string | null;
  partner_names: string | null;
}

export interface PartnerItem {
  partner_player_id: string;
  partner_user_id: string | null;
  display_name: string;
  avatar_url: string | null;
  is_ghost: boolean;
  matches_won: number;
  matches_lost: number;
  win_rate_pct: number;
  point_diff: number;
}

export interface OpponentItem {
  opponent_player_id: string;
  opponent_user_id: string | null;
  display_name: string;
  avatar_url: string | null;
  is_ghost: boolean;
  wins_against: number;
  losses_against: number;
  relation_tag: 'Đang lấn lướt' | 'Cân tài cân sức' | 'Khắc tinh';
}

export interface PersonalFormStatsPayload {
  access_state: 'allowed' | 'private_outside_club';
  player_meta: {
    player_id: string;
    user_id: string | null;
    display_name: string;
    avatar_url: string | null;
    is_ghost: boolean;
    available_clubs: FormClubOption[];
    available_seasons: FormSeasonOption[];
  } | null;
  is_rookie?: boolean;
  verified_matches_count?: number;
  status_card?: {
    tier_code: PublicSkillTierCode;
    tier_name: string;
    club_top_rank: 1 | 2 | 3 | null;
    club_top_title: string | null;
    club_top_club_name: string | null;
    form_last_5: FormDotMatch[];
    streak: { type: 'win' | 'loss' | null; count: number };
    form_mood_label: string;
    last_updated_label: string | null;
  };
  kpis?: {
    win_rate_pct: number;
    matches_played: number;
    matches_won: number;
    matches_lost: number;
    point_diff: number;
    avg_points_for: number;
    avg_points_against: number;
    podium_seasons_count: number;
    total_seasons_count: number;
    gold_count: number;
    silver_count: number;
    bronze_count: number;
    clutch_matches_count: number;
    clutch_won: number;
    clutch_lost: number;
    clutch_win_rate_pct: number | null;
  };
  season_bars?: SeasonBarItem[];
  top_partners?: PartnerItem[];
  frequent_opponents?: OpponentItem[];
  recent_matches?: FormDotMatch[];
  total_matches_count?: number;
  has_more?: boolean;
}

export interface WaterChainItem {
  chain_id: string;
  played_at: string;
  games_count: number;
  total_cups: number;
  my_role: string;
  has_win: boolean;
  referee_name: string | null;
  treat_status_label: string;
}

export interface WaterFormStatsPayload {
  access_state: 'allowed' | 'private_outside_club';
  matches_won?: number;
  matches_lost?: number;
  win_rate_pct?: number;
  drinks_won_count?: number;
  drinks_sponsored_count?: number;
  pending_treat_count?: number;
  refereed_matches_count?: number;
  recent_chains?: WaterChainItem[];
}

export interface ViewerH2HSummary {
  h2h_wins: number;
  h2h_losses: number;
  partner_wins: number;
  partner_losses: number;
}
