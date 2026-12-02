// ============================================================================
// Scheduler – Round-by-Round Conflict-Free Court Assignment
// ============================================================================
// - Giữ đúng thứ tự vòng từ V1 → V2 → ... → Vn (Round-by-Round Strict Order)
// - Trong mỗi vòng, tối ưu tổ hợp K trận (K = số sân) để:
//   • Không đội nào đấu 2 sân cùng lúc
//   • Hạn chế tối đa đội đánh 2 lượt sân liên tiếp (tránh trùng lastSlotTeams)
//   • Đảm bảo nghỉ tối thiểu (breakMinutes) giữa 2 trận của cùng 1 đội
// ============================================================================

import {
  type UUID,
  type Match,
  type ScheduleSlot,
  type ScheduleConfig,
} from '../types.js';

function getTeamIds(match: Match): UUID[] {
  const ids: UUID[] = [];
  if (match.team1Id) ids.push(match.team1Id);
  if (match.team2Id) ids.push(match.team2Id);
  return ids;
}

function parseTime(iso: string): number {
  const t = new Date(iso).getTime();
  if (isNaN(t)) throw new Error(`Thời gian không hợp lệ: ${iso}`);
  return t;
}

/**
 * Chọn tổ hợp tối đa `maxMatches` trận không trùng đội từ `pool`
 * sao cho:
 * 1) Số trận ghép được nhiều nhất (ưu tiên lấp đầy cả K sân)
 * 2) Số đội trùng với `lastSlotTeams` ít nhất có thể (ưu tiên = 0)
 * 3) Giữ thứ tự matchIndex tự nhiên
 */
function pickBestSlotMatches(
  pool: Match[],
  maxMatches: number,
  lastSlotTeams: Set<UUID>,
): Match[] {
  const candidates = pool.slice(0, 16);
  let bestCombo: Match[] = [];
  let bestOverlap = Infinity;

  function dfs(
    idx: number,
    chosen: Match[],
    usedTeams: Set<UUID>,
    overlapCount: number,
  ) {
    if (
      chosen.length > bestCombo.length ||
      (chosen.length === bestCombo.length && overlapCount < bestOverlap)
    ) {
      bestCombo = [...chosen];
      bestOverlap = overlapCount;
    }

    if (chosen.length === maxMatches || idx >= candidates.length) {
      return;
    }

    // Pruning: even if all remaining candidates fit, can we beat bestCombo.length?
    if (chosen.length + (candidates.length - idx) < bestCombo.length) {
      return;
    }

    for (let i = idx; i < candidates.length; i++) {
      const m = candidates[i];
      const tids = getTeamIds(m);
      if (tids.some(t => usedTeams.has(t))) continue;

      let addedOverlap = 0;
      for (const t of tids) {
        usedTeams.add(t);
        if (lastSlotTeams.has(t)) addedOverlap++;
      }
      chosen.push(m);

      dfs(i + 1, chosen, usedTeams, overlapCount + addedOverlap);

      chosen.pop();
      for (const t of tids) {
        usedTeams.delete(t);
      }
    }
  }

  dfs(0, [], new Set<UUID>(), 0);
  return bestCombo.length > 0 ? bestCombo : pool.slice(0, 1);
}

/**
 * Xếp lịch thi đấu theo đúng thứ tự vòng (V1 → Vn), chống trùng sân & hạn chế đánh liên tiếp.
 */
export function scheduleMatches(
  matches: Match[],
  config: ScheduleConfig,
): ScheduleSlot[] {
  const { courts, startTime, avgMatchMinutes, breakMinutes } = config;

  if (courts.length === 0) throw new Error('Cần ít nhất 1 sân');

  const startMs = parseTime(startTime);
  const durationMs = avgMatchMinutes * 60_000;
  const breakMs = breakMinutes * 60_000;

  const schedulable = matches
    .filter(
      m =>
        m.team1Id !== null &&
        m.team2Id !== null &&
        m.status !== 'completed' &&
        m.status !== 'walkover' &&
        m.status !== 'cancelled',
    )
    .sort((a, b) => {
      if (a.round !== b.round) return a.round - b.round;
      return a.matchIndex - b.matchIndex;
    });

  if (schedulable.length === 0) return [];

  // Group strictly by round ascending (V1 -> V2 -> ... -> Vn)
  const roundMap = new Map<number, Match[]>();
  for (const m of schedulable) {
    const arr = roundMap.get(m.round) ?? [];
    arr.push(m);
    roundMap.set(m.round, arr);
  }
  const rounds = Array.from(roundMap.keys()).sort((a, b) => a - b);

  const teamAvailableAt = new Map<UUID, number>();
  let lastSlotTeams = new Set<UUID>();
  let prevSlotEndMs = startMs;
  let slotNumber = 0;

  const slots: ScheduleSlot[] = [];

  for (const roundNum of rounds) {
    const remaining = [...(roundMap.get(roundNum) ?? [])];

    while (remaining.length > 0) {
      const picked = pickBestSlotMatches(remaining, courts.length, lastSlotTeams);
      const pickedIds = new Set(picked.map(m => m.id));

      // Remove picked matches from remaining pool of this round
      for (let i = remaining.length - 1; i >= 0; i--) {
        if (pickedIds.has(remaining[i].id)) {
          remaining.splice(i, 1);
        }
      }

      slotNumber++;
      let slotStartMs = slotNumber === 1 ? startMs : prevSlotEndMs;

      for (const m of picked) {
        for (const tid of getTeamIds(m)) {
          const ready = teamAvailableAt.get(tid) ?? startMs;
          if (ready > slotStartMs) slotStartMs = ready;
        }
      }

      const slotEndMs = slotStartMs + durationMs;
      const nextAvailableMs = slotEndMs + breakMs;
      const currentSlotTeams = new Set<UUID>();

      picked.forEach((match, courtIdx) => {
        const court = courts[courtIdx % courts.length];
        const tids = getTeamIds(match);
        const isConsecutive = tids.some(tid => lastSlotTeams.has(tid));

        for (const tid of tids) {
          currentSlotTeams.add(tid);
          teamAvailableAt.set(tid, nextAvailableMs);
        }

        slots.push({
          matchId: match.id,
          courtId: court.id,
          startTime: new Date(slotStartMs).toISOString(),
          estimatedEndTime: new Date(slotEndMs).toISOString(),
          slotNumber,
          isConsecutive,
        });
      });

      prevSlotEndMs = slotEndMs;
      lastSlotTeams = currentSlotTeams;
    }
  }

  return slots;
}
