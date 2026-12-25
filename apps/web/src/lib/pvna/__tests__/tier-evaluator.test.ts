import { describe, expect, it } from 'vitest';
import {
  evaluatePvnaRegistrationTier,
  isSuspiciousNameMismatch,
  parsePvnaRules,
} from '../tier-evaluator';

describe('evaluatePvnaRegistrationTier', () => {
  const doublesRules = parsePvnaRules({
    enabled: true,
    rating_mode: 'doubles',
    max_individual_rating: 3.5,
    max_pair_rating: 6.5,
    tolerance: 0.1,
    auto_check_on_register: true,
    tier_buckets: [
      { code: 'C', label: 'Trình C', max_rating: 3.0 },
      { code: 'B', label: 'Trình B', max_rating: 3.8 },
      { code: 'A', label: 'Trình A', max_rating: 8.0 },
    ],
  });

  it('PVNA-01a: returns ok when both individual and pair ratings are within cap', () => {
    const res = evaluatePvnaRegistrationTier(
      {
        isDoubles: true,
        playerName: 'Nguyễn Minh',
        partnerName: 'Trần Hùng',
        pvnaPlayerName: 'Nguyen Minh',
        pvnaPartnerName: 'Tran Hung',
        pvnaPlayerRating: 3.2,
        pvnaPartnerRating: 3.1,
        playerCheckStatus: 'verified',
        partnerCheckStatus: 'verified',
      },
      doublesRules,
    );

    expect(res.combinedRating).toBe(6.3);
    expect(res.tierFlag).toBe('ok');
    expect(res.suggestedTier).toBe('B');
    expect(res.overIndividualBy).toBe(0);
    expect(res.overPairBy).toBe(0);
  });

  it('PVNA-01b: flags warn_near_cap when pair rating is within tolerance (6.58 <= 6.5 + 0.1)', () => {
    const res = evaluatePvnaRegistrationTier(
      {
        isDoubles: true,
        playerName: 'Nguyễn Minh',
        partnerName: 'Trần Hùng',
        pvnaPlayerName: 'Nguyễn Minh',
        pvnaPartnerName: 'Trần Hùng',
        pvnaPlayerRating: 3.3,
        pvnaPartnerRating: 3.28,
        playerCheckStatus: 'verified',
        partnerCheckStatus: 'verified',
      },
      doublesRules,
    );

    expect(res.combinedRating).toBe(6.58);
    expect(res.tierFlag).toBe('warn_near_cap');
  });

  it('PVNA-01c: flags over_cap when pair rating exceeds cap + tolerance (6.80 > 6.60)', () => {
    const res = evaluatePvnaRegistrationTier(
      {
        isDoubles: true,
        playerName: 'Nguyễn Minh',
        partnerName: 'Trần Hùng',
        pvnaPlayerName: 'Nguyễn Minh',
        pvnaPartnerName: 'Trần Hùng',
        pvnaPlayerRating: 3.4,
        pvnaPartnerRating: 3.4,
        playerCheckStatus: 'verified',
        partnerCheckStatus: 'verified',
      },
      doublesRules,
    );

    expect(res.combinedRating).toBe(6.8);
    expect(res.tierFlag).toBe('over_cap');
    expect(res.overPairBy).toBe(0.3);
  });

  it('PVNA-01d: flags over_cap when one individual exceeds max_individual_rating + tolerance', () => {
    const res = evaluatePvnaRegistrationTier(
      {
        isDoubles: true,
        playerName: 'Quang Dương',
        partnerName: 'Lê An',
        pvnaPlayerName: 'Quang Dương',
        pvnaPartnerName: 'Lê An',
        pvnaPlayerRating: 4.0,
        pvnaPartnerRating: 2.2,
        playerCheckStatus: 'verified',
        partnerCheckStatus: 'verified',
      },
      doublesRules,
    );

    expect(res.combinedRating).toBe(6.2);
    expect(res.tierFlag).toBe('over_cap');
    expect(res.overIndividualBy).toBe(0.5);
    expect(res.suggestedTier).toBe('A');
  });

  it('flags mismatch_name when PVNA display name does not overlap with registration name', () => {
    expect(isSuspiciousNameMismatch('Nguyễn Văn A', 'Lê Thị Bích')).toBe(true);
    expect(isSuspiciousNameMismatch('Quang Dương', 'Quang Duong')).toBe(false);

    const res = evaluatePvnaRegistrationTier(
      {
        isDoubles: false,
        playerName: 'Nguyễn Văn An',
        pvnaPlayerName: 'Trần Quốc Bảo',
        pvnaPlayerRating: 3.0,
        pvnaPartnerRating: null,
        playerCheckStatus: 'verified',
      },
      parsePvnaRules({ enabled: true, max_individual_rating: 3.5 }, 'singles'),
    );

    expect(res.tierFlag).toBe('mismatch_name');
  });

  it('flags unverified when partner rating is missing in doubles', () => {
    const res = evaluatePvnaRegistrationTier(
      {
        isDoubles: true,
        playerName: 'Nguyễn Minh',
        partnerName: 'Trần Hùng',
        pvnaPlayerName: 'Nguyễn Minh',
        pvnaPlayerRating: 3.1,
        pvnaPartnerRating: null,
        playerCheckStatus: 'verified',
        partnerCheckStatus: 'not_found',
      },
      doublesRules,
    );

    expect(res.tierFlag).toBe('unverified');
    expect(res.combinedRating).toBeNull();
  });

  it('returns approved_exception when BTC explicitly grants exception', () => {
    const res = evaluatePvnaRegistrationTier(
      {
        isDoubles: true,
        pvnaPlayerRating: 4.2,
        pvnaPartnerRating: 3.8,
        approvedException: true,
        exceptionNote: 'Khách mời tài trợ giải',
      },
      doublesRules,
    );

    expect(res.tierFlag).toBe('approved_exception');
    expect(res.flagNote).toContain('Khách mời tài trợ giải');
  });
});
