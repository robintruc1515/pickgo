import { describe, it, expect } from 'vitest';
import {
  REVEAL_PACE_SPECS,
  evaluateReelCardFloat,
  preDrawFeasibilityCheck,
  runPartnerDraw,
  shouldReplayLiveDraw,
  type PartnerDrawPlayer,
} from '../partner-draw.js';
import { makeCanonicalPairKey } from '../blacklist-pair-draw.js';

// 14 VĐV CLB Gáy Sớm (8 Nam, 6 Nữ) — đúng ca thực tế
const ROSTER_14: PartnerDrawPlayer[] = [
  { id: 'p01', displayName: 'Thắng Lợi', gender: 'male', skillTier: 'advanced' },
  { id: 'p02', displayName: 'Đán Đặng', gender: 'male', skillTier: 'intermediate' },
  { id: 'p03', displayName: 'Minh Tuấn', gender: 'male', skillTier: 'intermediate' },
  { id: 'p04', displayName: 'Hưng Nguyễn', gender: 'male', skillTier: 'advanced' },
  { id: 'p05', displayName: 'Quốc Bảo', gender: 'male', skillTier: 'advanced' },
  { id: 'p06', displayName: 'Hiển HPtravel', gender: 'male', skillTier: 'intermediate' },
  { id: 'p07', displayName: 'Tuấn Kiệt', gender: 'male', skillTier: 'intermediate' },
  { id: 'p08', displayName: 'Đức Anh', gender: 'male', skillTier: 'beginner' },
  { id: 'p09', displayName: 'Hiền ANC', gender: 'female', skillTier: 'advanced' },
  { id: 'p10', displayName: 'Phương Linh', gender: 'female', skillTier: 'advanced' },
  { id: 'p11', displayName: 'Thu Hà', gender: 'female', skillTier: 'intermediate' },
  { id: 'p12', displayName: 'Khánh Vy', gender: 'female', skillTier: 'intermediate' },
  { id: 'p13', displayName: 'Ngọc Ánh', gender: 'female', skillTier: 'beginner' },
  { id: 'p14', displayName: 'Mai Chi', gender: 'female', skillTier: 'beginner' },
];

