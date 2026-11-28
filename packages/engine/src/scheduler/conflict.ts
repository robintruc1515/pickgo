// ============================================================================
// Scheduler – Conflict-Free Court Assignment
// ============================================================================
// - Gán trận vào sân + khung giờ, đảm bảo:
//   • Không đội nào đấu 2 sân cùng lúc
//   • Nghỉ tối thiểu (breakMinutes) giữa 2 trận liên tiếp
//   • Ưu tiên sân trống sớm nhất (greedy)
// - Dự báo ETA dựa trên avgMatchMinutes
// ============================================================================

import {
  type UUID,
  type Match,
  type ScheduleSlot,
  type ScheduleConfig,
} from '../types.js';

/**
 * Lấy tất cả team IDs tham gia 1 trận.
 * Trả về mảng (0, 1, hoặc 2 phần tử). Bỏ qua null (TBD).
 */
function getTeamIds(match: Match): UUID[] {
  const ids: UUID[] = [];
  if (match.team1Id) ids.push(match.team1Id);
  if (match.team2Id) ids.push(match.team2Id);
  return ids;
}

/**
 * Parse ISO string → timestamp (ms). Nếu không parse được → throw.
 */
function parseTime(iso: string): number {
  const t = new Date(iso).getTime();
  if (isNaN(t)) throw new Error(`Thời gian không hợp lệ: ${iso}`);
  return t;
}

/**
 * Thêm phút vào ISO string.
 */
function addMinutes(iso: string, minutes: number): string {
  const t = parseTime(iso);
  return new Date(t + minutes * 60_000).toISOString();
}

/**
 * Xếp lịch thi đấu tránh xung đột.
 *
 * Thuật toán greedy:
 * 1. Với mỗi trận (theo thứ tự round → matchIndex):
 *    a. Với mỗi sân, tính earliest start = max(sân trống, mỗi đội trong trận đó trống)
 *    b. Chọn sân + thời gian sớm nhất
 *    c. Gán trận → cập nhật court availability & team availability
 *
 * Chỉ xếp trận có cả 2 đội (team1Id && team2Id) và chưa hoàn thành.
 */
export function scheduleMatches(
  matches: Match[],
  config: ScheduleConfig,
): ScheduleSlot[] {
  const { courts, startTime, avgMatchMinutes, breakMinutes } = config;

  if (courts.length === 0) throw new Error('Cần ít nhất 1 sân');

  const startMs = parseTime(startTime);

  // Track: thời điểm sân sẵn sàng (ms since epoch)
  const courtAvailableAt: Map<UUID, number> = new Map();
  for (const court of courts) {
    courtAvailableAt.set(court.id, startMs);
  }

  // Track: thời điểm đội sẵn sàng (ms since epoch) – bao gồm break
  const teamAvailableAt: Map<UUID, number> = new Map();

  // Filter & sort matches: only schedulable, by round then matchIndex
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

  const slots: ScheduleSlot[] = [];

  for (const match of schedulable) {
    const teamIds = getTeamIds(match);
    let bestCourtId: UUID | null = null;
    let bestStartMs = Infinity;

    for (const court of courts) {
      const courtReady = courtAvailableAt.get(court.id) ?? startMs;

      // Earliest start = max(courtReady, all teams ready)
      let earliestStart = courtReady;
      for (const tid of teamIds) {
        const teamReady = teamAvailableAt.get(tid) ?? startMs;
        if (teamReady > earliestStart) earliestStart = teamReady;
      }

      if (earliestStart < bestStartMs) {
        bestStartMs = earliestStart;
        bestCourtId = court.id;
      }
    }

    if (bestCourtId === null) {
      // Should never happen if courts.length > 0
      throw new Error('Không thể xếp lịch: không tìm được sân phù hợp');
    }

    const matchEndMs = bestStartMs + avgMatchMinutes * 60_000;
    const teamNextAvailableMs = matchEndMs + breakMinutes * 60_000;

    // Update availability
    courtAvailableAt.set(bestCourtId, matchEndMs);
    for (const tid of teamIds) {
      teamAvailableAt.set(tid, teamNextAvailableMs);
    }

    slots.push({
      matchId: match.id,
      courtId: bestCourtId,
      startTime: new Date(bestStartMs).toISOString(),
      estimatedEndTime: new Date(matchEndMs).toISOString(),
    });
  }

  return slots;
}
