import { describe, expect, it } from 'vitest';
import {
  calculateRotatingPartnerStandings,
  DEFAULT_ROTATING_RANKING_MODE,
  extractRotatingRankingConfig,
  normalizeRotatingRankingMode,
  rankRotatingPartnerTotals,
  type RotatingStandingPrecomputedInput,
} from '../rotating-partner-standings.js';

describe('Rotating Partner Ranking Modes (hybrid_mixer / mixer / americano)', () => {
  it('orders the canonical 4-player fixture identically to specification across all 3 modes', () => {
    // Player A: 6T-1B | 76-56 | HS +20 (More wins)
    // Player B: 5T-2B | 80-65 | HS +15 (Higher pointsFor)
    // Player C: 4T-3B | 73-68 | HS +5
    // Player D: 3T-4B | 65-72 | HS -7
    const canonical: RotatingStandingPrecomputedInput[] = [
      { playerId: 'pB', displayName: 'Bình', slotCode: 'B', played: 7, wins: 5, losses: 2, pointsFor: 80, pointsAgainst: 65 },
      { playerId: 'pD', displayName: 'Dũng', slotCode: 'D', played: 7, wins: 3, losses: 4, pointsFor: 65, pointsAgainst: 72 },
      { playerId: 'pA', displayName: 'An', slotCode: 'A', played: 7, wins: 6, losses: 1, pointsFor: 76, pointsAgainst: 56 },
      { playerId: 'pC', displayName: 'Cường', slotCode: 'C', played: 7, wins: 4, losses: 3, pointsFor: 73, pointsAgainst: 68 },
    ];

    const hybridBoard = rankRotatingPartnerTotals(canonical, { mode: 'hybrid_mixer' });
    expect(hybridBoard.map((r) => r.playerId)).toEqual(['pA', 'pB', 'pC', 'pD']);
    expect(hybridBoard[0]!.rank).toBe(1);

    const mixerBoard = rankRotatingPartnerTotals(canonical, { mode: 'mixer' });
    expect(mixerBoard.map((r) => r.playerId)).toEqual(['pA', 'pB', 'pC', 'pD']);
    expect(mixerBoard[0]!.rank).toBe(1);

    const americanoBoard = rankRotatingPartnerTotals(canonical, { mode: 'americano' });
    expect(americanoBoard.map((r) => r.playerId)).toEqual(['pB', 'pA', 'pC', 'pD']);
    expect(americanoBoard[0]!.rank).toBe(1);
    expect(americanoBoard[0]!.pointsFor).toBe(80);
  });

  it('breaks wins tie by pointDifference in hybrid_mixer and mixer with explanatory tieBreakNote', () => {
    const entries: RotatingStandingPrecomputedInput[] = [
      { playerId: 'p1', displayName: 'An', slotCode: 'A', played: 4, wins: 3, losses: 1, pointsFor: 42, pointsAgainst: 37 }, // +5
      { playerId: 'p2', displayName: 'Bình', slotCode: 'B', played: 4, wins: 3, losses: 1, pointsFor: 45, pointsAgainst: 34 }, // +11
    ];

    for (const mode of ['hybrid_mixer', 'mixer'] as const) {
      const board = rankRotatingPartnerTotals(entries, { mode });
      expect(board.map((r) => r.playerId)).toEqual(['p2', 'p1']);
      expect(board[0]!.rank).toBe(1);
      expect(board[1]!.rank).toBe(2);
      expect(board[0]!.needsPlayoffOrDraw).toBe(false);
      expect(board[0]!.tieBreakNote).toContain('Hiệu số');
      expect(board[1]!.tieBreakNote).toContain('Hiệu số');
    }
  });

  it('differentiates hybrid_mixer vs mixer when wins AND pointDifference are tied but pointsFor differs', () => {
    // Both 5T-2B and HS +10, but X scored 66-56 while Y scored 62-52
    const entries: RotatingStandingPrecomputedInput[] = [
      { playerId: 'pY', displayName: 'Yến', slotCode: 'B', played: 7, wins: 5, losses: 2, pointsFor: 62, pointsAgainst: 52 },
      { playerId: 'pX', displayName: 'Xuân', slotCode: 'A', played: 7, wins: 5, losses: 2, pointsFor: 66, pointsAgainst: 56 },
    ];

    const hybridBoard = rankRotatingPartnerTotals(entries, { mode: 'hybrid_mixer' });
    expect(hybridBoard[0]!.playerId).toBe('pX');
    expect(hybridBoard[0]!.rank).toBe(1);
    expect(hybridBoard[1]!.rank).toBe(2);
    expect(hybridBoard[0]!.needsPlayoffOrDraw).toBe(false);
    expect(hybridBoard[0]!.tieBreakNote).toContain('Tổng điểm ghi (66)');

    const mixerBoard = rankRotatingPartnerTotals(entries, {
      mode: 'mixer',
      customTieBreakNote: 'Đánh tie-break 5 điểm',
    });
    expect(mixerBoard[0]!.rank).toBe(1);
    expect(mixerBoard[1]!.rank).toBe(1);
    expect(mixerBoard[0]!.needsPlayoffOrDraw).toBe(true);
    expect(mixerBoard[1]!.needsPlayoffOrDraw).toBe(true);
    expect(mixerBoard[0]!.tieBreakNote).toBe('Đánh tie-break 5 điểm');
  });

  it('resolves Americano ties via pointsFor -> pointDifference -> wins, and flags 3-metric ties', () => {
    const entries: RotatingStandingPrecomputedInput[] = [
      { playerId: 'p1', displayName: 'An', slotCode: 'A', played: 7, wins: 4, losses: 3, pointsFor: 70, pointsAgainst: 60 }, // PF 70, +10, 4W
      { playerId: 'p2', displayName: 'Bình', slotCode: 'B', played: 7, wins: 5, losses: 2, pointsFor: 70, pointsAgainst: 65 }, // PF 70, +5, 5W
      { playerId: 'p3', displayName: 'Cường', slotCode: 'C', played: 7, wins: 5, losses: 2, pointsFor: 70, pointsAgainst: 60 }, // PF 70, +10, 5W
      { playerId: 'p4', displayName: 'Dũng', slotCode: 'D', played: 7, wins: 5, losses: 2, pointsFor: 70, pointsAgainst: 60 }, // PF 70, +10, 5W (exact tie with p3)
    ];

    const board = rankRotatingPartnerTotals(entries, {
      mode: 'americano',
      customTieBreakNote: 'Bốc thăm BTC',
    });

    // p3 & p4 tie at #1 (70 pts, +10, 5W); p1 is #3 (70 pts, +10, 4W); p2 is #4 (70 pts, +5)
    expect(board[0]!.rank).toBe(1);
    expect(board[1]!.rank).toBe(1);
    expect(board[0]!.needsPlayoffOrDraw).toBe(true);
    expect(board[1]!.needsPlayoffOrDraw).toBe(true);
    expect(board[0]!.tieBreakNote).toBe('Bốc thăm BTC');

    expect(board[2]!.playerId).toBe('p1');
    expect(board[2]!.rank).toBe(3);
    expect(board[2]!.needsPlayoffOrDraw).toBe(false);
    expect(board[2]!.tieBreakNote).toContain('Trận thắng (4T)');

    expect(board[3]!.playerId).toBe('p2');
    expect(board[3]!.rank).toBe(4);
    expect(board[3]!.tieBreakNote).toContain('Hiệu số (+5)');
  });

  it('never marks unplayed players (played === 0) as needsPlayoffOrDraw in any mode', () => {
    const unplayed: RotatingStandingPrecomputedInput[] = [
      { playerId: 'p1', displayName: 'An', slotCode: 'A', played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 },
      { playerId: 'p2', displayName: 'Bình', slotCode: 'B', played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 },
      { playerId: 'p3', displayName: 'Cường', slotCode: 'C', played: 1, wins: 1, losses: 0, pointsFor: 11, pointsAgainst: 5 },
    ];

    for (const mode of ['hybrid_mixer', 'mixer', 'americano'] as const) {
      const board = rankRotatingPartnerTotals(unplayed, { mode });
      expect(board[0]!.playerId).toBe('p3');
      expect(board[0]!.rank).toBe(1);
      expect(board[1]!.needsPlayoffOrDraw).toBe(false);
      expect(board[2]!.needsPlayoffOrDraw).toBe(false);
      expect(board[1]!.tieBreakNote).toBeNull();
      expect(board[2]!.tieBreakNote).toBeNull();
    }
  });

  it('credits full pair score intact to each individual athlete without halving or win bonus', () => {
    const players = [
      { playerId: 'A', displayName: 'An', slotCode: 'A' },
      { playerId: 'B', displayName: 'Bình', slotCode: 'B' },
      { playerId: 'C', displayName: 'Cường', slotCode: 'C' },
      { playerId: 'D', displayName: 'Dũng', slotCode: 'D' },
    ];
    const matches = [
      {
        status: 'confirmed',
        team_a_player_ids: ['A', 'B'],
        team_b_player_ids: ['C', 'D'],
        scores: [{ game_number: 1, team1_score: 11, team2_score: 7 }],
      },
    ];

    const board = calculateRotatingPartnerStandings(players, matches, {
      mode: 'americano',
    });
    const rowA = board.find((r) => r.playerId === 'A')!;
    const rowB = board.find((r) => r.playerId === 'B')!;
    const rowC = board.find((r) => r.playerId === 'C')!;
    const rowD = board.find((r) => r.playerId === 'D')!;

    expect(rowA.pointsFor).toBe(11);
    expect(rowA.pointsAgainst).toBe(7);
    expect(rowA.wins).toBe(1);
    expect(rowB.pointsFor).toBe(11);
    expect(rowC.pointsFor).toBe(7);
    expect(rowC.pointsAgainst).toBe(11);
    expect(rowC.losses).toBe(1);
    expect(rowD.pointsFor).toBe(7);
  });

  it('defaults legacy null/unknown configs safely to hybrid_mixer', () => {
    expect(normalizeRotatingRankingMode(null)).toBe(DEFAULT_ROTATING_RANKING_MODE);
    expect(normalizeRotatingRankingMode(undefined)).toBe('hybrid_mixer');
    expect(normalizeRotatingRankingMode('unknown_mode')).toBe('hybrid_mixer');
    expect(normalizeRotatingRankingMode('AMERICANO')).toBe('americano');
    expect(normalizeRotatingRankingMode('mixer')).toBe('mixer');

    expect(extractRotatingRankingConfig(null, null).mode).toBe('hybrid_mixer');
    expect(
      extractRotatingRankingConfig(
        { individual_ranking_mode: 'americano' },
        { individual_ranking_mode: 'mixer' },
      ).mode,
    ).toBe('americano');
    expect(
      extractRotatingRankingConfig(null, { individual_ranking_mode: 'mixer' }).mode,
    ).toBe('mixer');
  });
});
