import { describe, expect, it } from 'vitest';
import {
  calculateWaterDrinkCount,
  computeClubWaterLeaderboard,
  computeWaterRecipients,
  determineWaterMatchWinner,
  evaluateWaterSetCompletion,
  formatWaterScoringRuleBadge,
  formatWaterZaloText,
  getWaterCapOptions,
  normalizeWaterScoringRules,
  shuffleDoublesPairIds,
  type WaterMatchSummaryInput,
} from '../water-match.js';

describe('Water Match ("Kèo Nước") Engine Helpers', () => {
  it('computes drink counts accurately by format and referee presence', () => {
    expect(calculateWaterDrinkCount('doubles', true)).toBe(3);
    expect(calculateWaterDrinkCount('doubles', false)).toBe(2);
    expect(calculateWaterDrinkCount('singles', true)).toBe(2);
    expect(calculateWaterDrinkCount('singles', false)).toBe(1);
    expect(calculateWaterDrinkCount('doubles', true, ['winner'])).toBe(2);
  });

  it('evaluates target_score and win_by_two finish rules properly', () => {
    const simple = evaluateWaterSetCompletion(11, 9, {
      target_score: 11,
      win_by_two: false,
    });
    expect(simple.canFinish).toBe(true);
    expect(simple.winByTwoWarning).toBe(false);
    expect(simple.leadingSide).toBe('a');

    const tiedAtDeuce = evaluateWaterSetCompletion(11, 10, {
      target_score: 11,
      win_by_two: true,
    });
    expect(tiedAtDeuce.reachedTarget).toBe(true);
    expect(tiedAtDeuce.winByTwoWarning).toBe(true);
    expect(tiedAtDeuce.canFinish).toBe(false);

    const wonByTwo = evaluateWaterSetCompletion(12, 10, {
      target_score: 11,
      win_by_two: true,
    });
    expect(wonByTwo.winByTwoWarning).toBe(false);
    expect(wonByTwo.cappedFinish).toBe(false);
    expect(wonByTwo.canFinish).toBe(true);
    expect(wonByTwo.leadingSide).toBe('a');

    // Win-by-two with cap_score = 15 (sudden death at 15)
    const waitingBeforeCap = evaluateWaterSetCompletion(14, 13, {
      target_score: 11,
      win_by_two: true,
      cap_score: 15,
    });
    expect(waitingBeforeCap.canFinish).toBe(false);
    expect(waitingBeforeCap.winByTwoWarning).toBe(true);

    const cappedWinner = evaluateWaterSetCompletion(15, 14, {
      target_score: 11,
      win_by_two: true,
      cap_score: 15,
    });
    expect(cappedWinner.cappedFinish).toBe(true);
    expect(cappedWinner.winByTwoWarning).toBe(false);
    expect(cappedWinner.canFinish).toBe(true);
    expect(cappedWinner.leadingSide).toBe('a');
  });

  it('normalizes Rally vs Quốc tế (Side-out) scoring rules and formats rule badges cleanly', () => {
    expect(normalizeWaterScoringRules(null)).toEqual({
      scoring_mode: 'side_out',
      rally_scoring: false,
      best_of_sets: 1,
      target_score: 11,
      win_by_two: false,
      cap_score: null,
    });

    const rally15 = normalizeWaterScoringRules({
      scoring_mode: 'rally',
      target_score: 15,
      win_by_two: true,
      cap_score: 17,
      best_of_sets: 3,
    });
    expect(rally15.rally_scoring).toBe(true);
    expect(formatWaterScoringRuleBadge(rally15)).toBe(
      'Rally · Chạm 15 · Cách 2 · Trần 17 · Bo3',
    );
    expect(getWaterCapOptions(11)).toEqual([null, 13, 15]);
    expect(getWaterCapOptions(15)).toEqual([null, 17, 20]);
  });

  it('determines winners for Bo1 and Bo3 formats and rejects ties', () => {
    expect(
      determineWaterMatchWinner([{ set_number: 1, score_a: 11, score_b: 8 }], 1),
    ).toBe('a');
    expect(
      determineWaterMatchWinner([{ set_number: 1, score_a: 10, score_b: 10 }], 1),
    ).toBeNull();
    expect(
      determineWaterMatchWinner(
        [
          { set_number: 1, score_a: 11, score_b: 6 },
          { set_number: 2, score_a: 8, score_b: 11 },
          { set_number: 3, score_a: 11, score_b: 9 },
        ],
        3,
      ),
    ).toBe('a');
  });

  it('computes recipients, shuffles pairs 1-tap, and computes leaderboard cleanly', () => {
    const shuffled = shuffleDoublesPairIds(['a1', 'a2'], ['b1', 'b2']);
    expect(shuffled).toEqual({
      teamAIds: ['a1', 'b1'],
      teamBIds: ['a2', 'b2'],
    });

    const sampleMatch: WaterMatchSummaryInput = {
      id: 'm1',
      courtLabel: 'Sân 1',
      matchFormat: 'doubles',
      status: 'completed',
      winnerSide: 'a',
      treatStatus: 'pending',
      sets: [{ set_number: 1, score_a: 11, score_b: 7 }],
      drinkRule: {
        loser_pays_for: ['winner', 'referee'],
        item_label: 'Revive / Pocari',
        drink_count: 3,
      },
      playedAt: '2026-12-02T02:00:00.000Z',
      participants: [
        { playerId: 'p1', displayName: 'Quyết', role: 'team_a' },
        { playerId: 'p2', displayName: 'Hiền', role: 'team_a' },
        { playerId: 'p3', displayName: 'Chiến', role: 'team_b' },
        { playerId: 'p4', displayName: 'Diệu', role: 'team_b' },
        { playerId: 'p5', displayName: 'Trúc Lê', role: 'referee' },
      ],
    };

    const recipients = computeWaterRecipients(sampleMatch);
    expect(recipients.map((r) => r.playerId)).toEqual(['p1', 'p2', 'p5']);

    const lb = computeClubWaterLeaderboard([sampleMatch]);
    expect(lb.topHunters.map((h) => h.displayName)).toEqual(['Quyết', 'Hiền']);
    expect(lb.topSponsors[0]?.drinksTreated).toBe(1.5);
    expect(lb.topReferees[0]?.displayName).toBe('Trúc Lê');
    expect(lb.topReferees[0]?.drinksWon).toBe(1);
  });

  it('formats Zalo share text cleanly using only sports-social wording', () => {
    const match: WaterMatchSummaryInput = {
      id: 'm2',
      courtLabel: 'Sân 2',
      matchFormat: 'doubles',
      status: 'completed',
      winnerSide: 'b',
      treatStatus: 'settled',
      sets: [{ set_number: 1, score_a: 6, score_b: 11 }],
      drinkRule: {
        loser_pays_for: ['winner', 'referee'],
        item_label: 'Nước dừa tươi',
        drink_count: 3,
      },
      playedAt: '2026-12-02T02:00:00.000Z',
      participants: [
        { playerId: 'p1', displayName: 'Hùng', role: 'team_a' },
        { playerId: 'p2', displayName: 'Lan', role: 'team_a' },
        { playerId: 'p3', displayName: 'Trúc Lê', role: 'team_b' },
        { playerId: 'p4', displayName: 'Ni', role: 'team_b' },
        { playerId: 'p5', displayName: 'Hưng', role: 'referee' },
      ],
    };

    const text = formatWaterZaloText(match, 'Gáy Sớm Club');
    expect(text).toContain('KÈO NƯỚC PICKGO');
    expect(text).toContain('Trúc Lê – Ni (11–6)');
    expect(text).toContain('mời 3 phần Nước dừa tươi cho Đội thắng + Trọng tài');
    expect(text).toContain('Đã mời đủ nước');
    // App Store safety: zero gambling words
    expect(text.toLowerCase()).not.toMatch(/cá cược|đặt cược|ăn tiền|đánh độ|tiền mặt/);
  });
});
