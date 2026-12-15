import { describe, expect, it } from 'vitest';
import {
  generatePresetGroupDraw,
  type GroupDrawTeamInput,
  type PresetSlotAssignment,
} from '../group-draw.js';

function makeTeams(count: number): GroupDrawTeamInput[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `team-${idx + 1}`,
    name: `Đội ${idx + 1}`,
    seed: idx < 4 ? idx + 1 : null,
    isSeeded: idx < 4,
    clubId: idx % 2 === 0 ? 'club-a' : 'club-b',
  }));
}

describe('generatePresetGroupDraw', () => {
  it('places all 12 teams into exact preset slots A1..D3 in full mode with non-matching decoyGroupCodes', () => {
    const teams = makeTeams(12);
    const groupCodes = ['A', 'B', 'C', 'D'];
    // Reverse order to prove RNG seed does NOT override preset positions
    const assignments: PresetSlotAssignment[] = [];
    let tIdx = teams.length - 1;
    for (const code of groupCodes) {
      for (let slotIndex = 1; slotIndex <= 3; slotIndex++) {
        assignments.push({
          groupCode: code,
          slotIndex,
          slotCode: `${code}${slotIndex}`,
          teamId: teams[tIdx--]!.id,
        });
      }
    }

    const result = generatePresetGroupDraw({
      teams,
      groupCount: 4,
      presetMode: 'full',
      slotAssignments: assignments,
      rngSeed: 'PG-GRP-2026-TEST01',
    });

    expect(result.format).toBe('rr_to_ko');
    expect(result.groupCount).toBe(4);
    expect(result.groups).toHaveLength(4);

    const expectedIds = [...teams].reverse().map((t) => t.id);
    const actualIds: string[] = [];

    result.groups.forEach((g, gi) => {
      expect(g.code).toBe(groupCodes[gi]);
      expect(g.name).toBe(`Bảng ${groupCodes[gi]}`);
      expect(g.teams).toHaveLength(3);
      g.teams.forEach((team, si) => {
        expect(team.groupCode).toBe(groupCodes[gi]);
        expect(team.slotCode).toBe(`${groupCodes[gi]}${si + 1}`);
        expect(result.decoyGroupCodes[team.id]).toBeDefined();
        expect(result.decoyGroupCodes[team.id]).not.toBe(groupCodes[gi]);
        actualIds.push(team.id);
      });
    });

    expect(actualIds).toEqual(expectedIds);
    expect(result.potBreakdown).toHaveLength(3);
  });

  it('pins 4 teams to A1, B1, C1, D1 in partial mode and deterministically balances remaining 8 teams', () => {
    const teams = makeTeams(12);
    const pinned: PresetSlotAssignment[] = [
      { groupCode: 'A', slotIndex: 1, teamId: 'team-1' },
      { groupCode: 'B', slotIndex: 1, teamId: 'team-2' },
      { groupCode: 'C', slotIndex: 1, teamId: 'team-3' },
      { groupCode: 'D', slotIndex: 1, teamId: 'team-4' },
    ];

    const run1 = generatePresetGroupDraw({
      teams,
      groupCount: 4,
      presetMode: 'partial',
      slotAssignments: pinned,
      rngSeed: 'PG-GRP-2026-PART01',
    });
    const run2 = generatePresetGroupDraw({
      teams,
      groupCount: 4,
      presetMode: 'partial',
      slotAssignments: pinned,
      rngSeed: 'PG-GRP-2026-PART01',
    });

    expect(run1).toEqual(run2);
    expect(run1.groups[0]!.teams[0]!.id).toBe('team-1');
    expect(run1.groups[1]!.teams[0]!.id).toBe('team-2');
    expect(run1.groups[2]!.teams[0]!.id).toBe('team-3');
    expect(run1.groups[3]!.teams[0]!.id).toBe('team-4');

    const assignedSet = new Set<string>();
    for (const g of run1.groups) {
      expect(g.teams).toHaveLength(3);
      for (const t of g.teams) {
        expect(assignedSet.has(t.id)).toBe(false);
        assignedSet.add(t.id);
        expect(run1.decoyGroupCodes[t.id]).not.toBe(g.code);
      }
    }
    expect(assignedSet.size).toBe(12);
  });

  it('keeps non-divisible partial groups balanced within 1 team even when one group already has max-size pins', () => {
    const teams = makeTeams(10); // 4 groups -> sizes must be 3,3,2,2
    const result = generatePresetGroupDraw({
      teams,
      groupCount: 4,
      presetMode: 'partial',
      slotAssignments: [
        { groupCode: 'D', slotIndex: 1, teamId: 'team-1' },
        { groupCode: 'D', slotIndex: 2, teamId: 'team-2' },
        { groupCode: 'D', slotIndex: 3, teamId: 'team-3' },
      ],
      rngSeed: 'PG-GRP-2026-ODD10',
    });

    const sizes = result.groups.map((g) => g.teams.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(10);
    expect(result.groups[3]!.teams.map((t) => t.id)).toEqual(['team-1', 'team-2', 'team-3']);
  });

  it('rejects duplicate team_id, duplicate slot, invalid groupCode, unknown team_id, and incomplete full mode', () => {
    const teams = makeTeams(8);

    expect(() =>
      generatePresetGroupDraw({
        teams,
        groupCount: 4,
        presetMode: 'partial',
        slotAssignments: [
          { groupCode: 'A', slotIndex: 1, teamId: 'team-1' },
          { groupCode: 'B', slotIndex: 1, teamId: 'team-1' },
        ],
        rngSeed: 'SEED',
      }),
    ).toThrow(/DUPLICATE_TEAM_IN_PRESET/);

    expect(() =>
      generatePresetGroupDraw({
        teams,
        groupCount: 4,
        presetMode: 'partial',
        slotAssignments: [
          { groupCode: 'A', slotIndex: 1, teamId: 'team-1' },
          { groupCode: 'A', slotIndex: 1, teamId: 'team-2' },
        ],
        rngSeed: 'SEED',
      }),
    ).toThrow(/DUPLICATE_SLOT_IN_PRESET/);

    expect(() =>
      generatePresetGroupDraw({
        teams,
        groupCount: 4,
        presetMode: 'partial',
        slotAssignments: [{ groupCode: 'E', slotIndex: 1, teamId: 'team-1' }],
        rngSeed: 'SEED',
      }),
    ).toThrow(/INVALID_GROUP_CODE/);

    expect(() =>
      generatePresetGroupDraw({
        teams,
        groupCount: 4,
        presetMode: 'partial',
        slotAssignments: [{ groupCode: 'A', slotIndex: 1, teamId: 'ghost-999' }],
        rngSeed: 'SEED',
      }),
    ).toThrow(/TEAM_NOT_IN_EVENT/);

    expect(() =>
      generatePresetGroupDraw({
        teams,
        groupCount: 4,
        presetMode: 'full',
        slotAssignments: [{ groupCode: 'A', slotIndex: 1, teamId: 'team-1' }],
        rngSeed: 'SEED',
      }),
    ).toThrow(/INCOMPLETE_TEAM_ASSIGNMENTS/);
  });
});
