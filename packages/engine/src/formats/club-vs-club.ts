// ============================================================================
// PickGo Club vs Club + 75-Point Rally Team Battle (`club_vs_club_battle`)
// ============================================================================
// - Part 1 (31 matches = 31 pts): 3 MD + 3 WD + 3 XD + 2 MS, cross-matched
//   (9 + 9 + 9 + 4 = 31), each to 11 (win by 1), max 2 categories per player.
// - Part 2 (Team Battle Rally 75 = +5 bonus pts): 6-category rotation
//   (MD -> XD1 -> XD2 -> WD -> MS -> WS), cumulative points, 5 pts per turn.
// - Total: 36 points (31 + 5).
// ============================================================================

export type ClubBattlePart1Category = 'MD' | 'WD' | 'XD' | 'MS';

export type ClubBattleRelayCode = 'MD' | 'XD1' | 'XD2' | 'WD' | 'MS' | 'WS';

export type ClubBattleTurnRule = 'fixed_milestone' | 'delta_per_turn';

export type ClubBattleTiebreakOnDraw =
  | 'part1_point_diff'
  | 'extra_rally_11'
  | 'shared_draw';

export type ClubBattleTiebreak18 = ClubBattleTiebreakOnDraw;

export type ClubBattleSide = 'a' | 'b';

export const CLUB_BATTLE_PART1_SLOT_KEYS = [
  'MD1',
  'MD2',
  'MD3',
  'WD1',
  'WD2',
  'WD3',
  'XD1',
  'XD2',
  'XD3',
  'MS1',
  'MS2',
] as const;

export type ClubBattleSlotKey = (typeof CLUB_BATTLE_PART1_SLOT_KEYS)[number];

export const CLUB_BATTLE_SLOT_META: Record<
  ClubBattleSlotKey,
  {
    category: ClubBattlePart1Category;
    label: string;
    shortLabel: string;
    teamSize: 1 | 2;
    requiredMales: number;
    requiredFemales: number;
  }
> = {
  MD1: {
    category: 'MD',
    label: 'Đôi nam 1',
    shortLabel: 'ĐN 1',
    teamSize: 2,
    requiredMales: 2,
    requiredFemales: 0,
  },
  MD2: {
    category: 'MD',
    label: 'Đôi nam 2',
    shortLabel: 'ĐN 2',
    teamSize: 2,
    requiredMales: 2,
    requiredFemales: 0,
  },
  MD3: {
    category: 'MD',
    label: 'Đôi nam 3',
    shortLabel: 'ĐN 3',
    teamSize: 2,
    requiredMales: 2,
    requiredFemales: 0,
  },
  WD1: {
    category: 'WD',
    label: 'Đôi nữ 1',
    shortLabel: 'ĐNữ 1',
    teamSize: 2,
    requiredMales: 0,
    requiredFemales: 2,
  },
  WD2: {
    category: 'WD',
    label: 'Đôi nữ 2',
    shortLabel: 'ĐNữ 2',
    teamSize: 2,
    requiredMales: 0,
    requiredFemales: 2,
  },
  WD3: {
    category: 'WD',
    label: 'Đôi nữ 3',
    shortLabel: 'ĐNữ 3',
    teamSize: 2,
    requiredMales: 0,
    requiredFemales: 2,
  },
  XD1: {
    category: 'XD',
    label: 'Đôi nam nữ 1',
    shortLabel: 'NN 1',
    teamSize: 2,
    requiredMales: 1,
    requiredFemales: 1,
  },
  XD2: {
    category: 'XD',
    label: 'Đôi nam nữ 2',
    shortLabel: 'NN 2',
    teamSize: 2,
    requiredMales: 1,
    requiredFemales: 1,
  },
  XD3: {
    category: 'XD',
    label: 'Đôi nam nữ 3',
    shortLabel: 'NN 3',
    teamSize: 2,
    requiredMales: 1,
    requiredFemales: 1,
  },
  MS1: {
    category: 'MS',
    label: 'Đơn nam 1',
    shortLabel: 'Đơn 1',
    teamSize: 1,
    requiredMales: 1,
    requiredFemales: 0,
  },
  MS2: {
    category: 'MS',
    label: 'Đơn nam 2',
    shortLabel: 'Đơn 2',
    teamSize: 1,
    requiredMales: 1,
    requiredFemales: 0,
  },
};

