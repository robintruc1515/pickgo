import { describe, expect, it } from 'vitest';
import {
  formatVietnamHHMM,
  groupTeamBattleSubMatchesByFrames,
  resolveSubMatchPointWeight,
} from '../team-battle-frames';

describe('team-battle-frames', () => {
  it('resolves weighted sub-match points (MD=1, WD=1, XD=2) and falls back cleanly', () => {
    const cfg = {
      enabled: true,
      group_sub_matches: [
        { slot: 1, code: 'MD', points: 1 },
        { slot: 2, code: 'WD', points: 1 },
        { slot: 3, code: 'XD', points: 2 },
      ],
      knockout_sub_matches: [
        { slot: 1, code: 'MD', points: 1 },
        { slot: 2, code: 'WD', points: 1 },
        { slot: 3, code: 'XD1', points: 1 },
        { slot: 4, code: 'XD2', points: 1 },
      ],
    };

    expect(resolveSubMatchPointWeight('MD', 1, true, cfg)).toBe(1);
    expect(resolveSubMatchPointWeight('WD', 2, true, cfg)).toBe(1);
    expect(resolveSubMatchPointWeight('XD', 3, true, cfg)).toBe(2);
    expect(resolveSubMatchPointWeight('XD1', 3, false, cfg)).toBe(1);
    expect(resolveSubMatchPointWeight('MD', 1, true, null)).toBe(1);
  });

  it('groups staggered frames K01..K15 and KO slots chronologically sorted by court order', () => {
    const courtOrder = new Map([
      ['c1', 1],
      ['c2', 2],
      ['c3', 3],
      ['c4', 4],
    ]);
    const parents = new Map([
      ['p1', { id: 'p1', group_id: 'ga', round: 1, bracket_meta: null }],
      ['p2', { id: 'p2', group_id: 'gb', round: 1, bracket_meta: null }],
      ['p3', { id: 'p3', group_id: null, round: 1, bracket_meta: { round_name: 'Bán kết' } }],
    ]);

    const frames = groupTeamBattleSubMatchesByFrames(
      [
        {
          id: 's-c4',
          parent_match_id: 'p2',
          slot_order: 1,
          sub_code: 'MD',
          sub_label: 'Đôi nam',
          court_id: 'c4',
          scheduled_at: '2026-12-20T05:25:00+07:00',
          schedule_slot_code: 'K01',
        },
        {
          id: 's-c1',
          parent_match_id: 'p1',
          slot_order: 1,
          sub_code: 'MD',
          sub_label: 'Đôi nam',
          court_id: 'c1',
          scheduled_at: '2026-12-20T05:25:00+07:00',
          schedule_slot_code: 'K01',
        },
        {
          id: 's-ko',
          parent_match_id: 'p3',
          slot_order: 1,
          sub_code: 'MD',
          sub_label: 'Đôi nam',
          court_id: 'c1',
          scheduled_at: '2026-12-20T09:25:00+07:00',
          schedule_slot_code: null,
        },
      ],
      parents,
      courtOrder,
    );

    expect(formatVietnamHHMM('2026-12-20T05:25:00+07:00')).toBe('05:25');
    expect(frames).toHaveLength(2);
    expect(frames[0]!.slotCode).toBe('K01');
    expect(frames[0]!.title).toBe('05:25 • K01');
    expect(frames[0]!.items.map((x) => x.court_id)).toEqual(['c1', 'c4']);
    expect(frames[1]!.stage).toBe('knockout');
    expect(frames[1]!.title).toBe('09:25 • Bán kết');
  });
});
