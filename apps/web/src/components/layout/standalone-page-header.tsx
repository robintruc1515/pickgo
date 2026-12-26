'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface StandalonePageHeaderProps {
  title: string;
  subtitle?: string | null;
  fallbackHref?: string;
  tone?: 'light' | 'emerald';
  rightSlot?: ReactNode;
}

export function StandalonePageHeader({
  title,
  subtitle = null,
  fallbackHref = '/feed',
  tone = 'light',
  rightSlot = null,
}: StandalonePageHeaderProps) {
  const router = useRouter();

  const handleBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(fallbackHref);
  };

  const handleClose = () => {
    router.push(fallbackHref);
  };

  const isEmerald = tone === 'emerald';

  return (
    <header
      className={cn(
        'sticky top-0 inset-x-0 z-40 pt-[env(safe-area-inset-top)] border-b print:hidden',
        isEmerald
          ? 'bg-[#0F3D2E]/95 backdrop-blur-md border-[#C9A227]/35 text-white'
          : 'bg-white/95 backdrop-blur-md border-[#C9A227]/25 text-slate-900',
      )}
    >
      <div className="mx-auto flex h-[52px] w-full max-w-3xl items-center gap-2 px-2">
        <button
          type="button"
          onClick={handleBack}
          aria-label="Quay lại"
          className={cn(
            'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition',
            isEmerald
              ? 'text-white hover:bg-white/15 active:bg-white/25'
              : 'text-[#0F3D2E] hover:bg-slate-100 active:bg-slate-200',
          )}
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <div
            className={cn(
              'truncate text-sm font-extrabold leading-tight',
              isEmerald ? 'text-white' : 'text-[#0F3D2E]',
            )}
          >
            {title}
          </div>
          {subtitle && (
            <div
              className={cn(
                'truncate text-[11px] font-medium leading-tight',
                isEmerald ? 'text-emerald-100/85' : 'text-slate-500',
              )}
            >
              {subtitle}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {rightSlot}
          <button
            type="button"
            onClick={handleClose}
            aria-label="Đóng"
            className={cn(
              'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition',
              isEmerald
                ? 'text-white/90 hover:bg-white/15 active:bg-white/25'
                : 'text-slate-600 hover:bg-slate-100 active:bg-slate-200',
            )}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>
    </header>
  );
}
