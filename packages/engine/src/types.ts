// ============================================================================
// @tournament-os/engine – Core Type Definitions
// All entities use UUID as primary key. No name-based linking.
// ============================================================================

/** Branded UUID type */
export type UUID = string & { readonly __brand: unique symbol };

/** Helper to create UUID (actual generation delegated to caller / crypto.randomUUID) */
export function createUUID(value?: string): UUID {
  return (value ?? crypto.randomUUID()) as UUID;
}

// ---------------------------------------------------------------------------
// Enums & Literals
// ---------------------------------------------------------------------------

export type Gender = 'male' | 'female' | 'other';

export type CategoryType =
  | 'mens_singles'
  | 'womens_singles'
  | 'mens_doubles'
  | 'womens_doubles'
  | 'mixed_doubles';

export type TournamentFormat =
  | 'round_robin'
  | 'knockout'
  | 'round_robin_knockout'
  | 'kings_court'
  | 'club_dual_meet'
  | 'team_round_robin';

export type TournamentStatus =
  | 'draft'
  | 'registration'
  | 'registration_closed'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export type MatchStatus =
  | 'pending'      // chưa xếp lịch
  | 'scheduled'    // đã xếp sân + giờ
  | 'calling'      // đang gọi sân
  | 'in_progress'  // đang thi đấu
  | 'submitted'    // chờ xác nhận tỷ số
  | 'completed'    // hoàn thành (có tỷ số)
  | 'walkover'     // bỏ cuộc / xử thắng
  | 'cancelled';   // hủy

/**
 * Walkover policy khi 1 đội bỏ giải (trong vòng bảng Round-Robin):
 * - `default_score`: Đối thủ thắng mặc định với tỷ số cấu hình (vd: 11-0, 11-0).
 *    Mọi trận đã/sẽ đấu với đội bỏ cuộc → ghi nhận kết quả mặc định.
 * - `remove_results`: Xóa toàn bộ kết quả liên quan đến đội bỏ cuộc khỏi BXH.
 */
export type WalkoverPolicy = 'default_score' | 'remove_results';

export type TieBreakerKey =
  | 'ranking_points'
  | 'point_diff'
  | 'head_to_head_mini_table'
  | 'points_for'
  | 'game_diff'
  | 'playoff_or_draw';

export interface RankingRules {
  tie_breakers?: TieBreakerKey[];
}

export const DEFAULT_TIE_BREAKERS: TieBreakerKey[] = [
  'ranking_points',
  'point_diff',
  'head_to_head_mini_table',
  'points_for',
  'playoff_or_draw',
];

export const HEAD_TO_HEAD_FIRST_TIE_BREAKERS: TieBreakerKey[] = [
  'ranking_points',
  'head_to_head_mini_table',
  'point_diff',
  'points_for',
  'playoff_or_draw',
];

// ---------------------------------------------------------------------------
// Scoring Rules (cấu hình điểm cho 1 nội dung/giải)
// ---------------------------------------------------------------------------

export interface ScoringRules {
  /** Điểm cần đạt để thắng 1 game (11, 15, 21) */
  pointsToWin: number;
  /** Phải hơn 2 điểm mới thắng (mặc định true) */
  mustWinByTwo: boolean;
  /** Điểm tối đa (cap). null = không giới hạn. Vd: nếu 30 → khi 29-29 ai ghi 30 thắng */
  maxPoints: number | null;
  /** Số game trong 1 trận: best-of 1, 3, hoặc 5 */
  gamesPerMatch: 1 | 3 | 5;
  /** Điểm BXH cho trận thắng (round-robin) */
  winPoints: number;
  /** Điểm BXH cho trận thua (round-robin) */
  lossPoints: number;
  /** Chính sách khi đội bỏ cuộc (round-robin) */
  walkoverPolicy: WalkoverPolicy;
  /** Tỷ số mặc định khi walkover (vd: [11, 0]) */
  walkoverScore: [number, number];
  /** Thứ tự phân định khi bằng điểm */
  tieBreakers?: TieBreakerKey[];
  /** Chế độ tính điểm Rally (true) hay Quốc tế Side-out (false) */
  rallyScoring?: boolean;
}

