import { describe, expect, it } from 'vitest';
import {
  formatRatingBandLabel,
  parseRatingBandFromLabel,
} from '../rating-bands.js';
import {
  suggestAutoFillAllFreeCourts,
  suggestNextCourtMatch,
  type SocialCourtConfig,
  type SocialQueueEntry,
} from '../court-scheduler.js';
import { mergeAndMatchZaloPollVoters } from '../zalo-poll-sync.js';

function makeEntry(id: string, rating: number | null, games = 0, minutesAgo = 10, tier: 1 | 2 | 3 | 4 = 2): SocialQueueEntry {
  return {
    id,
    display_name: id,
    skill_tier: tier,
    rating_value: rating,
    checkin_status: 'checked_in',
    games_played: games,
    consecutive_wins: 0,
    queue_joined_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  };
}

const COURT_LOW: SocialCourtConfig = {
  id: 'c1',
  court_number: 1,
  name: 'Sân 1',
  status: 'available',
  min_skill_tier: 1,
  max_skill_tier: 2,
  min_rating: 2.1,
  max_rating: 2.6,
  rating_band_label: '2.1 – 2.6',
  is_active: true,
};

const COURT_HIGH: SocialCourtConfig = {
  id: 'c3',
  court_number: 3,
  name: 'Sân 3',
  status: 'available',
  min_skill_tier: 3,
  max_skill_tier: 4,
  min_rating: 2.7,
  max_rating: null,
  rating_band_label: '2.7++',
  is_active: true,
};

const COURT_OPEN: SocialCourtConfig = {
  id: 'c4',
  court_number: 4,
  name: 'Sân 4',
  status: 'available',
  min_skill_tier: 1,
  max_skill_tier: 4,
  min_rating: null,
  max_rating: null,
  rating_band_label: 'Mở tự do',
  is_active: true,
};

