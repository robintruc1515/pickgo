export type RankBranch = 'competitive' | 'activity' | 'contribution' | 'collector';

const TIER_NAMES = [
  'Rookie',
  'Challenger',
  'Contender',
  'Vanguard',
  'Master',
  'Grandmaster',
  'Champion',
  'Conqueror',
  'Immortal',
  'Legend',
] as const;

const DIVISIONS = ['V', 'IV', 'III', 'II', 'I'] as const;

export const INITIAL_MMR = 1000;
export const PROVISIONAL_MATCH_THRESHOLD = 10;

export function getEloKFactor(matchesPlayed: number): 40 | 24 | 16 {
  if (matchesPlayed < 10) return 40;
  if (matchesPlayed < 30) return 24;
  return 16;
}

export function computeMarginMultiplier(pointDiff: number, gamesPlayed = 1): number {
  const safeDiff = Math.max(0, Math.abs(pointDiff));
  const avgDiff = safeDiff / Math.max(1, gamesPlayed);
  const raw = 0.85 + Math.min(0.35, avgDiff * 0.035);
  return Math.round(Math.min(1.2, Math.max(0.85, raw)) * 100) / 100;
}

export interface DoublesMmrInput {
  team1Mmrs: number[];
  team2Mmrs: number[];
  team1Won: boolean;
  team1MatchesPlayedAvg: number;
  team2MatchesPlayedAvg: number;
  pointDiff: number;
  gamesPlayed?: number;
}

export interface DoublesMmrResult {
  team1Delta: number;
  team2Delta: number;
  expectedTeam1: number;
  multiplier: number;
}

export function computeDoublesMmrDelta(input: DoublesMmrInput): DoublesMmrResult {
  const avg = (arr: number[]) =>
    arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : INITIAL_MMR;

  const r1 = avg(input.team1Mmrs);
  const r2 = avg(input.team2Mmrs);

  const expectedTeam1 = 1 / (1 + Math.pow(10, (r2 - r1) / 400));
  const expectedTeam2 = 1 - expectedTeam1;

  const s1 = input.team1Won ? 1 : 0;
  const s2 = input.team1Won ? 0 : 1;

  const k1 = getEloKFactor(input.team1MatchesPlayedAvg);
  const k2 = getEloKFactor(input.team2MatchesPlayedAvg);
  const multiplier = computeMarginMultiplier(input.pointDiff, input.gamesPlayed ?? 1);

  return {
    team1Delta: Math.round(k1 * multiplier * (s1 - expectedTeam1)),
    team2Delta: Math.round(k2 * multiplier * (s2 - expectedTeam2)),
    expectedTeam1: Math.round(expectedTeam1 * 1000) / 1000,
    multiplier,
  };
}

/**
 * Competitive Score = 80% MMRIndex + 20% TournamentIndex.
 * Strictly independent from pvna_rating and club skill_tier.
 */
export function computeCompetitiveScore(
  mmr: number,
  tournamentBasePoints: number,
  eventMultiplier = 1,
): number {
  const mmrIndex = Math.max(0, mmr - 600);
  const tournamentIndex = Math.max(0, tournamentBasePoints * eventMultiplier);
  return Math.round(0.8 * mmrIndex + 0.2 * tournamentIndex);
}

export interface RankLevelInfo {
  level: number;
  tierName: string;
  division: string;
  label: string;
  minXp: number;
  nextLevelXp: number | null;
}

export function minXpForRankLevel(level: number): number {
  const idx = Math.min(49, Math.max(0, level - 1));
  return idx * 100 + idx * idx * 10;
}

export function resolveRankFromXp(totalXp: number): RankLevelInfo {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  for (let l = 1; l <= 50; l++) {
    if (safeXp >= minXpForRankLevel(l)) {
      level = l;
    } else {
      break;
    }
  }
  const idx = level - 1;
  const tierName = TIER_NAMES[Math.floor(idx / 5)];
  const division = DIVISIONS[idx % 5];
  return {
    level,
    tierName,
    division,
    label: `${tierName} ${division}`,
    minXp: minXpForRankLevel(level),
    nextLevelXp: level < 50 ? minXpForRankLevel(level + 1) : null,
  };
}

export function computePassLevel(passXp: number, maxLevel = 30, xpPerLevel = 100): {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
} {
  const safeXp = Math.max(0, Math.floor(passXp));
  const rawLevel = Math.floor(safeXp / xpPerLevel) + 1;
  const level = Math.min(maxLevel, rawLevel);
  return {
    level,
    currentLevelXp: level >= maxLevel ? xpPerLevel : safeXp % xpPerLevel,
    nextLevelXp: xpPerLevel,
  };
}
