import { describe, expect, it } from 'vitest';
import {
  buildCourtOrderMap,
  formatVietnamTimeHm,
  groupMatchesIntoTimelineSlots,
  resolveMatchCategoryBadge,
  resolveTeamDisplayLabel,
  sortMatchesChronologically,
  type TimelineSortableMatch,
} from '../schedule-timeline';

const courtOrderMap = buildCourtOrderMap([
  { id: 'c1', name: 'Sân 1', display_order: 1 },
  { id: 'c2', name: 'Sân 2', display_order: 2 },
  { id: 'c3', name: 'Sân 3', display_order: 3 },
  { id: 'c4', name: 'Sân 4', display_order: 4 },
]);

const courtNameMap = new Map([
  ['c1', 'Sân 1'],
  ['c2', 'Sân 2'],
  ['c3', 'Sân 3'],
  ['c4', 'Sân 4'],
]);

const teamMap = new Map([
  ['t1', 'Khuê – Hòa'],
  ['t2', 'Sơn – Kỷ'],
  ['t3', 'Tùng – Vân'],
  ['t4', 'Hoàng – Thủy'],
]);

const categoryMap = new Map([
  ['cat-a', 'Đôi Nam A'],
  ['cat-m', 'Đôi Nam – Nữ M'],
]);

const scrambledMatches: TimelineSortableMatch[] = [
  // L7 KO round=1 jumps ahead if sorted only by round ASC
  {
    id: 'l7-c2',
    category_id: 'cat-a',
    round: 1,
    match_index: 2,
    team1_id: null,
    team2_id: null,
    status: 'scheduled',
    court_id: 'c2',
    scheduled_time: '2027-01-03T14:42:00+07:00',
    bracket_meta: {
      stage: 'knockout',
      turn_code: 'L7',
      round_name: 'Bán kết',
      source_label_a: 'Nhất A2',
      source_label_b: 'Nhì A1',
    },
  },
  // L9 round=1 M1
  {
    id: 'l9-c3',
    category_id: 'cat-m',
    round: 1,
    match_index: 1,
    team1_id: 't3',
    team2_id: 't4',
    status: 'in_progress',
    court_id: 'c3',
    scheduled_time: '2027-01-03T15:06:00+07:00',
    bracket_meta: { stage: 'group', turn_code: 'L9' },
  },
  // Unscheduled match should always land last
  {
    id: 'unsched',
    category_id: 'cat-a',
    round: 1,
    match_index: 1,
    team1_id: 't1',
    team2_id: 't2',
    status: 'pending',
    court_id: null,
    scheduled_time: null,
    bracket_meta: null,
  },
  // L1 Sân 4 out of order
  {
    id: 'l1-c4',
    category_id: 'cat-m',
    round: 1,
    match_index: 1,
    team1_id: 't3',
    team2_id: 't4',
    status: 'scheduled',
    court_id: 'c4',
    scheduled_time: '2027-01-03T13:30:00+07:00',
    bracket_meta: { stage: 'group', turn_code: 'L1' },
  },
  // L1 Sân 1
  {
    id: 'l1-c1',
    category_id: 'cat-a',
    round: 1,
    match_index: 1,
    team1_id: 't1',
    team2_id: 't2',
    status: 'scheduled',
    court_id: 'c1',
    scheduled_time: '2027-01-03T13:30:00+07:00',
    bracket_meta: { stage: 'group', turn_code: 'L1' },
  },
  // L16 calling status
  {
    id: 'l16-c3',
    category_id: 'cat-m',
    round: 2,
    match_index: 1,
    team1_id: null,
    team2_id: null,
    status: 'calling',
    court_id: 'c3',
    scheduled_time: '2027-01-03T16:30:00+07:00',
    bracket_meta: {
      stage: 'knockout',
      turn_code: 'L16',
      round_name: 'Chung kết',
      source_label_a: 'Thắng BK1',
      source_label_b: 'Thắng BK2',
    },
  },
];

describe('schedule-timeline helpers', () => {
  it('formats Vietnam HH:mm consistently from ISO with offset or UTC', () => {
    expect(formatVietnamTimeHm('2027-01-03T06:30:00Z')).toBe('13:30');
    expect(formatVietnamTimeHm('2027-01-03T14:42:00+07:00')).toBe('14:42');
    expect(formatVietnamTimeHm(null)).toBe('');
  });

  it('sorts strictly by scheduled_time ASC NULLS LAST, then court display_order ASC', () => {
    const sorted = sortMatchesChronologically(scrambledMatches, courtOrderMap, courtNameMap);
    expect(sorted.map((m) => m.id)).toEqual([
      'l1-c1',
      'l1-c4',
      'l7-c2',
      'l9-c3',
      'l16-c3',
      'unsched',
    ]);
  });

  it('groups into timeline slots with Lượt labels, live flags, court counts, and trailing unscheduled group', () => {
    const slots = groupMatchesIntoTimelineSlots(scrambledMatches, courtOrderMap, courtNameMap);
    expect(
      slots.map((s) => ({
        timeLabel: s.timeLabel,
        turnLabel: s.turnLabel,
        isUnscheduled: s.isUnscheduled,
        hasLive: s.hasLive,
        badgeText: s.badgeText,
        ids: s.matches.map((m) => m.id),
      })),
    ).toEqual([
      {
        timeLabel: '13:30',
        turnLabel: 'Lượt 1',
        isUnscheduled: false,
        hasLive: false,
        badgeText: '2 sân',
        ids: ['l1-c1', 'l1-c4'],
      },
      {
        timeLabel: '14:42',
        turnLabel: 'Lượt 7',
        isUnscheduled: false,
        hasLive: false,
        badgeText: '1 sân',
        ids: ['l7-c2'],
      },
      {
        timeLabel: '15:06',
        turnLabel: 'Lượt 9',
        isUnscheduled: false,
        hasLive: true,
        badgeText: '1 sân',
        ids: ['l9-c3'],
      },
      {
        timeLabel: '16:30',
        turnLabel: 'Lượt 16',
        isUnscheduled: false,
        hasLive: true,
        badgeText: '1 sân',
        ids: ['l16-c3'],
      },
      {
        timeLabel: 'Chưa xếp khung giờ',
        turnLabel: null,
        isUnscheduled: true,
        hasLive: false,
        badgeText: '1 trận',
        ids: ['unsched'],
      },
    ]);
  });

  it('resolves single-line pair names and knockout placeholder labels', () => {
    const l1 = scrambledMatches.find((m) => m.id === 'l1-c1')!;
    const l7 = scrambledMatches.find((m) => m.id === 'l7-c2')!;
    const l16 = scrambledMatches.find((m) => m.id === 'l16-c3')!;

    expect(resolveTeamDisplayLabel(l1, 'a', teamMap)).toBe('Khuê – Hòa');
    expect(resolveTeamDisplayLabel(l1, 'b', teamMap)).toBe('Sơn – Kỷ');

    expect(resolveTeamDisplayLabel(l7, 'a', teamMap)).toBe('Nhất A2');
    expect(resolveTeamDisplayLabel(l7, 'b', teamMap)).toBe('Nhì A1');

    expect(resolveMatchCategoryBadge(l1, categoryMap)).toBe('Đôi Nam A');
    expect(resolveMatchCategoryBadge(l7, categoryMap)).toBe('Đôi Nam A • Bán kết');
    expect(resolveMatchCategoryBadge(l16, categoryMap)).toBe('Đôi Nam – Nữ M • Chung kết');
  });
});
