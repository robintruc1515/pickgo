'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  MessageCircle,
  Trophy,
  CalendarDays,
  Newspaper,
  User,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface ZaloBottomNavProps {
  activeClubId: string | null;
  unreadCount?: number;
}

export function ZaloBottomNav({ activeClubId, unreadCount = 0 }: ZaloBottomNavProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [optimisticKey, setOptimisticKey] = useState<string | null>(null);

  useEffect(() => {
    setOptimisticKey(null);
  }, [pathname]);

  // Tự động ẩn khi vào Phòng chat chi tiết, Trọng tài hoặc TV Mode
  const isChatDetail = pathname.includes('/chat') && Boolean(searchParams.get('channel'));
  const isSpecialMode =
    pathname.startsWith('/referee') ||
    pathname.startsWith('/live') ||
    pathname.startsWith('/onboarding');

  if (isChatDetail || isSpecialMode) {
    return null;
  }

  const clubMatch = pathname.match(/^\/clubs\/([^/]+)/);
  const currentClubId =
    clubMatch && clubMatch[1] !== 'new' ? clubMatch[1] : activeClubId;

  const tabs = [
    {
      key: 'chat',
      label: 'Tin nhắn',
      href: currentClubId ? `/clubs/${currentClubId}/chat` : '/dashboard',
      icon: MessageCircle,
      active: pathname.includes('/chat'),
      badge: unreadCount > 0 ? (unreadCount > 5 ? '5+' : String(unreadCount)) : null,
    },
    {
      key: 'tournaments',
      label: 'Giải đấu',
      href: currentClubId ? `/clubs/${currentClubId}/tournaments` : '/dashboard',
      icon: Trophy,
      active:
        pathname.includes('/tournaments') ||
        (pathname.startsWith('/tournaments/') && !pathname.includes('/referee')),
      badge: null,
    },
    {
      key: 'activities',
      label: 'Lịch sân',
      href: currentClubId ? `/clubs/${currentClubId}/activities` : '/dashboard',
      icon: CalendarDays,
      active: pathname.includes('/activities'),
      badge: null,
    },
    {
      key: 'feed',
      label: 'Tường nhà',
      href: currentClubId ? `/clubs/${currentClubId}/feed` : '/dashboard',
      icon: Newspaper,
      active: pathname.includes('/feed') || pathname.includes('/memories'),
      badge: null,
    },
    {
      key: 'profile',
      label: 'Cá nhân',
      href: '/profile',
      icon: User,
      active: pathname.startsWith('/profile'),
      badge: null,
    },
  ];

  return (
    <nav
      aria-label="Điều hướng chính"
      className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-white/95 backdrop-blur border-t border-gray-200 safe-area-pb shadow-[0_-2px_10px_rgba(0,0,0,0.05)]"
    >
      <div className="mx-auto max-w-md grid grid-cols-5">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isTabActive = optimisticKey ? optimisticKey === tab.key : tab.active;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              prefetch
              onClick={() => setOptimisticKey(tab.key)}
              className={cn(
                'relative flex flex-col items-center justify-center min-h-[56px] py-1.5 px-1 text-[11px] font-medium transition-colors select-none active:scale-95',
                isTabActive
                  ? 'text-[#0068FF]'
                  : 'text-gray-500 hover:text-gray-800',
              )}
            >
              <div className="relative">
                <Icon
                  className={cn(
                    'w-6 h-6 transition-transform',
                    isTabActive && 'scale-105 stroke-[2.3]',
                  )}
                />
                {tab.badge && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#EF4444] text-white text-[10px] font-bold flex items-center justify-center leading-none shadow-sm">
                    {tab.badge}
                  </span>
                )}
              </div>
              <span className="mt-1 truncate max-w-full">{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
