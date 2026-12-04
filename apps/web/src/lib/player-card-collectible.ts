export type PlayerCardSkin = 'classic' | 'minimal' | 'gold';
export type PlayerCardTierCode = 'tier_1' | 'tier_2' | 'tier_3' | 'tier_4';
export type PlayerCardRecentResult = 'W' | 'L';

export interface PlayerCardTrophyBadge {
  id: string;
  key?: string | null;
  name: string;
  rarity?: string | null;
  assetUrl?: string | null;
  kind?: 'trophy' | 'title' | 'badge';
}

export interface PlayerCardPodiumCounts {
  gold: number;
  silver: number;
  bronze: number;
}

export interface CollectibleCardThemeSpec {
  id: string;
  label: string;
  bgStops: [string, string, string];
  outerBorder: string;
  innerBorder: string;
  specularTop: string;
  spotlightColor: string;
  spotlightOpacity: number;
  textPrimary: string;
  textSecondary: string;
  pillBg: string;
  pillText: string;
  pillBorder: string;
  statBg: string;
  statBorder: string;
  statValueColor: string;
  accentHex: string;
  isLight: boolean;
  isChampionGold: boolean;
  hasSunburst: boolean;
  hasGoldDust: boolean;
  hasHolographic: boolean;
  hasDiagonalSheen: boolean;
}

export function normalizePlayerCardSkin(raw: string | null | undefined): PlayerCardSkin {
  if (raw === 'minimal' || raw === 'gold' || raw === 'classic') return raw;
  return 'classic';
}

export function normalizePlayerCardTierCode(
  tierCode?: string | null,
  tierLabel?: string | null,
): PlayerCardTierCode {
  if (tierCode === 'tier_1' || tierCode === 'tier_2' || tierCode === 'tier_3' || tierCode === 'tier_4') {
    return tierCode;
  }
  const lower = (tierLabel ?? '').toLowerCase();
  if (lower.includes('bạch kim') || lower.includes('platinum')) return 'tier_4';
  if (lower.includes('vàng') || lower.includes('gold')) return 'tier_3';
  if (lower.includes('bạc') || lower.includes('silver')) return 'tier_2';
  return 'tier_1';
}

const TIER_VIETNAMESE_LABELS: Record<PlayerCardTierCode, string> = {
  tier_1: 'Vợt Đồng',
  tier_2: 'Vợt Bạc',
  tier_3: 'Vợt Vàng',
  tier_4: 'Vợt Bạch Kim',
};

export function resolveSkillTierDisplay(
  tierCode?: string | null,
  tierLabel?: string | null,
): { tierCode: PlayerCardTierCode; tierLabel: string } {
  const code = normalizePlayerCardTierCode(tierCode, tierLabel);
  return {
    tierCode: code,
    tierLabel: TIER_VIETNAMESE_LABELS[code],
  };
}

