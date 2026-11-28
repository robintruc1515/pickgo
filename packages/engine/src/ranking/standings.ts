// ============================================================================
// Standings / Ranking – Bảng xếp hạng Round-Robin
// ============================================================================
// - Tính điểm BXH, hiệu số game/điểm
// - Xử lý đồng hạng: head-to-head → mini-table (3+ đội) → hiệu số
// - 2 chính sách walkover: default_score / remove_results
// ============================================================================

import {
  type UUID,
  type Match,
  type Standing,
  type StandingsResult,
  type MiniTableResolution,
  type ScoringRules,
  type GameScore,
} from '../types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface MatchResult {
  team1Id: UUID;
  team2Id: UUID;
  winnerId: UUID;
  scores: GameScore[];
  walkover: boolean;
}

/** Lấy danh sách trận hoàn thành (completed + walkover) trong 1 bảng */
function getCompletedMatches(
  matches: Match[],
  groupId: UUID,
  scoringRules: ScoringRules,
  teamIds: UUID[],
): MatchResult[] {
  const teamIdSet = new Set(teamIds);
  const completed = matches.filter(
    m =>
      m.groupId === groupId &&
      (m.status === 'completed' || m.status === 'walkover') &&
      m.winnerId !== null
  );

  if (scoringRules.walkoverPolicy === 'remove_results') {
    // Loại bỏ tất cả trận liên quan đến đội đã withdrawn
    // (đội withdrawn = đội có trận walkover mà KHÔNG phải winner)
    const withdrawnTeams = new Set<UUID>();
    for (const m of completed) {
      if (m.walkover && m.walkoverWinnerId) {
        const loser = m.team1Id === m.walkoverWinnerId ? m.team2Id : m.team1Id;
        if (loser) withdrawnTeams.add(loser);
      }
    }
    return completed
      .filter(m =>
        m.team1Id !== null &&
        m.team2Id !== null &&
        !withdrawnTeams.has(m.team1Id) &&
        !withdrawnTeams.has(m.team2Id) &&
        teamIdSet.has(m.team1Id) &&
        teamIdSet.has(m.team2Id)
      )
      .map(m => ({
        team1Id: m.team1Id!,
        team2Id: m.team2Id!,
        winnerId: m.winnerId!,
        scores: m.scores,
        walkover: m.walkover,
      }));
  }

  // default_score policy – giữ tất cả
  return completed
    .filter(
      m =>
        m.team1Id !== null &&
        m.team2Id !== null &&
        teamIdSet.has(m.team1Id) &&
        teamIdSet.has(m.team2Id)
    )
    .map(m => ({
      team1Id: m.team1Id!,
      team2Id: m.team2Id!,
      winnerId: m.winnerId!,
      scores: m.scores,
      walkover: m.walkover,
    }));
}

/** Tính standing cho 1 đội từ danh sách kết quả */
function computeTeamStanding(
  teamId: UUID,
  results: MatchResult[],
  scoringRules: ScoringRules,
): Omit<Standing, 'rank'> {
  let played = 0, won = 0, lost = 0;
  let gamesWon = 0, gamesLost = 0;
  let pointsScored = 0, pointsConceded = 0;

  for (const r of results) {
    if (r.team1Id !== teamId && r.team2Id !== teamId) continue;
    played++;

    const isTeam1 = r.team1Id === teamId;

    if (r.winnerId === teamId) {
      won++;
    } else {
      lost++;
    }

    for (const gs of r.scores) {
      const myScore = isTeam1 ? gs.team1Score : gs.team2Score;
      const oppScore = isTeam1 ? gs.team2Score : gs.team1Score;
      pointsScored += myScore;
      pointsConceded += oppScore;

      // Game won/lost: ai thắng game này?
      if (myScore > oppScore) gamesWon++;
      else if (oppScore > myScore) gamesLost++;
    }
  }

  return {
    teamId,
    played,
    won,
    lost,
    standingPoints: won * scoringRules.winPoints + lost * scoringRules.lossPoints,
    gamesWon,
    gamesLost,
    gameDiff: gamesWon - gamesLost,
    pointsScored,
    pointsConceded,
    pointsDiff: pointsScored - pointsConceded,
  };
}

// ---------------------------------------------------------------------------
// Tiebreaker: Head-to-head & Mini-table
// ---------------------------------------------------------------------------

/**
 * So sánh 2 đội: head-to-head result.
 * Trả về: -1 nếu a thắng b, +1 nếu b thắng a, 0 nếu chưa đấu/hòa.
 */
function headToHead(a: UUID, b: UUID, results: MatchResult[]): number {
  for (const r of results) {
    const isMatch =
      (r.team1Id === a && r.team2Id === b) ||
      (r.team1Id === b && r.team2Id === a);
    if (!isMatch) continue;

    if (r.winnerId === a) return -1;
    if (r.winnerId === b) return 1;
  }
  return 0;
}

/**
 * Mini-table: khi 3+ đội đồng hạng, tạo BXH riêng chỉ tính
 * các trận giữa các đội đồng hạng đó.
 */
