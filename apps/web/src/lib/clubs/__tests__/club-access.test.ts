import { describe, expect, it } from 'vitest';
import {
  countActiveClubMembers,
  evaluateClubEntryAccess,
  filterActiveClubMembers,
  isClubUuid,
  SUPER_ADMIN_BYPASS_OFF_DESC,
  SUPER_ADMIN_BYPASS_ON_DESC,
  SUPER_ADMIN_BYPASS_TITLE,
  SUPER_ADMIN_SYSTEM_MODE_BADGE,
} from '../club-access';

describe('isClubUuid', () => {
  it('distinguishes club UUIDs from club slugs', () => {
    expect(isClubUuid('ba1cde19-5112-40bb-ac65-c9d1338f069e')).toBe(true);
    expect(isClubUuid('gay-som-pickleball-club')).toBe(false);
    expect(isClubUuid(null)).toBe(false);
    expect(isClubUuid('')).toBe(false);
  });
});

describe('evaluateClubEntryAccess', () => {
  it('blocks regular non-members and pending applicants', () => {
    expect(
      evaluateClubEntryAccess({
        membershipRole: null,
        membershipStatus: null,
        isPlatformAdmin: false,
      }),
    ).toEqual({
      isActualActiveMember: false,
      canEnterClub: false,
      isSystemSuperAdminMode: false,
      effectiveRole: 'member',
      isActualClubStaff: false,
      isActualSocialStaff: false,
    });

    expect(
      evaluateClubEntryAccess({
        membershipRole: 'member',
        membershipStatus: 'pending',
        isPlatformAdmin: false,
      }).canEnterClub,
    ).toBe(false);
  });

  it('allows regular active members and recognizes actual club staff', () => {
    expect(
      evaluateClubEntryAccess({
        membershipRole: 'owner',
        membershipStatus: 'active',
        isPlatformAdmin: false,
      }),
    ).toEqual({
      isActualActiveMember: true,
      canEnterClub: true,
      isSystemSuperAdminMode: false,
      effectiveRole: 'owner',
      isActualClubStaff: true,
      isActualSocialStaff: true,
    });
  });

  it('allows Super Admin direct entry in System Mode without membership row or pending approval', () => {
    expect(
      evaluateClubEntryAccess({
        membershipRole: null,
        membershipStatus: null,
        isPlatformAdmin: true,
      }),
    ).toEqual({
      isActualActiveMember: false,
      canEnterClub: true,
      isSystemSuperAdminMode: true,
      effectiveRole: 'member',
      isActualClubStaff: false,
      isActualSocialStaff: false,
    });

    expect(
      evaluateClubEntryAccess({
        membershipRole: 'member',
        membershipStatus: 'pending',
        isPlatformAdmin: true,
      }),
    ).toEqual({
      isActualActiveMember: false,
      canEnterClub: true,
      isSystemSuperAdminMode: true,
      effectiveRole: 'member',
      isActualClubStaff: false,
      isActualSocialStaff: false,
    });
  });

  it('keeps native owner/staff privileges when Super Admin is also an active club owner', () => {
    expect(
      evaluateClubEntryAccess({
        membershipRole: 'owner',
        membershipStatus: 'active',
        isPlatformAdmin: true,
      }),
    ).toEqual({
      isActualActiveMember: true,
      canEnterClub: true,
      isSystemSuperAdminMode: false,
      effectiveRole: 'owner',
      isActualClubStaff: true,
      isActualSocialStaff: true,
    });
  });

  it('Scenario 2 (Toggle OFF): treats non-member Super Admin like a regular guest when bypass is OFF', () => {
    expect(
      evaluateClubEntryAccess({
        membershipRole: null,
        membershipStatus: null,
        isPlatformAdmin: true,
        superAdminClubBypassEnabled: false,
      }),
    ).toEqual({
      isActualActiveMember: false,
      canEnterClub: false,
      isSystemSuperAdminMode: false,
      effectiveRole: 'member',
      isActualClubStaff: false,
      isActualSocialStaff: false,
    });
  });

  it('keeps active club membership access for Super Admin even when bypass is OFF', () => {
    expect(
      evaluateClubEntryAccess({
        membershipRole: 'owner',
        membershipStatus: 'active',
        isPlatformAdmin: true,
        superAdminClubBypassEnabled: false,
      }),
    ).toEqual({
      isActualActiveMember: true,
      canEnterClub: true,
      isSystemSuperAdminMode: false,
      effectiveRole: 'owner',
      isActualClubStaff: true,
      isActualSocialStaff: true,
    });
  });

  it('Scenario 3 (Regular user): never allows bypass regardless of superAdminClubBypassEnabled flag', () => {
    expect(
      evaluateClubEntryAccess({
        membershipRole: null,
        membershipStatus: null,
        isPlatformAdmin: false,
        superAdminClubBypassEnabled: true,
      }),
    ).toEqual({
      isActualActiveMember: false,
      canEnterClub: false,
      isSystemSuperAdminMode: false,
      effectiveRole: 'member',
      isActualClubStaff: false,
      isActualSocialStaff: false,
    });
  });

  it('provides exact toggle title and status descriptions', () => {
    expect(SUPER_ADMIN_BYPASS_TITLE).toBe('Vào mọi CLB không cần duyệt');
    expect(SUPER_ADMIN_BYPASS_ON_DESC).toContain('Đang bật');
    expect(SUPER_ADMIN_BYPASS_OFF_DESC).toContain('Đang tắt');
  });
});

