export type NotificationType =
  | 'post_reaction'
  | 'post_comment'
  | 'comment_reply'
  | 'photo_tag'
  | 'mention'
  | 'tournament_invite'
  | 'court_call'
  | 'honor_unlocked'
  | 'club_join_request'
  | 'ghost_claim_request'
  | 'club_announcement'
  | 'system';

export type NotificationCategory = 'social' | 'tournament' | 'club' | 'honor';

export type NotificationFilterTab = 'all' | 'unread' | 'tournament';

export interface NotificationBadgeMeta {
  symbol: string;
  bgClass: string;
  textClass: string;
  label: string;
}

export function formatUnreadBadge(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const whole = Math.floor(count);
  if (whole <= 0) return null;
  if (whole > 99) return '99+';
  return String(whole);
}

export function formatRelativeTimeVi(isoDate: string, now: Date = new Date()): string {
  const target = new Date(isoDate);
  if (Number.isNaN(target.getTime())) return '';

  const diffMs = Math.max(0, now.getTime() - target.getTime());
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'Vừa xong';

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} giờ trước`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Hôm qua';
  if (diffDays < 7) return `${diffDays} ngày trước`;

  const dd = String(target.getDate()).padStart(2, '0');
  const mm = String(target.getMonth() + 1).padStart(2, '0');
  const yyyy = target.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function isRecentNotification(
  isoDate: string,
  isRead: boolean,
  now: Date = new Date(),
): boolean {
  if (!isRead) return true;
  const target = new Date(isoDate);
  if (Number.isNaN(target.getTime())) return false;
  return now.getTime() - target.getTime() <= 24 * 60 * 60 * 1000;
}

export function partitionNotificationsByRecency<
  T extends { updated_at: string; is_read: boolean },
>(items: T[], now: Date = new Date()): { recent: T[]; earlier: T[] } {
  const recent: T[] = [];
  const earlier: T[] = [];
  for (const item of items) {
    if (isRecentNotification(item.updated_at, item.is_read, now)) {
      recent.push(item);
    } else {
      earlier.push(item);
    }
  }
  return { recent, earlier };
}

export function filterNotifications<
  T extends { is_read: boolean; category: string; type?: string },
>(items: T[], tab: NotificationFilterTab): T[] {
  if (tab === 'unread') {
    return items.filter((item) => !item.is_read);
  }
  if (tab === 'tournament') {
    return items.filter(
      (item) =>
        item.category === 'tournament' ||
        item.type === 'tournament_invite' ||
        item.type === 'court_call',
    );
  }
  return items;
}

export function getNotificationBadgeMeta(type: NotificationType | string): NotificationBadgeMeta {
  switch (type) {
    case 'post_reaction':
      return { symbol: '❤️', bgClass: 'bg-rose-500', textClass: 'text-white', label: 'Cảm xúc' };
    case 'post_comment':
    case 'comment_reply':
      return { symbol: '💬', bgClass: 'bg-emerald-600', textClass: 'text-white', label: 'Bình luận' };
    case 'photo_tag':
      return { symbol: '📷', bgClass: 'bg-sky-600', textClass: 'text-white', label: 'Gắn thẻ ảnh' };
    case 'mention':
      return { symbol: '@', bgClass: 'bg-blue-600', textClass: 'text-white', label: 'Nhắc tên' };
    case 'tournament_invite':
    case 'court_call':
      return { symbol: '🏆', bgClass: 'bg-[#C9A227]', textClass: 'text-white', label: 'Giải & Sân' };
    case 'honor_unlocked':
      return { symbol: '👑', bgClass: 'bg-amber-500', textClass: 'text-white', label: 'Vinh danh' };
    case 'club_join_request':
    case 'ghost_claim_request':
      return { symbol: '👥', bgClass: 'bg-indigo-600', textClass: 'text-white', label: 'Thành viên CLB' };
    case 'club_announcement':
      return { symbol: '📢', bgClass: 'bg-[#0F3D2E]', textClass: 'text-white', label: 'Thông báo CLB' };
    default:
      return { symbol: '🔔', bgClass: 'bg-slate-600', textClass: 'text-white', label: 'Hệ thống' };
  }
}