describe('Live Partner Draw Engine (partner-draw.ts)', () => {
  it('enforces strictly 2 reveal paces: dramatic_9_5s (9.5s) and fast_5s (5.0s)', () => {
    const keys = Object.keys(REVEAL_PACE_SPECS);
    expect(keys).toEqual(['dramatic_9_5s', 'fast_5s']);
    expect(REVEAL_PACE_SPECS.dramatic_9_5s.totalSec).toBe(9.5);
    expect(REVEAL_PACE_SPECS.fast_5s.totalSec).toBe(5.0);
  });

  it('produces 100% deterministic results with the same rngSeed across all 3 modes', () => {
    for (const mode of ['mixed_random', 'open_random', 'balanced_tier'] as const) {
      const a = runPartnerDraw({
        players: ROSTER_14,
        fixedPairs: [{ playerAId: 'p01', playerBId: 'p02' }],
        mode,
        rngSeed: 'PG-2026-TEST-9999',
      });
      const b = runPartnerDraw({
        players: ROSTER_14,
        fixedPairs: [{ playerAId: 'p01', playerBId: 'p02' }],
        mode,
        rngSeed: 'PG-2026-TEST-9999',
      });
      expect(a).toEqual(b);
    }
  });

  it('handles 14 players (8 male, 6 female, 1 fixed male-male pair) -> exactly 7 teams with 6 mixed + 1 fixed', () => {
    const res = runPartnerDraw({
      players: ROSTER_14,
      fixedPairs: [{ playerAId: 'p01', playerBId: 'p02' }],
      mode: 'mixed_random',
      rngSeed: 'GAYSOM-XMAS26-V1-7K9P',
      unbalancedStrategy: 'strict',
    });

    expect(res.teams).toHaveLength(7);
    expect(res.reservePlayers).toHaveLength(0);

    const fixed = res.teams.filter((t) => t.isFixedPair);
    expect(fixed).toHaveLength(1);
    expect([fixed[0]!.playerA.id, fixed[0]!.playerB.id]).toEqual(['p01', 'p02']);

    const randomTeams = res.teams.filter((t) => !t.isFixedPair);
    expect(randomTeams).toHaveLength(6);
    for (const team of randomTeams) {
      const genders = [team.playerA.gender, team.playerB.gender].sort();
      expect(genders).toEqual(['female', 'male']);
      // Each free player gets a valid decoy that is NOT themselves and NOT their real partner
      expect(team.decoyForAId).toBeTruthy();
      expect(team.decoyForAId).not.toBe(team.playerA.id);
      expect(team.decoyForAId).not.toBe(team.playerB.id);
      expect(team.decoyForBId).toBeTruthy();
      expect(team.decoyForBId).not.toBe(team.playerB.id);
      expect(team.decoyForBId).not.toBe(team.playerA.id);
    }

    // No duplicates, no lost players
    const seen = new Set<string>();
    for (const t of res.teams) {
      seen.add(t.playerA.id);
      seen.add(t.playerB.id);
    }
    expect(seen.size).toBe(14);
  });

  it('locks multiple fixed pairs without duplicating or dropping players', () => {
    const res = runPartnerDraw({
      players: ROSTER_14,
      fixedPairs: [
        { playerAId: 'p01', playerBId: 'p02' },
        { playerAId: 'p03', playerBId: 'p09' },
        { playerAId: 'p04', playerBId: 'p10' },
      ],
      mode: 'open_random',
      rngSeed: 'PG-2026-MULTI-FIX',
    });

    expect(res.teams).toHaveLength(7);
    expect(res.teams.filter((t) => t.isFixedPair)).toHaveLength(3);
    const ids = res.teams.flatMap((t) => [t.playerA.id, t.playerB.id]);
    expect(new Set(ids).size).toBe(14);
  });

  it('pushes exactly 1 player to reservePlayers when odd player count in open_random & balanced_tier', () => {
    const oddRoster = ROSTER_14.slice(0, 13);

    const openRes = runPartnerDraw({
      players: oddRoster,
      mode: 'open_random',
      rngSeed: 'PG-2026-ODD-OPEN',
    });
    expect(openRes.teams).toHaveLength(6);
    expect(openRes.reservePlayers).toHaveLength(1);
    const openAllIds = new Set([
      ...openRes.teams.flatMap((t) => [t.playerA.id, t.playerB.id]),
      ...openRes.reservePlayers.map((p) => p.id),
    ]);
    expect(openAllIds.size).toBe(13);

    const balRes = runPartnerDraw({
      players: oddRoster,
      mode: 'balanced_tier',
      rngSeed: 'PG-2026-ODD-BAL',
    });
    expect(balRes.teams).toHaveLength(6);
    expect(balRes.reservePlayers).toHaveLength(1);
  });

  it('supports mixed_random unbalancedStrategy: strict, reserve, same_gender_fallback', () => {
    // No fixed pairs -> 8 male, 6 female
    expect(() =>
      runPartnerDraw({
        players: ROSTER_14,
        mode: 'mixed_random',
        rngSeed: 'PG-UNBAL-1',
        unbalancedStrategy: 'strict',
      }),
    ).toThrow(/UNBALANCED_GENDER_POOL/);

    const reserveRes = runPartnerDraw({
      players: ROSTER_14,
      mode: 'mixed_random',
      rngSeed: 'PG-UNBAL-2',
      unbalancedStrategy: 'reserve',
    });
    expect(reserveRes.teams).toHaveLength(6);
    expect(reserveRes.reservePlayers).toHaveLength(2);

    const fallbackRes = runPartnerDraw({
      players: ROSTER_14,
      mode: 'mixed_random',
      rngSeed: 'PG-UNBAL-3',
      unbalancedStrategy: 'same_gender_fallback',
    });
    expect(fallbackRes.teams).toHaveLength(7);
    expect(fallbackRes.reservePlayers).toHaveLength(0);
  });

  it('avoids 100% of blacklistedPairs with MRV backtracking and detects unsolvable Deadlocks', () => {
    const blacklistedPairs: Array<[string, string]> = [
      ['p03', 'p09'],
      ['p03', 'p10'],
      ['p03', 'p11'],
      ['p04', 'p12'],
      ['p05', 'p13'],
      ['p06', 'p14'],
    ];
    const blockedSet = new Set(blacklistedPairs.map(([a, b]) => makeCanonicalPairKey(a, b)));

    const check = preDrawFeasibilityCheck({
      players: ROSTER_14,
      fixedPairs: [{ playerAId: 'p01', playerBId: 'p02' }],
      mode: 'mixed_random',
      blacklistedPairs,
      enforceBlacklist: true,
    });
    expect(check.feasible).toBe(true);

    const draw = runPartnerDraw({
      players: ROSTER_14,
      fixedPairs: [{ playerAId: 'p01', playerBId: 'p02' }],
      mode: 'mixed_random',
      rngSeed: 'PG-BL-MRV-1',
      blacklistedPairs,
      enforceBlacklist: true,
    });
    for (const t of draw.teams) {
      expect(blockedSet.has(makeCanonicalPairKey(t.playerA.id, t.playerB.id))).toBe(false);
    }

    // Deadlock: p03 is blocked against ALL 6 females in strict mixed_random
    const impossible: Array<[string, string]> = [
      ['p03', 'p09'],
      ['p03', 'p10'],
      ['p03', 'p11'],
      ['p03', 'p12'],
      ['p03', 'p13'],
      ['p03', 'p14'],
    ];
    const deadlock = preDrawFeasibilityCheck({
      players: ROSTER_14,
      fixedPairs: [{ playerAId: 'p01', playerBId: 'p02' }],
      mode: 'mixed_random',
      unbalancedStrategy: 'strict',
      blacklistedPairs: impossible,
      enforceBlacklist: true,
    });
    expect(deadlock.feasible).toBe(false);
    expect(deadlock.deadlockPlayerIds).toContain('p03');
  });

  it('produces monotonically increasing physics reel curves landing exactly on winnerIndex', () => {
    for (const pace of ['dramatic_9_5s', 'fast_5s'] as const) {
      const W = REVEAL_PACE_SPECS[pace].winnerIndex;
      expect(evaluateReelCardFloat(0, W, pace)).toBeCloseTo(1.0, 5);
      expect(evaluateReelCardFloat(1, W, pace)).toBeCloseTo(W, 5);

      let prev = evaluateReelCardFloat(0, W, pace);
      for (let i = 1; i <= 100; i++) {
        const cur = evaluateReelCardFloat(i / 100, W, pace);
        expect(cur).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = cur;
      }

      if (pace === 'dramatic_9_5s') {
        // At 55% elapsed (final 45% remaining), ~4.5 cards remain
        expect(W - evaluateReelCardFloat(0.55, W, pace)).toBeCloseTo(4.5, 2);
        // At 86% elapsed, hovering on decoy edge W - 0.51 (before crossing W - 0.50)
        expect(evaluateReelCardFloat(0.86, W, pace)).toBeCloseTo(W - 0.51, 2);
      }
    }
  });

  it('evaluates iPhone Late-Unlock Replay window accurately (<= 120s replays, > 120s or already seen skips)', () => {
    const baseMs = new Date('2026-12-01T18:00:00Z').getTime();

    // Unlocked 15s late, unseen -> replay!
    expect(
      shouldReplayLiveDraw({
        revealStatus: 'revealing',
        revealStartedAt: '2026-12-01T18:00:00Z',
        version: 1,
        seenVersion: null,
        nowMs: baseMs + 15_000,
      }),
    ).toBe(true);

    // Already published 90s ago, unseen -> replay!
    expect(
      shouldReplayLiveDraw({
        revealStatus: 'published',
        revealStartedAt: '2026-12-01T18:00:00Z',
        version: 2,
        seenVersion: 1,
        nowMs: baseMs + 90_000,
      }),
    ).toBe(true);

    // Already seen current version -> skip replay
    expect(
      shouldReplayLiveDraw({
        revealStatus: 'published',
        revealStartedAt: '2026-12-01T18:00:00Z',
        version: 2,
        seenVersion: 2,
        nowMs: baseMs + 15_000,
      }),
    ).toBe(false);

    // Too old (> 120s) -> skip replay
    expect(
      shouldReplayLiveDraw({
        revealStatus: 'published',
        revealStartedAt: '2026-12-01T18:00:00Z',
        version: 1,
        seenVersion: null,
        nowMs: baseMs + 125_000,
      }),
    ).toBe(false);
  });
});
