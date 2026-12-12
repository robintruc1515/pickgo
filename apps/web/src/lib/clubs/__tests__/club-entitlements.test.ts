import { describe, expect, it } from 'vitest';
import {
  CLUB_FEATURE_CATALOG,
  CLUB_FEATURE_KEYS,
  TOURNAMENT_FORMAT_CATALOG,
  TOURNAMENT_FORMAT_KEYS,
  getClubPlanLimit,
  isClubFeatureEnabled,
  isClubTournamentFormatAllowed,
  normalizeTournamentFormatKey,
  translateClubEntitlementError,
  type ClubEffectiveEntitlements,
} from '../club-entitlements';

describe('club-entitlements helpers', () => {
  it('defines all 10 standardized club feature keys and 8 tournament format keys', () => {
    expect(CLUB_FEATURE_KEYS).toHaveLength(10);
    expect(CLUB_FEATURE_CATALOG).toHaveLength(10);
    expect(new Set(CLUB_FEATURE_CATALOG.map((item) => item.key))).toEqual(
      new Set(CLUB_FEATURE_KEYS),
    );

    expect(TOURNAMENT_FORMAT_KEYS).toHaveLength(8);
    expect(TOURNAMENT_FORMAT_CATALOG).toHaveLength(8);
    expect(new Set(TOURNAMENT_FORMAT_CATALOG.map((item) => item.key))).toEqual(
      new Set(TOURNAMENT_FORMAT_KEYS),
    );
  });

  it('normalizes codebase tournament formats, templates, and JSONB configs to the 8 keys', () => {
    expect(normalizeTournamentFormatKey({ format: 'round_robin' })).toBe('round_robin');
    expect(normalizeTournamentFormatKey({ templateType: 'internal_round_robin' })).toBe(
      'round_robin',
    );
    expect(normalizeTournamentFormatKey({ format: 'knockout' })).toBe('knockout');
    expect(normalizeTournamentFormatKey({ format: 'round_robin_knockout' })).toBe('rr_to_ko');
    expect(normalizeTournamentFormatKey({ templateType: 'group_knockout' })).toBe('rr_to_ko');
    expect(normalizeTournamentFormatKey({ format: 'random_partner_8' })).toBe('americano');
    expect(normalizeTournamentFormatKey({ format: 'kings_court' })).toBe('kings_court');
    expect(
      normalizeTournamentFormatKey({
        format: 'round_robin_knockout',
        teamBattleConfig: { enabled: true, roster_size: 4 },
      }),
    ).toBe('team_battle_4');
    expect(
      normalizeTournamentFormatKey({
        format: 'round_robin_knockout',
        teamBattleConfig: { enabled: true, format_preset: 'mlb_mlp' },
      }),
    ).toBe('mlb_mlp');
    expect(
      normalizeTournamentFormatKey({
        format: 'club_dual_meet',
        clubBattleConfig: { enabled: true, format_preset: 'club_vs_club_battle' },
      }),
    ).toBe('club_vs_club_battle');
  });

  it('resolves feature flags, format permissions, numeric limits, and Vietnamese error translations', () => {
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
      limits: {
        max_members: 50,
        max_active_tournaments: 1,
        max_courts_per_tournament: 4,
        max_storage_mb: 500,
      },
      allowed_tournament_formats: {
        round_robin: true,
        knockout: true,
        rr_to_ko: true,
        americano: false,
        team_battle_4: true,
      },
      feature_overrides: { club_live_rooms: true },
      limit_overrides: {},
      format_overrides: { team_battle_4: true },
      active_tournaments_count: 0,
      admin_note: null,
      updated_at: '2026-12-12T00:00:00Z',
    };

    expect(isClubFeatureEnabled(mockFree, 'social_feed_chat')).toBe(true);
    expect(isClubFeatureEnabled(mockFree, 'club_live_rooms')).toBe(true);
    expect(isClubFeatureEnabled(mockFree, 'club_finance_pro')).toBe(false);
    expect(isClubFeatureEnabled(null, 'social_feed_chat')).toBe(false);

    expect(isClubTournamentFormatAllowed(mockFree, 'round_robin')).toBe(true);
    expect(isClubTournamentFormatAllowed(mockFree, 'team_battle_4')).toBe(true);
    expect(isClubTournamentFormatAllowed(mockFree, 'americano')).toBe(false);
    expect(isClubTournamentFormatAllowed(null, 'round_robin')).toBe(false);

    expect(getClubPlanLimit(mockFree, 'max_courts_per_tournament')).toBe(4);
    expect(
      getClubPlanLimit({ ...mockFree, limits: { max_courts_per_tournament: -1 } }, 'max_courts_per_tournament'),
    ).toBeNull();

    expect(translateClubEntitlementError('TOURNAMENT_FORMAT_REQUIRES_PRO: mlb_mlp')).toContain(
      'MLB / MLP Team Format',
    );
    expect(
      translateClubEntitlementError('CLUB_PLAN_LIMIT_EXCEEDED: max_courts_per_tournament=4'),
    ).toContain('4 sân');
    expect(
      translateClubEntitlementError('CLUB_PLAN_LIMIT_EXCEEDED: max_active_tournaments=1'),
    ).toContain('1 giải đấu');
    expect(translateClubEntitlementError('OTHER_ERROR')).toBeNull();
  });
});
