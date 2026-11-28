// ============================================================================
// Tests: Score Validators
// ============================================================================

import { describe, it, expect } from 'vitest';
import {
  validateGameScore,
  validateMatchScore,
  isMatchComplete,
  determineMatchWinner,
} from '../src/validators/score.js';
import { type GameScore, type ScoringRules, DEFAULT_SCORING_RULES } from '../src/types.js';

function gs(game: number, s1: number, s2: number): GameScore {
  return { game, team1Score: s1, team2Score: s2 };
}

// --- Standard rules: 11 điểm, win by 2, no cap, best-of-3 ---
const std = DEFAULT_SCORING_RULES;

// --- With cap: 11 điểm, win by 2, cap 15 ---
const withCap: ScoringRules = {
  ...DEFAULT_SCORING_RULES,
  maxPoints: 15,
};

// --- No win-by-two: 11 điểm, không cần hơn 2 ---
const noWinByTwo: ScoringRules = {
  ...DEFAULT_SCORING_RULES,
  mustWinByTwo: false,
};

// --- Best of 5 ---
const bestOf5: ScoringRules = {
  ...DEFAULT_SCORING_RULES,
  gamesPerMatch: 5,
};

describe('validateGameScore', () => {
  describe('standard rules (11 pts, win by 2, no cap)', () => {
    it('11-5 → valid', () => {
      expect(validateGameScore(gs(1, 11, 5), std).valid).toBe(true);
    });

    it('11-9 → valid', () => {
      expect(validateGameScore(gs(1, 11, 9), std).valid).toBe(true);
    });

    it('12-10 → valid (deuce → win by 2)', () => {
      expect(validateGameScore(gs(1, 12, 10), std).valid).toBe(true);
    });

    it('15-13 → valid (extended deuce)', () => {
      expect(validateGameScore(gs(1, 15, 13), std).valid).toBe(true);
    });

    it('11-10 → invalid (not win by 2)', () => {
      const result = validateGameScore(gs(1, 11, 10), std);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    it('10-8 → invalid (nobody reached 11)', () => {
      const result = validateGameScore(gs(1, 10, 8), std);
      expect(result.valid).toBe(false);
    });

    it('0-0 → invalid', () => {
      expect(validateGameScore(gs(1, 0, 0), std).valid).toBe(false);
    });

    it('điểm âm → invalid', () => {
      expect(validateGameScore(gs(1, -1, 5), std).valid).toBe(false);
    });

    it('5-11 → valid (team2 wins)', () => {
      expect(validateGameScore(gs(1, 5, 11), std).valid).toBe(true);
    });

    it('13-11 → valid', () => {
      expect(validateGameScore(gs(1, 13, 11), std).valid).toBe(true);
    });
  });

  describe('with cap (11 pts, win by 2, cap 15)', () => {
    it('15-14 → valid (at cap, win by 1 is enough)', () => {
      expect(validateGameScore(gs(1, 15, 14), withCap).valid).toBe(true);
    });

    it('15-13 → valid', () => {
      expect(validateGameScore(gs(1, 15, 13), withCap).valid).toBe(true);
    });

    it('12-10 → valid (win by 2 before cap)', () => {
      expect(validateGameScore(gs(1, 12, 10), withCap).valid).toBe(true);
    });

    it('16-14 → invalid (exceeds cap)', () => {
      expect(validateGameScore(gs(1, 16, 14), withCap).valid).toBe(false);
    });
  });

  describe('no win-by-two', () => {
    it('11-10 → valid (no win by 2 required)', () => {
      expect(validateGameScore(gs(1, 11, 10), noWinByTwo).valid).toBe(true);
    });

    it('12-10 → invalid (winner must be exactly 11)', () => {
      expect(validateGameScore(gs(1, 12, 10), noWinByTwo).valid).toBe(false);
    });
  });
});

describe('validateMatchScore', () => {
  it('best-of-3: 2-0 (2 games) → valid', () => {
    const scores = [gs(1, 11, 5), gs(2, 11, 7)];
    expect(validateMatchScore(scores, std).valid).toBe(true);
  });

  it('best-of-3: 2-1 (3 games) → valid', () => {
    const scores = [gs(1, 11, 5), gs(2, 7, 11), gs(3, 11, 9)];
    expect(validateMatchScore(scores, std).valid).toBe(true);
  });

  it('best-of-3: 4 games → invalid (quá nhiều)', () => {
    const scores = [gs(1, 11, 5), gs(2, 7, 11), gs(3, 11, 9), gs(4, 11, 3)];
    expect(validateMatchScore(scores, std).valid).toBe(false);
  });

  it('best-of-3: game thừa sau khi đã có winner → invalid', () => {
    // 2-0 rồi chơi thêm 1 game
    const scores = [gs(1, 11, 5), gs(2, 11, 7), gs(3, 11, 9)];
    const result = validateMatchScore(scores, std);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('không cần game thêm'))).toBe(true);
  });

  it('best-of-5: 3-2 (5 games) → valid', () => {
    const scores = [
      gs(1, 11, 5),
      gs(2, 7, 11),
      gs(3, 11, 9),
      gs(4, 8, 11),
      gs(5, 11, 6),
    ];
    expect(validateMatchScore(scores, bestOf5).valid).toBe(true);
  });

  it('no games → invalid', () => {
    expect(validateMatchScore([], std).valid).toBe(false);
  });

  it('game index sai thứ tự → invalid', () => {
    const scores = [gs(1, 11, 5), gs(3, 11, 7)]; // game 3 thay vì 2
    const result = validateMatchScore(scores, std);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('số thứ tự sai'))).toBe(true);
  });
});

describe('isMatchComplete', () => {
  it('best-of-3: 2-0 → complete', () => {
    expect(isMatchComplete([gs(1, 11, 5), gs(2, 11, 7)], std)).toBe(true);
  });

  it('best-of-3: 1-1 → not complete', () => {
    expect(isMatchComplete([gs(1, 11, 5), gs(2, 7, 11)], std)).toBe(false);
  });

  it('best-of-3: 1-0 → not complete', () => {
    expect(isMatchComplete([gs(1, 11, 5)], std)).toBe(false);
  });

  it('best-of-1: 1-0 → complete', () => {
    const bestOf1: ScoringRules = { ...std, gamesPerMatch: 1 };
    expect(isMatchComplete([gs(1, 11, 5)], bestOf1)).toBe(true);
  });

  it('0 games → not complete', () => {
    expect(isMatchComplete([], std)).toBe(false);
  });
});

describe('determineMatchWinner', () => {
  it('team1 thắng 2-0 → returns 1', () => {
    expect(determineMatchWinner([gs(1, 11, 5), gs(2, 11, 7)], std)).toBe(1);
  });

  it('team2 thắng 2-1 → returns 2', () => {
    expect(
      determineMatchWinner(
        [gs(1, 11, 5), gs(2, 7, 11), gs(3, 8, 11)],
        std,
      ),
    ).toBe(2);
  });

  it('1-1 → returns null', () => {
    expect(
      determineMatchWinner([gs(1, 11, 5), gs(2, 7, 11)], std),
    ).toBeNull();
  });

  it('no games → returns null', () => {
    expect(determineMatchWinner([], std)).toBeNull();
  });
});
