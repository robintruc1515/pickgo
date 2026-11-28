// ============================================================================
// Multi-Event Team Round Robin (4–12 Teams, 2 Male + 2 Female per Team)
// 3–4 weighted sub-matches per tie, court-side Mixed pair selection,
// and Final Battle singles tiebreaker when tied.
// ============================================================================

export type TeamSubMatchType = 'mens_doubles' | 'womens_doubles' | 'mixed_doubles' | 'singles_decider';

export interface SquadPlayer {
  id: string;
  name: string;
  gender: 'male' | 'female';
}

export interface SquadTeam {
  id: string;
  name: string;
  players: SquadPlayer[]; // 2 male + 2 female
}

export interface SubMatchWeightConfig {
  type: TeamSubMatchType;
  label: string;
  weight: number;
}

export interface TeamTieSubMatch {
  id: string;
  type: TeamSubMatchType;
  label: string;
  weight: number;
  team1PlayerIds: string[];
  team2PlayerIds: string[];
  team1Score: number;
  team2Score: number;
  winnerTeamId: string | null;
  status: 'pending' | 'completed';
}

export interface TeamTie {
  id: string;
  round: number;
  team1Id: string;
  team2Id: string;
  subMatches: TeamTieSubMatch[];
  finalBattle?: TeamTieSubMatch;
  winnerTeamId: string | null;
}

export interface TeamRoundRobinStanding {
  teamId: string;
  teamName: string;
  tiesPlayed: number;
  tiesWon: number;
  tiesLost: number;
  weightedPoints: number;
  pointDiff: number;
}

export const DEFAULT_TEAM_SUB_MATCHES: SubMatchWeightConfig[] = [
  { type: 'mens_doubles', label: 'Đôi Nam', weight: 1 },
  { type: 'womens_doubles', label: 'Đôi Nữ', weight: 1 },
  { type: 'mixed_doubles', label: 'Đôi Nam Nữ', weight: 2 },
];

/**
 * Generate Multi-Event Team Round Robin ties for 4–12 teams.
 */
export function generateTeamRoundRobin(
  teams: SquadTeam[],
  subMatchConfigs: SubMatchWeightConfig[] = DEFAULT_TEAM_SUB_MATCHES,
): TeamTie[] {
  if (teams.length < 2) return [];

  const list = [...teams];
  const hasBye = list.length % 2 !== 0;
  if (hasBye) {
    list.push({ id: '__BYE__', name: 'BYE', players: [] });
  }

  const n = list.length;
  const ties: TeamTie[] = [];
  const fixed = list[0]!;
  const rotating = list.slice(1);

  for (let round = 1; round <= n - 1; round++) {
    const roundOrder = [fixed, ...rotating];
    for (let i = 0; i < n / 2; i++) {
      const t1 = roundOrder[i]!;
      const t2 = roundOrder[n - 1 - i]!;
      if (t1.id === '__BYE__' || t2.id === '__BYE__') continue;

      const t1Males = t1.players.filter((p) => p.gender === 'male').map((p) => p.id);
      const t1Females = t1.players.filter((p) => p.gender === 'female').map((p) => p.id);
      const t2Males = t2.players.filter((p) => p.gender === 'male').map((p) => p.id);
      const t2Females = t2.players.filter((p) => p.gender === 'female').map((p) => p.id);

      const subMatches: TeamTieSubMatch[] = subMatchConfigs.map((cfg, idx) => {
        let team1PlayerIds: string[] = [];
        let team2PlayerIds: string[] = [];
        if (cfg.type === 'mens_doubles') {
          team1PlayerIds = t1Males.slice(0, 2);
          team2PlayerIds = t2Males.slice(0, 2);
        } else if (cfg.type === 'womens_doubles') {
          team1PlayerIds = t1Females.slice(0, 2);
          team2PlayerIds = t2Females.slice(0, 2);
        } else if (cfg.type === 'mixed_doubles') {
          // Default first male + first female; can be changed at court via selectMixedPairAtCourt
          team1PlayerIds = [t1Males[0], t1Females[0]].filter((x): x is string => Boolean(x));
          team2PlayerIds = [t2Males[0], t2Females[0]].filter((x): x is string => Boolean(x));
        } else {
          team1PlayerIds = t1Males.slice(0, 1);
          team2PlayerIds = t2Males.slice(0, 1);
        }

        return {
          id: `tie-${round}-${i}-sub-${idx}`,
          type: cfg.type,
          label: cfg.label,
          weight: cfg.weight,
          team1PlayerIds,
          team2PlayerIds,
          team1Score: 0,
          team2Score: 0,
          winnerTeamId: null,
          status: 'pending',
        };
      });

      ties.push({
        id: `tie-r${round}-${t1.id}-${t2.id}`,
        round,
        team1Id: t1.id,
        team2Id: t2.id,
        subMatches,
        winnerTeamId: null,
      });
    }

    const last = rotating.pop()!;
    rotating.unshift(last);
  }

  return ties;
}

