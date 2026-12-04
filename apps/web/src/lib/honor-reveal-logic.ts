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