export const CLUB_BATTLE_RELAY_LABELS: Record<ClubBattleRelayCode, string> = {
  MD: 'Đôi nam',
  XD1: 'Đôi nam nữ 1',
  XD2: 'Đôi nam nữ 2',
  WD: 'Đôi nữ',
  MS: 'Đơn nam',
  WS: 'Đơn nữ',
};

export interface ClubVsClubBattleConfig {
  enabled: true;
  format_preset: 'club_vs_club_battle';
  part1_slots: {
    MD: number;
    WD: number;
    XD: number;
    MS: number;
  };
  max_categories_per_player: number;
  part1_target_score: number;
  part1_win_by_two: boolean;
  part2_team_battle: {
    turn_rule: ClubBattleTurnRule;
    target_score: number;
    points_per_turn: number;
    bonus_points: number;
    scoring_mode: 'rally';
    rotation: ClubBattleRelayCode[];
    tiebreak_on_draw: ClubBattleTiebreakOnDraw;
  };
  tiebreak_18_18: ClubBattleTiebreakOnDraw;
}

export const DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG: ClubVsClubBattleConfig = {
  enabled: true,
  format_preset: 'club_vs_club_battle',
  part1_slots: {
    MD: 3,
    WD: 3,
    XD: 3,
    MS: 2,
  },
  max_categories_per_player: 2,
  part1_target_score: 11,
  part1_win_by_two: false,
  part2_team_battle: {
    turn_rule: 'fixed_milestone',
    target_score: 75,
    points_per_turn: 5,
    bonus_points: 5,
    scoring_mode: 'rally',
    rotation: ['MD', 'XD1', 'XD2', 'WD', 'MS', 'WS'],
    tiebreak_on_draw: 'part1_point_diff',
  },
  tiebreak_18_18: 'part1_point_diff',
};

const VALID_RELAY_CODES = new Set<ClubBattleRelayCode>([
  'MD',
  'XD1',
  'XD2',
  'WD',
  'MS',
  'WS',
]);

export function isClubVsClubBattleConfig(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as { enabled?: unknown; format_preset?: unknown };
  return obj.enabled === true && obj.format_preset === 'club_vs_club_battle';
}

