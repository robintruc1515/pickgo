import { describe, expect, it } from 'vitest';
import {
  generateRotatingPartnerSchedule,
  getScarRotationPreviewMeta,
  isScarRotationPairingMode,
  parseScarRotationConfig,
} from '../random-partner-rotation.js';
import {
  calculateRandomPartner8Standings,
  RANDOM_PARTNER_8_MATRIX,
} from '../random-partner-8.js';
import { computeScarCostSplit, formatScarZaloSummary } from '../../finance/scar-splitter.js';

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `p-${idx + 1}`,
    name: `VĐV ${String.fromCharCode(65 + idx)}`,
  }));
}

interface MatrixSpec {
  n: 6 | 7 | 8 | 9 | 10;
  shortCycleFor10?: boolean;
  expectedRounds: number;
  expectedMatches: number;
  expectedMatchesPerPlayer: number;
  expectedByesPerPlayer: number;
  checkNoConsecutiveByes: boolean;
}

const MATRIX_SPECS: MatrixSpec[] = [
  {
    n: 6,
    expectedRounds: 6,
    expectedMatches: 6,
    expectedMatchesPerPlayer: 4,
    expectedByesPerPlayer: 2,
    checkNoConsecutiveByes: true,
  },
  {
    n: 7,
    expectedRounds: 7,
    expectedMatches: 7,
    expectedMatchesPerPlayer: 4,
    expectedByesPerPlayer: 3,
    checkNoConsecutiveByes: false,
  },
  {
    n: 8,
    expectedRounds: 7,
    expectedMatches: 14,
    expectedMatchesPerPlayer: 7,
    expectedByesPerPlayer: 0,
    checkNoConsecutiveByes: true,
  },
  {
    n: 9,
    expectedRounds: 9,
    expectedMatches: 18,
    expectedMatchesPerPlayer: 8,
    expectedByesPerPlayer: 1,
    checkNoConsecutiveByes: true,
  },
  {
    n: 10,
    shortCycleFor10: false,
    expectedRounds: 10,
    expectedMatches: 20,
    expectedMatchesPerPlayer: 8,
    expectedByesPerPlayer: 2,
    checkNoConsecutiveByes: true,
  },
  {
    n: 10,
    shortCycleFor10: true,
    expectedRounds: 5,
    expectedMatches: 10,
    expectedMatchesPerPlayer: 4,
    expectedByesPerPlayer: 1,
    checkNoConsecutiveByes: true,
  },
];

