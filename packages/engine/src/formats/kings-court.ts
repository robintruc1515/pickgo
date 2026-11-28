// ============================================================================
// King's Court (Vua Sân) Format Engine
// Supports K courts, King Court (Court 1), streak bonuses (3/5/6 pts),
// mid-tournament withdrawals, and time-based stop at any round.
// ============================================================================

export interface KingsCourtTeam {
  id: string;
  name: string;
  withdrawn?: boolean;
}

export interface KingsCourtConfig {
  courtCount: number; // K courts (Court 1 = King Court)
  streakBonusTiers?: {
    tier1Min: number; // e.g. 1 -> 3 pts
    tier1Bonus: number; // 3
    tier2Min: number; // e.g. 3 -> 5 pts
    tier2Bonus: number; // 5
    tier3Min: number; // e.g. 5 -> 6 pts
    tier3Bonus: number; // 6
  };
  winPoints?: number; // base points for a win (default 2)
}

export interface KingsCourtMatchResult {
  courtNumber: number; // 1..K
  team1Id: string;
  team2Id: string | null; // null = bye if odd/withdrawn
  team1Score: number;
  team2Score: number;
}

export interface KingsCourtTeamState {
  teamId: string;
  teamName: string;
  currentCourt: number; // 1..K
  kingStreak: number;
  totalPoints: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  bonusPointsEarned: number;
  withdrawn: boolean;
  history: Array<{
    round: number;
    court: number;
    won: boolean;
    bonus: number;
  }>;
}

export interface KingsCourtState {
  round: number;
  courtCount: number;
  config: Required<KingsCourtConfig>;
  teams: Record<string, KingsCourtTeamState>;
  courtAssignments: Array<{
    courtNumber: number;
    isKingCourt: boolean;
    team1Id: string | null;
    team2Id: string | null;
  }>;
  stoppedByTime: boolean;
}

const DEFAULT_BONUS_TIERS = {
  tier1Min: 1,
  tier1Bonus: 3,
  tier2Min: 3,
  tier2Bonus: 5,
  tier3Min: 5,
  tier3Bonus: 6,
};

function computeKingBonus(
  newStreak: number,
  tiers: NonNullable<KingsCourtConfig['streakBonusTiers']>,
): number {
  if (newStreak >= tiers.tier3Min) return tiers.tier3Bonus;
  if (newStreak >= tiers.tier2Min) return tiers.tier2Bonus;
  if (newStreak >= tiers.tier1Min) return tiers.tier1Bonus;
  return 0;
}

/**
 * Initialize a King's Court tournament across K courts (2 teams per court).
 */
export function initKingsCourt(
  teams: KingsCourtTeam[],
  config: KingsCourtConfig,
): KingsCourtState {
  const courtCount = Math.max(1, config.courtCount);
  const fullConfig: Required<KingsCourtConfig> = {
    courtCount,
    streakBonusTiers: config.streakBonusTiers ?? DEFAULT_BONUS_TIERS,
    winPoints: config.winPoints ?? 2,
  };

  const teamMap: Record<string, KingsCourtTeamState> = {};
  const courtAssignments: KingsCourtState['courtAssignments'] = [];

  for (let c = 1; c <= courtCount; c++) {
    const t1 = teams[(c - 1) * 2] ?? null;
    const t2 = teams[(c - 1) * 2 + 1] ?? null;

    if (t1) {
      teamMap[t1.id] = {
        teamId: t1.id,
        teamName: t1.name,
        currentCourt: c,
        kingStreak: 0,
        totalPoints: 0,
        wins: 0,
        losses: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        bonusPointsEarned: 0,
        withdrawn: Boolean(t1.withdrawn),
        history: [],
      };
    }
    if (t2) {
      teamMap[t2.id] = {
        teamId: t2.id,
        teamName: t2.name,
        currentCourt: c,
        kingStreak: 0,
        totalPoints: 0,
        wins: 0,
        losses: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        bonusPointsEarned: 0,
        withdrawn: Boolean(t2.withdrawn),
        history: [],
      };
    }

    courtAssignments.push({
      courtNumber: c,
      isKingCourt: c === 1,
      team1Id: t1?.id ?? null,
      team2Id: t2?.id ?? null,
    });
  }

  return {
    round: 1,
    courtCount,
    config: fullConfig,
    teams: teamMap,
    courtAssignments,
    stoppedByTime: false,
  };
}

/**
 * Process a completed King's Court round:
 * - Update scores, wins/losses, King Court streak & bonus points (3 / 5 / 6)
 * - Move winners UP (except Court 1 stays on Court 1)
 * - Move losers DOWN (except Court K stays on Court K)
 * - Handle withdrawals cleanly
 */
