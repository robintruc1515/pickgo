'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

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
  lg: 'w-16 h-16 text-lg',
  xl: 'w-20 h-20 text-xl',
};

const RARITY_FALLBACK_RING: Record<string, string> = {
  common: 'ring-2 ring-[#165B43] ring-offset-2 ring-offset-white',
  uncommon: 'ring-[3px] ring-[#165B43] shadow-[0_0_10px_rgba(22,91,67,0.35)]',
  rare: 'ring-[3px] ring-sky-500 shadow-[0_0_14px_rgba(14,165,233,0.4)]',
  epic: 'ring-[3px] ring-purple-600 shadow-[0_0_16px_rgba(147,51,234,0.45)]',
  legendary: 'ring-4 ring-[#C9A227] shadow-[0_0_20px_rgba(201,162,39,0.65)]',
  mythic: 'ring-4 ring-[#C81E3A] shadow-[0_0_24px_rgba(200,30,58,0.65)]',
};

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
  const [imgErr, setImgErr] = useState(false);
  const initials = (name?.trim() || 'P').slice(0, 2).toUpperCase();
  const hasOverlayAsset = Boolean(frame?.asset_url) && !imgErr;
  const ringClass = hasOverlayAsset
    ? ''
    : frame?.css_ring_class ||
      (frame?.rarity ? RARITY_FALLBACK_RING[frame.rarity] : undefined) ||
      'ring-2 ring-[#C9A227]/40';

  return (
    <div className={cn('relative inline-flex shrink-0 items-center justify-center', className)}>
      <div
        className={cn(
          'rounded-full overflow-hidden bg-[#ECFDF5] text-[#0F3D2E] font-bold flex items-center justify-center',
          SIZE_CLASSES[size],
          ringClass,
        )}
        title={frame?.name ? `Khung: ${frame.name}` : undefined}
      >
        {src ? (
          <img src={src} alt={name ?? 'Avatar'} className="w-full h-full object-cover" />
        ) : (
          <span>{initials}</span>
        )}
      </div>

      {hasOverlayAsset && (
        <img
          src={frame!.asset_url!}
          alt=""
          aria-hidden="true"
          onError={() => setImgErr(true)}
          className="pointer-events-none absolute -inset-[16%] h-[132%] w-[132%] max-w-none object-contain"
        />
      )}

      {!hasOverlayAsset && frame?.badge_icon && (size === 'lg' || size === 'xl' || size === 'md') && (
        <span
          aria-hidden="true"
          className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border border-white bg-[#0F3D2E] text-[11px] shadow-sm"
        >
          {frame.badge_icon}
        </span>
      )}
    </div>
  );
}
