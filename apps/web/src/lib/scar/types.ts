import type {
  ScarExpenseItem,
  ScarHostBankInfo,
  ScarRoundingMode,
  WaterScoringRules,
  WaterSetScore,
} from '@tournament-os/engine';

export type ScarSessionStatus =
  | 'inviting'
  | 'in_progress'
  | 'settling'
  | 'completed'
  | 'cancelled';

export type ScarInviteSource = 'host' | 'friend' | 'club' | 'link' | 'guest';
export type ScarRsvpStatus = 'invited' | 'accepted' | 'declined' | 'checked_in';
export type ScarPaymentStatus = 'unpaid' | 'paid' | 'waived';
export type ScarMatchStatus = 'playing' | 'pending_confirm' | 'completed' | 'cancelled';

export interface ScarSessionRow {
  id: string;
  club_id: string | null;
  invite_code: string;
  title: string;
  location: string | null;
  scheduled_at: string;
  min_players: number;
  scoring_rules: Partial<WaterScoringRules>;
  status: ScarSessionStatus;
  expense_items: ScarExpenseItem[];
  total_cost_vnd: number;
  base_fee_vnd: number;
  cost_per_scar_vnd: number;
  rounding_mode: ScarRoundingMode;
  host_payment_info: ScarHostBankInfo | null;
  version: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ScarParticipantView {
  id: string;
  session_id: string;
  player_id: string;
  name: string;
  avatar_url: string | null;
  user_id: string | null;
  is_ghost: boolean;
  invite_source: ScarInviteSource;
  rsvp_status: ScarRsvpStatus;
  total_scars: number;
  amount_due_vnd: number;
  payment_status: ScarPaymentStatus;
  paid_at: string | null;
  matches_played: number;
  matches_won: number;
  matches_lost: number;
}

export interface ScarMatchParticipantView {
  player_id: string;
  name: string;
  avatar_url: string | null;
  user_id: string | null;
  side: 'a' | 'b';
  is_winner: boolean;
  scars_earned: number;
}

export interface ScarMatchView {
  id: string;
  session_id: string;
  match_number: number;
  match_format: 'singles' | 'doubles';
  sets: WaterSetScore[];
  winner_side: 'a' | 'b' | null;
  scar_value: number;
  status: ScarMatchStatus;
  live_state: Record<string, unknown> | null;
  submitted_by: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  version: number;
  played_at: string;
  participants: ScarMatchParticipantView[];
}

export interface ScarCandidatePlayer {
  id: string;
  key: string;
  kind: 'friend_user' | 'club_player';
  user_id: string | null;
  player_id: string | null;
  name: string;
  avatar_url: string | null;
  subtitle?: string | null;
}

export interface ScarRecentSessionSummary {
  session_id: string;
  title: string;
  location: string | null;
  scheduled_at: string;
  status: ScarSessionStatus;
  total_cost_vnd: number;
  my_scars: number;
  my_amount_due_vnd: number;
  is_settled_for_me: boolean;
  completed_matches_count: number;
  my_wins: number;
  my_losses: number;
}

export interface ScarPlayerStatsPayload {
  total_sessions: number;
  matches_won: number;
  matches_lost: number;
  win_rate_pct: number;
  total_scars: number;
  undefeated_sessions_count: number;
  recent_sessions: ScarRecentSessionSummary[];
}

export const BANK_BIN_PRESETS: Array<{ bin: string; label: string }> = [
  { bin: '970422', label: 'MB Bank' },
  { bin: '970436', label: 'Vietcombank' },
  { bin: '970415', label: 'VietinBank' },
  { bin: '970407', label: 'Techcombank' },
  { bin: '970416', label: 'ACB' },
  { bin: '970418', label: 'BIDV' },
  { bin: '970423', label: 'TPBank' },
  { bin: '970432', label: 'VPBank' },
];
