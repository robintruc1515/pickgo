'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

export type ProPlayerAvatarVariant =
  | 'podium1'
  | 'podium2'
  | 'podium3'
  | 'md'
  | 'sm'
  | 'sheet';

interface ProPlayerAvatarProps {
  name: string;
  avatarUrl?: string | null;
  countryCode?: string | null;
  size?: ProPlayerAvatarVariant;
  className?: string;
}

const FLAG_OVERRIDES: Record<string, string> = {
  VN: '🇻🇳',
  US: '🇺🇸',
  HK: '🇭🇰',
  AR: '🇦🇷',
  BO: '🇧🇴',
  CA: '🇨🇦',
  AU: '🇦🇺',
  MY: '🇲🇾',
  RO: '🇷🇴',
  IN: '🇮🇳',
  KR: '🇰🇷',
  JP: '🇯🇵',
  TW: '🇹🇼',
  SG: '🇸🇬',
  TH: '🇹🇭',
  ID: '🇮🇩',
  PH: '🇵🇭',
  GB: '🇬🇧',
  UK: '🇬🇧',
};

export function countryCodeToFlag(countryCode?: string | null): string {
  const code = (countryCode || '').trim().toUpperCase();
  if (!code || code.length !== 2) return '🏓';
  if (FLAG_OVERRIDES[code]) return FLAG_OVERRIDES[code]!;
  if (!/^[A-Z]{2}$/.test(code)) return '🏓';
  const offset = 0x1f1e6 - 65;
  return String.fromCodePoint(code.charCodeAt(0) + offset, code.charCodeAt(1) + offset);
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PG';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

const SIZE_CLASSES: Record<ProPlayerAvatarVariant, string> = {
  podium1: 'h-[76px] w-[76px] sm:h-[84px] sm:w-[84px] text-lg sm:text-xl',
  podium2: 'h-[64px] w-[64px] sm:h-[68px] sm:w-[68px] text-base sm:text-lg',
  podium3: 'h-[64px] w-[64px] sm:h-[68px] sm:w-[68px] text-base sm:text-lg',
  md: 'h-11 w-11 text-xs',
  sm: 'h-9 w-9 text-[11px]',
  sheet: 'h-[88px] w-[88px] text-xl',
};

const RING_CLASSES: Record<ProPlayerAvatarVariant, string> = {
  podium1:
    'border-2 border-[#C9A227] ring-2 ring-[#FDE68A]/70 ring-offset-2 ring-offset-[#0F3D2E] shadow-md',
  podium2: 'border-2 border-slate-300 ring-2 ring-slate-200/80 ring-offset-1 ring-offset-white',
  podium3: 'border-2 border-amber-500 ring-2 ring-amber-200/80 ring-offset-1 ring-offset-white',
  md: 'border border-[#0F3D2E]/20',
  sm: 'border border-[#0F3D2E]/20',
  sheet: 'border-2 border-[#C9A227] ring-2 ring-[#FDE68A]/50 ring-offset-2 ring-offset-[#0F3D2E] shadow-lg',
};

const FALLBACK_TONES: Record<ProPlayerAvatarVariant, string> = {
  podium1: 'bg-gradient-to-br from-[#C9A227]/35 to-[#165B43] text-[#FDE68A]',
  podium2: 'bg-gradient-to-br from-slate-100 to-slate-200 text-[#0F3D2E]',
  podium3: 'bg-gradient-to-br from-amber-50 to-amber-100 text-amber-900',
  md: 'bg-gradient-to-br from-[#ECFDF5] to-[#D1FAE5] text-[#0F3D2E]',
  sm: 'bg-gradient-to-br from-[#ECFDF5] to-[#D1FAE5] text-[#0F3D2E]',
  sheet: 'bg-gradient-to-br from-[#165B43] to-[#0A2A1F] text-[#FDE68A]',
};

export function ProPlayerAvatar({
  name,
  avatarUrl,
  countryCode,
  size = 'md',
  className,
}: ProPlayerAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const cleanUrl = (avatarUrl ?? '').trim();
  const showImage = Boolean(cleanUrl) && !imgFailed;
  const flag = countryCodeToFlag(countryCode);
  const isLarge = size === 'podium1' || size === 'podium2' || size === 'podium3' || size === 'sheet';

  return (
    <div className={cn('relative inline-flex shrink-0 select-none', className)}>
      <div
        className={cn(
          'relative rounded-full overflow-hidden flex items-center justify-center font-extrabold tracking-tight',
          SIZE_CLASSES[size],
          RING_CLASSES[size],
          !showImage && FALLBACK_TONES[size],
          showImage && 'bg-slate-100',
        )}
      >
        {showImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={cleanUrl}
            alt={name}
            loading={size === 'podium1' || size === 'podium2' || size === 'podium3' ? 'eager' : 'lazy'}
            decoding="async"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover object-top"
          />
        ) : (
          <span aria-hidden="true">{getInitials(name)}</span>
        )}
      </div>

      {/* Country Flag Badge */}
      <span
        title={countryCode || undefined}
        className={cn(
          'absolute -bottom-0.5 -right-0.5 inline-flex items-center justify-center rounded-full bg-white shadow-xs border border-slate-200/90 leading-none',
          isLarge ? 'h-6 w-6 text-[13px]' : 'h-[18px] w-[18px] text-[10px]',
        )}
      >
        {flag}
      </span>
    </div>
  );
}
