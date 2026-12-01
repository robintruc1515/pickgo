'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bell, Home, Trophy, User, Users } from 'lucide-react';
import {
  formatUnreadBadge,
  type NotificationFilterTab,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import {
  NotificationDrawer,
  type UserNotificationItem,
} from '@/components/notifications/notification-drawer';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 20;

interface ZaloBottomNavProps {
  activeClubId: string | null;
  userId?: string | null;
  userAvatar?: string | null;
  userName?: string | null;
  pendingClubRequests?: number;
}

export function ZaloBottomNav({
  activeClubId,
  userId = null,
  userAvatar = null,
  userName = null,
  pendingClubRequests = 0,
}: ZaloBottomNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);
  const instanceId = useId().replace(/:/g, '');

  const [optimisticKey, setOptimisticKey] = useState<string | null>(null);

  // Integrated NotificationBell state + Realtime for Tab 4
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [notifLoading, setNotifLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [activeNotifTab, setActiveNotifTab] = useState<NotificationFilterTab>('all');
  const [ringing, setRinging] = useState(false);
  const prevUnreadRef = useRef<number | null>(null);

  useEffect(() => {
    setOptimisticKey(null);
  }, [pathname]);

  const loadNotifications = useCallback(async () => {
    if (!userId) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const [{ data: rows }, { count }] = await Promise.all([
      db
        .from('user_notifications')
        .select('*')
        .eq('recipient_user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(PAGE_SIZE + 1),
      db
        .from('user_notifications')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_user_id', userId)
        .eq('is_read', false),
    ]);

    const list = (rows ?? []) as unknown as UserNotificationItem[];
    setHasMore(list.length > PAGE_SIZE);
    setNotifications(list.slice(0, PAGE_SIZE));
    const nextUnread = count ?? 0;
    if (prevUnreadRef.current !== null && nextUnread > prevUnreadRef.current) {
      setRinging(true);
      setTimeout(() => setRinging(false), 1200);
    }
    prevUnreadRef.current = nextUnread;
    setUnreadNotifs(nextUnread);
    setNotifLoading(false);
  }, [supabase, userId]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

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
    `notifications-${userId ?? 'anon'}-${instanceId}`,
    loadNotifications,
    realtimeFilters,
  );

  const handleLoadMore = async () => {
    if (!userId || loadingMore || !hasMore || notifications.length === 0) return;
    setLoadingMore(true);
    try {
      const lastUpdatedAt = notifications[notifications.length - 1]?.updated_at;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: moreRows } = await (supabase as any)
        .from('user_notifications')
        .select('*')
        .eq('recipient_user_id', userId)
        .lt('updated_at', lastUpdatedAt)
        .order('updated_at', { ascending: false })
        .limit(PAGE_SIZE + 1);

      const list = (moreRows ?? []) as unknown as UserNotificationItem[];
      setHasMore(list.length > PAGE_SIZE);
      setNotifications((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const merged = [...prev];
        for (const item of list.slice(0, PAGE_SIZE)) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSelectNotification = async (item: UserNotificationItem) => {
    if (!item.is_read) {
      setNotifications((prev) =>
        prev.map((n) =>
          n.id === item.id ? { ...n, is_read: true, read_at: new Date().toISOString() } : n,
        ),
      );
      setUnreadNotifs((c) => Math.max(0, c - 1));
      prevUnreadRef.current = Math.max(0, (prevUnreadRef.current ?? 1) - 1);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      void (supabase as any).rpc('mark_notification_read', { p_notification_id: item.id });
    }
    setNotifOpen(false);
    router.push(item.target_url || '/feed');
  };

  const handleMarkAllRead = async () => {
    if (unreadNotifs === 0) return;
    const nowIso = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((n) => (n.is_read ? n : { ...n, is_read: true, read_at: nowIso })),
    );
    setUnreadNotifs(0);
    prevUnreadRef.current = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc('mark_all_notifications_read');
  };

  // Auto-hide in chat detail, referee, live, or onboarding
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

  const notifBadge = formatUnreadBadge(unreadNotifs);

  const isFeedActive =
    pathname === '/feed' || pathname.includes('/feed') || pathname.includes('/memories');
  const isTournamentsActive =
    pathname.includes('/tournaments') || pathname.startsWith('/live');
  const isClubsActive =
    (pathname.startsWith('/clubs') || pathname.includes('/activities')) &&
    !pathname.includes('/tournaments') &&
    !pathname.includes('/feed') &&
    !pathname.includes('/memories') &&
    !pathname.includes('/chat');
  const isNotifsActive = notifOpen || pathname.startsWith('/notifications');
  const isProfileActive = pathname.startsWith('/profile');

  return (
    <>
      <nav
        aria-label="Điều hướng chính"
        className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-white/95 backdrop-blur border-t border-slate-200 pb-[max(0.4rem,env(safe-area-inset-bottom))] shadow-[0_-2px_10px_rgba(0,0,0,0.05)]"
      >
        <div className="mx-auto max-w-md grid grid-cols-5">
          {/* 1. Tường nhà */}
          <Link
            href={currentClubId ? `/clubs/${currentClubId}/feed` : '/feed'}
            prefetch
            onClick={() => setOptimisticKey('feed')}
            className={cn(
              'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
              (optimisticKey ? optimisticKey === 'feed' : isFeedActive)
                ? 'text-[#0F3D2E] font-semibold'
                : 'text-slate-500 font-medium hover:text-slate-800',
            )}
          >
            <div
              className={cn(
                'relative flex items-center justify-center w-11 h-7 rounded-full transition-colors',
                (optimisticKey ? optimisticKey === 'feed' : isFeedActive)
                  ? 'bg-[#0F3D2E]/10 text-[#0F3D2E]'
                  : '',
              )}
            >
              <Home
                strokeWidth={(optimisticKey ? optimisticKey === 'feed' : isFeedActive) ? 2.3 : 1.75}
                className="w-5 h-5"
              />
            </div>
            <span className="mt-0.5 whitespace-nowrap">Tường nhà</span>
          </Link>

          {/* 2. Giải đấu */}
          <Link
            href="/tournaments"
            prefetch
            onClick={() => setOptimisticKey('tournaments')}
            className={cn(
              'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
              (optimisticKey ? optimisticKey === 'tournaments' : isTournamentsActive)
                ? 'text-[#0F3D2E] font-semibold'
                : 'text-slate-500 font-medium hover:text-slate-800',
            )}
          >
            <div
              className={cn(
                'relative flex items-center justify-center w-11 h-7 rounded-full transition-colors',
                (optimisticKey ? optimisticKey === 'tournaments' : isTournamentsActive)
                  ? 'bg-[#0F3D2E]/10 text-[#0F3D2E]'
                  : '',
              )}
            >
              <Trophy
                strokeWidth={
                  (optimisticKey ? optimisticKey === 'tournaments' : isTournamentsActive)
                    ? 2.3
                    : 1.75
                }
                className="w-5 h-5"
              />
            </div>
            <span className="mt-0.5 whitespace-nowrap">Giải đấu</span>
          </Link>

          {/* 3. CLB */}
          <Link
            href="/clubs"
            prefetch
            onClick={() => setOptimisticKey('clubs')}
            className={cn(
              'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
              (optimisticKey ? optimisticKey === 'clubs' : isClubsActive)
                ? 'text-[#0F3D2E] font-semibold'
                : 'text-slate-500 font-medium hover:text-slate-800',
            )}
          >
            <div
              className={cn(
                'relative flex items-center justify-center w-11 h-7 rounded-full transition-colors',
                (optimisticKey ? optimisticKey === 'clubs' : isClubsActive)
                  ? 'bg-[#0F3D2E]/10 text-[#0F3D2E]'
                  : '',
              )}
            >
              <Users
                strokeWidth={
                  (optimisticKey ? optimisticKey === 'clubs' : isClubsActive) ? 2.3 : 1.75
                }
                className="w-5 h-5"
              />
              {pendingClubRequests > 0 && (
                <span
                  aria-label="Có yêu cầu gia nhập CLB mới"
                  className="absolute top-0.5 right-2 w-2 h-2 rounded-full bg-[#C81E3A] ring-2 ring-white"
                />
              )}
            </div>
            <span className="mt-0.5 whitespace-nowrap">CLB</span>
          </Link>

          {/* 4. Thông báo (Bell moved to bottom nav) */}
          <button
            type="button"
            onClick={() => {
              if (userId) {
                setNotifOpen(true);
              } else {
                router.push('/notifications');
              }
            }}
            aria-label={
              unreadNotifs > 0 ? `Thông báo (${unreadNotifs} chưa đọc)` : 'Thông báo'
            }
            className={cn(
              'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
              isNotifsActive
                ? 'text-[#0F3D2E] font-semibold'
                : 'text-slate-500 font-medium hover:text-slate-800',
            )}
          >
            <div
              className={cn(
                'relative flex items-center justify-center w-11 h-7 rounded-full transition-colors',
                isNotifsActive ? 'bg-[#0F3D2E]/10 text-[#0F3D2E]' : '',
              )}
            >
              <Bell
                strokeWidth={isNotifsActive ? 2.3 : 1.75}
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
          </button>

          {/* 5. Cá nhân (Avatar 24x24px with active ring) */}
          <Link
            href="/profile"
            prefetch
            onClick={() => setOptimisticKey('profile')}
            className={cn(
              'relative flex flex-col items-center justify-center min-h-[52px] pt-1.5 pb-1 px-0.5 text-[11px] leading-tight transition-colors select-none active:scale-95',
              (optimisticKey ? optimisticKey === 'profile' : isProfileActive)
                ? 'text-[#0F3D2E] font-semibold'
                : 'text-slate-500 font-medium hover:text-slate-800',
            )}
          >
            <div className="relative flex items-center justify-center w-11 h-7">
              <div
                className={cn(
                  'w-6 h-6 rounded-full overflow-hidden flex items-center justify-center bg-slate-100 text-slate-600 transition',
                  (optimisticKey ? optimisticKey === 'profile' : isProfileActive)
                    ? 'ring-2 ring-[#0F3D2E] ring-offset-1'
                    : 'border border-slate-200',
                )}
              >
                {userAvatar ? (
                  <img
                    src={userAvatar}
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

      {/* Full-screen Notification Drawer on Mobile */}
      <NotificationDrawer
        open={notifOpen}
        mode="overlay"
        notifications={notifications}
        unreadCount={unreadNotifs}
        loading={notifLoading}
        loadingMore={loadingMore}
        hasMore={hasMore}
        activeTab={activeNotifTab}
        onTabChange={setActiveNotifTab}
        onClose={() => setNotifOpen(false)}
        onSelectNotification={handleSelectNotification}
        onMarkAllRead={handleMarkAllRead}
        onLoadMore={handleLoadMore}
      />
    </>
  );
}