describe('rating-scale court scheduler & bands', () => {
  it('formats rating band labels accurately', () => {
    expect(formatRatingBandLabel(2.1, 2.6)).toBe('2.1 – 2.6');
    expect(formatRatingBandLabel(2.7, null)).toBe('2.7++');
    expect(formatRatingBandLabel(null, 2.2)).toBe('≤ 2.2');
    expect(formatRatingBandLabel(null, null)).toBe('Mở tự do');
    expect(formatRatingBandLabel(2.1, 2.6, 'Nhóm 365')).toBe('Nhóm 365');
  });

  it('parses rating bands from real Zalo poll option labels', () => {
    expect(parseRatingBandFromLabel('12h-15h (2.1-2.6)')).toEqual({
      minRating: 2.1,
      maxRating: 2.6,
      suggestedPlayerRating: 2.35,
      bandLabel: '2.1 – 2.6',
    });
    expect(parseRatingBandFromLabel('12h-15h 💪2.7++')).toEqual({
      minRating: 2.7,
      maxRating: null,
      suggestedPlayerRating: 2.8,
      bandLabel: '2.7++',
    });
    expect(parseRatingBandFromLabel('3.0+')).toEqual({
      minRating: 3.0,
      maxRating: null,
      suggestedPlayerRating: 3.1,
      bandLabel: '3.0++',
    });
    expect(parseRatingBandFromLabel('<= 2.2')).toEqual({
      minRating: null,
      maxRating: 2.2,
      suggestedPlayerRating: 2.0,
      bandLabel: '≤ 2.2',
    });
  });

  it('strictly separates 2.1–2.6 players onto Sân 1 and 2.7++ players onto Sân 3', () => {
    const queue = [
      makeEntry('L1', 2.2),
      makeEntry('L2', 2.3),
      makeEntry('L3', 2.4),
      makeEntry('L4', 2.5),
      makeEntry('H1', 2.75),
      makeEntry('H2', 2.85),
      makeEntry('H3', 2.9),
      makeEntry('H4', 3.1),
    ];

    const auto = suggestAutoFillAllFreeCourts(
      [COURT_HIGH, COURT_LOW],
      queue,
      [],
      'tier_courts',
      'four_out',
      Date.now(),
      { divisionMode: 'rating_scale', ratingTolerance: 0.15, ratingMaxSpread: 0.6 },
    );

    expect(auto).toHaveLength(2);
    const lowMatch = auto.find((m) => m.courtId === 'c1')!;
    const highMatch = auto.find((m) => m.courtId === 'c3')!;
    expect([...lowMatch.teamA, ...lowMatch.teamB].every((p) => (p.rating_value ?? 0) <= 2.6)).toBe(true);
    expect([...highMatch.teamA, ...highMatch.teamB].every((p) => (p.rating_value ?? 0) >= 2.7)).toBe(true);
  });

  it('expands softly by ±0.15 for a 2.60 player on 2.7++ court with softExpandedBand = true', () => {
    const queue = [
      makeEntry('H1', 2.7),
      makeEntry('H2', 2.8),
      makeEntry('H3', 2.9),
      makeEntry('B1', 2.6, 0, 30),
      makeEntry('L1', 2.1, 0, 60),
    ];

    const match = suggestNextCourtMatch(
      COURT_HIGH,
      queue,
      [],
      'tier_courts',
      'four_out',
      undefined,
      Date.now(),
      { divisionMode: 'rating_scale', ratingTolerance: 0.15, ratingMaxSpread: 0.6 },
    );

    expect(match).not.toBeNull();
    expect(match!.softExpandedBand).toBe(true);
    const ids = [...match!.teamA, ...match!.teamB].map((p) => p.id);
    expect(ids).toContain('B1');
    expect(ids).not.toContain('L1');
  });

  it('rejects candidate exceeding ratingMaxSpread even within tolerance', () => {
    const queue = [
      makeEntry('H1', 3.15),
      makeEntry('H2', 3.1),
      makeEntry('H3', 3.0),
      makeEntry('B1', 2.55, 0, 30), // within 0.15 of 2.70 but spread 3.15 - 2.55 = 0.60 edge; use 2.54? test 3.20
    ];
    queue[0].rating_value = 3.25; // spread = 3.25 - 2.55 = 0.70 > 0.60

    const match = suggestNextCourtMatch(
      COURT_HIGH,
      queue,
      [],
      'tier_courts',
      'four_out',
      undefined,
      Date.now(),
      { divisionMode: 'rating_scale', ratingTolerance: 0.2, ratingMaxSpread: 0.6 },
    );

    expect(match).toBeNull();
  });

  it('only assigns unset-rating players to open courts (Mở tự do)', () => {
    const queue = [
      makeEntry('U1', null),
      makeEntry('U2', null),
      makeEntry('U3', null),
      makeEntry('U4', null),
    ];

    expect(
      suggestNextCourtMatch(COURT_LOW, queue, [], 'tier_courts', 'four_out', undefined, Date.now(), {
        divisionMode: 'rating_scale',
      }),
    ).toBeNull();

    expect(
      suggestNextCourtMatch(COURT_OPEN, queue, [], 'tier_courts', 'four_out', undefined, Date.now(), {
        divisionMode: 'rating_scale',
      }),
    ).not.toBeNull();
  });

  it('chooses the most balanced 2v2 split by numeric rating sum (3.1 + 2.3 vs 2.8 + 2.6)', () => {
    const queue = [
      makeEntry('A', 3.1),
      makeEntry('B', 2.8),
      makeEntry('C', 2.6),
      makeEntry('D', 2.3),
    ];

    const match = suggestNextCourtMatch(
      COURT_OPEN,
      queue,
      [],
      'balanced_mix',
      'four_out',
      undefined,
      Date.now(),
      { divisionMode: 'rating_scale' },
    );

    expect(match).not.toBeNull();
    expect(match!.teamARatingSum).toBe(5.4);
    expect(match!.teamBRatingSum).toBe(5.4);
    expect(match!.ratingDiff).toBe(0);
  });

  it('supports winner_stays_cap2 with rating-scale challengers', () => {
    const winners = [makeEntry('W1', 2.8, 1), makeEntry('W2', 2.9, 1)];
    const queue = [
      ...winners,
      makeEntry('C1', 2.75, 0, 25),
      makeEntry('C2', 2.85, 0, 20),
      makeEntry('L1', 2.1, 0, 50),
    ];

    const match = suggestNextCourtMatch(
      COURT_HIGH,
      queue,
      [],
      'tier_courts',
      'winner_stays_cap2',
      winners,
      Date.now(),
      { divisionMode: 'rating_scale', ratingTolerance: 0.15, ratingMaxSpread: 0.6 },
    );

    expect(match).not.toBeNull();
    expect(match!.stayUsed).toBe(true);
    const challengerIds = [...match!.teamB].map((p) => p.id);
    expect(challengerIds).toContain('C1');
    expect(challengerIds).toContain('C2');
  });

  it('blocks winner staying once consecutive_wins reaches 2', () => {
    const winners: SocialQueueEntry[] = [
      { ...makeEntry('W1', 2.8, 2), consecutive_wins: 2 },
      { ...makeEntry('W2', 2.9, 2), consecutive_wins: 2 },
    ];
    const queue = [
      ...winners,
      makeEntry('C1', 2.75),
      makeEntry('C2', 2.85),
    ];

    const match = suggestNextCourtMatch(
      COURT_HIGH,
      queue,
      [],
      'tier_courts',
      'winner_stays_cap2',
      winners,
      Date.now(),
      { divisionMode: 'rating_scale' },
    );
    expect(match).not.toBeNull();
    expect(match!.stayUsed).toBe(false);
    expect(match!.cappedOutReason).toContain('2 trận');
  });

  it('merges Zalo poll voters with inferred ratingValue and prioritizes verified PVNA', () => {
    const merged = mergeAndMatchZaloPollVoters(
      [
        { label: '12h-15h (2.1-2.6)', voters: ['Nguyễn Hùng', 'Khách Lẻ'] },
        { label: '12h-15h 💪2.7++', voters: ['Nguyễn Hùng'] },
      ],
      [
        {
          userId: 'u1',
          playerId: 'p1',
          displayName: 'Nguyễn Hùng',
          skillTier: 3,
          pvnaRating: 2.95,
          pvnaVerified: true,
        },
      ],
      [],
      undefined,
      { ratingSystem: 'pvna' },
    );

    const hung = merged.candidates.find((c) => c.displayName === 'Nguyễn Hùng')!;
    expect(hung.ratingValue).toBe(2.95);
    expect(hung.ratingSource).toBe('pvna_verified');
    expect(hung.isFlexibleTier).toBe(true);

    const guest = merged.candidates.find((c) => c.displayName === 'Khách Lẻ')!;
    expect(guest.ratingValue).toBe(2.35);
    expect(guest.ratingBandLabel).toBe('2.1 – 2.6');
    expect(guest.ratingSource).toBe('zalo_poll');
  });

  it('preserves paddle_tier mode behavior when divisionMode is omitted', () => {
    const queue = [
      makeEntry('T1', null, 0, 20, 1),
      makeEntry('T2', null, 0, 18, 2),
      makeEntry('T3', null, 0, 16, 1),
      makeEntry('T4', null, 0, 14, 2),
    ];

    const match = suggestNextCourtMatch(COURT_LOW, queue, [], 'tier_courts', 'four_out');
    expect(match).not.toBeNull();
    expect(match!.tierDiff).toBe(0);
    expect(match!.softExpandedBand).toBe(false);
  });

  it('handles rating_scale with balanced_mix and falls back cleanly if a player has no rating', () => {
    const queue = [
      makeEntry('P1', 2.4),
      makeEntry('P2', null),
      makeEntry('P3', 2.6),
      makeEntry('P4', 2.8),
    ];
    const match = suggestNextCourtMatch(
      COURT_OPEN,
      queue,
      [],
      'balanced_mix',
      'four_out',
      undefined,
      Date.now(),
      { divisionMode: 'rating_scale' },
    );
    expect(match).not.toBeNull();
    expect(match!.teamARatingSum).toBeNull();
  });
});
