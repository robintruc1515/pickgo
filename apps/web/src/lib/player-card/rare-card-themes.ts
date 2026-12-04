import {
  resolveCollectibleCardTheme,
  type CollectibleCardThemeSpec,
  type PlayerCardTierCode,
} from '../player-card-collectible';

export type BaseCardKey = 'tier_auto' | 'snow_minimal';

export type RareCardKey =
  | 'streak_5'
  | 'streak_10'
  | 'matches_100'
  | 'wins_100'
  | 'clutch_10'
  | 'early_bird_10'
  | 'mythic_immortal';

export type PlayerCardCollectionKey = BaseCardKey | RareCardKey;

export type RareCardFxKind =
  | 'none'
  | 'embers'
  | 'lightning'
  | 'carbon_100'
  | 'golden_laurel'
  | 'frost'
  | 'sunrise'
  | 'mythic_holo';

export type RareCardRarityTier = 'common' | 'rare' | 'epic' | 'mythic';

export interface RareCardThemeMetadata {
  key: PlayerCardCollectionKey;
  shortName: string;
  title: string;
  badgeEmoji: string;
  rarityTier: RareCardRarityTier;
  rarityLabel: string;
  pillText: string;
  unlockRequirement: string;
  fxKind: RareCardFxKind;
  defaultTarget: number;
  glowColor: string;
  chipGradient: string;
  chipBorder: string;
  isRare: boolean;
}

export interface ResolvedCardThemeSpec extends CollectibleCardThemeSpec {
  collectionKey: PlayerCardCollectionKey;
  meta: RareCardThemeMetadata;
  watermarkText: string | null;
  isMythic: boolean;
}

export interface RareCardProgressItem {
  card_key: RareCardKey;
  is_unlocked: boolean;
  current: number;
  target: number;
  progress_label: string;
  unlocked_at: string | null;
  celebrated_at: string | null;
  club_rarity_pct: number | null;
}

export interface RareCardNewlyUnlockedItem {
  card_key: RareCardKey;
  unlocked_at: string;
  club_rarity_pct: number | null;
  progress_label?: string;
}

export interface RareCardStatusPayload {
  profile_id: string | null;
  stats: {
    best_streak: number;
    matches_count: number;
    wins_count: number;
    clutch_wins: number;
    morning_attendance: number;
    total_attendance: number;
    champions_count: number;
    undefeated_season: boolean;
  };
  cards: RareCardProgressItem[];
  newly_unlocked: RareCardNewlyUnlockedItem[];
}

export const RARE_CARD_KEYS: readonly RareCardKey[] = [
  'streak_5',
  'streak_10',
  'matches_100',
  'wins_100',
  'clutch_10',
  'early_bird_10',
  'mythic_immortal',
] as const;

export const CARD_COLLECTION_ORDER: readonly PlayerCardCollectionKey[] = [
  'tier_auto',
  'snow_minimal',
  'streak_5',
  'streak_10',
  'matches_100',
  'wins_100',
  'clutch_10',
  'early_bird_10',
  'mythic_immortal',
] as const;

