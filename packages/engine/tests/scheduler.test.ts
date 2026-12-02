// ============================================================================
// Tests: Scheduler – Conflict-Free Court Assignment
// ============================================================================

import { describe, it, expect } from 'vitest';
import { scheduleMatches } from '../src/scheduler/conflict.js';
import {
  createUUID,
  type UUID,
  type Match,
  type Court,
  type ScheduleConfig,
} from '../src/types.js';

const catId = 'cat-1' as UUID;
const tourId = 'tour-1' as UUID;

function makeCourt(name: string): Court {
  return { id: createUUID(), tournamentId: tourId, name };
}

function makeMatch(
  team1Id: UUID,
  team2Id: UUID,
  round: number = 1,
  matchIndex: number = 0,
): Match {
  return {
    id: createUUID(),
    categoryId: catId,
    tournamentId: tourId,
    groupId: createUUID(),
    bracketPosition: null,
    round,
    matchIndex,
    team1Id,
    team2Id,
    scores: [],
    winnerId: null,
    loserId: null,
    status: 'pending',
    courtId: null,
    scheduledTime: null,
    startedAt: null,
    completedAt: null,
    walkover: false,
    walkoverWinnerId: null,
    feederMatch1Id: null,
    feederMatch2Id: null,
    feederMatch1Slot: 'winner',
    feederMatch2Slot: 'winner',
  };
}

const START_TIME = '2025-06-01T08:00:00.000Z';

