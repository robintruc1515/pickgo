import { describe, expect, it } from 'vitest';
import {
  filterTournamentRegistrations,
  filterTournamentTeams,
  isTeamFeeSettled,
  matchesSearchQuery,
  normalizeTeamFeeStatus,
  normalizeVietnameseText,
  type RegistrationFilterableItem,
  type TeamFilterableItem,
} from '../tournament-filter';

describe('normalizeVietnameseText & matchesSearchQuery', () => {
  it('normalizes Vietnamese accents, đ/Đ, extra whitespace, and null/undefined', () => {
    expect(normalizeVietnameseText('  Nguyễn   Văn   Đức  ')).toBe('nguyen van duc');
    expect(normalizeVietnameseText('Thắm • Hằng Thị')).toBe('tham hang thi');
    expect(normalizeVietnameseText(null)).toBe('');
    expect(normalizeVietnameseText(undefined)).toBe('');

    expect(matchesSearchQuery('tham', ['Thắm - Hằng Thị'])).toBe(true);
    expect(matchesSearchQuery('ĐỨC', [null, 'Trần Văn Đức'])).toBe(true);
    expect(matchesSearchQuery('khong co', ['Lan - Mai'])).toBe(false);
    expect(matchesSearchQuery('', [null])).toBe(true);
  });
});

describe('filterTournamentTeams', () => {
  const sampleTeams: TeamFilterableItem[] = [
    {
      id: 'team-1',
      name: 'Thắm - Hằng Thị',
      seed: 1,
      members: [
        {
          name: 'Nguyễn Thị Thắm',
          nickname: 'Thắm Pickle',
          gender: 'female',
          player_id: 'p1',
          profile_id: 'u1',
        },
        {
          name: 'Lê Hằng Thị',
          gender: 'female',
          player_id: 'p2',
          profile_id: 'u2',
        },
      ],
    },
    {
      id: 'team-2',
      name: 'Thịnh - Bình',
      seed: null,
      members: [
        {
          name: 'Phạm Quốc Thịnh',
          gender: 'male',
          player_id: 'p3',
          profile_id: null, // Ghost player
        },
        {
          name: 'Trần Bình',
          gender: 'male',
          player_id: null,
          profile_id: null,
        },
      ],
    },
    {
      id: 'team-3',
      name: 'Đức Dũng (Đơn Nam)',
      seed: 2,
      gender: 'male',
      members: [],
    },
  ];

  it('searches across team names, member names, nicknames, and original slot numbers', () => {
    expect(
      filterTournamentTeams(sampleTeams, { search: 'tham pickle' }).map((r) => r.team.id),
    ).toEqual(['team-1']);

    expect(
      filterTournamentTeams(sampleTeams, { search: 'quoc thinh' }).map((r) => r.team.id),
    ).toEqual(['team-2']);

    expect(
      filterTournamentTeams(sampleTeams, { search: 'duc dung' }).map((r) => r.team.id),
    ).toEqual(['team-3']);

    // Search by slot number preserves originalIndex
    const bySlot = filterTournamentTeams(sampleTeams, { search: '#2' });
    expect(bySlot).toHaveLength(2); // team #2 and team with seed #2
    expect(bySlot.map((r) => r.originalIndex)).toEqual([2, 3]);
  });

  it('filters correctly by account link status and gender (including Ghost Players & missing members)', () => {
    expect(
      filterTournamentTeams(sampleTeams, { linkFilter: 'linked' }).map((r) => r.team.id),
    ).toEqual(['team-1']);

    expect(
      filterTournamentTeams(sampleTeams, { linkFilter: 'unlinked' }).map((r) => r.team.id),
    ).toEqual(['team-2', 'team-3']);

    expect(
      filterTournamentTeams(sampleTeams, { genderFilter: 'female' }).map((r) => r.team.id),
    ).toEqual(['team-1']);

    expect(
      filterTournamentTeams(sampleTeams, { genderFilter: 'male' }).map((r) => r.team.id),
    ).toEqual(['team-2', 'team-3']);
  });

  it('never throws on nullish teams or incomplete member rows', () => {
    expect(filterTournamentTeams(null, { search: 'abc' })).toEqual([]);
    expect(filterTournamentTeams(undefined, { linkFilter: 'linked' })).toEqual([]);

    const malformed: TeamFilterableItem[] = [
      { id: 'bad', name: null, seed: undefined, members: [{ name: null, player_id: null }] },
    ];
    expect(filterTournamentTeams(malformed, { search: '' })).toHaveLength(1);
    expect(filterTournamentTeams(malformed, { search: 'abc' })).toEqual([]);
  });

  it('filters correctly by feeFilter and normalizes fee status safely', () => {
    expect(normalizeTeamFeeStatus('PAID')).toBe('paid');
    expect(normalizeTeamFeeStatus('partial')).toBe('partial');
    expect(normalizeTeamFeeStatus('waived')).toBe('waived');
    expect(normalizeTeamFeeStatus(null)).toBe('unpaid');
    expect(normalizeTeamFeeStatus('unknown')).toBe('unpaid');

    expect(isTeamFeeSettled('paid')).toBe(true);
    expect(isTeamFeeSettled('waived')).toBe(true);
    expect(isTeamFeeSettled('partial')).toBe(false);
    expect(isTeamFeeSettled('unpaid')).toBe(false);

    const teamsWithFees: TeamFilterableItem[] = [
      { id: 't1', name: 'Team Paid', fee_status: 'paid' },
      { id: 't2', name: 'Team Unpaid', fee_status: 'unpaid' },
      { id: 't3', name: 'Team Partial', fee_status: 'partial' },
      { id: 't4', name: 'Team Waived', fee_status: 'waived' },
      { id: 't5', name: 'Team Missing', fee_status: null },
    ];

    expect(
      filterTournamentTeams(teamsWithFees, { feeFilter: 'paid' }).map((r) => r.team.id),
    ).toEqual(['t1', 't4']);

    expect(
      filterTournamentTeams(teamsWithFees, { feeFilter: 'unpaid' }).map((r) => r.team.id),
    ).toEqual(['t2', 't3', 't5']);

    expect(
      filterTournamentTeams(teamsWithFees, { feeFilter: 'all' }).map((r) => r.team.id),
    ).toEqual(['t1', 't2', 't3', 't4', 't5']);
  });
});

