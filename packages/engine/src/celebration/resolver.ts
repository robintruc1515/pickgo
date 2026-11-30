import {
  DEFAULT_CELEBRATION_CONFIG,
  type CelebrationConfigSpec,
  type CelebrationEventRecord,
  type CelebrationRarity,
  type ResolvedCelebrationReward,
} from './types.js';

const VALID_RARITIES = new Set<CelebrationRarity>(['COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC']);

export function normalizeCelebrationRarity(raw?: string | null): CelebrationRarity {
  const upper = (raw ?? 'COMMON').toUpperCase();
  if (upper === 'UNCOMMON') return 'RARE';
  return VALID_RARITIES.has(upper as CelebrationRarity) ? (upper as CelebrationRarity) : 'COMMON';
}

export function resolveCelebrationDuration(
  rarity: CelebrationRarity,
  config: CelebrationConfigSpec = DEFAULT_CELEBRATION_CONFIG,
  reducedMotion = false,
): number {
  if (reducedMotion) return Math.min(2000, config.rarity_durations[rarity] ?? 2000);
  return config.rarity_durations[rarity] ?? DEFAULT_CELEBRATION_CONFIG.rarity_durations[rarity] ?? 3000;
}

export function resolveCelebrationReward(
  event: CelebrationEventRecord,
  config: CelebrationConfigSpec = DEFAULT_CELEBRATION_CONFIG,
  reducedMotion = false,
): ResolvedCelebrationReward {
  const rarity = normalizeCelebrationRarity(event.rarity);
  const p = event.payload ?? {};
  const durationMs = resolveCelebrationDuration(rarity, config, reducedMotion);

  switch (event.event_type) {
    case 'CHAMPION_MOMENT':
      return {
        eventId: event.id,
        eventType: event.event_type,
        rarity,
        durationMs,
        headline: p.title || 'NHÀ VÔ ĐỊCH',
        subtitle: p.tournament_name
          ? `Đăng quang tại ${p.tournament_name}`
          : 'Khoảnh khắc Vô Địch vinh quang trên sân PickGo',
        badgeLabel: event.tournament_tier ? `CHAMPION • ${event.tournament_tier}` : 'CHAMPION MOMENT',
        assetUrl: p.asset_url ?? '/prestige/v1/cups/cup_club_gold.svg',
        iconAsset: p.icon_asset ?? '🏆',
        tournamentTier: event.tournament_tier ?? null,
        titleLevel: null,
        assetKey: p.asset_key ?? null,
        isPreview: Boolean(p.isPreview),
      };

    case 'TROPHY_AWARDED':
      return {
        eventId: event.id,
        eventType: event.event_type,
        rarity,
        durationMs,
        headline: p.title || 'Cúp Danh Dự Giải Đấu',
        subtitle: p.tournament_name
          ? `${p.placement ? `Hạng ${p.placement} • ` : ''}${p.tournament_name}`
          : 'Thành tích Podium được ghi nhận chính thức',
        badgeLabel: event.tournament_tier ? `TROPHY • ${event.tournament_tier}` : 'TROPHY AWARDED',
        assetUrl: p.asset_url ?? '/prestige/v1/cups/cup_club_silver.svg',
        iconAsset: p.icon_asset ?? '🏆',
        tournamentTier: event.tournament_tier ?? null,
        titleLevel: null,
        assetKey: p.asset_key ?? null,
        isPreview: Boolean(p.isPreview),
      };

    case 'TITLE_UNLOCKED':
      return {
        eventId: event.id,
        eventType: event.event_type,
        rarity,
        durationMs,
        headline: p.title || 'Danh Hiệu Mới',
        subtitle: p.club_name
          ? `Vinh danh bởi ${p.club_name}`
          : p.reason || 'Bộ sưu tập Danh hiệu vĩnh viễn PickGo',
        badgeLabel: `${rarity} TITLE${event.title_level ? ` • ${event.title_level}` : ''}`,
        assetUrl: p.asset_url ?? null,
        iconAsset: p.icon_asset ?? '👑',
        tournamentTier: null,
        titleLevel: event.title_level ?? null,
        assetKey: p.asset_key ?? null,
        isPreview: Boolean(p.isPreview),
      };

    case 'FRAME_UNLOCKED':
      return {
        eventId: event.id,
        eventType: event.event_type,
        rarity,
        durationMs,
        headline: p.title || 'Mở Khóa Khung Avatar',
        subtitle: 'Khung trang trí mới đã sẵn sàng trong Tủ Cúp cá nhân',
        badgeLabel: `${rarity} AVATAR FRAME`,
        assetUrl: p.asset_url ?? '/prestige/v1/frames/frame_legendary_champion.svg',
        iconAsset: p.icon_asset ?? '✨',
        tournamentTier: null,
        titleLevel: null,
        assetKey: p.asset_key ?? null,
        isPreview: Boolean(p.isPreview),
      };

    case 'ACHIEVEMENT_APPROVED':
      return {
        eventId: event.id,
        eventType: event.event_type,
        rarity,
        durationMs,
        headline: p.title || 'Thành Tích Đã Xác Minh',
        subtitle: p.result
          ? `Kết quả: ${p.result} đã được Ban quản trị xác thực`
          : 'Hồ sơ thành tích ngoài CLB đã được phê duyệt',
        badgeLabel: 'VERIFIED ACHIEVEMENT',
        assetUrl: p.asset_url ?? '/prestige/v1/cups/award_fairplay_medal.svg',
        iconAsset: p.icon_asset ?? '✅',
        tournamentTier: null,
        titleLevel: null,
        assetKey: p.asset_key ?? null,
        isPreview: Boolean(p.isPreview),
      };
  }
}