describe('filterActiveClubMembers & countActiveClubMembers', () => {
  it('exposes the exact System Mode badge label without membership ambiguity', () => {
    expect(SUPER_ADMIN_SYSTEM_MODE_BADGE).toBe(
      '🛡️ Super Admin (Chế độ hệ thống — Không thuộc danh sách TV CLB)',
    );
  });

  it('Scenario 1: excludes non-active Super Admin rows and never inflates member count', () => {
    const members = [
      { userId: 'owner-1', role: 'owner', status: 'active' },
      { userId: 'member-2', role: 'member', status: 'active' },
      { userId: 'super-admin-1', role: 'member', status: 'pending' },
      { userId: 'left-3', role: 'member', status: 'left' },
      { userId: 'blocked-4', role: 'member', status: 'blocked' },
      { userId: 'unknown-5', role: 'member', status: null },
    ];

    const access = evaluateClubEntryAccess({
      membershipRole: 'member',
      membershipStatus: 'pending',
      isPlatformAdmin: true,
    });
    expect(access.isSystemSuperAdminMode).toBe(true);
    expect(access.isActualActiveMember).toBe(false);

    const active = filterActiveClubMembers(members);
    expect(active.map((m) => m.userId)).toEqual(['owner-1', 'member-2']);
    expect(active.some((m) => m.userId === 'super-admin-1')).toBe(false);
    expect(countActiveClubMembers(members)).toBe(2);
  });

  it('Scenario 2: keeps Super Admin included when genuinely an active club member without duplication', () => {
    const members = [
      { userId: 'super-admin-1', role: 'owner', status: 'active' },
      { userId: 'member-2', role: 'member', status: 'active' },
      { userId: 'pending-3', role: 'member', status: 'pending' },
    ];

    const access = evaluateClubEntryAccess({
      membershipRole: 'owner',
      membershipStatus: 'active',
      isPlatformAdmin: true,
    });
    expect(access.isSystemSuperAdminMode).toBe(false);
    expect(access.isActualActiveMember).toBe(true);

    const active = filterActiveClubMembers(members);
    expect(active.map((m) => m.userId)).toEqual(['super-admin-1', 'member-2']);
    expect(countActiveClubMembers(members)).toBe(2);
  });
});
