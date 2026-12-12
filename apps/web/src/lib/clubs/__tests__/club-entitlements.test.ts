import { describe, expect, it } from 'vitest';
import {
  CLUB_FEATURE_CATALOG,
  CLUB_FEATURE_KEYS,
  isClubFeatureEnabled,
  type ClubEffectiveEntitlements,
} from '../club-entitlements';

describe('club-entitlements helpers', () => {
  it('defines all 10 standardized club feature keys and metadata', () => {
    expect(CLUB_FEATURE_KEYS).toHaveLength(10);
    expect(CLUB_FEATURE_CATALOG).toHaveLength(10);
    const catalogKeys = CLUB_FEATURE_CATALOG.map((item) => item.key);
    expect(new Set(catalogKeys)).toEqual(new Set(CLUB_FEATURE_KEYS));
  });

  it('resolves feature flags safely from effective entitlements', () => {
    const mockFree: ClubEffectiveEntitlements = {
      club_id: '00000000-0000-0000-0000-000000000001',
      plan_code: 'free',
      effective_plan: 'free',
      display_name: 'CLB Miễn phí (Free)',
      monthly_price_vnd: 0,
      status: 'active',
      starts_at: '2026-12-01T00:00:00Z',
      expires_at: null,
      is_expired: false,
      features: {
        social_feed_chat: true,
        basic_tournaments: true,
        club_live_rooms: true,
        club_finance_pro: false,
      },
      limits: { max_members: 50 },
      feature_overrides: { club_live_rooms: true },
      limit_overrides: {},
      admin_note: null,
      updated_at: '2026-12-12T00:00:00Z',
    };

    expect(isClubFeatureEnabled(mockFree, 'social_feed_chat')).toBe(true);
    expect(isClubFeatureEnabled(mockFree, 'club_live_rooms')).toBe(true);
    expect(isClubFeatureEnabled(mockFree, 'club_finance_pro')).toBe(false);
    expect(isClubFeatureEnabled(null, 'social_feed_chat')).toBe(false);
  });
});
