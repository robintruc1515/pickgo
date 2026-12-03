import { describe, expect, it } from 'vitest';
import {
  generateGroupDraw,
  buildRrToKoBracketSpec,
  checkKnockoutEditSafety,
  circleMethodRounds,
  type GroupDrawTeamInput,
} from '../src/index.js';

function makeTeams(count: number): GroupDrawTeamInput[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `t-${i + 1}`,
    name: `Đội ${i + 1}`,
    seed: i < 4 ? i + 1 : null,
    isSeeded: i < 4,
    clubId: i % 2 === 0 ? 'club-alpha' : 'club-beta',
    skillWeight: 10 - (i % 5),
  }));
}

describe('Live Group Draw & Pro Knockout Bracket Engine', () => {
  it('1. Reproduces exact group assignments deterministically with the same rngSeed across all 3 rules', () => {
    const teams = makeTeams(16);
    for (const rule of ['open_random', 'pot_seeding', 'balanced_club_guard'] as const) {
      const a = generateGroupDraw({
        teams,
        format: 'rr_to_ko',
        groupCount: 4,
        rule,
        rngSeed: 'PG-GRP-2026-TEST1',
      });
      const b = generateGroupDraw({
        teams,
        format: 'rr_to_ko',
        groupCount: 4,
        rule,
        rngSeed: 'PG-GRP-2026-TEST1',
      });
      expect(a.groups.map((g) => g.teams.map((t) => t.id))).toEqual(
        b.groups.map((g) => g.teams.map((t) => t.id)),
      );
      expect(a.decoyGroupCodes).toEqual(b.decoyGroupCodes);
    }
  });

  it('2. pot_seeding places at most 1 seeded team (Pot 1) into each of 4 groups for 16 teams', () => {
    const teams = makeTeams(16);
    const out = generateGroupDraw({
      teams,
      format: 'rr_to_ko',
      groupCount: 4,
      rule: 'pot_seeding',
      rngSeed: 'PG-GRP-2026-POT',
    });

    expect(out.groups).toHaveLength(4);
    for (const g of out.groups) {
      expect(g.teams).toHaveLength(4);
      const seededInGroup = g.teams.filter((t) => t.isSeeded);
      expect(seededInGroup).toHaveLength(1);
    }
  });

  it('3. rr_to_ko 10 teams / 2 groups (Mùa 7 style) produces 20 group matches + cross-seeded SF + Final + 3rd place', () => {
    const teams = makeTeams(10);
    const draw = generateGroupDraw({
      teams,
      format: 'rr_to_ko',
      groupCount: 2,
      rule: 'open_random',
      rngSeed: 'PG-GRP-2026-M7',
    });

    const groupMatchCount = draw.groups.reduce(
      (sum, g) =>
        sum +
        circleMethodRounds(g.teams.map((t) => t.id))
          .flat()
          .filter(([a, b]) => a !== null && b !== null).length,
      0,
    );
    expect(groupMatchCount).toBe(20);

    const spec = buildRrToKoBracketSpec(draw.groups, 2, { hasThirdPlace: true });
    expect(spec.totalQualifiers).toBe(4);
    expect(spec.bracketSize).toBe(4);
    expect(spec.matches).toHaveLength(4);

    const bk1 = spec.matches.find((m) => m.matchCode === 'BK1')!;
    const bk2 = spec.matches.find((m) => m.matchCode === 'BK2')!;
    const ck = spec.matches.find((m) => m.matchCode === 'CK')!;
    const h3 = spec.matches.find((m) => m.matchCode === 'H3')!;

    expect(bk1.sourceLabelA).toBe('Nhất Bảng A');
    expect(bk1.sourceLabelB).toBe('Nhì Bảng B');
    expect(bk2.sourceLabelA).toBe('Nhất Bảng B');
    expect(bk2.sourceLabelB).toBe('Nhì Bảng A');
    expect(ck.sourceLabelA).toBe('Thắng BK1');
    expect(ck.sourceLabelB).toBe('Thắng BK2');
    expect(h3.isThirdPlace).toBe(true);
    expect(h3.sourceLabelA).toBe('Thua BK1');
    expect(h3.sourceLabelB).toBe('Thua BK2');
  });

  it('4. knockout 6 teams gives top 2 seeds BYE into Semifinals and never outputs TBD', () => {
    const teams = makeTeams(6);
    const spec = buildRrToKoBracketSpec([], 0, {
      format: 'knockout',
      knockoutTeams: teams,
      hasThirdPlace: true,
    });

    expect(spec.bracketSize).toBe(8);
    const round1 = spec.matches.filter((m) => m.roundNumber === 1);
    const byes = round1.filter((m) => m.isBye);
    expect(byes).toHaveLength(2);
    expect(byes.map((b) => b.autoAdvanceTeamId).sort()).toEqual(['t-1', 't-2']);

    for (const m of spec.matches) {
      expect(m.sourceLabelA).not.toContain('TBD');
      expect(m.sourceLabelB).not.toContain('TBD');
    }
  });

  it('5. checkKnockoutEditSafety flags override when changing winner of a match whose downstream match is already in_progress/completed', () => {
    const safety = checkKnockoutEditSafety(
      [
        {
          id: 'm-tk1',
          matchCode: 'TK1',
          status: 'completed',
          winnerId: 'team-1',
          winnerNextMatchCode: 'BK1',
          loserNextMatchCode: null,
        },
        {
          id: 'm-bk1',
          matchCode: 'BK1',
          status: 'in_progress',
          winnerId: null,
          winnerNextMatchCode: 'CK',
          loserNextMatchCode: 'H3',
        },
      ],
      'm-tk1',
      'team-2',
    );

    expect(safety.requiresDirectorOverride).toBe(true);
    expect(safety.reasonRequired).toBe(true);
    expect(safety.impactedMatchCodes).toEqual(['BK1']);
  });

  it('6. pot_seeding 10 teams / 2 groups / 2 seeds puts 1 seed & 5 teams per group, and throws when teams < groupCount * 2', () => {
    const teams10 = Array.from({ length: 10 }, (_, i) => ({
      id: `t-${i + 1}`,
      name: `Đội ${i + 1}`,
      isSeeded: i < 2,
      clubId: i < 4 ? 'club-a' : 'club-b',
      skillTier: `tier_${(i % 4) + 1}`,
    }));

    const out = generateGroupDraw({
      teams: teams10,
      format: 'rr_to_ko',
      groupCount: 2,
      rule: 'pot_seeding',
      rngSeed: 'PG-GRP-2026-TEST10',
    });

    expect(out.groups).toHaveLength(2);
    expect(out.groups[0].teams).toHaveLength(5);
    expect(out.groups[1].teams).toHaveLength(5);
    expect(out.groups[0].teams.filter((t) => t.isSeeded)).toHaveLength(1);
    expect(out.groups[1].teams.filter((t) => t.isSeeded)).toHaveLength(1);

    expect(() =>
      generateGroupDraw({
        teams: teams10.slice(0, 3),
        format: 'rr_to_ko',
        groupCount: 2,
        rule: 'open_random',
        rngSeed: 'PG-GRP-2026-ERR',
      }),
    ).toThrow(/tối thiểu 4 đội/);
  });
});
