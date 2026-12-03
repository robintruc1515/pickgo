// ============================================================================
// PickGo Hidden Skill Engine (Server-Only MMR + 4 Metallic Rackets + Club Top 3)
// ============================================================================
// SECURITY: Never expose raw MMR, reliability_score, or deltas to client UI.
// Clients receive ONLY tier_code, tier_name, club_top_rank, club_top_title.
// ============================================================================

export type HiddenTierCode = 'tier_1' | 'tier_2' | 'tier_3' | 'tier_4';
export type SkillDiscipline = 'doubles' | 'singles';
export type MatchWeightSource =
  | 'tournament_ko_final'
  | 'tournament_ko_semi_quarter'
  | 'tournament_rr'
  | 'club_friendly_verified'
  | 'water_match';

export interface HiddenTierMeta {
  code: HiddenTierCode;
  name: string;
  order: 1 | 2 | 3 | 4;
  defaultStartMmr: number;
  upgradeThreshold: number | null;
  downgradeThreshold: number | null;
  colorHex: string;
  shortDesc: string;
}

export const HIDDEN_SKILL_POLICY_VERSION = 1;
export const DEFAULT_GHOST_START_MMR = 1000;
export const MIN_VERIFIED_MATCHES_FOR_CLUB_TOP = 3;

export const HIDDEN_TIER_META: Record<HiddenTierCode, HiddenTierMeta> = {
  tier_1: {
    code: 'tier_1',
    name: 'Vợt Đồng',
    order: 1,
    defaultStartMmr: 880,
    upgradeThreshold: null,
    downgradeThreshold: null,
    colorHex: '#B45309',
    shortDesc: 'Mới chơi / làm quen luật',
  },
  tier_2: {
    code: 'tier_2',
    name: 'Vợt Bạc',
    order: 2,
    defaultStartMmr: 960,
    upgradeThreshold: 935,
    downgradeThreshold: 905,
    colorHex: '#64748B',
    shortDesc: 'Đánh ổn định / phong trào',
  },
  tier_3: {
    code: 'tier_3',
    name: 'Vợt Vàng',
    order: 3,
    defaultStartMmr: 1040,
    upgradeThreshold: 1015,
    downgradeThreshold: 985,
    colorHex: '#C9A227',
    shortDesc: 'Chắc tay / giải CLB',
  },
  tier_4: {
    code: 'tier_4',
    name: 'Vợt Bạch Kim',
    order: 4,
    defaultStartMmr: 1100,
    upgradeThreshold: 1095,
    downgradeThreshold: 1065,
    colorHex: '#0F3D2E',
    shortDesc: 'Trình cao / nòng cốt giải',
  },
};

export function getInitialMmrForTier(tierCode?: HiddenTierCode | null): number {
  if (!tierCode || !(tierCode in HIDDEN_TIER_META)) {
    return DEFAULT_GHOST_START_MMR;
  }
  return HIDDEN_TIER_META[tierCode].defaultStartMmr;
}

export function getInitialTierFromMmr(mmr: number): HiddenTierCode {
  if (mmr >= 1080) return 'tier_4';
  if (mmr >= 1000) return 'tier_3';
  if (mmr >= 920) return 'tier_2';
  return 'tier_1';
}

/**
 * Evaluate new tier with ±15 hysteresis buffer around tier boundaries:
 * - tier_1 -> tier_2 at >= 935 | tier_2 -> tier_1 at < 905
 * - tier_2 -> tier_3 at >= 1015 | tier_3 -> tier_2 at < 985
 * - tier_3 -> tier_4 at >= 1095 | tier_4 -> tier_3 at < 1065
 */
export function evaluateTierWithHysteresis(
  currentTier: HiddenTierCode,
  newMmr: number,
): HiddenTierCode {
  let tier = currentTier;

  // Check upgrades (can step up multiple tiers if MMR jumped significantly)
  if (tier === 'tier_1' && newMmr >= 935) tier = 'tier_2';
  if (tier === 'tier_2' && newMmr >= 1015) tier = 'tier_3';
  if (tier === 'tier_3' && newMmr >= 1095) tier = 'tier_4';

  // Check downgrades
  if (tier === 'tier_4' && newMmr < 1065) tier = 'tier_3';
  if (tier === 'tier_3' && newMmr < 985) tier = 'tier_2';
  if (tier === 'tier_2' && newMmr < 905) tier = 'tier_1';

  return tier;
}

