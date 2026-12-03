import { describe, expect, it } from 'vitest';
import {
  buildRrToKoBracketSpec,
  checkKnockoutEditSafety,
  type GroupDrawGroup,
} from '../src/index.js';

function makeGroups(count: number, teamsPerGroup = 4): GroupDrawGroup[] {
  return Array.from({ length: count }, (_, gi) => {
    const code = String.fromCharCode(65 + gi);
    return {
      code,
      name: `Bảng ${code}`,
      displayOrder: gi + 1,
      teams: Array.from({ length: teamsPerGroup }, (_, ti) => ({
        id: `t-${code}-${ti + 1}`,
        name: `Đội ${code}${ti + 1}`,
        slotCode: `${code}${ti + 1}`,
        potNumber: 1,
        groupCode: code,
      })),
    };
  });
}

describe('rr-to-ko-bracket (Pro Knockout Bracket)', () => {
  it('1. 2 bảng × Top 2 (kiểu Mùa 7) + Tranh Hạng 3 -> 4 trận (BK1 A1 vs B2, BK2 B1 vs A2, CK, H3)', () => {
    const spec = buildRrToKoBracketSpec(makeGroups(2), 2, { hasThirdPlace: true });

    expect(spec.totalQualifiers).toBe(4);
    expect(spec.bracketSize).toBe(4);
    expect(spec.matches).toHaveLength(4);

    const bk1 = spec.matches.find((m) => m.matchCode === 'BK1')!;
    const bk2 = spec.matches.find((m) => m.matchCode === 'BK2')!;
    const ck = spec.matches.find((m) => m.matchCode === 'CK')!;
    const h3 = spec.matches.find((m) => m.matchCode === 'H3')!;

    expect(bk1.bracketWing).toBe('left');
    expect(bk2.bracketWing).toBe('right');
    expect(bk1.sourceGroupCodeA).toBe('A');
    expect(bk1.sourceRankA).toBe(1);
    expect(bk1.sourceGroupCodeB).toBe('B');
    expect(bk1.sourceRankB).toBe(2);

    expect(bk2.sourceGroupCodeA).toBe('B');
    expect(bk2.sourceRankA).toBe(1);
    expect(bk2.sourceGroupCodeB).toBe('A');
    expect(bk2.sourceRankB).toBe(2);

    expect(ck.bracketWing).toBe('center');
    expect(h3.isThirdPlace).toBe(true);
    expect(h3.bracketWing).toBe('center');
  });

  it('2. 4 bảng × Top 2 + Tranh Hạng 3 -> 8 trận, 2 đội cùng bảng không gặp nhau trước Chung kết', () => {
    const spec = buildRrToKoBracketSpec(makeGroups(4), 2, { hasThirdPlace: true });

    expect(spec.totalQualifiers).toBe(8);
    expect(spec.bracketSize).toBe(8);
    expect(spec.matches).toHaveLength(8);

    const qfs = spec.matches.filter((m) => m.roundName === 'Tứ kết');
    expect(qfs).toHaveLength(4);

    // Every QF must pit two different groups against each other, and top/bottom from same group sit on opposite wings
    const leftGroups = new Set<string>();
    const rightGroups = new Set<string>();
    for (const qf of qfs) {
      expect(qf.sourceGroupCodeA).not.toBe(qf.sourceGroupCodeB);
      if (qf.bracketWing === 'left') {
        if (qf.sourceGroupCodeA) leftGroups.add(`${qf.sourceGroupCodeA}${qf.sourceRankA}`);
        if (qf.sourceGroupCodeB) leftGroups.add(`${qf.sourceGroupCodeB}${qf.sourceRankB}`);
      } else {
        if (qf.sourceGroupCodeA) rightGroups.add(`${qf.sourceGroupCodeA}${qf.sourceRankA}`);
        if (qf.sourceGroupCodeB) rightGroups.add(`${qf.sourceGroupCodeB}${qf.sourceRankB}`);
      }
    }

    for (const code of ['A', 'B', 'C', 'D']) {
      const rank1OnLeft = leftGroups.has(`${code}1`);
      const rank2OnLeft = leftGroups.has(`${code}2`);
      expect(rank1OnLeft).not.toBe(rank2OnLeft);
    }
  });

  it('3. 3 bảng × Top 2 (6 đội) -> 2 suất BYE cho hạt giống cao, không có chuỗi TBD', () => {
    const spec = buildRrToKoBracketSpec(makeGroups(3), 2, { hasThirdPlace: true });

    expect(spec.totalQualifiers).toBe(6);
    expect(spec.bracketSize).toBe(8);

    const byeMatches = spec.matches.filter((m) => m.isBye);
    expect(byeMatches).toHaveLength(2);

    for (const m of spec.matches) {
      expect(m.sourceLabelA).not.toContain('TBD');
      expect(m.sourceLabelB).not.toContain('TBD');
    }
  });

  it('4. Trận H3 (Tranh hạng 3) nhận đúng con trỏ loserNextMatchCode từ BK1 và BK2', () => {
    const spec = buildRrToKoBracketSpec(makeGroups(2), 2, { hasThirdPlace: true });
    const bk1 = spec.matches.find((m) => m.matchCode === 'BK1')!;
    const bk2 = spec.matches.find((m) => m.matchCode === 'BK2')!;
    const h3 = spec.matches.find((m) => m.matchCode === 'H3')!;

    expect(bk1.loserNextMatchCode).toBe('H3');
    expect(bk1.loserNextSlot).toBe(1);
    expect(bk2.loserNextMatchCode).toBe('H3');
    expect(bk2.loserNextSlot).toBe(2);
    expect(h3.feederMatchCodeA).toBe('BK1');
    expect(h3.feederSlotA).toBe('loser');
    expect(h3.feederMatchCodeB).toBe('BK2');
    expect(h3.feederSlotB).toBe('loser');
  });

  it('5. checkKnockoutEditSafety chặn khi đổi đội thắng Tứ kết trong khi Bán kết đã có kết quả', () => {
    const safety = checkKnockoutEditSafety(
      [
        {
          id: 'tk1',
          matchCode: 'TK1',
          status: 'completed',
          winnerId: 'team-1',
          winnerNextMatchCode: 'BK1',
          loserNextMatchCode: null,
        },
        {
          id: 'bk1',
          matchCode: 'BK1',
          status: 'completed',
          winnerId: 'team-1',
          winnerNextMatchCode: 'CK',
          loserNextMatchCode: 'H3',
        },
      ],
      'tk1',
      'team-2',
    );

    expect(safety.requiresDirectorOverride).toBe(true);
    expect(safety.reasonRequired).toBe(true);
    expect(safety.impactedMatchCodes).toContain('BK1');
  });
});
