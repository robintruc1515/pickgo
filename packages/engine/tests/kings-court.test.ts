import { describe, it, expect } from 'vitest';
import {
  initKingsCourt,
  processKingsCourtRound,
  finalizeKingsCourtByTime,
  type KingsCourtMatchResult,
} from '../src/formats/kings-court.js';

describe('King\'s Court Engine — Hải Vân Bay Cup (22 đội / 11 sân)', () => {
  it('simulates Hải Vân Bay Cup 22 teams / 11 courts with 3/5/6 streak bonuses, withdrawal & time-stop', () => {
    const teams = Array.from({ length: 22 }, (_, i) => ({
      id: `team-${i + 1}`,
      name: `Đội HVB ${i + 1}`,
    }));

    let state = initKingsCourt(teams, { courtCount: 11 });
    expect(state.round).toBe(1);
    expect(state.courtAssignments).toHaveLength(11);
    expect(state.courtAssignments[0]!.isKingCourt).toBe(true);
    expect(state.courtAssignments[0]!.team1Id).toBe('team-1');
    expect(state.courtAssignments[0]!.team2Id).toBe('team-2');

    // Run 5 rounds where team-1 defends Court 1 (King Court) every round
    for (let r = 1; r <= 5; r++) {
      const results: KingsCourtMatchResult[] = state.courtAssignments.map((ca) => ({
        courtNumber: ca.courtNumber,
        team1Id: ca.team1Id!,
        team2Id: ca.team2Id,
        // On Court 1, keep team-1 winning if present, otherwise team1 wins 11-7
        team1Score: ca.courtNumber === 1 && ca.team2Id === 'team-1' ? 7 : 11,
        team2Score: ca.courtNumber === 1 && ca.team2Id === 'team-1' ? 11 : 7,
      }));

      // Simulate team-22 withdrawing in Round 3
      const withdrawals = r === 3 ? ['team-22'] : [];
      state = processKingsCourtRound(state, results, withdrawals);
    }

    const kingTeam = state.teams['team-1']!;
    expect(kingTeam.currentCourt).toBe(1);
    expect(kingTeam.kingStreak).toBe(5);
    // Bonuses across 5 rounds on Court 1:
    // R1 (streak 1 -> +3), R2 (streak 2 -> +3), R3 (streak 3 -> +5), R4 (streak 4 -> +5), R5 (streak 5 -> +6)
    expect(kingTeam.bonusPointsEarned).toBe(3 + 3 + 5 + 5 + 6);
    expect(kingTeam.totalPoints).toBe(5 * 2 + 22); // 5 wins * 2 + 22 bonus = 32

    expect(state.teams['team-22']!.withdrawn).toBe(true);

    // Stop by time at Round 6
    const finalized = finalizeKingsCourtByTime(state);
    expect(finalized.state.stoppedByTime).toBe(true);
    expect(finalized.standings[0]!.teamId).toBe('team-1');
    expect(finalized.standings[finalized.standings.length - 1]!.teamId).toBe('team-22');
  });
});
