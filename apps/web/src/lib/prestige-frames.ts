import { resolveMediaUrl } from './media/storage-adapter';

export type PrestigeFrameKey =
  | 'frame_default'
  | 'frame_uncommon_rising'
  | 'frame_rare_elite'
  | 'frame_epic_mvp'
  | 'frame_club_legend'
  | 'frame_legendary_champion'
  | 'frame_mythic_prestige';

export type PrestigeFrameRarity =
  | 'common'
  | 'uncommon'
  | 'rare'
  | 'epic'
  | 'legendary'
  | 'mythic';

export interface PrestigeFrameCatalogItem {
  assetKey: PrestigeFrameKey;
  name: string;
  rarity: PrestigeFrameRarity;
  rarityLabel: string;
  description: string;
  unlockRequirement: string;
  shortHint: string;
  targetValue: number;
  hasGlint: boolean;
  hasMythicHolo: boolean;
  hasCrownOrWings: boolean;
}

export const PRESTIGE_FRAME_CATALOG: readonly PrestigeFrameCatalogItem[] = [
  {
    assetKey: 'frame_default',
    name: 'Nhôm Phay Tối Giản',
    rarity: 'common',
    rarityLabel: 'Phổ thông',
    description: 'Viền nhôm phay xước thanh lịch, tương phản sắc nét trên mọi giao diện.',
    unlockRequirement: 'Mở sẵn cho toàn bộ thành viên PickGo.',
    shortHint: 'Mặc định',
    targetValue: 1,
    hasGlint: false,
    hasMythicHolo: false,
    hasCrownOrWings: false,
  },
  {
    assetKey: 'frame_uncommon_rising',
    name: 'Bạc Xanh Khởi Hành',
    rarity: 'uncommon',
    rarityLabel: 'Không phổ biến',
    description: 'Bạc phay xước kết hợp rãnh men xanh ngọc và huy hiệu bóng Pickleball mạ bạc.',
    unlockRequirement: 'Ghi nhận trận thắng đầu tiên, dự giải đầu tiên hoặc đạt 10 trận chính thức.',
    shortHint: '10 trận / Thắng đầu',
    targetValue: 10,
    hasGlint: false,
    hasMythicHolo: false,
    hasCrownOrWings: false,
  },
  {
    assetKey: 'frame_rare_elite',
    name: 'Bạc Gương Cobalt',
    rarity: 'rare',
    rarityLabel: 'Hiếm',
    description: 'Vòng kép bạc gương phản chiếu cùng tinh thể xanh cobalt vát cạnh.',
    unlockRequirement: 'Đạt mốc 50 trận chính thức, 10 giải đấu hoặc 5 lần góp mặt Chung kết.',
    shortHint: '50 trận / 5 Chung kết',
    targetValue: 50,
    hasGlint: false,
    hasMythicHolo: false,
    hasCrownOrWings: true,
  },
  {
    assetKey: 'frame_epic_mvp',
    name: 'Tím Hoàng Gia Ánh Kim',
    rarity: 'epic',
    rarityLabel: 'Sử thi',
    description: 'Men tím hoàng gia viền vàng 24K, hai dải nguyệt quế đúc nổi và ngôi sao 5 cánh.',
    unlockRequirement: 'Nhận danh hiệu MVP, Fair Play hoặc cán mốc 100 trận chính thức.',
    shortHint: 'MVP / 100 trận',
    targetValue: 100,
    hasGlint: true,
    hasMythicHolo: false,
    hasCrownOrWings: false,
  },
  {
    assetKey: 'frame_club_legend',
    name: 'Khiên Xanh Hoàng Kim CLB',
    rarity: 'legendary',
    rarityLabel: 'Huyền thoại',
    description: 'Men xanh thông sâu kết hợp khung kiến trúc vàng Champagne và khiên danh dự CLB.',
    unlockRequirement: 'Được CLB vinh danh Huyền thoại CLB hoặc ghi dấu đóng góp nổi bật dài lâu.',
    shortHint: 'Huyền thoại CLB',
    targetValue: 1,
    hasGlint: true,
    hasMythicHolo: false,
    hasCrownOrWings: false,
  },
  {
    assetKey: 'frame_legendary_champion',
    name: 'Vàng Ròng Nhà Vô Địch',
    rarity: 'legendary',
    rarityLabel: 'Huyền thoại',
    description: 'Nguyệt quế vàng Champagne 24K đính đá Ruby đỏ thẫm trên đỉnh vương miện.',
    unlockRequirement: 'Đạt Cúp Vô địch giải chính thức hoặc 100 trận thắng để sở hữu vĩnh viễn.',
    shortHint: 'Vô địch / 100 thắng',
    targetValue: 100,
    hasGlint: true,
    hasMythicHolo: false,
    hasCrownOrWings: true,
  },
  {
    assetKey: 'frame_mythic_prestige',
    name: 'Vàng Đỏ Thần Thoại',
    rarity: 'mythic',
    rarityLabel: 'Thần thoại',
    description: 'Vàng ròng kết hợp vàng hồng đa tầng tỏa cánh, khảm đá Ruby và vương miện sao đỉnh.',
    unlockRequirement: 'Bảo vệ ngôi Vô địch liên tiếp (Back-to-Back) hoặc ghi danh Đại sảnh Danh vọng.',
    shortHint: 'Vô địch liên tiếp',
    targetValue: 2,
    hasGlint: true,
    hasMythicHolo: true,
    hasCrownOrWings: true,
  },
] as const;

