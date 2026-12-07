'use client';

import type { ReactNode } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  ChristmasFairyLights,
  ChristmasHollyCorner,
  FestiveWarmGlow,
} from '@/components/festive/christmas-decorations';

export const HUB_CARD_CLASS =
  'flex w-full flex-col justify-between rounded-none border-x-0 border-t-0 border-b border-slate-100 bg-white px-3.5 py-3.5 md:rounded-2xl md:border md:border-slate-200/80 md:p-4 md:shadow-[0_2px_8px_rgba(15,23,42,0.04)] transition-all md:hover:border-[#0F3D2E]/35 md:hover:shadow-md';

export const HUB_AVATAR_CLASS =
  'w-14 h-14 rounded-2xl border border-slate-200/80 bg-[#ECFDF5] overflow-hidden flex items-center justify-center shrink-0';

export const HUB_STATUS_PILL_BASE =
  'inline-flex items-center rounded-full px-2.5 py-1 text-[12px] font-semibold shrink-0 whitespace-nowrap';

export const HUB_STATUS_PILL_TONES = {
  emerald: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-800',
  slate: 'bg-slate-100 text-slate-600',
} as const;

export const HUB_PILL_STRIP_CLASS =
  'flex items-center justify-start gap-2 overflow-x-auto pb-0.5 no-scrollbar [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

export const HUB_PILL_BASE =
  'inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-full text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors';

export const HUB_PILL_ACTIVE = 'bg-[#0F3D2E] text-white';

export const HUB_PILL_INACTIVE =
  'bg-white text-slate-700 border border-slate-200 hover:border-[#0F3D2E]/35 hover:text-[#0F3D2E]';

export function HubPageFrame({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('w-full mx-0 mt-0 pb-6 md:pb-8', className)}>
      {children}
    </div>
  );
}

interface HubHeroCardProps {
  badge: string;
  title: string;
  description: string;
  actions?: ReactNode;
}

export function HubHeroCard({
  badge,
  title,
  description,
  actions,
}: HubHeroCardProps) {
  return (
    <div className="relative w-full mx-0 mt-0 overflow-hidden rounded-none md:rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] px-4 pt-5 pb-4 md:p-5 md:pt-6 text-white md:shadow-md">
      <ChristmasFairyLights />
      <FestiveWarmGlow />
      <ChristmasHollyCorner position="top-right" />

      {/* Subtle Pickleball Court Watermark */}
      <svg
        aria-hidden="true"
        viewBox="0 0 160 160"
        className="pointer-events-none absolute -right-4 -bottom-4 h-36 w-36 text-[#C9A227]/15"
        fill="none"
      >
        <rect
          x="12"
          y="12"
          width="136"
          height="136"
          rx="14"
          stroke="currentColor"
          strokeWidth="2"
        />
        <line x1="12" y1="80" x2="148" y2="80" stroke="currentColor" strokeWidth="2" />
        <line x1="80" y1="12" x2="80" y2="148" stroke="currentColor" strokeWidth="1.5" />
        <rect x="44" y="54" width="72" height="52" stroke="currentColor" strokeWidth="1.5" />
      </svg>

      <div className="relative z-10 flex flex-col md:flex-row md:items-center md:justify-between md:gap-5">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/40 bg-[#C9A227]/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
            <Sparkles className="h-3.5 w-3.5 text-[#C9A227]" />
            <span>{badge}</span>
          </div>
          <h1 className="text-xl md:text-2xl font-extrabold tracking-tight text-white">
            {title}
          </h1>
          <p className="text-sm leading-relaxed text-emerald-100/85 line-clamp-2">
            {description}
          </p>
        </div>

        {actions && <div className="shrink-0">{actions}</div>}
      </div>
    </div>
  );
}

interface HubSearchAndFilterBarProps<T extends string> {
  search: string;
  onSearchChange: (value: string) => void;
  placeholder: string;
  pills: ReadonlyArray<{ key: T; label: string }>;
  activeFilter: T;
  onFilterChange: (key: T) => void;
  extraChip?: ReactNode;
}

export function HubSearchAndFilterBar<T extends string>({
  search,
  onSearchChange,
  placeholder,
  pills,
  activeFilter,
  onFilterChange,
  extraChip,
}: HubSearchAndFilterBarProps<T>) {
  return (
    <div className="w-full bg-white border-b-[6px] border-slate-100 px-3 py-3 md:bg-transparent md:border-b-0 md:px-0 md:pt-4 md:pb-0 space-y-2.5">
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={placeholder}
            className="h-11 w-full rounded-2xl bg-white border border-slate-200 pl-10 pr-9 text-[14px] text-[#0F172A] placeholder:text-slate-400 focus-visible:ring-[#0F3D2E]"
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Xóa tìm kiếm"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {extraChip}
      </div>

      <div className={HUB_PILL_STRIP_CLASS}>
        {pills.map((pill) => {
          const active = activeFilter === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              onClick={() => onFilterChange(pill.key)}
              className={cn(
                HUB_PILL_BASE,
                active ? HUB_PILL_ACTIVE : HUB_PILL_INACTIVE,
              )}
            >
              {pill.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
