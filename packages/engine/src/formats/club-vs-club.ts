// ============================================================================
// PickGo Club vs Club + Rally Team Battle (`club_vs_club_battle`)
// ============================================================================
// Dynamic BTC-configurable format:
// - Part 1: Flexible enabled categories (`MD`, `WD`, `XD`, `MS`, `WS`),
//   custom slot counts (`1..10`), pairing mode (`full_cross` vs `paired_1v1`),
//   custom points per win, and nullable `max_categories_per_player` (`1|2|3|null`).
// - Part 2 (optional `enabled`): Cumulative Rally Team Battle (`target_score`,
//   `points_per_turn`, `turn_rule`, `bonus_points`, dynamic `rotation`).
// - Total scorecard: Dynamic sum of non-cancelled Part 1 match points + Part 2 bonus.
// ============================================================================

export type ClubBattlePart1Category = 'MD' | 'WD' | 'XD' | 'MS' | 'WS';

export type ClubBattlePairingMode = 'full_cross' | 'paired_1v1';

export type ClubBattleRelayCode = 'MD' | 'XD1' | 'XD2' | 'WD' | 'MS' | 'WS';

export type ClubBattleTurnRule = 'fixed_milestone' | 'delta_per_turn';

export type ClubBattlePlayerLimitMode = 'soft_warning' | 'hard_block';

export type ClubBattleTiebreakOnDraw =
  | 'part1_point_diff'
  | 'extra_rally_11'
  | 'shared_draw';

export type ClubBattleTiebreak18 = ClubBattleTiebreakOnDraw;

export type ClubBattleSide = 'a' | 'b';

export const CLUB_BATTLE_PART1_CATEGORY_ORDER: readonly ClubBattlePart1Category[] = [
  'MD',
  'WD',
  'XD',
  'MS',
  'WS',
] as const;

export const CLUB_BATTLE_CATEGORY_META: Record<
  ClubBattlePart1Category,
  {
    code: ClubBattlePart1Category;
    label: string;
    shortLabel: string;
    categoryType:
      | 'mens_doubles'
      | 'womens_doubles'
      | 'mixed_doubles'
      | 'mens_singles'
      | 'womens_singles';
    teamSize: 1 | 2;
    requiredMales: number;
    requiredFemales: number;
  }
> = {
  MD: {
    code: 'MD',
    label: 'Đôi nam',
    shortLabel: 'ĐN',
    categoryType: 'mens_doubles',
    teamSize: 2,
    requiredMales: 2,
    requiredFemales: 0,
  },
  WD: {
    code: 'WD',
    label: 'Đôi nữ',
    shortLabel: 'ĐNữ',
    categoryType: 'womens_doubles',
    teamSize: 2,
    requiredMales: 0,
    requiredFemales: 2,
  },
  XD: {
    code: 'XD',
    label: 'Đôi nam nữ',
    shortLabel: 'NN',
    categoryType: 'mixed_doubles',
    teamSize: 2,
    requiredMales: 1,
    requiredFemales: 1,
  },
  MS: {
    code: 'MS',
    label: 'Đơn nam',
    shortLabel: 'ĐNam',
    categoryType: 'mens_singles',
    teamSize: 1,
    requiredMales: 1,
    requiredFemales: 0,
  },
  WS: {
    code: 'WS',
    label: 'Đơn nữ',
    shortLabel: 'ĐNữ1',
    categoryType: 'womens_singles',
    teamSize: 1,
    requiredMales: 0,
    requiredFemales: 1,
  },
};

export interface ClubBattlePart1CategoryConfig {
  code: ClubBattlePart1Category;
  label: string;
  enabled: boolean;
  slots_per_club: number;
  pairing_mode: ClubBattlePairingMode;
  points_per_win: number;
}

export const DEFAULT_CLUB_BATTLE_PART1_CATEGORIES: ClubBattlePart1CategoryConfig[] = [
  {
    code: 'MD',
    label: 'Đôi nam',
    enabled: true,
    slots_per_club: 3,
    pairing_mode: 'full_cross',
    points_per_win: 1,
  },
  {
    code: 'WD',
    label: 'Đôi nữ',
    enabled: true,
    slots_per_club: 3,
    pairing_mode: 'full_cross',
    points_per_win: 1,
  },
  {
    code: 'XD',
    label: 'Đôi nam nữ',
    enabled: true,
    slots_per_club: 3,
    pairing_mode: 'full_cross',
    points_per_win: 1,
  },
  {
    code: 'MS',
    label: 'Đơn nam',
    enabled: true,
    slots_per_club: 2,
    pairing_mode: 'full_cross',
    points_per_win: 1,
  },
  {
    code: 'WS',
    label: 'Đơn nữ',
    enabled: false,
    slots_per_club: 2,
    pairing_mode: 'full_cross',
    points_per_win: 1,
  },
];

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

export type ClubBattleSlotKey = string;

export const CLUB_BATTLE_SLOT_META: Record<
  (typeof CLUB_BATTLE_PART1_SLOT_KEYS)[number],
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

export const ALL_CLUB_BATTLE_RELAY_CODES: readonly ClubBattleRelayCode[] = [
  'MD',
  'XD1',
  'XD2',
  'WD',
  'MS',
  'WS',
] as const;

