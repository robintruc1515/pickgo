import { describe, expect, it } from 'vitest';
import {
  CHEER_REACTIONS,
  formatClubLiveReplayPost,
  normalizeClubLiveScoreboard,
} from './club-live';

describe('club-live helpers', () => {
  it('normalizes defaults and clamps negative/decimal scores cleanly', () => {
    expect(normalizeClubLiveScoreboard(null)).toEqual({
      team_a_name: 'Đội nhà',
      team_b_name: 'Đối thủ',
      score_a: 0,
      score_b: 0,
      set_label: 'Set 1',
      note: '',
    });

    expect(
      normalizeClubLiveScoreboard({
        team_a_name: '  Gáy Sớm A ',
        team_b_name: '',
        score_a: -4,
        score_b: 11.8,
        set_label: 'Set 2',
        note: '  Căng từng điểm! ',
      }),
    ).toEqual({
      team_a_name: 'Gáy Sớm A',
      team_b_name: 'Đối thủ',
      score_a: 0,
      score_b: 11,
      set_label: 'Set 2',
      note: 'Căng từng điểm!',
    });
  });

  it('formats replay club post with final score and replay URL', () => {
    const post = formatClubLiveReplayPost({
      title: 'Tứ kết Đôi Nam',
      externalTournamentName: 'Giải Mở Rộng Đà Nẵng',
      scoreboardEnabled: true,
      scoreboardState: {
        team_a_name: 'Trúc + Hưng',
        team_b_name: 'Đội bạn',
        score_a: 15,
        score_b: 12,
        set_label: 'Set 1',
        note: 'Ngược dòng ngoạn mục!',
      },
      replayUrl: 'https://pickgo.live/clubs/gay-som/live/room-123',
      streamUrl: 'https://www.youtube.com/watch?v=abc',
    });

    expect(post.title).toBe('📺 Kết quả Live: Tứ kết Đôi Nam');
    expect(post.content).toContain('🏆 Giải đấu: Giải Mở Rộng Đà Nẵng');
    expect(post.content).toContain('Trúc + Hưng 15 - 12 Đội bạn');
    expect(post.content).toContain('https://pickgo.live/clubs/gay-som/live/room-123');
    expect(post.metadata).toMatchObject({
      kind: 'club_live_replay',
      replay_url: 'https://pickgo.live/clubs/gay-som/live/room-123',
    });
  });

  it('exports the 5 cheer reaction emojis', () => {
    expect(CHEER_REACTIONS).toEqual(['🔥', '👏', '🏆', '💪', '🏓']);
  });
});