export function resolveCollectibleCardTheme(
  skin: PlayerCardSkin,
  tierCode: PlayerCardTierCode,
): CollectibleCardThemeSpec {
  if (skin === 'minimal') {
    return {
      id: 'minimal',
      label: 'Sáng Tối Giản',
      bgStops: ['#F8F9FA', '#FFFFFF', '#F1F5F9'],
      outerBorder: '#0F3D2E',
      innerBorder: '#C9A227',
      specularTop: 'rgba(201, 162, 39, 0.7)',
      spotlightColor: '#165B43',
      spotlightOpacity: 0.08,
      textPrimary: '#0F172A',
      textSecondary: '#475569',
      pillBg: 'rgba(15, 61, 46, 0.08)',
      pillText: '#0F3D2E',
      pillBorder: 'rgba(15, 61, 46, 0.25)',
      statBg: 'rgba(255, 255, 255, 0.88)',
      statBorder: 'rgba(15, 61, 46, 0.22)',
      statValueColor: '#0F3D2E',
      accentHex: '#C9A227',
      isLight: true,
      isChampionGold: false,
      hasSunburst: false,
      hasGoldDust: false,
      hasHolographic: false,
      hasDiagonalSheen: false,
    };
  }

  if (skin === 'gold') {
    return {
      id: 'gold',
      label: 'Champion Gold',
      bgStops: ['#071D15', '#132A1F', '#1F1A09'],
      outerBorder: '#FDE047',
      innerBorder: '#C9A227',
      specularTop: 'rgba(253, 224, 71, 0.9)',
      spotlightColor: '#FDE047',
      spotlightOpacity: 0.3,
      textPrimary: '#FFFFFF',
      textSecondary: '#FEF3C7',
      pillBg: 'rgba(201, 162, 39, 0.24)',
      pillText: '#FEF08A',
      pillBorder: 'rgba(253, 224, 71, 0.55)',
      statBg: 'rgba(201, 162, 39, 0.14)',
      statBorder: 'rgba(253, 224, 71, 0.36)',
      statValueColor: '#FEF08A',
      accentHex: '#FDE047',
      isLight: false,
      isChampionGold: true,
      hasSunburst: true,
      hasGoldDust: true,
      hasHolographic: false,
      hasDiagonalSheen: true,
    };
  }

  switch (tierCode) {
    case 'tier_4':
      return {
        id: 'tier_4',
        label: 'Vợt Bạch Kim',
        bgStops: ['#05161A', '#0C353D', '#132A4A'],
        outerBorder: '#A5F3FC',
        innerBorder: '#C4B5FD',
        specularTop: 'rgba(165, 243, 252, 0.9)',
        spotlightColor: '#67E8F9',
        spotlightOpacity: 0.26,
        textPrimary: '#FFFFFF',
        textSecondary: '#CFFAFE',
        pillBg: 'rgba(165, 243, 252, 0.16)',
        pillText: '#ECFEFF',
        pillBorder: 'rgba(165, 243, 252, 0.55)',
        statBg: 'rgba(12, 53, 61, 0.55)',
        statBorder: 'rgba(165, 243, 252, 0.35)',
        statValueColor: '#ECFEFF',
        accentHex: '#67E8F9',
        isLight: false,
        isChampionGold: false,
        hasSunburst: true,
        hasGoldDust: true,
        hasHolographic: true,
        hasDiagonalSheen: true,
      };
    case 'tier_3':
      return {
        id: 'tier_3',
        label: 'Vợt Vàng',
        bgStops: ['#071D15', '#0F3D2E', '#165B43'],
        outerBorder: '#C9A227',
        innerBorder: '#FDE047',
        specularTop: 'rgba(253, 224, 71, 0.8)',
        spotlightColor: '#FACC15',
        spotlightOpacity: 0.24,
        textPrimary: '#FFFFFF',
        textSecondary: '#FEF3C7',
        pillBg: 'rgba(201, 162, 39, 0.22)',
        pillText: '#FEF08A',
        pillBorder: 'rgba(253, 224, 71, 0.5)',
        statBg: 'rgba(255, 255, 255, 0.08)',
        statBorder: 'rgba(201, 162, 39, 0.42)',
        statValueColor: '#FDE68A',
        accentHex: '#FDE047',
        isLight: false,
        isChampionGold: false,
        hasSunburst: true,
        hasGoldDust: true,
        hasHolographic: false,
        hasDiagonalSheen: true,
      };
    case 'tier_2':
      return {
        id: 'tier_2',
        label: 'Vợt Bạc',
        bgStops: ['#0F172A', '#334155', '#1E293B'],
        outerBorder: '#E2E8F0',
        innerBorder: '#94A3B8',
        specularTop: 'rgba(248, 250, 252, 0.85)',
        spotlightColor: '#CBD5E1',
        spotlightOpacity: 0.22,
        textPrimary: '#FFFFFF',
        textSecondary: '#E2E8F0',
        pillBg: 'rgba(226, 232, 240, 0.16)',
        pillText: '#F8FAFC',
        pillBorder: 'rgba(226, 232, 240, 0.45)',
        statBg: 'rgba(255, 255, 255, 0.08)',
        statBorder: 'rgba(203, 213, 225, 0.34)',
        statValueColor: '#F8FAFC',
        accentHex: '#E2E8F0',
        isLight: false,
        isChampionGold: false,
        hasSunburst: false,
        hasGoldDust: false,
        hasHolographic: false,
        hasDiagonalSheen: true,
      };
    case 'tier_1':
    default:
      return {
        id: 'tier_1',
        label: 'Vợt Đồng',
        bgStops: ['#1F120A', '#4A2614', '#24140B'],
        outerBorder: '#D97706',
        innerBorder: '#F5B97F',
        specularTop: 'rgba(245, 185, 127, 0.75)',
        spotlightColor: '#EA580C',
        spotlightOpacity: 0.22,
        textPrimary: '#FFF7ED',
        textSecondary: '#FED7AA',
        pillBg: 'rgba(217, 119, 6, 0.22)',
        pillText: '#FFEDD5',
        pillBorder: 'rgba(245, 185, 127, 0.45)',
        statBg: 'rgba(255, 247, 237, 0.08)',
        statBorder: 'rgba(245, 185, 127, 0.34)',
        statValueColor: '#FED7AA',
        accentHex: '#F59E0B',
        isLight: false,
        isChampionGold: false,
        hasSunburst: false,
        hasGoldDust: false,
        hasHolographic: false,
        hasDiagonalSheen: true,
      };
  }
}

