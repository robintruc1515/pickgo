import { describe, expect, it } from 'vitest';
import {
  buildPromotePushPayloads,
  formatPromoteSuccessToast,
} from '../promote-match-notify';

describe('promote-match-notify', () => {
  it('builds distinct high-priority player batch and deduplicated BTC batch', () => {
    const built = buildPromotePushPayloads({
      target_id: 'sub-k04',
      tournament_id: 'tour-1',
      tournament_slug: 'dawn-cup-s2',
      court_label: 'Sân 1',
      slot_code: 'K04',
      team_a_name: 'Dry Team A',
      team_b_name: 'Dry Team B',
      reason: 'Đội trận trước đến trễ',
      notify_player_user_ids: ['u-a', 'u-b', 'u-a'],
      notify_organizer_user_ids: ['u-a', 'u-btc-1'],
      unlinked_players_count: 1,
    });

    expect(built.playerBatch.userIds).toEqual(['u-a', 'u-b']);
    expect(built.organizerBatch.userIds).toEqual(['u-btc-1']);

    expect(built.playerBatch.payload.title).toBe('⚡ Đẩy lịch sớm — Ra Sân 1 ngay!');
    expect(built.playerBatch.payload.body).toContain('[K04] Dry Team A vs Dry Team B');
    expect(built.playerBatch.payload.body).toContain('Đội trận trước đến trễ');
    expect(built.playerBatch.payload.url).toBe('/live/dawn-cup-s2?mine=1');
    expect(built.playerBatch.payload.tag).toBe('promote-sub-k04');
    expect(built.playerBatch.payload.priority).toBe('urgent');
    expect(built.playerBatch.payload.renotify).toBe(true);

    expect(built.organizerBatch.payload.title).toBe('⬆️ Sân 1 đẩy trận lên trước');
    expect(built.organizerBatch.payload.body).toContain('[K04] Dry Team A vs Dry Team B');
    expect(built.organizerBatch.payload.url).toBe('/tournaments/tour-1?tab=schedule');
    expect(built.organizerBatch.payload.tag).toBe('promote-btc-sub-k04');
    expect(built.unlinkedPlayersCount).toBe(1);
  });

  it('formats accurate toast messages for all-linked vs ghost-remaining cases', () => {
    expect(
      formatPromoteSuccessToast({
        notifiedPlayersCount: 4,
        notifiedOrganizersCount: 2,
        unlinkedPlayersCount: 0,
      }),
    ).toBe('✓ Đã đẩy lên đầu sân & báo Push tới 4 VĐV + BTC');

    expect(
      formatPromoteSuccessToast({
        notifiedPlayersCount: 2,
        notifiedOrganizersCount: 1,
        unlinkedPlayersCount: 2,
      }),
    ).toBe(
      '✓ Đã đẩy lên & báo BTC (+2 VĐV có app). Lưu ý gọi loa thêm vì còn 2 VĐV chưa cài app!',
    );
  });
});