export function parseClubVsClubBattleConfig(raw: unknown): ClubVsClubBattleConfig | null {
  if (!isClubVsClubBattleConfig(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const p1 =
    obj.part1_slots && typeof obj.part1_slots === 'object'
      ? (obj.part1_slots as Record<string, unknown>)
      : {};
  const p2 =
    obj.part2_team_battle && typeof obj.part2_team_battle === 'object'
      ? (obj.part2_team_battle as Record<string, unknown>)
      : {};

  const rotationRaw = Array.isArray(p2.rotation) ? p2.rotation : [];
  const rotation = rotationRaw.filter(
    (code): code is ClubBattleRelayCode =>
      typeof code === 'string' && VALID_RELAY_CODES.has(code as ClubBattleRelayCode),
  );

  const clampInt = (val: unknown, fallback: number, min: number, max: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
  };

  const turnRule: ClubBattleTurnRule =
    p2.turn_rule === 'delta_per_turn' ? 'delta_per_turn' : 'fixed_milestone';
  const rawTiebreak = p2.tiebreak_on_draw ?? obj.tiebreak_18_18;
  const tiebreakOnDraw: ClubBattleTiebreakOnDraw =
    rawTiebreak === 'extra_rally_11'
      ? 'extra_rally_11'
      : rawTiebreak === 'shared_draw'
        ? 'shared_draw'
        : 'part1_point_diff';

  return {
    enabled: true,
    format_preset: 'club_vs_club_battle',
    part1_slots: {
      MD: clampInt(p1.MD, 3, 1, 6),
      WD: clampInt(p1.WD, 3, 1, 6),
      XD: clampInt(p1.XD, 3, 1, 6),
      MS: clampInt(p1.MS, 2, 1, 6),
    },
    max_categories_per_player: clampInt(obj.max_categories_per_player, 2, 1, 4),
    part1_target_score: clampInt(obj.part1_target_score, 11, 7, 21),
    part1_win_by_two: typeof obj.part1_win_by_two === 'boolean' ? obj.part1_win_by_two : false,
    part2_team_battle: {
      turn_rule: turnRule,
      target_score: clampInt(p2.target_score, 75, 20, 100),
      points_per_turn: clampInt(p2.points_per_turn, 5, 1, 25),
      bonus_points: clampInt(p2.bonus_points, 5, 1, 20),
      scoring_mode: 'rally',
      rotation:
        rotation.length > 0
          ? rotation
          : [...DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG.part2_team_battle.rotation],
      tiebreak_on_draw: tiebreakOnDraw,
    },
    tiebreak_18_18: tiebreakOnDraw,
  };
}

export interface ClubBattleRosterPlayer {
  playerId: string;
  name?: string;
  gender: 'male' | 'female' | 'other' | null | undefined;
}

export type ClubBattleLineupSlots = Partial<Record<ClubBattleSlotKey, string[]>>;

export interface ClubBattleLineupValidationResult {
  valid: boolean;
  code?:
    | 'ROSTER_EMPTY'
    | 'SLOT_INCOMPLETE'
    | 'INVALID_PLAYER'
    | 'SELF_PAIRING'
    | 'GENDER_MISMATCH'
    | 'DUPLICATE_PAIR'
    | 'MAX_CATEGORIES_EXCEEDED';
  error?: string;
  categoriesByPlayer: Record<string, ClubBattlePart1Category[]>;
  categoryCountByPlayer: Record<string, number>;
}

/**
 * Counts which distinct Part 1 categories (`MD`, `WD`, `XD`, `MS`) each player belongs to.
 */
export function computeClubBattlePlayerCategoryMap(
  slots: ClubBattleLineupSlots,
): {
  categoriesByPlayer: Record<string, ClubBattlePart1Category[]>;
  categoryCountByPlayer: Record<string, number>;
} {
  const catSets = new Map<string, Set<ClubBattlePart1Category>>();

  for (const key of CLUB_BATTLE_PART1_SLOT_KEYS) {
    const meta = CLUB_BATTLE_SLOT_META[key];
    const assigned = slots[key] ?? [];
    for (const pid of assigned) {
      if (!pid) continue;
      let set = catSets.get(pid);
      if (!set) {
        set = new Set<ClubBattlePart1Category>();
        catSets.set(pid, set);
      }
      set.add(meta.category);
    }
  }

  const categoriesByPlayer: Record<string, ClubBattlePart1Category[]> = {};
  const categoryCountByPlayer: Record<string, number> = {};
  for (const [pid, set] of catSets.entries()) {
    const arr = Array.from(set);
    categoriesByPlayer[pid] = arr;
    categoryCountByPlayer[pid] = arr.length;
  }

  return { categoriesByPlayer, categoryCountByPlayer };
}

/**
 * Validates the 11-slot Club vs Club Part 1 lineup against gender requirements,
 * pair uniqueness within each category, and max categories per player (default 2).
 */
export function validateClubBattleLineup(
  roster: readonly ClubBattleRosterPlayer[],
  slots: ClubBattleLineupSlots,
  maxCategoriesPerPlayer = 2,
): ClubBattleLineupValidationResult {
  const { categoriesByPlayer, categoryCountByPlayer } =
    computeClubBattlePlayerCategoryMap(slots);

  if (roster.length === 0) {
    return {
      valid: false,
      code: 'ROSTER_EMPTY',
      error: 'Danh sách VĐV CLB đang trống.',
      categoriesByPlayer,
      categoryCountByPlayer,
    };
  }

  const byId = new Map(roster.map((p) => [p.playerId, p]));
  const seenPairsByCat = new Map<ClubBattlePart1Category, Set<string>>();

  for (const slotKey of CLUB_BATTLE_PART1_SLOT_KEYS) {
    const meta = CLUB_BATTLE_SLOT_META[slotKey];
    const playerIds = (slots[slotKey] ?? []).filter(Boolean);

    if (playerIds.length !== meta.teamSize) {
      return {
        valid: false,
        code: 'SLOT_INCOMPLETE',
        error: `Suất ${meta.label} (${slotKey}) cần đủ ${meta.teamSize} VĐV.`,
        categoriesByPlayer,
        categoryCountByPlayer,
      };
    }

    if (meta.teamSize === 2 && playerIds[0] === playerIds[1]) {
      return {
        valid: false,
        code: 'SELF_PAIRING',
        error: `Suất ${meta.label} không thể chọn trùng 1 VĐV cho cả 2 vị trí.`,
        categoriesByPlayer,
        categoryCountByPlayer,
      };
    }

    let males = 0;
    let females = 0;
    for (const pid of playerIds) {
      const player = byId.get(pid);
      if (!player) {
        return {
          valid: false,
          code: 'INVALID_PLAYER',
          error: `VĐV trong suất ${meta.label} không thuộc danh sách CLB.`,
          categoriesByPlayer,
          categoryCountByPlayer,
        };
      }
      if (player.gender === 'male') males++;
      else if (player.gender === 'female') females++;
    }

    if (males !== meta.requiredMales || females !== meta.requiredFemales) {
      return {
        valid: false,
        code: 'GENDER_MISMATCH',
        error: `Suất ${meta.label} yêu cầu đúng ${meta.requiredMales} Nam – ${meta.requiredFemales} Nữ.`,
        categoriesByPlayer,
        categoryCountByPlayer,
      };
    }

    const pairKey = [...playerIds].sort().join(':');
    let pairSet = seenPairsByCat.get(meta.category);
    if (!pairSet) {
      pairSet = new Set<string>();
      seenPairsByCat.set(meta.category, pairSet);
    }
    if (pairSet.has(pairKey)) {
      return {
        valid: false,
        code: 'DUPLICATE_PAIR',
        error: `Trùng cặp / VĐV trong cùng nội dung ${meta.category}.`,
        categoriesByPlayer,
        categoryCountByPlayer,
      };
    }
    pairSet.add(pairKey);
  }

  const maxAllowed = Math.max(1, Math.floor(maxCategoriesPerPlayer));
  for (const [pid, count] of Object.entries(categoryCountByPlayer)) {
    if (count > maxAllowed) {
      const playerName = byId.get(pid)?.name ?? pid;
      return {
        valid: false,
        code: 'MAX_CATEGORIES_EXCEEDED',
        error: `VĐV ${playerName} đã đăng ký ${count} nội dung (tối đa ${maxAllowed} nội dung ở Phần 1).`,
        categoriesByPlayer,
        categoryCountByPlayer,
      };
    }
  }

  return {
    valid: true,
    categoriesByPlayer,
    categoryCountByPlayer,
  };
}

export interface ClubBattleCrossMatchSpec {
  slotOrder: number;
  subCode: string;
  subLabel: string;
  category: ClubBattlePart1Category;
  categoryType: 'mens_doubles' | 'womens_doubles' | 'mixed_doubles' | 'mens_singles';
  teamASlotKey: ClubBattleSlotKey;
  teamBSlotKey: ClubBattleSlotKey;
  teamAPlayerIds: string[];
  teamBPlayerIds: string[];
}

const CATEGORY_TO_CATEGORY_TYPE: Record<
  ClubBattlePart1Category,
  ClubBattleCrossMatchSpec['categoryType']
> = {
  MD: 'mens_doubles',
  WD: 'womens_doubles',
  XD: 'mixed_doubles',
  MS: 'mens_singles',
};

/**
 * Generates the 31 Part 1 cross-matches (9 MD + 9 WD + 9 XD + 4 MS) and orders
 * them greedily to minimize back-to-back fatigue for individual players.
 */
export function generateClubBattleCrossMatches(
  teamASlots: ClubBattleLineupSlots,
  teamBSlots: ClubBattleLineupSlots,
): ClubBattleCrossMatchSpec[] {
  const categorySpecs: Array<{
    cat: ClubBattlePart1Category;
    aKeys: ClubBattleSlotKey[];
    bKeys: ClubBattleSlotKey[];
  }> = [
    { cat: 'MD', aKeys: ['MD1', 'MD2', 'MD3'], bKeys: ['MD1', 'MD2', 'MD3'] },
    { cat: 'WD', aKeys: ['WD1', 'WD2', 'WD3'], bKeys: ['WD1', 'WD2', 'WD3'] },
    { cat: 'XD', aKeys: ['XD1', 'XD2', 'XD3'], bKeys: ['XD1', 'XD2', 'XD3'] },
    { cat: 'MS', aKeys: ['MS1', 'MS2'], bKeys: ['MS1', 'MS2'] },
  ];

  const pool: Omit<ClubBattleCrossMatchSpec, 'slotOrder'>[] = [];
  for (const spec of categorySpecs) {
    for (const aKey of spec.aKeys) {
      for (const bKey of spec.bKeys) {
        const aPids = (teamASlots[aKey] ?? []).filter(Boolean);
        const bPids = (teamBSlots[bKey] ?? []).filter(Boolean);
        pool.push({
          subCode: `${spec.cat}_${aKey.slice(-1)}v${bKey.slice(-1)}`,
          subLabel: `${CLUB_BATTLE_SLOT_META[aKey].label} vs ${CLUB_BATTLE_SLOT_META[bKey].label}`,
          category: spec.cat,
          categoryType: CATEGORY_TO_CATEGORY_TYPE[spec.cat],
          teamASlotKey: aKey,
          teamBSlotKey: bKey,
          teamAPlayerIds: aPids,
          teamBPlayerIds: bPids,
        });
      }
    }
  }

  const ordered: ClubBattleCrossMatchSpec[] = [];
  const remaining = [...pool];
  let prev1Players = new Set<string>();
  let prev2Players = new Set<string>();
  let prevCategory: ClubBattlePart1Category | null = null;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestPenalty = Number.POSITIVE_INFINITY;

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i]!;
      const players = [...cand.teamAPlayerIds, ...cand.teamBPlayerIds];
      let penalty = 0;
      for (const pid of players) {
        if (prev1Players.has(pid)) penalty += 100;
        if (prev2Players.has(pid)) penalty += 20;
      }
      if (cand.category === prevCategory) penalty += 6;
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestIdx = i;
      }
    }

    const chosen = remaining.splice(bestIdx, 1)[0]!;
    ordered.push({
      ...chosen,
      slotOrder: ordered.length + 1,
    });
    prev2Players = prev1Players;
    prev1Players = new Set([...chosen.teamAPlayerIds, ...chosen.teamBPlayerIds]);
    prevCategory = chosen.category;
  }

  return ordered;
}

