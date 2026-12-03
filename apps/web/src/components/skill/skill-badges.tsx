'use client';

import React from 'react';
import { Award, Crown, Medal, Shield } from 'lucide-react';

export type PublicSkillTierCode = 'tier_1' | 'tier_2' | 'tier_3' | 'tier_4';

export interface PublicSkillBadgeData {
  tier_code: PublicSkillTierCode;
  tier_name: string;
  tier_order?: number;
}

export interface ClubTopHonorData {
  club_id?: string;
  top_rank: 1 | 2 | 3;
  title_label: string;
  tier_code: PublicSkillTierCode;
  tier_name: string;
}

export const PUBLIC_SKILL_TIERS: Array<{
  code: PublicSkillTierCode;
  name: string;
  order: 1 | 2 | 3 | 4;
  shortDesc: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
  iconColor: string;
  accentHex: string;
}> = [
  {
    code: 'tier_1',
    name: 'Vợt Đồng',
    order: 1,
    shortDesc: 'Mới chơi / làm quen luật',
    bgClass: 'bg-amber-50',
    textClass: 'text-amber-800',
    borderClass: 'border-amber-200',
    iconColor: 'text-amber-700',
    accentHex: '#B45309',
  },
  {
    code: 'tier_2',
    name: 'Vợt Bạc',
    order: 2,
    shortDesc: 'Đánh ổn định / phong trào',
    bgClass: 'bg-slate-100',
    textClass: 'text-slate-700',
    borderClass: 'border-slate-300',
    iconColor: 'text-slate-600',
    accentHex: '#64748B',
  },
  {
    code: 'tier_3',
    name: 'Vợt Vàng',
    order: 3,
    shortDesc: 'Chắc tay / giải CLB',
    bgClass: 'bg-yellow-50',
    textClass: 'text-yellow-900',
    borderClass: 'border-yellow-300',
    iconColor: 'text-[#C9A227]',
    accentHex: '#C9A227',
  },
  {
    code: 'tier_4',
    name: 'Vợt Bạch Kim',
    order: 4,
    shortDesc: 'Trình cao / nòng cốt giải',
    bgClass: 'bg-emerald-950/5',
    textClass: 'text-[#0F3D2E]',
    borderClass: 'border-[#0F3D2E]/30',
    iconColor: 'text-[#0F3D2E]',
    accentHex: '#0F3D2E',
  },
];

export function getPublicSkillTierMeta(tierCode?: string | null) {
  return (
    PUBLIC_SKILL_TIERS.find((t) => t.code === tierCode) ??
    PUBLIC_SKILL_TIERS[2] // Vợt Vàng default
  );
}

/**
 * Metallic Racket SVG icon (clean Nordic Sporty styling, no raw emojis)
 */
export function MetallicRacketIcon({
  tierCode,
  className = 'w-4 h-4',
}: {
  tierCode: PublicSkillTierCode;
  className?: string;
}) {
  const meta = getPublicSkillTierMeta(tierCode);
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="5"
        y="2.5"
        width="11"
        height="13"
        rx="5.5"
        stroke={meta.accentHex}
        strokeWidth="2"
        fill={tierCode === 'tier_4' ? '#0F3D2E1A' : `${meta.accentHex}18`}
      />
      <path
        d="M8.5 6.5h4M8.5 9.5h4M10.5 5v6"
        stroke={meta.accentHex}
        strokeWidth="1.25"
        strokeLinecap="round"
        opacity="0.7"
      />
      <path
        d="M12.5 15l5 5.5"
        stroke={meta.accentHex}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SkillTierBadge({
  tierCode,
  tierName,
  size = 'sm',
  className = '',
}: {
  tierCode?: PublicSkillTierCode | string | null;
  tierName?: string | null;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  if (!tierCode) return null;
  const meta = getPublicSkillTierMeta(tierCode);
  const label = tierName || meta.name;

  const sizeClasses =
    size === 'xs'
      ? 'px-2 py-0.5 text-[11px] gap-1'
      : size === 'md'
        ? 'px-3 py-1.5 text-xs gap-1.5 font-semibold'
        : 'px-2.5 py-1 text-xs gap-1.5 font-medium';

  return (
    <span
      className={`inline-flex items-center rounded-full border ${meta.bgClass} ${meta.textClass} ${meta.borderClass} ${sizeClasses} whitespace-nowrap ${className}`}
    >
      <MetallicRacketIcon
        tierCode={meta.code}
        className={size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5'}
      />
      <span>{label}</span>
    </span>
  );
}

export function ClubTopBadge({
  topRank,
  titleLabel,
  size = 'sm',
  className = '',
}: {
  topRank: 1 | 2 | 3;
  titleLabel?: string | null;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  const label =
    titleLabel ||
    (topRank === 1
      ? 'Đỉnh Bảng CLB'
      : topRank === 2
        ? 'Nhì Bảng CLB'
        : 'Top 3 Bảng CLB');

  const styleByRank =
    topRank === 1
      ? 'bg-[#C9A227]/15 text-[#8A6D0B] border-[#C9A227]/40'
      : topRank === 2
        ? 'bg-slate-100 text-slate-700 border-slate-300'
        : 'bg-amber-50 text-amber-800 border-amber-200';

  const Icon = topRank === 1 ? Crown : topRank === 2 ? Award : Medal;

  const sizeClasses =
    size === 'xs'
      ? 'px-2 py-0.5 text-[11px] gap-1'
      : size === 'md'
        ? 'px-3 py-1.5 text-xs gap-1.5 font-semibold'
        : 'px-2.5 py-1 text-xs gap-1.5 font-medium';

  return (
    <span
      className={`inline-flex items-center rounded-full border ${styleByRank} ${sizeClasses} whitespace-nowrap ${className}`}
    >
      <Icon className={size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
      <span>{label}</span>
    </span>
  );
}

export function SkillTierShieldPill({
  tierCode,
}: {
  tierCode: PublicSkillTierCode;
}) {
  const meta = getPublicSkillTierMeta(tierCode);
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold ${meta.textClass}`}>
      <Shield className={`w-3.5 h-3.5 ${meta.iconColor}`} />
      {meta.name}
    </span>
  );
}
