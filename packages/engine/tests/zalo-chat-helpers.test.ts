import { describe, expect, it } from 'vitest';
import {
  formatUnreadBadge,
  formatRelativeTimeVi,
  sortChannelsZaloStyle,
  canViewPollVoterIdentity,
  isSameClubScope,
  canUserPerformClubAction,
  canViewClubFeedOrStory,
  canSendTournamentInvite,
} from '../../../apps/web/src/lib/zalo-chat-helpers';

describe('zalo-chat-helpers & multi-club/poll security guards', () => {
  it('formats unread badge count up to 5+', () => {
    expect(formatUnreadBadge(0)).toBeNull();
    expect(formatUnreadBadge(-1)).toBeNull();
    expect(formatUnreadBadge(3)).toBe('3');
    expect(formatUnreadBadge(5)).toBe('5');
    expect(formatUnreadBadge(6)).toBe('5+');
    expect(formatUnreadBadge(42)).toBe('5+');
  });

  it('formats Vietnamese relative time cleanly', () => {
    const now = new Date('2026-11-28T15:00:00Z').getTime();
    expect(formatRelativeTimeVi('2026-11-28T14:59:40Z', now)).toBe('20 giây');
    expect(formatRelativeTimeVi('2026-11-28T14:58:00Z', now)).toBe('2 phút');
    expect(formatRelativeTimeVi('2026-11-28T12:00:00Z', now)).toBe('3 giờ');
  });

  it('sorts pinned channels first, then newest last_message_at', () => {
    const sorted = sortChannelsZaloStyle([
      {
        id: 'c1',
        club_id: 'club-a',
        name: 'Chat Chung',
        channel_type: 'general',
        last_message_at: '2026-11-28T14:00:00Z',
        last_message_preview: 'hi',
        is_pinned: false,
      },
      {
        id: 'c2',
        club_id: 'club-a',
        name: 'Thông báo CLB',
        channel_type: 'announcement',
        last_message_at: '2026-11-28T10:00:00Z',
        last_message_preview: 'pin',
        is_pinned_default: true,
      },
      {
        id: 'c3',
        club_id: 'club-a',
        name: 'Giải Mùa Xuân',
        channel_type: 'tournament',
        last_message_at: '2026-11-28T15:00:00Z',
        last_message_preview: 'live',
      },
    ]);
    expect(sorted.map((c) => c.id)).toEqual(['c2', 'c3', 'c1']);
  });

  it('hides voter identity when is_anonymous = true', () => {
    expect(canViewPollVoterIdentity(true)).toBe(false);
    expect(canViewPollVoterIdentity(false)).toBe(true);
  });

  it('enforces club_id isolation between Club A and Club B', () => {
    expect(isSameClubScope('club-a', 'club-a')).toBe(true);
    expect(isSameClubScope('club-a', 'club-b')).toBe(false);
    expect(isSameClubScope('', 'club-a')).toBe(false);
  });

  it('enforces granular club permissions and blocks pending/blocked members', () => {
    expect(canUserPerformClubAction('member', 'blocked', 'all_members')).toBe(false);
    expect(canUserPerformClubAction('member', 'pending', 'all_members')).toBe(false);
    expect(canUserPerformClubAction('member', 'active', 'staff_only')).toBe(false);
    expect(canUserPerformClubAction('member', 'active', 'all_members')).toBe(true);
    expect(canUserPerformClubAction('admin', 'active', 'staff_only')).toBe(true);
    expect(canUserPerformClubAction('owner', 'active', 'staff_only')).toBe(true);
  });

  it('enforces Feed & Story visibility across clubs and blocks pending/blocked users', () => {
    // Club A member cannot read Club B club_only post/story
    expect(canViewClubFeedOrStory('club_only', 'club-a', 'club-b', 'active')).toBe(false);
    // Pending/blocked member cannot read club_only even in same club
    expect(canViewClubFeedOrStory('club_only', 'club-a', 'club-a', 'pending')).toBe(false);
    expect(canViewClubFeedOrStory('club_only', 'club-a', 'club-a', 'blocked')).toBe(false);
    // Active member reads same-club club_only
    expect(canViewClubFeedOrStory('club_only', 'club-a', 'club-a', 'active')).toBe(true);
    // Public community post/story is readable across clubs
    expect(canViewClubFeedOrStory('public_community', 'club-a', 'club-b', 'active')).toBe(true);
  });

  it('blocks tournament invite spam within 24h and non-active senders', () => {
    expect(canSendTournamentInvite('pending', false)).toBe(false);
    expect(canSendTournamentInvite('blocked', false)).toBe(false);
    expect(canSendTournamentInvite('active', true)).toBe(false);
    expect(canSendTournamentInvite('active', false)).toBe(true);
  });
});
