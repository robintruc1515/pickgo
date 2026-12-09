import { describe, expect, it } from 'vitest';
import {
  evaluateScheduleFairness,
  optimizeRoundRobinCourtSchedule,
  type FairRoundRobinCourt,
  type FairRoundRobinTeam,
} from '../src/scheduler/fair-round-robin.js';

function makeTeams(count: number): FairRoundRobinTeam[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `team-${i + 1}`,
    name: `Đội ${i + 1}`,
  }));
}

function makeCourts(count: number, startNumber = 1): FairRoundRobinCourt[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `court-${startNumber + i}`,
    name: `Sân ${startNumber + i}`,
  }));
}

function assertCompleteRoundRobin(
  scheduled: ReturnType<typeof optimizeRoundRobinCourtSchedule>['matches'],
  teamCount: number,
) {
  const expectedMatches = (teamCount * (teamCount - 1)) / 2;
  expect(scheduled).toHaveLength(expectedMatches);

  const pairKeys = new Set<string>();
  for (const m of scheduled) {
    expect(m.team1Id).not.toBe(m.team2Id);
    const key = m.team1Id < m.team2Id ? `${m.team1Id}::${m.team2Id}` : `${m.team2Id}::${m.team1Id}`;
    expect(pairKeys.has(key)).toBe(false);
    pairKeys.add(key);
  }
  expect(pairKeys.size).toBe(expectedMatches);
}

