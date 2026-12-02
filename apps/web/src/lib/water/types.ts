import {
  formatWaterScoringRuleBadge,
  type PickleballLiveStateJson,
  type WaterDrinkRule,
  type WaterMatchFormat,
  type WaterMatchStatus,
  type WaterMatchSummaryInput,
  type WaterScoringRules,
  type WaterSetScore,
  type WaterSide,
  type WaterTreatStatus,
} from '@tournament-os/engine';

export interface ClubWaterPlayerOption {
  id: string;
  userId: string | null;
  displayName: string;
  gender: 'male' | 'female' | 'other' | null;
  avatarUrl: string | null;
  activeFrameKey: string | null;
  isGhost: boolean;
}

export interface WaterActivityOption {
  id: string;
  title: string;
  start_at: string;
  venue_name: string | null;
}

export interface WaterMatchParticipantView {
  id: string;
  water_match_id: string;
  player_id: string;
  user_id: string | null;
  display_name: string;
  avatar_url: string | null;
  active_frame_key: string | null;
  role: 'team_a' | 'team_b' | 'referee';
  treat_received_at: string | null;
  treat_received_by: string | null;
}

export interface WaterMatchView {
  id: string;
  club_id: string;
  activity_id: string | null;
  activity_title?: string | null;
  session_id: string;
  parent_match_id: string | null;
  session_game_number: number;
  court_label: string | null;
  match_format: WaterMatchFormat;
  scoring_rules: WaterScoringRules;
  live_state?: PickleballLiveStateJson | null;
  drink_rule: WaterDrinkRule;
  status: WaterMatchStatus;
  sets: WaterSetScore[];
  winner_side: WaterSide | null;
  submitted_by_side: 'a' | 'b' | 'referee' | null;
  submitted_by_user_id: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  treat_status: WaterTreatStatus;
  treat_settled_at: string | null;
  treat_settled_by: string | null;
  treat_proof_path: string | null;
  treat_proof_signed_url?: string | null;
  note: string | null;
  version: number;
  created_by: string;
  played_at: string;
  created_at: string;
  updated_at: string;
  participants: WaterMatchParticipantView[];
}

export interface WaterH2HStatsPayload {
  target_name: string;
  target_avatar: string | null;
  stats: {
    played: number;
    wins: number;
    losses: number;
    win_rate: number;
    drinks_won: number;
    drinks_treated: number;
    ref_matches: number;
  };
  h2h: {
    h2h_matches: number;
    my_wins: number;
    target_wins: number;
    coop_matches: number;
    coop_wins: number;
    recent_h2h: Array<{
      match_id: string;
      court_label: string;
      drink_label: string;
      sets: WaterSetScore[];
      played_at: string;
      i_won: boolean;
    }>;
  };
  recent_matches: Array<{
    match_id: string;
    court_label: string;
    team_a_names: string;
    team_b_names: string;
    sets: WaterSetScore[];
    winner_side: 'a' | 'b';
    drink_label: string;
    treat_status: WaterTreatStatus;
    played_at: string;
    target_role: 'win' | 'loss' | 'referee';
  }>;
}

export interface WaterMatchCardSharePayload {
  waterMatchId: string;
  clubId: string;
  clubName: string;
  courtLabel: string;
  matchFormat: WaterMatchFormat;
  teamANames: string[];
  teamBNames: string[];
  refereeName: string | null;
  scoreA: number;
  scoreB: number;
  winnerSide: WaterSide | null;
  ruleBadge?: string | null;
  drinkLabel: string;
  drinkCount: number;
  treatStatus: WaterTreatStatus;
  playedAt: string;
  href: string;
}

export const WATER_DRINK_PRESETS = [
  { id: 'Nước tự chọn', emoji: '🥤', label: 'Nước tự chọn' },
  { id: 'Revive / Pocari', emoji: '⚡', label: 'Revive / Pocari' },
  { id: 'Cà phê sữa', emoji: '☕', label: 'Cà phê sữa' },
  { id: 'Nước dừa tươi', emoji: '🥥', label: 'Nước dừa tươi' },
] as const;

export function toWaterEngineInput(m: WaterMatchView): WaterMatchSummaryInput {
  return {
    id: m.id,
    courtLabel: m.court_label,
    matchFormat: m.match_format,
    status: m.status,
    winnerSide: m.winner_side,
    treatStatus: m.treat_status,
    sets: m.sets,
    scoringRules: m.scoring_rules,
    drinkRule: m.drink_rule,
    playedAt: m.played_at,
    participants: m.participants.map((p) => ({
      playerId: p.player_id,
      userId: p.user_id,
      displayName: p.display_name,
      role: p.role,
      treatReceivedAt: p.treat_received_at,
    })),
  };
}

export function formatWaterTimeLabel(isoStr: string): string {
  const d = new Date(isoStr);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (isToday) return `Hôm nay, ${hh}:${mm}`;
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mo}, ${hh}:${mm}`;
}

export function buildWaterCardPayload(
  m: WaterMatchView,
  clubName: string,
): WaterMatchCardSharePayload {
  const teamA = m.participants.filter((p) => p.role === 'team_a');
  const teamB = m.participants.filter((p) => p.role === 'team_b');
  const referee = m.participants.find((p) => p.role === 'referee');
  const lastSet = m.sets[m.sets.length - 1] ?? { score_a: 0, score_b: 0 };

  return {
    waterMatchId: m.id,
    clubId: m.club_id,
    clubName,
    courtLabel: m.court_label || 'Sân CLB',
    matchFormat: m.match_format,
    teamANames: teamA.map((p) => p.display_name),
    teamBNames: teamB.map((p) => p.display_name),
    refereeName: referee?.display_name ?? null,
    scoreA: lastSet.score_a,
    scoreB: lastSet.score_b,
    winnerSide: m.winner_side,
    ruleBadge: formatWaterScoringRuleBadge(m.scoring_rules),
    drinkLabel: m.drink_rule.item_label,
    drinkCount: m.drink_rule.drink_count,
    treatStatus: m.treat_status,
    playedAt: m.played_at,
    href: `/clubs/${m.club_id}/water-matches?matchId=${m.id}`,
  };
}
