'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';

/**
 * Determines whether a dashboard route renders in true Edge-to-Edge Full-Bleed
 * mode (`px-0 pt-0` on `< 768px`) or keeps standard form/utility padding
 * (`px-3 pt-3 md:px-0 md:pt-0`) on mobile.
 */
export function isFullBleedMobileRoute(pathname: string): boolean {
  if (!pathname) return false;

  if (
    pathname === '/feed' ||
    pathname === '/clubs' ||
    pathname === '/tournaments' ||
    pathname === '/notifications' ||
    pathname.startsWith('/notifications/') ||
    pathname === '/profile' ||
    pathname.startsWith('/profile/') ||
    pathname === '/chat' ||
    pathname.startsWith('/chat/dm') ||
    pathname.startsWith('/onboarding/')
  ) {
    return true;
  }

  // Visitor profile (/members/[userId] or /clubs/[clubId]/members/[userId])
  if (
    /^\/members\/[^/]+$/.test(pathname) ||
    /^\/clubs\/[^/]+\/members\/[^/]+$/.test(pathname)
  ) {
    return true;
  }

  // Club detail, Club feed, Club chat, Club memories, Club hall-of-fame, Club live room
  if (
    pathname !== '/clubs/new' &&
    (/^\/clubs\/[^/]+$/.test(pathname) ||
      /^\/clubs\/[^/]+\/(feed|chat|memories|hall-of-fame)$/.test(pathname) ||
      /^\/clubs\/[^/]+\/live\/[^/]+$/.test(pathname))
  ) {
    return true;
  }

  // Tournament detail (/tournaments/[tournamentId]), excluding /tournaments/new & /print
  if (
    pathname !== '/tournaments/new' &&
    /^\/tournaments\/[^/]+$/.test(pathname)
  ) {
    return true;
  }

  return false;
}

export function MobileRouteShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const fullBleed = isFullBleedMobileRoute(pathname);

  return (
    <div className={fullBleed ? 'w-full' : 'w-full px-3 pt-3 md:px-0 md:pt-0'}>
      {children}
    </div>
  );
}
