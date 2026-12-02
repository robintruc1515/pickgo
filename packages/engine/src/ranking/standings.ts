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
  type RankingRules,
  type TieBreakerKey,
  DEFAULT_TIE_BREAKERS,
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

function partitionByMetric(
  subgroup: Omit<Standing, 'rank'>[],
  getMetric: (s: Omit<Standing, 'rank'>) => number,
): Omit<Standing, 'rank'>[][] {
  const sorted = [...subgroup].sort((a, b) => getMetric(b) - getMetric(a));
  const buckets: Omit<Standing, 'rank'>[][] = [];
  for (const item of sorted) {
    const prevBucket = buckets[buckets.length - 1];
    if (prevBucket && getMetric(prevBucket[0]) === getMetric(item)) {
      prevBucket.push(item);
    } else {
      buckets.push([item]);
    }
  }
  return buckets;
}

/**
 * Phân định nhóm đội đồng hạng theo thứ tự `tieBreakers` cấu hình động.
 */
function resolveTiedGroup(
  tiedGroup: Omit<Standing, 'rank'>[],
  results: MatchResult[],
  scoringRules: ScoringRules,
  criteria: TieBreakerKey[],
  criterionIndex = 0,
): { resolvedOrder: UUID[]; method: MiniTableResolution['method'] } {
  if (tiedGroup.length <= 1) {
    return {
      resolvedOrder: tiedGroup.map(s => s.teamId),
      method: 'point_diff',
    };
  }

  if (criterionIndex >= criteria.length) {
    return {
      resolvedOrder: tiedGroup.map(s => s.teamId),
      method: 'points_scored',
    };
  }

  // Đội đã thi đấu ít nhất 1 trận xếp trên đội chưa thi đấu / bị xóa kết quả do bỏ cuộc (played === 0)
  if (criterionIndex === 0) {
    const playedTeams = tiedGroup.filter(s => s.played > 0);
    const unplayedTeams = tiedGroup.filter(s => s.played === 0);
    if (playedTeams.length > 0 && unplayedTeams.length > 0) {
      const subPlayed = resolveTiedGroup(playedTeams, results, scoringRules, criteria, 0);
      const subUnplayed = resolveTiedGroup(unplayedTeams, results, scoringRules, criteria, 0);
      return {
        resolvedOrder: [...subPlayed.resolvedOrder, ...subUnplayed.resolvedOrder],
        method: subPlayed.method,
      };
    }
  }

  const criterion = criteria[criterionIndex];

  if (criterion === 'point_diff' || criterion === 'game_diff' || criterion === 'points_for') {
    const getMetric =
      criterion === 'point_diff'
        ? (s: Omit<Standing, 'rank'>) => s.pointsDiff
        : criterion === 'game_diff'
          ? (s: Omit<Standing, 'rank'>) => s.gameDiff
          : (s: Omit<Standing, 'rank'>) => s.pointsScored;
    const methodName: MiniTableResolution['method'] =
      criterion === 'point_diff'
        ? 'point_diff'
        : criterion === 'game_diff'
          ? 'game_diff'
          : 'points_scored';

    const buckets = partitionByMetric(tiedGroup, getMetric);
    if (buckets.length === 1) {
      return resolveTiedGroup(tiedGroup, results, scoringRules, criteria, criterionIndex + 1);
    }

    const resolvedOrder: UUID[] = [];
    for (const bucket of buckets) {
      if (bucket.length === 1) {
        resolvedOrder.push(bucket[0].teamId);
      } else {
        const sub = resolveTiedGroup(bucket, results, scoringRules, criteria, criterionIndex + 1);
        resolvedOrder.push(...sub.resolvedOrder);
      }
    }
    return { resolvedOrder, method: methodName };
  }

  if (criterion === 'head_to_head_mini_table') {
    // Nếu chỉ 2 đội → head-to-head trực tiếp
    if (tiedGroup.length === 2) {
      const h2h = headToHead(tiedGroup[0].teamId, tiedGroup[1].teamId, results);
      if (h2h !== 0) {
        return {
          resolvedOrder:
            h2h < 0
              ? [tiedGroup[0].teamId, tiedGroup[1].teamId]
              : [tiedGroup[1].teamId, tiedGroup[0].teamId],
          method: 'head_to_head',
        };
      }
      return resolveTiedGroup(tiedGroup, results, scoringRules, criteria, criterionIndex + 1);
    }

    // 3+ đội → mini-table chỉ tính các trận giữa các đội đồng hạng
    const tiedSet = new Set(tiedGroup.map(s => s.teamId));
    const miniResults = results.filter(
      r => tiedSet.has(r.team1Id) && tiedSet.has(r.team2Id),
    );
    const miniStandingById = new Map<UUID, Omit<Standing, 'rank'>>();
    for (const s of tiedGroup) {
      miniStandingById.set(
        s.teamId,
        computeTeamStanding(s.teamId, miniResults, scoringRules),
      );
    }

    const buckets = partitionByMetric(
      tiedGroup,
      s => miniStandingById.get(s.teamId)?.standingPoints ?? 0,
    );

    if (buckets.length === 1) {
      return resolveTiedGroup(tiedGroup, results, scoringRules, criteria, criterionIndex + 1);
    }

    const resolvedOrder: UUID[] = [];
    for (const bucket of buckets) {
      if (bucket.length === 1) {
        resolvedOrder.push(bucket[0].teamId);
      } else if (bucket.length === 2) {
        const h2h = headToHead(bucket[0].teamId, bucket[1].teamId, results);
        if (h2h !== 0) {
          resolvedOrder.push(
            ...(h2h < 0
              ? [bucket[0].teamId, bucket[1].teamId]
              : [bucket[1].teamId, bucket[0].teamId]),
          );
        } else {
          const sub = resolveTiedGroup(bucket, results, scoringRules, criteria, criterionIndex + 1);
          resolvedOrder.push(...sub.resolvedOrder);
        }
      } else {
        const sub = resolveTiedGroup(bucket, results, scoringRules, criteria, criterionIndex + 1);
        resolvedOrder.push(...sub.resolvedOrder);
      }
    }
    return { resolvedOrder, method: 'mini_table' };
  }

  return resolveTiedGroup(tiedGroup, results, scoringRules, criteria, criterionIndex + 1);
}

