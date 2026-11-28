// ============================================================================
// Tests: Draw Module – Bốc thăm chia bảng
// ============================================================================

import { describe, it, expect } from 'vitest';
import { randomDraw, serpentineDraw } from '../src/draw/index.js';
import { createUUID, type Team, type UUID, type DrawConfig } from '../src/types.js';

/** Helper: tạo team giả */
function makeTeam(seed: number | null = null, idx: number = 0): Team {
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

function makeTeams(count: number): Team[] {
  return Array.from({ length: count }, (_, i) => makeTeam(null, i + 1));
}

function makeSeededTeams(count: number): Team[] {
  return Array.from({ length: count }, (_, i) => makeTeam(i + 1, i + 1));
}

describe('randomDraw', () => {
  it('chia đều 6 đội vào 3 bảng (2 đội/bảng)', () => {
    const teams = makeTeams(6);
    const config: DrawConfig = { teams, groupCount: 3, useSerpentineSeeding: false };
    const groups = randomDraw(config);

    expect(groups).toHaveLength(3);
    groups.forEach(g => {
      expect(g.teamIds).toHaveLength(2);
      expect(g.name).toMatch(/^Bảng [A-C]$/);
    });

    // Tất cả team IDs phải có mặt đúng 1 lần
    const allIds = groups.flatMap(g => g.teamIds);
    expect(new Set(allIds).size).toBe(6);
  });

  it('chia không đều: 7 đội vào 3 bảng (3+2+2)', () => {
    const teams = makeTeams(7);
    const groups = randomDraw({ teams, groupCount: 3, useSerpentineSeeding: false });

    expect(groups).toHaveLength(3);
    const sizes = groups.map(g => g.teamIds.length).sort();
    // Sizes should be [2, 2, 3] (order may vary)
    expect(sizes).toEqual([2, 2, 3]);

    const allIds = groups.flatMap(g => g.teamIds);
    expect(new Set(allIds).size).toBe(7);
  });

  it('1 bảng chứa tất cả', () => {
    const teams = makeTeams(5);
    const groups = randomDraw({ teams, groupCount: 1, useSerpentineSeeding: false });
    expect(groups).toHaveLength(1);
    expect(groups[0].teamIds).toHaveLength(5);
  });

  it('throw khi groupCount = 0', () => {
    expect(() => randomDraw({ teams: makeTeams(4), groupCount: 0, useSerpentineSeeding: false }))
      .toThrow('groupCount phải >= 1');
  });

  it('throw khi teams rỗng', () => {
    expect(() => randomDraw({ teams: [], groupCount: 1, useSerpentineSeeding: false }))
      .toThrow('Danh sách đội không được rỗng');
  });

  it('throw khi groupCount > số đội', () => {
    expect(() => randomDraw({ teams: makeTeams(2), groupCount: 5, useSerpentineSeeding: false }))
      .toThrow('groupCount không được lớn hơn số đội');
  });
});

describe('serpentineDraw', () => {
  it('phân bổ 8 đội seeded vào 4 bảng (serpentine)', () => {
    const teams = makeSeededTeams(8);
    const groups = serpentineDraw({ teams, groupCount: 4, useSerpentineSeeding: true });

    expect(groups).toHaveLength(4);
    groups.forEach(g => expect(g.teamIds).toHaveLength(2));

    // Seed 1 ở Bảng A, Seed 2 ở Bảng B, Seed 3 ở Bảng C, Seed 4 ở Bảng D
    // Seed 5 ở Bảng D (serpentine), Seed 6 ở Bảng C, Seed 7 ở Bảng B, Seed 8 ở Bảng A
    expect(groups[0].teamIds).toContain(teams[0].id); // seed 1
    expect(groups[0].teamIds).toContain(teams[7].id); // seed 8
    expect(groups[1].teamIds).toContain(teams[1].id); // seed 2
    expect(groups[1].teamIds).toContain(teams[6].id); // seed 7
    expect(groups[2].teamIds).toContain(teams[2].id); // seed 3
    expect(groups[2].teamIds).toContain(teams[5].id); // seed 6
    expect(groups[3].teamIds).toContain(teams[3].id); // seed 4
    expect(groups[3].teamIds).toContain(teams[4].id); // seed 5
  });

  it('xử lý mix seeded + unseeded', () => {
    const teams = [
      makeTeam(1, 1),
      makeTeam(2, 2),
      makeTeam(null, 3),
      makeTeam(null, 4),
      makeTeam(null, 5),
      makeTeam(null, 6),
    ];
    const groups = serpentineDraw({ teams, groupCount: 2, useSerpentineSeeding: true });

    expect(groups).toHaveLength(2);
    // Seed 1 → Bảng A, Seed 2 → Bảng B
    expect(groups[0].teamIds).toContain(teams[0].id);
    expect(groups[1].teamIds).toContain(teams[1].id);
    // Tất cả đội đều được phân bổ
    const allIds = groups.flatMap(g => g.teamIds);
    expect(new Set(allIds).size).toBe(6);
  });

  it('tên bảng đúng thứ tự A-Z', () => {
    const groups = serpentineDraw({
      teams: makeTeams(10),
      groupCount: 5,
      useSerpentineSeeding: false,
    });
    expect(groups.map(g => g.name)).toEqual([
      'Bảng A', 'Bảng B', 'Bảng C', 'Bảng D', 'Bảng E',
    ]);
  });
});