export const CARD_THEME_METADATA: Record<PlayerCardCollectionKey, RareCardThemeMetadata> = {
  tier_auto: {
    key: 'tier_auto',
    shortName: 'Bậc Vợt',
    title: 'Thẻ Theo Bậc Vợt',
    badgeEmoji: '🎾',
    rarityTier: 'common',
    rarityLabel: 'Mặc định • Tiến hóa theo bậc',
    pillText: 'Thẻ chính thức PickGo',
    unlockRequirement: 'Mở khóa mặc định cho mọi vận động viên CLB',
    fxKind: 'none',
    defaultTarget: 1,
    glowColor: '#16A34A',
    chipGradient: 'linear-gradient(135deg, #0F3D2E, #166534)',
    chipBorder: 'rgba(134, 239, 172, 0.45)',
    isRare: false,
  },
  snow_minimal: {
    key: 'snow_minimal',
    shortName: 'Tối Giản',
    title: 'Sáng Tối Giản',
    badgeEmoji: '⬜',
    rarityTier: 'common',
    rarityLabel: 'Mặc định • Thanh lịch',
    pillText: 'Phiên bản sáng tối giản',
    unlockRequirement: 'Mở khóa mặc định cho mọi vận động viên CLB',
    fxKind: 'none',
    defaultTarget: 1,
    glowColor: '#C9A227',
    chipGradient: 'linear-gradient(135deg, #F8FAFC, #E2E8F0)',
    chipBorder: 'rgba(15, 61, 46, 0.45)',
    isRare: false,
  },
  streak_5: {
    key: 'streak_5',
    shortName: 'Lửa 5 Trận',
    title: 'Ngọn Lửa Chiến Thắng',
    badgeEmoji: '🔥',
    rarityTier: 'rare',
    rarityLabel: 'Hiếm • Thắng 5 liên tiếp',
    pillText: '🔥 Chuỗi thắng 5 trận',
    unlockRequirement: 'Thắng 5 trận liên tiếp tại giải đấu chính thức',
    fxKind: 'embers',
    defaultTarget: 5,
    glowColor: '#EA580C',
    chipGradient: 'linear-gradient(135deg, #431407, #9A3412)',
    chipBorder: 'rgba(251, 146, 60, 0.7)',
    isRare: true,
  },
  streak_10: {
    key: 'streak_10',
    shortName: 'Sấm Sét 10',
    title: 'Sấm Sét Bất Bại',
    badgeEmoji: '⚡',
    rarityTier: 'epic',
    rarityLabel: 'Sử Thi • Bất bại 10 trận',
    pillText: '⚡ Chuỗi 10 / Toàn thắng mùa',
    unlockRequirement: 'Thắng 10 trận liên tiếp hoặc toàn thắng mùa giải chính thức',
    fxKind: 'lightning',
    defaultTarget: 10,
    glowColor: '#0EA5E9',
    chipGradient: 'linear-gradient(135deg, #082F49, #1D4ED8)',
    chipBorder: 'rgba(56, 189, 248, 0.75)',
    isRare: true,
  },
  matches_100: {
    key: 'matches_100',
    shortName: 'Carbon 100',
    title: 'Carbon Thép Bách Chiến',
    badgeEmoji: '🛡️',
    rarityTier: 'rare',
    rarityLabel: 'Hiếm • Cột mốc 100 Trận',
    pillText: '🛡️ Bách chiến 100 trận',
    unlockRequirement: 'Hoàn thành 100 trận tại giải đấu chính thức',
    fxKind: 'carbon_100',
    defaultTarget: 100,
    glowColor: '#94A3B8',
    chipGradient: 'linear-gradient(135deg, #0F172A, #334155)',
    chipBorder: 'rgba(226, 232, 240, 0.7)',
    isRare: true,
  },
  wins_100: {
    key: 'wins_100',
    shortName: 'Vàng 100W',
    title: 'Vàng Đế Vương',
    badgeEmoji: '👑',
    rarityTier: 'epic',
    rarityLabel: 'Sử Thi • 100 Chiến Thắng',
    pillText: '👑 Độc cô cầu bại 100 thắng',
    unlockRequirement: 'Giành 100 trận thắng tại giải đấu chính thức',
    fxKind: 'golden_laurel',
    defaultTarget: 100,
    glowColor: '#EAB308',
    chipGradient: 'linear-gradient(135deg, #422006, #A16207)',
    chipBorder: 'rgba(253, 224, 71, 0.8)',
    isRare: true,
  },
  clutch_10: {
    key: 'clutch_10',
    shortName: 'Băng Giá',
    title: 'Băng Giá Hoàng Gia',
    badgeEmoji: '❄️',
    rarityTier: 'rare',
    rarityLabel: 'Hiếm • Vua Điểm Quyết Định',
    pillText: '❄️ 10 Trận sát nút bản lĩnh',
    unlockRequirement: 'Thắng 10 trận sát nút (chênh ≤ 2 điểm ở set quyết định)',
    fxKind: 'frost',
    defaultTarget: 10,
    glowColor: '#06B6D4',
    chipGradient: 'linear-gradient(135deg, #083344, #0E7490)',
    chipBorder: 'rgba(103, 232, 249, 0.75)',
    isRare: true,
  },
  early_bird_10: {
    key: 'early_bird_10',
    shortName: 'Bình Minh',
    title: 'Bình Minh Sân Đấu',
    badgeEmoji: '🌅',
    rarityTier: 'rare',
    rarityLabel: 'Hiếm • Chinh Phục Bình Minh',
    pillText: '🌅 Chiến binh sáng sớm CLB',
    unlockRequirement: 'Điểm danh 10 buổi trước 08:00 hoặc 20 buổi sinh hoạt CLB',
    fxKind: 'sunrise',
    defaultTarget: 10,
    glowColor: '#FB7185',
    chipGradient: 'linear-gradient(135deg, #4C0519, #9A3412)',
    chipBorder: 'rgba(253, 186, 116, 0.75)',
    isRare: true,
  },
  mythic_immortal: {
    key: 'mythic_immortal',
    shortName: 'Thần Thoại',
    title: 'Hologram Vô Cực',
    badgeEmoji: '🌌',
    rarityTier: 'mythic',
    rarityLabel: 'Thần Thoại • Huyền Thoại Sân Đấu',
    pillText: '🌌 Thần thoại bất tử',
    unlockRequirement: 'Đạt 3 chức vô địch giải đấu hoặc danh hiệu Hall of Fame',
    fxKind: 'mythic_holo',
    defaultTarget: 3,
    glowColor: '#D946EF',
    chipGradient: 'linear-gradient(135deg, #2E1065, #0F3D2E, #701A75)',
    chipBorder: 'rgba(240, 171, 252, 0.85)',
    isRare: true,
  },
};