export interface ClubBattleRelayTurnRecord {
  turnNumber: number;
  code: ClubBattleRelayCode;
  label: string;
  startA: number;
  startB: number;
  endA: number;
  endB: number;
  winnerSide: ClubBattleSide;
}

export interface ClubBattleRelayStateEvaluation {
  turnRule: ClubBattleTurnRule;
  scoreA: number;
  scoreB: number;
  targetScore: number;
  pointsPerTurn: number;
  currentMilestone: number;
  turnNumber: number;
  rotationIndex: number;
  currentCode: ClubBattleRelayCode;
  currentLabel: string;
  nextCode: ClubBattleRelayCode;
  nextLabel: string;
  turnBaseA: number;
  turnBaseB: number;
  turnPointsA: number;
  turnPointsB: number;
  turnEnded: boolean;
  isMatchComplete: boolean;
  winnerSide: ClubBattleSide | null;
  completedTurns: ClubBattleRelayTurnRecord[];
}

export interface ClubBattleRelayConfigInput {
  part2_team_battle: {
    turn_rule?: ClubBattleTurnRule;
    target_score: number;
    points_per_turn: number;
    bonus_points?: number;
    scoring_mode?: 'rally';
    rotation: ClubBattleRelayCode[];
    tiebreak_on_draw?: ClubBattleTiebreakOnDraw;
  };
}

