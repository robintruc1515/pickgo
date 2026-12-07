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

export type RareCardRarityTier =
  | 'common'
  | 'uncommon'
  | 'rare'
  | 'epic'
  | 'legendary'
  | 'mythic';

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
  unlocked?: boolean;
  current: number;
  current_value?: number;
  target: number;
  target_value?: number;
  progress_pct?: number;
  newly_unlocked?: boolean;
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
    title: 'Ngọn Lửa Bất Bại',
    badgeEmoji: '🔥',
    rarityTier: 'rare',
    rarityLabel: 'Hiếm • Ngọn Lửa Bất Bại',
    pillText: '🔥 Ngọn Lửa Bất Bại',
    unlockRequirement: 'Thắng 5 trận liên tiếp hoặc bất bại 1 mùa Round Robin chính thức',
    fxKind: 'embers',
    defaultTarget: 5,
    glowColor: '#C81E3A',
    chipGradient: 'linear-gradient(135deg, #18181B, #4C0D19, #C81E3A)',
    chipBorder: 'rgba(251, 113, 133, 0.72)',
    isRare: true,
  },
  streak_10: {
    key: 'streak_10',
    shortName: 'Lôi Đình 10',
    title: 'Lôi Đình Toàn Thắng',
    badgeEmoji: '⚡',
    rarityTier: 'epic',
    rarityLabel: 'Sử Thi • Lôi Đình Toàn Thắng',
    pillText: '⚡ Lôi Đình Toàn Thắng',
    unlockRequirement: 'Thắng 10 trận liên tiếp, Back-to-Back hoặc toàn thắng mùa giải chính thức',
    fxKind: 'lightning',
    defaultTarget: 10,
    glowColor: '#8B5CF6',
    chipGradient: 'linear-gradient(135deg, #060B24, #1E1B4B, #4C1D95)',
    chipBorder: 'rgba(167, 139, 250, 0.78)',
    isRare: true,
  },
  matches_100: {
    key: 'matches_100',
    shortName: 'Bách Chiến',
    title: 'Chiến Binh Bách Chiến',
    badgeEmoji: '🛡️',
    rarityTier: 'epic',
    rarityLabel: 'Sử Thi • Chiến Binh Bách Chiến',
    pillText: '🛡️ Chiến Binh Bách Chiến 100',
    unlockRequirement: 'Hoàn thành 100 trận tại giải đấu chính thức',
    fxKind: 'carbon_100',
    defaultTarget: 100,
    glowColor: '#C9A227',
    chipGradient: 'linear-gradient(135deg, #0A0D12, #181E28)',
    chipBorder: 'rgba(201, 162, 39, 0.78)',
    isRare: true,
  },
  wins_100: {
    key: 'wins_100',
    shortName: 'Hoàng Kim 100W',
    title: 'Bách Thắng Hoàng Kim',
    badgeEmoji: '👑',
    rarityTier: 'legendary',
    rarityLabel: 'Huyền Thoại • Bách Thắng Hoàng Kim',
    pillText: '👑 Bách Thắng Hoàng Kim',
    unlockRequirement: 'Giành 100 trận thắng tại giải đấu chính thức',
    fxKind: 'golden_laurel',
    defaultTarget: 100,
    glowColor: '#C9A227',
    chipGradient: 'linear-gradient(135deg, #071D15, #0F3D2E, #165B43)',
    chipBorder: 'rgba(253, 224, 71, 0.85)',
    isRare: true,
  },
  clutch_10: {
    key: 'clutch_10',
    shortName: 'Băng Giá',
    title: 'Trái Tim Băng Giá',
    badgeEmoji: '❄️',
    rarityTier: 'rare',
    rarityLabel: 'Hiếm • Trái Tim Băng Giá',
    pillText: '❄️ Trái Tim Băng Giá',
    unlockRequirement: 'Thắng 10 trận sát nút (chênh ≤ 2 điểm ở set quyết định)',
    fxKind: 'frost',
    defaultTarget: 10,
    glowColor: '#BAE6FD',
    chipGradient: 'linear-gradient(135deg, #0B1E2B, #164E63, #0F293A)',
    chipBorder: 'rgba(226, 232, 240, 0.78)',
    isRare: true,
  },
  early_bird_10: {
    key: 'early_bird_10',
    shortName: 'Gáy Sớm',
    title: 'Bình Minh Gáy Sớm',
    badgeEmoji: '🌅',
    rarityTier: 'uncommon',
    rarityLabel: 'Ít Gặp • Bình Minh Gáy Sớm',
    pillText: '🌅 Bình Minh Gáy Sớm',
    unlockRequirement: 'Điểm danh 10 buổi trước 08:00 hoặc 20 buổi sinh hoạt CLB',
    fxKind: 'sunrise',
    defaultTarget: 10,
    glowColor: '#F59E0B',
    chipGradient: 'linear-gradient(135deg, #0B2E22, #165B43, #B45309)',
    chipBorder: 'rgba(253, 230, 138, 0.78)',
    isRare: true,
  },
  mythic_immortal: {
    key: 'mythic_immortal',
    shortName: 'Bất Tử',
    title: 'Huyền Thoại Bất Tử',
    badgeEmoji: '🌌',
    rarityTier: 'mythic',
    rarityLabel: 'Thần Thoại • Huyền Thoại Bất Tử',
    pillText: '🌌 Huyền Thoại Bất Tử',
    unlockRequirement: 'Đạt 3 chức vô địch giải đấu hoặc danh hiệu Hall of Fame',
    fxKind: 'mythic_holo',
    defaultTarget: 3,
    glowColor: '#C81E3A',
    chipGradient: 'linear-gradient(135deg, #0C0910, #2D0F1D, #1C0D14)',
    chipBorder: 'rgba(244, 184, 168, 0.88)',
    isRare: true,
  },
};

