// ============================================================================
// Round-Robin Format – Circle Method (Berger tables)
// ============================================================================
// Tạo lịch thi đấu vòng tròn cho 1 bảng sử dụng Circle Method:
//   - Cố định đội ở vị trí 0
//   - Xoay các đội còn lại theo chiều kim đồng hồ
//   - N đội → N-1 vòng (N chẵn) hoặc N vòng (N lẻ, thêm BYE)
// ============================================================================

import {
  type UUID,
  type Match,
  type Group,
  type ScoringRules,
  createUUID,
} from '../types.js';

/**
 * Sinh lịch thi đấu vòng tròn bằng Circle Method.
 * Trả về mảng các "round" – mỗi round chứa các cặp [teamId1, teamId2 | null].
 * null = BYE (đội được nghỉ vòng đó).
 */
export function circleMethodRounds(teamIds: UUID[]): [UUID | null, UUID | null][][] {
  if (teamIds.length < 2) {
    throw new Error('Cần ít nhất 2 đội để tạo lịch round-robin');
  }

  // Nếu lẻ → thêm null (BYE)
  const teams: (UUID | null)[] = [...teamIds];
  if (teams.length % 2 !== 0) {
    teams.push(null);
  }

  const n = teams.length;
  const totalRounds = n - 1;
  const matchesPerRound = n / 2;
  const rounds: [UUID | null, UUID | null][][] = [];

  // Mảng xoay (không bao gồm phần tử cố định ở vị trí 0)
  const rotating = teams.slice(1);

  for (let round = 0; round < totalRounds; round++) {
    const roundMatches: [UUID | null, UUID | null][] = [];

    // Trận đầu: đội cố định (vị trí 0) gặp đội đầu mảng xoay
    roundMatches.push([teams[0], rotating[0]]);

    // Các trận còn lại: ghép đối xứng
    for (let i = 1; i < matchesPerRound; i++) {
      const home = rotating[i];
      const away = rotating[rotating.length - i];
      roundMatches.push([home, away]);
    }

    rounds.push(roundMatches);

    // Xoay mảng: phần tử cuối → đầu
    rotating.unshift(rotating.pop()!);
  }

  return rounds;
}

export interface RoundRobinScheduleGuardOptions {
  teamSize?: 1 | 2;
  teamMemberCounts?: Record<string, number>;
}

/**
 * Tạo danh sách Match objects cho 1 bảng round-robin.
 * Mỗi Match có status = 'pending', chưa có score.
 * Trận BYE (1 đội null) không tạo Match.
 */
export function generateRoundRobinMatches(
  group: Group,
  categoryId: UUID,
  tournamentId: UUID,
  _scoringRules: ScoringRules,
  options?: RoundRobinScheduleGuardOptions,
): Match[] {
  if (options?.teamSize === 2 && options?.teamMemberCounts) {
    const hasUnpairedTeam = group.teamIds.some(
      (tid) => (options.teamMemberCounts?.[tid] ?? 0) !== 2,
    );
    if (hasUnpairedTeam) {
      throw new Error(
        'UNPAIRED_DOUBLES_PLAYERS: Nội dung Đôi hiện có VĐV lẻ chưa ghép cặp. Vui lòng hoàn tất Bốc thăm ghép cặp thành các đội 2 người trước khi tạo lịch.',
      );
    }
  }

  const rounds = circleMethodRounds(group.teamIds as UUID[]);
  const matches: Match[] = [];

  rounds.forEach((roundPairs, roundIndex) => {
    let matchIdx = 0;
    roundPairs.forEach(([t1, t2]) => {
      // Bỏ qua trận BYE
      if (t1 === null || t2 === null) return;

      matches.push({
        id: createUUID(),
        categoryId,
        tournamentId,
        groupId: group.id,
        bracketPosition: null,
        round: roundIndex + 1,
        matchIndex: matchIdx++,
        team1Id: t1,
        team2Id: t2,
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
      });
    });
  });

  return matches;
}
