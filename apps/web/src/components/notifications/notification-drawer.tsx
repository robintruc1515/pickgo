'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Bell, BellRing, CheckCheck, Loader2, Newspaper, Share, Sparkles, Trophy, Users } from 'lucide-react';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import { SparseStateActionCard } from '@/components/ui/sparse-state-action-card';
import {
  filterNotifications,
  formatRelativeTimeVi,
  getNotificationBadgeMeta,
  partitionNotificationsByRecency,
  type NotificationFilterTab,
  type NotificationType,
} from '@tournament-os/engine';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import { cn } from '@/lib/utils';

export interface UserNotificationItem {
  id: string;
  recipient_user_id: string;
  actor_user_id: string | null;
  actor_count: number;
  club_id: string | null;
  type: NotificationType | string;
  category: string;
  entity_type: string | null;
  entity_id: string | null;
  group_key: string | null;
  title: string;
  body: string | null;
  target_url: string;
  metadata: {
    actor_name?: string;
    actor_avatar_url?: string | null;
    emoji?: string;
    [key: string]: unknown;
  } | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
  updated_at: string;
}

interface NotificationDrawerProps {
  open: boolean;
  mode?: 'overlay' | 'page';
  notifications: UserNotificationItem[];
  unreadCount: number;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  activeTab: NotificationFilterTab;
  onTabChange: (tab: NotificationFilterTab) => void;
  onClose?: () => void;
  onSelectNotification: (item: UserNotificationItem) => void;
  onMarkAllRead: () => void;
  onLoadMore: () => void;
}

const FILTER_TABS: Array<{ key: NotificationFilterTab; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'unread', label: 'Chưa đọc' },
  { key: 'tournament', label: 'Giải & Sân' },
];