export interface ClubVsClubBattleConfig {
  enabled: true;
  format_preset: 'club_vs_club_battle';
  part1_categories: ClubBattlePart1CategoryConfig[];
  part1_slots: {
    MD: number;
    WD: number;
    XD: number;
    MS: number;
    WS?: number;
  };
  max_categories_per_player: number | null;
  player_limit_mode: ClubBattlePlayerLimitMode;
  allow_captain_adjust_slot_count: boolean;
  part1_target_score: number;
  part1_win_by_two: boolean;
  part2_team_battle: {
    enabled: boolean;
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
  part1_categories: DEFAULT_CLUB_BATTLE_PART1_CATEGORIES.map((c) => ({ ...c })),
  part1_slots: {
    MD: 3,
    WD: 3,
    XD: 3,
    MS: 2,
  },
  max_categories_per_player: 2,
  player_limit_mode: 'soft_warning',
  allow_captain_adjust_slot_count: true,
  part1_target_score: 11,
  part1_win_by_two: false,
  part2_team_battle: {
    enabled: true,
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

const VALID_PART1_CODES = new Set<ClubBattlePart1Category>(CLUB_BATTLE_PART1_CATEGORY_ORDER);

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
}

export function syncLegacyPart1Slots(
  categories: readonly ClubBattlePart1CategoryConfig[],
): ClubVsClubBattleConfig['part1_slots'] {
  const byCode = new Map(categories.map((c) => [c.code, c]));
  const getCount = (code: ClubBattlePart1Category) => {
    const item = byCode.get(code);
    return item && item.enabled ? item.slots_per_club : 0;
  };
  const wsCount = getCount('WS');
  return {
    MD: getCount('MD'),
    WD: getCount('WD'),
    XD: getCount('XD'),
    MS: getCount('MS'),
    ...(wsCount > 0 ? { WS: wsCount } : {}),
  };
}

export interface ClubVsClubFormatCheckInput {
  format?: string | null;
  format_type?: string | null;
  club_battle_config?: unknown;
  team_battle_config?: unknown;
}

export function isClubVsClubBattleConfig(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as { enabled?: unknown; format_preset?: unknown };
  return obj.enabled === true && obj.format_preset === 'club_vs_club_battle';
}

/**
 * Strict format guard: returns `true` ONLY for `club_vs_club_battle` events.
 * Always returns `false` for `round_robin`, `knockout`, `rr_to_ko`,
 * 4-player `team_battle`, and `mlb_mlp`.
 */
export function isClubVsClubBattleFormat(
  event?: ClubVsClubFormatCheckInput | null,
): boolean {
  if (!event) return false;
  const fmt = (event.format_type ?? event.format ?? '').toLowerCase().trim();
  if (fmt === 'club_vs_club_battle') return true;
  if (event.club_battle_config && typeof event.club_battle_config === 'object' && !Array.isArray(event.club_battle_config)) {
    const cb = event.club_battle_config as { enabled?: unknown; format_preset?: unknown };
    if (
      cb.enabled === true &&
      (cb.format_preset === undefined ||
        cb.format_preset === null ||
        cb.format_preset === 'club_vs_club_battle')
    ) {
      return true;
    }
  }
  if (isClubVsClubBattleConfig(event.team_battle_config)) return true;
  return false;
}

export function parseClubVsClubBattleConfig(raw: unknown): ClubVsClubBattleConfig | null {
  if (!isClubVsClubBattleConfig(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const p1Legacy =
    obj.part1_slots && typeof obj.part1_slots === 'object' && !Array.isArray(obj.part1_slots)
      ? (obj.part1_slots as Record<string, unknown>)
      : null;
  const p2 =
    obj.part2_team_battle && typeof obj.part2_team_battle === 'object'
      ? (obj.part2_team_battle as Record<string, unknown>)
      : {};

  let part1Categories: ClubBattlePart1CategoryConfig[];
  if (Array.isArray(obj.part1_categories) && obj.part1_categories.length > 0) {
    const incoming = new Map<ClubBattlePart1Category, Record<string, unknown>>();
    for (const item of obj.part1_categories) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const code = rec.code as ClubBattlePart1Category;
      if (VALID_PART1_CODES.has(code)) {
        incoming.set(code, rec);
      }
    }
    part1Categories = CLUB_BATTLE_PART1_CATEGORY_ORDER.map((code) => {
      const def = DEFAULT_CLUB_BATTLE_PART1_CATEGORIES.find((d) => d.code === code)!;
      const rec = incoming.get(code);
      if (!rec) {
        return { ...def, enabled: false };
      }
      const rawLabel = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : def.label;
      return {
        code,
        label: rawLabel,
        enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
        slots_per_club: clampInt(rec.slots_per_club, def.slots_per_club, 1, 10),
        pairing_mode: rec.pairing_mode === 'paired_1v1' ? 'paired_1v1' : 'full_cross',
        points_per_win: clampInt(rec.points_per_win, 1, 1, 5),
      };
    });
  } else if (p1Legacy) {
    part1Categories = CLUB_BATTLE_PART1_CATEGORY_ORDER.map((code) => {
      const def = DEFAULT_CLUB_BATTLE_PART1_CATEGORIES.find((d) => d.code === code)!;
      const hasLegacyVal = p1Legacy[code] !== undefined && p1Legacy[code] !== null;
      const numVal = hasLegacyVal ? Number(p1Legacy[code]) : code === 'WS' ? 0 : def.slots_per_club;
      const enabled = Number.isFinite(numVal) ? numVal > 0 : def.enabled;
      return {
        code,
        label: def.label,
        enabled,
        slots_per_club: enabled ? clampInt(numVal, def.slots_per_club, 1, 10) : def.slots_per_club,
        pairing_mode: 'full_cross',
        points_per_win: 1,
      };
    });
  } else {
    part1Categories = DEFAULT_CLUB_BATTLE_PART1_CATEGORIES.map((c) => ({ ...c }));
  }

  const rotationRaw = Array.isArray(p2.rotation) ? p2.rotation : [];
  const rotation = rotationRaw.filter(
    (code): code is ClubBattleRelayCode =>
      typeof code === 'string' && VALID_RELAY_CODES.has(code as ClubBattleRelayCode),
  );

  const turnRule: ClubBattleTurnRule =
    p2.turn_rule === 'delta_per_turn' ? 'delta_per_turn' : 'fixed_milestone';
  const rawTiebreak = p2.tiebreak_on_draw ?? obj.tiebreak_18_18;
  const tiebreakOnDraw: ClubBattleTiebreakOnDraw =
    rawTiebreak === 'extra_rally_11'
      ? 'extra_rally_11'
      : rawTiebreak === 'shared_draw'
        ? 'shared_draw'
        : 'part1_point_diff';

  const maxCats =
    obj.max_categories_per_player === null
      ? null
      : obj.max_categories_per_player === undefined
        ? 2
        : clampInt(obj.max_categories_per_player, 2, 1, 5);

  return {
    enabled: true,
    format_preset: 'club_vs_club_battle',
    part1_categories: part1Categories,
    part1_slots: syncLegacyPart1Slots(part1Categories),
    max_categories_per_player: maxCats,
    player_limit_mode:
      obj.player_limit_mode === 'hard_block' ? 'hard_block' : 'soft_warning',
    allow_captain_adjust_slot_count:
      typeof obj.allow_captain_adjust_slot_count === 'boolean'
        ? obj.allow_captain_adjust_slot_count
        : true,
    part1_target_score: clampInt(obj.part1_target_score, 11, 7, 21),
    part1_win_by_two: typeof obj.part1_win_by_two === 'boolean' ? obj.part1_win_by_two : false,
    part2_team_battle: {
      enabled: typeof p2.enabled === 'boolean' ? p2.enabled : true,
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

export interface ClubBattleDynamicSlotDescriptor {
  slotKey: string;
  category: ClubBattlePart1Category;
  index: number;
  label: string;
  categoryLabel: string;
  categoryType: (typeof CLUB_BATTLE_CATEGORY_META)[ClubBattlePart1Category]['categoryType'];
  teamSize: 1 | 2;
  requiredMales: number;
  requiredFemales: number;
  pairingMode: ClubBattlePairingMode;
  pointsPerWin: number;
}

export function inferClubBattleCategoryFromKey(
  keyOrSubCode: string,
): ClubBattlePart1Category | null {
  const upper = keyOrSubCode.toUpperCase();
  for (const code of CLUB_BATTLE_PART1_CATEGORY_ORDER) {
    if (upper.startsWith(code)) return code;
  }
  return null;
}

export function getClubBattleDynamicSlots(
  categories: readonly ClubBattlePart1CategoryConfig[] = DEFAULT_CLUB_BATTLE_PART1_CATEGORIES,
): ClubBattleDynamicSlotDescriptor[] {
  const descriptors: ClubBattleDynamicSlotDescriptor[] = [];
  for (const catCfg of categories) {
    if (!catCfg.enabled || catCfg.slots_per_club <= 0) continue;
    const meta = CLUB_BATTLE_CATEGORY_META[catCfg.code];
    const count = clampInt(catCfg.slots_per_club, 1, 1, 10);
    for (let i = 1; i <= count; i++) {
      descriptors.push({
        slotKey: `${catCfg.code}${i}`,
        category: catCfg.code,
        index: i,
        label: `${catCfg.label || meta.label} ${i}`,
        categoryLabel: catCfg.label || meta.label,
        categoryType: meta.categoryType,
        teamSize: meta.teamSize,
        requiredMales: meta.requiredMales,
        requiredFemales: meta.requiredFemales,
        pairingMode: catCfg.pairing_mode,
        pointsPerWin: clampInt(catCfg.points_per_win, 1, 1, 5),
      });
    }
  }
  return descriptors;
}

export interface ClubBattleConfigPreview {
  part1MatchesCount: number;
  part1MaxPoints: number;
  part2BonusPoints: number;
  maxTotalPoints: number;
  totalSlotsPerClub: number;
}

export function computeClubBattleConfigPreview(
  config: Pick<ClubVsClubBattleConfig, 'part1_categories' | 'part2_team_battle'>,
): ClubBattleConfigPreview {
  let part1MatchesCount = 0;
  let part1MaxPoints = 0;
  let totalSlotsPerClub = 0;

  for (const cat of config.part1_categories) {
    if (!cat.enabled || cat.slots_per_club <= 0) continue;
    const n = clampInt(cat.slots_per_club, 1, 1, 10);
    totalSlotsPerClub += n;
    const matchesForCat = cat.pairing_mode === 'paired_1v1' ? n : n * n;
    const ptsPerWin = clampInt(cat.points_per_win, 1, 1, 5);
    part1MatchesCount += matchesForCat;
    part1MaxPoints += matchesForCat * ptsPerWin;
  }

  const part2BonusPoints = config.part2_team_battle.enabled
    ? clampInt(config.part2_team_battle.bonus_points, 5, 1, 20)
    : 0;

  return {
    part1MatchesCount,
    part1MaxPoints,
    part2BonusPoints,
    maxTotalPoints: part1MaxPoints + part2BonusPoints,
    totalSlotsPerClub,
  };
}

export interface ClubBattleRosterPlayer {
  playerId: string;
  name?: string;
  gender: 'male' | 'female' | 'other' | null | undefined;
}

export type ClubBattleLineupSlots = Record<string, string[] | undefined>;

export interface ClubBattleLineupValidationResult {
  valid: boolean;
  code?:
    | 'ROSTER_EMPTY'
    | 'PART1_EMPTY'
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
 * Counts which distinct Part 1 categories (`MD`, `WD`, `XD`, `MS`, `WS`) each player belongs to.
 */
export function computeClubBattlePlayerCategoryMap(
  slots: ClubBattleLineupSlots,
  categories?: readonly ClubBattlePart1CategoryConfig[],
): {
  categoriesByPlayer: Record<string, ClubBattlePart1Category[]>;
  categoryCountByPlayer: Record<string, number>;
} {
  const catSets = new Map<string, Set<ClubBattlePart1Category>>();
  const keysToInspect: Array<{ slotKey: string; category: ClubBattlePart1Category }> =
    categories && categories.length > 0
      ? getClubBattleDynamicSlots(categories).map((d) => ({
          slotKey: d.slotKey,
          category: d.category,
        }))
      : Object.keys(slots)
          .map((slotKey) => {
            const category = inferClubBattleCategoryFromKey(slotKey);
            return category ? { slotKey, category } : null;
          })
          .filter((x): x is { slotKey: string; category: ClubBattlePart1Category } => x !== null);

  for (const item of keysToInspect) {
    const assigned = slots[item.slotKey] ?? [];
    for (const pid of assigned) {
      if (!pid) continue;
      let set = catSets.get(pid);
      if (!set) {
        set = new Set<ClubBattlePart1Category>();
        catSets.set(pid, set);
      }
      set.add(item.category);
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
 * Validates the dynamic Part 1 lineup against enabled categories, gender requirements,
 * pair uniqueness within each category, and max categories per player (`null` = unlimited).
 */
export function validateClubBattleLineup(
  roster: readonly ClubBattleRosterPlayer[],
  slots: ClubBattleLineupSlots,
  maxCategoriesPerPlayer: number | null = 2,
  categories: readonly ClubBattlePart1CategoryConfig[] = DEFAULT_CLUB_BATTLE_PART1_CATEGORIES,
): ClubBattleLineupValidationResult {
  const dynamicSlots = getClubBattleDynamicSlots(categories);
  const { categoriesByPlayer, categoryCountByPlayer } =
    computeClubBattlePlayerCategoryMap(slots, categories);

  if (dynamicSlots.length === 0) {
    return {
      valid: false,
      code: 'PART1_EMPTY',
      error: 'Chưa bật nội dung nào cho Phần 1.',
      categoriesByPlayer,
      categoryCountByPlayer,
    };
  }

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

  for (const desc of dynamicSlots) {
    const playerIds = (slots[desc.slotKey] ?? []).filter(Boolean);

    if (playerIds.length !== desc.teamSize) {
      return {
        valid: false,
        code: 'SLOT_INCOMPLETE',
        error: `Suất ${desc.label} (${desc.slotKey}) cần đủ ${desc.teamSize} VĐV.`,
        categoriesByPlayer,
        categoryCountByPlayer,
      };
    }

    if (desc.teamSize === 2 && playerIds[0] === playerIds[1]) {
      return {
        valid: false,
        code: 'SELF_PAIRING',
        error: `Suất ${desc.label} không thể chọn trùng 1 VĐV cho cả 2 vị trí.`,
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
          error: `VĐV trong suất ${desc.label} không thuộc danh sách CLB.`,
          categoriesByPlayer,
          categoryCountByPlayer,
        };
      }
      if (player.gender === 'male') males++;
      else if (player.gender === 'female') females++;
    }

    if (males !== desc.requiredMales || females !== desc.requiredFemales) {
      return {
        valid: false,
        code: 'GENDER_MISMATCH',
        error: `Suất ${desc.label} yêu cầu đúng ${desc.requiredMales} Nam – ${desc.requiredFemales} Nữ.`,
        categoriesByPlayer,
        categoryCountByPlayer,
      };
    }

    const pairKey = [...playerIds].sort().join(':');
    let pairSet = seenPairsByCat.get(desc.category);
    if (!pairSet) {
      pairSet = new Set<string>();
      seenPairsByCat.set(desc.category, pairSet);
    }
    if (pairSet.has(pairKey)) {
      return {
        valid: false,
        code: 'DUPLICATE_PAIR',
        error: `Trùng cặp / VĐV trong cùng nội dung ${desc.categoryLabel}.`,
        categoriesByPlayer,
        categoryCountByPlayer,
      };
    }
    pairSet.add(pairKey);
  }

  if (maxCategoriesPerPlayer !== null) {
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
  categoryType: (typeof CLUB_BATTLE_CATEGORY_META)[ClubBattlePart1Category]['categoryType'];
  teamASlotKey: string;
  teamBSlotKey: string;
  teamAPlayerIds: string[];
  teamBPlayerIds: string[];
  pointsPerWin: number;
}

/**
 * Generates dynamic Part 1 matches (`full_cross` n×n or `paired_1v1` symmetric 1-1)
 * for all enabled categories, interleaving them to minimize player back-to-back fatigue.
 */
export function generateClubBattleCrossMatches(
  teamASlots: ClubBattleLineupSlots,
  teamBSlots: ClubBattleLineupSlots,
  categories: readonly ClubBattlePart1CategoryConfig[] = DEFAULT_CLUB_BATTLE_PART1_CATEGORIES,
): ClubBattleCrossMatchSpec[] {
  const pool: Omit<ClubBattleCrossMatchSpec, 'slotOrder'>[] = [];

  for (const catCfg of categories) {
    if (!catCfg.enabled || catCfg.slots_per_club <= 0) continue;
    const meta = CLUB_BATTLE_CATEGORY_META[catCfg.code];
    const count = clampInt(catCfg.slots_per_club, 1, 1, 10);
    const labelBase = catCfg.label || meta.label;
    const pts = clampInt(catCfg.points_per_win, 1, 1, 5);

    if (catCfg.pairing_mode === 'paired_1v1') {
      for (let i = 1; i <= count; i++) {
        const aKey = `${catCfg.code}${i}`;
        const bKey = `${catCfg.code}${i}`;
        const aPids = (teamASlots[aKey] ?? []).filter(Boolean);
        const bPids = (teamBSlots[bKey] ?? []).filter(Boolean);
        pool.push({
          subCode: `${catCfg.code}_${i}v${i}`,
          subLabel: `${labelBase} ${i} vs ${labelBase} ${i}`,
          category: catCfg.code,
          categoryType: meta.categoryType,
          teamASlotKey: aKey,
          teamBSlotKey: bKey,
          teamAPlayerIds: aPids,
          teamBPlayerIds: bPids,
          pointsPerWin: pts,
        });
      }
    } else {
      for (let a = 1; a <= count; a++) {
        for (let b = 1; b <= count; b++) {
          const aKey = `${catCfg.code}${a}`;
          const bKey = `${catCfg.code}${b}`;
          const aPids = (teamASlots[aKey] ?? []).filter(Boolean);
          const bPids = (teamBSlots[bKey] ?? []).filter(Boolean);
          pool.push({
            subCode: `${catCfg.code}_${a}v${b}`,
            subLabel: `${labelBase} ${a} vs ${labelBase} ${b}`,
            category: catCfg.code,
            categoryType: meta.categoryType,
            teamASlotKey: aKey,
            teamBSlotKey: bKey,
            teamAPlayerIds: aPids,
            teamBPlayerIds: bPids,
            pointsPerWin: pts,
          });
        }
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
    enabled?: boolean;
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
 * Evaluates cumulative Rally Team Battle state across rotating turns under either:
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
          endA,
          endB,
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
  points_per_win?: number | null;
  live_state?: { points_per_win?: unknown } | null;
}

export interface ClubVsClubMatchSummary {
  part1Played: number;
  part1Total: number;
  part1CancelledCount: number;
  part1MaxPoints: number;
  part1WinsA: number;
  part1WinsB: number;
  part1PointDiffA: number;
  part1PointDiffB: number;
  part2Enabled: boolean;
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

function resolvePart1MatchPoints(
  sm: ClubBattleSubMatchSummaryInput,
  pointsByCode: Map<ClubBattlePart1Category, number>,
): number {
  if (typeof sm.points_per_win === 'number' && Number.isFinite(sm.points_per_win) && sm.points_per_win > 0) {
    return Math.floor(sm.points_per_win);
  }
  const lsPts = sm.live_state?.points_per_win;
  if (typeof lsPts === 'number' && Number.isFinite(lsPts) && lsPts > 0) {
    return Math.floor(lsPts);
  }
  const inferred = inferClubBattleCategoryFromKey(sm.sub_code);
  if (inferred) {
    return pointsByCode.get(inferred) ?? 1;
  }
  return 1;
}

/**
 * Dynamically aggregates Part 1 match points (excluding cancelled matches)
 * and optional Part 2 Team Battle bonus points.
 */
export function computeClubVsClubSummary(
  part1SubMatches: readonly ClubBattleSubMatchSummaryInput[],
  teamBattleSubMatch: ClubBattleSubMatchSummaryInput | null | undefined,
  config: ClubVsClubBattleConfig = DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
): ClubVsClubMatchSummary {
  const preview = computeClubBattleConfigPreview(config);
  const pointsByCode = new Map<ClubBattlePart1Category, number>(
    config.part1_categories.map((c) => [c.code, clampInt(c.points_per_win, 1, 1, 5)]),
  );

  let part1CancelledCount = 0;
  let activeCount = 0;
  let activePointsPossible = 0;
  let part1Played = 0;
  let part1WinsA = 0;
  let part1WinsB = 0;
  let part1PointDiffA = 0;
  let part1PointDiffB = 0;

  for (const sm of part1SubMatches) {
    if (sm.status === 'cancelled') {
      part1CancelledCount++;
      continue;
    }
    activeCount++;
    const weight = resolvePart1MatchPoints(sm, pointsByCode);
    activePointsPossible += weight;

    if (!FINISHED_STATUSES.has(sm.status)) continue;
    part1Played++;
    if (sm.winner_side === 'a') part1WinsA += weight;
    else if (sm.winner_side === 'b') part1WinsB += weight;
    const diff = (sm.score_a ?? 0) - (sm.score_b ?? 0);
    part1PointDiffA += diff;
    part1PointDiffB -= diff;
  }

  const part1Total = part1SubMatches.length > 0 ? activeCount : preview.part1MatchesCount;
  const part1MaxPoints =
    part1SubMatches.length > 0 ? activePointsPossible : preview.part1MaxPoints;

  const part2Enabled = config.part2_team_battle.enabled !== false;
  const bonusPoints = part2Enabled
    ? clampInt(config.part2_team_battle.bonus_points, 5, 1, 20)
    : 0;

  const part2Played =
    part2Enabled &&
    Boolean(teamBattleSubMatch && FINISHED_STATUSES.has(teamBattleSubMatch.status));
  const part2ScoreA = part2Enabled ? (teamBattleSubMatch?.score_a ?? 0) : 0;
  const part2ScoreB = part2Enabled ? (teamBattleSubMatch?.score_b ?? 0) : 0;
  const part2WinnerSide = part2Played ? teamBattleSubMatch?.winner_side ?? null : null;
  const part2BonusA = part2WinnerSide === 'a' ? bonusPoints : 0;
  const part2BonusB = part2WinnerSide === 'b' ? bonusPoints : 0;

  const totalPointsA = part1WinsA + part2BonusA;
  const totalPointsB = part1WinsB + part2BonusB;
  const maxTotalPoints = part1MaxPoints + bonusPoints;

  let winnerSide: ClubBattleSide | null = null;
  let isTied18_18 = false;
  let resolvedByTiebreak = false;
  let resolutionNote: string | null = null;

  const allCompleted =
    part1Total > 0 && part1Played >= part1Total && (!part2Enabled || part2Played);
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
    part1CancelledCount,
    part1MaxPoints,
    part1WinsA,
    part1WinsB,
    part1PointDiffA,
    part1PointDiffB,
    part2Enabled,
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

// ============================================================================
// Zalo Smart Text Lineup Parser & Formatter for Captain Registration Form
// ============================================================================

export interface ClubBattleDirectoryPlayer {
  id: string;
  name: string;
  gender?: 'male' | 'female' | 'other' | null;
}

export interface ClubBattleParsedPair {
  id: string;
  categoryCode: ClubBattlePart1Category;
  slotIndex: number;
  player1Id?: string | null;
  player1Name: string;
  player1Gender: 'male' | 'female' | null;
  player2Id?: string | null;
  player2Name?: string | null;
  player2Gender?: 'male' | 'female' | null;
}

export interface ClubBattleParsedCategoryBlock {
  categoryCode: ClubBattlePart1Category;
  label: string;
  pairs: ClubBattleParsedPair[];
}

export interface ClubBattleUniquePlayerSummary {
  key: string;
  playerId?: string | null;
  name: string;
  gender: 'male' | 'female' | null;
  totalSlots: number;
  categories: ClubBattlePart1Category[];
  aliasesMerged: string[];
}

export interface ClubBattleZaloParseResult {
  parsedCategories: ClubBattleParsedCategoryBlock[];
  pairs: ClubBattleParsedPair[];
  uniquePlayersSummary: ClubBattleUniquePlayerSummary[];
  maleCount: number;
  femaleCount: number;
  unknownGenderCount: number;
  totalPairs: number;
  warnings: string[];
  errors: string[];
}

const HONORIFIC_PREFIX_RE = /^(?:a|anh|c|chi|chị|e|em|chu|chú|co|cô|bac|bác)\s+/i;

function foldVietnameseForMatch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDisplayName(raw: string): string {
  return raw
    .replace(/^\s*(?:\d+[.):]|[-•*])\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCoreNameKey(name: string): string {
  const folded = foldVietnameseForMatch(name);
  const stripped = folded.replace(HONORIFIC_PREFIX_RE, '').trim();
  return stripped || folded;
}

function detectCategoryHeader(
  rawHeader: string,
): ClubBattlePart1Category | null {
  const cleaned = foldVietnameseForMatch(rawHeader)
    .replace(/^\d+[.):]\s*/, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\s*[-–—]+\s*/g, ' ')
    .trim();

  if (!cleaned) return null;

  // Check Mixed Doubles BEFORE Men's / Women's Doubles
  if (
    cleaned.includes('doi nam nu') ||
    cleaned.includes('nam nu') ||
    /^xd\b/.test(cleaned)
  ) {
    return 'XD';
  }
  if (cleaned.includes('doi nam') || /^md\b/.test(cleaned)) {
    return 'MD';
  }
  if (cleaned.includes('doi nu') || /^wd\b/.test(cleaned)) {
    return 'WD';
  }
  if (cleaned.includes('don nam') || /^ms\b/.test(cleaned)) {
    return 'MS';
  }
  if (cleaned.includes('don nu') || /^ws\b/.test(cleaned)) {
    return 'WS';
  }
  return null;
}

const ZALO_CATEGORY_LABELS: Record<ClubBattlePart1Category, string> = {
  MD: 'Đôi Nam',
  WD: 'Đôi Nữ',
  XD: 'Đôi Nam - Nữ',
  MS: 'Đơn Nam',
  WS: 'Đơn Nữ',
};

function choosePreferredDisplayName(existing: string, incoming: string): string {
  const existingHasHonorific = HONORIFIC_PREFIX_RE.test(foldVietnameseForMatch(existing));
  const incomingHasHonorific = HONORIFIC_PREFIX_RE.test(foldVietnameseForMatch(incoming));
  if (incomingHasHonorific && !existingHasHonorific) return incoming;
  if (existingHasHonorific && !incomingHasHonorific) return existing;
  if (incoming.length > existing.length) return incoming;
  return existing;
}

/**
 * Parses captain-pasted Zalo text into structured pairs, infers gender from
 * categories & mixed-doubles pairings, matches `clubDirectory`, and detects
 * honorific aliases like `A Hiển` <-> `Hiển` so one person is never duplicated.
 */
export function parseZaloClubBattleLineup(
  rawText: string,
  clubDirectory: readonly ClubBattleDirectoryPlayer[] = [],
): ClubBattleZaloParseResult {
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!rawText || !rawText.trim()) {
    return {
      parsedCategories: [],
      pairs: [],
      uniquePlayersSummary: [],
      maleCount: 0,
      femaleCount: 0,
      unknownGenderCount: 0,
      totalPairs: 0,
      warnings,
      errors,
    };
  }

  // Build directory lookup (exact folded first, then unique core key if unambiguous)
  const dirExactMap = new Map<string, ClubBattleDirectoryPlayer>();
  const dirCoreGroups = new Map<string, ClubBattleDirectoryPlayer[]>();
  for (const dp of clubDirectory) {
    const clean = normalizeDisplayName(dp.name);
    if (!clean) continue;
    const exact = foldVietnameseForMatch(clean);
    if (!dirExactMap.has(exact)) {
      dirExactMap.set(exact, dp);
    }
    const core = extractCoreNameKey(clean);
    const list = dirCoreGroups.get(core) ?? [];
    list.push(dp);
    dirCoreGroups.set(core, list);
  }

  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let activeCategory: ClubBattlePart1Category | null = null;
  const rawChunks: Array<{ cat: ClubBattlePart1Category; chunk: string }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx > 0) {
      const possibleHeader = line.slice(0, colonIdx);
      const detected = detectCategoryHeader(possibleHeader);
      if (detected) {
        activeCategory = detected;
        const remainder = line.slice(colonIdx + 1).trim();
        if (remainder) {
          for (const part of remainder.split(/[;,]+/)) {
            const p = part.trim();
            if (p) rawChunks.push({ cat: detected, chunk: p });
          }
        }
        continue;
      }
    }

    const headerOnly = detectCategoryHeader(line);
    if (headerOnly && !line.includes(',') && !line.includes(';')) {
      // e.g. line is literally "Đôi Nam" without ":"
      const withoutPrefix = foldVietnameseForMatch(line)
        .replace(/^\d+[.):]\s*/, '')
        .trim();
      if (withoutPrefix.length <= 24) {
        activeCategory = headerOnly;
        continue;
      }
    }

    const targetCat: ClubBattlePart1Category = activeCategory ?? 'MD';
    if (!activeCategory) {
      activeCategory = targetCat;
      warnings.push(
        `Dòng "${line}" chưa có tiêu đề nội dung — tạm xếp vào Đôi Nam.`,
      );
    }
    for (const part of line.split(/[;,]+/)) {
      const p = part.trim();
      if (p) rawChunks.push({ cat: targetCat, chunk: p });
    }
  }

  interface InternalPlayerNode {
    key: string;
    playerId: string | null;
    name: string;
    gender: 'male' | 'female' | null;
    slots: number;
    cats: Set<ClubBattlePart1Category>;
    aliases: Set<string>;
  }

  const playerNodes = new Map<string, InternalPlayerNode>();
  const touchPlayer = (rawName: string): InternalPlayerNode => {
    const clean = normalizeDisplayName(rawName);
    const exactKey = foldVietnameseForMatch(clean);
    const coreKey = extractCoreNameKey(clean);

    const exactDir = dirExactMap.get(exactKey);
    const coreDirMatches = dirCoreGroups.get(coreKey) ?? [];
    const uniqueDir =
      exactDir ?? (coreDirMatches.length === 1 ? coreDirMatches[0] : undefined);

    const nodeKey = uniqueDir ? `dir:${uniqueDir.id}` : `core:${coreKey}`;
    let node = playerNodes.get(nodeKey);
    if (!node) {
      const initialGender =
        uniqueDir?.gender === 'male' || uniqueDir?.gender === 'female'
          ? uniqueDir.gender
          : null;
      node = {
        key: nodeKey,
        playerId: uniqueDir?.id ?? null,
        name: uniqueDir ? uniqueDir.name : clean,
        gender: initialGender,
        slots: 0,
        cats: new Set(),
        aliases: new Set([clean]),
      };
      playerNodes.set(nodeKey, node);
    } else {
      node.aliases.add(clean);
      if (!node.playerId) {
        node.name = choosePreferredDisplayName(node.name, clean);
      }
    }
    return node;
  };

  interface DraftPair {
    id: string;
    categoryCode: ClubBattlePart1Category;
    slotIndex: number;
    p1Key: string;
    p2Key: string | null;
  }

  const draftPairs: DraftPair[] = [];
  const slotCounters: Record<ClubBattlePart1Category, number> = {
    MD: 0,
    WD: 0,
    XD: 0,
    MS: 0,
    WS: 0,
  };

  for (const { cat, chunk } of rawChunks) {
    const cleanedChunk = normalizeDisplayName(chunk);
    if (!cleanedChunk) continue;
    const isSingles = cat === 'MS' || cat === 'WS';

    if (isSingles) {
      const p1 = touchPlayer(cleanedChunk);
      p1.slots += 1;
      p1.cats.add(cat);
      if (cat === 'MS' && !p1.gender) p1.gender = 'male';
      if (cat === 'WS' && !p1.gender) p1.gender = 'female';

      slotCounters[cat] += 1;
      draftPairs.push({
        id: `${cat}-${slotCounters[cat]}`,
        categoryCode: cat,
        slotIndex: slotCounters[cat],
        p1Key: p1.key,
        p2Key: null,
      });
      continue;
    }

    const splitPlayers = cleanedChunk
      .split(/\s*(?:-|–|—|\+|\/)\s*/)
      .map((s) => normalizeDisplayName(s))
      .filter(Boolean);

    if (splitPlayers.length < 2) {
      errors.push(
        `Cặp "${cleanedChunk}" (${ZALO_CATEGORY_LABELS[cat]}) thiếu đủ 2 VĐV (cần phân cách bằng dấu "-").`,
      );
      continue;
    }

    const p1 = touchPlayer(splitPlayers[0]!);
    const p2 = touchPlayer(splitPlayers[1]!);

    if (p1.key === p2.key) {
      errors.push(
        `Cặp "${splitPlayers[0]} - ${splitPlayers[1]}" (${ZALO_CATEGORY_LABELS[cat]}) bị trùng cùng 1 VĐV.`,
      );
    }

    p1.slots += 1;
    p1.cats.add(cat);
    p2.slots += 1;
    p2.cats.add(cat);

    if (cat === 'MD') {
      if (!p1.gender) p1.gender = 'male';
      if (!p2.gender) p2.gender = 'male';
    } else if (cat === 'WD') {
      if (!p1.gender) p1.gender = 'female';
      if (!p2.gender) p2.gender = 'female';
    }

    slotCounters[cat] += 1;
    draftPairs.push({
      id: `${cat}-${slotCounters[cat]}`,
      categoryCode: cat,
      slotIndex: slotCounters[cat],
      p1Key: p1.key,
      p2Key: p2.key,
    });
  }

  // Pass 3: Iterative gender inference across Mixed Doubles (XD) pairs
  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    for (const dp of draftPairs) {
      if (dp.categoryCode !== 'XD' || !dp.p2Key) continue;
      const n1 = playerNodes.get(dp.p1Key);
      const n2 = playerNodes.get(dp.p2Key);
      if (!n1 || !n2) continue;
      if (n1.gender === 'male' && !n2.gender) {
        n2.gender = 'female';
        changed = true;
      } else if (n1.gender === 'female' && !n2.gender) {
        n2.gender = 'male';
        changed = true;
      } else if (n2.gender === 'male' && !n1.gender) {
        n1.gender = 'female';
        changed = true;
      } else if (n2.gender === 'female' && !n1.gender) {
        n1.gender = 'male';
        changed = true;
      }
    }
    if (!changed) break;
  }

  const pairs: ClubBattleParsedPair[] = draftPairs.map((dp) => {
    const n1 = playerNodes.get(dp.p1Key)!;
    const n2 = dp.p2Key ? playerNodes.get(dp.p2Key)! : null;
    return {
      id: dp.id,
      categoryCode: dp.categoryCode,
      slotIndex: dp.slotIndex,
      player1Id: n1.playerId,
      player1Name: n1.name,
      player1Gender: n1.gender,
      player2Id: n2 ? n2.playerId : null,
      player2Name: n2 ? n2.name : null,
      player2Gender: n2 ? n2.gender : null,
    };
  });

  const parsedCategories: ClubBattleParsedCategoryBlock[] = [];
  for (const code of CLUB_BATTLE_PART1_CATEGORY_ORDER) {
    const catPairs = pairs.filter((p) => p.categoryCode === code);
    if (catPairs.length > 0) {
      parsedCategories.push({
        categoryCode: code,
        label: ZALO_CATEGORY_LABELS[code],
        pairs: catPairs,
      });
    }
  }

  const uniquePlayersSummary: ClubBattleUniquePlayerSummary[] = [];
  let maleCount = 0;
  let femaleCount = 0;
  let unknownGenderCount = 0;

  for (const node of playerNodes.values()) {
    if (node.gender === 'male') maleCount++;
    else if (node.gender === 'female') femaleCount++;
    else unknownGenderCount++;

    const aliasesMerged = Array.from(node.aliases).filter((a) => a !== node.name);
    if (aliasesMerged.length > 0) {
      warnings.push(
        `Tự động gộp tên "${aliasesMerged.join(', ')}" vào "${node.name}".`,
      );
    }
    if (node.slots >= 3) {
      warnings.push(
        `VĐV ${node.name} đang đăng ký ${node.slots} cặp (nhiều trận hơn mức 2 cặp thông thường).`,
      );
    }

    uniquePlayersSummary.push({
      key: node.key,
      playerId: node.playerId,
      name: node.name,
      gender: node.gender,
      totalSlots: node.slots,
      categories: Array.from(node.cats),
      aliasesMerged,
    });
  }

  return {
    parsedCategories,
    pairs,
    uniquePlayersSummary,
    maleCount,
    femaleCount,
    unknownGenderCount,
    totalPairs: pairs.length,
    warnings,
    errors,
  };
}

/**
 * Formats structured Part 1 pairs back into clean Zalo copy-paste text.
 */
export function formatLineupToZaloText(
  input:
    | readonly ClubBattleParsedCategoryBlock[]
    | readonly ClubBattleParsedPair[],
): string {
  const grouped = new Map<ClubBattlePart1Category, ClubBattleParsedPair[]>();
  for (const item of input) {
    if ('pairs' in item) {
      grouped.set(item.categoryCode, [...item.pairs]);
    } else {
      const list = grouped.get(item.categoryCode) ?? [];
      list.push(item);
      grouped.set(item.categoryCode, list);
    }
  }

  const lines: string[] = [];
  for (const code of CLUB_BATTLE_PART1_CATEGORY_ORDER) {
    const catPairs = (grouped.get(code) ?? []).filter((p) => p.player1Name.trim());
    if (catPairs.length === 0) continue;
    const isSingles = code === 'MS' || code === 'WS';
    const pairStrings = catPairs
      .map((p) =>
        isSingles
          ? p.player1Name.trim()
          : `${p.player1Name.trim()} - ${(p.player2Name ?? '').trim()}`,
      )
      .filter(Boolean);
    if (pairStrings.length > 0) {
      lines.push(`${ZALO_CATEGORY_LABELS[code]}: ${pairStrings.join(', ')}`);
    }
  }

  return lines.join('\n');
}

// ============================================================================
// Duration Estimator & Player-Balanced Match Trimming (`club_vs_club_battle`)
// ============================================================================

export function estimateClubBattleDurationMinutes(
  activeMatchesCount: number,
  activeCourtsCount: number,
  minutesPerMatch = 15,
): number {
  if (!Number.isFinite(activeMatchesCount) || activeMatchesCount <= 0) {
    return 0;
  }
  const courts =
    Number.isFinite(activeCourtsCount) && activeCourtsCount > 0
      ? Math.floor(activeCourtsCount)
      : 1;
  const mins =
    Number.isFinite(minutesPerMatch) && minutesPerMatch > 0
      ? Math.round(minutesPerMatch)
      : 15;
  return Math.ceil(activeMatchesCount / courts) * mins;
}

export interface ClubBattleTrimmableMatchInput {
  id: string;
  sub_code: string;
  slot_order?: number | null;
  status: string;
  team_a_player_ids?: readonly string[] | null;
  team_b_player_ids?: readonly string[] | null;
}

export interface ClubBattleTrimPlayerStat {
  playerId: string;
  beforeCount: number;
  afterCount: number;
  cancelledCount: number;
}

export interface ClubBattleTrimCategorySummary {
  categoryCode: ClubBattlePart1Category;
  label: string;
  activeCount: number;
  lockedCount: number;
  cancellableCount: number;
  targetCount: number;
  cancelCount: number;
}

export interface ClubBattleTrimSuggestionResult {
  recommendedCancelMatchIds: string[];
  keptMatchIds: string[];
  categorySummary: ClubBattleTrimCategorySummary[];
  playerStats: ClubBattleTrimPlayerStat[];
  zeroMatchPlayerIds: string[];
}

const CANCELLABLE_SUB_STATUSES = new Set(['scheduled', 'pending', 'calling']);

/**
 * Recommends which scheduled/calling Part 1 matches to cancel so that
 * category targets are met while keeping remaining match counts across all
 * athletes on both clubs as balanced as possible (avoiding dropping anyone to 0).
 */
export function suggestBalancedMatchTrims(
  activeMatches: readonly ClubBattleTrimmableMatchInput[],
  targetCountsByCategory: Partial<Record<ClubBattlePart1Category, number>>,
): ClubBattleTrimSuggestionResult {
  const part1Active = activeMatches.filter(
    (m) =>
      m.status !== 'cancelled' &&
      m.sub_code !== 'TEAM_BATTLE_75' &&
      m.sub_code !== 'EXTRA_RALLY_11',
  );

  interface NormalizedMatch {
    id: string;
    category: ClubBattlePart1Category;
    slotOrder: number;
    cancellable: boolean;
    playerIds: string[];
  }

  const normalized: NormalizedMatch[] = part1Active.map((m) => {
    const category = inferClubBattleCategoryFromKey(m.sub_code) ?? 'MD';
    const uniquePlayers = Array.from(
      new Set([...(m.team_a_player_ids ?? []), ...(m.team_b_player_ids ?? [])].filter(Boolean)),
    );
    return {
      id: m.id,
      category,
      slotOrder: typeof m.slot_order === 'number' ? m.slot_order : 0,
      cancellable: CANCELLABLE_SUB_STATUSES.has(m.status),
      playerIds: uniquePlayers,
    };
  });

  const beforePlayerTotal = new Map<string, number>();
  const remainingTotal = new Map<string, number>();
  const remainingByCat = new Map<string, number>();
  const byCatAll = new Map<ClubBattlePart1Category, NormalizedMatch[]>();

  for (const m of normalized) {
    const list = byCatAll.get(m.category) ?? [];
    list.push(m);
    byCatAll.set(m.category, list);

    for (const pid of m.playerIds) {
      beforePlayerTotal.set(pid, (beforePlayerTotal.get(pid) ?? 0) + 1);
      remainingTotal.set(pid, (remainingTotal.get(pid) ?? 0) + 1);
      const catKey = `${m.category}:${pid}`;
      remainingByCat.set(catKey, (remainingByCat.get(catKey) ?? 0) + 1);
    }
  }

  const remainingToCancelByCat = new Map<ClubBattlePart1Category, number>();
  const categorySummary: ClubBattleTrimCategorySummary[] = [];

  for (const code of CLUB_BATTLE_PART1_CATEGORY_ORDER) {
    const catList = byCatAll.get(code) ?? [];
    if (catList.length === 0) continue;
    const lockedCount = catList.filter((m) => !m.cancellable).length;
    const cancellableCount = catList.length - lockedCount;
    const rawTarget = targetCountsByCategory[code];
    const targetCount =
      typeof rawTarget === 'number' && Number.isFinite(rawTarget)
        ? Math.min(catList.length, Math.max(lockedCount, Math.floor(rawTarget)))
        : catList.length;
    const cancelCount = Math.max(0, catList.length - targetCount);
    if (cancelCount > 0) {
      remainingToCancelByCat.set(code, cancelCount);
    }
    categorySummary.push({
      categoryCode: code,
      label: CLUB_BATTLE_CATEGORY_META[code].label,
      activeCount: catList.length,
      lockedCount,
      cancellableCount,
      targetCount,
      cancelCount,
    });
  }

  const cancelledSet = new Set<string>();
  const pool = normalized.filter((m) => m.cancellable);

  while (true) {
    const candidates = pool.filter(
      (m) => !cancelledSet.has(m.id) && (remainingToCancelByCat.get(m.category) ?? 0) > 0,
    );
    if (candidates.length === 0) break;

    let best: NormalizedMatch | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (const cand of candidates) {
      let zeroedPlayers = 0;
      let minTotalAfter = Number.POSITIVE_INFINITY;
      let sumTotalAfter = 0;
      let minCatAfter = Number.POSITIVE_INFINITY;

      for (const pid of cand.playerIds) {
        const afterTotal = (remainingTotal.get(pid) ?? 0) - 1;
        if (afterTotal <= 0) zeroedPlayers++;
        if (afterTotal < minTotalAfter) minTotalAfter = afterTotal;
        sumTotalAfter += afterTotal;

        const afterCat = (remainingByCat.get(`${cand.category}:${pid}`) ?? 0) - 1;
        if (afterCat < minCatAfter) minCatAfter = afterCat;
      }

      if (cand.playerIds.length === 0) {
        minTotalAfter = 999;
        minCatAfter = 999;
      }

      // Deterministic score: avoid 0-match athletes first, then maximize min & sum remaining counts
      const score =
        -zeroedPlayers * 1_000_000 +
        minTotalAfter * 10_000 +
        sumTotalAfter * 100 +
        minCatAfter * 50 +
        cand.slotOrder * 0.001;

      if (
        score > bestScore ||
        (score === bestScore && best !== null && cand.id.localeCompare(best.id) > 0)
      ) {
        bestScore = score;
        best = cand;
      }
    }

    if (!best) break;
    cancelledSet.add(best.id);
    remainingToCancelByCat.set(
      best.category,
      Math.max(0, (remainingToCancelByCat.get(best.category) ?? 0) - 1),
    );
    for (const pid of best.playerIds) {
      remainingTotal.set(pid, Math.max(0, (remainingTotal.get(pid) ?? 0) - 1));
      const catKey = `${best.category}:${pid}`;
      remainingByCat.set(catKey, Math.max(0, (remainingByCat.get(catKey) ?? 0) - 1));
    }
  }

  const recommendedCancelMatchIds = Array.from(cancelledSet);
  const keptMatchIds = normalized
    .filter((m) => !cancelledSet.has(m.id))
    .map((m) => m.id);

  const playerStats: ClubBattleTrimPlayerStat[] = Array.from(beforePlayerTotal.entries())
    .map(([playerId, beforeCount]) => {
      const afterCount = remainingTotal.get(playerId) ?? 0;
      return {
        playerId,
        beforeCount,
        afterCount,
        cancelledCount: beforeCount - afterCount,
      };
    })
    .sort((a, b) => a.afterCount - b.afterCount || a.playerId.localeCompare(b.playerId));

  const zeroMatchPlayerIds = playerStats
    .filter((p) => p.afterCount <= 0)
    .map((p) => p.playerId);

  return {
    recommendedCancelMatchIds,
    keptMatchIds,
    categorySummary,
    playerStats,
    zeroMatchPlayerIds,
  };
}
