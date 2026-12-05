'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Bell, Home, Trophy, User, Users } from 'lucide-react';
import { formatUnreadBadge } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

interface ZaloBottomNavProps {
  activeClubId: string | null;
  userId?: string | null;
  userAvatar?: string | null;
  userName?: string | null;
  pendingClubRequests?: number;
  hidden?: boolean;
}

export function ZaloBottomNav({
  activeClubId,
  userId = null,
  userAvatar = null,
  userName = null,
  pendingClubRequests = 0,
  hidden = false,
}: ZaloBottomNavProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);
  const instanceId = useId().replace(/:/g, '');

  const [optimisticKey, setOptimisticKey] = useState<string | null>(null);

  // Realtime unread notification badge for Tab 4 (Thông báo)
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [ringing, setRinging] = useState(false);
  const prevUnreadRef = useRef<number | null>(null);

  useEffect(() => {
    setOptimisticKey(null);
  }, [pathname]);

  const loadUnreadCount = useCallback(async () => {
    if (!userId) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const { count } = await db
      .from('user_notifications')
      .select('id', { count: 'exact', head: true })
      .eq('recipient_user_id', userId)
      .eq('is_read', false);

    const nextUnread = count ?? 0;
    if (prevUnreadRef.current !== null && nextUnread > prevUnreadRef.current) {
      setRinging(true);
      setTimeout(() => setRinging(false), 1200);
    }
    prevUnreadRef.current = nextUnread;
    setUnreadNotifs(nextUnread);
  }, [supabase, userId]);

  useEffect(() => {
    void loadUnreadCount();
  }, [loadUnreadCount]);

  useEffect(() => {
    const onNotificationsChanged = () => {
      void loadUnreadCount();
    };
    window.addEventListener('pickgo:notifications-changed', onNotificationsChanged);
    return () => {
      window.removeEventListener('pickgo:notifications-changed', onNotificationsChanged);
    };
  }, [loadUnreadCount]);

  const realtimeFilters = useMemo(
    () =>
      userId
        ? [
            {
              event: '*' as const,
              table: 'user_notifications',
              filter: `recipient_user_id=eq.${userId}`,
            },
          ]
        : [],
    [userId],
  );

  useRealtimeResync(
    `notifications-nav-${userId ?? 'anon'}-${instanceId}`,
    loadUnreadCount,
    realtimeFilters,
  );

  // Auto-hide in chat detail (group channel or DM 1-1), referee, onboarding, or fullscreen TV view
  const isChatDetail =
    (pathname.includes('/chat') && Boolean(searchParams.get('channel'))) ||
    /^\/chat\/dm\/[^/]+/.test(pathname);
  const isSpecialMode =
    pathname.startsWith('/referee') ||
    pathname.startsWith('/onboarding') ||
    /^\/clubs\/[^/]+\/live\/[^/]+/.test(pathname);
  const isLiveTvQuery =
    pathname.startsWith('/live') &&
    (searchParams.get('view') === 'bracket-tv' || searchParams.get('view') === 'draw-tv');

  if (hidden || isChatDetail || isSpecialMode || isLiveTvQuery) {
    return null;
  }

  const clubMatch = pathname.match(/^\/clubs\/([^/]+)/);
  const currentClubId =
    clubMatch && clubMatch[1] !== 'new' ? clubMatch[1] : activeClubId;

  const notifBadge = formatUnreadBadge(unreadNotifs);

  const isFeedActive = pathname === '/feed' || pathname.includes('/feed');
  const isTournamentsActive =
    pathname.includes('/tournaments') ||
    pathname.startsWith('/live') ||
    pathname.startsWith('/register');
  const isClubsActive =
    (pathname.startsWith('/clubs') || pathname.includes('/activities')) &&
    !pathname.includes('/tournaments') &&
    !pathname.includes('/feed');
  const isNotifsActive =
    pathname === '/notifications' || pathname.startsWith('/notifications/');
  const isProfileActive = pathname.startsWith('/profile');

  const feedActive = optimisticKey ? optimisticKey === 'feed' : isFeedActive;
  const tournamentsActive = optimisticKey
    ? optimisticKey === 'tournaments'
    : isTournamentsActive;
  const clubsActive = optimisticKey ? optimisticKey === 'clubs' : isClubsActive;
  const notifsActive = optimisticKey
    ? optimisticKey === 'notifications'
    : isNotifsActive;
  const profileActive = optimisticKey ? optimisticKey === 'profile' : isProfileActive;

  return (
    <nav
      aria-label="Điều hướng chính"
      className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-white/95 backdrop-blur border-t border-slate-200 pb-[max(0.4rem,env(safe-area-inset-bottom))] shadow-[0_-2px_10px_rgba(0,0,0,0.05)]"
    >
      <div className="mx-auto max-w-md grid grid-cols-5">
        {/* 1. Tường nhà */}
        <Link
          href={currentClubId ? `/clubs/${currentClubId}/feed` : '/feed'}
          prefetch
          aria-current={feedActive ? 'page' : undefined}
          onClick={() => setOptimisticKey('feed')}
          className={cn(
            'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
            feedActive
              ? 'text-[#0F3D2E] font-semibold'
              : 'text-slate-500 font-medium hover:text-slate-800',
          )}
        >
          <div
            className={cn(
              'relative flex items-center justify-center w-11 h-7 rounded-full transition-colors',
              feedActive ? 'bg-[#ECFDF5] text-[#0F3D2E]' : '',
            )}
          >
            <Home strokeWidth={feedActive ? 2.3 : 1.75} className="w-5 h-5" />
          </div>
          <span className="mt-0.5 whitespace-nowrap">Tường nhà</span>
        </Link>

        {/* 2. Giải đấu */}
        <Link
          href="/tournaments"
          prefetch
          aria-current={tournamentsActive ? 'page' : undefined}
          onClick={() => setOptimisticKey('tournaments')}
          className={cn(
            'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
            tournamentsActive
              ? 'text-[#0F3D2E] font-semibold'
              : 'text-slate-500 font-medium hover:text-slate-800',
          )}
        >
          <div
            className={cn(
              'relative flex items-center justify-center w-11 h-7 rounded-full transition-colors',
              tournamentsActive ? 'bg-[#ECFDF5] text-[#0F3D2E]' : '',
            )}
          >
            <Trophy strokeWidth={tournamentsActive ? 2.3 : 1.75} className="w-5 h-5" />
          </div>
          <span className="mt-0.5 whitespace-nowrap">Giải đấu</span>
        </Link>

        {/* 3. CLB */}
        <Link
          href="/clubs"
          prefetch
          aria-current={clubsActive ? 'page' : undefined}
          onClick={() => setOptimisticKey('clubs')}
          className={cn(
            'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
            clubsActive
              ? 'text-[#0F3D2E] font-semibold'
              : 'text-slate-500 font-medium hover:text-slate-800',
          )}
        >
          <div
            className={cn(
              'relative flex items-center justify-center w-11 h-7 rounded-full transition-colors',
              clubsActive ? 'bg-[#ECFDF5] text-[#0F3D2E]' : '',
            )}
          >
            <Users strokeWidth={clubsActive ? 2.3 : 1.75} className="w-5 h-5" />
            {pendingClubRequests > 0 && (
              <span
                aria-label="Có yêu cầu gia nhập CLB mới"
                className="absolute top-0.5 right-2 w-2 h-2 rounded-full bg-[#C81E3A] ring-2 ring-white"
              />
            )}
          </div>
          <span className="mt-0.5 whitespace-nowrap">CLB</span>
        </Link>

        {/* 4. Thông báo */}
        <Link
          href="/notifications"
          prefetch
          aria-current={notifsActive ? 'page' : undefined}
          onClick={() => setOptimisticKey('notifications')}
          aria-label={
            unreadNotifs > 0 ? `Thông báo (${unreadNotifs} chưa đọc)` : 'Thông báo'
          }
          className={cn(
            'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
            notifsActive
              ? 'text-[#0F3D2E] font-semibold'
              : 'text-slate-500 font-medium hover:text-slate-800',
          )}
        >
          <div
            className={cn(
              'relative flex items-center justify-center w-11 h-7 rounded-full transition-colors',
              notifsActive ? 'bg-[#ECFDF5] text-[#0F3D2E]' : '',
            )}
          >
            <Bell
              strokeWidth={notifsActive ? 2.3 : 1.75}
              className={cn(
                'w-5 h-5',
                ringing && 'motion-safe:animate-bounce text-[#0F3D2E]',
              )}
            />
            {notifBadge && (
              <span
                data-testid="bottom-nav-notification-badge"
                className="absolute -top-0.5 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#C81E3A] text-white text-[10px] font-bold flex items-center justify-center leading-none border-2 border-white shadow-xs"
              >
                {notifBadge}
              </span>
            )}
          </div>
          <span className="mt-0.5 whitespace-nowrap">Thông báo</span>
        </Link>

        {/* 5. Cá nhân (Avatar 24x24px with active ring) */}
        <Link
          href="/profile"
          prefetch
          aria-current={profileActive ? 'page' : undefined}
          onClick={() => setOptimisticKey('profile')}
          className={cn(
            'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
            profileActive
              ? 'text-[#0F3D2E] font-semibold'
              : 'text-slate-500 font-medium hover:text-slate-800',
          )}
        >
          <div
            className={cn(
              'relative flex items-center justify-center w-11 h-7 rounded-full transition-colors',
              profileActive ? 'bg-[#ECFDF5]' : '',
            )}
          >
            <div
              className={cn(
                'w-6 h-6 rounded-full overflow-hidden flex items-center justify-center bg-slate-100 text-slate-600 transition',
                profileActive
                  ? 'ring-2 ring-[#0F3D2E] ring-offset-1'
                  : 'border border-slate-200',
              )}
            >
              {userAvatar ? (
                <img
                  src={resolveMediaUrl(userAvatar) ?? userAvatar}
                  alt={userName || 'Cá nhân'}
                  className="w-6 h-6 rounded-full object-cover"
                />
              ) : (
                <User className="w-3.5 h-3.5" />
              )}
            </div>
          </div>
          <span className="mt-0.5 whitespace-nowrap">Cá nhân</span>
        </Link>
      </div>
    </nav>
  );
}
