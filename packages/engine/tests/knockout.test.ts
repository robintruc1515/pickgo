// ============================================================================
// Tests: Knockout Bracket – Seeding, BYE, DAG
// ============================================================================

import { describe, it, expect } from 'vitest';
import {
  generateKnockoutBracket,
  advanceWinner,
  nextPowerOfTwo,
  generateSeedOrder,
} from '../src/formats/knockout.js';
import { createUUID, type Team, type UUID } from '../src/types.js';

function makeTeam(seed: number | null, idx: number): Team {
  return {
    id: createUUID(),
    categoryId: 'cat-1' as UUID,
    tournamentId: 'tour-1' as UUID,
    playerIds: [createUUID()],
    seed,
    name: `Team ${idx}`,
    withdrawn: false,
  };
}

describe('nextPowerOfTwo', () => {
  it.each([
    [1, 1],
    [2, 2],
    [3, 4],
    [4, 4],
    [5, 8],
    [7, 8],
    [8, 8],
    [9, 16],
    [16, 16],
    [17, 32],
  ])('nextPowerOfTwo(%i) = %i', (input, expected) => {
    expect(nextPowerOfTwo(input)).toBe(expected);
  });
});

describe('generateSeedOrder', () => {
  it('4 đội → pairs sum to bracketSize+1', () => {
    const order = generateSeedOrder(4);
    expect(order).toHaveLength(4);
    // Pairs: (order[0] vs order[1]), (order[2] vs order[3])
    // Each pair sums to bracketSize+1 = 5
    expect(order[0] + order[1]).toBe(5);
    expect(order[2] + order[3]).toBe(5);
    // All seeds present
    expect([...order].sort()).toEqual([1, 2, 3, 4]);
  });

  it('8 đội → seed 1 vs 8 ở trận 1', () => {
    const order = generateSeedOrder(8);
    expect(order).toHaveLength(8);
    // Pairs: (order[0] vs order[1]), (order[2] vs order[3]), ...
    expect(order[0] + order[1]).toBe(9); // 1+8
    expect(order[2] + order[3]).toBe(9); // 5+4
    expect(order[4] + order[5]).toBe(9); // 3+6
    expect(order[6] + order[7]).toBe(9); // 7+2
  });
});

describe('generateKnockoutBracket', () => {
  it('4 đội → 2 vòng, 3 trận', () => {
    const teams = Array.from({ length: 4 }, (_, i) => makeTeam(i + 1, i + 1));
    const bracket = generateKnockoutBracket(
      teams,
      'cat-1' as UUID,
      'tour-1' as UUID,
    );

    expect(bracket.rounds).toBe(2);
    expect(bracket.bracketSize).toBe(4);
    expect(bracket.matches).toHaveLength(3);

    // Vòng 1: 2 trận, Vòng 2 (chung kết): 1 trận
    const round1 = bracket.matches.filter(m => m.round === 1);
    const round2 = bracket.matches.filter(m => m.round === 2);
    expect(round1).toHaveLength(2);
    expect(round2).toHaveLength(1);

    // Chung kết có feeder từ 2 trận vòng 1
    expect(round2[0].feederMatch1Id).toBe(round1[0].id);
    expect(round2[0].feederMatch2Id).toBe(round1[1].id);

    // Vòng 1 không có feeder
    round1.forEach(m => {
      expect(m.feederMatch1Id).toBeNull();
      expect(m.feederMatch2Id).toBeNull();
    });
  });

  it('3 đội → bracketSize=4, 1 BYE tự động advance', () => {
    const teams = Array.from({ length: 3 }, (_, i) => makeTeam(i + 1, i + 1));
    const bracket = generateKnockoutBracket(
      teams,
      'cat-1' as UUID,
      'tour-1' as UUID,
    );

    expect(bracket.bracketSize).toBe(4);
    expect(bracket.rounds).toBe(2);

    // 1 trận BYE (walkover) ở vòng 1
    const round1 = bracket.matches.filter(m => m.round === 1);
    const byeMatches = round1.filter(m => m.walkover);
    expect(byeMatches).toHaveLength(1);
    expect(byeMatches[0].winnerId).not.toBeNull();

    // Trận chung kết phải có 1 đội đã được advance từ BYE
    const final = bracket.matches.find(m => m.round === 2)!;
    const byeWinner = byeMatches[0].winnerId;
    // BYE winner should be propagated to the final
    expect(final.team1Id === byeWinner || final.team2Id === byeWinner).toBe(true);
  });

  it('8 đội → 3 vòng, 7 trận', () => {
    const teams = Array.from({ length: 8 }, (_, i) => makeTeam(i + 1, i + 1));
    const bracket = generateKnockoutBracket(
      teams,
      'cat-1' as UUID,
      'tour-1' as UUID,
    );

    expect(bracket.rounds).toBe(3);
    expect(bracket.bracketSize).toBe(8);
    expect(bracket.matches).toHaveLength(7);

    // 4 + 2 + 1
    expect(bracket.matches.filter(m => m.round === 1)).toHaveLength(4);
    expect(bracket.matches.filter(m => m.round === 2)).toHaveLength(2);
    expect(bracket.matches.filter(m => m.round === 3)).toHaveLength(1);
  });

  it('5 đội → bracketSize=8, 3 BYE', () => {
    const teams = Array.from({ length: 5 }, (_, i) => makeTeam(i + 1, i + 1));
    const bracket = generateKnockoutBracket(
      teams,
      'cat-1' as UUID,
      'tour-1' as UUID,
    );

    expect(bracket.bracketSize).toBe(8);
    const byeMatches = bracket.matches.filter(m => m.round === 1 && m.walkover);
    expect(byeMatches).toHaveLength(3);
  });

  it('throw khi < 2 đội', () => {
    expect(() =>
      generateKnockoutBracket(
        [makeTeam(1, 1)],
        'cat-1' as UUID,
        'tour-1' as UUID,
      ),
    ).toThrow('Cần ít nhất 2 đội');
  });

  it('tất cả match ID là duy nhất', () => {
    const teams = Array.from({ length: 16 }, (_, i) => makeTeam(i + 1, i + 1));
    const bracket = generateKnockoutBracket(
      teams,
      'cat-1' as UUID,
      'tour-1' as UUID,
    );

    const ids = bracket.matches.map(m => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('advanceWinner', () => {
  it('đưa winner vào trận kế tiếp', () => {
    const teams = Array.from({ length: 4 }, (_, i) => makeTeam(i + 1, i + 1));
    const bracket = generateKnockoutBracket(
      teams,
      'cat-1' as UUID,
      'tour-1' as UUID,
    );

    const round1 = bracket.matches.filter(m => m.round === 1);
    const winner1 = round1[0].team1Id!;

    const updated = advanceWinner(bracket.matches, round1[0].id, winner1);

    // Find final match
    const final = updated.find(m => m.round === 2)!;
    expect(final.team1Id).toBe(winner1);

    // Completed match should have winnerId and loserId
    const completedMatch = updated.find(m => m.id === round1[0].id)!;
    expect(completedMatch.winnerId).toBe(winner1);
    expect(completedMatch.loserId).toBe(round1[0].team2Id);
  });

  it('throw khi match không tồn tại', () => {
    expect(() =>
      advanceWinner([], 'nonexistent' as UUID, 'winner' as UUID),
    ).toThrow('Không tìm thấy trận');
  });
});