/** Cấu hình mặc định: Pickleball tiêu chuẩn 11 điểm, best-of-3, 1 điểm/trận thắng */
export const DEFAULT_SCORING_RULES: ScoringRules = {
  pointsToWin: 11,
  mustWinByTwo: true,
  maxPoints: null,
  gamesPerMatch: 3,
  winPoints: 1,
  lossPoints: 0,
  walkoverPolicy: 'default_score',
  walkoverScore: [11, 0],
  tieBreakers: DEFAULT_TIE_BREAKERS,
};

const VALID_TIE_BREAKER_KEYS = new Set<TieBreakerKey>([
  'ranking_points',
  'point_diff',
  'head_to_head_mini_table',
  'points_for',
  'game_diff',
  'playoff_or_draw',
]);

/**
 * Chuẩn hóa `scoring_rules` từ DB (hỗ trợ cả camelCase và snake_case).
 */
export function parseScoringRules(
  raw: Record<string, unknown> | null | undefined,
  rankingRules?: RankingRules | null,
): ScoringRules {
  const r = raw ?? {};
  const toNum = (val: unknown): number | undefined =>
    typeof val === 'number' && Number.isFinite(val) ? val : undefined;

  const pointsToWin =
    toNum(r.pointsToWin) ??
    toNum(r.points_to_win) ??
    toNum(r.target_score) ??
    DEFAULT_SCORING_RULES.pointsToWin;
  const mustWinByTwo =
    typeof r.mustWinByTwo === 'boolean'
      ? r.mustWinByTwo
      : typeof r.must_win_by_two === 'boolean'
        ? r.must_win_by_two
        : typeof r.win_by_two === 'boolean'
          ? r.win_by_two
          : DEFAULT_SCORING_RULES.mustWinByTwo;
  const maxPointsRaw =
    r.maxPoints !== undefined
      ? r.maxPoints
      : r.max_points !== undefined
        ? r.max_points
        : r.cap_score;
  const maxPoints =
    maxPointsRaw === null
      ? null
      : (toNum(maxPointsRaw) ?? DEFAULT_SCORING_RULES.maxPoints);
  const gamesRaw =
    toNum(r.gamesPerMatch) ?? toNum(r.games_per_match) ?? toNum(r.best_of_sets);
  const gamesPerMatch: 1 | 3 | 5 =
    gamesRaw === 1 || gamesRaw === 3 || gamesRaw === 5
      ? gamesRaw
      : DEFAULT_SCORING_RULES.gamesPerMatch;
  const rallyScoring =
    typeof r.rallyScoring === 'boolean'
      ? r.rallyScoring
      : typeof r.rally_scoring === 'boolean'
        ? r.rally_scoring
        : r.scoring_mode === 'rally' || r.scoring_type === 'rally';
  const winPoints =
    toNum(r.winPoints) ?? toNum(r.win_points) ?? DEFAULT_SCORING_RULES.winPoints;
  const lossPoints =
    toNum(r.lossPoints) ?? toNum(r.loss_points) ?? DEFAULT_SCORING_RULES.lossPoints;
  const walkoverPolicyRaw = r.walkoverPolicy ?? r.walkover_policy;
  const walkoverPolicy: WalkoverPolicy =
    walkoverPolicyRaw === 'remove_results' || walkoverPolicyRaw === 'default_score'
      ? walkoverPolicyRaw
      : DEFAULT_SCORING_RULES.walkoverPolicy;
  const walkoverScoreRaw = r.walkoverScore ?? r.walkover_score;
  const walkoverScore: [number, number] =
    Array.isArray(walkoverScoreRaw) &&
    walkoverScoreRaw.length === 2 &&
    typeof walkoverScoreRaw[0] === 'number' &&
    typeof walkoverScoreRaw[1] === 'number'
      ? [walkoverScoreRaw[0], walkoverScoreRaw[1]]
      : [pointsToWin, 0];

  const rawTieBreakers =
    rankingRules?.tie_breakers ??
    (Array.isArray(r.tieBreakers)
      ? r.tieBreakers
      : Array.isArray(r.tie_breakers)
        ? r.tie_breakers
        : undefined);
  const parsedTieBreakers = Array.isArray(rawTieBreakers)
    ? rawTieBreakers.filter(
        (k): k is TieBreakerKey =>
          typeof k === 'string' && VALID_TIE_BREAKER_KEYS.has(k as TieBreakerKey),
      )
    : [];

  return {
    pointsToWin,
    mustWinByTwo,
    maxPoints,
    gamesPerMatch,
    winPoints,
    lossPoints,
    walkoverPolicy,
    walkoverScore,
    tieBreakers:
      parsedTieBreakers.length > 0 ? parsedTieBreakers : DEFAULT_TIE_BREAKERS,
    rallyScoring,
  };
}

