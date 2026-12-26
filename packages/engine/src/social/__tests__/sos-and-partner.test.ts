import { describe, expect, it } from 'vitest';
import {
  computeSosExpiresAtVn,
  evaluatePartnerPairPvna,
  isCategoryEligibleForPartnerFinder,
  isSosExpired,
} from '../sos-and-partner.js';

describe('sos-and-partner', () => {
  it('detects expired SOS requests accurately', () => {
    const now = Date.parse('2026-12-26T12:00:00Z');
    expect(isSosExpired({ status: 'open', expires_at: '2026-12-26T11:59:59Z' }, now)).toBe(true);
    expect(isSosExpired({ status: 'open', expires_at: '2026-12-26T12:00:00Z' }, now)).toBe(true);
    expect(isSosExpired({ status: 'open', expires_at: '2026-12-26T12:30:00Z' }, now)).toBe(false);
    expect(isSosExpired({ status: 'filled', expires_at: '2026-12-26T14:00:00Z' }, now)).toBe(true);
    expect(isSosExpired({ status: 'cancelled', expires_at: '2026-12-26T14:00:00Z' }, now)).toBe(true);
  });

  it('computes expiration timestamp in Vietnam time (+07:00)', () => {
    const exp1 = computeSosExpiresAtVn('2026-12-26', '18:00', '20:30');
    expect(exp1).toBe('2026-12-26T13:30:00.000Z');

    const expDefault = computeSosExpiresAtVn('2026-12-26', '18:00', null);
    expect(expDefault).toBe('2026-12-26T13:00:00.000Z');

    // Overnight end time rolls to next day
    const expOvernight = computeSosExpiresAtVn('2026-12-26', '22:30', '00:30');
    expect(expOvernight).toBe('2026-12-26T17:30:00.000Z');
  });

  it('filters categories eligible for Partner Finder', () => {
    expect(isCategoryEligibleForPartnerFinder({ type: 'mens_doubles', format: 'round_robin' })).toBe(true);
    expect(isCategoryEligibleForPartnerFinder({ type: 'womens_doubles', format: 'knockout' })).toBe(true);
    expect(isCategoryEligibleForPartnerFinder({ type: 'mixed_doubles', format: 'round_robin_knockout' })).toBe(true);

    expect(isCategoryEligibleForPartnerFinder({ type: 'mens_singles', format: 'knockout' })).toBe(false);
    expect(isCategoryEligibleForPartnerFinder({ type: 'womens_singles', format: 'round_robin' })).toBe(false);
    expect(isCategoryEligibleForPartnerFinder({ type: 'mens_doubles', format: 'random_partner_8' })).toBe(false);
    expect(
      isCategoryEligibleForPartnerFinder({
        type: 'mixed_doubles',
        format: 'round_robin',
        draw_rules: { pairing_mode: 'random_partner_rotating' },
      }),
    ).toBe(false);
    expect(
      isCategoryEligibleForPartnerFinder({
        type: 'mens_doubles',
        format: 'round_robin',
        draw_rules: { team_formation_mode: 'random_partner_draw' },
      }),
    ).toBe(false);
  });

  it('evaluates combined PVNA pair cap with tolerance', () => {
    expect(
      evaluatePartnerPairPvna({ myRating: 2.8, partnerRating: 2.9, maxPairRating: 6.0 }),
    ).toMatchObject({ status: 'ok', combined: 5.7, maxAllowed: 6.0 });

    expect(
      evaluatePartnerPairPvna({ myRating: 3.1, partnerRating: 3.0, maxPairRating: 6.0, tolerance: 0.2 }),
    ).toMatchObject({ status: 'near_cap', combined: 6.1, maxAllowed: 6.2 });

    expect(
      evaluatePartnerPairPvna({ myRating: 3.4, partnerRating: 3.1, maxPairRating: 6.0, tolerance: 0.2 }),
    ).toMatchObject({ status: 'over_cap', combined: 6.5, maxAllowed: 6.2 });

    expect(
      evaluatePartnerPairPvna({ myRating: null, partnerRating: 2.8, maxPairRating: 6.0 }),
    ).toMatchObject({ status: 'unknown', combined: null, maxAllowed: 6.0 });

    expect(
      evaluatePartnerPairPvna({ myRating: 2.8, partnerRating: 2.8, maxPairRating: null }),
    ).toMatchObject({ status: 'no_cap', combined: 5.6, maxAllowed: null });
  });
});
