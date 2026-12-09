import { generateSeedOrder, nextPowerOfTwo } from './knockout.js';
import type { GroupDrawGroup, GroupDrawTeamInput } from '../draw/group-draw.js';

export type BracketWing = 'left' | 'right' | 'center';

export interface QualifierSlotSpec {
  seedPosition: number;
  teamId: string | null;
  teamName: string | null;
  sourceLabel: string;
  sourceGroupCode: string | null;
  sourceRank: number | null;
  isBye: boolean;
}

export interface ProBracketMatchSpec {
  matchCode: string;
  roundNumber: number;
  roundName: string;
  bracketPosition: number;
  bracketWing: BracketWing;
  isBye: boolean;
  isThirdPlace: boolean;
  team1Id: string | null;
  team2Id: string | null;
  sourceLabelA: string;
  sourceLabelB: string;
  sourceGroupCodeA: string | null;
  sourceRankA: number | null;
  sourceGroupCodeB: string | null;
  sourceRankB: number | null;
  feederMatchCodeA: string | null;
  feederSlotA: 'winner' | 'loser' | null;
  feederMatchCodeB: string | null;
  feederSlotB: 'winner' | 'loser' | null;
  winnerNextMatchCode: string | null;
  winnerNextSlot: 1 | 2 | null;
  loserNextMatchCode: string | null;
  loserNextSlot: 1 | 2 | null;
  autoAdvanceTeamId: string | null;
}

export interface RrToKoBracketSpec {
  totalQualifiers: number;
  bracketSize: number;
  totalRounds: number;
  hasThirdPlace: boolean;
  matches: ProBracketMatchSpec[];
}

export type RrToKoCrossPairMode = 'opposite_wings' | 'adjacent_ab_cd';

export interface BuildRrToKoOptions {
  hasThirdPlace?: boolean;
  bestThirdPlaces?: number;
  format?: 'rr_to_ko' | 'knockout';
  knockoutTeams?: GroupDrawTeamInput[];
  crossPairMode?: RrToKoCrossPairMode;
}

export function getRoundPrefix(totalRounds: number, roundNumber: number): string {
  const remaining = totalRounds - roundNumber;
  if (remaining === 0) return 'CK';
  if (remaining === 1) return 'BK';
  if (remaining === 2) return 'TK';
  return `V${roundNumber}`;
}

export function getRoundNameVi(totalRounds: number, roundNumber: number): string {
  const remaining = totalRounds - roundNumber;
  if (remaining === 0) return 'Chung kết';
  if (remaining === 1) return 'Bán kết';
  if (remaining === 2) return 'Tứ kết';
  if (remaining === 3) return 'Vòng 1/8';
  return `Vòng ${roundNumber}`;
}

function getRankLabelVi(rank: number): string {
  if (rank === 1) return 'Nhất';
  if (rank === 2) return 'Nhì';
  if (rank === 3) return 'Hạng 3';
  return `Hạng ${rank}`;
}

/**
 * Build cross-seeded qualifier pairs so teams from the same group
 * are placed on opposite sides and cannot meet before the Final.
 */
