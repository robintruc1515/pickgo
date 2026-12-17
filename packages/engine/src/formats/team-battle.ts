// ============================================================================
// Team Battle 4-Player Format Engine (2 Male + 2 Female, Group -> Knockout)
// - Group Stage: 3 sub-matches (MD, WD, XD), 1 point per sub-match won
// - Knockout Stage: 4 sub-matches (MD, WD, XD1, XD2); on 2-2 tie:
//   Step 1 -> Total point differential across 4 sub-matches
//   Step 2 -> If point diff == 0, spawn Slot 5 FINAL BATTLE (1 game to 11, no win-by-2)
// ============================================================================

import { circleMethodRounds } from './round-robin.js';
import type { UUID } from '../types.js';

export type TeamBattleStageType = 'group' | 'knockout';
export type TeamBattleSide = 'a' | 'b';
export type TeamBattleSubCategory =
  | 'mens_doubles'
  | 'womens_doubles'
  | 'mixed_doubles'
  | 'dreambreaker';

export type TeamBattleSubMatchStatus =
  | 'scheduled'
  | 'calling'
  | 'in_progress'
  | 'submitted'
  | 'confirmed'
  | 'walkover'
  | 'cancelled';

export interface TeamBattleSubMatchSlotConfig {
  slot: number;
  code: string;
  label: string;
  category: TeamBattleSubCategory;
  points: number;
}

export interface TeamBattleFinalBattleRules {
  best_of_sets: number;
  target_score: number;
  win_by_two: boolean;
  label: string;
}

export interface TeamBattleConfig {
  enabled: boolean;
  roster_size: number;
  required_male: number;
  required_female: number;
  max_teams: number;
  fee_per_player: number;
  fee_per_team: number;
  group_sub_matches: TeamBattleSubMatchSlotConfig[];
  knockout_sub_matches: TeamBattleSubMatchSlotConfig[];
  knockout_tiebreak_policy: {
    step_1: 'total_point_diff';
    step_2: 'final_battle_dreambreaker' | 'golden_point_or_btc_decision';
    final_battle_rules: TeamBattleFinalBattleRules;
  };
  late_forfeit_minutes: number;
  allow_timeout_substitution: boolean;
  ko_sub_matches_count?: number;
  ko_early_knockout_at?: number;
  ko_tiebreak_mode?: 'point_diff' | 'dreambreaker';
  ko_dreambreaker_enabled?: boolean;
  ko_zero_diff_fallback?: 'golden_point_or_btc_decision' | 'final_battle_dreambreaker';
}

export const DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG: TeamBattleConfig = {
  enabled: true,
  roster_size: 4,
  required_male: 2,
  required_female: 2,
  max_teams: 12,
  fee_per_player: 200_000,
  fee_per_team: 800_000,
  group_sub_matches: [
    { slot: 1, code: 'MD', label: 'Đôi nam', category: 'mens_doubles', points: 1 },
    { slot: 2, code: 'WD', label: 'Đôi nữ', category: 'womens_doubles', points: 1 },
    { slot: 3, code: 'XD', label: 'Đôi nam nữ', category: 'mixed_doubles', points: 1 },
  ],
  knockout_sub_matches: [
    { slot: 1, code: 'MD', label: 'Đôi nam', category: 'mens_doubles', points: 1 },
    { slot: 2, code: 'WD', label: 'Đôi nữ', category: 'womens_doubles', points: 1 },
    { slot: 3, code: 'XD1', label: 'Đôi nam nữ 1', category: 'mixed_doubles', points: 1 },
    { slot: 4, code: 'XD2', label: 'Đôi nam nữ 2', category: 'mixed_doubles', points: 1 },
  ],
  knockout_tiebreak_policy: {
    step_1: 'total_point_diff',
    step_2: 'final_battle_dreambreaker',
    final_battle_rules: {
      best_of_sets: 1,
      target_score: 11,
      win_by_two: false,
      label: 'FINAL BATTLE / DREAMBREAKER',
    },
  },
  late_forfeit_minutes: 5,
  allow_timeout_substitution: true,
};