// ---------------------------------------------------------------------------
// Core Entities
// ---------------------------------------------------------------------------

export interface Player {
  id: UUID;
  userId: UUID | null;  // linked Supabase Auth user (null if added by admin)
  name: string;
  gender: Gender;
  phone: string | null;
  avatarUrl: string | null;
}

export interface Club {
  id: UUID;
  name: string;
  slug: string;
  logoUrl: string | null;
  createdBy: UUID;      // userId of creator
}

export interface Tournament {
  id: UUID;
  clubId: UUID;
  name: string;
  slug: string;
  status: TournamentStatus;
  startDate: string;    // ISO date
  endDate: string | null;
  location: string;
  courtCount: number;
  createdBy: UUID;
}

export interface Category {
  id: UUID;
  tournamentId: UUID;
  name: string;         // "Nam Đơn A", "Đôi Nam Nữ B"
  type: CategoryType;
  format: TournamentFormat;
  scoringRules: ScoringRules;
  groupCount: number;   // số bảng (round_robin & round_robin_knockout)
  advancingPerGroup: number; // số đội đi tiếp mỗi bảng (round_robin_knockout)
}

export interface Team {
  id: UUID;
  categoryId: UUID;
  tournamentId: UUID;
  playerIds: UUID[];    // 1 for singles, 2 for doubles
  seed: number | null;  // null = unseeded
  name: string;         // auto-generated, display-only
  withdrawn: boolean;   // đã bỏ cuộc
}

export interface Court {
  id: UUID;
  tournamentId: UUID;
  name: string;         // "Sân 1", "Sân 2", ...
}

// ---------------------------------------------------------------------------
// Match & Score
// ---------------------------------------------------------------------------

export interface GameScore {
  /** Số thứ tự game (1-based) */
  game: number;
  team1Score: number;
  team2Score: number;
}

export interface Match {
  id: UUID;
  categoryId: UUID;
  tournamentId: UUID;

  // Context: round-robin group OR knockout bracket
  groupId: UUID | null;
  bracketPosition: BracketPosition | null;

  round: number;         // vòng đấu (1-based)
  matchIndex: number;     // thứ tự trận trong vòng (0-based)

  team1Id: UUID | null;   // null = TBD (chờ trận trước)
  team2Id: UUID | null;

  scores: GameScore[];
  winnerId: UUID | null;
  loserId: UUID | null;

  status: MatchStatus;
  courtId: UUID | null;
  scheduledTime: string | null;  // ISO datetime
  startedAt: string | null;
  completedAt: string | null;

  // Walkover
  walkover: boolean;
  walkoverWinnerId: UUID | null; // team nhận thắng WO

