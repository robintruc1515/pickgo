'use client';

import Link from 'next/link';
import type { MouseEvent, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function buildMemberProfileHref(userId?: string | null): string | null {
  if (!userId || typeof userId !== 'string') return null;
  const trimmed = userId.trim();
  if (!trimmed) return null;
  return `/members/${trimmed}`;
}

export function UserProfileLink({
  userId,
  children,
  className,
  stopPropagation = false,
  onClick,
  ariaLabel,
}: {
  userId?: string | null;
  children: ReactNode;
  className?: string;
  stopPropagation?: boolean;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  ariaLabel?: string;
}) {
  const href = buildMemberProfileHref(userId);
  if (!href) {
    return (
      <span
        onClick={(e) => {
          if (stopPropagation) e.stopPropagation();
          onClick?.(e);
        }}
        className={className}
      >
        {children}
      </span>
    );
  }

  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      onClick={(e) => {
        if (stopPropagation) e.stopPropagation();
        onClick?.(e);
      }}
      className={cn('cursor-pointer transition-opacity active:opacity-75', className)}
    >
      {children}
    </Link>
  );
}