export function parseTeamBattleConfig(raw: unknown): TeamBattleConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.enabled !== true) return null;

  const rosterSize =
    typeof obj.roster_size === 'number' && obj.roster_size >= 2
      ? Math.floor(obj.roster_size)
      : DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG.roster_size;
  const reqMale =
    typeof obj.required_male === 'number' && obj.required_male >= 0
      ? Math.floor(obj.required_male)
      : DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG.required_male;
  const reqFemale =
    typeof obj.required_female === 'number' && obj.required_female >= 0
      ? Math.floor(obj.required_female)
      : DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG.required_female;
  const maxTeams =
    typeof obj.max_teams === 'number' && obj.max_teams >= 2
      ? Math.floor(obj.max_teams)
      : DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG.max_teams;
  const feePerPlayer =
    typeof obj.fee_per_player === 'number' && obj.fee_per_player >= 0
      ? Math.floor(obj.fee_per_player)
      : DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG.fee_per_player;
  const feePerTeam =
    typeof obj.fee_per_team === 'number' && obj.fee_per_team >= 0
      ? Math.floor(obj.fee_per_team)
      : feePerPlayer * rosterSize;

  const groupSubs = Array.isArray(obj.group_sub_matches) && obj.group_sub_matches.length > 0
    ? (obj.group_sub_matches as TeamBattleSubMatchSlotConfig[])
    : DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG.group_sub_matches;

  const koSubs = Array.isArray(obj.knockout_sub_matches) && obj.knockout_sub_matches.length > 0
    ? (obj.knockout_sub_matches as TeamBattleSubMatchSlotConfig[])
    : DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG.knockout_sub_matches;

  const rawPolicy =
    obj.knockout_tiebreak_policy && typeof obj.knockout_tiebreak_policy === 'object'
      ? (obj.knockout_tiebreak_policy as Record<string, unknown>)
      : {};
  const rawFb =
    rawPolicy.final_battle_rules && typeof rawPolicy.final_battle_rules === 'object'
      ? (rawPolicy.final_battle_rules as Record<string, unknown>)
      : {};

  return {
    enabled: true,
    roster_size: rosterSize,
    required_male: reqMale,
    required_female: reqFemale,
    max_teams: maxTeams,
    fee_per_player: feePerPlayer,
    fee_per_team: feePerTeam,
    group_sub_matches: groupSubs,
    knockout_sub_matches: koSubs,
    knockout_tiebreak_policy: {
      step_1: 'total_point_diff',
      step_2:
        rawPolicy.step_2 === 'golden_point_or_btc_decision'
          ? 'golden_point_or_btc_decision'
          : 'final_battle_dreambreaker',
      final_battle_rules: {
        best_of_sets:
          typeof rawFb.best_of_sets === 'number' && rawFb.best_of_sets >= 1
            ? Math.floor(rawFb.best_of_sets)
            : 1,
        target_score:
          typeof rawFb.target_score === 'number' && rawFb.target_score >= 1
            ? Math.floor(rawFb.target_score)
            : 11,
        win_by_two: typeof rawFb.win_by_two === 'boolean' ? rawFb.win_by_two : false,
        label:
          typeof rawFb.label === 'string' && rawFb.label.trim().length > 0
            ? rawFb.label.trim()
            : 'FINAL BATTLE / DREAMBREAKER',
      },
    },
    late_forfeit_minutes:
      typeof obj.late_forfeit_minutes === 'number' && obj.late_forfeit_minutes >= 1
        ? Math.floor(obj.late_forfeit_minutes)
        : 5,
    allow_timeout_substitution:
      typeof obj.allow_timeout_substitution === 'boolean'
        ? obj.allow_timeout_substitution
        : true,
    ...(typeof obj.ko_sub_matches_count === 'number' && obj.ko_sub_matches_count >= 1
      ? { ko_sub_matches_count: Math.floor(obj.ko_sub_matches_count) }
      : {}),
    ...(typeof obj.ko_early_knockout_at === 'number' && obj.ko_early_knockout_at >= 1
      ? { ko_early_knockout_at: Math.floor(obj.ko_early_knockout_at) }
      : {}),
    ...(obj.ko_tiebreak_mode === 'point_diff' || obj.ko_tiebreak_mode === 'dreambreaker'
      ? { ko_tiebreak_mode: obj.ko_tiebreak_mode }
      : {}),
    ...(typeof obj.ko_dreambreaker_enabled === 'boolean'
      ? { ko_dreambreaker_enabled: obj.ko_dreambreaker_enabled }
      : {}),
    ...(obj.ko_zero_diff_fallback === 'golden_point_or_btc_decision' ||
    obj.ko_zero_diff_fallback === 'final_battle_dreambreaker'
      ? { ko_zero_diff_fallback: obj.ko_zero_diff_fallback }
      : {}),
  };
}

export interface TeamBattleSubMatchScoreRule {
  targetScore?: number;
  winByTwo?: boolean;
  capScore?: number | null;
  isWalkover?: boolean;
}

export interface TeamBattleScoreValidationResult {
  valid: boolean;
  winnerSide: TeamBattleSide | null;
  error?: string;
}

/**
 * Validates a 1-game sub-match or Final Battle score.
 * Default (5H Dawn Cup): 1 game touch 11, NO win-by-2 (11-10 valid, 12-10 rejected).
 */
export function validateTeamBattleSubMatchScore(
  scoreA: number,
  scoreB: number,
  rule: TeamBattleSubMatchScoreRule = {},
): TeamBattleScoreValidationResult {
  const targetScore = rule.targetScore ?? 11;
  const winByTwo = rule.winByTwo ?? false;
  const capScore = rule.capScore ?? null;

  if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0) {
    return { valid: false, winnerSide: null, error: 'Điểm số phải là số nguyên không âm.' };
  }
  if (scoreA === scoreB) {
    return { valid: false, winnerSide: null, error: 'Trận đấu không thể kết thúc với tỷ số hòa.' };
  }

  if (rule.isWalkover) {
    return {
      valid: true,
      winnerSide: scoreA > scoreB ? 'a' : 'b',
    };
  }

  const hi = Math.max(scoreA, scoreB);
  const lo = Math.min(scoreA, scoreB);

  if (!winByTwo) {
    if (hi !== targetScore || lo >= targetScore) {
      return {
        valid: false,
        winnerSide: null,
        error: `Luật chạm ${targetScore} (không cách 2) yêu cầu đội thắng đạt đúng ${targetScore} điểm và đội thua tối đa ${targetScore - 1} điểm.`,
      };
    }
    return { valid: true, winnerSide: scoreA > scoreB ? 'a' : 'b' };
  }

  if (capScore !== null && hi > capScore) {
    return {
      valid: false,
      winnerSide: null,
      error: `Điểm số không được vượt quá trần ${capScore} điểm.`,
    };
  }

  if (capScore !== null && hi === capScore) {
    if (hi - lo < 1) {
      return { valid: false, winnerSide: null, error: 'Tỷ số chạm trần không hợp lệ.' };
    }
    return { valid: true, winnerSide: scoreA > scoreB ? 'a' : 'b' };
  }

  if (hi < targetScore || hi - lo < 2) {
    return {
      valid: false,
      winnerSide: null,
      error: `Cần chạm ${targetScore} và thắng cách biệt ít nhất 2 điểm.`,
    };
  }
  if (hi > targetScore && hi - lo !== 2) {
    return {
      valid: false,
      winnerSide: null,
      error: `Khi điểm kéo dài qua ${targetScore - 1}–${targetScore - 1}, trận đấu kết thúc ngay khi cách 2 điểm.`,
    };
  }

  return { valid: true, winnerSide: scoreA > scoreB ? 'a' : 'b' };
}