/**
 * Weighted doubles team strength: 0.4 * max(R1, R2) + 0.6 * min(R1, R2)
 */
export function computeDoublesTeamStrength(r1: number, r2: number): number {
  const high = Math.max(r1, r2);
  const low = Math.min(r1, r2);
  return 0.4 * high + 0.6 * low;
}

export interface ReliabilityInput {
  matchesLast12Months: number;
  distinctPeers: number;
  daysSinceLastMatch: number | null;
}

/**
 * Reliability score in [1, 100]:
 * 40% match volume (cap 25 matches/12mo) + 40% network breadth (cap 15 distinct peers)
 * + 20% recency (100% within 30d, decaying per 30d).
 */
export function computeReliabilityScore(input: ReliabilityInput): number {
  const volumeRatio = Math.min(1, Math.max(0, input.matchesLast12Months) / 25);
  const breadthRatio = Math.min(1, Math.max(0, input.distinctPeers) / 15);

  let recencyRatio = 0;
  if (input.daysSinceLastMatch !== null && input.matchesLast12Months > 0) {
    if (input.daysSinceLastMatch <= 30) {
      recencyRatio = 1;
    } else {
      const extraPeriods = Math.floor((input.daysSinceLastMatch - 30) / 30);
      recencyRatio = Math.max(0.2, 1 - extraPeriods * 0.2);
    }
  }

  const raw = 40 * volumeRatio + 40 * breadthRatio + 20 * recencyRatio;
  return Math.round(Math.min(100, Math.max(1, raw)) * 100) / 100;
}

export function getKFactorFromReliability(reliabilityScore: number): 40 | 24 | 16 {
  if (reliabilityScore < 40) return 40;
  if (reliabilityScore < 75) return 24;
  return 16;
}

export function getMatchWeightM(source: MatchWeightSource): number {
  switch (source) {
    case 'tournament_ko_final':
      return 1.2;
    case 'tournament_ko_semi_quarter':
      return 1.15;
    case 'tournament_rr':
      return 1.0;
    case 'club_friendly_verified':
      return 0.8;
    case 'water_match':
      return 0;
  }
}

export interface PlayerMatchInput {
  playerId: string;
  mmr: number;
  reliabilityScore: number;
  currentTier: HiddenTierCode;
}

export interface MatchRatingUpdateInput {
  teamA: PlayerMatchInput[];
  teamB: PlayerMatchInput[];
  pointsA: number;
  pointsB: number;
  winnerSide: 'A' | 'B';
  source: MatchWeightSource;
  protectWinnerFloor?: boolean;
}

export interface PlayerRatingDelta {
  playerId: string;
  mmrBefore: number;
  mmrAfter: number;
  mmrDelta: number;
  tierBefore: HiddenTierCode;
  tierAfter: HiddenTierCode;
  kFactor: number;
  matchWeightM: number;
}