function buildGroupQualifierSlots(
  groups: GroupDrawGroup[],
  advancePerGroup: number,
  bestThirdPlaces = 0,
  crossPairMode: RrToKoCrossPairMode = 'opposite_wings',
): { bracketSize: number; totalQualifiers: number; slots: QualifierSlotSpec[] } {
  const groupCount = groups.length;
  const totalQualifiers = groupCount * advancePerGroup + bestThirdPlaces;
  const bracketSize = nextPowerOfTwo(Math.max(2, totalQualifiers));

  // Special clean cross-bracket for standard 2-group Top 2 (4 teams -> BK1: 1A vs 2B, BK2: 1B vs 2A)
  if (groupCount === 2 && advancePerGroup === 2 && bestThirdPlaces === 0) {
    const gA = groups[0]!.code;
    const gB = groups[1]!.code;
    return {
      bracketSize: 4,
      totalQualifiers: 4,
      slots: [
        { seedPosition: 1, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gA}`, sourceGroupCode: gA, sourceRank: 1, isBye: false },
        { seedPosition: 2, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gB}`, sourceGroupCode: gB, sourceRank: 2, isBye: false },
        { seedPosition: 3, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gB}`, sourceGroupCode: gB, sourceRank: 1, isBye: false },
        { seedPosition: 4, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gA}`, sourceGroupCode: gA, sourceRank: 2, isBye: false },
      ],
    };
  }

  // 4-group Top 2 (8 teams)
  if (groupCount === 4 && advancePerGroup === 2 && bestThirdPlaces === 0) {
    const [gA, gB, gC, gD] = groups.map((g) => g.code) as [string, string, string, string];
    if (crossPairMode === 'adjacent_ab_cd') {
      // 5H Dawn Cup Team Battle rulebook:
      // TK1: 1A vs 2B, TK2: 1B vs 2A -> BK1: W(TK1) vs W(TK2)
      // TK3: 1C vs 2D, TK4: 1D vs 2C -> BK2: W(TK3) vs W(TK4)
      return {
        bracketSize: 8,
        totalQualifiers: 8,
        slots: [
          { seedPosition: 1, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gA}`, sourceGroupCode: gA, sourceRank: 1, isBye: false },
          { seedPosition: 2, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gB}`, sourceGroupCode: gB, sourceRank: 2, isBye: false },
          { seedPosition: 3, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gB}`, sourceGroupCode: gB, sourceRank: 1, isBye: false },
          { seedPosition: 4, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gA}`, sourceGroupCode: gA, sourceRank: 2, isBye: false },
          { seedPosition: 5, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gC}`, sourceGroupCode: gC, sourceRank: 1, isBye: false },
          { seedPosition: 6, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gD}`, sourceGroupCode: gD, sourceRank: 2, isBye: false },
          { seedPosition: 7, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gD}`, sourceGroupCode: gD, sourceRank: 1, isBye: false },
          { seedPosition: 8, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gC}`, sourceGroupCode: gC, sourceRank: 2, isBye: false },
        ],
      };
    }
    // Standard opposite wings: Left: 1A vs 2B, 1C vs 2D; Right: 1B vs 2A, 1D vs 2C
    return {
      bracketSize: 8,
      totalQualifiers: 8,
      slots: [
        { seedPosition: 1, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gA}`, sourceGroupCode: gA, sourceRank: 1, isBye: false },
        { seedPosition: 2, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gB}`, sourceGroupCode: gB, sourceRank: 2, isBye: false },
        { seedPosition: 3, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gC}`, sourceGroupCode: gC, sourceRank: 1, isBye: false },
        { seedPosition: 4, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gD}`, sourceGroupCode: gD, sourceRank: 2, isBye: false },
        { seedPosition: 5, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gB}`, sourceGroupCode: gB, sourceRank: 1, isBye: false },
        { seedPosition: 6, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gA}`, sourceGroupCode: gA, sourceRank: 2, isBye: false },
        { seedPosition: 7, teamId: null, teamName: null, sourceLabel: `Nhất Bảng ${gD}`, sourceGroupCode: gD, sourceRank: 1, isBye: false },
        { seedPosition: 8, teamId: null, teamName: null, sourceLabel: `Nhì Bảng ${gC}`, sourceGroupCode: gC, sourceRank: 2, isBye: false },
      ],
    };
  }

  // General case for arbitrary groupCount / advancePerGroup (supports BYEs)
  const orderedQualifiers: QualifierSlotSpec[] = [];
  for (let rank = 1; rank <= advancePerGroup; rank++) {
    const iterGroups = rank % 2 === 1 ? groups : [...groups].reverse();
    for (const g of iterGroups) {
      orderedQualifiers.push({
        seedPosition: orderedQualifiers.length + 1,
        teamId: null,
        teamName: null,
        sourceLabel: `${getRankLabelVi(rank)} Bảng ${g.code}`,
        sourceGroupCode: g.code,
        sourceRank: rank,
        isBye: false,
      });
    }
  }
  for (let b = 0; b < bestThirdPlaces; b++) {
    orderedQualifiers.push({
      seedPosition: orderedQualifiers.length + 1,
      teamId: null,
      teamName: null,
      sourceLabel: `Đội hạng 3 xuất sắc #${b + 1}`,
      sourceGroupCode: null,
      sourceRank: 3,
      isBye: false,
    });
  }

  const seedOrder = generateSeedOrder(bracketSize);
  const slots: QualifierSlotSpec[] = seedOrder.map((seedPos) => {
    const q = orderedQualifiers[seedPos - 1];
    if (q) return q;
    return {
      seedPosition: seedPos,
      teamId: null,
      teamName: null,
      sourceLabel: 'Miễn đấu (BYE)',
      sourceGroupCode: null,
      sourceRank: null,
      isBye: true,
    };
  });

  return { bracketSize, totalQualifiers, slots };
}