// ---------------------------------------------------------------------------
// Main: computeStandings
// ---------------------------------------------------------------------------

/**
 * Tính BXH cho 1 bảng round-robin.
 *
 * Thứ tự ưu tiên mặc định (`DEFAULT_TIE_BREAKERS`):
 * 1. Điểm BXH (standingPoints)
 * 2. Hiệu số điểm (point_diff)
 * 3. Đối đầu trực tiếp / Mini-table (head_to_head_mini_table)
 * 4. Tổng điểm ghi được (points_for)
 * 5. Playoff / bốc thăm (playoff_or_draw)
 *
 * Có thể truyền `rankingRules.tie_breakers` hoặc `scoringRules.tieBreakers` để đổi thứ tự động.
 */
export function computeStandings(
  matches: Match[],
  groupId: UUID,
  teamIds: UUID[],
  scoringRules: ScoringRules,
  rankingRules?: RankingRules,
): StandingsResult {
  const results = getCompletedMatches(matches, groupId, scoringRules, teamIds);

  // Compute raw standings (unranked)
  const rawStandings = teamIds.map(id =>
    computeTeamStanding(id, results, scoringRules),
  );

  // Sort by standing points first
  rawStandings.sort((a, b) => b.standingPoints - a.standingPoints);

  // Determine active tie-breaker criteria
  const configuredTieBreakers =
    rankingRules?.tie_breakers ?? scoringRules.tieBreakers ?? DEFAULT_TIE_BREAKERS;
  const criteria = configuredTieBreakers.filter(
    k => k !== 'ranking_points' && k !== 'playoff_or_draw',
  );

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
      finalOrder.push({
        ...group[0],
        rank,
        needsPlayoffOrDraw: false,
        tieBreakNote: group[0].played === 0 ? 'Chưa thi đấu' : undefined,
      });
      rank++;
    } else {
      const allUnplayed = group.every(s => s.played === 0);
      if (allUnplayed) {
        // Chưa đấu trận nào: không bật cảnh báo Playoff/Bốc thăm và không ghi mini-table tie-break
        for (const standing of group) {
          finalOrder.push({
            ...standing,
            rank,
            needsPlayoffOrDraw: false,
            tieBreakNote: 'Chưa thi đấu',
          });
          rank++;
        }
        continue;
      }

      // Resolve tied group (at least 1 team has played > 0)
      const tiedIds = group.map(s => s.teamId);
      const { resolvedOrder, method } = resolveTiedGroup(
        group,
        results,
        scoringRules,
        criteria,
      );

      miniTableResolutions.push({
        teamIds: tiedIds,
        resolvedOrder,
        method,
      });

      // Only flag needsPlayoffOrDraw for played > 0 teams that remain identical across all metrics & H2H
      const playedMembers = group.filter(s => s.played > 0);
      const unresolvedIds = new Set<UUID>();
      if (playedMembers.length > 1) {
        for (let i = 0; i < playedMembers.length; i++) {
          for (let j = i + 1; j < playedMembers.length; j++) {
            const a = playedMembers[i];
            const b = playedMembers[j];
            const sameMetrics =
              a.standingPoints === b.standingPoints &&
              a.gameDiff === b.gameDiff &&
              a.pointsDiff === b.pointsDiff &&
              a.pointsScored === b.pointsScored &&
              headToHead(a.teamId, b.teamId, results) === 0;
            if (sameMetrics) {
              unresolvedIds.add(a.teamId);
              unresolvedIds.add(b.teamId);
            }
          }
        }
      }

      // Apply resolved order
      for (const teamId of resolvedOrder) {
        const standing = group.find(s => s.teamId === teamId)!;
        finalOrder.push({
          ...standing,
          rank,
          needsPlayoffOrDraw: standing.played > 0 && unresolvedIds.has(standing.teamId),
          tieBreakNote: standing.played === 0 ? 'Chưa thi đấu' : undefined,
        });
        rank++;
      }
    }
  }

  return {
    standings: finalOrder,
    miniTableResolutions,
  };
}