/**
 * Evaluates cumulative Rally Team Battle state across rotating turns
 * (`MD -> XD1 -> XD2 -> WD -> MS -> WS`) under either:
 * - `fixed_milestone`: fixed milestones `(completedTurns + 1) * points_per_turn` (5, 10, 15...)
 * - `delta_per_turn`: first side to score `+points_per_turn` from turn start `(turnStartA, turnStartB)`
 */
export function evaluateTeamBattleRelayState(
  scoreA: number,
  scoreB: number,
  turnHistory: readonly ClubBattleRelayTurnRecord[] = [],
  config: ClubBattleRelayConfigInput = DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
): ClubBattleRelayStateEvaluation {
  const sA = Math.max(0, Math.floor(scoreA));
  const sB = Math.max(0, Math.floor(scoreB));
  const turnRule: ClubBattleTurnRule =
    config.part2_team_battle.turn_rule === 'delta_per_turn'
      ? 'delta_per_turn'
      : 'fixed_milestone';
  const targetScore = Math.max(1, config.part2_team_battle.target_score || 75);
  const pointsPerTurn = Math.max(1, config.part2_team_battle.points_per_turn || 5);
  const rotation =
    config.part2_team_battle.rotation.length > 0
      ? config.part2_team_battle.rotation
      : DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG.part2_team_battle.rotation;

  const isMatchComplete = sA >= targetScore || sB >= targetScore;
  const winnerSide: ClubBattleSide | null =
    isMatchComplete && sA !== sB ? (sA > sB ? 'a' : 'b') : null;

  const validTurns = turnHistory.filter(
    (t) => t.endA <= sA && t.endB <= sB && t.endA >= t.startA && t.endB >= t.startB,
  );

  let turnNumber: number;
  let turnBaseA: number;
  let turnBaseB: number;
  let currentMilestone: number;

  if (validTurns.length > 0) {
    const last = validTurns[validTurns.length - 1]!;
    turnBaseA = last.endA;
    turnBaseB = last.endB;
    turnNumber = isMatchComplete ? validTurns.length : validTurns.length + 1;
    currentMilestone =
      turnRule === 'fixed_milestone'
        ? Math.min(targetScore, (validTurns.length + (isMatchComplete ? 0 : 1)) * pointsPerTurn)
        : Math.min(targetScore, Math.max(turnBaseA, turnBaseB) + pointsPerTurn);
  } else if (Math.max(sA, sB) >= pointsPerTurn) {
    // Fallback deterministic estimate when turnHistory was not recorded yet
    const milestoneIndex =
      isMatchComplete
        ? Math.max(0, Math.ceil(Math.max(sA, sB) / pointsPerTurn) - 1)
        : Math.floor(Math.max(sA, sB) / pointsPerTurn);
    turnNumber = milestoneIndex + 1;
    const baseEst = milestoneIndex * pointsPerTurn;
    turnBaseA = Math.min(sA, baseEst);
    turnBaseB = Math.min(sB, baseEst);
    currentMilestone =
      turnRule === 'fixed_milestone'
        ? Math.min(targetScore, turnNumber * pointsPerTurn)
        : Math.min(targetScore, Math.max(turnBaseA, turnBaseB) + pointsPerTurn);
  } else {
    turnNumber = 1;
    turnBaseA = 0;
    turnBaseB = 0;
    currentMilestone = Math.min(targetScore, pointsPerTurn);
  }

  const rotationIndex = (turnNumber - 1) % rotation.length;
  const nextRotationIndex = turnNumber % rotation.length;
  const currentCode = rotation[rotationIndex]!;
  const nextCode = rotation[nextRotationIndex]!;
  const turnPointsA = Math.max(0, sA - turnBaseA);
  const turnPointsB = Math.max(0, sB - turnBaseB);

  const turnEnded =
    isMatchComplete ||
    (turnRule === 'fixed_milestone'
      ? sA >= currentMilestone || sB >= currentMilestone
      : turnPointsA >= pointsPerTurn || turnPointsB >= pointsPerTurn);

  return {
    turnRule,
    scoreA: sA,
    scoreB: sB,
    targetScore,
    pointsPerTurn,
    currentMilestone,
    turnNumber,
    rotationIndex,
    currentCode,
    currentLabel: CLUB_BATTLE_RELAY_LABELS[currentCode],
    nextCode,
    nextLabel: CLUB_BATTLE_RELAY_LABELS[nextCode],
    turnBaseA,
    turnBaseB,
    turnPointsA,
    turnPointsB,
    turnEnded,
    isMatchComplete,
    winnerSide,
    completedTurns: validTurns,
  };
}