describe('Flexible 6–10 Player Rotating Partner Engine (random_partner_rotation)', () => {
  it.each(MATRIX_SPECS)(
    'satisfies 0%% partner repeats, round disjointness, and balanced BYEs for N=$n (shortCycle=$shortCycleFor10)',
    (spec) => {
      const players = makePlayers(spec.n);
      const result = generateRotatingPartnerSchedule(players, {
        rngSeed: `seed-n-${spec.n}-${Boolean(spec.shortCycleFor10)}`,
        shortCycleFor10: spec.shortCycleFor10,
      });

      expect(result.playerCount).toBe(spec.n);
      expect(result.courtCount).toBe(spec.n >= 8 ? 2 : 1);
      expect(result.totalRounds).toBe(spec.expectedRounds);
      expect(result.matches).toHaveLength(spec.expectedMatches);
      expect(result.roundByes).toHaveLength(spec.expectedRounds);

      const seenPartnerPairs = new Set<string>();
      const playedCount = new Map<string, number>();
      const byeRounds = new Map<string, number[]>();
      for (const p of players) {
        playedCount.set(p.id, 0);
        byeRounds.set(p.id, []);
      }

      for (let r = 1; r <= spec.expectedRounds; r += 1) {
        const roundMatches = result.matches.filter((m) => m.round === r);
        const roundBye = result.roundByes.find((b) => b.round === r);
        expect(roundBye).toBeDefined();

        const roundPlayingIds: string[] = [];
        for (const m of roundMatches) {
          const allFour = [...m.teamAPlayerIds, ...m.teamBPlayerIds];
          // No player repeated inside the same match
          expect(new Set(allFour).size).toBe(4);
          roundPlayingIds.push(...allFour);

          for (const pid of allFour) {
            playedCount.set(pid, (playedCount.get(pid) ?? 0) + 1);
          }

          // Check partner pairs have 0% repeat across the whole session
          const pairA = [...m.teamAPlayerIds].sort().join('::');
          const pairB = [...m.teamBPlayerIds].sort().join('::');
          expect(seenPartnerPairs.has(pairA)).toBe(false);
          expect(seenPartnerPairs.has(pairB)).toBe(false);
          seenPartnerPairs.add(pairA);
          seenPartnerPairs.add(pairB);
        }

        const byeIds = roundBye!.playerIds;
        // No player plays on 2 courts or both plays and rests in the same round
        expect(new Set(roundPlayingIds).size).toBe(roundPlayingIds.length);
        for (const pid of byeIds) {
          expect(roundPlayingIds).not.toContain(pid);
          byeRounds.get(pid)!.push(r);
        }

        // Playing + BYE = exact full roster of N players
        const combined = new Set([...roundPlayingIds, ...byeIds]);
        expect(combined.size).toBe(spec.n);
      }

      // Every player plays exact same match count and has exact same BYE count
      for (const p of players) {
        expect(playedCount.get(p.id)).toBe(spec.expectedMatchesPerPlayer);
        const byes = byeRounds.get(p.id)!;
        expect(byes).toHaveLength(spec.expectedByesPerPlayer);

        if (spec.checkNoConsecutiveByes && byes.length >= 2) {
          const sorted = [...byes].sort((a, b) => a - b);
          for (let i = 1; i < sorted.length; i += 1) {
            expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThan(1);
          }
        }
      }
    },
  );

  it('rejects <6 or >10 players with PLAYER_COUNT_MUST_BE_6_TO_10 and shuffles deterministically', () => {
    expect(() => generateRotatingPartnerSchedule(makePlayers(5))).toThrow(
      'PLAYER_COUNT_MUST_BE_6_TO_10',
    );
    expect(() => generateRotatingPartnerSchedule(makePlayers(11))).toThrow(
      'PLAYER_COUNT_MUST_BE_6_TO_10',
    );

    const p8 = makePlayers(8);
    const a = generateRotatingPartnerSchedule(p8, { rngSeed: 'same-seed-88' });
    const b = generateRotatingPartnerSchedule(p8, { rngSeed: 'same-seed-88' });
    expect(a.slots).toEqual(b.slots);
    expect(a.matches.map((m) => m.teamAPlayerIds)).toEqual(b.matches.map((m) => m.teamAPlayerIds));
  });

  it('provides accurate Vietnamese preview metadata, backward-compat mode detection & config parsing', () => {
    expect(isScarRotationPairingMode('random_partner_rotation')).toBe(true);
    expect(isScarRotationPairingMode('random_partner_8')).toBe(true);
    expect(isScarRotationPairingMode('free_pairing')).toBe(false);

    expect(getScarRotationPreviewMeta(7).summaryText).toContain('7 người • 1 sân • 7 vòng (7 trận)');
    expect(getScarRotationPreviewMeta(9).summaryText).toContain('9 người • 2 sân • 9 vòng (18 trận)');
    expect(getScarRotationPreviewMeta(10, true).totalMatches).toBe(10);
    expect(getScarRotationPreviewMeta(10, false).totalMatches).toBe(20);

    const parsed = parseScarRotationConfig({
      player_count: 7,
      court_count: 1,
      total_rounds: 7,
      slots: { A: { player_id: 'p1', display_name: 'An' } },
      round_byes: { '1': [{ slot_code: 'D', player_id: 'p4', display_name: 'Dũng' }] },
      assignment_mode: 'random_draw',
      rng_seed: 'seed-1',
    });
    expect(parsed?.player_count).toBe(7);
    expect(parsed?.round_byes['1']?.[0]?.slot_code).toBe('D');
  });

  it('integrates 10-player 5-round scar tallies cleanly into computeScarCostSplit', () => {
    const players = makePlayers(10);
    const schedule = generateRotatingPartnerSchedule(players, {
      rngSeed: 'scar-split-10p-short',
      shortCycleFor10: true,
    });
    expect(schedule.matches).toHaveLength(10);

    // Simulate all 10 matches finishing (side B always loses -> +1 scar for each losing player = 20 total scars)
    const scarCounts = new Map<string, number>();
    const wins = new Map<string, number>();
    const losses = new Map<string, number>();
    for (const p of players) {
      scarCounts.set(p.id, 0);
      wins.set(p.id, 0);
      losses.set(p.id, 0);
    }

    for (const m of schedule.matches) {
      for (const pid of m.teamAPlayerIds) {
        wins.set(pid, (wins.get(pid) ?? 0) + 1);
      }
      for (const pid of m.teamBPlayerIds) {
        losses.set(pid, (losses.get(pid) ?? 0) + 1);
        scarCounts.set(pid, (scarCounts.get(pid) ?? 0) + 1);
      }
    }

    const totalScars = Array.from(scarCounts.values()).reduce((sum, s) => sum + s, 0);
    expect(totalScars).toBe(20);

    const split = computeScarCostSplit({
      sessionTitle: '10 người 5 vòng nhanh',
      totalCostVnd: 500_000,
      roundingMode: 'max_scar_player',
      participants: players.map((p) => ({
        playerId: p.id,
        name: p.name,
        rsvpStatus: 'checked_in',
        totalScars: scarCounts.get(p.id) ?? 0,
        matchesPlayed: 4,
        matchesWon: wins.get(p.id) ?? 0,
        matchesLost: losses.get(p.id) ?? 0,
      })),
    });

    expect(split.totalScars).toBe(20);
    expect(split.totalProjectedVnd).toBe(500_000);
    expect(split.roundingDiffVnd).toBe(0);
    expect(split.participants).toHaveLength(10);
  });

  it('reuses RANDOM_PARTNER_8_MATRIX for 8 players (14 matches = 28 scars, 5-round early stop = 20 scars), computes 0đ undefeated & Top 3 Zalo recap', () => {
    expect(RANDOM_PARTNER_8_MATRIX).toHaveLength(14);
    const players = makePlayers(8);
    const schedule = generateRotatingPartnerSchedule(players, {
      rngSeed: 'scar-rp8-800k-test',
    });
    expect(schedule.matches).toHaveLength(14);

    // Ensure slot H ('p-8' after preserveOrder=true) wins all 7 matches -> 0 scars
    const orderedSchedule = generateRotatingPartnerSchedule(players, {
      preserveOrder: true,
    });
    const completedMatches = orderedSchedule.matches.map((m) => {
      const hInA = m.teamAPlayerIds.includes('p-8');
      return {
        status: 'completed',
        scar_value: 1,
        team_a_player_ids: m.teamAPlayerIds,
        team_b_player_ids: m.teamBPlayerIds,
        score_a: hInA ? 11 : 6,
        score_b: hInA ? 6 : 11,
      };
    });

    const standings = calculateRandomPartner8Standings(
      players.map((p, idx) => ({
        player_id: p.id,
        display_name: p.name,
        slot_code: (['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const)[idx],
      })),
      completedMatches,
    );

    const totalScarsFull = standings.reduce((sum, r) => sum + r.totalScars, 0);
    expect(totalScarsFull).toBe(28); // 2 losers * 14 completed matches

    const champ = standings.find((r) => r.player_id === 'p-8')!;
    expect(champ.rank).toBe(1);
    expect(champ.wins).toBe(7);
    expect(champ.totalScars).toBe(0);

    // Early stop after 5 rounds (10 matches = 20 scars)
    const earlyMatches = completedMatches.slice(0, 10);
    const earlyStandings = calculateRandomPartner8Standings(
      players.map((p, idx) => ({
        player_id: p.id,
        display_name: p.name,
        slot_code: (['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const)[idx],
      })),
      earlyMatches,
    );
    expect(earlyStandings.reduce((sum, r) => sum + r.totalScars, 0)).toBe(20);

    const split800k = computeScarCostSplit({
      sessionTitle: 'Xoay vòng 8 người',
      totalCostVnd: 800_000,
      baseFeeVnd: 0,
      roundingMode: 'max_scar_player',
      participants: standings.map((r) => ({
        playerId: r.player_id,
        name: r.display_name,
        rsvpStatus: 'checked_in',
        totalScars: r.totalScars,
        matchesPlayed: r.played,
        matchesWon: r.wins,
        matchesLost: r.losses,
      })),
    });

    expect(split800k.totalScars).toBe(28);
    expect(split800k.totalProjectedVnd).toBe(800_000);
    expect(split800k.roundingDiffVnd).toBe(0);
    const champSplit = split800k.participants.find((p) => p.playerId === 'p-8')!;
    expect(champSplit.amountDueVnd).toBe(0);
    expect(champSplit.isWaived).toBe(true);

    const recap = formatScarZaloSummary({
      sessionTitle: 'Xoay vòng 8 người',
      totalMatches: 14,
      split: split800k,
      rotationSubtitle: 'Xoay vòng 8 người (7 vòng)',
      rotationTopStandings: standings.slice(0, 3).map((r) => ({
        rank: r.rank,
        slotCode: r.slot_code,
        name: r.display_name,
        wins: r.wins,
        losses: r.losses,
        pointDiff: r.point_difference,
        totalScars: r.totalScars,
      })),
    });
    expect(recap).toContain('TOP 3 BXH CÁ NHÂN');
    expect(recap).toContain('CHIA CHI PHÍ SÂN BÓNG');
    expect(recap).toContain('🥇 [H]');
  });
});
