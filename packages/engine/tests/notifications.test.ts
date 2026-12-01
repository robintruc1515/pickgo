import { describe, expect, it } from 'vitest';
import {
  filterNotifications,
  formatRelativeTimeVi,
  formatUnreadBadge,
  getNotificationBadgeMeta,
  partitionNotificationsByRecency,
} from '../src/notifications.js';

describe('notifications helpers', () => {
  it('formats unread badge count including 0 and 99+', () => {
    expect(formatUnreadBadge(0)).toBeNull();
    expect(formatUnreadBadge(-3)).toBeNull();
    expect(formatUnreadBadge(1)).toBe('1');
    expect(formatUnreadBadge(99)).toBe('99');
    expect(formatUnreadBadge(100)).toBe('99+');
    expect(formatUnreadBadge(245)).toBe('99+');
  });

  it('formats Vietnamese relative timestamps', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    expect(formatRelativeTimeVi('2026-12-01T11:59:30Z', now)).toBe('Vừa xong');
    expect(formatRelativeTimeVi('2026-12-01T11:48:00Z', now)).toBe('12 phút trước');
    expect(formatRelativeTimeVi('2026-12-01T10:00:00Z', now)).toBe('2 giờ trước');
    expect(formatRelativeTimeVi('2026-11-30T11:00:00Z', now)).toBe('Hôm qua');
    expect(formatRelativeTimeVi('2026-11-28T10:00:00Z', now)).toBe('3 ngày trước');
  });

  it('partitions notifications into Mới (recent/unread) and Trước đó', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const items = [
      { id: '1', updated_at: '2026-12-01T11:30:00Z', is_read: true }, // within 24h -> recent
      { id: '2', updated_at: '2026-11-29T10:00:00Z', is_read: false }, // unread -> recent
      { id: '3', updated_at: '2026-11-29T10:00:00Z', is_read: true }, // old & read -> earlier
    ];
    const { recent, earlier } = partitionNotificationsByRecency(items, now);
    expect(recent.map((i) => i.id)).toEqual(['1', '2']);
    expect(earlier.map((i) => i.id)).toEqual(['3']);
  });

  it('filters by Tất cả, Chưa đọc, Giải & Sân', () => {
    const items = [
      { id: '1', is_read: false, category: 'social', type: 'post_reaction' },
      { id: '2', is_read: true, category: 'tournament', type: 'tournament_invite' },
      { id: '3', is_read: false, category: 'honor', type: 'honor_unlocked' },
    ];
    expect(filterNotifications(items, 'all')).toHaveLength(3);
    expect(filterNotifications(items, 'unread').map((i) => i.id)).toEqual(['1', '3']);
    expect(filterNotifications(items, 'tournament').map((i) => i.id)).toEqual(['2']);
  });

  it('returns distinct badge icons for each notification type', () => {
    expect(getNotificationBadgeMeta('post_reaction').symbol).toBe('❤️');
    expect(getNotificationBadgeMeta('post_comment').symbol).toBe('💬');
    expect(getNotificationBadgeMeta('mention').symbol).toBe('@');
    expect(getNotificationBadgeMeta('tournament_invite').symbol).toBe('🏆');
    expect(getNotificationBadgeMeta('honor_unlocked').symbol).toBe('👑');
    expect(getNotificationBadgeMeta('club_join_request').symbol).toBe('👥');
  });
});
