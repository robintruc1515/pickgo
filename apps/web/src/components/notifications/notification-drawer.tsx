'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  ListChecks,
  Loader2,
  Newspaper,
  Share,
  Sparkles,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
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
import {
  HUB_CARD_CLASS,
  HUB_PILL_ACTIVE,
  HUB_PILL_BASE,
  HUB_PILL_INACTIVE,
  HUB_PILL_STRIP_CLASS,
  HubPageFrame,
} from '@/components/layout/hub-template';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import {
  ChristmasFairyLights,
  ChristmasHollyCorner,
  FestiveWarmGlow,
} from '@/components/festive/christmas-decorations';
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
  onDeleteOne: (id: string) => void | Promise<void>;
  onDeleteRead: () => void | Promise<void>;
  onDeleteBulk: (ids: string[]) => void | Promise<void>;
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
  onDeleteOne,
  onDeleteRead,
  onDeleteBulk,
  onLoadMore,
}: NotificationDrawerProps) {
  const { pushStatus, isLoading: pushLoading, subscribe: subscribeWebPush } = usePushNotifications();
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmDeleteRead, setConfirmDeleteRead] = useState(false);
  const [busyDelete, setBusyDelete] = useState(false);

  if (!open && mode === 'overlay') return null;

  const filtered = filterNotifications(notifications, activeTab);
  const { recent, earlier } = partitionNotificationsByRecency(filtered);
  const readNotifications = notifications.filter((n) => n.is_read);
  const filteredReadIds = filtered.filter((n) => n.is_read).map((n) => n.id);
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((n) => selectedIds.has(n.id));

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const exitSelectMode = () => {
    setIsSelectMode(false);
    setSelectedIds(new Set());
  };

  const handleConfirmDeleteRead = async () => {
    if (busyDelete) return;
    setBusyDelete(true);
    try {
      await onDeleteRead();
      setConfirmDeleteRead(false);
    } finally {
      setBusyDelete(false);
    }
  };

  const handleBulkDelete = async () => {
    if (busyDelete || selectedIds.size === 0) return;
    const ids = Array.from(selectedIds).slice(0, 200);
    setBusyDelete(true);
    try {
      await onDeleteBulk(ids);
      exitSelectMode();
    } finally {
      setBusyDelete(false);
    }
  };

  const renderItem = (item: UserNotificationItem) => {
    const meta = getNotificationBadgeMeta(item.type);
    const actorName = item.metadata?.actor_name || 'PickGo';
    const actorAvatar = item.metadata?.actor_avatar_url || null;
    const isSelected = selectedIds.has(item.id);
    const isPage = mode === 'page';

    return (
      <div
        key={item.id}
        className={cn(
          'w-full flex items-start gap-2.5 transition-colors',
          isPage
            ? cn(
                'w-full rounded-none border-x-0 border-t-0 border-b border-slate-100 px-3.5 py-3.5 md:rounded-2xl md:border md:shadow-[0_2px_8px_rgba(15,23,42,0.04)]',
                isSelectMode && isSelected
                  ? 'border-[#0F3D2E] bg-[#ECFDF5]/70'
                  : item.is_read
                    ? 'md:border-slate-200/80 bg-white hover:bg-slate-50/70'
                    : 'md:border-[#0F3D2E]/25 bg-[#ECFDF5]/45 hover:bg-[#ECFDF5]/65',
              )
            : cn(
                'px-3.5 py-3 border-b border-slate-100/80 last:border-b-0',
                isSelectMode && isSelected
                  ? 'bg-[#0F3D2E]/[0.08]'
                  : item.is_read
                    ? 'bg-white hover:bg-slate-50'
                    : 'bg-[#0F3D2E]/[0.05] hover:bg-[#0F3D2E]/[0.08]',
              ),
        )}
      >
        {isSelectMode && (
          <button
            type="button"
            onClick={() => toggleSelectId(item.id)}
            aria-label={isSelected ? 'Bỏ chọn thông báo' : 'Chọn thông báo'}
            aria-pressed={isSelected}
            className="min-w-[44px] min-h-[44px] -ml-1.5 flex items-center justify-center shrink-0"
          >
            <span
              className={cn(
                'w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors',
                isSelected
                  ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                  : 'border-slate-300 bg-white text-transparent',
              )}
            >
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (isSelectMode) {
              toggleSelectId(item.id);
            } else {
              onSelectNotification(item);
            }
          }}
          className="flex-1 min-w-0 flex items-start gap-3 text-left"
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
                isPage ? 'text-[15px] leading-snug line-clamp-2' : 'text-[13px] leading-snug line-clamp-2',
                !item.is_read ? 'font-bold text-[#0F172A]' : 'font-medium text-slate-700',
              )}
            >
              {item.title}
            </p>
            {item.body && (
              <p className={cn('mt-0.5 line-clamp-1', isPage ? 'text-[13px] text-slate-500' : 'text-xs text-slate-500')}>
                {item.body}
              </p>
            )}
            <p
              className={cn(
                'text-[12px] mt-1',
                !item.is_read ? 'font-semibold text-[#0F3D2E]' : 'text-slate-400',
              )}
            >
              {formatRelativeTimeVi(item.updated_at)}
            </p>
          </div>
        </button>

        {!isSelectMode && (
          <div className="flex items-center gap-1.5 shrink-0 mt-0.5">
            {!item.is_read && (
              <span
                className="w-2.5 h-2.5 rounded-full bg-[#0F3D2E] shrink-0"
                aria-label="Chưa đọc"
              />
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void onDeleteOne(item.id);
              }}
              aria-label="Xóa thông báo"
              data-testid={`delete-notification-${item.id}`}
              className="w-11 h-11 rounded-xl flex items-center justify-center text-slate-400 hover:text-[#C81E3A] hover:bg-[#C81E3A]/10 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const content = (
    <>
      {/* Header */}
      <div className="flex items-center justify-between gap-1.5 px-3.5 py-2.5 border-b border-slate-100 bg-white shrink-0">
        <div className="flex items-center gap-1.5 shrink-0">
          {mode === 'overlay' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="md:hidden min-w-[40px] min-h-[40px] -ml-1.5 rounded-xl flex items-center justify-center text-slate-600 hover:bg-slate-100"
              aria-label="Đóng thông báo"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <h2 className="text-base font-bold text-slate-900 whitespace-nowrap">Thông báo</h2>
          {unreadCount > 0 && (
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#C81E3A]/10 text-[#C81E3A] shrink-0">
              {unreadCount} mới
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isSelectMode && (
            <>
              <button
                type="button"
                onClick={onMarkAllRead}
                disabled={unreadCount === 0}
                title="Đọc tất cả"
                aria-label="Đọc tất cả"
                className={cn(
                  'inline-flex items-center gap-1 min-h-[38px] px-2 rounded-xl text-[11px] font-semibold transition',
                  unreadCount > 0
                    ? 'text-[#0F3D2E] hover:bg-[#ECFDF5]'
                    : 'text-slate-400 cursor-not-allowed',
                )}
              >
                <CheckCheck className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Đọc tất cả</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmDeleteRead((v) => !v)}
                disabled={readNotifications.length === 0 || busyDelete}
                title="Xóa đã đọc"
                data-testid="delete-read-notifications-btn"
                className={cn(
                  'inline-flex items-center gap-1 min-h-[38px] px-2 rounded-xl text-[11px] font-semibold transition whitespace-nowrap',
                  readNotifications.length > 0 && !busyDelete
                    ? 'text-[#C81E3A] hover:bg-[#C81E3A]/10'
                    : 'text-slate-400 cursor-not-allowed',
                )}
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Xóa đã đọc</span>
              </button>
            </>
          )}

          {notifications.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (isSelectMode) {
                  exitSelectMode();
                } else {
                  setConfirmDeleteRead(false);
                  setIsSelectMode(true);
                }
              }}
              data-testid="toggle-select-mode-btn"
              className={cn(
                'inline-flex items-center gap-1 min-h-[38px] px-2 rounded-xl text-[11px] font-semibold transition whitespace-nowrap',
                isSelectMode
                  ? 'bg-[#0F3D2E] text-white'
                  : 'text-slate-700 hover:bg-slate-100',
              )}
            >
              {isSelectMode ? (
                <>
                  <X className="w-3.5 h-3.5 shrink-0" />
                  <span>Hủy</span>
                </>
              ) : (
                <>
                  <ListChecks className="w-3.5 h-3.5 shrink-0" />
                  <span>Chọn xóa</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Confirm delete all read strip */}
      {confirmDeleteRead && readNotifications.length > 0 && !isSelectMode && (
        <div
          data-testid="confirm-delete-read-banner"
          className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[#C81E3A]/[0.06] border-b border-[#C81E3A]/20 shrink-0"
        >
          <p className="text-xs font-medium text-slate-800">
            Xóa <span className="font-bold text-[#C81E3A]">{readNotifications.length}</span> thông báo đã đọc?
          </p>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmDeleteRead(false)}
              disabled={busyDelete}
              className="min-h-[34px] px-3 rounded-lg text-xs font-semibold text-slate-600 hover:bg-white transition"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmDeleteRead()}
              disabled={busyDelete}
              data-testid="confirm-delete-read-submit"
              className="min-h-[34px] px-3 rounded-lg bg-[#C81E3A] text-white text-xs font-semibold hover:bg-[#a91830] transition disabled:opacity-50 inline-flex items-center gap-1"
            >
              {busyDelete && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Xóa tất cả</span>
            </button>
          </div>
        </div>
      )}

      {/* Filter pills */}
      <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-slate-100 bg-slate-50/60 shrink-0 overflow-x-auto no-scrollbar">
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => onTabChange(tab.key)}
            className={cn(
              'min-h-[44px] px-4 rounded-full text-xs font-semibold transition shrink-0',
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
      <div
        className={cn(
          'flex-1 overflow-y-auto divide-y divide-slate-100/60',
          isSelectMode && 'pb-24',
        )}
      >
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

      {/* Floating Bulk Action Bar */}
      {isSelectMode && (
        <div
          data-testid="bulk-delete-action-bar"
          className={cn(
            'bg-white/95 backdrop-blur border border-slate-200 shadow-lg rounded-2xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2',
            mode === 'page'
              ? 'fixed left-3 right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 md:sticky md:bottom-3 md:mx-3'
              : 'sticky bottom-2 mx-3 mb-2 z-30',
          )}
        >
          <span className="text-xs font-bold text-[#0F3D2E] tabular-nums">
            Đã chọn {selectedIds.size}
          </span>

          <div className="flex items-center gap-1.5">
            {filteredReadIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set(filteredReadIds))}
                className="min-h-[36px] px-2.5 rounded-xl text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
              >
                Chọn đã đọc
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (allFilteredSelected) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(filtered.map((n) => n.id).slice(0, 200)));
                }
              }}
              className="min-h-[36px] px-2.5 rounded-xl text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
            >
              {allFilteredSelected ? 'Bỏ chọn' : 'Chọn tất cả'}
            </button>
            <button
              type="button"
              onClick={() => void handleBulkDelete()}
              disabled={selectedIds.size === 0 || busyDelete}
              data-testid="bulk-delete-submit-btn"
              className="min-h-[36px] px-3 rounded-xl bg-[#C81E3A] text-white text-xs font-semibold hover:bg-[#a91830] transition disabled:opacity-40 inline-flex items-center gap-1"
            >
              {busyDelete ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>Xóa ({selectedIds.size})</span>
            </button>
          </div>
        </div>
      )}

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
      <HubPageFrame
        className={cn(
          'pb-4 lg:pb-8',
          isSelectMode && 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-8',
        )}
      >
        {/* 1. Compact Nordic Sporty Hero Card */}
        <div className="relative w-full mx-0 mt-0 overflow-hidden rounded-none md:rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] px-4 pt-5 pb-4 md:p-5 md:pt-6 text-white md:shadow-[0_2px_10px_rgba(15,23,42,0.05)]">
          <ChristmasFairyLights />
          <FestiveWarmGlow />
          <ChristmasHollyCorner position="top-right" />
          <svg
            aria-hidden="true"
            viewBox="0 0 160 160"
            className="pointer-events-none absolute -right-4 -bottom-4 h-32 w-32 text-[#C9A227]/15"
            fill="none"
          >
            <rect x="12" y="12" width="136" height="136" rx="14" stroke="currentColor" strokeWidth="2" />
            <line x1="12" y1="80" x2="148" y2="80" stroke="currentColor" strokeWidth="2" />
            <line x1="80" y1="12" x2="80" y2="148" stroke="currentColor" strokeWidth="1.5" />
          </svg>

          <div className="relative z-10">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/40 bg-[#C9A227]/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              <Sparkles className="h-3.5 w-3.5 text-[#C9A227]" />
              <span>PICKGO • NOTIFICATIONS</span>
            </div>
            <h1 className="mt-2 text-xl font-extrabold tracking-tight text-white">
              Trung tâm Thông báo
            </h1>
            <p className="mt-0.5 text-[13px] text-emerald-100/85">
              {unreadCount > 0
                ? `Bạn có ${unreadCount} thông báo chưa đọc`
                : 'Tất cả thông báo đã được xem'}
            </p>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onMarkAllRead}
                disabled={unreadCount === 0 || isSelectMode}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/15 px-3 text-[13px] font-semibold text-white transition-colors hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CheckCheck className="h-4 w-4 shrink-0" />
                <span>Đọc tất cả</span>
              </button>

              <button
                type="button"
                disabled={notifications.length === 0}
                onClick={() => {
                  if (isSelectMode) {
                    exitSelectMode();
                  } else {
                    setConfirmDeleteRead(false);
                    setIsSelectMode(true);
                  }
                }}
                data-testid="toggle-select-mode-btn"
                className={cn(
                  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                  isSelectMode
                    ? 'border border-white/30 bg-white/20 font-semibold text-white hover:bg-white/30'
                    : 'bg-[#C9A227] font-bold text-[#0F172A] hover:bg-[#D4AF37]',
                )}
              >
                {isSelectMode ? (
                  <>
                    <X className="h-4 w-4 shrink-0" />
                    <span>Hủy chọn</span>
                  </>
                ) : (
                  <>
                    <ListChecks className="h-4 w-4 shrink-0" />
                    <span>Chọn xóa</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* 2. Unified Horizontal Filter Pills + Quick Cleanup Bar */}
        <div className="w-full bg-white border-b border-slate-100 px-3 py-2.5 md:bg-transparent md:border-b-0 md:px-0 md:mt-3.5 space-y-2">
          <div className={HUB_PILL_STRIP_CLASS}>
            {FILTER_TABS.map((tab) => {
              const label =
                tab.key === 'unread' && unreadCount > 0
                  ? `${tab.label} (${unreadCount})`
                  : tab.label;
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => onTabChange(tab.key)}
                  className={cn(
                    HUB_PILL_BASE,
                    isActive ? HUB_PILL_ACTIVE : HUB_PILL_INACTIVE,
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {readNotifications.length > 0 && !isSelectMode && (
            <div className="flex items-center justify-between px-1 text-[13px] text-slate-500">
              <span>{readNotifications.length} thông báo đã xem</span>
              <button
                type="button"
                onClick={() => setConfirmDeleteRead((v) => !v)}
                disabled={busyDelete}
                data-testid="delete-read-notifications-btn"
                className="inline-flex min-h-[44px] items-center gap-1 font-semibold text-[#C81E3A] hover:underline disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Xóa tất cả đã đọc</span>
              </button>
            </div>
          )}

          {confirmDeleteRead && readNotifications.length > 0 && !isSelectMode && (
            <div
              data-testid="confirm-delete-read-banner"
              className="flex items-center justify-between gap-2 rounded-2xl border border-[#C81E3A]/20 bg-[#C81E3A]/[0.06] px-3.5 py-2.5"
            >
              <p className="text-[13px] font-medium text-slate-800">
                Xóa <span className="font-bold text-[#C81E3A]">{readNotifications.length}</span> thông báo đã đọc?
              </p>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteRead(false)}
                  disabled={busyDelete}
                  className="min-h-[44px] px-3 rounded-xl text-[13px] font-semibold text-slate-600 hover:bg-white transition"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmDeleteRead()}
                  disabled={busyDelete}
                  data-testid="confirm-delete-read-submit"
                  className="min-h-[44px] px-3 rounded-xl bg-[#C81E3A] text-white text-[13px] font-semibold hover:bg-[#a91830] transition disabled:opacity-50 inline-flex items-center gap-1"
                >
                  {busyDelete && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Xóa tất cả</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* PWA Web Push Shortcut */}
        {(pushStatus === 'unsubscribed' || pushStatus === 'ios_needs_install') && (
          <div className="mt-0 md:mt-3 px-0">
            <div className={cn(HUB_CARD_CLASS, 'p-3.5')}>
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#0F3D2E]">
                    <BellRing className="w-4 h-4" />
                  </div>
                  <p className="text-[13px] leading-snug text-slate-700">
                    Bật thông báo màn hình khóa để không lỡ gọi sân, lời mời giải &amp; @tag
                  </p>
                </div>
                {pushStatus === 'ios_needs_install' ? (
                  <button
                    type="button"
                    onClick={() => setShowIosGuide((v) => !v)}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#0F3D2E] text-white text-[13px] font-semibold shrink-0 hover:bg-[#165B43] transition whitespace-nowrap"
                  >
                    {showIosGuide ? 'Ẩn' : 'Cài PWA'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void subscribeWebPush()}
                    disabled={pushLoading}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#0F3D2E] text-white text-[13px] font-semibold shrink-0 hover:bg-[#165B43] transition disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {pushLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{pushLoading ? 'Đang bật...' : 'Bật ngay'}</span>
                  </button>
                )}
              </div>
              {showIosGuide && pushStatus === 'ios_needs_install' && (
                <ol className="mt-2.5 text-[13px] text-slate-600 space-y-1 pl-4 list-decimal">
                  <li className="flex items-center gap-1">
                    <span>Chạm biểu tượng Chia sẻ</span>
                    <Share className="w-3.5 h-3.5 inline text-[#0F3D2E]" />
                    <span>trên Safari</span>
                  </li>
                  <li>Chọn &ldquo;Thêm vào MH chính&rdquo; (Add to Home Screen)</li>
                  <li>Mở app PickGo từ Màn hình chính để bật thông báo khóa màn hình</li>
                </ol>
              )}
            </div>
          </div>
        )}

        {/* 3. Card-Based Notification Feed */}
        <div className="mt-0 md:mt-3 px-0 space-y-0 md:space-y-2.5">
          {loading ? (
            <div className={cn(HUB_CARD_CLASS, 'py-12 items-center justify-center flex-row gap-2 text-slate-500 text-[13px]')}>
              <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
              <span>Đang tải thông báo...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className={cn(HUB_CARD_CLASS, 'py-10 text-center items-center space-y-3')}>
              <div className="w-12 h-12 rounded-2xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center">
                <Bell className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="text-[15px] font-bold text-[#0F172A]">
                  {activeTab === 'unread'
                    ? '🎄 Mùa Giáng sinh an lành — Bạn đã đọc hết thông báo'
                    : '🎄 Chưa có thông báo mới mùa lễ hội'}
                </p>
                <p className="text-[13px] text-slate-500 max-w-sm mx-auto">
                  Chúc bạn những trận cầu rực lửa! Mọi tương tác bài viết, nhắc tên, lời mời giải đấu và danh hiệu mới sẽ hiện tại đây.
                </p>
              </div>
              <Link
                href="/profile"
                className="inline-flex items-center gap-1.5 h-[44px] px-4 rounded-xl bg-[#0F3D2E] text-[14px] font-semibold text-white hover:bg-[#165B43] transition"
              >
                <Sparkles className="w-4 h-4 text-[#C9A227]" />
                <span>Cài đặt thông báo ở Cá nhân</span>
              </Link>
            </div>
          ) : (
            <div className="space-y-0 md:space-y-2.5">
              {recent.length > 0 && (
                <div className="space-y-0 md:space-y-2">
                  <p className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 md:bg-transparent md:border-0 md:px-1 md:py-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Mới
                  </p>
                  {recent.map(renderItem)}
                </div>
              )}

              {earlier.length > 0 && (
                <div className="space-y-0 md:space-y-2 md:pt-1">
                  <p className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 md:bg-transparent md:border-0 md:px-1 md:py-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Trước đó
                  </p>
                  {earlier.map(renderItem)}
                </div>
              )}

              {hasMore && (
                <div className="py-3 text-center">
                  <button
                    type="button"
                    onClick={onLoadMore}
                    disabled={loadingMore}
                    className="inline-flex items-center justify-center gap-1.5 h-[44px] px-5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-[14px] font-semibold text-[#0F3D2E] transition"
                  >
                    {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{loadingMore ? 'Đang tải...' : 'Xem thông báo cũ hơn'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Sparse State Gợi ý tiếp theo */}
          {!loading && filtered.length < 3 && (
            <div className="px-3 py-3 md:px-0 md:py-1">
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

        {/* Floating Bulk Action Bar positioned cleanly above Bottom Nav */}
        {isSelectMode && (
          <div
            data-testid="bulk-delete-action-bar"
            className="fixed left-4 right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 lg:sticky lg:bottom-4 lg:mx-0 mt-3 bg-white/95 backdrop-blur border border-slate-200 shadow-lg rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
          >
            <span className="text-[13px] font-bold text-[#0F3D2E] tabular-nums">
              Đã chọn {selectedIds.size}
            </span>

            <div className="flex items-center gap-1.5">
              {filteredReadIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set(filteredReadIds))}
                  className="min-h-[44px] px-3 rounded-xl text-[12px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
                >
                  Chọn đã đọc
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (allFilteredSelected) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(filtered.map((n) => n.id).slice(0, 200)));
                  }
                }}
                className="min-h-[44px] px-3 rounded-xl text-[12px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
              >
                {allFilteredSelected ? 'Bỏ chọn' : 'Chọn tất cả'}
              </button>
              <button
                type="button"
                onClick={() => void handleBulkDelete()}
                disabled={selectedIds.size === 0 || busyDelete}
                data-testid="bulk-delete-submit-btn"
                className="min-h-[44px] px-3.5 rounded-xl bg-[#C81E3A] text-white text-[13px] font-semibold hover:bg-[#a91830] transition disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                {busyDelete ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Xóa ({selectedIds.size})</span>
              </button>
            </div>
          </div>
        )}
      </HubPageFrame>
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