const RARE_VISUAL_SPECS: Record<RareCardKey, Omit<CollectibleCardThemeSpec, 'id' | 'label'>> = {
  streak_5: {
    bgStops: ['#18181B', '#4C0D19', '#C81E3A'],
    outerBorder: '#FB7185',
    innerBorder: '#F97316',
    specularTop: 'rgba(254, 205, 211, 0.94)',
    spotlightColor: '#C81E3A',
    spotlightOpacity: 0.38,
    textPrimary: '#FFF1F2',
    textSecondary: '#FED7AA',
    pillBg: 'rgba(200, 30, 58, 0.28)',
    pillText: '#FFE4E6',
    pillBorder: 'rgba(251, 113, 133, 0.65)',
    statBg: 'rgba(24, 24, 27, 0.62)',
    statBorder: 'rgba(249, 115, 22, 0.42)',
    statValueColor: '#FDBA74',
    accentHex: '#FB7185',
    isLight: false,
    isChampionGold: false,
    hasSunburst: false,
    hasGoldDust: true,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  streak_10: {
    bgStops: ['#060B24', '#1E1B4B', '#4C1D95'],
    outerBorder: '#A78BFA',
    innerBorder: '#38BDF8',
    specularTop: 'rgba(221, 214, 254, 0.95)',
    spotlightColor: '#8B5CF6',
    spotlightOpacity: 0.36,
    textPrimary: '#F5F3FF',
    textSecondary: '#C4B5FD',
    pillBg: 'rgba(139, 92, 246, 0.26)',
    pillText: '#EDE9FE',
    pillBorder: 'rgba(167, 139, 250, 0.65)',
    statBg: 'rgba(15, 16, 48, 0.56)',
    statBorder: 'rgba(56, 189, 248, 0.4)',
    statValueColor: '#A78BFA',
    accentHex: '#38BDF8',
    isLight: false,
    isChampionGold: false,
    hasSunburst: false,
    hasGoldDust: false,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  matches_100: {
    bgStops: ['#0A0D12', '#181E28', '#090B10'],
    outerBorder: '#C9A227',
    innerBorder: '#FDE68A',
    specularTop: 'rgba(253, 230, 138, 0.94)',
    spotlightColor: '#C9A227',
    spotlightOpacity: 0.24,
    textPrimary: '#F8FAFC',
    textSecondary: '#FDE68A',
    pillBg: 'rgba(201, 162, 39, 0.2)',
    pillText: '#FEF3C7',
    pillBorder: 'rgba(201, 162, 39, 0.58)',
    statBg: 'rgba(10, 13, 18, 0.72)',
    statBorder: 'rgba(201, 162, 39, 0.42)',
    statValueColor: '#FDE68A',
    accentHex: '#C9A227',
    isLight: false,
    isChampionGold: false,
    hasSunburst: false,
    hasGoldDust: false,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  wins_100: {
    bgStops: ['#071D15', '#0F3D2E', '#165B43'],
    outerBorder: '#C9A227',
    innerBorder: '#FDE047',
    specularTop: 'rgba(254, 249, 195, 0.96)',
    spotlightColor: '#FDE047',
    spotlightOpacity: 0.34,
    textPrimary: '#FFFFFF',
    textSecondary: '#FEF08A',
    pillBg: 'rgba(201, 162, 39, 0.26)',
    pillText: '#FEF08A',
    pillBorder: 'rgba(253, 224, 71, 0.72)',
    statBg: 'rgba(7, 29, 21, 0.62)',
    statBorder: 'rgba(253, 224, 71, 0.46)',
    statValueColor: '#FDE047',
    accentHex: '#FDE047',
    isLight: false,
    isChampionGold: true,
    hasSunburst: true,
    hasGoldDust: true,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  clutch_10: {
    bgStops: ['#0B1E2B', '#164E63', '#0F293A'],
    outerBorder: '#E2E8F0',
    innerBorder: '#BAE6FD',
    specularTop: 'rgba(241, 245, 249, 0.95)',
    spotlightColor: '#BAE6FD',
    spotlightOpacity: 0.32,
    textPrimary: '#F0F9FF',
    textSecondary: '#BAE6FD',
    pillBg: 'rgba(186, 230, 253, 0.2)',
    pillText: '#E0F2FE',
    pillBorder: 'rgba(226, 232, 240, 0.6)',
    statBg: 'rgba(11, 30, 43, 0.56)',
    statBorder: 'rgba(186, 230, 253, 0.38)',
    statValueColor: '#BAE6FD',
    accentHex: '#E2E8F0',
    isLight: false,
    isChampionGold: false,
    hasSunburst: false,
    hasGoldDust: false,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  early_bird_10: {
    bgStops: ['#0B2E22', '#165B43', '#B45309'],
    outerBorder: '#FDE68A',
    innerBorder: '#FB923C',
    specularTop: 'rgba(254, 243, 199, 0.94)',
    spotlightColor: '#F59E0B',
    spotlightOpacity: 0.34,
    textPrimary: '#FFFBEB',
    textSecondary: '#FDE68A',
    pillBg: 'rgba(245, 158, 11, 0.24)',
    pillText: '#FEF3C7',
    pillBorder: 'rgba(253, 230, 138, 0.62)',
    statBg: 'rgba(11, 46, 34, 0.56)',
    statBorder: 'rgba(253, 230, 138, 0.42)',
    statValueColor: '#FDE68A',
    accentHex: '#FDE68A',
    isLight: false,
    isChampionGold: false,
    hasSunburst: true,
    hasGoldDust: false,
    hasHolographic: false,
    hasDiagonalSheen: true,
  },
  mythic_immortal: {
    bgStops: ['#0C0910', '#2D0F1D', '#1C0D14'],
    outerBorder: '#F4B8A8',
    innerBorder: '#C81E3A',
    specularTop: 'rgba(254, 226, 226, 0.96)',
    spotlightColor: '#C81E3A',
    spotlightOpacity: 0.38,
    textPrimary: '#FFFFFF',
    textSecondary: '#FBCFE8',
    pillBg: 'rgba(200, 30, 58, 0.28)',
    pillText: '#FFE4E6',
    pillBorder: 'rgba(244, 184, 168, 0.78)',
    statBg: 'rgba(12, 9, 16, 0.62)',
    statBorder: 'rgba(244, 184, 168, 0.48)',
    statValueColor: '#F4B8A8',
    accentHex: '#F4B8A8',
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
  hasBackToBackTitle?: boolean;
  hasMatches100Title?: boolean;
  hasWins100Title?: boolean;
  hasEarlyBirdTitle?: boolean;
}

export function normalizeRareCardProgressItem(
  raw: Record<string, unknown> | null | undefined,
): RareCardProgressItem | null {
  if (!raw || !isRareCardKey(typeof raw.card_key === 'string' ? raw.card_key : null)) {
    return null;
  }
  const cardKey = raw.card_key as RareCardKey;
  const meta = CARD_THEME_METADATA[cardKey];
  const unlocked = Boolean(raw.unlocked ?? raw.is_unlocked);
  const target = Math.max(
    1,
    Number(raw.target_value ?? raw.target ?? meta.defaultTarget) || meta.defaultTarget,
  );
  const current = Math.max(0, Number(raw.current_value ?? raw.current ?? 0) || 0);
  const computedPct = unlocked
    ? 100
    : Math.min(100, Math.max(0, Math.round((Math.min(current, target) / target) * 100)));
  const progressPct =
    typeof raw.progress_pct === 'number' && !Number.isNaN(raw.progress_pct)
      ? Math.min(100, Math.max(0, Math.round(raw.progress_pct)))
      : computedPct;

  return {
    card_key: cardKey,
    is_unlocked: unlocked,
    unlocked,
    current,
    current_value: Math.min(current, target),
    target,
    target_value: target,
    progress_pct: progressPct,
    newly_unlocked: Boolean(raw.newly_unlocked),
    progress_label:
      typeof raw.progress_label === 'string' && raw.progress_label.trim()
        ? raw.progress_label
        : meta.unlockRequirement,
    unlocked_at: typeof raw.unlocked_at === 'string' ? raw.unlocked_at : null,
    celebrated_at: typeof raw.celebrated_at === 'string' ? raw.celebrated_at : null,
    club_rarity_pct:
      typeof raw.club_rarity_pct === 'number' && !Number.isNaN(raw.club_rarity_pct)
        ? raw.club_rarity_pct
        : null,
  };
}

export function evaluateRareCardUnlocks(
  input: RareCardMetricsInput,
): RareCardProgressItem[] {
  const streak5Unlocked = input.bestStreak >= 5 || Boolean(input.undefeatedSeason);
  const streak10Unlocked =
    input.bestStreak >= 10 ||
    Boolean(input.hasBackToBackTitle) ||
    Boolean(input.undefeatedSeason);
  const matches100Unlocked = input.matchesCount >= 100 || Boolean(input.hasMatches100Title);
  const wins100Unlocked = input.winsCount >= 100 || Boolean(input.hasWins100Title);
  const clutch10Unlocked = input.clutchWins >= 10;
  const earlyBirdUnlocked =
    input.morningAttendance >= 10 ||
    input.totalAttendance >= 20 ||
    Boolean(input.hasEarlyBirdTitle);
  const mythicUnlocked = input.championsCount >= 3 || Boolean(input.hasHallOfFame);

  const buildItem = (
    cardKey: RareCardKey,
    unlocked: boolean,
    rawCurrent: number,
    target: number,
    progressLabel: string,
  ): RareCardProgressItem => {
    const current = Math.max(rawCurrent, unlocked ? target : 0);
    const clampedCurrent = Math.min(current, target);
    const progressPct = unlocked
      ? 100
      : Math.min(100, Math.max(0, Math.round((clampedCurrent / Math.max(1, target)) * 100)));
    return {
      card_key: cardKey,
      is_unlocked: unlocked,
      unlocked,
      current,
      current_value: clampedCurrent,
      target,
      target_value: target,
      progress_pct: progressPct,
      newly_unlocked: false,
      progress_label: progressLabel,
      unlocked_at: null,
      celebrated_at: null,
      club_rarity_pct: null,
    };
  };

  return [
    buildItem(
      'streak_5',
      streak5Unlocked,
      input.bestStreak,
      5,
      input.undefeatedSeason
        ? 'Bất bại trọn vẹn mùa giải chính thức'
        : `Thắng ${Math.min(input.bestStreak, 5)}/5 trận liên tiếp tại giải đấu`,
    ),
    buildItem(
      'streak_10',
      streak10Unlocked,
      input.bestStreak,
      10,
      input.hasBackToBackTitle
        ? 'Đạt danh hiệu Đương kim Vô địch liên tiếp'
        : input.undefeatedSeason
          ? 'Đạt thành tích toàn thắng mùa giải chính thức'
          : `Thắng ${Math.min(input.bestStreak, 10)}/10 trận liên tiếp tại giải đấu`,
    ),
    buildItem(
      'matches_100',
      matches100Unlocked,
      input.matchesCount,
      100,
      `Hoàn thành ${Math.min(input.matchesCount, 100)}/100 trận giải đấu chính thức`,
    ),
    buildItem(
      'wins_100',
      wins100Unlocked,
      input.winsCount,
      100,
      `Giành ${Math.min(input.winsCount, 100)}/100 trận thắng chính thức`,
    ),
    buildItem(
      'clutch_10',
      clutch10Unlocked,
      input.clutchWins,
      10,
      `Thắng ${Math.min(input.clutchWins, 10)}/10 trận sát nút (chênh ≤ 2 điểm)`,
    ),
    buildItem(
      'early_bird_10',
      earlyBirdUnlocked,
      input.morningAttendance,
      10,
      `Điểm danh ${Math.min(input.morningAttendance, 10)}/10 buổi sáng trước 08:00 (${Math.min(input.totalAttendance, 20)}/20 tổng buổi)`,
    ),
    buildItem(
      'mythic_immortal',
      mythicUnlocked,
      input.championsCount,
      3,
      input.hasHallOfFame
        ? 'Đã ghi danh Ngôi đền Huyền thoại CLB'
        : `Đạt ${Math.min(input.championsCount, 3)}/3 chức vô địch giải đấu`,
    ),
  ];
}

export function formatClubRarityLabel(pct: number | null | undefined): string {
  if (pct == null || Number.isNaN(pct)) return 'Thẻ sưu tầm độc quyền PickGo';
  if (pct <= 0) return 'Chưa thành viên CLB nào sở hữu — Hãy là người đầu tiên!';
  return `Chỉ ${pct.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}% thành viên CLB sở hữu`;
}
