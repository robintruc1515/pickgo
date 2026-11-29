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
  const [liveUnread, setLiveUnread] = useState<number>(unreadCount);

  useEffect(() => {
    setOptimisticKey(null);
  }, [pathname]);

  useEffect(() => {
    setLiveUnread(unreadCount);
  }, [unreadCount]);

  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<number>;
      if (typeof custom.detail === 'number') {
        setLiveUnread(custom.detail);
      }
    };
    window.addEventListener('pickgo:unread-count', handler);
    return () => window.removeEventListener('pickgo:unread-count', handler);
  }, []);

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

  const badgeText =
    liveUnread > 0 ? (liveUnread > 5 ? '5+' : String(liveUnread)) : null;

  const tabs = [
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
    {
      key: 'chat',
      label: 'Tin nhắn',
      href: currentClubId ? `/clubs/${currentClubId}/chat` : '/dashboard',
      icon: MessageCircle,
      active: pathname.includes('/chat'),
      badge: badgeText,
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
      key: 'tournaments',
      label: 'Giải đấu',
      href: currentClubId ? `/clubs/${currentClubId}/tournaments` : '/dashboard',
      icon: Trophy,
      active:
        pathname.includes('/tournaments') ||
        (pathname.startsWith('/tournaments/') && !pathname.includes('/referee')),
      badge: null,
    },
  ];

  return (
    <nav
      aria-label="Điều hướng chính"
      className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-white/95 backdrop-blur border-t border-slate-200 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-2px_10px_rgba(0,0,0,0.05)]"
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
                'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
                isTabActive
                  ? 'text-[#0F3D2E] font-semibold'
                  : 'text-slate-500 font-medium hover:text-slate-800',
              )}
            >
              <div
                className={cn(
                  'relative flex items-center justify-center w-12 h-7 rounded-full transition-colors',
                  isTabActive ? 'bg-[#ECFDF5] text-[#0F3D2E]' : '',
                )}
              >
                <Icon
                  strokeWidth={isTabActive ? 2.2 : 1.75}
                  className="w-5 h-5"
                />
                {tab.badge && (
                  <span className="absolute -top-1 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#C81E3A] text-white text-[10px] font-bold flex items-center justify-center leading-none shadow-sm">
                    {tab.badge}
                  </span>
                )}
              </div>
              <span className="mt-0.5 whitespace-nowrap">{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
