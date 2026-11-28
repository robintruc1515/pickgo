// ============================================================================
// Score Validators – Kiểm tra tỷ số hợp lệ theo scoring_rules
// ============================================================================
// - validateGameScore:  kiểm tra 1 game score
// - validateMatchScore: kiểm tra toàn bộ trận (tất cả game)
// - isMatchComplete:    trận đã kết thúc chưa (đủ game thắng)
// - determineMatchWinner: xác định đội thắng trận
// ============================================================================

import {
  type UUID,
  type GameScore,
  type ScoringRules,
  type ScoreValidationResult,
} from '../types.js';

/**
 * Kiểm tra 1 game score có hợp lệ không.
 *
 * Luật:
 * 1. Cả 2 score >= 0
 * 2. Phải có đúng 1 bên >= pointsToWin
 * 3. Nếu mustWinByTwo: bên thắng phải hơn bên thua >= 2 điểm
 *    HOẶC nếu có maxPoints: bên thắng đạt đúng maxPoints
 * 4. Bên thua < pointsToWin (trừ khi mustWinByTwo & cả 2 >= pointsToWin - 1)
 */
export function validateGameScore(
  score: GameScore,
  rules: ScoringRules,
): ScoreValidationResult {
  const errors: string[] = [];
  const { team1Score: s1, team2Score: s2 } = score;
  const { pointsToWin, mustWinByTwo, maxPoints } = rules;

  // Basic: non-negative
  if (s1 < 0 || s2 < 0) {
    errors.push('Điểm không được âm');
    return { valid: false, errors };
  }

  // Both zero
  if (s1 === 0 && s2 === 0) {
    errors.push('Cả hai đội đều 0 điểm');
    return { valid: false, errors };
  }

  const high = Math.max(s1, s2);
  const low = Math.min(s1, s2);
  const diff = high - low;

  // Winner must reach pointsToWin
  if (high < pointsToWin) {
    errors.push(`Chưa có đội nào đạt ${pointsToWin} điểm`);
    return { valid: false, errors };
  }

  if (mustWinByTwo) {
    if (maxPoints !== null) {
      // Với cap: khi cả 2 đạt pointsToWin-1, phải thắng bằng 2 hoặc đạt maxPoints
      if (high === maxPoints) {
        // Valid: ai đạt cap thì thắng (chỉ cần hơn 1)
        if (diff < 1) {
          errors.push(`Khi đạt điểm tối đa (${maxPoints}), phải hơn đối thủ ít nhất 1 điểm`);
        }
        if (low > maxPoints) {
          errors.push(`Điểm không thể vượt ${maxPoints}`);
        }
      } else if (high > maxPoints) {
        errors.push(`Điểm không thể vượt ${maxPoints}`);
      } else {
        // Chưa đến cap → phải thắng by 2
        if (diff < 2) {
          errors.push(`Phải thắng cách biệt ít nhất 2 điểm (hoặc đạt ${maxPoints})`);
        }
        // Nếu thắng by >= 2 thì bên thắng = pointsToWin (hoặc hơn nếu từ deuce)
        if (high > pointsToWin && low < pointsToWin - 1) {
          errors.push(`Tỷ số không hợp lệ: ${high}-${low}`);
        }
      }
    } else {
      // Không cap: phải thắng by 2
      if (diff < 2 && high >= pointsToWin) {
        // e.g. 11-10 khi mustWinByTwo — invalid
        errors.push('Phải thắng cách biệt ít nhất 2 điểm');
      }
      // Bên thắng hoặc = pointsToWin (nếu low <= pointsToWin-2)
      // hoặc = low + 2 (nếu deuce)
      if (high > pointsToWin && low < pointsToWin - 1) {
        errors.push(`Tỷ số không hợp lệ: ${high}-${low}`);
      }
    }
  } else {
    // Không mustWinByTwo: bên thắng đạt đúng pointsToWin
    if (high !== pointsToWin) {
      errors.push(`Bên thắng phải đạt đúng ${pointsToWin} điểm`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Kiểm tra toàn bộ match score.
 *
 * Luật:
 * 1. Mỗi game phải hợp lệ (validateGameScore)
 * 2. Số game index (game field) phải liên tục 1, 2, 3, ...
 * 3. Trận kết thúc khi 1 đội đạt ceil(gamesPerMatch / 2) game thắng
 *    → không được có game thừa sau khi đã có winner
 */
export function validateMatchScore(
  scores: GameScore[],
  rules: ScoringRules,
): ScoreValidationResult {
  const errors: string[] = [];
  const gamesToWin = Math.ceil(rules.gamesPerMatch / 2);

  if (scores.length === 0) {
    errors.push('Chưa có game nào');
    return { valid: false, errors };
  }

  if (scores.length > rules.gamesPerMatch) {
    errors.push(
      `Tối đa ${rules.gamesPerMatch} game, nhưng có ${scores.length}`,
    );
    return { valid: false, errors };
  }

  // Validate each game
  let team1Wins = 0;
  let team2Wins = 0;
  let matchDecided = false;

  for (let i = 0; i < scores.length; i++) {
    const gs = scores[i];

    // Check game index
    if (gs.game !== i + 1) {
      errors.push(`Game ${i + 1} có số thứ tự sai: ${gs.game}`);
    }

    // Validate individual game
    const gameResult = validateGameScore(gs, rules);
    if (!gameResult.valid) {
      errors.push(`Game ${gs.game}: ${gameResult.errors.join('; ')}`);
      continue;
    }

    if (matchDecided) {
      errors.push(`Game ${gs.game}: trận đã có kết quả, không cần game thêm`);
      continue;
    }

    // Count wins
    if (gs.team1Score > gs.team2Score) team1Wins++;
    else team2Wins++;

    if (team1Wins >= gamesToWin || team2Wins >= gamesToWin) {
      matchDecided = true;
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Kiểm tra trận đã hoàn thành chưa (1 đội đã đạt đủ game thắng).
 */
export function isMatchComplete(
  scores: GameScore[],
  rules: ScoringRules,
): boolean {
  const gamesToWin = Math.ceil(rules.gamesPerMatch / 2);
  let team1Wins = 0;
  let team2Wins = 0;

  for (const gs of scores) {
    if (gs.team1Score > gs.team2Score) team1Wins++;
    else if (gs.team2Score > gs.team1Score) team2Wins++;
  }

  return team1Wins >= gamesToWin || team2Wins >= gamesToWin;
}

/**
 * Xác định đội thắng trận. Trả về null nếu chưa hoàn thành.
 * Trả về 1 (team1 thắng) hoặc 2 (team2 thắng).
 */
export function determineMatchWinner(
  scores: GameScore[],
  rules: ScoringRules,
): 1 | 2 | null {
  const gamesToWin = Math.ceil(rules.gamesPerMatch / 2);
  let team1Wins = 0;
  let team2Wins = 0;

  for (const gs of scores) {
    if (gs.team1Score > gs.team2Score) team1Wins++;
    else if (gs.team2Score > gs.team1Score) team2Wins++;
  }

  if (team1Wins >= gamesToWin) return 1;
  if (team2Wins >= gamesToWin) return 2;
  return null;
}
