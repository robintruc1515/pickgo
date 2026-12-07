import type { RareCardKey } from '@/lib/player-card/rare-card-themes';

export interface UnlockedFrameMeta {
  assetKey: string;
  name: string;
  rarity: string;
  assetUrl?: string | null;
}

export interface HonorRevealItem {
  notificationId: string | null;
  kind: 'title_award' | 'club_award_grant' | 'rare_card_unlock';
  awardId: string;
  titleName: string;
  rarity: string;
  awardType?: string;
  clubId?: string | null;
  clubName: string;
  reason?: string | null;
  awardedAt?: string | null;
  activeFrameKey?: string | null;
  unlockedFrame?: UnlockedFrameMeta | null;
  rareCardKey?: RareCardKey | null;
  clubRarityPct?: number | null;
  isReplay?: boolean;
}

export interface TiltTransform {
  rotateX: number;
  rotateY: number;
  sheenX: number;
  sheenY: number;
}

export function computeTiltAngles(
  normX: number,
  normY: number,
  reducedMotion: boolean,
  maxDeg = 12,
): TiltTransform {
  if (reducedMotion) {
    return { rotateX: 0, rotateY: 0, sheenX: 50, sheenY: 50 };
  }
  const cx = Math.max(-1, Math.min(1, normX));
  const cy = Math.max(-1, Math.min(1, normY));
  return {
    rotateX: Number((-cy * maxDeg).toFixed(2)),
    rotateY: Number((cx * maxDeg).toFixed(2)),
    sheenX: Math.round(50 + cx * 35),
    sheenY: Math.round(50 + cy * 35),
  };
}

export function enqueueHonorsDeduplicated(
  existing: HonorRevealItem[],
  incoming: HonorRevealItem[],
  maxSize = 5,
): HonorRevealItem[] {
  const seen = new Set<string>();
  const result: HonorRevealItem[] = [];
  for (const item of [...existing, ...incoming]) {
    const key = item.notificationId ?? `${item.kind}:${item.awardId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= maxSize) break;
  }
  return result;
}

export function getConfettiCountForRarity(
  rarity: string | null | undefined,
  reducedMotion: boolean,
): number {
  if (reducedMotion) return 0;
  switch ((rarity ?? 'common').toLowerCase()) {
    case 'mythic':
      return 95;
    case 'legendary':
      return 75;
    case 'epic':
      return 55;
    case 'rare':
      return 40;
    case 'uncommon':
      return 28;
    default:
      return 18;
  }
}

export const HONOR_REPLAY_EVENT = 'pickgo:replay-honor';

export const NORDIC_FIREWORKS_COLORS = [
  '#C9A227',
  '#FDE047',
  '#C81E3A',
  '#FFFFFF',
  '#34D399',
] as const;

export type FireworkTier = 'subtle' | 'vivid' | 'grand';

export interface FireworkSalvoConfig {
  tier: FireworkTier;
  salvos: number;
  enableConfetti: boolean;
  enableGoldenRain: boolean;
  showReplayFireworksButton: boolean;
  allowTapToFire: boolean;
  sparksPerBurst: number;
}

export function getFireworkSalvoConfig(
  rarity: string | null | undefined,
  kind?: HonorRevealItem['kind'],
  reducedMotion = false,
): FireworkSalvoConfig {
  if (reducedMotion) {
    return {
      tier: 'subtle',
      salvos: 0,
      enableConfetti: false,
      enableGoldenRain: false,
      showReplayFireworksButton: false,
      allowTapToFire: false,
      sparksPerBurst: 0,
    };
  }

  const normalized = (rarity ?? 'common').toLowerCase();
  if (kind === 'rare_card_unlock' || normalized === 'legendary' || normalized === 'mythic') {
    return {
      tier: 'grand',
      salvos: 3,
      enableConfetti: true,
      enableGoldenRain: true,
      showReplayFireworksButton: true,
      allowTapToFire: true,
      sparksPerBurst: 64,
    };
  }

  if (normalized === 'rare' || normalized === 'epic') {
    return {
      tier: 'vivid',
      salvos: 2,
      enableConfetti: true,
      enableGoldenRain: false,
      showReplayFireworksButton: false,
      allowTapToFire: true,
      sparksPerBurst: 52,
    };
  }

  return {
    tier: 'subtle',
    salvos: 1,
    enableConfetti: false,
    enableGoldenRain: false,
    showReplayFireworksButton: false,
    allowTapToFire: true,
    sparksPerBurst: 36,
  };
}

export function dispatchHonorReplay(item: HonorRevealItem): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<HonorRevealItem>(HONOR_REPLAY_EVENT, {
      detail: {
        ...item,
        notificationId: null,
        isReplay: true,
      },
    }),
  );
}