function buildKnockoutOnlySlots(teams: GroupDrawTeamInput[]): {
  bracketSize: number;
  totalQualifiers: number;
  slots: QualifierSlotSpec[];
} {
  const bracketSize = nextPowerOfTwo(Math.max(2, teams.length));
  const seedOrder = generateSeedOrder(bracketSize);
  const slots: QualifierSlotSpec[] = seedOrder.map((seedPos) => {
    const team = teams[seedPos - 1] ?? null;
    if (team) {
      return {
        seedPosition: seedPos,
        teamId: team.id,
        teamName: team.name,
        sourceLabel: team.name,
        sourceGroupCode: null,
        sourceRank: null,
        isBye: false,
      };
    }
    return {
      seedPosition: seedPos,
      teamId: null,
      teamName: null,
      sourceLabel: 'Miễn đấu (BYE)',
      sourceGroupCode: null,
      sourceRank: null,
      isBye: true,
    };
  });

  return { bracketSize, totalQualifiers: teams.length, slots };
}

export function buildRrToKoBracketSpec(
  groups: GroupDrawGroup[],
  advancePerGroup: number,
  options: BuildRrToKoOptions = {},
): RrToKoBracketSpec {
  const hasThirdPlace = options.hasThirdPlace ?? true;
  const format = options.format ?? 'rr_to_ko';

  const { bracketSize, totalQualifiers, slots } =
    format === 'knockout'
      ? buildKnockoutOnlySlots(options.knockoutTeams ?? [])
      : buildGroupQualifierSlots(
          groups,
          advancePerGroup,
          options.bestThirdPlaces ?? 0,
          options.crossPairMode ?? 'opposite_wings',
        );

  const totalRounds = Math.log2(bracketSize);
  const matchesByRound: ProBracketMatchSpec[][] = [];

  // Round 1
  const round1Count = bracketSize / 2;
  const round1Prefix = getRoundPrefix(totalRounds, 1);
  const round1Name = getRoundNameVi(totalRounds, 1);
  const round1Matches: ProBracketMatchSpec[] = [];

  for (let i = 0; i < round1Count; i++) {
    const slotA = slots[i * 2]!;
    const slotB = slots[i * 2 + 1]!;
    const isBye = slotA.isBye || slotB.isBye;
    const wing: BracketWing =
      totalRounds === 1 ? 'center' : i < round1Count / 2 ? 'left' : 'right';

    const autoAdvanceTeamId = isBye
      ? slotA.isBye
        ? slotB.teamId
        : slotA.teamId
      : null;

    round1Matches.push({
      matchCode: round1Prefix === 'CK' ? 'CK' : `${round1Prefix}${i + 1}`,
      roundNumber: 1,
      roundName: round1Name,
      bracketPosition: i + 1,
      bracketWing: wing,
      isBye,
      isThirdPlace: false,
      team1Id: slotA.teamId,
      team2Id: slotB.teamId,
      sourceLabelA: slotA.sourceLabel,
      sourceLabelB: slotB.sourceLabel,
      sourceGroupCodeA: slotA.sourceGroupCode,
      sourceRankA: slotA.sourceRank,
      sourceGroupCodeB: slotB.sourceGroupCode,
      sourceRankB: slotB.sourceRank,
      feederMatchCodeA: null,
      feederSlotA: null,
      feederMatchCodeB: null,
      feederSlotB: null,
      winnerNextMatchCode: null,
      winnerNextSlot: null,
      loserNextMatchCode: null,
      loserNextSlot: null,
      autoAdvanceTeamId,
    });
  }
  matchesByRound.push(round1Matches);

  // Subsequent rounds up to Final
  for (let r = 2; r <= totalRounds; r++) {
    const prevRound = matchesByRound[r - 2]!;
    const roundCount = prevRound.length / 2;
    const prefix = getRoundPrefix(totalRounds, r);
    const roundName = getRoundNameVi(totalRounds, r);
    const currentRound: ProBracketMatchSpec[] = [];

    for (let i = 0; i < roundCount; i++) {
      const feederA = prevRound[i * 2]!;
      const feederB = prevRound[i * 2 + 1]!;
      const matchCode = prefix === 'CK' ? 'CK' : `${prefix}${i + 1}`;
      const wing: BracketWing =
        r === totalRounds ? 'center' : i < roundCount / 2 ? 'left' : 'right';

      feederA.winnerNextMatchCode = matchCode;
      feederA.winnerNextSlot = 1;
      feederB.winnerNextMatchCode = matchCode;
      feederB.winnerNextSlot = 2;

      const sourceLabelA = feederA.isBye
        ? (feederA.team1Id ? feederA.sourceLabelA : feederA.sourceLabelB)
        : `Thắng ${feederA.matchCode}`;
      const sourceLabelB = feederB.isBye
        ? (feederB.team1Id ? feederB.sourceLabelA : feederB.sourceLabelB)
        : `Thắng ${feederB.matchCode}`;

      currentRound.push({
        matchCode,
        roundNumber: r,
        roundName,
        bracketPosition: i + 1,
        bracketWing: wing,
        isBye: false,
        isThirdPlace: false,
        team1Id: feederA.autoAdvanceTeamId,
        team2Id: feederB.autoAdvanceTeamId,
        sourceLabelA,
        sourceLabelB,
        sourceGroupCodeA: feederA.isBye ? (feederA.team1Id ? feederA.sourceGroupCodeA : feederA.sourceGroupCodeB) : null,
        sourceRankA: feederA.isBye ? (feederA.team1Id ? feederA.sourceRankA : feederA.sourceRankB) : null,
        sourceGroupCodeB: feederB.isBye ? (feederB.team1Id ? feederB.sourceGroupCodeA : feederB.sourceGroupCodeB) : null,
        sourceRankB: feederB.isBye ? (feederB.team1Id ? feederB.sourceRankA : feederB.sourceRankB) : null,
        feederMatchCodeA: feederA.matchCode,
        feederSlotA: 'winner',
        feederMatchCodeB: feederB.matchCode,
        feederSlotB: 'winner',
        winnerNextMatchCode: null,
        winnerNextSlot: null,
        loserNextMatchCode: null,
        loserNextSlot: null,
        autoAdvanceTeamId: null,
      });
    }
    matchesByRound.push(currentRound);
  }

  const allMatches = matchesByRound.flat();

  // Optional 3rd Place match fed by Semi-final losers
  if (hasThirdPlace && totalRounds >= 2) {
    const semiFinals = matchesByRound[totalRounds - 2]!;
    if (semiFinals.length === 2) {
      const sf1 = semiFinals[0]!;
      const sf2 = semiFinals[1]!;
      sf1.loserNextMatchCode = 'H3';
      sf1.loserNextSlot = 1;
      sf2.loserNextMatchCode = 'H3';
      sf2.loserNextSlot = 2;

      allMatches.push({
        matchCode: 'H3',
        roundNumber: totalRounds,
        roundName: 'Tranh Hạng 3',
        bracketPosition: 2,
        bracketWing: 'center',
        isBye: false,
        isThirdPlace: true,
        team1Id: null,
        team2Id: null,
        sourceLabelA: `Thua ${sf1.matchCode}`,
        sourceLabelB: `Thua ${sf2.matchCode}`,
        sourceGroupCodeA: null,
        sourceRankA: null,
        sourceGroupCodeB: null,
        sourceRankB: null,
        feederMatchCodeA: sf1.matchCode,
        feederSlotA: 'loser',
        feederMatchCodeB: sf2.matchCode,
        feederSlotB: 'loser',
        winnerNextMatchCode: null,
        winnerNextSlot: null,
        loserNextMatchCode: null,
        loserNextSlot: null,
        autoAdvanceTeamId: null,
      });
    }
  }

  return {
    totalQualifiers,
    bracketSize,
    totalRounds,
    hasThirdPlace: hasThirdPlace && totalRounds >= 2,
    matches: allMatches,
  };
}