export interface TeamBattleSubMatchInput {
  id?: string;
  parentMatchId?: string;
  slotOrder: number;
  subCode: string;
  subLabel?: string;
  isTiebreaker?: boolean;
  status: TeamBattleSubMatchStatus;
  scoreA: number;
  scoreB: number;
  winnerSide?: TeamBattleSide | null;
  points?: number;
}

export type TeamBattleResolutionMethod =
  | 'in_progress'
  | 'sub_match_score'
  | 'total_point_diff'
  | 'final_battle_required'
  | 'btc_golden_point_required'
  | 'final_battle';

export interface TeamBattleEvaluationRules {
  expectedGroupSubMatches?: number;
  expectedKnockoutSubMatches?: number;
  koEarlyKnockoutAt?: number;
  koTiebreakMode?: 'point_diff' | 'dreambreaker';
  koDreambreakerEnabled?: boolean;
}

export interface TeamBattleMatchEvaluation {
  teamScoreA: number;
  teamScoreB: number;
  totalPointsA: number;
  totalPointsB: number;
  totalPointDiffA: number;
  regularCompletedCount: number;
  regularTotalCount: number;
  isComplete: boolean;
  earlyKnockout: boolean;
  cancelledSlotOrders: number[];
  needsFinalBattle: boolean;
  needsPlayoffOrDraw: boolean;
  winnerSide: TeamBattleSide | null;
  resolutionMethod: TeamBattleResolutionMethod;
  resolutionNote: string | null;
}

function isSubMatchDone(status: TeamBattleSubMatchStatus): boolean {
  return status === 'confirmed' || status === 'walkover';
}

function resolveSubWinner(sm: TeamBattleSubMatchInput): TeamBattleSide | null {
  if (!isSubMatchDone(sm.status)) return null;
  if (sm.winnerSide === 'a' || sm.winnerSide === 'b') return sm.winnerSide;
  if (sm.scoreA > sm.scoreB) return 'a';
  if (sm.scoreB > sm.scoreA) return 'b';
  return null;
}

/**
 * 1. evaluateTeamMatchResult(stageType, subMatches, rules)
 */
