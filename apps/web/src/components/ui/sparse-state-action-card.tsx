'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SparseActionItem {
  label: string;
  description?: string;
  href?: string;
  onClick?: () => void;
  icon?: ReactNode;
  accent?: 'primary' | 'gold' | 'neutral';
}

interface SparseStateActionCardProps {
  title?: string;
  subtitle?: string;
  actions: SparseActionItem[];
  className?: string;
}

export function SparseStateActionCard({
  title = 'Gợi ý tiếp theo',
  subtitle,
  actions,
  className,
}: SparseStateActionCardProps) {
  if (actions.length === 0) return null;

  return (
    <section
      className={cn(
        'rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3 shadow-xs',
        className,
      )}
    >
      <div>
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
          {title}
        </h3>
        {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
      </div>

      <div className="space-y-2">
        {actions.map((act) => {
          const inner = (
            <div
              className={cn(
                'min-h-[52px] w-full rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 transition active:scale-[0.99]',
                act.accent === 'primary'
                  ? 'border-[#0F3D2E]/20 bg-[#ECFDF5]/80 hover:bg-[#ECFDF5] text-[#0F3D2E]'
                  : act.accent === 'gold'
                    ? 'border-[#C9A227]/35 bg-[#FEF3C7]/45 hover:bg-[#FEF3C7]/70 text-[#0F172A]'
                    : 'border-slate-200/80 bg-slate-50/70 hover:bg-slate-100/80 text-[#0F172A]',
              )}
            >
              <div className="flex items-center gap-3 min-w-0">
                {act.icon && (
                  <span className="w-9 h-9 rounded-lg bg-white border border-slate-200/70 flex items-center justify-center shrink-0 text-[#0F3D2E]">
                    {act.icon}
                  </span>
                )}
                <div className="min-w-0 text-left">
                  <p className="text-sm font-bold leading-snug truncate">{act.label}</p>
                  {act.description && (
                    <p className="text-xs text-slate-500 truncate mt-0.5">
                      {act.description}
                    </p>
                  )}
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </div>
          );

          if (act.href) {
            return (
              <Link key={act.label} href={act.href} className="block">
                {inner}
              </Link>
            );
          }

          return (
            <button
              key={act.label}
              type="button"
              onClick={act.onClick}
              className="w-full block text-left"
            >
              {inner}
            </button>
          );
        })}
      </div>
    </section>
  );
}