export interface KnockoutSafetyCheckMatch {
  id: string;
  matchCode: string;
  status: string;
  winnerId: string | null;
  winnerNextMatchCode: string | null;
  loserNextMatchCode: string | null;
}

export interface KnockoutEditSafetyResult {
  requiresDirectorOverride: boolean;
  impactedMatchCodes: string[];
  reasonRequired: boolean;
}

export function checkKnockoutEditSafety(
  matches: KnockoutSafetyCheckMatch[],
  matchId: string,
  newWinnerTeamId: string | null,
): KnockoutEditSafetyResult {
  const target = matches.find((m) => m.id === matchId);
  if (!target || !target.winnerId || !newWinnerTeamId || target.winnerId === newWinnerTeamId) {
    return {
      requiresDirectorOverride: false,
      impactedMatchCodes: [],
      reasonRequired: false,
    };
  }

  const impacted: string[] = [];
  const checkDownstream = (code: string | null) => {
    if (!code) return;
    const nextMatch = matches.find((m) => m.matchCode === code);
    if (!nextMatch) return;
    if (
      nextMatch.status === 'in_progress' ||
      nextMatch.status === 'completed' ||
      nextMatch.status === 'walkover'
    ) {
      impacted.push(nextMatch.matchCode);
    }
  };

  checkDownstream(target.winnerNextMatchCode);
  checkDownstream(target.loserNextMatchCode);

  return {
    requiresDirectorOverride: impacted.length > 0,
    impactedMatchCodes: impacted,
    reasonRequired: impacted.length > 0,
  };
}
