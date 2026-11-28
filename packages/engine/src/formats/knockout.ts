// ============================================================================
// Knockout Format – Single Elimination Bracket (Seeding + BYE + DAG)
// ============================================================================
// - Tạo bracket dạng DAG: mỗi trận có 2 feeder match
// - Hỗ trợ seeding chuẩn (1 vs 16, 8 vs 9, ...)
// - BYE tự động khi số đội không phải lũy thừa 2
// - advanceWinner: cập nhật trận kế khi có kết quả
// ============================================================================

import {
  type UUID,
  type Team,
  type Match,
  type KnockoutBracket,
  createUUID,
} from '../types.js';

/** Tìm lũy thừa 2 nhỏ nhất >= n */
export function nextPowerOfTwo(n: number): number {
  if (n <= 1) return 1;
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * Tạo thứ tự seed theo chuẩn bracket:
 * Đảm bảo seed 1 gặp seed cuối, seed 2 gặp seed cuối-1, v.v.
 * Trả về mảng các vị trí seed cho vòng 1.
 *
 * Ví dụ 8 đội: [1, 8, 5, 4, 3, 6, 7, 2]
 * → Trận 1: seed 1 vs seed 8
 * → Trận 2: seed 5 vs seed 4
 * → Trận 3: seed 3 vs seed 6
 * → Trận 4: seed 7 vs seed 2
 */
export function generateSeedOrder(bracketSize: number): number[] {
  if (bracketSize === 1) return [1];
  if (bracketSize === 2) return [1, 2];

  // Recursive construction
  const half = generateSeedOrder(bracketSize / 2);
  const result: number[] = [];

  for (const seed of half) {
    result.push(seed);
    result.push(bracketSize + 1 - seed);
  }

  return result;
}

/**
 * Sắp xếp đội theo seed và đặt vào bracket.
 * - Đội có seed → theo thứ tự seed
 * - Đội không seed → trộn ngẫu nhiên, đặt vào vị trí còn lại
 * - Vị trí trống (khi số đội < bracketSize) → BYE
 *
 * Trả về mảng bracketSize phần tử, mỗi phần tử là Team | null (BYE).
 */
function placeTeamsInBracket(teams: Team[], bracketSize: number): (Team | null)[] {
  const seedOrder = generateSeedOrder(bracketSize);
  const slots: (Team | null)[] = new Array(bracketSize).fill(null);

  // Separate seeded and unseeded
  const seeded = teams
    .filter(t => t.seed !== null)
    .sort((a, b) => a.seed! - b.seed!);
  const unseeded = [...teams.filter(t => t.seed === null)];

  // Shuffle unseeded
  for (let i = unseeded.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [unseeded[i], unseeded[j]] = [unseeded[j], unseeded[i]];
  }

  // Place seeded teams at their designated positions
  const allTeamsOrdered: (Team | null)[] = new Array(bracketSize).fill(null);
  for (let i = 0; i < seeded.length; i++) {
    allTeamsOrdered[i] = seeded[i];
  }
  // Fill remaining with unseeded
  let unseededIdx = 0;
  for (let i = seeded.length; i < bracketSize; i++) {
    if (unseededIdx < unseeded.length) {
      allTeamsOrdered[i] = unseeded[unseededIdx++];
    }
    // else remains null (BYE)
  }

  // Map to bracket positions using seed order
  for (let i = 0; i < bracketSize; i++) {
    const seedPos = seedOrder[i] - 1; // 0-based
    slots[i] = allTeamsOrdered[seedPos] ?? null;
  }

  return slots;
}

/**
 * Tạo bracket knockout hoàn chỉnh.
 * Trả về DAG các Match với feeder relationships.
 */
export function generateKnockoutBracket(
  teams: Team[],
  categoryId: UUID,
  tournamentId: UUID,
): KnockoutBracket {
  if (teams.length < 2) {
    throw new Error('Cần ít nhất 2 đội để tạo bracket knockout');
  }

  const bracketSize = nextPowerOfTwo(teams.length);
  const totalRounds = Math.log2(bracketSize);
  const slots = placeTeamsInBracket(teams, bracketSize);

  // Tạo tất cả match cho mọi vòng
  const matchesByRound: Match[][] = [];

  // Vòng 1: ghép từ slots
  const round1Matches: Match[] = [];
  for (let i = 0; i < bracketSize; i += 2) {
    const t1 = slots[i];
    const t2 = slots[i + 1];

    round1Matches.push({
      id: createUUID(),
      categoryId,
      tournamentId,
      groupId: null,
      bracketPosition: { round: 1, position: i / 2 },
      round: 1,
      matchIndex: i / 2,
      team1Id: t1?.id ?? null,
      team2Id: t2?.id ?? null,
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
  }
  matchesByRound.push(round1Matches);

  // Vòng 2 trở đi: mỗi trận nhận winner từ 2 trận vòng trước
  for (let round = 2; round <= totalRounds; round++) {
    const prevRound = matchesByRound[round - 2];
    const roundMatches: Match[] = [];

    for (let i = 0; i < prevRound.length; i += 2) {
      roundMatches.push({
        id: createUUID(),
        categoryId,
        tournamentId,
        groupId: null,
        bracketPosition: { round, position: i / 2 },
        round,
        matchIndex: i / 2,
        team1Id: null,
        team2Id: null,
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
        feederMatch1Id: prevRound[i].id,
        feederMatch2Id: prevRound[i + 1].id,
        feederMatch1Slot: 'winner',
        feederMatch2Slot: 'winner',
      });
    }
    matchesByRound.push(roundMatches);
  }

  const allMatches = matchesByRound.flat();

  // Auto-advance BYEs: nếu 1 trận vòng 1 chỉ có 1 đội → đội đó tự thắng
  for (const match of matchesByRound[0]) {
    if (match.team1Id !== null && match.team2Id === null) {
      match.status = 'walkover';
      match.walkover = true;
      match.winnerId = match.team1Id;
      match.walkoverWinnerId = match.team1Id;
    } else if (match.team1Id === null && match.team2Id !== null) {
      match.status = 'walkover';
      match.walkover = true;
      match.winnerId = match.team2Id;
      match.walkoverWinnerId = match.team2Id;
    } else if (match.team1Id === null && match.team2Id === null) {
      // Both null = both BYE, skip
      match.status = 'cancelled';
    }
  }

  // Propagate BYE winners to next round
  for (let round = 1; round < totalRounds; round++) {
    for (const match of matchesByRound[round]) {
      const feeder1 = allMatches.find(m => m.id === match.feederMatch1Id);
      const feeder2 = allMatches.find(m => m.id === match.feederMatch2Id);

      if (feeder1?.winnerId) {
        match.team1Id = feeder1.winnerId;
      }
      if (feeder2?.winnerId) {
        match.team2Id = feeder2.winnerId;
      }
    }
  }

  return {
    matches: allMatches,
    rounds: totalRounds,
    bracketSize,
  };
}

/**
 * Cập nhật bracket sau khi 1 trận kết thúc:
 * đưa winner vào trận tiếp theo trong DAG.
 * Trả về mảng matches đã được cập nhật.
 */
export function advanceWinner(
  matches: Match[],
  completedMatchId: UUID,
  winnerId: UUID,
): Match[] {
  const updated = matches.map(m => ({ ...m }));
  const completed = updated.find(m => m.id === completedMatchId);
  if (!completed) throw new Error(`Không tìm thấy trận ${completedMatchId}`);

  completed.winnerId = winnerId;
  completed.loserId =
    completed.team1Id === winnerId ? completed.team2Id : completed.team1Id;

  // Tìm trận kế nhận winner
  for (const match of updated) {
    if (match.feederMatch1Id === completedMatchId && match.feederMatch1Slot === 'winner') {
      match.team1Id = winnerId;
    }
    if (match.feederMatch2Id === completedMatchId && match.feederMatch2Slot === 'winner') {
      match.team2Id = winnerId;
    }
    // Hỗ trợ loser bracket (mở rộng)
    if (match.feederMatch1Id === completedMatchId && match.feederMatch1Slot === 'loser') {
      match.team1Id = completed.loserId;
    }
    if (match.feederMatch2Id === completedMatchId && match.feederMatch2Slot === 'loser') {
      match.team2Id = completed.loserId;
    }
  }

  return updated;
}
