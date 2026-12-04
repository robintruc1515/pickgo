'use client';

import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { PrestigeFrameSvg } from '@/components/ui/prestige-frame-svg';

export interface AvatarFrameInfo {
  id?: string;
  key?: string;
  name?: string | null;
  rarity?: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic' | string | null;
  asset_url?: string | null;
  css_ring_class?: string | null;
  badge_icon?: string | null;
}

const SIZE_CLASSES = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  preview: 'w-14 h-14 text-base',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-20 h-20 text-xl',
};

const KNOWN_PRESTIGE_KEYS = new Set([
  'frame_uncommon_rising',
  'frame_rare_elite',
  'frame_epic_mvp',
  'frame_legendary_champion',
  'frame_club_legend',
  'frame_mythic_prestige',
]);

export function resolvePrestigeFrameCandidates(
  frame?: AvatarFrameInfo | null,
): string[] {
  const key = frame?.key;
  if (!key || key === 'frame_default' || key === 'frame_common_pine') {
    return [];
  }

  const candidates: string[] = [];
  const rawUrl = frame?.asset_url?.trim();
  if (rawUrl && /\.(png|webp)(\?.*)?$/i.test(rawUrl)) {
    candidates.push(rawUrl);
  }
  return candidates;
}

export function AvatarWithFrame({
  src,
  name,
  size = 'md',
  frame,
  className,
}: {
  src?: string | null;
  name?: string | null;
  size?: keyof typeof SIZE_CLASSES;
  frame?: AvatarFrameInfo | null;
  className?: string;
}) {
  const candidates = useMemo(() => resolvePrestigeFrameCandidates(frame), [frame]);
  const [candidateIdx, setCandidateIdx] = useState(0);

  useEffect(() => {
    setCandidateIdx(0);
  }, [frame?.key, frame?.asset_url]);

  const initials = (name?.trim() || 'P').slice(0, 2).toUpperCase();
  const activeKey = frame?.key;
  const isDefault =
    !activeKey || activeKey === 'frame_default' || activeKey === 'frame_common_pine';
  const currentImgUrl =
    !isDefault && candidateIdx < candidates.length ? candidates[candidateIdx] : null;
  const hasPrestigeFrame = !isDefault && Boolean(activeKey);
  const showSvgFallback =
    hasPrestigeFrame &&
    !currentImgUrl &&
    (KNOWN_PRESTIGE_KEYS.has(activeKey!) || Boolean(frame?.rarity));

  const resolvedSvgKey = KNOWN_PRESTIGE_KEYS.has(activeKey ?? '')
    ? activeKey
    : frame?.rarity === 'mythic'
      ? 'frame_mythic_prestige'
      : frame?.rarity === 'legendary'
        ? 'frame_legendary_champion'
        : frame?.rarity === 'epic'
          ? 'frame_epic_mvp'
          : frame?.rarity === 'rare'
            ? 'frame_rare_elite'
            : 'frame_uncommon_rising';

  return (
    <div
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-visible',
        SIZE_CLASSES[size],
        className,
      )}
      title={frame?.name ? `Khung: ${frame.name}` : undefined}
    >
      {/* Inner layer (z-0): circular avatar */}
      <div
        className={cn(
          'relative z-0 h-full w-full rounded-full overflow-hidden bg-[#ECFDF5] text-[#0F3D2E] font-bold flex items-center justify-center',
          !hasPrestigeFrame && 'ring-2 ring-slate-200',
        )}
      >
        {src ? (
          <img
            src={resolveMediaUrl(src) ?? src}
            alt={name ?? 'Avatar'}
            className="h-full w-full object-cover"
          />
        ) : (
          <span>{initials}</span>
        )}
      </div>

      {/* Outer layer (z-10): concentric hollow Prestige ring */}
      {currentImgUrl && (
        <img
          src={currentImgUrl}
          alt=""
          aria-hidden="true"
          onError={() => setCandidateIdx((i) => i + 1)}
          className="pointer-events-none select-none absolute -inset-[12%] z-10 h-[124%] w-[124%] max-w-none object-contain"
        />
      )}

      {showSvgFallback && (
        <PrestigeFrameSvg
          assetKey={resolvedSvgKey}
          className="pointer-events-none select-none absolute -inset-[12%] z-10 h-[124%] w-[124%] max-w-none object-contain"
        />
      )}
    </div>
  );
}