const CATALOG_BY_KEY = new Map<PrestigeFrameKey, PrestigeFrameCatalogItem>(
  PRESTIGE_FRAME_CATALOG.map((item) => [item.assetKey, item]),
);

const KNOWN_KEY_SET = new Set<string>(PRESTIGE_FRAME_CATALOG.map((item) => item.assetKey));

export function getFrameRarityLabelVi(rarity?: string | null): string {
  switch ((rarity ?? 'common').toLowerCase()) {
    case 'uncommon':
      return 'Không phổ biến';
    case 'rare':
      return 'Hiếm';
    case 'epic':
      return 'Sử thi';
    case 'legendary':
      return 'Huyền thoại';
    case 'mythic':
      return 'Thần thoại';
    default:
      return 'Phổ thông';
  }
}

export function normalizePrestigeFrameKey(
  key?: string | null,
  rarity?: string | null,
): PrestigeFrameKey {
  if (key && KNOWN_KEY_SET.has(key)) {
    return key as PrestigeFrameKey;
  }
  if (key === 'frame_common_pine' || key === 'default') {
    return 'frame_default';
  }
  switch ((rarity ?? '').toLowerCase()) {
    case 'mythic':
      return 'frame_mythic_prestige';
    case 'legendary':
      return 'frame_legendary_champion';
    case 'epic':
      return 'frame_epic_mvp';
    case 'rare':
      return 'frame_rare_elite';
    case 'uncommon':
      return 'frame_uncommon_rising';
    default:
      return 'frame_default';
  }
}

export function getFrameCatalogMeta(
  key?: string | null,
  rarity?: string | null,
): PrestigeFrameCatalogItem {
  const normalized = normalizePrestigeFrameKey(key, rarity);
  return CATALOG_BY_KEY.get(normalized) ?? PRESTIGE_FRAME_CATALOG[0]!;
}

export function isGlintFrameKey(key?: string | null): boolean {
  if (!key || !KNOWN_KEY_SET.has(key)) return false;
  return Boolean(CATALOG_BY_KEY.get(key as PrestigeFrameKey)?.hasGlint);
}

export function isMythicHoloFrameKey(key?: string | null): boolean {
  return key === 'frame_mythic_prestige';
}

export function isCompactAvatarSize(size?: string | null): boolean {
  return size === 'xs' || size === 'sm';
}

export function resolvePrestigeFrameCandidates(
  frame?: { key?: string | null; asset_url?: string | null } | null,
): string[] {
  const key = frame?.key;
  if (!key || key === 'frame_default' || key === 'frame_common_pine') {
    return [];
  }

  const candidates: string[] = [];
  const rawUrl = frame?.asset_url?.trim();
  if (rawUrl && /\.(png|webp)(\?.*)?$/i.test(rawUrl)) {
    candidates.push(resolveMediaUrl(rawUrl) ?? rawUrl);
  }
  return candidates;
}

export interface FrameProgressStats {
  matchesPlayed: number;
  matchesWon: number;
  championCount: number;
  clubLegendCount: number;
  isOwned: boolean;
}

export function computeFrameProgress(
  key: PrestigeFrameKey,
  stats: FrameProgressStats,
): { current: number; target: number; pct: number; label: string } {
  const meta = getFrameCatalogMeta(key);
  if (stats.isOwned || key === 'frame_default') {
    return {
      current: meta.targetValue,
      target: meta.targetValue,
      pct: 100,
      label: 'Đã mở khóa vĩnh viễn',
    };
  }

  let current = 0;
  const target = meta.targetValue;
  let label = meta.shortHint;

  switch (key) {
    case 'frame_uncommon_rising':
      current = Math.max(0, stats.matchesPlayed);
      label = `${Math.min(current, target)}/${target} trận chính thức`;
      break;
    case 'frame_rare_elite':
      current = Math.max(0, stats.matchesPlayed);
      label = `${Math.min(current, target)}/${target} trận chính thức`;
      break;
    case 'frame_epic_mvp':
      current = Math.max(0, stats.matchesPlayed);
      label = `${Math.min(current, target)}/${target} trận chính thức`;
      break;
    case 'frame_club_legend':
      current = Math.max(0, stats.clubLegendCount);
      label = `${Math.min(current, target)}/${target} danh hiệu Huyền thoại CLB`;
      break;
    case 'frame_legendary_champion':
      if (stats.championCount >= 1) {
        current = target;
        label = 'Đạt Cúp Vô địch giải chính thức';
      } else {
        current = Math.max(0, stats.matchesWon);
        label = `${Math.min(current, target)}/${target} trận thắng (hoặc 1 Cúp Vô địch)`;
      }
      break;
    case 'frame_mythic_prestige':
      current = Math.max(0, stats.championCount);
      label = `${Math.min(current, target)}/${target} Cúp Vô địch liên tiếp`;
      break;
    default:
      current = target;
  }

  const clamped = Math.max(0, Math.min(target, current));
  const pct = Math.min(100, Math.max(0, Math.round((clamped / Math.max(1, target)) * 100)));
  return { current: clamped, target, pct, label };
}
