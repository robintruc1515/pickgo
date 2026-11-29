import { describe, expect, it } from 'vitest';
import {
  computeCompetitiveScore,
  computeDoublesMmrDelta,
  computeMarginMultiplier,
  computePassLevel,
  getEloKFactor,
  INITIAL_MMR,
  resolveRankFromXp,
} from '../src/rank-engine';

describe('rank-engine', () => {
  it('selects K-factor 40 / 24 / 16 based on matches played', () => {
    expect(getEloKFactor(0)).toBe(40);
    expect(getEloKFactor(9)).toBe(40);
    expect(getEloKFactor(10)).toBe(24);
    expect(getEloKFactor(29)).toBe(24);
    expect(getEloKFactor(30)).toBe(16);
  });

  it('clamps margin multiplier between 0.85 and 1.20', () => {
    expect(computeMarginMultiplier(0, 1)).toBe(0.85);
    expect(computeMarginMultiplier(20, 1)).toBe(1.2);
  });

  it('computes symmetric MMR delta for equal-experience doubles teams', () => {
    const res = computeDoublesMmrDelta({
      team1Mmrs: [INITIAL_MMR, INITIAL_MMR],
      team2Mmrs: [INITIAL_MMR, INITIAL_MMR],
      team1Won: true,
      team1MatchesPlayedAvg: 5,
      team2MatchesPlayedAvg: 5,
      pointDiff: 6,
      gamesPlayed: 1,
    });
    expect(res.expectedTeam1).toBe(0.5);
    expect(res.team1Delta).toBeGreaterThan(0);
    expect(res.team1Delta).toBe(-res.team2Delta);
  });

  it('computes 80/20 Competitive Score independently from PVNA/skill_tier', () => {
    expect(computeCompetitiveScore(1100, 200, 1.5)).toBe(460); // 0.8*500 + 0.2*300
  });

  it('resolves 50-level rank progression from XP', () => {
    expect(resolveRankFromXp(0)).toMatchObject({ level: 1, label: 'Rookie V' });
    expect(resolveRankFromXp(28910)).toMatchObject({ level: 50, label: 'Legend I', nextLevelXp: null });
  });

  it('computes 30-level Rank Pass separately from Rank XP', () => {
    expect(computePassLevel(250, 30, 100)).toEqual({
      level: 3,
      currentLevelXp: 50,
      nextLevelXp: 100,
    });
    expect(computePassLevel(5000, 30, 100).level).toBe(30);
  });
});
