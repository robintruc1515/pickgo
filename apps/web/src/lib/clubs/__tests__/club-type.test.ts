import { describe, expect, it } from 'vitest';
import {
  canShowWebProUpgradeCta,
  formatClubCourtCountLabel,
  getVenuePrimaryTabs,
  normalizeClubType,
  resolveClubType,
  shouldShowVenueUiForClub,
  translateClubTypeError,
} from '../club-type';

describe('club-type helpers', () => {
  it('resolves club_type with backward-compatible fallback to is_venue_owner', () => {
    expect(resolveClubType({ club_type: 'venue_host', is_venue_owner: false })).toBe('venue_host');
    expect(resolveClubType({ club_type: 'community', is_venue_owner: true })).toBe('community');
    expect(resolveClubType({ club_type: null, is_venue_owner: true })).toBe('venue_host');
    expect(resolveClubType({ club_type: null, is_venue_owner: false })).toBe('community');
    expect(resolveClubType(null)).toBe('community');
    expect(normalizeClubType('venue_host')).toBe('venue_host');
    expect(normalizeClubType('other')).toBe('community');
  });

  it('strictly hides venue UI for community clubs', () => {
    expect(shouldShowVenueUiForClub('community')).toBe(false);
    expect(shouldShowVenueUiForClub('venue_host')).toBe(true);
  });

  it('returns 5 staff tabs and 3 member tabs for venue_host workspace', () => {
    const staffTabs = getVenuePrimaryTabs(true);
    expect(staffTabs.map((t) => t.key)).toEqual([
      'social',
      'courts',
      'canteen',
      'revenue',
      'community',
    ]);

    const memberTabs = getVenuePrimaryTabs(false);
    expect(memberTabs.map((t) => t.key)).toEqual(['social', 'courts', 'community']);
  });

  it('hides web VietQR Pro upgrade CTA on Android Play TWA app', () => {
    expect(canShowWebProUpgradeCta(false)).toBe(true);
    expect(canShowWebProUpgradeCta(true)).toBe(false);
  });

  it('formats active and planned court count labels in Vietnamese', () => {
    expect(formatClubCourtCountLabel(8, 6)).toBe('8 sân');
    expect(formatClubCourtCountLabel(0, 6)).toBe('Dự kiến 6 sân');
    expect(formatClubCourtCountLabel(0, null)).toBeNull();
  });

  it('translates club type RPC errors cleanly', () => {
    expect(translateClubTypeError('ACTIVE_SOCIAL_SESSION_EXISTS')).toContain('ca Xé vé');
    expect(translateClubTypeError('FORBIDDEN_CLUB_OWNER_ONLY')).toContain('Chủ CLB');
    expect(translateClubTypeError('other')).toBeNull();
  });
});