export function evaluateTeamMatchResult(
  stageType: TeamBattleStageType,
  subMatches: TeamBattleSubMatchInput[],
  rules: TeamBattleEvaluationRules = {},
): TeamBattleMatchEvaluation {
  const regularSubs = subMatches.filter((sm) => !sm.isTiebreaker);
  const tiebreakerSub = subMatches.find((sm) => Boolean(sm.isTiebreaker));

  const expectedRegular =
    stageType === 'group'
      ? (rules.expectedGroupSubMatches ?? (regularSubs.length || 3))
      : (rules.expectedKnockoutSubMatches ?? (regularSubs.length || 4));

  let teamScoreA = 0;
  let teamScoreB = 0;
  let totalPointsA = 0;
  let totalPointsB = 0;
  let totalPointDiffA = 0;
  let regularCompletedCount = 0;

  for (const sm of regularSubs) {
    if (!isSubMatchDone(sm.status)) continue;
    const w = resolveSubWinner(sm);
    if (!w) continue;
    const pts = sm.points ?? 1;
    regularCompletedCount += 1;
    if (w === 'a') teamScoreA += pts;
    else teamScoreB += pts;
    totalPointsA += sm.scoreA;
    totalPointsB += sm.scoreB;
    totalPointDiffA += sm.scoreA - sm.scoreB;
  }

  if (stageType === 'group') {
    const isComplete = expectedRegular > 0 && regularCompletedCount >= expectedRegular;
    const winnerSide: TeamBattleSide | null = !isComplete
      ? null
      : teamScoreA > teamScoreB
        ? 'a'
        : teamScoreB > teamScoreA
          ? 'b'
          : null;

    const diffText = totalPointDiffA >= 0 ? `+${totalPointDiffA}` : `${totalPointDiffA}`;
    return {
      teamScoreA,
      teamScoreB,
      totalPointsA,
      totalPointsB,
      totalPointDiffA,
      regularCompletedCount,
      regularTotalCount: expectedRegular,
      isComplete,
      earlyKnockout: false,
      cancelledSlotOrders: [],
      needsFinalBattle: false,
      needsPlayoffOrDraw: false,
      winnerSide,
      resolutionMethod: isComplete ? 'sub_match_score' : 'in_progress',
      resolutionNote: isComplete
        ? `Vòng bảng: ${teamScoreA}–${teamScoreB} (HS điểm ${diffText})`
        : null,
    };
  }

  // Knockout Stage (4 regular sub-matches + optional tiebreak)
  if (tiebreakerSub && isSubMatchDone(tiebreakerSub.status)) {
    const fbWinner = resolveSubWinner(tiebreakerSub);
    if (fbWinner) {
      const finalA = fbWinner === 'a' ? teamScoreA + 1 : teamScoreA;
      const finalB = fbWinner === 'b' ? teamScoreB + 1 : teamScoreB;
      return {
        teamScoreA: finalA,
        teamScoreB: finalB,
        totalPointsA,
        totalPointsB,
        totalPointDiffA,
        regularCompletedCount,
        regularTotalCount: expectedRegular,
        isComplete: true,
        earlyKnockout: false,
        cancelledSlotOrders: [],
        needsFinalBattle: false,
        needsPlayoffOrDraw: false,
        winnerSide: fbWinner,
        resolutionMethod: 'final_battle',
        resolutionNote: `Thắng Final Battle (${tiebreakerSub.scoreA}–${tiebreakerSub.scoreB})`,
      };
    }
  }

  const koDreambreakerEnabled = rules.koDreambreakerEnabled ?? true;
  const earlyKnockoutAt = rules.koEarlyKnockoutAt ?? (Math.floor(expectedRegular / 2) + 1);
  if (
    expectedRegular > 0 &&
    (teamScoreA >= earlyKnockoutAt ||
      teamScoreB >= earlyKnockoutAt ||
      (regularCompletedCount >= expectedRegular && teamScoreA !== teamScoreB))
  ) {
    const winnerSide: TeamBattleSide = teamScoreA > teamScoreB ? 'a' : 'b';
    const cancelledSlotOrders = regularSubs
      .filter((sm) => !isSubMatchDone(sm.status))
      .map((sm) => sm.slotOrder);
    const earlyKnockout = regularCompletedCount < expectedRegular;
    const isCleanThreeZero =
      earlyKnockout &&
      ((teamScoreA === 3 && teamScoreB === 0) || (teamScoreB === 3 && teamScoreA === 0));
    return {
      teamScoreA,
      teamScoreB,
      totalPointsA,
      totalPointsB,
      totalPointDiffA,
      regularCompletedCount,
      regularTotalCount: expectedRegular,
      isComplete: true,
      earlyKnockout,
      cancelledSlotOrders,
      needsFinalBattle: false,
      needsPlayoffOrDraw: false,
      winnerSide,
      resolutionMethod: 'sub_match_score',
      resolutionNote: isCleanThreeZero
        ? 'Knock Out 3–0'
        : `Thắng đồng đội ${teamScoreA}–${teamScoreB}`,
    };
  }

  if (expectedRegular > 0 && regularCompletedCount >= expectedRegular && teamScoreA === teamScoreB) {
    if (totalPointDiffA !== 0) {
      const winnerSide: TeamBattleSide = totalPointDiffA > 0 ? 'a' : 'b';
      const margin = Math.abs(totalPointDiffA);
      return {
        teamScoreA,
        teamScoreB,
        totalPointsA,
        totalPointsB,
        totalPointDiffA,
        regularCompletedCount,
        regularTotalCount: expectedRegular,
        isComplete: true,
        earlyKnockout: false,
        cancelledSlotOrders: [],
        needsFinalBattle: false,
        needsPlayoffOrDraw: false,
        winnerSide,
        resolutionMethod: 'total_point_diff',
        resolutionNote: `Hòa ${teamScoreA}–${teamScoreB} • Thắng hiệu số (+${margin}, ${totalPointsA}–${totalPointsB})`,
      };
    }

    if (!koDreambreakerEnabled) {
      return {
        teamScoreA,
        teamScoreB,
        totalPointsA,
        totalPointsB,
        totalPointDiffA: 0,
        regularCompletedCount,
        regularTotalCount: expectedRegular,
        isComplete: false,
        earlyKnockout: false,
        cancelledSlotOrders: [],
        needsFinalBattle: false,
        needsPlayoffOrDraw: true,
        winnerSide: null,
        resolutionMethod: 'btc_golden_point_required',
        resolutionNote: `Hòa tuyệt đối ${teamScoreA}–${teamScoreB} (HS 0, ${totalPointsA}–${totalPointsB}) — Chờ BTC xác nhận Điểm Vàng`,
      };
    }

    return {
      teamScoreA,
      teamScoreB,
      totalPointsA,
      totalPointsB,
      totalPointDiffA: 0,
      regularCompletedCount,
      regularTotalCount: expectedRegular,
      isComplete: false,
      earlyKnockout: false,
      cancelledSlotOrders: [],
      needsFinalBattle: true,
      needsPlayoffOrDraw: false,
      winnerSide: null,
      resolutionMethod: 'final_battle_required',
      resolutionNote: '💥 Hòa tuyệt đối 2–2 (HS 0) — Kích hoạt FINAL BATTLE chạm 11!',
    };
  }

  return {
    teamScoreA,
    teamScoreB,
    totalPointsA,
    totalPointsB,
    totalPointDiffA,
    regularCompletedCount,
    regularTotalCount: expectedRegular,
    isComplete: false,
    earlyKnockout: false,
    cancelledSlotOrders: [],
    needsFinalBattle: false,
    needsPlayoffOrDraw: false,
    winnerSide: null,
    resolutionMethod: 'in_progress',
    resolutionNote: null,
  };
}

