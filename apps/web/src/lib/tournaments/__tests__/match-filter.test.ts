import { describe, expect, it } from 'vitest';
import {
  buildCourtFilterOptions,
  compareCourtNamesNaturally,
  filterMatchesSafely,
  formatScheduleZaloHeader,
  matchesStatusFilter,
  safeNormalizeVi,
  UNASSIGNED_COURT_FILTER,
  type MatchFilterableItem,
} from '../match-filter';

interface TestMatch extends MatchFilterableItem {
  match_index: number;
}

const sampleMatches: TestMatch[] = [
  {
    id: 'm1',
    category_id: 'c1',
    round: 1,
    match_index: 1,
    team1_id: 't1',
    team2_id: 't2',
    status: 'scheduled',
    court_id: 'court-1',
  },
  {
    id: 'm2',
    category_id: 'c1',
    round: 1,
    match_index: 2,
    team1_id: 't3',
    team2_id: 't4',
    status: 'in_progress',
    court_id: 'court-2',
  },
  {
    id: 'm3',
    category_id: 'c1',
    round: 2,
    match_index: 1,
    team1_id: 't1',
    team2_id: 't3',
    status: 'completed',
    court_id: 'court-1',
  },
  {
    id: 'm4',
    category_id: 'c1',
    round: 2,
    match_index: 2,
    team1_id: 't2',
    team2_id: 't4',
    status: 'confirmed',
    court_id: null,
  },
  {
    id: 'm5',
    category_id: 'c1',
    round: 3,
    match_index: 1,
    team1_id: 't1',
    team2_id: 't4',
    status: 'submitted',
    court_id: null,
  },
];

const teamMap = new Map<string, string>([
  ['t1', 'Thắm - Hằng Thị'],
  ['t2', 'Đôi Hà Nội 2'],
  ['t3', 'Thịnh - Bình'],
  ['t4', 'Chiến - Dũng'],
]);

const rosterByTeam = new Map<string, string[]>([
  ['t2', ['Nguyễn Lan Anh', 'Phạm Thu Hà']],
]);

const teamMembersByTeam = new Map<string, Array<{ name?: string | null }>>([
  ['t4', [{ name: 'Trần Chiến' }, { name: 'Lê Đức Dũng' }]],
]);

const courtMap = new Map<string, string>([
  ['court-1', 'Sân 1'],
  ['court-2', 'Sân VIP'],
]);

describe('safeNormalizeVi', () => {
  it('handles Vietnamese diacritics and null/undefined safely', () => {
    expect(safeNormalizeVi('Thắm')).toBe('tham');
    expect(safeNormalizeVi('Thịnh')).toBe('thinh');
    expect(safeNormalizeVi('Hằng Thị')).toBe('hang thi');
    expect(safeNormalizeVi('Đức')).toBe('duc');
    expect(safeNormalizeVi(null)).toBe('');
    expect(safeNormalizeVi(undefined)).toBe('');
  });
});

describe('matchesStatusFilter', () => {
  it('matches all expected match lifecycle statuses', () => {
    expect(matchesStatusFilter('scheduled', 'pending')).toBe(true);
    expect(matchesStatusFilter('calling', 'pending')).toBe(true);
    expect(matchesStatusFilter('pending', 'pending')).toBe(true);

    expect(matchesStatusFilter('in_progress', 'in_progress')).toBe(true);
    expect(matchesStatusFilter('live', 'in_progress')).toBe(true);
    expect(matchesStatusFilter('submitted', 'in_progress')).toBe(true);

    expect(matchesStatusFilter('completed', 'completed')).toBe(true);
    expect(matchesStatusFilter('confirmed', 'completed')).toBe(true);
    expect(matchesStatusFilter('walkover', 'completed')).toBe(true);
  });
});

