// ============================================================================
// Tests: Round-Robin – Circle Method
// ============================================================================

import { describe, it, expect } from 'vitest';
import { circleMethodRounds, generateRoundRobinMatches } from '../src/formats/round-robin.js';
import {
  createUUID,
  type UUID,
  type Group,
  type ScoringRules,
  DEFAULT_SCORING_RULES,
} from '../src/types.js';

function makeIds(n: number): UUID[] {
  return Array.from({ length: n }, () => createUUID());
}

describe('circleMethodRounds', () => {
  it('4 đội → 3 vòng, mỗi vòng 2 trận', () => {
    const ids = makeIds(4);
    const rounds = circleMethodRounds(ids);

    expect(rounds).toHaveLength(3);
    rounds.forEach(r => expect(r).toHaveLength(2));
  });

  it('5 đội (lẻ) → 5 vòng, 1 BYE mỗi vòng', () => {
    const ids = makeIds(5);
    const rounds = circleMethodRounds(ids);

    // 5 lẻ → thêm BYE → 6 đội → 5 vòng, 3 trận/vòng
    expect(rounds).toHaveLength(5);
    rounds.forEach(r => expect(r).toHaveLength(3));

    // Mỗi vòng phải có đúng 1 trận chứa null (BYE)
    rounds.forEach(r => {
      const byeCount = r.filter(([a, b]) => a === null || b === null).length;
      expect(byeCount).toBe(1);
    });
  });

  it('6 đội → 5 vòng, không BYE', () => {
    const ids = makeIds(6);
    const rounds = circleMethodRounds(ids);

    expect(rounds).toHaveLength(5);
    rounds.forEach(r => {
      expect(r).toHaveLength(3);
      // Không có BYE
      r.forEach(([a, b]) => {
        expect(a).not.toBeNull();
        expect(b).not.toBeNull();
      });
    });
  });

  it('mỗi cặp đội gặp nhau đúng 1 lần', () => {
    const ids = makeIds(6);
    const rounds = circleMethodRounds(ids);

    const pairSet = new Set<string>();
    for (const round of rounds) {
      for (const [a, b] of round) {
        if (a === null || b === null) continue;
        const key = [a, b].sort().join(':');
        expect(pairSet.has(key)).toBe(false); // không trùng
        pairSet.add(key);
      }
    }

    // Tổng số cặp = C(6,2) = 15
    expect(pairSet.size).toBe(15);
  });

  it('mỗi đội đấu đúng N-1 trận (không tính BYE)', () => {
    const n = 7;
    const ids = makeIds(n);
    const rounds = circleMethodRounds(ids);

    const matchCount: Map<UUID, number> = new Map();
    for (const id of ids) matchCount.set(id, 0);

    for (const round of rounds) {
      for (const [a, b] of round) {
        // Chỉ đếm trận THẬT (cả 2 đội đều không null và thuộc ids gốc)
        if (a !== null && b !== null && ids.includes(a) && ids.includes(b)) {
          matchCount.set(a, (matchCount.get(a) ?? 0) + 1);
          matchCount.set(b, (matchCount.get(b) ?? 0) + 1);
        }
      }
    }

    // Mỗi đội đấu N-1 trận (1 vòng nghỉ BYE)
    for (const id of ids) {
      expect(matchCount.get(id)).toBe(n - 1);
    }
  });

  it('throw khi < 2 đội', () => {
    expect(() => circleMethodRounds([createUUID()])).toThrow('Cần ít nhất 2 đội');
    expect(() => circleMethodRounds([])).toThrow('Cần ít nhất 2 đội');
  });

  it('2 đội → 1 vòng, 1 trận', () => {
    const ids = makeIds(2);
    const rounds = circleMethodRounds(ids);
    expect(rounds).toHaveLength(1);
    expect(rounds[0]).toHaveLength(1);
    expect(rounds[0][0]).toEqual([ids[0], ids[1]]);
  });
});

describe('generateRoundRobinMatches', () => {
  it('tạo đúng số trận cho bảng 4 đội', () => {
    const ids = makeIds(4);
    const group: Group = {
      id: createUUID(),
      categoryId: 'cat-1' as UUID,
      name: 'Bảng A',
      teamIds: ids,
    };

    const matches = generateRoundRobinMatches(
      group,
      group.categoryId,
      'tour-1' as UUID,
      DEFAULT_SCORING_RULES,
    );

    // C(4,2) = 6 trận
    expect(matches).toHaveLength(6);

    // Tất cả match thuộc group này
    matches.forEach(m => {
      expect(m.groupId).toBe(group.id);
      expect(m.bracketPosition).toBeNull();
      expect(m.status).toBe('pending');
      expect(m.team1Id).not.toBeNull();
      expect(m.team2Id).not.toBeNull();
    });
  });

  it('tạo đúng số trận cho bảng 5 đội (lẻ)', () => {
    const ids = makeIds(5);
    const group: Group = {
      id: createUUID(),
      categoryId: 'cat-1' as UUID,
      name: 'Bảng A',
      teamIds: ids,
    };

    const matches = generateRoundRobinMatches(
      group,
      group.categoryId,
      'tour-1' as UUID,
      DEFAULT_SCORING_RULES,
    );

    // C(5,2) = 10 trận (BYE matches bị loại bỏ)
    expect(matches).toHaveLength(10);
  });

  it('mỗi match có UUID duy nhất', () => {
    const ids = makeIds(6);
    const group: Group = {
      id: createUUID(),
      categoryId: 'cat-1' as UUID,
      name: 'Bảng A',
      teamIds: ids,
    };

    const matches = generateRoundRobinMatches(
      group,
      group.categoryId,
      'tour-1' as UUID,
      DEFAULT_SCORING_RULES,
    );

    const matchIds = matches.map(m => m.id);
    expect(new Set(matchIds).size).toBe(matchIds.length);
  });

  it('nội dung Đôi (teamSize=2) chặn sinh lịch khi còn VĐV lẻ chưa ghép cặp và sinh đúng 28 trận cho 8 đội 2 người', () => {
    const singleIds = makeIds(16);
    const singleCounts = Object.fromEntries(singleIds.map(id => [id, 1]));
    const unpairedGroup: Group = {
      id: createUUID(),
      categoryId: 'cat-1' as UUID,
      name: 'Đôi nam nữ',
      teamIds: singleIds,
    };

    expect(() =>
      generateRoundRobinMatches(
        unpairedGroup,
        unpairedGroup.categoryId,
        'tour-1' as UUID,
        DEFAULT_SCORING_RULES,
        { teamSize: 2, teamMemberCounts: singleCounts },
      ),
    ).toThrow(/UNPAIRED_DOUBLES_PLAYERS/);

    const pairIds = makeIds(8);
    const pairCounts = Object.fromEntries(pairIds.map(id => [id, 2]));
    const pairedGroup: Group = {
      id: createUUID(),
      categoryId: 'cat-1' as UUID,
      name: 'Đôi nam nữ',
      teamIds: pairIds,
    };

    const matches = generateRoundRobinMatches(
      pairedGroup,
      pairedGroup.categoryId,
      'tour-1' as UUID,
      DEFAULT_SCORING_RULES,
      { teamSize: 2, teamMemberCounts: pairCounts },
    );
    expect(matches).toHaveLength(28);
  });
});