describe('scheduleMatches', () => {
  it('xếp 2 trận vào 2 sân cùng lúc', () => {
    const courts = [makeCourt('Sân 1'), makeCourt('Sân 2')];
    const [a, b, c, d] = [createUUID(), createUUID(), createUUID(), createUUID()];

    const matches = [
      makeMatch(a, b, 1, 0),
      makeMatch(c, d, 1, 1),
    ];

    const config: ScheduleConfig = {
      courts,
      startTime: START_TIME,
      avgMatchMinutes: 30,
      breakMinutes: 10,
    };

    const slots = scheduleMatches(matches, config);
    expect(slots).toHaveLength(2);

    // Cả 2 trận bắt đầu cùng lúc (đội khác nhau, sân khác nhau)
    expect(slots[0].startTime).toBe(START_TIME);
    expect(slots[1].startTime).toBe(START_TIME);

    // Sân khác nhau
    expect(slots[0].courtId).not.toBe(slots[1].courtId);
  });

  it('đội không đấu 2 sân cùng lúc', () => {
    const courts = [makeCourt('Sân 1'), makeCourt('Sân 2')];
    const [a, b, c] = [createUUID(), createUUID(), createUUID()];

    // Trận 1: A vs B, Trận 2: A vs C (A đấu liên tiếp)
    const matches = [
      makeMatch(a, b, 1, 0),
      makeMatch(a, c, 1, 1),
    ];

    const config: ScheduleConfig = {
      courts,
      startTime: START_TIME,
      avgMatchMinutes: 30,
      breakMinutes: 10,
    };

    const slots = scheduleMatches(matches, config);
    expect(slots).toHaveLength(2);

    // Trận 2 phải sau trận 1 + break
    const start1 = new Date(slots[0].startTime).getTime();
    const start2 = new Date(slots[1].startTime).getTime();
    expect(start2).toBeGreaterThanOrEqual(start1 + (30 + 10) * 60_000);
  });

  it('nghỉ tối thiểu giữa 2 trận cùng đội', () => {
    const courts = [makeCourt('Sân 1'), makeCourt('Sân 2')];
    const [a, b, c] = [createUUID(), createUUID(), createUUID()];

    const matches = [
      makeMatch(a, b, 1, 0),
      makeMatch(a, c, 2, 0),
    ];

    const config: ScheduleConfig = {
      courts,
      startTime: START_TIME,
      avgMatchMinutes: 20,
      breakMinutes: 15, // 15 phút nghỉ
    };

    const slots = scheduleMatches(matches, config);
    const start1 = new Date(slots[0].startTime).getTime();
    const start2 = new Date(slots[1].startTime).getTime();

    // Trận 2 ≥ trận 1 end (20 min) + break (15 min) = 35 min sau
    expect(start2 - start1).toBeGreaterThanOrEqual(35 * 60_000);
  });

  it('tính ETA (estimatedEndTime) chính xác', () => {
    const courts = [makeCourt('Sân 1')];
    const [a, b] = [createUUID(), createUUID()];

    const matches = [makeMatch(a, b)];
    const config: ScheduleConfig = {
      courts,
      startTime: START_TIME,
      avgMatchMinutes: 25,
      breakMinutes: 5,
    };

    const slots = scheduleMatches(matches, config);
    const start = new Date(slots[0].startTime).getTime();
    const end = new Date(slots[0].estimatedEndTime).getTime();

    expect(end - start).toBe(25 * 60_000);
  });

  it('bỏ qua trận đã completed/walkover/cancelled', () => {
    const courts = [makeCourt('Sân 1')];
    const [a, b, c, d] = [createUUID(), createUUID(), createUUID(), createUUID()];

    const m1 = makeMatch(a, b);
    m1.status = 'completed';
    const m2 = makeMatch(c, d);

    const slots = scheduleMatches([m1, m2], {
      courts,
      startTime: START_TIME,
      avgMatchMinutes: 30,
      breakMinutes: 10,
    });

    // Chỉ 1 trận được xếp
    expect(slots).toHaveLength(1);
    expect(slots[0].matchId).toBe(m2.id);
  });

  it('bỏ qua trận chưa có đủ 2 đội (TBD)', () => {
    const courts = [makeCourt('Sân 1')];
    const m = makeMatch(createUUID(), null as unknown as UUID);
    m.team2Id = null;

    const slots = scheduleMatches([m], {
      courts,
      startTime: START_TIME,
      avgMatchMinutes: 30,
      breakMinutes: 10,
    });

    expect(slots).toHaveLength(0);
  });

  it('throw khi không có sân', () => {
    expect(() =>
      scheduleMatches([], {
        courts: [],
        startTime: START_TIME,
        avgMatchMinutes: 30,
        breakMinutes: 10,
      }),
    ).toThrow('Cần ít nhất 1 sân');
  });

  it('xếp 6 trận vào 2 sân cho 4 đội round-robin', () => {
    const courts = [makeCourt('Sân 1'), makeCourt('Sân 2')];
    const [a, b, c, d] = [createUUID(), createUUID(), createUUID(), createUUID()];

    // 4 đội → 6 trận (C(4,2))
    const matches = [
      makeMatch(a, b, 1, 0),
      makeMatch(c, d, 1, 1),
      makeMatch(a, c, 2, 0),
      makeMatch(b, d, 2, 1),
      makeMatch(a, d, 3, 0),
      makeMatch(b, c, 3, 1),
    ];

    const config: ScheduleConfig = {
      courts,
      startTime: START_TIME,
      avgMatchMinutes: 30,
      breakMinutes: 10,
    };

    const slots = scheduleMatches(matches, config);
    expect(slots).toHaveLength(6);

    // Kiểm tra không có xung đột: không đội nào đấu 2 sân cùng lúc
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        const s1Start = new Date(slots[i].startTime).getTime();
        const s1End = new Date(slots[i].estimatedEndTime).getTime();
        const s2Start = new Date(slots[j].startTime).getTime();
        const s2End = new Date(slots[j].estimatedEndTime).getTime();

        // Nếu 2 slot chồng thời gian
        if (s1Start < s2End && s2Start < s1End) {
          // Thì phải khác sân
          expect(slots[i].courtId).not.toBe(slots[j].courtId);

          // Và không có đội nào đấu ở cả 2 trận
          const m1 = matches.find(m => m.id === slots[i].matchId)!;
          const m2 = matches.find(m => m.id === slots[j].matchId)!;
          const teams1 = new Set([m1.team1Id, m1.team2Id]);
          const overlap = [m2.team1Id, m2.team2Id].some(t => teams1.has(t));
          expect(overlap).toBe(false);
        }
      }
    }
  });

  it('8 đội (28 trận, 7 vòng) xếp vào 2 sân: giữ đúng thứ tự V1 → V7 và không trùng sân cùng giờ', () => {
    const courts = [makeCourt('Sân 1'), makeCourt('Sân 2')];
    const teamIds = Array.from({ length: 8 }, () => createUUID());

    // Sinh 7 vòng circle-method (4 trận mỗi vòng = 28 trận)
    const fixed = teamIds[0];
    const rotating = teamIds.slice(1);
    const matches: Match[] = [];

    for (let r = 1; r <= 7; r++) {
      const order = [fixed, ...rotating];
      for (let i = 0; i < 4; i++) {
        matches.push(makeMatch(order[i], order[7 - i], r, i));
      }
      rotating.unshift(rotating.pop()!);
    }
    expect(matches).toHaveLength(28);

    const slots = scheduleMatches(matches, {
      courts,
      startTime: START_TIME,
      avgMatchMinutes: 15,
      breakMinutes: 15,
    });

    expect(slots).toHaveLength(28);

    // 1. Giữ đúng thứ tự vòng V1 -> V7 (4 trận mỗi vòng)
    const matchById = new Map(matches.map(m => [m.id, m]));
    for (let idx = 0; idx < slots.length; idx++) {
      const expectedRound = Math.floor(idx / 4) + 1;
      const m = matchById.get(slots[idx].matchId)!;
      expect(m.round).toBe(expectedRound);
    }

    // 2. Không đội nào đấu 2 trận trong cùng khung giờ
    const byStart = new Map<string, typeof slots>();
    for (const s of slots) {
      const arr = byStart.get(s.startTime) ?? [];
      arr.push(s);
      byStart.set(s.startTime, arr);
    }
    for (const group of byStart.values()) {
      expect(group.length).toBeLessThanOrEqual(2);
      const seenTeams = new Set<UUID>();
      for (const s of group) {
        const m = matchById.get(s.matchId)!;
        expect(seenTeams.has(m.team1Id!)).toBe(false);
        expect(seenTeams.has(m.team2Id!)).toBe(false);
        seenTeams.add(m.team1Id!);
        seenTeams.add(m.team2Id!);
      }
    }

    // 3. Nội bộ từng vòng có 0 trận đánh liền lượt
    const consecutiveInsideRound = slots.filter((s, idx) => idx % 4 >= 2 && s.isConsecutive);
    expect(consecutiveInsideRound).toHaveLength(0);
  });
});
