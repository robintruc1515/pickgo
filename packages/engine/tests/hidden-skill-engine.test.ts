import { describe, it, expect } from 'vitest';
import {
  computeDoublesTeamStrength,
  computeReliabilityScore,
  getKFactorFromReliability,
  evaluateTierWithHysteresis,
  computeMatchRatingUpdate,
  rankClubTopThree,
} from '../src/hidden-skill-engine.js';

describe('hidden-skill-engine', () => {
  it('tính sức mạnh cặp đôi theo trọng số 0.4 * max + 0.6 * min', () => {
    expect(computeDoublesTeamStrength(1100, 900)).toBe(980);
    expect(computeDoublesTeamStrength(900, 1100)).toBe(980);
    expect(computeDoublesTeamStrength(1000, 1000)).toBe(1000);
  });

  it('tính reliability_score (1..100) và ánh xạ K = 40 / 24 / 16', () => {
    const lowRel = computeReliabilityScore({
      matchesLast12Months: 2,
      distinctPeers: 3,
      daysSinceLastMatch: 5,
    });
    expect(lowRel).toBeLessThan(40);
    expect(getKFactorFromReliability(lowRel)).toBe(40);

    const midRel = computeReliabilityScore({
      matchesLast12Months: 15,
      distinctPeers: 10,
      daysSinceLastMatch: 10,
    });
    expect(midRel).toBeGreaterThanOrEqual(40);
    expect(midRel).toBeLessThan(75);
    expect(getKFactorFromReliability(midRel)).toBe(24);

    const highRel = computeReliabilityScore({
      matchesLast12Months: 25,
      distinctPeers: 15,
      daysSinceLastMatch: 3,
    });
    expect(highRel).toBe(100);
    expect(getKFactorFromReliability(highRel)).toBe(16);
  });

  it('áp dụng vùng đệm Hysteresis ±15 chống nhảy bậc liên tục', () => {
    // Đang tier_2, lên 1014 chưa lên tier_3 (>= 1015)
    expect(evaluateTierWithHysteresis('tier_2', 1014)).toBe('tier_2');
    expect(evaluateTierWithHysteresis('tier_2', 1015)).toBe('tier_3');

    // Đang tier_3, tụt xuống 986 vẫn giữ tier_3 (< 985 mới xuống tier_2)
    expect(evaluateTierWithHysteresis('tier_3', 986)).toBe('tier_3');
    expect(evaluateTierWithHysteresis('tier_3', 984)).toBe('tier_2');

    // Đang tier_3 -> tier_4 tại >= 1095; tụt về tier_3 tại < 1065
    expect(evaluateTierWithHysteresis('tier_3', 1094)).toBe('tier_3');
    expect(evaluateTierWithHysteresis('tier_3', 1095)).toBe('tier_4');
    expect(evaluateTierWithHysteresis('tier_4', 1066)).toBe('tier_4');
    expect(evaluateTierWithHysteresis('tier_4', 1064)).toBe('tier_3');
  });

  it('loại bỏ hoàn toàn Kèo Nước (water_match, M=0) và đảm bảo Win-Floor (+1 / -1) + MarginCap', () => {
    const waterUpdates = computeMatchRatingUpdate({
      teamA: [
        { playerId: 'p1', mmr: 1000, reliabilityScore: 50, currentTier: 'tier_3' },
        { playerId: 'p2', mmr: 1000, reliabilityScore: 50, currentTier: 'tier_3' },
      ],
      teamB: [
        { playerId: 'p3', mmr: 1000, reliabilityScore: 50, currentTier: 'tier_3' },
        { playerId: 'p4', mmr: 1000, reliabilityScore: 50, currentTier: 'tier_3' },
      ],
      pointsA: 11,
      pointsB: 5,
      winnerSide: 'A',
      source: 'water_match',
    });
    expect(waterUpdates.every((u) => u.mmrDelta === 0 && u.matchWeightM === 0)).toBe(true);

    // Chênh lệch > 350 điểm mà đội mạnh thắng -> kích hoạt MarginCap = 0.5 và vẫn giữ Win-Floor >= +1 / <= -1
    const mismatchUpdates = computeMatchRatingUpdate({
      teamA: [
        { playerId: 'p1', mmr: 1300, reliabilityScore: 80, currentTier: 'tier_4' },
        { playerId: 'p2', mmr: 1300, reliabilityScore: 80, currentTier: 'tier_4' },
      ],
      teamB: [
        { playerId: 'p3', mmr: 850, reliabilityScore: 80, currentTier: 'tier_1' },
        { playerId: 'p4', mmr: 850, reliabilityScore: 80, currentTier: 'tier_1' },
      ],
      pointsA: 11,
      pointsB: 2,
      winnerSide: 'A',
      source: 'tournament_rr',
    });
    expect(mismatchUpdates[0].mmrDelta).toBeGreaterThanOrEqual(1);
    expect(mismatchUpdates[2].mmrDelta).toBeLessThanOrEqual(-1);
  });

  it('xếp Top 1-2-3 CLB yêu cầu tối thiểu 3 trận xác minh và tie-breaker chuẩn', () => {
    const ranked = rankClubTopThree([
      { playerId: 'newbie', hiddenMmr: 1200, reliabilityScore: 10, verifiedMatchesCount: 2 },
      { playerId: 'p-b', hiddenMmr: 1080, reliabilityScore: 60, verifiedMatchesCount: 10 },
      { playerId: 'p-a', hiddenMmr: 1080, reliabilityScore: 80, verifiedMatchesCount: 12 },
      { playerId: 'p-c', hiddenMmr: 1050, reliabilityScore: 50, verifiedMatchesCount: 5 },
      { playerId: 'p-d', hiddenMmr: 990, reliabilityScore: 90, verifiedMatchesCount: 20 },
    ]);

    expect(ranked).toEqual([
      { playerId: 'p-a', topRank: 1, titleLabel: 'Đỉnh Bảng CLB' },
      { playerId: 'p-b', topRank: 2, titleLabel: 'Nhì Bảng CLB' },
      { playerId: 'p-c', topRank: 3, titleLabel: 'Top 3 Bảng CLB' },
    ]);
  });
});