/**
 * Select/override the Mixed Doubles pair at the court before the sub-match begins.
 */
export function selectMixedPairAtCourt(
  tie: TeamTie,
  teamSide: 'team1' | 'team2',
  malePlayerId: string,
  femalePlayerId: string,
): TeamTie {
  return {
    ...tie,
    subMatches: tie.subMatches.map((sm) => {
      if (sm.type !== 'mixed_doubles') return sm;
      return {
        ...sm,
        team1PlayerIds: teamSide === 'team1' ? [malePlayerId, femalePlayerId] : sm.team1PlayerIds,
        team2PlayerIds: teamSide === 'team2' ? [malePlayerId, femalePlayerId] : sm.team2PlayerIds,
      };
    }),
  };
}

/**
 * Check if a tie is deadlocked on weighted points and trigger a Final Battle singles decider.
 */
export function triggerFinalBattle(
  tie: TeamTie,
  team1SinglesPlayerId: string,
  team2SinglesPlayerId: string,
): TeamTie {
  let w1 = 0;
  let w2 = 0;
  for (const sm of tie.subMatches) {
    if (sm.status !== 'completed') continue;
    if (sm.winnerTeamId === tie.team1Id) w1 += sm.weight;
    if (sm.winnerTeamId === tie.team2Id) w2 += sm.weight;
  }

  if (w1 !== w2) {
    return {
      ...tie,
      winnerTeamId: w1 > w2 ? tie.team1Id : tie.team2Id,
    };
  }

  return {
    ...tie,
    finalBattle: {
      id: `${tie.id}-final-battle`,
      type: 'singles_decider',
      label: 'Final Battle (Đơn quyết định)',
      weight: 1,
      team1PlayerIds: [team1SinglesPlayerId],
      team2PlayerIds: [team2SinglesPlayerId],
      team1Score: 0,
      team2Score: 0,
      winnerTeamId: null,
      status: 'pending',
    },
  };
}

export function computeTeamRoundRobinStandings(
  teams: SquadTeam[],
  ties: TeamTie[],
): TeamRoundRobinStanding[] {
  const map = new Map<string, TeamRoundRobinStanding>();
  for (const t of teams) {
    map.set(t.id, {
      teamId: t.id,
      teamName: t.name,
      tiesPlayed: 0,
      tiesWon: 0,
      tiesLost: 0,
      weightedPoints: 0,
      pointDiff: 0,
    });
  }

  for (const tie of ties) {
    const s1 = map.get(tie.team1Id);
    const s2 = map.get(tie.team2Id);
    if (!s1 || !s2) continue;

    const allSubs = tie.finalBattle ? [...tie.subMatches, tie.finalBattle] : tie.subMatches;
    let w1 = 0;
    let w2 = 0;
    let diff = 0;

    for (const sm of allSubs) {
      if (sm.status !== 'completed') continue;
      if (sm.winnerTeamId === tie.team1Id) w1 += sm.weight;
      if (sm.winnerTeamId === tie.team2Id) w2 += sm.weight;
      diff += sm.team1Score - sm.team2Score;
    }

    s1.weightedPoints += w1;
    s2.weightedPoints += w2;
    s1.pointDiff += diff;
    s2.pointDiff -= diff;

    if (tie.winnerTeamId) {
      s1.tiesPlayed += 1;
      s2.tiesPlayed += 1;
      if (tie.winnerTeamId === tie.team1Id) {
        s1.tiesWon += 1;
        s2.tiesLost += 1;
      } else {
        s2.tiesWon += 1;
        s1.tiesLost += 1;
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.tiesWon !== a.tiesWon) return b.tiesWon - a.tiesWon;
    if (b.weightedPoints !== a.weightedPoints) return b.weightedPoints - a.weightedPoints;
    return b.pointDiff - a.pointDiff;
  });
}