export interface KoGame4PointDiffHintInput {
  teamAName: string;
  teamBName: string;
  teamScoreA: number;
  teamScoreB: number;
  totalPointsA: number;
  totalPointsB: number;
  regularCompletedCount: number;
  expectedKnockoutSubMatches?: number;
  targetScore?: number;
}

export interface KoGame4PointDiffHint {
  trailingSide: TeamBattleSide;
  trailingTeamName: string;
  neededMargin: number;
  text: string;
}

/**
 * Computes a quick mental-math hint when a 4-game KO match stands at 2–1 heading into Game 4 (XD2).
 */
export function computeKoGame4PointDiffHint(
  input: KoGame4PointDiffHintInput,
): KoGame4PointDiffHint | null {
  const expected = input.expectedKnockoutSubMatches ?? 4;
  if (expected !== 4 || input.regularCompletedCount !== 3) return null;

  const isALeading21 = input.teamScoreA === 2 && input.teamScoreB === 1;
  const isBLeading21 = input.teamScoreA === 1 && input.teamScoreB === 2;
  if (!isALeading21 && !isBLeading21) return null;

  const trailingSide: TeamBattleSide = isALeading21 ? 'b' : 'a';
  const trailingTeamName = trailingSide === 'a' ? input.teamAName : input.teamBName;
  const leadingPoints = isALeading21 ? input.totalPointsA : input.totalPointsB;
  const trailingPoints = isALeading21 ? input.totalPointsB : input.totalPointsA;
  const pointLead = leadingPoints - trailingPoints;
  const neededMargin = Math.max(1, pointLead + 1);
  const targetScore = input.targetScore ?? 11;

  let text: string;
  if (pointLead < 1) {
    text = `${trailingTeamName} chỉ cần thắng game 4 để vượt hiệu số`;
  } else if (pointLead === targetScore) {
    text = `${trailingTeamName} cần thắng game 4 (${targetScore}–0) để cân bằng hiệu số (Điểm Vàng)`;
  } else {
    text = `${trailingTeamName} cần thắng game 4 cách biệt ít nhất ${neededMargin} điểm để vượt hiệu số`;
  }

  return {
    trailingSide,
    trailingTeamName,
    neededMargin,
    text,
  };
}

export interface TeamBattleStandingTeamInput {
  id: string;
  name: string;
  seed?: number | null;
}

export interface TeamBattleParentMatchInput {
  id: string;
  groupId?: string | null;
  team1Id: string | null;
  team2Id: string | null;
  winnerId?: string | null;
  status: string;
  isGroupTiebreaker?: boolean;
}

export interface TeamBattleGroupStandingRow {
  rank: number;
  teamId: string;
  teamName: string;
  matchesPlayed: number;
  teamMatchesWon: number;
  teamMatchesLost: number;
  teamPoints: number;          // Criterion 1: Tổng số điểm đồng đội (số trận con thắng)
  subMatchesWon: number;
  subMatchesLost: number;
  subMatchDiff: number;        // Criterion 2: Hiệu số trận thắng - thua
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;           // Reference info: Hiệu số điểm nhỏ (HS Điểm)
  h2hWinsInTie: number;        // Criterion 4: Kết quả đối đầu trực tiếp trong nhóm bằng điểm
  playoffWins: number;         // Kết quả trận phụ FINAL BATTLE phân hạng bảng (nếu đã đấu)
  needsPlayoffOrDraw: boolean; // Criterion 5: Bằng mọi chỉ số -> cần thi đấu FINAL BATTLE
  tie_break_note: string | null;
  tieBreakNote: string | null;
}

export const TEAM_BATTLE_FINAL_BATTLE_TIE_NOTE =
  'Bằng mọi chỉ số — Cần thi đấu FINAL BATTLE phân định thứ hạng';

/**
 * 2. calculateTeamBattleGroupStandings(teams, parentMatches, subMatches)
 * Strict 4-criterion ranking + Final Battle flag (never silent random):
 *   1. Tổng số điểm đồng đội (tổng số nội dung/trận con thắng, mỗi nội dung = 1đ)
 *   2. Hiệu số trận thắng – thua (subMatchesWon - subMatchesLost)
 *   3. Tổng số trận thắng (tổng số trận đồng đội thắng)
 *   4. Kết quả đối đầu trực tiếp (giữa các đội đang bằng cả 3 chỉ số trên)
 *   5. Nếu vẫn bằng nhau 100% -> needsPlayoffOrDraw = true + tie_break_note
 */
