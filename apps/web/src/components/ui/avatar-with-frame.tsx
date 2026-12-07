'use client';

import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { PrestigeFrameSvg } from '@/components/ui/prestige-frame-svg';
import {
  isCompactAvatarSize,
  isGlintFrameKey,
  isMythicHoloFrameKey,
  normalizePrestigeFrameKey,
  resolvePrestigeFrameCandidates,
} from '@/lib/prestige-frames';

export { resolvePrestigeFrameCandidates };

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
  tile: 'w-[52px] h-[52px] text-sm',
  preview: 'w-14 h-14 text-base',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-20 h-20 text-xl',
  showcase: 'w-24 h-24 sm:w-28 sm:h-28 text-2xl',
};

const RING_GLINT_MASK_STYLE = {
  maskImage:
    'radial-gradient(circle, transparent 57%, rgba(0,0,0,0.95) 59%, rgba(0,0,0,0.95) 75%, transparent 77%)',
  WebkitMaskImage:
    'radial-gradient(circle, transparent 57%, rgba(0,0,0,0.95) 59%, rgba(0,0,0,0.95) 75%, transparent 77%)',
} as const;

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
  const resolvedSvgKey = normalizePrestigeFrameKey(activeKey, frame?.rarity);
  const isDefault = !activeKey || resolvedSvgKey === 'frame_default';
  const currentImgUrl =
    !isDefault && candidateIdx < candidates.length ? candidates[candidateIdx] : null;
  const hasExplicitFrameObject = Boolean(activeKey || frame?.rarity);
  const showSvgFrame = hasExplicitFrameObject && !currentImgUrl;
  const compact = isCompactAvatarSize(size);
  const showGlint = !compact && !currentImgUrl && isGlintFrameKey(resolvedSvgKey);
  const showHolo = showGlint && isMythicHoloFrameKey(resolvedSvgKey);

  return (
    <div
      data-frame-key={hasExplicitFrameObject ? resolvedSvgKey : 'none'}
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
          'relative z-0 flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-[#ECFDF5] font-bold text-[#0F3D2E]',
          !hasExplicitFrameObject && 'ring-2 ring-slate-200',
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

      {showSvgFrame && (
        <PrestigeFrameSvg
          assetKey={resolvedSvgKey}
          compact={compact}
          className="pointer-events-none select-none absolute -inset-[12%] z-10 h-[124%] w-[124%] max-w-none object-contain"
        />
      )}

      {/* Outer sheen layer (z-20): ring-masked metallic glint & mythic iridescent shimmer */}
      {showGlint && (
        <div
          aria-hidden="true"
          style={RING_GLINT_MASK_STYLE}
          className="pointer-events-none select-none absolute -inset-[12%] z-20 h-[124%] w-[124%] overflow-hidden rounded-full"
        >
          {showHolo && (
            <div
              className="pickgo-frame-holo absolute inset-0 rounded-full"
              style={{
                background:
                  'conic-gradient(from 45deg, rgba(253,224,71,0.38), rgba(52,211,153,0.34), rgba(251,113,133,0.34), rgba(255,255,255,0.42), rgba(253,224,71,0.38))',
                mixBlendMode: 'screen',
              }}
            />
          )}
          <div
            className="pickgo-frame-glint absolute -inset-6"
            style={{
              background:
                'linear-gradient(90deg, transparent 32%, rgba(255,255,255,0.75) 50%, rgba(253,230,138,0.45) 58%, transparent 72%)',
            }}
          />
        </div>
      )}
    </div>
  );
}