export function computeMatchRatingUpdate(
  input: MatchRatingUpdateInput,
): PlayerRatingDelta[] {
  const m = getMatchWeightM(input.source);
  const allPlayers = [...input.teamA, ...input.teamB];

  // Water matches (M = 0) never affect hidden MMR or racket tiers
  if (m === 0 || input.teamA.length === 0 || input.teamB.length === 0) {
    return allPlayers.map((p) => ({
      playerId: p.playerId,
      mmrBefore: p.mmr,
      mmrAfter: p.mmr,
      mmrDelta: 0,
      tierBefore: p.currentTier,
      tierAfter: p.currentTier,
      kFactor: getKFactorFromReliability(p.reliabilityScore),
      matchWeightM: 0,
    }));
  }

  const rA =
    input.teamA.length >= 2
      ? computeDoublesTeamStrength(input.teamA[0].mmr, input.teamA[1].mmr)
      : input.teamA[0].mmr;
  const rB =
    input.teamB.length >= 2
      ? computeDoublesTeamStrength(input.teamB[0].mmr, input.teamB[1].mmr)
      : input.teamB[0].mmr;

  const expectedA = 1 / (1 + Math.pow(10, (rB - rA) / 400));
  const expectedB = 1 - expectedA;

  const totalPts = Math.max(0, input.pointsA) + Math.max(0, input.pointsB);
  const ptsRatioA = totalPts > 0 ? Math.max(0, input.pointsA) / totalPts : input.winnerSide === 'A' ? 1 : 0;
  const ptsRatioB = totalPts > 0 ? Math.max(0, input.pointsB) / totalPts : input.winnerSide === 'B' ? 1 : 0;

  const sWinA = input.winnerSide === 'A' ? 1 : 0;
  const sWinB = input.winnerSide === 'B' ? 1 : 0;

  const sAdjA = 0.7 * sWinA + 0.3 * ptsRatioA;
  const sAdjB = 0.7 * sWinB + 0.3 * ptsRatioB;

  const ratingGap = Math.abs(rA - rB);
  const strongerSide = rA >= rB ? 'A' : 'B';
  const marginCap =
    ratingGap > 350 && input.winnerSide === strongerSide ? 0.5 : 1.0;

  const protectFloor = input.protectWinnerFloor ?? true;

  const applySide = (
    players: PlayerMatchInput[],
    isWinner: boolean,
    sAdj: number,
    expected: number,
  ): PlayerRatingDelta[] =>
    players.map((p) => {
      const k = getKFactorFromReliability(p.reliabilityScore);
      let delta = k * m * marginCap * (sAdj - expected);
      if (protectFloor) {
        if (isWinner) delta = Math.max(1, delta);
        else delta = Math.min(-1, delta);
      }
      delta = Math.round(delta * 100) / 100;
      const mmrAfter = Math.max(400, Math.round((p.mmr + delta) * 100) / 100);
      const tierAfter = evaluateTierWithHysteresis(p.currentTier, mmrAfter);
      return {
        playerId: p.playerId,
        mmrBefore: p.mmr,
        mmrAfter,
        mmrDelta: delta,
        tierBefore: p.currentTier,
        tierAfter,
        kFactor: k,
        matchWeightM: m,
      };
    });

  return [
    ...applySide(input.teamA, input.winnerSide === 'A', sAdjA, expectedA),
    ...applySide(input.teamB, input.winnerSide === 'B', sAdjB, expectedB),
  ];
}

export interface ClubRankingCandidate {
  playerId: string;
  hiddenMmr: number;
  reliabilityScore: number;
  verifiedMatchesCount: number;
}

export interface ClubTopHonorEntry {
  playerId: string;
  topRank: 1 | 2 | 3;
  titleLabel: 'Đỉnh Bảng CLB' | 'Nhì Bảng CLB' | 'Top 3 Bảng CLB';
}

export function rankClubTopThree(
  candidates: ClubRankingCandidate[],
  minVerifiedMatches = MIN_VERIFIED_MATCHES_FOR_CLUB_TOP,
): ClubTopHonorEntry[] {
  const eligible = candidates
    .filter((c) => c.verifiedMatchesCount >= minVerifiedMatches)
    .sort((a, b) => {
      if (b.hiddenMmr !== a.hiddenMmr) return b.hiddenMmr - a.hiddenMmr;
      if (b.reliabilityScore !== a.reliabilityScore) {
        return b.reliabilityScore - a.reliabilityScore;
      }
      if (b.verifiedMatchesCount !== a.verifiedMatchesCount) {
        return b.verifiedMatchesCount - a.verifiedMatchesCount;
      }
      return a.playerId.localeCompare(b.playerId);
    })
    .slice(0, 3);

  const labels: Record<1 | 2 | 3, ClubTopHonorEntry['titleLabel']> = {
    1: 'Đỉnh Bảng CLB',
    2: 'Nhì Bảng CLB',
    3: 'Top 3 Bảng CLB',
  };

  return eligible.map((c, idx) => {
    const rank = (idx + 1) as 1 | 2 | 3;
    return {
      playerId: c.playerId,
      topRank: rank,
      titleLabel: labels[rank],
    };
  });
}
