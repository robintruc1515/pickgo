import { describe, expect, it } from 'vitest';
import type { BracketMatchItem, BracketTeamItem } from '../../draw/group-draw-types';
import {
  buildBracketWingColumns,
  computeBracketConnectors,
  computeLinearBracketConnectors,
  formatBracketMatchMetaLine,
  formatBracketParticipantBadge,
  isFestiveBracketTournament,
  resolveBracketCardTier,
  sanitizeBracketSlotLabel,
} from '../premium-bracket';

function makeMatch(overrides: Partial<BracketMatchItem> & { id: string }): BracketMatchItem {
  return {
    group_id: null,
    bracket_round: 1,
    bracket_position: 1,
    round: 1,
    match_index: 1,
    team1_id: null,
    team2_id: null,
    winner_id: null,
    loser_id: null,
    status: 'scheduled',
    walkover: false,
    court_id: null,
    court_name: 'Sân 1',
    feeder_match1_id: null,
    feeder_match2_id: null,
    feeder_match1_slot: 'winner',
    feeder_match2_slot: 'winner',
    bracket_meta: { match_code: overrides.id, round_name: 'Vòng đấu' },
    version: 1,
    game_scores: [],
    ...overrides,
  };
}

describe('Premium Sports Bracket helpers', () => {
  it('resolveBracketCardTier distinguishes early, semifinal, final, and third_place cleanly', () => {
    const qf = makeMatch({
      id: 'TK1',
      bracket_round: 1,
      bracket_meta: { match_code: 'TK1', round_name: 'Tứ kết' },
    });
    const sf = makeMatch({
      id: 'BK1',
      bracket_round: 2,
      bracket_meta: { match_code: 'BK1', round_name: 'Bán kết' },
    });
    const fin = makeMatch({
      id: 'KO-FINAL',
      bracket_round: 3,
      bracket_meta: { match_code: 'KO-FINAL', round_name: 'Chung kết' },
    });
    const third = makeMatch({
      id: 'KO-3RD',
      bracket_round: 3,
      bracket_meta: { match_code: 'KO-3RD', round_name: 'Tranh Hạng 3', is_third_place: true },
    });

    expect(resolveBracketCardTier(qf, 3)).toBe('early');
    expect(resolveBracketCardTier(sf, 3)).toBe('semifinal');
    expect(resolveBracketCardTier(fin, 3)).toBe('final');
    expect(resolveBracketCardTier(third, 3)).toBe('third_place');

    // 4-team bracket (finalRound = 2)
    expect(resolveBracketCardTier(makeMatch({ id: 'BK2', bracket_round: 1, bracket_meta: { match_code: 'BK2' } }), 2)).toBe('semifinal');
    expect(resolveBracketCardTier(makeMatch({ id: 'CK', bracket_round: 2, bracket_meta: { match_code: 'CK' } }), 2)).toBe('final');
  });

  it('sanitizeBracketSlotLabel blocks "TBD" strings and preserves Vietnamese labels', () => {
    expect(sanitizeBracketSlotLabel('TBD')).toBe('Chờ xác định');
    expect(sanitizeBracketSlotLabel(' tbd ')).toBe('Chờ xác định');
    expect(sanitizeBracketSlotLabel('')).toBe('Chờ xác định');
    expect(sanitizeBracketSlotLabel('Nhất Bảng A')).toBe('Nhất Bảng A');
    expect(sanitizeBracketSlotLabel('Thắng BK1')).toBe('Thắng BK1');
  });

  it('buildBracketWingColumns builds symmetric left/right wings for 4-team, 8-team, and 16-team scales', () => {
    // 4-team scale (5H Dawn Cup structure)
    const fourTeamMatches: BracketMatchItem[] = [
      makeMatch({
        id: 'bk1',
        bracket_round: 1,
        bracket_meta: { match_code: 'BK1', bracket_wing: 'left', winner_next_match_code: 'KO-FINAL' },
      }),
      makeMatch({
        id: 'bk2',
        bracket_round: 1,
        bracket_meta: { match_code: 'BK2', bracket_wing: 'right', winner_next_match_code: 'KO-FINAL' },
      }),
      makeMatch({ id: 'fin', bracket_round: 2, bracket_meta: { match_code: 'KO-FINAL', bracket_wing: 'center' } }),
      makeMatch({
        id: 'third',
        bracket_round: 2,
        bracket_meta: { match_code: 'KO-3RD', bracket_wing: 'center', is_third_place: true },
      }),
    ];
    const fourLayout = buildBracketWingColumns(fourTeamMatches);
    expect(fourLayout.finalRound).toBe(2);
    expect(fourLayout.leftWingRounds).toHaveLength(1);
    expect(fourLayout.leftWingRounds[0]!.matches.map((m) => m.id)).toEqual(['bk1']);
    expect(fourLayout.rightWingRounds).toHaveLength(1);
    expect(fourLayout.rightWingRounds[0]!.matches.map((m) => m.id)).toEqual(['bk2']);
    expect(fourLayout.finalMatch?.id).toBe('fin');
    expect(fourLayout.thirdPlaceMatch?.id).toBe('third');

    // 16-team scale (no explicit wing meta -> balanced half split, right wing reversed outer-last)
    const sixteenMatches: BracketMatchItem[] = [];
    for (let i = 1; i <= 8; i++) {
      sixteenMatches.push(makeMatch({ id: `r16-${i}`, bracket_round: 1, bracket_position: i, match_index: i }));
    }
    for (let i = 1; i <= 4; i++) {
      sixteenMatches.push(makeMatch({ id: `qf-${i}`, bracket_round: 2, bracket_position: i, match_index: i }));
    }
    for (let i = 1; i <= 2; i++) {
      sixteenMatches.push(makeMatch({ id: `sf-${i}`, bracket_round: 3, bracket_position: i, match_index: i }));
    }
    sixteenMatches.push(makeMatch({ id: 'ck', bracket_round: 4, bracket_meta: { match_code: 'CK' } }));

    const sixteenLayout = buildBracketWingColumns(sixteenMatches);
    expect(sixteenLayout.leftWingRounds.map((c) => c.round)).toEqual([1, 2, 3]);
    expect(sixteenLayout.rightWingRounds.map((c) => c.round)).toEqual([3, 2, 1]);
    expect(sixteenLayout.leftWingRounds[0]!.matches).toHaveLength(4);
    expect(sixteenLayout.rightWingRounds[2]!.matches).toHaveLength(4);
  });

  it('formatBracketParticipantBadge calculates counts dynamically from active teams and members', () => {
    const teamBattle10: BracketTeamItem[] = Array.from({ length: 10 }, (_, tIdx) => ({
      id: `team-${tIdx}`,
      name: `Team ${tIdx + 1}`,
      seed: null,
      members: Array.from({ length: 4 }, (__, pIdx) => ({
        player_id: `p-${tIdx}-${pIdx}`,
        name: `VĐV ${pIdx}`,
        avatar_url: null,
      })),
    }));
    expect(formatBracketParticipantBadge(teamBattle10, { isTeamBattle: true })).toBe('10 TEAM • 40 VĐV');

    const withdrawnIncluded: BracketTeamItem[] = [
      ...teamBattle10.slice(0, 8),
      { ...teamBattle10[8]!, withdrawn: true },
    ];
    expect(formatBracketParticipantBadge(withdrawnIncluded, { categoryType: 'doubles' })).toBe(
      '8 ĐỘI • 32 VĐV',
    );
    expect(formatBracketParticipantBadge(teamBattle10.slice(0, 8), { categoryType: 'singles' })).toBe(
      '8 VĐV',
    );
  });

  it('isFestiveBracketTournament detects December or Christmas events cleanly', () => {
    expect(isFestiveBracketTournament('5H DAWN CUP – SEASON 2 | CHRISTMAS 2026', '2026-12-20')).toBe(
      true,
    );
    expect(isFestiveBracketTournament('Giải Mùa Hè Mở Rộng', '2026-07-15')).toBe(false);
    expect(isFestiveBracketTournament('Giải Giao Lưu Noel', '2026-11-28')).toBe(true);
  });

  it('computeBracketConnectors creates luminous wing connectors, highlights active path, and adds 3rd-place dashed divider', () => {
    const bk1 = makeMatch({
      id: 'bk1',
      bracket_round: 1,
      status: 'completed',
      team1_id: 't1',
      bracket_meta: { match_code: 'BK1', bracket_wing: 'left', winner_next_match_code: 'KO-FINAL' },
    });
    const bk2 = makeMatch({
      id: 'bk2',
      bracket_round: 1,
      status: 'scheduled',
      team1_id: 't3',
      bracket_meta: { match_code: 'BK2', bracket_wing: 'right', winner_next_match_code: 'KO-FINAL' },
    });
    const fin = makeMatch({
      id: 'fin',
      bracket_round: 2,
      team1_id: 't1',
      bracket_meta: { match_code: 'KO-FINAL', bracket_wing: 'center' },
    });
    const third = makeMatch({
      id: 'third',
      bracket_round: 2,
      bracket_meta: { match_code: 'KO-3RD', bracket_wing: 'center', is_third_place: true },
    });

    const rects = new Map([
      ['bk1', { left: 20, top: 80, width: 250, height: 140 }],
      ['fin', { left: 320, top: 70, width: 300, height: 160 }],
      ['third', { left: 335, top: 270, width: 270, height: 140 }],
      ['bk2', { left: 670, top: 80, width: 250, height: 140 }],
    ]);

    const conns = computeBracketConnectors({
      leftWingRounds: [{ round: 1, matches: [bk1] }],
      rightWingRounds: [{ round: 1, matches: [bk2] }],
      finalMatch: fin,
      thirdPlaceMatch: third,
      rects,
      highlightedMatchIds: new Set(['bk1', 'fin']),
    });

    expect(conns).toHaveLength(3);
    const leftConn = conns.find((c) => c.id.startsWith('LF-'))!;
    const rightConn = conns.find((c) => c.id.startsWith('RF-'))!;
    const thirdConn = conns.find((c) => c.id.startsWith('THIRD-'))!;

    expect(leftConn.isHighlighted).toBe(true);
    expect(leftConn.gradientId).toBe('gold-highlight');
    expect(leftConn.isActive).toBe(true);

    expect(rightConn.isHighlighted).toBe(false);
    expect(rightConn.isDimmed).toBe(true);
    expect(rightConn.gradientId).toBe('gold-to-cyan');

    expect(thirdConn.isDashed).toBe(true);
  });

  it('formatBracketMatchMetaLine formats match code, court and Vietnam HH:mm time cleanly', () => {
    const m = makeMatch({
      id: 'bk1',
      court_name: 'Sân 1',
      scheduled_time: '2027-01-03T14:42:00+07:00',
      bracket_meta: { match_code: 'BK1' },
    });
    expect(formatBracketMatchMetaLine(m)).toBe('BK1 • Sân 1 • 14:42');

    const withFallback = makeMatch({
      id: 'bk2',
      court_name: 'Sân 2',
      scheduled_time: null,
      bracket_meta: { match_code: 'BK2', slot_label: 'L7 • 14:42' },
    });
    expect(formatBracketMatchMetaLine(withFallback)).toBe('BK2 • Sân 2 • 14:42');

    const withUtcFallback = makeMatch({
      id: 'fin',
      court_name: 'Sân 1',
      scheduled_time: null,
      bracket_meta: { match_code: 'KO-FINAL' },
    });
    expect(formatBracketMatchMetaLine(withUtcFallback, '2027-01-03T07:54:00Z')).toBe(
      'KO-FINAL • Sân 1 • 14:54',
    );
  });

  it('computeLinearBracketConnectors wires SF winners into Final while detaching 3rd place', () => {
    const bk1 = makeMatch({
      id: 'bk1',
      bracket_round: 1,
      status: 'completed',
      winner_id: 't1',
      bracket_meta: { match_code: 'BK1', winner_next_match_code: 'KO-FINAL' },
    });
    const bk2 = makeMatch({
      id: 'bk2',
      bracket_round: 1,
      status: 'scheduled',
      bracket_meta: { match_code: 'BK2', winner_next_match_code: 'KO-FINAL' },
    });
    const fin = makeMatch({
      id: 'fin',
      bracket_round: 2,
      feeder_match1_id: 'bk1',
      feeder_match2_id: 'bk2',
      bracket_meta: { match_code: 'KO-FINAL' },
    });
    const third = makeMatch({
      id: 'third',
      bracket_round: 2,
      feeder_match1_id: 'bk1',
      feeder_match2_id: 'bk2',
      bracket_meta: { match_code: 'KO-3RD', is_third_place: true },
    });

    const rects = new Map([
      ['bk1', { left: 0, top: 0, width: 280, height: 112 }],
      ['bk2', { left: 0, top: 128, width: 280, height: 112 }],
      ['fin', { left: 320, top: 32, width: 280, height: 116 }],
      ['third', { left: 320, top: 180, width: 280, height: 112 }],
    ]);

    const conns = computeLinearBracketConnectors(
      [
        { round: 1, matches: [bk1, bk2] },
        { round: 2, matches: [fin, third] },
      ],
      rects,
      new Set(),
    );

    expect(conns).toHaveLength(2);
    expect(conns.some((c) => c.id.includes('third'))).toBe(false);
    expect(conns.find((c) => c.id === 'LIN-bk1-fin')?.isActive).toBe(true);
    expect(conns.find((c) => c.id === 'LIN-bk2-fin')?.isActive).toBe(false);
  });
});