export function NotificationDrawer({
  open,
  mode = 'overlay',
  notifications,
  unreadCount,
  loading,
  loadingMore,
  hasMore,
  activeTab,
  onTabChange,
  onClose,
  onSelectNotification,
  onMarkAllRead,
  onLoadMore,
}: NotificationDrawerProps) {
  const { pushStatus, isLoading: pushLoading, subscribe: subscribeWebPush } = usePushNotifications();
  const [showIosGuide, setShowIosGuide] = useState(false);

  if (!open && mode === 'overlay') return null;

  const filtered = filterNotifications(notifications, activeTab);
  const { recent, earlier } = partitionNotificationsByRecency(filtered);

  const renderItem = (item: UserNotificationItem) => {
    const meta = getNotificationBadgeMeta(item.type);
    const actorName = item.metadata?.actor_name || 'PickGo';
    const actorAvatar = item.metadata?.actor_avatar_url || null;

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectNotification(item)}
        className={cn(
          'w-full text-left flex items-start gap-3 px-4 py-3 transition-colors border-b border-slate-100/80 last:border-b-0',
          item.is_read
            ? 'bg-white hover:bg-slate-50'
            : 'bg-[#0F3D2E]/[0.05] hover:bg-[#0F3D2E]/[0.08]',
        )}
      >
        <div className="relative shrink-0">
          <AvatarWithFrame src={actorAvatar} name={actorName} size="md" />
          <span
            className={cn(
              'absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ring-2 ring-white shadow-xs',
              meta.bgClass,
              meta.textClass,
            )}
            aria-label={meta.label}
          >
            {meta.symbol}
          </span>
        </div>

        <div className="flex-1 min-w-0">
          <p
            className={cn(
              'text-[13px] leading-snug text-slate-900 line-clamp-2',
              !item.is_read ? 'font-semibold' : 'font-normal',
            )}
          >
            {item.title}
          </p>
          {item.body && (
            <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{item.body}</p>
          )}
          <p
            className={cn(
              'text-[11px] mt-1',
              !item.is_read ? 'font-semibold text-[#0F3D2E]' : 'text-slate-400',
            )}
          >
            {formatRelativeTimeVi(item.updated_at)}
          </p>
        </div>

        {!item.is_read && (
          <span
            className="w-2.5 h-2.5 rounded-full bg-[#165B43] shrink-0 mt-2"
            aria-label="Chưa đọc"
          />
        )}
      </button>
    );
  };

  const content = (
    <>
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 bg-white shrink-0">
        <div className="flex items-center gap-2">
          {mode === 'overlay' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="md:hidden min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-slate-600 hover:bg-slate-100"
              aria-label="Đóng thông báo"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <h2 className="text-base font-bold text-slate-900">Thông báo</h2>
          {unreadCount > 0 && (
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#C81E3A]/10 text-[#C81E3A]">
              {unreadCount} mới
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onMarkAllRead}
          disabled={unreadCount === 0}
          className={cn(
            'inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-lg text-xs font-semibold transition',
            unreadCount > 0
              ? 'text-[#0F3D2E] hover:bg-[#0F3D2E]/10'
              : 'text-slate-400 cursor-not-allowed',
          )}
        >
          <CheckCheck className="w-4 h-4" />
          <span>Đọc tất cả</span>
        </button>
      </div>

      {/* Filter pills */}
      <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-slate-100 bg-slate-50/60 shrink-0 overflow-x-auto no-scrollbar">
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => onTabChange(tab.key)}
            className={cn(
              'min-h-[34px] px-3 rounded-full text-xs font-semibold transition shrink-0',
              activeTab === tab.key
                ? 'bg-[#0F3D2E] text-white shadow-xs'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Lock-screen PWA Web Push shortcut */}
      {(pushStatus === 'unsubscribed' || pushStatus === 'ios_needs_install') && (
        <div className="px-4 py-2.5 bg-gradient-to-r from-[#0F3D2E]/5 via-amber-50/60 to-white border-b border-slate-100 shrink-0">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-start gap-2 min-w-0">
              <BellRing className="w-4 h-4 text-[#0F3D2E] shrink-0 mt-0.5" />
              <p className="text-[11px] leading-snug text-slate-700">
                Bật thông báo màn hình khóa để không lỡ gọi sân, lời mời giải &amp; @tag
              </p>
            </div>
            {pushStatus === 'ios_needs_install' ? (
              <button
                type="button"
                onClick={() => setShowIosGuide((v) => !v)}
                className="min-h-[44px] px-3 rounded-xl bg-[#0F3D2E] text-white text-[11px] font-semibold shrink-0 hover:bg-[#165B43] transition"
              >
                {showIosGuide ? 'Ẩn hướng dẫn' : 'Cài PWA iOS'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void subscribeWebPush()}
                disabled={pushLoading}
                className="min-h-[44px] px-3 rounded-xl bg-[#0F3D2E] text-white text-[11px] font-semibold shrink-0 hover:bg-[#165B43] transition disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {pushLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                <span>{pushLoading ? 'Đang bật...' : 'Bật ngay'}</span>
              </button>
            )}
          </div>
          {showIosGuide && pushStatus === 'ios_needs_install' && (
            <ol className="mt-2 text-[11px] text-slate-600 space-y-1 pl-4 list-decimal">
              <li className="flex items-center gap-1">
                <span>1. Chạm biểu tượng Chia sẻ</span>
                <Share className="w-3 h-3 inline text-[#0F3D2E]" />
                <span>trên Safari</span>
              </li>
              <li>Chọn &ldquo;Thêm vào MH chính&rdquo; (Add to Home Screen)</li>
              <li>Mở app PickGo từ Màn hình chính để bật thông báo khóa màn hình</li>
            </ol>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100/60">
        {loading ? (
          <div className="flex items-center justify-center py-12 text-slate-400 gap-2 text-xs">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Đang tải thông báo...</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center mx-auto">
              <Bell className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-800">
                {activeTab === 'unread'
                  ? 'Bạn đã đọc hết thông báo'
                  : 'Chưa có thông báo nào'}
              </p>
              <p className="text-xs text-slate-500">
                Mọi tương tác bài viết, nhắc tên, lời mời giải đấu và danh hiệu mới sẽ hiện tại đây.
              </p>
            </div>
            <Link
              href="/profile"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 transition"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#C9A227]" />
              <span>Bật thông báo đẩy PWA trên điện thoại</span>
            </Link>
          </div>
        ) : (
          <div>
            {recent.length > 0 && (
              <div>
                <div className="px-4 py-2 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Mới
                </div>
                {recent.map(renderItem)}
              </div>
            )}
            {earlier.length > 0 && (
              <div>
                <div className="px-4 py-2 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Trước đó
                </div>
                {earlier.map(renderItem)}
              </div>
            )}

            {hasMore && (
              <div className="p-3 text-center bg-white">
                <button
                  type="button"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 transition"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{loadingMore ? 'Đang tải...' : 'Xem thông báo cũ hơn'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Sparse State Next Actions when fewer than 3 notifications */}
        {!loading && filtered.length < 3 && (
          <div className="p-4 bg-slate-50/60">
            <SparseStateActionCard
              title="Gợi ý tiếp theo"
              subtitle="Khám phá nhanh các hoạt động đang diễn ra trên PickGo"
              actions={[
                {
                  label: 'Khám phá Tường nhà CLB',
                  description: 'Xem bài viết mới, Stories 24h & kèo sân',
                  href: '/feed',
                  icon: <Newspaper className="w-4 h-4" />,
                  accent: 'primary',
                },
                {
                  label: 'Xem Giải đấu & Tỷ số Live',
                  description: 'Đăng ký giải đang mở hoặc theo dõi BXH',
                  href: '/tournaments',
                  icon: <Trophy className="w-4 h-4" />,
                  accent: 'gold',
                },
                {
                  label: 'Quản lý CLB & Lịch sân',
                  description: 'Điểm danh sân, thành viên và danh vọng CLB',
                  href: '/clubs',
                  icon: <Users className="w-4 h-4" />,
                },
              ]}
            />
          </div>
        )}
      </div>

      {/* Footer link on desktop overlay */}
      {mode === 'overlay' && (
        <div className="hidden md:flex items-center justify-center border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 shrink-0">
          <Link
            href="/notifications"
            onClick={onClose}
            className="text-xs font-semibold text-[#0F3D2E] hover:underline"
          >
            Xem tất cả thông báo
          </Link>
        </div>
      )}
    </>
  );

  if (mode === 'page') {
    return (
      <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden flex flex-col">
        {content}
      </div>
    );
  }

  return (
    <>
      {/* Backdrop on desktop & mobile */}
      <div
        className="fixed inset-0 z-40 bg-black/25 md:bg-transparent"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-label="Trung tâm thông báo"
        className={cn(
          'fixed inset-0 z-50 bg-white flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
          'md:inset-auto md:absolute md:right-0 md:top-full md:mt-2 md:w-[400px] md:max-h-[80vh] md:rounded-2xl md:border md:border-slate-200 md:shadow-2xl md:pt-0 md:pb-0 md:overflow-hidden',
        )}
      >
        {content}
      </div>
    </>
  );
}
