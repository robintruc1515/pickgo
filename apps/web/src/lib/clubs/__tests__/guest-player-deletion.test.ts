import { describe, expect, it } from 'vitest';
import {
  buildGuestDeleteImpactLines,
  canManageGuestPlayerDeletion,
} from '../guest-player-deletion';

describe('guest-player-deletion helpers', () => {
  it('allows only club owner/admin or super admin to delete guest players', () => {
    expect(canManageGuestPlayerDeletion({ role: 'owner' })).toBe(true);
    expect(canManageGuestPlayerDeletion({ role: 'admin' })).toBe(true);
    expect(canManageGuestPlayerDeletion({ role: 'member' })).toBe(false);
    expect(canManageGuestPlayerDeletion({ role: 'member', isPlatformAdmin: true })).toBe(true);
    expect(canManageGuestPlayerDeletion({ role: null, isPlatformAdmin: false })).toBe(false);
  });

  it('builds readable Vietnamese history summary lines when hard delete is blocked', () => {
    expect(buildGuestDeleteImpactLines(null)).toEqual([]);
    expect(
      buildGuestDeleteImpactLines({
        matches_count: 6,
        tournaments_count: 1,
        teams_count: 1,
        registrations_count: 0,
        awards_count: 2,
        finance_count: 1,
        attendance_count: 0,
        other_clubs_count: 1,
      }),
    ).toEqual([
      '6 trận đấu',
      '1 giải đấu',
      '2 cúp / danh hiệu',
      '1 bản ghi quỹ / lệ phí',
      '1 CLB khác',
    ]);
  });
});