/**
 * Updates turnHistory when scoring forward (`+1`) or rolling back (`-1` Undo)
 * during a live Rally Team Battle match under `fixed_milestone` or `delta_per_turn`.
 */
export function advanceRelayTurnHistory(
  prevHistory: readonly ClubBattleRelayTurnRecord[],
  nextScoreA: number,
  nextScoreB: number,
  config: ClubBattleRelayConfigInput = DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
): {
  nextHistory: ClubBattleRelayTurnRecord[];
  justCompletedTurn: ClubBattleRelayTurnRecord | null;
  evaluation: ClubBattleRelayStateEvaluation;
} {
  const sA = Math.max(0, Math.floor(nextScoreA));
  const sB = Math.max(0, Math.floor(nextScoreB));
  const turnRule: ClubBattleTurnRule =
    config.part2_team_battle.turn_rule === 'delta_per_turn'
      ? 'delta_per_turn'
      : 'fixed_milestone';
  const targetScore = Math.max(1, config.part2_team_battle.target_score || 75);
  const pointsPerTurn = Math.max(1, config.part2_team_battle.points_per_turn || 5);
  const rotation =
    config.part2_team_battle.rotation.length > 0
      ? config.part2_team_battle.rotation
      : DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG.part2_team_battle.rotation;

  // Roll back any completed turn whose end score is strictly above the reverted score
  const trimmed = prevHistory.filter(
    (t) => t.endA <= sA && t.endB <= sB && !(sA === t.startA && sB === t.startB),
  );

  const matchEnded = sA >= targetScore || sB >= targetScore;
  let justCompletedTurn: ClubBattleRelayTurnRecord | null = null;
  const nextHistory = [...trimmed];

  if (!matchEnded) {
    if (turnRule === 'fixed_milestone') {
      let guard = 0;
      while (guard < 60) {
        guard++;
        const last = nextHistory[nextHistory.length - 1];
        const baseA = last ? last.endA : 0;
        const baseB = last ? last.endB : 0;
        const milestone = Math.min(targetScore, (nextHistory.length + 1) * pointsPerTurn);
        if (milestone >= targetScore) break;
        if (sA < milestone && sB < milestone) break;

        const turnNumber = nextHistory.length + 1;
        const code = rotation[(turnNumber - 1) % rotation.length]!;
        const endA = Math.min(sA, Math.max(baseA, sA >= milestone ? milestone : sA));
        const endB = Math.min(sB, Math.max(baseB, sB >= milestone ? milestone : sB));
        justCompletedTurn = {
          turnNumber,
          code,
          label: CLUB_BATTLE_RELAY_LABELS[code],
          startA: baseA,
          startB: baseB,
          endA: Math.max(endA, sA >= milestone && sB < milestone ? endA : endA),
          endB: Math.max(endB, sB >= milestone && sA < milestone ? endB : endB),
          winnerSide: sA >= milestone && (sB < milestone || sA >= sB) ? 'a' : 'b',
        };
        nextHistory.push(justCompletedTurn);
      }
    } else {
      const last = nextHistory[nextHistory.length - 1];
      const baseA = last ? last.endA : 0;
      const baseB = last ? last.endB : 0;
      const turnPtsA = Math.max(0, sA - baseA);
      const turnPtsB = Math.max(0, sB - baseB);
      if (turnPtsA >= pointsPerTurn || turnPtsB >= pointsPerTurn) {
        const turnNumber = nextHistory.length + 1;
        const code = rotation[(turnNumber - 1) % rotation.length]!;
        justCompletedTurn = {
          turnNumber,
          code,
          label: CLUB_BATTLE_RELAY_LABELS[code],
          startA: baseA,
          startB: baseB,
          endA: sA,
          endB: sB,
          winnerSide: turnPtsA >= pointsPerTurn ? 'a' : 'b',
        };
        nextHistory.push(justCompletedTurn);
      }
    }
  }

  return {
    nextHistory,
    justCompletedTurn,
    evaluation: evaluateTeamBattleRelayState(sA, sB, nextHistory, config),
  };
}