export function calculateTeamBattleGroupStandings(
  teams: TeamBattleStandingTeamInput[],
  parentMatches: TeamBattleParentMatchInput[],
  subMatches: TeamBattleSubMatchInput[],
): TeamBattleGroupStandingRow[] {
  const subsByParent = new Map<string, TeamBattleSubMatchInput[]>();
  for (const sm of subMatches) {
    if (!sm.parentMatchId) continue;
    const list = subsByParent.get(sm.parentMatchId) ?? [];
    list.push(sm);
    subsByParent.set(sm.parentMatchId, list);
  }

  const baseMap = new Map<string, TeamBattleGroupStandingRow>();
  for (const t of teams) {
    baseMap.set(t.id, {
      rank: 0,
      teamId: t.id,
      teamName: t.name,
      matchesPlayed: 0,
      teamMatchesWon: 0,
      teamMatchesLost: 0,
      teamPoints: 0,
      subMatchesWon: 0,
      subMatchesLost: 0,
      subMatchDiff: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      h2hWinsInTie: 0,
      playoffWins: 0,
      needsPlayoffOrDraw: false,
      tie_break_note: null,
      tieBreakNote: null,
    });
  }

  // Pairwise regular head-to-head winner map: `${winnerId}::${loserId}` -> count
  const h2hWinPairs = new Map<string, number>();
  // Pairwise group tiebreaker Final Battle winner map
  const playoffWinPairs = new Map<string, number>();

  for (const pm of parentMatches) {
    if (!pm.team1Id || !pm.team2Id) continue;
    const rowA = baseMap.get(pm.team1Id);
    const rowB = baseMap.get(pm.team2Id);
    if (!rowA || !rowB) continue;

    const pSubs = subsByParent.get(pm.id) ?? [];

    if (pm.isGroupTiebreaker) {
      const tbSub = pSubs.find((s) => s.isTiebreaker && isSubMatchDone(s.status));
      const tbWinTeamId =
        pm.winnerId ??
        (tbSub
          ? resolveSubWinner(tbSub) === 'a'
            ? pm.team1Id
            : resolveSubWinner(tbSub) === 'b'
              ? pm.team2Id
              : null
          : null);
      if (tbWinTeamId === pm.team1Id) {
        const key = `${pm.team1Id}::${pm.team2Id}`;
        playoffWinPairs.set(key, (playoffWinPairs.get(key) ?? 0) + 1);
      } else if (tbWinTeamId === pm.team2Id) {
        const key = `${pm.team2Id}::${pm.team1Id}`;
        playoffWinPairs.set(key, (playoffWinPairs.get(key) ?? 0) + 1);
      }
      continue;
    }

    let subWinsA = 0;
    let subWinsB = 0;

    for (const sm of pSubs) {
      if (sm.isTiebreaker || !isSubMatchDone(sm.status)) continue;
      const w = resolveSubWinner(sm);
      if (!w) continue;
      const pts = sm.points ?? 1;

      if (w === 'a') {
        subWinsA += 1;
        rowA.teamPoints += pts;
        rowA.subMatchesWon += 1;
        rowB.subMatchesLost += 1;
      } else {
        subWinsB += 1;
        rowB.teamPoints += pts;
        rowB.subMatchesWon += 1;
        rowA.subMatchesLost += 1;
      }

      rowA.pointsFor += sm.scoreA;
      rowA.pointsAgainst += sm.scoreB;
      rowB.pointsFor += sm.scoreB;
      rowB.pointsAgainst += sm.scoreA;
    }

    const isParentDone =
      pm.status === 'completed' ||
      pm.status === 'confirmed' ||
      pm.status === 'walkover' ||
      (pSubs.filter((s) => !s.isTiebreaker).length > 0 &&
        subWinsA + subWinsB === pSubs.filter((s) => !s.isTiebreaker).length);

    if (isParentDone) {
      rowA.matchesPlayed += 1;
      rowB.matchesPlayed += 1;

      const resolvedWinnerId =
        pm.winnerId ??
        (subWinsA > subWinsB ? pm.team1Id : subWinsB > subWinsA ? pm.team2Id : null);

      if (resolvedWinnerId === pm.team1Id) {
        rowA.teamMatchesWon += 1;
        rowB.teamMatchesLost += 1;
        const key = `${pm.team1Id}::${pm.team2Id}`;
        h2hWinPairs.set(key, (h2hWinPairs.get(key) ?? 0) + 1);
      } else if (resolvedWinnerId === pm.team2Id) {
        rowB.teamMatchesWon += 1;
        rowA.teamMatchesLost += 1;
        const key = `${pm.team2Id}::${pm.team1Id}`;
        h2hWinPairs.set(key, (h2hWinPairs.get(key) ?? 0) + 1);
      }
    }
  }

  for (const row of baseMap.values()) {
    row.subMatchDiff = row.subMatchesWon - row.subMatchesLost;
    row.pointDiff = row.pointsFor - row.pointsAgainst;
  }

  // Group into primary tie buckets on Criteria 1 + 2 + 3
  const buckets = new Map<string, TeamBattleGroupStandingRow[]>();
  for (const row of baseMap.values()) {
    const key = `${row.teamPoints}|${row.subMatchDiff}|${row.teamMatchesWon}`;
    const list = buckets.get(key) ?? [];
    list.push(row);
    buckets.set(key, list);
  }

  const orderedBucketKeys = Array.from(buckets.keys()).sort((ka, kb) => {
    const [ptsA, diffA, winsA] = ka.split('|').map(Number) as [number, number, number];
    const [ptsB, diffB, winsB] = kb.split('|').map(Number) as [number, number, number];
    if (ptsB !== ptsA) return ptsB - ptsA;
    if (diffB !== diffA) return diffB - diffA;
    return winsB - winsA;
  });

  const finalRows: TeamBattleGroupStandingRow[] = [];

  for (const bKey of orderedBucketKeys) {
    const bucket = buckets.get(bKey)!;
    if (bucket.length === 1) {
      finalRows.push(bucket[0]!);
      continue;
    }

    const tiedIds = new Set(bucket.map((r) => r.teamId));
    for (const r of bucket) {
      let h2hWins = 0;
      let pWins = 0;
      for (const otherId of tiedIds) {
        if (otherId === r.teamId) continue;
        h2hWins += h2hWinPairs.get(`${r.teamId}::${otherId}`) ?? 0;
        pWins += playoffWinPairs.get(`${r.teamId}::${otherId}`) ?? 0;
      }
      r.h2hWinsInTie = h2hWins;
      r.playoffWins = pWins;
    }

    bucket.sort((a, b) => {
      if (b.h2hWinsInTie !== a.h2hWinsInTie) return b.h2hWinsInTie - a.h2hWinsInTie;
      if (b.playoffWins !== a.playoffWins) return b.playoffWins - a.playoffWins;
      return a.teamId.localeCompare(b.teamId);
    });

    // Check remaining unresolved sub-ties inside this bucket after Criterion 4 (H2H) + Playoff
    const subTieCounts = new Map<string, number>();
    for (const r of bucket) {
      const sk = `${r.h2hWinsInTie}|${r.playoffWins}`;
      subTieCounts.set(sk, (subTieCounts.get(sk) ?? 0) + 1);
    }

    for (const r of bucket) {
      const sk = `${r.h2hWinsInTie}|${r.playoffWins}`;
      const isDeadlocked = (subTieCounts.get(sk) ?? 0) > 1 && r.matchesPlayed > 0;
      if (isDeadlocked) {
        r.needsPlayoffOrDraw = true;
        r.tie_break_note = TEAM_BATTLE_FINAL_BATTLE_TIE_NOTE;
        r.tieBreakNote = TEAM_BATTLE_FINAL_BATTLE_TIE_NOTE;
      }
      finalRows.push(r);
    }
  }

  finalRows.forEach((row, idx) => {
    row.rank = idx + 1;
  });

  return finalRows;
}

