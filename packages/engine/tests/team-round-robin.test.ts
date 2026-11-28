import { describe, it, expect } from 'vitest';
import {
  generateTeamRoundRobin,
  selectMixedPairAtCourt,
  triggerFinalBattle,
  computeTeamRoundRobinStandings,
  type SquadTeam,
} from '../src/formats/team-round-robin.js';

describe('Multi-Event Team Round Robin', () => {
  const makeSquad = (idx: number): SquadTeam => ({
    id: `sq-${idx}`,
    name: `Đội ${idx}`,
    players: [
      { id: `sq-${idx}-m1`, name: `Nam 1.${idx}`, gender: 'male' },
      { id: `sq-${idx}-m2`, name: `Nam 2.${idx}`, gender: 'male' },
      { id: `sq-${idx}-w1`, name: `Nữ 1.${idx}`, gender: 'female' },
      { id: `sq-${idx}-w2`, name: `Nữ 2.${idx}`, gender: 'female' },
    ],
  });

  it('generates ties for 4 squads, allows court-side Mixed pair selection, triggers Final Battle on tie & ranks standings', () => {
    const squads = [1, 2, 3, 4].map(makeSquad);
    const ties = generateTeamRoundRobin(squads);
    expect(ties).toHaveLength(6); // 4 teams round robin = 6 ties

    // Select custom Mixed pair at court for tie 0
    let tie = selectMixedPairAtCourt(ties[0]!, 'team1', 'sq-1-m2', 'sq-1-w2');
    const mxd = tie.subMatches.find((s) => s.type === 'mixed_doubles')!;
    expect(mxd.team1PlayerIds).toEqual(['sq-1-m2', 'sq-1-w2']);

    // Simulate weighted tie deadlock: MD (weight 1) won by team1, WD (weight 1) won by team2, MXD (weight 2) split?
    // Or 2 submatches each weight 1: MD -> team1, WD -> team2 => 1-1 tie -> trigger Final Battle
    tie = {
      ...tie,
      subMatches: [
        { ...tie.subMatches[0]!, status: 'completed', team1Score: 11, team2Score: 8, winnerTeamId: tie.team1Id },
        { ...tie.subMatches[1]!, status: 'completed', team1Score: 7, team2Score: 11, winnerTeamId: tie.team2Id },
      ],
    };

    const withFinalBattle = triggerFinalBattle(tie, 'sq-1-m1', 'sq-4-m1');
    expect(withFinalBattle.finalBattle).toBeDefined();
    expect(withFinalBattle.finalBattle!.type).toBe('singles_decider');

    // Complete Final Battle for team1
    const completedTie = {
      ...withFinalBattle,
      winnerTeamId: withFinalBattle.team1Id,
      finalBattle: {
        ...withFinalBattle.finalBattle!,
        status: 'completed' as const,
        team1Score: 11,
        team2Score: 9,
        winnerTeamId: withFinalBattle.team1Id,
      },
    };

    const standings = computeTeamRoundRobinStandings(squads, [completedTie]);
    expect(standings[0]!.teamId).toBe(completedTie.team1Id);
    expect(standings[0]!.tiesWon).toBe(1);
    expect(standings[0]!.weightedPoints).toBe(2);
  });
});
