import { describe, expect, it } from 'vitest';
import {
  calculateMlbStandings,
  DEFAULT_MLB_MLP_PRO_CONFIG,
  DEFAULT_MLB_MLP_STANDARD_4_CONFIG,
  getDreambreakerActivePlayers,
  isMlbMlpConfig,
  parseMlbMlpConfig,
  validateMlbLineup,
  validateMlbRoster,
  validateMlbSubMatchScore,
  type MlbLineupRosterPlayer,
  type MlbStandingParentMatchInput,
  type MlbStandingSubMatchInput,
} from '../mlb-mlp.js';

describe('MLB / MLP Pro Team Format Engine', () => {
  describe('config helpers', () => {
    it('detects mlb_mlp config accurately and rejects non-mlb configs', () => {
      expect(isMlbMlpConfig(DEFAULT_MLB_MLP_PRO_CONFIG)).toBe(true);
      expect(isMlbMlpConfig({ enabled: true })).toBe(false);
      expect(isMlbMlpConfig({ enabled: false, format_preset: 'mlb_mlp' })).toBe(false);
      expect(parseMlbMlpConfig({ enabled: true })).toBeNull();

      const parsed = parseMlbMlpConfig({
        enabled: true,
        format_preset: 'mlb_mlp',
        roster_mode: 'standard_4',
      });
      expect(parsed?.roster_mode).toBe('standard_4');
      expect(parsed?.min_roster_size).toBe(4);
      expect(parsed?.max_roster_size).toBe(4);
    });
  });

  describe('validateMlbRoster', () => {
    it('accepts 4 players (2M-2F), 5 players (3M-2F), and 6 players (3M-3F) in pro_4_to_6 mode', () => {
      expect(
        validateMlbRoster(
          [
            { playerId: 'm1', gender: 'male' },
            { playerId: 'm2', gender: 'male' },
            { playerId: 'f1', gender: 'female' },
            { playerId: 'f2', gender: 'female' },
          ],
          DEFAULT_MLB_MLP_PRO_CONFIG,
        ).valid,
      ).toBe(true);

      expect(
        validateMlbRoster(
          [
            { playerId: 'm1', gender: 'male' },
            { playerId: 'm2', gender: 'male' },
            { playerId: 'm3', gender: 'male' },
            { playerId: 'f1', gender: 'female' },
            { playerId: 'f2', gender: 'female' },
          ],
          DEFAULT_MLB_MLP_PRO_CONFIG,
        ).valid,
      ).toBe(true);

      const res6 = validateMlbRoster(
        [
          { playerId: 'm1', gender: 'male', role: 'captain' },
          { playerId: 'm2', gender: 'male', role: 'member' },
          { playerId: 'm3', gender: 'male', role: 'substitute' },
          { playerId: 'f1', gender: 'female', role: 'member' },
          { playerId: 'f2', gender: 'female', role: 'member' },
          { playerId: 'f3', gender: 'female', role: 'substitute' },
        ],
        DEFAULT_MLB_MLP_PRO_CONFIG,
      );
      expect(res6.valid).toBe(true);
      expect(res6.maleCount).toBe(3);
      expect(res6.femaleCount).toBe(3);
    });

    it('rejects 4M-2F, 3 players, duplicate playerId, and 5 players in standard_4 mode', () => {
      expect(
        validateMlbRoster(
          [
            { playerId: 'm1', gender: 'male' },
            { playerId: 'm2', gender: 'male' },
            { playerId: 'm3', gender: 'male' },
            { playerId: 'm4', gender: 'male' },
            { playerId: 'f1', gender: 'female' },
            { playerId: 'f2', gender: 'female' },
          ],
          DEFAULT_MLB_MLP_PRO_CONFIG,
        ).valid,
      ).toBe(false);

      expect(
        validateMlbRoster(
          [
            { playerId: 'm1', gender: 'male' },
            { playerId: 'f1', gender: 'female' },
            { playerId: 'f2', gender: 'female' },
          ],
          DEFAULT_MLB_MLP_PRO_CONFIG,
        ).valid,
      ).toBe(false);

      expect(
        validateMlbRoster(
          [
            { playerId: 'm1', gender: 'male' },
            { playerId: 'm1', gender: 'male' },
            { playerId: 'f1', gender: 'female' },
            { playerId: 'f2', gender: 'female' },
          ],
          DEFAULT_MLB_MLP_PRO_CONFIG,
        ).valid,
      ).toBe(false);

      expect(
        validateMlbRoster(
          [
            { playerId: 'm1', gender: 'male' },
            { playerId: 'm2', gender: 'male' },
            { playerId: 'm3', gender: 'male' },
            { playerId: 'f1', gender: 'female' },
            { playerId: 'f2', gender: 'female' },
          ],
          DEFAULT_MLB_MLP_STANDARD_4_CONFIG,
        ).valid,
      ).toBe(false);
    });
  });

  describe('validateMlbLineup', () => {
    const roster6: MlbLineupRosterPlayer[] = [
      { playerId: 'm1', name: 'M1', gender: 'male' },
      { playerId: 'm2', name: 'M2', gender: 'male' },
      { playerId: 'm3', name: 'M3', gender: 'male' },
      { playerId: 'f1', name: 'F1', gender: 'female' },
      { playerId: 'f2', name: 'F2', gender: 'female' },
      { playerId: 'f3', name: 'F3', gender: 'female' },
    ];

    it('accepts valid 6-player rotation and computes exact per-player doubles load', () => {
      const res = validateMlbLineup(roster6, {
        wdPlayerIds: ['f1', 'f2'],
        mdPlayerIds: ['m1', 'm2'],
        xd1PlayerIds: ['m1', 'f1'],
        xd2PlayerIds: ['m3', 'f3'],
        dreambreakerOrder: ['m3', 'f3', 'm2', 'f1'],
      });
      expect(res.valid).toBe(true);
      expect(res.errors).toEqual([]);
      expect(res.playerDoublesLoad).toEqual({
        m1: 2,
        m2: 1,
        m3: 1,
        f1: 2,
        f2: 1,
        f3: 1,
      });
    });

    it('blocks player exceeding 2 doubles, XD1/XD2 overlap, and unbalanced Dreambreaker order', () => {
      // M1 in MD + XD1 + XD2 (3 doubles & XD1/XD2 overlap)
      const overlapRes = validateMlbLineup(roster6, {
        wdPlayerIds: ['f1', 'f2'],
        mdPlayerIds: ['m1', 'm2'],
        xd1PlayerIds: ['m1', 'f1'],
        xd2PlayerIds: ['m1', 'f3'],
        dreambreakerOrder: ['m1', 'f1', 'm2', 'f2'],
      });
      expect(overlapRes.valid).toBe(false);
      expect(overlapRes.errors.some((e) => e.includes('XD1 và XD2'))).toBe(true);
      expect(overlapRes.errors.some((e) => e.includes('tối đa 2'))).toBe(true);

      // Unbalanced Dreambreaker (3M + 1F)
      const unbalancedDb = validateMlbLineup(roster6, {
        wdPlayerIds: ['f1', 'f2'],
        mdPlayerIds: ['m1', 'm2'],
        xd1PlayerIds: ['m1', 'f1'],
        xd2PlayerIds: ['m3', 'f3'],
        dreambreakerOrder: ['m1', 'm2', 'm3', 'f1'],
      });
      expect(unbalancedDb.valid).toBe(false);
      expect(unbalancedDb.errors.some((e) => e.includes('2 Nam + 2 Nữ'))).toBe(true);
    });
  });

  describe('getDreambreakerActivePlayers & validateMlbSubMatchScore', () => {
    const orderA = ['A1', 'A2', 'A3', 'A4'];
    const orderB = ['B1', 'B2', 'B3', 'B4'];

    it('rotates strictly every 4 total points and triggers switch-ends at score 11', () => {
      const p0 = getDreambreakerActivePlayers({ scoreA: 0, scoreB: 0, orderA, orderB });
      expect(p0.rotationSlotNumber).toBe(1);
      expect(p0.pointsInCurrentRotation).toBe(1);
      expect(p0.activePlayerAId).toBe('A1');
      expect(p0.activePlayerBId).toBe('B1');
      expect(p0.nextPlayerAId).toBe('A2');
      expect(p0.isRotationBoundary).toBe(false);

      const p3 = getDreambreakerActivePlayers({ scoreA: 2, scoreB: 1, orderA, orderB });
      expect(p3.rotationSlotNumber).toBe(1);
      expect(p3.pointsInCurrentRotation).toBe(4);
      expect(p3.activePlayerAId).toBe('A1');
      expect(p3.isRotationBoundary).toBe(false);

      const p4 = getDreambreakerActivePlayers({ scoreA: 2, scoreB: 2, orderA, orderB });
      expect(p4.rotationSlotNumber).toBe(2);
      expect(p4.pointsInCurrentRotation).toBe(1);
      expect(p4.activePlayerAId).toBe('A2');
      expect(p4.activePlayerBId).toBe('B2');
      expect(p4.isRotationBoundary).toBe(true);

      const p8 = getDreambreakerActivePlayers({ scoreA: 4, scoreB: 4, orderA, orderB });
      expect(p8.rotationSlotNumber).toBe(3);
      expect(p8.activePlayerAId).toBe('A3');
      expect(p8.isRotationBoundary).toBe(true);

      const p12 = getDreambreakerActivePlayers({ scoreA: 6, scoreB: 6, orderA, orderB });
      expect(p12.rotationSlotNumber).toBe(4);
      expect(p12.activePlayerAId).toBe('A4');
      expect(p12.isRotationBoundary).toBe(true);

      const p16 = getDreambreakerActivePlayers({ scoreA: 8, scoreB: 8, orderA, orderB });
      expect(p16.rotationSlotNumber).toBe(1);
      expect(p16.activePlayerAId).toBe('A1');
      expect(p16.isRotationBoundary).toBe(true);

      const p20 = getDreambreakerActivePlayers({ scoreA: 10, scoreB: 10, orderA, orderB });
      expect(p20.rotationSlotNumber).toBe(2);
      expect(p20.activePlayerAId).toBe('A2');
      expect(p20.isRotationBoundary).toBe(true);

      expect(
        getDreambreakerActivePlayers({ scoreA: 11, scoreB: 9, orderA, orderB }).isSwitchEndsPoint,
      ).toBe(true);
      expect(
        getDreambreakerActivePlayers({ scoreA: 12, scoreB: 10, orderA, orderB }).isSwitchEndsPoint,
      ).toBe(false);
    });

    it('validates doubles 11 win-by-2 and Dreambreaker rally 21 win-by-2', () => {
      expect(validateMlbSubMatchScore('WD', 11, 9, DEFAULT_MLB_MLP_PRO_CONFIG).valid).toBe(true);
      expect(validateMlbSubMatchScore('WD', 11, 10, DEFAULT_MLB_MLP_PRO_CONFIG).valid).toBe(false);
      expect(validateMlbSubMatchScore('DREAMBREAKER', 21, 19, DEFAULT_MLB_MLP_PRO_CONFIG).valid).toBe(
        true,
      );
      expect(validateMlbSubMatchScore('DREAMBREAKER', 21, 20, DEFAULT_MLB_MLP_PRO_CONFIG).valid).toBe(
        false,
      );
      expect(validateMlbSubMatchScore('DREAMBREAKER', 24, 22, DEFAULT_MLB_MLP_PRO_CONFIG).valid).toBe(
        true,
      );
    });
  });

  describe('calculateMlbStandings (3-2-1-0 + 5-tier tiebreakers)', () => {
    it('awards 3 pts for regulation win, 2 pts for DB win, 1 pt for DB loss, 0 pts for regulation loss and breaks ties accurately', () => {
      const teams = [
        { id: 'tA', name: 'Alpha', seed: 1 },
        { id: 'tB', name: 'Beta', seed: 2 },
        { id: 'tC', name: 'Gamma', seed: 3 },
      ];

      // Match 1: Alpha beats Beta 3-1 (Alpha +3, Beta +0)
      // Match 2: Gamma beats Alpha 3-2 via Dreambreaker (Gamma +2, Alpha +1)
      // Match 3: Beta beats Gamma 3-1 (Beta +3, Gamma +0)
      // Final points:
      // Alpha = 3 + 1 = 4 pts, 1W-1L, games won 3+2=5, lost 1+3=4 (gameDiff +1)
      // Beta  = 0 + 3 = 3 pts, 1W-1L, games won 1+3=4, lost 3+1=4 (gameDiff 0)
      // Gamma = 2 + 0 = 2 pts, 1W-1L, games won 3+1=4, lost 2+3=5 (gameDiff -1)
      const parents: MlbStandingParentMatchInput[] = [
        {
          id: 'm1',
          team1Id: 'tA',
          team2Id: 'tB',
          winnerId: 'tA',
          status: 'completed',
          resolvedByDreambreaker: false,
        },
        {
          id: 'm2',
          team1Id: 'tC',
          team2Id: 'tA',
          winnerId: 'tC',
          status: 'completed',
          resolvedByDreambreaker: true,
        },
        {
          id: 'm3',
          team1Id: 'tB',
          team2Id: 'tC',
          winnerId: 'tB',
          status: 'completed',
          resolvedByDreambreaker: false,
        },
      ];

      const subs: MlbStandingSubMatchInput[] = [
        // m1: A 3-1 B
        { parentMatchId: 'm1', slotOrder: 1, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 6, winnerSide: 'a' },
        { parentMatchId: 'm1', slotOrder: 2, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 8, winnerSide: 'a' },
        { parentMatchId: 'm1', slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 8, scoreB: 11, winnerSide: 'b' },
        { parentMatchId: 'm1', slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },
        // m2: C 3-2 A (Dreambreaker)
        { parentMatchId: 'm2', slotOrder: 1, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 7, winnerSide: 'a' },
        { parentMatchId: 'm2', slotOrder: 2, subCode: 'MD', status: 'confirmed', scoreA: 9, scoreB: 11, winnerSide: 'b' },
        { parentMatchId: 'm2', slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 11, scoreB: 9, winnerSide: 'a' },
        { parentMatchId: 'm2', slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 7, scoreB: 11, winnerSide: 'b' },
        { parentMatchId: 'm2', slotOrder: 5, subCode: 'DREAMBREAKER', isTiebreaker: true, status: 'confirmed', scoreA: 21, scoreB: 19, winnerSide: 'a' },
        // m3: B 3-1 C
        { parentMatchId: 'm3', slotOrder: 1, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 4, winnerSide: 'a' },
        { parentMatchId: 'm3', slotOrder: 2, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 7, winnerSide: 'a' },
        { parentMatchId: 'm3', slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 7, scoreB: 11, winnerSide: 'b' },
        { parentMatchId: 'm3', slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },
      ];

      const standings = calculateMlbStandings(teams, parents, subs);
      expect(standings.map((r) => [r.teamId, r.standingsPoints, r.gameDiff])).toEqual([
        ['tA', 4, 1],
        ['tB', 3, 0],
        ['tC', 2, -1],
      ]);
      expect(standings[0]?.dreambreakerLosses).toBe(1);
      expect(standings[0]?.regulationWins).toBe(1);
      expect(standings[2]?.dreambreakerWins).toBe(1);
      expect(standings[2]?.regulationLosses).toBe(1);
    });

    it('breaks equal points + wins + gameDiff + pointDiff via head-to-head and flags complete deadlocks', () => {
      const teams = [
        { id: 't1', name: 'Team 1' },
        { id: 't2', name: 'Team 2' },
      ];
      // t2 beats t1 via Dreambreaker 3-2? No, make both 2 pts? Wait: 2 teams equal points via identical records vs 3rd/4th teams
      const teams4 = [
        ...teams,
        { id: 't3', name: 'Team 3' },
        { id: 't4', name: 'Team 4' },
      ];
      // t2 beats t1 3-1 (+3 vs 0), t1 beats t3 3-1 (+3), t2 loses to t4 1-3 (0): both have 3 pts, 1W-1L, gameDiff 0, pointDiff 0
      const parents: MlbStandingParentMatchInput[] = [
        { id: 'p1', team1Id: 't2', team2Id: 't1', winnerId: 't2', status: 'completed' },
        { id: 'p2', team1Id: 't1', team2Id: 't3', winnerId: 't1', status: 'completed' },
        { id: 'p3', team1Id: 't4', team2Id: 't2', winnerId: 't4', status: 'completed' },
      ];
      const subs: MlbStandingSubMatchInput[] = [
        { parentMatchId: 'p1', slotOrder: 1, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },
        { parentMatchId: 'p1', slotOrder: 2, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },
        { parentMatchId: 'p1', slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 5, scoreB: 11, winnerSide: 'b' },
        { parentMatchId: 'p1', slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },

        { parentMatchId: 'p2', slotOrder: 1, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },
        { parentMatchId: 'p2', slotOrder: 2, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },
        { parentMatchId: 'p2', slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 5, scoreB: 11, winnerSide: 'b' },
        { parentMatchId: 'p2', slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },

        { parentMatchId: 'p3', slotOrder: 1, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },
        { parentMatchId: 'p3', slotOrder: 2, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },
        { parentMatchId: 'p3', slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 5, scoreB: 11, winnerSide: 'b' },
        { parentMatchId: 'p3', slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 11, scoreB: 5, winnerSide: 'a' },
      ];
      const standings = calculateMlbStandings(teams4, parents, subs);
      const t2Row = standings.find((r) => r.teamId === 't2')!;
      const t1Row = standings.find((r) => r.teamId === 't1')!;
      expect(t2Row.rank).toBeLessThan(t1Row.rank); // t2 won head-to-head against t1
      expect(t2Row.needsPlayoffOrDraw).toBe(false);
    });
  });
});
