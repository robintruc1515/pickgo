import { describe, expect, it } from 'vitest';
import {
  applyClubLiveScoreAction,
  CHEER_REACTIONS,
  createDefaultClubLiveScoreboard,
  formatClubLiveReplayPost,
  formatClubLiveScoreSummary,
  getClubLiveCallout,
  getClubLiveSetStatus,
  normalizeClubLiveScoreboard,
} from './club-live';

describe('club-live Pickleball engine & helpers', () => {
  it('lifts legacy flat scoreboard payloads into canonical { rules, live, undo_stack }', () => {
    const sb = normalizeClubLiveScoreboard({
      team_a_name: '  Gáy Sớm A ',
      team_b_name: '',
      score_a: -2,
      score_b: 9.7,
      set_label: 'Set 2',
      note: '  Bán kết căng đét ',
    });

    expect(sb.rules).toEqual({
      format: 'doubles',
      scoring_mode: 'side_out',
      rally_scoring: false,
      target_score: 11,
      win_by_two: false,
      cap_score: null,
      best_of_sets: 1,
    });
    expect(sb.live).toEqual({
      team_a_name: 'Gáy Sớm A',
      team_b_name: 'Đối thủ',
      current_set: 2,
      score_a: 0,
      score_b: 9,
      serving_side: 'a',
      server_number: 2,
      sets_history: [],
      winner_side: null,
      note: 'Bán kết căng đét',
    });
    expect(sb.undo_stack).toEqual([]);
  });

  it('follows doubles side-out serve sequence (0-0-2 -> +1 -> side-out -> server 1 -> server 2) and UNDO', () => {
    let sb = createDefaultClubLiveScoreboard({
      team_a_name: 'Trúc + Hưng',
      team_b_name: 'Đội bạn',
      rules: {
        format: 'doubles',
        scoring_mode: 'side_out',
        target_score: 11,
        win_by_two: true,
        cap_score: 13,
        best_of_sets: 3,
      },
    });
    expect(getClubLiveCallout(sb)).toBe('0-0-2');

    // Team A serves and scores -> 1-0-2
    sb = applyClubLiveScoreAction(sb, { type: 'SERVING_POINT' });
    expect(sb.live.score_a).toBe(1);
    expect(getClubLiveCallout(sb)).toBe('1-0-2');

    // Fault on server 2 -> side-out to Team B server 1
    sb = applyClubLiveScoreAction(sb, { type: 'SERVING_FAULT' });
    expect(sb.live.serving_side).toBe('b');
    expect(sb.live.server_number).toBe(1);
    expect(getClubLiveCallout(sb)).toBe('0-1-1');

    // Fault on Team B server 1 -> Team B server 2
    sb = applyClubLiveScoreAction(sb, { type: 'SERVING_FAULT' });
    expect(sb.live.serving_side).toBe('b');
    expect(sb.live.server_number).toBe(2);
    expect(getClubLiveCallout(sb)).toBe('0-1-2');

    // UNDO restores 0-1-1
    sb = applyClubLiveScoreAction(sb, { type: 'UNDO' });
    expect(sb.live.serving_side).toBe('b');
    expect(sb.live.server_number).toBe(1);

    // UNDO restores 1-0-2
    sb = applyClubLiveScoreAction(sb, { type: 'UNDO' });
    expect(sb.live.serving_side).toBe('a');
    expect(sb.live.server_number).toBe(2);
    expect(sb.live.score_a).toBe(1);
  });

  it('supports singles direct side-out and rally scoring serve transfer', () => {
    let singles = createDefaultClubLiveScoreboard({
      rules: { format: 'singles', scoring_mode: 'side_out', target_score: 11 },
    });
    expect(getClubLiveCallout(singles)).toBe('0-0');
    singles = applyClubLiveScoreAction(singles, { type: 'SERVING_FAULT' });
    expect(singles.live.serving_side).toBe('b');
    expect(singles.live.server_number).toBe(1);

    let rally = createDefaultClubLiveScoreboard({
      rules: { format: 'doubles', scoring_mode: 'rally', rally_scoring: true, target_score: 15 },
    });
    rally = applyClubLiveScoreAction(rally, { type: 'RALLY_POINT', side: 'b' });
    expect(rally.live.score_b).toBe(1);
    expect(rally.live.serving_side).toBe('b');
    expect(rally.live.server_number).toBe(1);
    expect(getClubLiveCallout(rally)).toBe('1-0');
  });

  it('evaluates win-by-two deuce warning, hard cap finish, and Bo3 multi-set champion', () => {
    let sb = createDefaultClubLiveScoreboard({
      rules: {
        format: 'doubles',
        scoring_mode: 'side_out',
        target_score: 11,
        win_by_two: true,
        cap_score: 13,
        best_of_sets: 3,
      },
    });
    sb = {
      ...sb,
      live: { ...sb.live, score_a: 11, score_b: 10 },
    };
    const deuceCheck = getClubLiveSetStatus(sb);
    expect(deuceCheck.winByTwoWarning).toBe(true);
    expect(deuceCheck.canFinish).toBe(false);

    // Reaches cap score 13-12 -> cappedFinish!
    sb = {
      ...sb,
      live: { ...sb.live, score_a: 13, score_b: 12 },
    };
    const capCheck = getClubLiveSetStatus(sb);
    expect(capCheck.cappedFinish).toBe(true);
    expect(capCheck.canFinish).toBe(true);

    // Complete Set 1 -> advances to Set 2
    sb = applyClubLiveScoreAction(sb, { type: 'COMPLETE_SET' });
    expect(sb.live.current_set).toBe(2);
    expect(sb.live.sets_history).toEqual([{ set_number: 1, score_a: 13, score_b: 12 }]);
    expect(sb.live.winner_side).toBeNull();

    // Complete Set 2 (11-5) -> Team A wins 2-0!
    sb = {
      ...sb,
      live: { ...sb.live, score_a: 11, score_b: 5 },
    };
    sb = applyClubLiveScoreAction(sb, { type: 'COMPLETE_SET' });
    expect(sb.live.winner_side).toBe('a');
    expect(formatClubLiveScoreSummary(sb)).toBe('13-12 · 11-5');
  });

  it('updates rules dynamically and formats replay Club Wall post cleanly', () => {
    let sb = createDefaultClubLiveScoreboard({
      team_a_name: 'Trúc + Hưng',
      team_b_name: 'Đội bạn',
    });
    sb = applyClubLiveScoreAction(sb, {
      type: 'UPDATE_RULES',
      rules: { scoring_mode: 'rally', rally_scoring: true, target_score: 15, win_by_two: false },
    });
    expect(sb.rules.scoring_mode).toBe('rally');
    expect(sb.rules.target_score).toBe(15);

    const post = formatClubLiveReplayPost({
      title: 'Tứ kết Đôi Nam',
      externalTournamentName: 'Giải Mở Rộng Đà Nẵng',
      scoreboardEnabled: true,
      scoreboardState: {
        ...sb,
        live: { ...sb.live, score_a: 15, score_b: 12 },
      },
      replayUrl: 'https://pickgo.live/clubs/gay-som/live/room-123',
      streamUrl: 'https://www.youtube.com/watch?v=abc',
    });

    expect(post.title).toBe('📺 Kết quả Live: Tứ kết Đôi Nam');
    expect(post.content).toContain('Rally · Chạm 15');
    expect(post.content).toContain('Trúc + Hưng (15-12) Đội bạn');
    expect(post.metadata).toMatchObject({ kind: 'club_live_replay' });
    expect(CHEER_REACTIONS).toEqual(['🔥', '👏', '🏆', '💪', '🏓']);
  });
});