const RARE_VISUAL_SPECS: Record<RareCardKey, Omit<CollectibleCardThemeSpec, 'id' | 'label'>> = {
  streak_5: {
    bgStops: ['#2A0703', '#5C1408', '#1C0401'],
    outerBorder: '#FB923C',
    innerBorder: 'rgba(253, 186, 116, 0.55)',
    specularTop: 'rgba(254, 215, 170, 0.92)',
    spotlightColor: '#F97316',
    spotlightOpacity: 0.36,
    textPrimary: '#FFF7ED',
    textSecondary: '#FED7AA',
    pillBg: 'rgba(249, 115, 22, 0.24)',
    pillText: '#FFEDD5',
    pillBorder: 'rgba(251, 146, 60, 0.58)',
    statBg: 'rgba(67, 20, 7, 0.52)',
    statBorder: 'rgba(251, 146, 60, 0.38)',
    statValueColor: '#FED7AA',
    accentHex: '#FB923C',
    isLight: false,
    isChampionGold: false,
    hasSunburst: false,
    hasGoldDust: true,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  streak_10: {
    bgStops: ['#040A1E', '#0F1F52', '#060A18'],
    outerBorder: '#38BDF8',
    innerBorder: 'rgba(125, 211, 252, 0.58)',
    specularTop: 'rgba(186, 230, 253, 0.95)',
    spotlightColor: '#0EA5E9',
    spotlightOpacity: 0.34,
    textPrimary: '#F0F9FF',
    textSecondary: '#BAE6FD',
    pillBg: 'rgba(14, 165, 233, 0.22)',
    pillText: '#E0F2FE',
    pillBorder: 'rgba(56, 189, 248, 0.6)',
    statBg: 'rgba(12, 74, 110, 0.42)',
    statBorder: 'rgba(56, 189, 248, 0.36)',
    statValueColor: '#7DD3FC',
    accentHex: '#38BDF8',
    isLight: false,
    isChampionGold: false,
    hasSunburst: false,
    hasGoldDust: false,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  matches_100: {
    bgStops: ['#0F172A', '#1E293B', '#090D16'],
    outerBorder: '#E2E8F0',
    innerBorder: 'rgba(203, 213, 225, 0.52)',
    specularTop: 'rgba(248, 250, 252, 0.92)',
    spotlightColor: '#CBD5E1',
    spotlightOpacity: 0.22,
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    pillBg: 'rgba(148, 163, 184, 0.22)',
    pillText: '#F1F5F9',
    pillBorder: 'rgba(226, 232, 240, 0.52)',
    statBg: 'rgba(15, 23, 42, 0.64)',
    statBorder: 'rgba(203, 213, 225, 0.34)',
    statValueColor: '#F8FAFC',
    accentHex: '#E2E8F0',
    isLight: false,
    isChampionGold: false,
    hasSunburst: false,
    hasGoldDust: false,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  wins_100: {
    bgStops: ['#1A1102', '#3F2A05', '#140C01'],
    outerBorder: '#FDE047',
    innerBorder: 'rgba(250, 204, 21, 0.65)',
    specularTop: 'rgba(254, 249, 195, 0.95)',
    spotlightColor: '#FACC15',
    spotlightOpacity: 0.34,
    textPrimary: '#FEFCE8',
    textSecondary: '#FEF08A',
    pillBg: 'rgba(234, 179, 8, 0.25)',
    pillText: '#FEF08A',
    pillBorder: 'rgba(253, 224, 71, 0.68)',
    statBg: 'rgba(66, 32, 6, 0.52)',
    statBorder: 'rgba(253, 224, 71, 0.4)',
    statValueColor: '#FDE047',
    accentHex: '#FACC15',
    isLight: false,
    isChampionGold: true,
    hasSunburst: true,
    hasGoldDust: true,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  clutch_10: {
    bgStops: ['#021B24', '#083344', '#02151C'],
    outerBorder: '#22D3EE',
    innerBorder: 'rgba(103, 232, 249, 0.55)',
    specularTop: 'rgba(207, 250, 254, 0.94)',
    spotlightColor: '#06B6D4',
    spotlightOpacity: 0.3,
    textPrimary: '#ECFEFF',
    textSecondary: '#A5F3FC',
    pillBg: 'rgba(6, 182, 212, 0.22)',
    pillText: '#CFFAFE',
    pillBorder: 'rgba(34, 211, 238, 0.56)',
    statBg: 'rgba(8, 51, 68, 0.5)',
    statBorder: 'rgba(103, 232, 249, 0.36)',
    statValueColor: '#67E8F9',
    accentHex: '#22D3EE',
    isLight: false,
    isChampionGold: false,
    hasSunburst: false,
    hasGoldDust: false,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  early_bird_10: {
    bgStops: ['#2A0A1E', '#5E1B2B', '#231005'],
    outerBorder: '#FB7185',
    innerBorder: 'rgba(253, 186, 116, 0.58)',
    specularTop: 'rgba(254, 215, 170, 0.94)',
    spotlightColor: '#FB923C',
    spotlightOpacity: 0.34,
    textPrimary: '#FFF1F2',
    textSecondary: '#FED7AA',
    pillBg: 'rgba(251, 113, 133, 0.24)',
    pillText: '#FFE4E6',
    pillBorder: 'rgba(253, 186, 116, 0.58)',
    statBg: 'rgba(76, 5, 25, 0.45)',
    statBorder: 'rgba(253, 186, 116, 0.36)',
    statValueColor: '#FDBA74',
    accentHex: '#FDBA74',
    isLight: false,
    isChampionGold: false,
    hasSunburst: true,
    hasGoldDust: false,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  mythic_immortal: {
    bgStops: ['#180B2E', '#0D2B24', '#2C1222'],
    outerBorder: '#F0ABFC',
    innerBorder: 'rgba(103, 232, 249, 0.6)',
    specularTop: 'rgba(250, 232, 255, 0.96)',
    spotlightColor: '#E879F9',
    spotlightOpacity: 0.36,
    textPrimary: '#FFFFFF',
    textSecondary: '#F5D0FE',
    pillBg: 'rgba(217, 70, 239, 0.25)',
    pillText: '#FAE8FF',
    pillBorder: 'rgba(240, 171, 252, 0.72)',
    statBg: 'rgba(46, 16, 101, 0.48)',
    statBorder: 'rgba(240, 171, 252, 0.42)',
    statValueColor: '#F5D0FE',
    accentHex: '#F0ABFC',
    isLight: false,
    isChampionGold: true,
    hasSunburst: true,
    hasGoldDust: true,
    hasHolographic: true,
    hasDiagonalSheen: true,
  },
};

export function isRareCardKey(key: string | null | undefined): key is RareCardKey {
  return Boolean(key && (RARE_CARD_KEYS as readonly string[]).includes(key));
}

export function normalizeCardCollectionKey(
  variant: string | null | undefined,
): PlayerCardCollectionKey {
  if (!variant) return 'tier_auto';
  if (isRareCardKey(variant)) return variant;
  if (variant === 'minimal' || variant === 'snow_minimal') return 'snow_minimal';
  return 'tier_auto';
}

export function resolveCardVisualSpec(
  collectionKey: PlayerCardCollectionKey,
  tierCode: PlayerCardTierCode,
): ResolvedCardThemeSpec {
  const meta = CARD_THEME_METADATA[collectionKey];
  if (collectionKey === 'tier_auto' || collectionKey === 'snow_minimal') {
    const baseSpec = resolveCollectibleCardTheme(
      collectionKey === 'snow_minimal' ? 'minimal' : 'classic',
      tierCode,
    );
    return {
      ...baseSpec,
      collectionKey,
      meta,
      watermarkText: null,
      isMythic: false,
    };
  }

  const rareSpec = RARE_VISUAL_SPECS[collectionKey];
  return {
    ...rareSpec,
    id: collectionKey,
    label: meta.title,
    collectionKey,
    meta,
    watermarkText: collectionKey === 'matches_100' ? '100' : null,
    isMythic: collectionKey === 'mythic_immortal',
  };
}

export function computeBestWinStreak(
  chronologicalResults: ReadonlyArray<{ isWin: boolean }>,
): number {
  let current = 0;
  let best = 0;
  for (const r of chronologicalResults) {
    if (r.isWin) {
      current += 1;
      if (current > best) best = current;
    } else {
      current = 0;
    }
  }
  return best;
}

export function isClutchWin(
  decidingSets: ReadonlyArray<{ myScore: number; oppScore: number }>,
  isWin: boolean,
): boolean {
  if (!isWin || decidingSets.length === 0) return false;
  const lastSet = decidingSets[decidingSets.length - 1];
  const diff = lastSet.myScore - lastSet.oppScore;
  return diff >= 1 && diff <= 2;
}

export interface RareCardMetricsInput {
  bestStreak: number;
  matchesCount: number;
  winsCount: number;
  clutchWins: number;
  morningAttendance: number;
  totalAttendance: number;
  championsCount: number;
  undefeatedSeason?: boolean;
  hasHallOfFame?: boolean;
  hasMatches100Title?: boolean;
  hasWins100Title?: boolean;
  hasEarlyBirdTitle?: boolean;
}

export function evaluateRareCardUnlocks(
  input: RareCardMetricsInput,
): RareCardProgressItem[] {
  const streak5Unlocked = input.bestStreak >= 5;
  const streak10Unlocked = input.bestStreak >= 10 || Boolean(input.undefeatedSeason);
  const matches100Unlocked = input.matchesCount >= 100 || Boolean(input.hasMatches100Title);
  const wins100Unlocked = input.winsCount >= 100 || Boolean(input.hasWins100Title);
  const clutch10Unlocked = input.clutchWins >= 10;
  const earlyBirdUnlocked =
    input.morningAttendance >= 10 ||
    input.totalAttendance >= 20 ||
    Boolean(input.hasEarlyBirdTitle);
  const mythicUnlocked = input.championsCount >= 3 || Boolean(input.hasHallOfFame);

  return [
    {
      card_key: 'streak_5',
      is_unlocked: streak5Unlocked,
      current: Math.max(input.bestStreak, streak5Unlocked ? 5 : 0),
      target: 5,
      progress_label: `Thắng ${Math.min(input.bestStreak, 5)}/5 trận liên tiếp tại giải đấu`,
      unlocked_at: null,
      celebrated_at: null,
      club_rarity_pct: null,
    },
    {
      card_key: 'streak_10',
      is_unlocked: streak10Unlocked,
      current: Math.max(input.bestStreak, streak10Unlocked ? 10 : 0),
      target: 10,
      progress_label: input.undefeatedSeason
        ? 'Đạt thành tích toàn thắng mùa giải chính thức'
        : `Thắng ${Math.min(input.bestStreak, 10)}/10 trận liên tiếp tại giải đấu`,
      unlocked_at: null,
      celebrated_at: null,
      club_rarity_pct: null,
    },
    {
      card_key: 'matches_100',
      is_unlocked: matches100Unlocked,
      current: Math.max(input.matchesCount, matches100Unlocked ? 100 : 0),
      target: 100,
      progress_label: `Hoàn thành ${Math.min(input.matchesCount, 100)}/100 trận giải đấu chính thức`,
      unlocked_at: null,
      celebrated_at: null,
      club_rarity_pct: null,
    },
    {
      card_key: 'wins_100',
      is_unlocked: wins100Unlocked,
      current: Math.max(input.winsCount, wins100Unlocked ? 100 : 0),
      target: 100,
      progress_label: `Giành ${Math.min(input.winsCount, 100)}/100 trận thắng chính thức`,
      unlocked_at: null,
      celebrated_at: null,
      club_rarity_pct: null,
    },
    {
      card_key: 'clutch_10',
      is_unlocked: clutch10Unlocked,
      current: Math.max(input.clutchWins, clutch10Unlocked ? 10 : 0),
      target: 10,
      progress_label: `Thắng ${Math.min(input.clutchWins, 10)}/10 trận sát nút (chênh ≤ 2 điểm)`,
      unlocked_at: null,
      celebrated_at: null,
      club_rarity_pct: null,
    },
    {
      card_key: 'early_bird_10',
      is_unlocked: earlyBirdUnlocked,
      current: Math.max(input.morningAttendance, earlyBirdUnlocked ? 10 : 0),
      target: 10,
      progress_label: `Điểm danh ${Math.min(input.morningAttendance, 10)}/10 buổi sáng trước 08:00 (${Math.min(input.totalAttendance, 20)}/20 tổng buổi)`,
      unlocked_at: null,
      celebrated_at: null,
      club_rarity_pct: null,
    },
    {
      card_key: 'mythic_immortal',
      is_unlocked: mythicUnlocked,
      current: Math.max(input.championsCount, mythicUnlocked ? 3 : 0),
      target: 3,
      progress_label: input.hasHallOfFame
        ? 'Đã ghi danh Ngôi đền Huyền thoại CLB'
        : `Đạt ${Math.min(input.championsCount, 3)}/3 chức vô địch giải đấu`,
      unlocked_at: null,
      celebrated_at: null,
      club_rarity_pct: null,
    },
  ];
}

export function formatClubRarityLabel(pct: number | null | undefined): string {
  if (pct == null || Number.isNaN(pct)) return 'Thẻ sưu tầm độc quyền PickGo';
  if (pct <= 0) return 'Chưa thành viên CLB nào sở hữu — Hãy là người đầu tiên!';
  return `Chỉ ${pct.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}% thành viên CLB sở hữu`;
}
