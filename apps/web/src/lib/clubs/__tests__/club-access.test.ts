import { describe, expect, it } from 'vitest';
import { evaluateClubEntryAccess, isClubUuid } from '../club-access';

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
});
