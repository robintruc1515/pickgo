'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  ChristmasHollyCorner,
  FestiveHeaderRibbon,
  FestiveSnowflakeBadge,
} from '@/components/festive/christmas-decorations';

interface UnifiedPageHeaderProps {
  title: string;
  subtitle?: string | null;
  backHref?: string;
  onBack?: () => void;
  action?: ReactNode;
  className?: string;
}

export function UnifiedPageHeader({
  title,
  subtitle,
  backHref,
  onBack,
  action,
  className,
}: UnifiedPageHeaderProps) {
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-2xl border border-[#C9A227]/35 bg-white shadow-xs',
        className,
      )}
    >
      <FestiveHeaderRibbon />
      <ChristmasHollyCorner position="top-right" className="w-14 h-10 opacity-40" />
      <div className="relative z-10 flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {backHref ? (
            <Link
              href={backHref}
              aria-label="Quay lại"
              className="min-w-[44px] min-h-[44px] -ml-1.5 rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-700 shrink-0 transition"
            >
              <ArrowLeft className="w-5 h-5" />
            </Link>
          ) : onBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label="Quay lại"
              className="min-w-[44px] min-h-[44px] -ml-1.5 rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-700 shrink-0 transition"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : null}
          <div className="min-w-0">
            {subtitle && (
              <p className="text-xs font-medium text-slate-500 truncate">{subtitle}</p>
            )}
            <h1 className="text-base sm:text-lg font-extrabold tracking-tight text-[#0F172A] truncate flex items-center gap-1.5">
              <FestiveSnowflakeBadge tone="onLight" className="w-5 h-5" />
              <span className="truncate">{title}</span>
            </h1>
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </div>
  );
}