describe('filterTournamentRegistrations', () => {
  const catMap = new Map<string, string>([['c1', 'Đôi Nam Nữ']]);
  const regs: RegistrationFilterableItem[] = [
    {
      id: 'r1',
      category_id: 'c1',
      player_name: 'Nguyễn Minh Tâm',
      partner_name: 'Lê Bảo Ngọc',
      phone: '0909123456',
      notes: 'Đánh buổi sáng',
      status: 'pending',
    },
    {
      id: 'r2',
      category_id: 'c1',
      player_name: 'Trần Văn Nam',
      partner_name: null,
      phone: '0988777666',
      notes: null,
      status: 'approved',
    },
  ];

  it('filters registrations by Vietnamese names, status, and respects phone privacy flag', () => {
    expect(
      filterTournamentRegistrations(regs, { search: 'bao ngoc', categoryMap: catMap }).map(
        (r) => r.id,
      ),
    ).toEqual(['r1']);

    expect(
      filterTournamentRegistrations(regs, { statusFilter: 'approved' }).map((r) => r.id),
    ).toEqual(['r2']);

    // Non-admin must NOT search phone numbers
    expect(
      filterTournamentRegistrations(regs, { search: '0909123456', includePhone: false }),
    ).toEqual([]);

    // Admin can search phone numbers
    expect(
      filterTournamentRegistrations(regs, { search: '0909123456', includePhone: true }).map(
        (r) => r.id,
      ),
    ).toEqual(['r1']);
  });
});