export function isChampionGoldUnlocked(
  items: Array<{ key?: string | null; name?: string | null; rarity?: string | null }>,
  podiums?: PlayerCardPodiumCounts | null,
): boolean {
  if (podiums && podiums.gold > 0) return true;
  return items.some((item) => {
    const rarity = (item.rarity ?? '').toLowerCase();
    if (rarity === 'legendary' || rarity === 'mythic') return true;
    const hay = `${item.key ?? ''} ${item.name ?? ''}`.toLowerCase();
    return (
      hay.includes('vô địch') ||
      hay.includes('champion') ||
      hay.includes('mvp') ||
      hay.includes('cup_club_gold') ||
      hay.includes('cup_interclub_gold')
    );
  });
}

export function formatDominantHandVi(hand: string | null | undefined): string | null {
  const normalized = (hand ?? '').trim().toLowerCase();
  if (normalized === 'left' || normalized === 'tay trái') return 'Tay trái';
  if (normalized === 'right' || normalized === 'tay phải') return 'Tay phải';
  return null;
}

export function formatPlayerSerial(profileId: string): string {
  const clean = profileId.replace(/[^a-f0-9]/gi, '').toUpperCase();
  const code = (clean.slice(-4) || '0001').padStart(4, '0');
  return `2026 • #PG-${code}`;
}

export function computeNextMilestoneProgress(
  matchesPlayed: number,
  tournamentsPlayed = 0,
): {
  current: number;
  target: number;
  remaining: number;
  milestoneName: string;
  label: string;
  progressPct: number;
} {
  const m = Math.max(0, matchesPlayed);
  const steps = [
    { target: 10, milestoneName: 'Tay Vợt Bền Bỉ' },
    { target: 25, milestoneName: 'Chiến Binh Sân Đấu' },
    { target: 50, milestoneName: 'Lão Luyện CLB' },
    { target: 100, milestoneName: 'Huyền Thoại Sân Bãi' },
  ];
  const nextStep = steps.find((s) => m < s.target);
  if (nextStep) {
    const remaining = nextStep.target - m;
    return {
      current: m,
      target: nextStep.target,
      remaining,
      milestoneName: nextStep.milestoneName,
      label: `Còn ${remaining} trận đạt ${nextStep.milestoneName}`,
      progressPct: Math.min(100, Math.max(8, Math.round((m / nextStep.target) * 100))),
    };
  }
  const tourTarget = tournamentsPlayed < 5 ? 5 : 10;
  const remainingTours = Math.max(1, tourTarget - tournamentsPlayed);
  return {
    current: tournamentsPlayed,
    target: tourTarget,
    remaining: remainingTours,
    milestoneName: 'Chinh Phục Podium',
    label: `Tham gia thêm ${remainingTours} giải để săn Cúp Vàng`,
    progressPct: Math.min(100, Math.max(20, Math.round((tournamentsPlayed / tourTarget) * 100))),
  };
}

export function resolveFormMomentumLabel(
  recentResults: PlayerCardRecentResult[],
  serverMoodLabel?: string | null,
): string {
  if (recentResults.length === 0) {
    return '🌱 Sẵn sàng ra sân';
  }
  const wins = recentResults.filter((r) => r === 'W').length;
  let winStreak = 0;
  for (let i = recentResults.length - 1; i >= 0; i--) {
    if (recentResults[i] === 'W') winStreak++;
    else break;
  }
  if (winStreak >= 3 || wins >= 4) return '🔥 Đang vào phom';
  if (serverMoodLabel && /vào phom|bùng nổ|thăng hoa|ổn định|tích cực/i.test(serverMoodLabel)) {
    return serverMoodLabel.startsWith('🔥') || serverMoodLabel.startsWith('⚡')
      ? serverMoodLabel
      : `🔥 ${serverMoodLabel}`;
  }
  if (wins >= Math.ceil(recentResults.length / 2)) return '🔥 Đang vào phom';
  return '⚡ Ổn định';
}

export function computeClubNameFontSize(
  clubName: string,
  mode: 'preview' | 'canvas',
): number {
  const len = clubName.trim().length;
  if (mode === 'canvas') {
    if (len <= 18) return 30;
    if (len <= 28) return 25;
    if (len <= 38) return 21;
    return 18;
  }
  if (len <= 18) return 11;
  if (len <= 28) return 10;
  return 9;
}