export interface TeamBattleScheduleGroupInput {
  id?: string;
  code: string;
  name: string;
  displayOrder?: number;
  teams: Array<{
    id: string;
    name: string;
    slotCode?: string;
  }>;
}

export interface TeamBattleScheduledSubMatch {
  slotOrder: number;
  subCode: string;
  subLabel: string;
  categoryType: TeamBattleSubCategory;
  courtNumber: number; // 1-based primary court index (e.g. 1..6 across 8-court venue)
}

export interface TeamBattleScheduledTeamMatch {
  turn: number;        // Lượt thi đấu (1..6 for 4 groups x 3 teams)
  round: number;       // Alias of turn for public.matches.round
  matchIndex: number;  // 1..12
  groupCode: string;
  groupName: string;
  slotLabel: string;   // e.g. 'A1–A2'
  team1Id: string;
  team1Name: string;
  team2Id: string;
  team2Name: string;
  subMatches: TeamBattleScheduledSubMatch[];
}

export interface TeamBattleGroupScheduleOptions {
  totalCourts?: number;
  primaryCourtsPerTurn?: number;
  subMatchSlots?: TeamBattleSubMatchSlotConfig[];
}

/**
 * 3. generateTeamBattleGroupSchedule(groups, options)
 * For 4 groups × 3 teams (A1..D3), produces the exact 6 turns (12 team matches = 36 sub-matches):
 *   Turn 1: A1–A2, B1–B2 (Courts 1–6)
 *   Turn 2: C1–C2, D1–D2 (Courts 1–6)
 *   Turn 3: A2–A3, B2–B3 (Courts 1–6)
 *   Turn 4: C2–C3, D2–D3 (Courts 1–6)
 *   Turn 5: A1–A3, B1–B3 (Courts 1–6)
 *   Turn 6: C1–C3, D1–D3 (Courts 1–6)
 * Generalizes cleanly to any other group count / team count without team or court collisions.
 */