  // DAG cho knockout: trận này nhận winner từ 2 trận feeder
  feederMatch1Id: UUID | null;
  feederMatch2Id: UUID | null;
  /** 'winner' | 'loser' — lấy winner hay loser từ feeder (mở rộng cho consolation) */
  feederMatch1Slot: 'winner' | 'loser';
  feederMatch2Slot: 'winner' | 'loser';
}

/** Vị trí trong nhánh đấu loại trực tiếp */
export interface BracketPosition {
  round: number;        // 1 = vòng 1, 2 = tứ kết, ... , R = chung kết
  position: number;     // vị trí trong vòng (0-based)
}

// ---------------------------------------------------------------------------
// Group (Bảng đấu round-robin)
// ---------------------------------------------------------------------------

export interface Group {
  id: UUID;
  categoryId: UUID;
  name: string;          // "Bảng A", "Bảng B", ...
  teamIds: UUID[];
}

// ---------------------------------------------------------------------------
// Standing (Bảng xếp hạng 1 bảng round-robin)
// ---------------------------------------------------------------------------

export interface Standing {
  teamId: UUID;
  rank: number;

  played: number;
  won: number;
  lost: number;

  /** Điểm BXH (win * winPoints + loss * lossPoints) */
  standingPoints: number;

  /** Số game thắng / thua (vd: best-of-3 → mỗi trận có 2-3 game) */
  gamesWon: number;
  gamesLost: number;
  gameDiff: number;

  /** Tổng điểm ghi được / mất (rally points) */
  pointsScored: number;
  pointsConceded: number;
  pointsDiff: number;

  /** Cần Playoff / Bốc thăm phân định khi đã đấu (played > 0) mà vẫn bằng mọi chỉ số */
  needsPlayoffOrDraw?: boolean;
  tieBreakNote?: string;
}

// ---------------------------------------------------------------------------
// Scheduler types
// ---------------------------------------------------------------------------

export interface ScheduleSlot {
  matchId: UUID;
  courtId: UUID;
  startTime: string;      // ISO datetime
  estimatedEndTime: string;
  slotNumber?: number;    // 1-based lượt sân (Lượt 1, Lượt 2...)
  isConsecutive?: boolean; // true nếu có đội đánh liền lượt với lượt ngay trước
}

export interface ScheduleConfig {
  courts: Court[];
  startTime: string;        // ISO datetime – giờ bắt đầu giải
  avgMatchMinutes: number;  // thời lượng trung bình 1 trận (phút)
  breakMinutes: number;     // nghỉ tối thiểu giữa 2 trận cùng đội (phút)
}

// ---------------------------------------------------------------------------
// Draw configuration
// ---------------------------------------------------------------------------

export interface DrawConfig {
  teams: Team[];
  groupCount: number;
  /** If true, place seeded teams using serpentine method */
  useSerpentineSeeding: boolean;
}

// ---------------------------------------------------------------------------
// Knockout bracket generation result
// ---------------------------------------------------------------------------

export interface KnockoutBracket {
  matches: Match[];
  rounds: number;         // tổng số vòng
  bracketSize: number;    // next power of 2 >= teams.length
}

// ---------------------------------------------------------------------------
// Engine function signatures (for documentation)
// ---------------------------------------------------------------------------

/** Result of standings computation */
export interface StandingsResult {
  standings: Standing[];
  /** Groups of teams that were tied and resolved by mini-table */
  miniTableResolutions: MiniTableResolution[];
}

export interface MiniTableResolution {
  teamIds: UUID[];
  resolvedOrder: UUID[];
  method: 'head_to_head' | 'mini_table' | 'game_diff' | 'point_diff' | 'points_scored';
  detail?: string;
}

// ---------------------------------------------------------------------------
// Score validation
// ---------------------------------------------------------------------------

export interface ScoreValidationResult {
  valid: boolean;
  errors: string[];
}