describe('optimizeRoundRobinCourtSchedule', () => {
  const START = '2026-12-11T18:00:00+07:00';

  it('8 đội – 2 sân (28 trận): đạt chuẩn Paired-Block (4 lần liền lượt, tối đa 1/đội, V1→V7, chia sân đều)', () => {
    const t0 = performance.now();
    const res = optimizeRoundRobinCourtSchedule({
      teams: makeTeams(8),
      courts: makeCourts(2, 8), // Sân 8, Sân 9
      startTime: START,
      matchDurationMinutes: 15,
      minRestMinutes: 0,
      rngSeed: 42,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(50);
    expect(res.usedStrategy).toBe('paired_block_8_2');
    assertCompleteRoundRobin(res.matches, 8);

    const r = res.fairnessReport;
    expect(r.conflictCount).toBe(0);
    expect(r.totalSlots).toBe(14);
    expect(r.totalBackToBack).toBeLessThanOrEqual(4);
    expect(r.maxBackToBackPerTeam).toBeLessThanOrEqual(1);
    expect(r.maxConsecutiveSlots).toBeLessThanOrEqual(2);
    expect(r.maxProgressSpread).toBeLessThanOrEqual(1);
    expect(r.courtSpreadMax).toBeLessThanOrEqual(1);

    // Every round 1..7 advances evenly with 4 matches per round
    for (let roundNum = 1; roundNum <= 7; roundNum++) {
      expect(res.matches.filter((m) => m.round === roundNum)).toHaveLength(4);
    }

    // Back-to-back map identifies exact teams
    expect(Object.keys(r.backToBackTeamIdsByMatch).length).toBeGreaterThan(0);
  });

  it('10 đội – 2 sân (45 trận): đạt 0 lần đánh liền lượt (totalBackToBack === 0)', () => {
    const t0 = performance.now();
    const res = optimizeRoundRobinCourtSchedule({
      teams: makeTeams(10),
      courts: makeCourts(2),
      startTime: START,
      matchDurationMinutes: 15,
      minRestMinutes: 0,
      rngSeed: 7,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(50);
    assertCompleteRoundRobin(res.matches, 10);

    const r = res.fairnessReport;
    expect(r.conflictCount).toBe(0);
    expect(r.totalBackToBack).toBe(0);
    expect(r.maxBackToBackPerTeam).toBe(0);
    expect(r.maxConsecutiveSlots).toBeLessThanOrEqual(2);
    expect(r.courtSpreadMax).toBeLessThanOrEqual(1);
  });

  it('7 đội – 2 sân (21 trận): maxBackToBackPerTeam <= 1, không đánh 3 lượt liên tiếp, chia sân đều', () => {
    const t0 = performance.now();
    const res = optimizeRoundRobinCourtSchedule({
      teams: makeTeams(7),
      courts: makeCourts(2),
      startTime: START,
      matchDurationMinutes: 15,
      minRestMinutes: 0,
      rngSeed: 99,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(50);
    assertCompleteRoundRobin(res.matches, 7);

    const r = res.fairnessReport;
    expect(r.conflictCount).toBe(0);
    expect(r.maxBackToBackPerTeam).toBeLessThanOrEqual(1);
    expect(r.maxConsecutiveSlots).toBeLessThanOrEqual(2);
    expect(r.totalSlots).toBeLessThanOrEqual(12);
    // 7 teams x 6 matches each => |c1 - c2| is always even, and 7*3=21 is odd so min theoretical spread is 2 (4-2 vs 3-3)
    expect(r.courtSpreadMax).toBeLessThanOrEqual(2);
  });

  it('6 đội – 2 sân (15 trận): đủ 15 cặp, không đánh 3 lượt liên tiếp, cân bằng sân', () => {
    const t0 = performance.now();
    const res = optimizeRoundRobinCourtSchedule({
      teams: makeTeams(6),
      courts: makeCourts(2),
      startTime: START,
      matchDurationMinutes: 15,
      minRestMinutes: 0,
      rngSeed: 15,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(50);
    assertCompleteRoundRobin(res.matches, 6);

    const r = res.fairnessReport;
    expect(r.conflictCount).toBe(0);
    expect(r.maxConsecutiveSlots).toBeLessThanOrEqual(2);
    expect(r.maxConsecutiveRestSlots).toBeLessThanOrEqual(2);
    expect(r.courtSpreadMax).toBeLessThanOrEqual(1);

    // Seed 42 must also preserve balanced court spread <= 1
    const resSeed42 = optimizeRoundRobinCourtSchedule({
      teams: makeTeams(6),
      courts: makeCourts(2),
      startTime: START,
      matchDurationMinutes: 15,
      minRestMinutes: 0,
      rngSeed: 42,
    });
    expect(resSeed42.fairnessReport.conflictCount).toBe(0);
    expect(resSeed42.fairnessReport.courtSpreadMax).toBeLessThanOrEqual(1);
  });

  it('7 đội – 3 sân (21 trận): hoàn thành trong 7 lượt, cân bằng tuyệt đối giữa 3 sân', () => {
    const t0 = performance.now();
    const res = optimizeRoundRobinCourtSchedule({
      teams: makeTeams(7),
      courts: makeCourts(3),
      startTime: START,
      matchDurationMinutes: 15,
      minRestMinutes: 0,
      rngSeed: 21,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(50);
    assertCompleteRoundRobin(res.matches, 7);

    const r = res.fairnessReport;
    expect(r.conflictCount).toBe(0);
    expect(r.totalSlots).toBe(7);
    expect(r.courtSpreadMax).toBeLessThanOrEqual(1);
  });

  it('tối ưu lại chỉ các trận chưa đấu khi giữ nguyên trận in_progress & completed', () => {
    const teams = makeTeams(6);
    const courts = makeCourts(2);

    // Generate initial pairs (first 2 matches in distinct teams at 18:00 across Sân 1 & Sân 2)
    const existingMatches: Array<{
      id: string;
      team1Id: string;
      team2Id: string;
      round: number;
      matchIndex: number;
      status: string;
      courtId: string | null;
      scheduledTime: string | null;
    }> = [
      {
        id: 'm-1',
        team1Id: teams[0].id,
        team2Id: teams[1].id,
        round: 1,
        matchIndex: 0,
        status: 'completed',
        courtId: courts[0].id,
        scheduledTime: '2026-12-11T18:00:00.000Z',
      },
      {
        id: 'm-2',
        team1Id: teams[2].id,
        team2Id: teams[3].id,
        round: 1,
        matchIndex: 1,
        status: 'in_progress',
        courtId: courts[1].id,
        scheduledTime: '2026-12-11T18:00:00.000Z',
      },
    ];
    let idx = 2;
    for (let i = 0; i < teams.length; i++) {
      for (let j = i + 1; j < teams.length; j++) {
        if ((i === 0 && j === 1) || (i === 2 && j === 3)) continue;
        idx += 1;
        existingMatches.push({
          id: `m-${idx}`,
          team1Id: teams[i].id,
          team2Id: teams[j].id,
          round: 1,
          matchIndex: idx - 1,
          status: 'scheduled',
          courtId: null,
          scheduledTime: null,
        });
      }
    }

    const res = optimizeRoundRobinCourtSchedule({
      teams,
      courts,
      startTime: '2026-12-11T18:00:00.000Z',
      matchDurationMinutes: 15,
      minRestMinutes: 0,
      existingMatches,
    });

    // Only the 13 unplayed matches are returned for update; completed & in_progress are untouched
    expect(res.matches).toHaveLength(13);
    const updatedIds = new Set(res.matches.map((m) => m.matchId));
    expect(updatedIds.has('m-1')).toBe(false);
    expect(updatedIds.has('m-2')).toBe(false);
    expect(res.fairnessReport.conflictCount).toBe(0);

    // Evaluate combined fairness matches directly
    const combined = evaluateScheduleFairness(
      [
        ...existingMatches.slice(0, 2).map((m) => ({
          id: m.id,
          team1Id: m.team1Id,
          team2Id: m.team2Id,
          courtId: m.courtId,
          scheduledTime: m.scheduledTime,
        })),
        ...res.matches.map((m) => ({
          id: m.matchId,
          team1Id: m.team1Id,
          team2Id: m.team2Id,
          courtId: m.courtId,
          scheduledTime: m.startTime,
        })),
      ],
      courts,
    );
    expect(combined.conflictCount).toBe(0);
    expect(combined.courtSpreadMax).toBeLessThanOrEqual(1);
  });
});