export function processKingsCourtRound(
  state: KingsCourtState,
  results: KingsCourtMatchResult[],
  withdrawnTeamIds: string[] = [],
): KingsCourtState {
  if (state.stoppedByTime) {
    return state;
  }

  const nextTeams: Record<string, KingsCourtTeamState> = {};
  for (const [id, t] of Object.entries(state.teams)) {
    nextTeams[id] = {
      ...t,
      withdrawn: t.withdrawn || withdrawnTeamIds.includes(id),
      history: [...t.history],
    };
  }

  // Track next court buckets (1..K)
  const nextCourtBuckets: Record<number, string[]> = {};
  for (let c = 1; c <= state.courtCount; c++) {
    nextCourtBuckets[c] = [];
  }

  for (const res of results) {
    const t1 = nextTeams[res.team1Id];
    const t2 = res.team2Id ? nextTeams[res.team2Id] : null;
    if (!t1) continue;

    // Bye or opponent withdrawn -> t1 wins automatically
    if (!t2 || t2.withdrawn) {
      const bonus = res.courtNumber === 1
        ? computeKingBonus(t1.kingStreak + 1, state.config.streakBonusTiers)
        : 0;

      t1.wins += 1;
      t1.totalPoints += state.config.winPoints + bonus;
      t1.bonusPointsEarned += bonus;
      t1.kingStreak = res.courtNumber === 1 ? t1.kingStreak + 1 : 0;
      t1.history.push({ round: state.round, court: res.courtNumber, won: true, bonus });

      const targetCourt = Math.max(1, res.courtNumber - 1);
      t1.currentCourt = targetCourt;
      nextCourtBuckets[targetCourt]!.push(t1.teamId);
      continue;
    }

    if (t1.withdrawn) {
      const bonus = res.courtNumber === 1
        ? computeKingBonus(t2.kingStreak + 1, state.config.streakBonusTiers)
        : 0;
      t2.wins += 1;
      t2.totalPoints += state.config.winPoints + bonus;
      t2.bonusPointsEarned += bonus;
      t2.kingStreak = res.courtNumber === 1 ? t2.kingStreak + 1 : 0;
      t2.history.push({ round: state.round, court: res.courtNumber, won: true, bonus });

      const targetCourt = Math.max(1, res.courtNumber - 1);
      t2.currentCourt = targetCourt;
      nextCourtBuckets[targetCourt]!.push(t2.teamId);
      continue;
    }

    const t1Won = res.team1Score >= res.team2Score;
    const winner = t1Won ? t1 : t2;
    const loser = t1Won ? t2 : t1;
    const wScore = t1Won ? res.team1Score : res.team2Score;
    const lScore = t1Won ? res.team2Score : res.team1Score;

    // Update pointsFor / pointsAgainst
    winner.pointsFor += wScore;
    winner.pointsAgainst += lScore;
    winner.wins += 1;

    loser.pointsFor += lScore;
    loser.pointsAgainst += wScore;
    loser.losses += 1;
    loser.kingStreak = 0;

    // King Court streak & bonus
    let bonus = 0;
    if (res.courtNumber === 1) {
      winner.kingStreak += 1;
      bonus = computeKingBonus(winner.kingStreak, state.config.streakBonusTiers);
      winner.bonusPointsEarned += bonus;
    } else {
      winner.kingStreak = 0;
    }

    winner.totalPoints += state.config.winPoints + bonus;
    winner.history.push({ round: state.round, court: res.courtNumber, won: true, bonus });
    loser.history.push({ round: state.round, court: res.courtNumber, won: false, bonus: 0 });

    // Promotion / relegation
    const winnerNextCourt = Math.max(1, res.courtNumber - 1);
    const loserNextCourt = Math.min(state.courtCount, res.courtNumber + 1);

    winner.currentCourt = winnerNextCourt;
    loser.currentCourt = loserNextCourt;

    nextCourtBuckets[winnerNextCourt]!.push(winner.teamId);
    nextCourtBuckets[loserNextCourt]!.push(loser.teamId);
  }

  // Rebalance if any court ended up with > 2 teams (edge case with withdrawals)
  const courtAssignments: KingsCourtState['courtAssignments'] = [];
  for (let c = 1; c <= state.courtCount; c++) {
    const bucket = nextCourtBuckets[c]!;
    courtAssignments.push({
      courtNumber: c,
      isKingCourt: c === 1,
      team1Id: bucket[0] ?? null,
      team2Id: bucket[1] ?? null,
    });
  }

  return {
    ...state,
    round: state.round + 1,
    teams: nextTeams,
    courtAssignments,
  };
}

/**
 * Stop King's Court at any time (time-cap) and compute final standings.
 */
export function finalizeKingsCourtByTime(state: KingsCourtState): {
  state: KingsCourtState;
  standings: KingsCourtTeamState[];
} {
  const stoppedState: KingsCourtState = { ...state, stoppedByTime: true };
  const standings = getKingsCourtStandings(stoppedState);
  return { state: stoppedState, standings };
}

export function getKingsCourtStandings(state: KingsCourtState): KingsCourtTeamState[] {
  return Object.values(state.teams).sort((a, b) => {
    if (a.withdrawn !== b.withdrawn) return a.withdrawn ? 1 : -1;
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    const diffA = a.pointsFor - a.pointsAgainst;
    const diffB = b.pointsFor - b.pointsAgainst;
    if (diffB !== diffA) return diffB - diffA;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return a.currentCourt - b.currentCourt;
  });
}
