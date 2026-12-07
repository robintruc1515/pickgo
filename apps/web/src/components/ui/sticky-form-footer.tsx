'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface StickyFormFooterProps {
  children: ReactNode;
  className?: string;
  offsetForBottomNav?: boolean;
}

export function StickyFormFooter({
  children,
  className,
  offsetForBottomNav = true,
}: StickyFormFooterProps) {
  return (
    <div
      className={cn(
        'sticky z-30 -mx-3 sm:mx-0 mt-6 border-t border-slate-200/80 bg-white/95 backdrop-blur-md px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:rounded-b-2xl shadow-[0_-4px_12px_rgba(15,23,42,0.04)]',
        offsetForBottomNav
          ? 'bottom-[calc(4rem+env(safe-area-inset-bottom))] lg:bottom-0'
          : 'bottom-0',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2.5">{children}</div>
    </div>
  );
}
