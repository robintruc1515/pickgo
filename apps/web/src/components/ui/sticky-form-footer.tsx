'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface StickyFormFooterProps {
  children: ReactNode;
  className?: string;
}

export function StickyFormFooter({ children, className }: StickyFormFooterProps) {
  return (
    <div
      className={cn(
        'sticky bottom-0 z-30 -mx-3 sm:mx-0 mt-6 border-t border-slate-200/80 bg-white/95 backdrop-blur-md px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:rounded-b-2xl',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2.5">{children}</div>
    </div>
  );
}