export function generateTeamBattleGroupSchedule(
  groups: TeamBattleScheduleGroupInput[],
  options: TeamBattleGroupScheduleOptions = {},
): TeamBattleScheduledTeamMatch[] {
  const subSlots =
    options.subMatchSlots && options.subMatchSlots.length > 0
      ? options.subMatchSlots
      : DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG.group_sub_matches;

  const subsPerMatch = subSlots.length;
  const totalCourts = Math.max(subsPerMatch, options.totalCourts ?? 8);
  const primaryCourts = Math.min(
    totalCourts,
    Math.max(subsPerMatch, options.primaryCourtsPerTurn ?? 6),
  );
  const maxMatchesPerTurn = Math.max(1, Math.floor(primaryCourts / subsPerMatch));

  const sortedGroups = [...groups].sort(
    (a, b) => (a.displayOrder ?? a.code.charCodeAt(0)) - (b.displayOrder ?? b.code.charCodeAt(0)),
  );

  // Exact 4 groups × 3 teams 5H Dawn Cup 6-turn pattern (zero consecutive turns for any team)
  if (
    sortedGroups.length === 4 &&
    sortedGroups.every((g) => g.teams.length === 3) &&
    maxMatchesPerTurn >= 2
  ) {
    const [gA, gB, gC, gD] = sortedGroups as [
      TeamBattleScheduleGroupInput,
      TeamBattleScheduleGroupInput,
      TeamBattleScheduleGroupInput,
      TeamBattleScheduleGroupInput,
    ];

    const pairDefs: Array<{
      turn: number;
      group: TeamBattleScheduleGroupInput;
      idx1: number;
      idx2: number;
    }> = [
      { turn: 1, group: gA, idx1: 0, idx2: 1 },
      { turn: 1, group: gB, idx1: 0, idx2: 1 },
      { turn: 2, group: gC, idx1: 0, idx2: 1 },
      { turn: 2, group: gD, idx1: 0, idx2: 1 },
      { turn: 3, group: gA, idx1: 1, idx2: 2 },
      { turn: 3, group: gB, idx1: 1, idx2: 2 },
      { turn: 4, group: gC, idx1: 1, idx2: 2 },
      { turn: 4, group: gD, idx1: 1, idx2: 2 },
      { turn: 5, group: gA, idx1: 0, idx2: 2 },
      { turn: 5, group: gB, idx1: 0, idx2: 2 },
      { turn: 6, group: gC, idx1: 0, idx2: 2 },
      { turn: 6, group: gD, idx1: 0, idx2: 2 },
    ];

    const turnCourtCursor = new Map<number, number>();
    return pairDefs.map((def, i) => {
      const t1 = def.group.teams[def.idx1]!;
      const t2 = def.group.teams[def.idx2]!;
      const code1 = t1.slotCode ?? `${def.group.code}${def.idx1 + 1}`;
      const code2 = t2.slotCode ?? `${def.group.code}${def.idx2 + 1}`;
      const startCourt = turnCourtCursor.get(def.turn) ?? 1;

      const subMatches: TeamBattleScheduledSubMatch[] = subSlots.map((slot, sIdx) => ({
        slotOrder: slot.slot,
        subCode: slot.code,
        subLabel: slot.label,
        categoryType: slot.category,
        courtNumber: ((startCourt - 1 + sIdx) % primaryCourts) + 1,
      }));

      turnCourtCursor.set(def.turn, startCourt + subsPerMatch);

      return {
        turn: def.turn,
        round: def.turn,
        matchIndex: i + 1,
        groupCode: def.group.code,
        groupName: def.group.name,
        slotLabel: `${code1}–${code2}`,
        team1Id: t1.id,
        team1Name: t1.name,
        team2Id: t2.id,
        team2Name: t2.name,
        subMatches,
      };
    });
  }

  // Generalized multi-group scheduler for arbitrary groupCount & team sizes
  const perGroupRounds = sortedGroups.map((g) => {
    const slotMap = new Map(
      g.teams.map((t, idx) => [
        t.id,
        { team: t, slotCode: t.slotCode ?? `${g.code}${idx + 1}` },
      ]),
    );
    const rounds = circleMethodRounds(g.teams.map((t) => t.id as UUID));
    return rounds.map((pairs) =>
      pairs
        .filter(([id1, id2]) => Boolean(id1 && id2))
        .map(([id1, id2]) => {
          const s1 = slotMap.get(id1!)!;
          const s2 = slotMap.get(id2!)!;
          return {
            group: g,
            t1: s1.team,
            t2: s2.team,
            slotLabel: `${s1.slotCode}–${s2.slotCode}`,
          };
        }),
    );
  });

  const maxRoundDepth = perGroupRounds.reduce((mx, r) => Math.max(mx, r.length), 0);
  const rawQueue: Array<{
    group: TeamBattleScheduleGroupInput;
    t1: { id: string; name: string };
    t2: { id: string; name: string };
    slotLabel: string;
  }> = [];

  for (let rIdx = 0; rIdx < maxRoundDepth; rIdx++) {
    for (let gIdx = 0; gIdx < perGroupRounds.length; gIdx++) {
      const roundMatches = perGroupRounds[gIdx]?.[rIdx] ?? [];
      for (const m of roundMatches) {
        rawQueue.push(m);
      }
    }
  }

  // Pack into turns respecting maxMatchesPerTurn and zero team collision within any turn
  const turns: Array<typeof rawQueue> = [];
  for (const item of rawQueue) {
    let placed = false;
    for (const turnBucket of turns) {
      if (turnBucket.length >= maxMatchesPerTurn) continue;
      const hasCollision = turnBucket.some(
        (existing) =>
          existing.t1.id === item.t1.id ||
          existing.t1.id === item.t2.id ||
          existing.t2.id === item.t1.id ||
          existing.t2.id === item.t2.id,
      );
      if (!hasCollision) {
        turnBucket.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) {
      turns.push([item]);
    }
  }

  const result: TeamBattleScheduledTeamMatch[] = [];
  let matchIndex = 1;
  turns.forEach((turnBucket, tIdx) => {
    const turnNumber = tIdx + 1;
    let courtCursor = 1;
    for (const m of turnBucket) {
      const subMatches: TeamBattleScheduledSubMatch[] = subSlots.map((slot, sIdx) => ({
        slotOrder: slot.slot,
        subCode: slot.code,
        subLabel: slot.label,
        categoryType: slot.category,
        courtNumber: ((courtCursor - 1 + sIdx) % primaryCourts) + 1,
      }));
      courtCursor += subsPerMatch;

      result.push({
        turn: turnNumber,
        round: turnNumber,
        matchIndex: matchIndex++,
        groupCode: m.group.code,
        groupName: m.group.name,
        slotLabel: m.slotLabel,
        team1Id: m.t1.id,
        team1Name: m.t1.name,
        team2Id: m.t2.id,
        team2Name: m.t2.name,
        subMatches,
      });
    }
  });

  return result;
}