export interface ClubBattleSubMatchSummaryInput {
  sub_code: string;
  status: string;
  score_a: number;
  score_b: number;
  winner_side: ClubBattleSide | null;
}

export interface ClubVsClubMatchSummary {
  part1Played: number;
  part1Total: number;
  part1WinsA: number;
  part1WinsB: number;
  part1PointDiffA: number;
  part1PointDiffB: number;
  part2Played: boolean;
  part2WinnerSide: ClubBattleSide | null;
  part2ScoreA: number;
  part2ScoreB: number;
  part2BonusA: number;
  part2BonusB: number;
  totalPointsA: number;
  totalPointsB: number;
  maxTotalPoints: number;
  winnerSide: ClubBattleSide | null;
  isTied18_18: boolean;
  resolvedByTiebreak: boolean;
  resolutionNote: string | null;
}

const FINISHED_STATUSES = new Set(['confirmed', 'walkover']);

/**
 * Computes the overall 36-point scorecard (31 Part 1 matches + 5 bonus pts for 75-pt Team Battle).
 */
export function computeClubVsClubSummary(
  part1SubMatches: readonly ClubBattleSubMatchSummaryInput[],
  teamBattleSubMatch: ClubBattleSubMatchSummaryInput | null | undefined,
  config: ClubVsClubBattleConfig = DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
): ClubVsClubMatchSummary {
  const part1Total =
    config.part1_slots.MD * config.part1_slots.MD +
    config.part1_slots.WD * config.part1_slots.WD +
    config.part1_slots.XD * config.part1_slots.XD +
    config.part1_slots.MS * config.part1_slots.MS;
  const bonusPoints = config.part2_team_battle.bonus_points;

  let part1Played = 0;
  let part1WinsA = 0;
  let part1WinsB = 0;
  let part1PointDiffA = 0;
  let part1PointDiffB = 0;

  for (const sm of part1SubMatches) {
    if (!FINISHED_STATUSES.has(sm.status)) continue;
    part1Played++;
    if (sm.winner_side === 'a') part1WinsA++;
    else if (sm.winner_side === 'b') part1WinsB++;
    const diff = (sm.score_a ?? 0) - (sm.score_b ?? 0);
    part1PointDiffA += diff;
    part1PointDiffB -= diff;
  }

  const part2Played = Boolean(
    teamBattleSubMatch && FINISHED_STATUSES.has(teamBattleSubMatch.status),
  );
  const part2ScoreA = teamBattleSubMatch?.score_a ?? 0;
  const part2ScoreB = teamBattleSubMatch?.score_b ?? 0;
  const part2WinnerSide = part2Played ? teamBattleSubMatch?.winner_side ?? null : null;
  const part2BonusA = part2WinnerSide === 'a' ? bonusPoints : 0;
  const part2BonusB = part2WinnerSide === 'b' ? bonusPoints : 0;

  const totalPointsA = part1WinsA + part2BonusA;
  const totalPointsB = part1WinsB + part2BonusB;
  const maxTotalPoints = part1Total + bonusPoints;

  let winnerSide: ClubBattleSide | null = null;
  let isTied18_18 = false;
  let resolvedByTiebreak = false;
  let resolutionNote: string | null = null;

  const allCompleted = part1Played >= part1Total && part2Played;
  const halfMax = maxTotalPoints / 2;

  if (totalPointsA > totalPointsB) {
    if (allCompleted || totalPointsA > halfMax) {
      winnerSide = 'a';
    }
  } else if (totalPointsB > totalPointsA) {
    if (allCompleted || totalPointsB > halfMax) {
      winnerSide = 'b';
    }
  } else if (allCompleted && totalPointsA === totalPointsB) {
    isTied18_18 = true;
    const tiebreakMode = config.part2_team_battle.tiebreak_on_draw ?? config.tiebreak_18_18;
    if (tiebreakMode === 'part1_point_diff') {
      if (part1PointDiffA > part1PointDiffB) {
        winnerSide = 'a';
        resolvedByTiebreak = true;
        resolutionNote = `Hòa ${totalPointsA}–${totalPointsB}: Phân định bằng hiệu số điểm Phần 1 (${part1PointDiffA > 0 ? `+${part1PointDiffA}` : part1PointDiffA} vs ${part1PointDiffB > 0 ? `+${part1PointDiffB}` : part1PointDiffB}).`;
      } else if (part1PointDiffB > part1PointDiffA) {
        winnerSide = 'b';
        resolvedByTiebreak = true;
        resolutionNote = `Hòa ${totalPointsA}–${totalPointsB}: Phân định bằng hiệu số điểm Phần 1 (${part1PointDiffB > 0 ? `+${part1PointDiffB}` : part1PointDiffB} vs ${part1PointDiffA > 0 ? `+${part1PointDiffA}` : part1PointDiffA}).`;
      }
    } else if (tiebreakMode === 'shared_draw') {
      resolvedByTiebreak = true;
      resolutionNote = `Hòa chung cuộc ${totalPointsA}–${totalPointsB}: Công nhận kết quả hòa 2 CLB.`;
    } else {
      resolutionNote = `Hòa ${totalPointsA}–${totalPointsB}: Cần đánh trận Rally phụ chạm 11 quyết định.`;
    }
  }

  return {
    part1Played,
    part1Total,
    part1WinsA,
    part1WinsB,
    part1PointDiffA,
    part1PointDiffB,
    part2Played,
    part2WinnerSide,
    part2ScoreA,
    part2ScoreB,
    part2BonusA,
    part2BonusB,
    totalPointsA,
    totalPointsB,
    maxTotalPoints,
    winnerSide,
    isTied18_18,
    resolvedByTiebreak,
    resolutionNote,
  };
}
