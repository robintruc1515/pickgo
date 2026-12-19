'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';
import {
  formatUnreadBadge,
  type NotificationFilterTab,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { getSwrCache, setSwrCache } from '@/lib/cache/swr-cache';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { cn } from '@/lib/utils';
import {
  NotificationDrawer,
  type UserNotificationItem,
} from './notification-drawer';

const PAGE_SIZE = 20;

interface NotificationBellProps {
  userId: string;
  mode?: 'bell' | 'page';
  className?: string;
}

export function NotificationBell({
  userId,
  mode = 'bell',
  className,
}: NotificationBellProps) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const instanceId = useId().replace(/:/g, '');

  const [open, setOpen] = useState(mode === 'page');
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [activeTab, setActiveTab] = useState<NotificationFilterTab>('all');
  const [ringing, setRinging] = useState(false);
  const prevUnreadRef = useRef<number | null>(null);

  const loadNotifications = useCallback(async () => {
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
    const nextHasMore = list.length > PAGE_SIZE;
    const sliced = list.slice(0, PAGE_SIZE);
    setHasMore(nextHasMore);
    setNotifications(sliced);
    const nextUnread = count ?? 0;
    if (prevUnreadRef.current !== null && nextUnread > prevUnreadRef.current) {
      setRinging(true);
      setTimeout(() => setRinging(false), 1200);
    }
    prevUnreadRef.current = nextUnread;
    setUnreadCount(nextUnread);
    setLoading(false);
    setSwrCache(`notifications:${userId}`, {
      items: sliced,
      unreadCount: nextUnread,
      hasMore: nextHasMore,
    });
  }, [supabase, userId]);

  useEffect(() => {
    const cached = getSwrCache<{
      items: UserNotificationItem[];
      unreadCount: number;
      hasMore: boolean;
    }>(`notifications:${userId}`);
    if (cached) {
      setNotifications(cached.items);
      setUnreadCount(cached.unreadCount);
      setHasMore(cached.hasMore);
      prevUnreadRef.current = cached.unreadCount;
      setLoading(false);
    }
    void loadNotifications();
  }, [loadNotifications, userId]);

  // Unique channel per mount + auto resync on iOS unlock / reconnect
  const realtimeFilters = useMemo(
    () => [
      {
        event: '*' as const,
        table: 'user_notifications',
        filter: `recipient_user_id=eq.${userId}`,
      },
    ],
    [userId],
  );

  useRealtimeResync(
    `notifications-${userId}-${instanceId}`,
    loadNotifications,
    realtimeFilters,
    400,
    mode === 'bell' ? 500 : 250,
  );

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore || notifications.length === 0) return;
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
      setUnreadCount((c) => Math.max(0, c - 1));
      prevUnreadRef.current = Math.max(0, (prevUnreadRef.current ?? 1) - 1);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      void (supabase as any).rpc('mark_notification_read', { p_notification_id: item.id }).then(() => {
        window.dispatchEvent(new CustomEvent('pickgo:notifications-changed'));
      });
    }

    if (mode === 'bell') {
      setOpen(false);
    }
    router.push(item.target_url || '/feed');
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    const nowIso = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((n) => (n.is_read ? n : { ...n, is_read: true, read_at: nowIso })),
    );
    setUnreadCount(0);
    prevUnreadRef.current = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc('mark_all_notifications_read');
    window.dispatchEvent(new CustomEvent('pickgo:notifications-changed'));
  };

  const handleDeleteOne = async (id: string) => {
    const prevNotifications = notifications;
    const prevUnread = unreadCount;
    const target = notifications.find((n) => n.id === id);
    const wasUnread = Boolean(target && !target.is_read);

    setNotifications((prev) => prev.filter((n) => n.id !== id));
    if (wasUnread) {
      const nextUnread = Math.max(0, prevUnread - 1);
      setUnreadCount(nextUnread);
      prevUnreadRef.current = nextUnread;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('delete_notification', {
      p_notification_id: id,
    });

    if (error) {
      setNotifications(prevNotifications);
      setUnreadCount(prevUnread);
      prevUnreadRef.current = prevUnread;
      return;
    }

    window.dispatchEvent(new CustomEvent('pickgo:notifications-changed'));
  };

  const handleDeleteRead = async () => {
    const hasRead = notifications.some((n) => n.is_read);
    if (!hasRead) return;

    const prevNotifications = notifications;
    setNotifications((prev) => prev.filter((n) => !n.is_read));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('delete_read_notifications');

    if (error) {
      setNotifications(prevNotifications);
      return;
    }

    window.dispatchEvent(new CustomEvent('pickgo:notifications-changed'));
  };

  const handleDeleteBulk = async (ids: string[]) => {
    if (ids.length === 0) return;
    const prevNotifications = notifications;
    const prevUnread = unreadCount;
    const idSet = new Set(ids);
    const removedUnread = notifications.filter((n) => idSet.has(n.id) && !n.is_read).length;

    setNotifications((prev) => prev.filter((n) => !idSet.has(n.id)));
    if (removedUnread > 0) {
      const nextUnread = Math.max(0, prevUnread - removedUnread);
      setUnreadCount(nextUnread);
      prevUnreadRef.current = nextUnread;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('delete_notifications_bulk', {
      p_notification_ids: ids,
    });

    if (error) {
      setNotifications(prevNotifications);
      setUnreadCount(prevUnread);
      prevUnreadRef.current = prevUnread;
      return;
    }

    window.dispatchEvent(new CustomEvent('pickgo:notifications-changed'));
  };

  if (mode === 'page') {
    return (
      <NotificationDrawer
        open
        mode="page"
        notifications={notifications}
        unreadCount={unreadCount}
        loading={loading}
        loadingMore={loadingMore}
        hasMore={hasMore}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onSelectNotification={handleSelectNotification}
        onMarkAllRead={handleMarkAllRead}
        onDeleteOne={handleDeleteOne}
        onDeleteRead={handleDeleteRead}
        onDeleteBulk={handleDeleteBulk}
        onLoadMore={handleLoadMore}
      />
    );
  }

  const badgeText = formatUnreadBadge(unreadCount);

  return (
    <div className={cn('relative', className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={
          unreadCount > 0 ? `Thông báo (${unreadCount} chưa đọc)` : 'Thông báo'
        }
        aria-expanded={open}
        className={cn(
          'relative min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center transition-colors',
          open
            ? 'bg-[#0F3D2E]/10 text-[#0F3D2E]'
            : 'bg-slate-100 hover:bg-slate-200 text-slate-700',
        )}
      >
        <Bell
          className={cn(
            'w-5 h-5',
            ringing && 'motion-safe:animate-bounce text-[#0F3D2E]',
          )}
        />
        {badgeText && (
          <span
            data-testid="notification-unread-badge"
            className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#C81E3A] text-white text-[10px] font-bold leading-none flex items-center justify-center border-2 border-white shadow-xs"
          >
            {badgeText}
          </span>
        )}
      </button>

      <NotificationDrawer
        open={open}
        mode="overlay"
        notifications={notifications}
        unreadCount={unreadCount}
        loading={loading}
        loadingMore={loadingMore}
        hasMore={hasMore}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onClose={() => setOpen(false)}
        onSelectNotification={handleSelectNotification}
        onMarkAllRead={handleMarkAllRead}
        onDeleteOne={handleDeleteOne}
        onDeleteRead={handleDeleteRead}
        onDeleteBulk={handleDeleteBulk}
        onLoadMore={handleLoadMore}
      />
    </div>
  );
}