function resolveTiedGroup(
  tiedTeamIds: UUID[],
  results: MatchResult[],
  scoringRules: ScoringRules,
): { resolvedOrder: UUID[]; method: MiniTableResolution['method'] } {
  // Nếu chỉ 2 đội → head-to-head
  if (tiedTeamIds.length === 2) {
    const h2h = headToHead(tiedTeamIds[0], tiedTeamIds[1], results);
    if (h2h !== 0) {
      return {
        resolvedOrder: h2h < 0 ? [tiedTeamIds[0], tiedTeamIds[1]] : [tiedTeamIds[1], tiedTeamIds[0]],
        method: 'head_to_head',
      };
    }
  }

  // 3+ đội hoặc head-to-head hòa → mini-table
  const tiedSet = new Set(tiedTeamIds);
  const miniResults = results.filter(
    r => tiedSet.has(r.team1Id) && tiedSet.has(r.team2Id),
  );

  const miniStandings = tiedTeamIds
    .map(id => computeTeamStanding(id, miniResults, scoringRules))
    .sort((a, b) => {
      // 1. Standing points
      if (b.standingPoints !== a.standingPoints) return b.standingPoints - a.standingPoints;
      // 2. Game diff
      if (b.gameDiff !== a.gameDiff) return b.gameDiff - a.gameDiff;
      // 3. Point diff
      if (b.pointsDiff !== a.pointsDiff) return b.pointsDiff - a.pointsDiff;
      // 4. Points scored
      return b.pointsScored - a.pointsScored;
    });

  // Determine method used for resolution
  const allSameStandingPts = miniStandings.every(
    s => s.standingPoints === miniStandings[0].standingPoints,
  );
  let method: MiniTableResolution['method'] = 'mini_table';
  if (allSameStandingPts) {
    const allSameGameDiff = miniStandings.every(
      s => s.gameDiff === miniStandings[0].gameDiff,
    );
    if (allSameGameDiff) {
      const allSamePointDiff = miniStandings.every(
        s => s.pointsDiff === miniStandings[0].pointsDiff,
      );
      method = allSamePointDiff ? 'points_scored' : 'point_diff';
    } else {
      method = 'game_diff';
    }
  }

  return {
    resolvedOrder: miniStandings.map(s => s.teamId),
    method,
  };
}

// ---------------------------------------------------------------------------
// Main: computeStandings
// ---------------------------------------------------------------------------

/**
 * Tính BXH cho 1 bảng round-robin.
 *
 * Quy tắc xếp hạng (theo thứ tự ưu tiên):
 * 1. Điểm BXH (standingPoints)
 * 2. Đối đầu trực tiếp (head-to-head) nếu chỉ 2 đội đồng hạng
 * 3. Mini-table nếu 3+ đội đồng hạng
 * 4. Hiệu số game (gameDiff)
 * 5. Hiệu số điểm (pointsDiff)
 * 6. Tổng điểm ghi được (pointsScored)
 */
export function computeStandings(
  matches: Match[],
  groupId: UUID,
  teamIds: UUID[],
  scoringRules: ScoringRules,
): StandingsResult {
  const results = getCompletedMatches(matches, groupId, scoringRules, teamIds);

  // Compute raw standings (unranked)
  const rawStandings = teamIds.map(id =>
    computeTeamStanding(id, results, scoringRules),
  );

  // Sort by standing points first
  rawStandings.sort((a, b) => b.standingPoints - a.standingPoints);

  // Group teams with same standing points
  const groups: Omit<Standing, 'rank'>[][] = [];
  let currentGroup: Omit<Standing, 'rank'>[] = [];

  for (let i = 0; i < rawStandings.length; i++) {
    if (
      i === 0 ||
      rawStandings[i].standingPoints === rawStandings[i - 1].standingPoints
    ) {
      currentGroup.push(rawStandings[i]);
    } else {
      groups.push(currentGroup);
      currentGroup = [rawStandings[i]];
    }
  }
  if (currentGroup.length > 0) groups.push(currentGroup);

  // Resolve ties within each group
  const finalOrder: Standing[] = [];
  const miniTableResolutions: MiniTableResolution[] = [];
  let rank = 1;

  for (const group of groups) {
    if (group.length === 1) {
      finalOrder.push({ ...group[0], rank });
      rank++;
    } else {
      // Resolve tied group
      const tiedIds = group.map(s => s.teamId);
      const { resolvedOrder, method } = resolveTiedGroup(
        tiedIds,
        results,
        scoringRules,
      );

      miniTableResolutions.push({
        teamIds: tiedIds,
        resolvedOrder,
        method,
      });

      // Apply resolved order
      for (const teamId of resolvedOrder) {
        const standing = group.find(s => s.teamId === teamId)!;
        finalOrder.push({ ...standing, rank });
        rank++;
      }
    }
  }

  return {
    standings: finalOrder,
    miniTableResolutions,
  };
}