describe('filterMatchesSafely', () => {
  it('matches Vietnamese queries with or without diacritics across teams and individual roster names', () => {
    expect(
      filterMatchesSafely(sampleMatches, { search: 'tham', teamMap }).map((m) => m.id),
    ).toEqual(['m1', 'm3', 'm5']);

    expect(
      filterMatchesSafely(sampleMatches, { search: 'Hằng Thị', teamMap }).map((m) => m.id),
    ).toEqual(['m1', 'm3', 'm5']);

    expect(
      filterMatchesSafely(sampleMatches, { search: 'Thịnh', teamMap }).map((m) => m.id),
    ).toEqual(['m2', 'm3']);

    expect(
      filterMatchesSafely(sampleMatches, { search: 'lan anh', teamMap, rosterByTeam }).map(
        (m) => m.id,
      ),
    ).toEqual(['m1', 'm4']);

    expect(
      filterMatchesSafely(sampleMatches, { search: 'duc dung', teamMap, teamMembersByTeam }).map(
        (m) => m.id,
      ),
    ).toEqual(['m2', 'm4', 'm5']);

    expect(
      filterMatchesSafely(sampleMatches, { search: 'san vip', teamMap, courtMap }).map(
        (m) => m.id,
      ),
    ).toEqual(['m2']);
  });

  it('filters correctly by status, round, and onlyMine', () => {
    expect(
      filterMatchesSafely(sampleMatches, { statusFilter: 'pending', teamMap }).map((m) => m.id),
    ).toEqual(['m1']);

    expect(
      filterMatchesSafely(sampleMatches, { statusFilter: 'in_progress', teamMap }).map((m) => m.id),
    ).toEqual(['m2', 'm5']);

    expect(
      filterMatchesSafely(sampleMatches, { statusFilter: 'completed', teamMap }).map((m) => m.id),
    ).toEqual(['m3', 'm4']);

    expect(
      filterMatchesSafely(sampleMatches, { roundFilter: 2, teamMap }).map((m) => m.id),
    ).toEqual(['m3', 'm4']);

    expect(
      filterMatchesSafely(sampleMatches, {
        onlyMine: true,
        myTeamIds: new Set(['t3']),
        teamMap,
      }).map((m) => m.id),
    ).toEqual(['m2', 'm3']);
  });

  it('never throws when given nullish lists, missing team ids, or malformed fields', () => {
    expect(filterMatchesSafely(undefined, { search: 'abc' })).toEqual([]);
    expect(filterMatchesSafely(null, { statusFilter: 'completed' })).toEqual([]);

    const brokenMatches = [
      {
        id: 'x1',
        category_id: null,
        round: Number.NaN,
        team1_id: null,
        team2_id: null,
        status: undefined,
        court_id: null,
      },
    ];

    expect(
      filterMatchesSafely(brokenMatches, { search: '', statusFilter: 'all', roundFilter: 'all' }),
    ).toHaveLength(1);
    expect(
      filterMatchesSafely(brokenMatches, { search: 'khong ton tai' }),
    ).toEqual([]);
  });

  it('filters by specific court or unassigned court combined with search/status/round (AND)', () => {
    expect(
      filterMatchesSafely(sampleMatches, { courtFilter: 'court-1', teamMap }).map((m) => m.id),
    ).toEqual(['m1', 'm3']);

    expect(
      filterMatchesSafely(sampleMatches, {
        courtFilter: 'court-1',
        search: 'Thịnh',
        statusFilter: 'completed',
        roundFilter: 2,
        teamMap,
      }).map((m) => m.id),
    ).toEqual(['m3']);

    expect(
      filterMatchesSafely(sampleMatches, {
        courtFilter: UNASSIGNED_COURT_FILTER,
        teamMap,
      }).map((m) => m.id),
    ).toEqual(['m4', 'm5']);
  });
});

describe('court filter helpers and natural sorting', () => {
  it('sorts court labels naturally (Sân 2 before Sân 10)', () => {
    const unsorted = ['Sân 10', 'Sân 2', 'Sân 1', 'Sân 9', 'Sân 8'];
    expect([...unsorted].sort(compareCourtNamesNaturally)).toEqual([
      'Sân 1',
      'Sân 2',
      'Sân 8',
      'Sân 9',
      'Sân 10',
    ]);
  });

  it('builds natural court filter options with counts, live flags, and conditional unassigned option', () => {
    const options = buildCourtFilterOptions(
      sampleMatches,
      [
        { id: 'c10', name: 'Sân 10', is_active: true, status: 'active' },
        { id: 'court-2', name: 'Sân VIP', is_active: true, status: 'active' },
        { id: 'court-1', name: 'Sân 1', is_active: true, status: 'active' },
        { id: 'c-maint', name: 'Sân Bảo Trì', is_active: false, status: 'maintenance' },
      ],
      courtMap,
    );

    expect(options.map((o) => [o.name, o.matchCount, o.hasLive])).toEqual([
      ['Sân 1', 2, false],
      ['Sân 10', 0, false],
      ['Sân VIP', 1, true],
      ['Chưa xếp sân', 2, true],
    ]);

    const assignedOnly = sampleMatches.filter((m) => Boolean(m.court_id));
    const noUnassigned = buildCourtFilterOptions(assignedOnly, [], courtMap);
    expect(noUnassigned.some((o) => o.isUnassigned)).toBe(false);
  });

  it('formats filtered Zalo copy header clearly', () => {
    expect(
      formatScheduleZaloHeader({
        tournamentName: 'Pick thách đấu',
        matchCount: 4,
        courtLabel: 'Sân 8',
      }),
    ).toBe('📍 Lịch thi đấu — Sân 8 (Pick thách đấu) • 4 trận');

    expect(
      formatScheduleZaloHeader({
        tournamentName: 'Pick thách đấu',
        matchCount: 28,
      }),
    ).toBe('🎾 LỊCH THI ĐẤU — Pick thách đấu (28 TRẬN)');
  });
});
