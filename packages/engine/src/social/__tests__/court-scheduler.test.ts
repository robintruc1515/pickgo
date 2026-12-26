import { describe, expect, it } from 'vitest';
import {
  calculateTierDistribution,
  formatCourtTierRangeVi,
  suggestAutoFillAllFreeCourts,
  suggestNextCourtMatch,
  type SkillTierNumber,
  type SocialCourtConfig,
  type SocialQueueEntry,
  type SocialRecentMatch,
} from '../court-scheduler.js';

const BASE_NOW = Date.parse('2026-12-26T10:00:00Z');

function makeEntry(
  id: string,
  tier: SkillTierNumber,
  gamesPlayed = 0,
  waitMinutes = 10,
  overrides?: Partial<SocialQueueEntry>,
): SocialQueueEntry {
  return {
    id,
    display_name: `VĐV ${id}`,
    skill_tier: tier,
    checkin_status: 'checked_in',
    games_played: gamesPlayed,
    consecutive_wins: 0,
    queue_joined_at: new Date(BASE_NOW - waitMinutes * 60_000).toISOString(),
    ...overrides,
  };
}

function makeCourt(
  id: string,
  courtNumber: number,
  minTier: SkillTierNumber,
  maxTier: SkillTierNumber,
  status: SocialCourtConfig['status'] = 'available',
): SocialCourtConfig {
  return {
    id,
    court_number: courtNumber,
    name: `Sân ${courtNumber}`,
    status,
    min_skill_tier: minTier,
    max_skill_tier: maxTier,
    is_active: true,
  };
}

describe('social court-scheduler (4 metal-paddle tiers)', () => {
  it('1. formats court tier range labels cleanly in Vietnamese', () => {
    expect(formatCourtTierRangeVi(1, 2)).toBe('🥉 Đồng – 🥈 Bạc');
    expect(formatCourtTierRangeVi(3, 4)).toBe('🥇 Vàng – 💎 Bạch Kim');
    expect(formatCourtTierRangeVi(2, 2)).toBe('🥈 Bạc');
    expect(formatCourtTierRangeVi(1, 4, 'Sân Khá – Mở rộng')).toBe('Sân Khá – Mở rộng');
  });

  it('2. tier_courts strictly isolates Đồng–Bạc court from Vàng–Bạch Kim players', () => {
    const courtLow = makeCourt('c1', 1, 1, 2);
    const entries = [
      makeEntry('b1', 1, 0, 20),
      makeEntry('b2', 1, 0, 19),
      makeEntry('s1', 2, 0, 18),
      makeEntry('s2', 2, 0, 17),
      makeEntry('g1', 3, 0, 30),
      makeEntry('p1', 4, 0, 40),
    ];

    const match = suggestNextCourtMatch(courtLow, entries, [], 'tier_courts', 'four_out', undefined, BASE_NOW);
    expect(match).not.toBeNull();
    expect(match!.softExpandedTier).toBe(false);
    const tiers = [...match!.teamA, ...match!.teamB].map((p) => p.skill_tier);
    expect(tiers.every((t) => t <= 2)).toBe(true);
  });

  it('3. NEVER pairs Vợt Đồng (tier 1) with Vợt Bạch Kim (tier 4) even under soft expansion', () => {
    const courtLow = makeCourt('c1', 1, 1, 1);
    const entries = [
      makeEntry('b1', 1, 0, 20),
      makeEntry('b2', 1, 0, 19),
      makeEntry('b3', 1, 0, 18),
      makeEntry('p1', 4, 0, 40),
      makeEntry('g1', 3, 0, 35),
    ];

    const match = suggestNextCourtMatch(courtLow, entries, [], 'tier_courts', 'four_out', undefined, BASE_NOW);
    expect(match).toBeNull();
  });

  it('4. allows soft ±1 adjacent expansion when 3 exact-tier players + 1 adjacent-tier wait', () => {
    const courtMid = makeCourt('c2', 2, 2, 2);
    const entries = [
      makeEntry('s1', 2, 0, 20),
      makeEntry('s2', 2, 0, 19),
      makeEntry('s3', 2, 0, 18),
      makeEntry('g1', 3, 0, 15),
    ];

    const match = suggestNextCourtMatch(courtMid, entries, [], 'tier_courts', 'four_out', undefined, BASE_NOW);
    expect(match).not.toBeNull();
    expect(match!.softExpandedTier).toBe(true);
    expect(match!.note).toContain('±1 bậc');
  });

  it('5. balanced_mix evaluates all 3 splits and chooses minimum tier-sum difference', () => {
    const court = makeCourt('c1', 1, 1, 4);
    // Top 4: tiers [4, 3, 2, 1] -> best balanced split is (4+1=5 vs 3+2=5, diff=0)
    const entries = [
      makeEntry('p1', 4, 0, 25),
      makeEntry('g1', 3, 0, 24),
      makeEntry('s1', 2, 0, 23),
      makeEntry('b1', 1, 0, 22),
    ];

    const match = suggestNextCourtMatch(court, entries, [], 'balanced_mix', 'four_out', undefined, BASE_NOW);
    expect(match).not.toBeNull();
    expect(match!.teamATierSum).toBe(5);
    expect(match!.teamBTierSum).toBe(5);
    expect(match!.tierDiff).toBe(0);
  });

  it('6. fairness queue prioritizes fewer games_played, then longest wait time', () => {
    const court = makeCourt('c1', 1, 1, 4);
    const entries = [
      makeEntry('played1', 2, 1, 60),
      makeEntry('fresh_short', 2, 0, 5),
      makeEntry('fresh_a', 2, 0, 30),
      makeEntry('fresh_b', 2, 0, 25),
      makeEntry('fresh_c', 2, 0, 20),
      makeEntry('fresh_d', 2, 0, 15),
    ];

    const match = suggestNextCourtMatch(court, entries, [], 'open_queue', 'four_out', undefined, BASE_NOW);
    expect(match).not.toBeNull();
    const ids = [...match!.teamA, ...match!.teamB].map((p) => p.id).sort();
    expect(ids).toEqual(['fresh_a', 'fresh_b', 'fresh_c', 'fresh_d']);
  });

  it('7. penalizes repeating recent partner pairings when tiers are equal', () => {
    const court = makeCourt('c1', 1, 2, 2);
    const entries = [
      makeEntry('a', 2, 1, 20),
      makeEntry('b', 2, 1, 19),
      makeEntry('c', 2, 1, 18),
      makeEntry('d', 2, 1, 17),
    ];
    const recent: SocialRecentMatch[] = [
      {
        id: 'm1',
        court_id: 'c1',
        team_a_entry_ids: ['a', 'b'],
        team_b_entry_ids: ['c', 'd'],
        status: 'completed',
        started_at: new Date(BASE_NOW - 10 * 60_000).toISOString(),
      },
    ];

    const match = suggestNextCourtMatch(court, entries, recent, 'balanced_mix', 'four_out', undefined, BASE_NOW);
    expect(match).not.toBeNull();
    const teamAIds = match!.teamA.map((p) => p.id).sort().join(',');
    const teamBIds = match!.teamB.map((p) => p.id).sort().join(',');
    expect(teamAIds).not.toBe('a,b');
    expect(teamBIds).not.toBe('c,d');
  });

  it('8. winner_stays_cap2 keeps winning pair when consecutive_wins < 2', () => {
    const court = makeCourt('c1', 1, 1, 4);
    const w1 = makeEntry('w1', 3, 1, 1, { consecutive_wins: 1 });
    const w2 = makeEntry('w2', 3, 1, 1, { consecutive_wins: 1 });
    const entries = [
      w1,
      w2,
      makeEntry('c1', 3, 0, 20),
      makeEntry('c2', 3, 0, 18),
    ];

    const match = suggestNextCourtMatch(court, entries, [], 'tier_courts', 'winner_stays_cap2', [w1, w2], BASE_NOW);
    expect(match).not.toBeNull();
    expect(match!.stayUsed).toBe(true);
    expect(match!.teamA.map((p) => p.id).sort()).toEqual(['w1', 'w2']);
  });

  it('9. winner_stays_cap2 forces winners out when consecutive_wins >= 2', () => {
    const court = makeCourt('c1', 1, 1, 4);
    const w1 = makeEntry('w1', 3, 2, 1, { consecutive_wins: 2 });
    const w2 = makeEntry('w2', 3, 2, 1, { consecutive_wins: 2 });
    const entries = [
      w1,
      w2,
      makeEntry('c1', 3, 0, 20),
      makeEntry('c2', 3, 0, 19),
      makeEntry('c3', 3, 0, 18),
      makeEntry('c4', 3, 0, 17),
    ];

    const match = suggestNextCourtMatch(court, entries, [], 'tier_courts', 'winner_stays_cap2', [w1, w2], BASE_NOW);
    expect(match).not.toBeNull();
    expect(match!.stayUsed).toBe(false);
    expect(match!.cappedOutReason).toContain('2 trận liên tiếp');
    const ids = [...match!.teamA, ...match!.teamB].map((p) => p.id);
    expect(ids).not.toContain('w1');
    expect(ids).not.toContain('w2');
  });

  it('10. winner_split_cap2 splits the 2 staying winners onto opposite sides', () => {
    const court = makeCourt('c1', 1, 1, 4);
    const w1 = makeEntry('w1', 3, 1, 1, { consecutive_wins: 1 });
    const w2 = makeEntry('w2', 3, 1, 1, { consecutive_wins: 1 });
    const entries = [
      w1,
      w2,
      makeEntry('c1', 3, 0, 20),
      makeEntry('c2', 3, 0, 19),
    ];

    const match = suggestNextCourtMatch(court, entries, [], 'tier_courts', 'winner_split_cap2', [w1, w2], BASE_NOW);
    expect(match).not.toBeNull();
    expect(match!.stayUsed).toBe(true);
    const aIds = match!.teamA.map((p) => p.id);
    const bIds = match!.teamB.map((p) => p.id);
    expect(aIds).toContain('w1');
    expect(bIds).toContain('w2');
  });

  it('11. suggestAutoFillAllFreeCourts assigns non-overlapping matches & skips maintenance/occupied courts', () => {
    const courts = [
      makeCourt('c1', 1, 1, 2, 'available'),
      makeCourt('c2', 2, 1, 2, 'occupied'),
      makeCourt('c3', 3, 3, 4, 'available'),
      makeCourt('c4', 4, 3, 4, 'maintenance'),
    ];
    const entries = [
      makeEntry('l1', 1, 0, 20),
      makeEntry('l2', 1, 0, 19),
      makeEntry('l3', 2, 0, 18),
      makeEntry('l4', 2, 0, 17),
      makeEntry('h1', 3, 0, 20),
      makeEntry('h2', 3, 0, 19),
      makeEntry('h3', 4, 0, 18),
      makeEntry('h4', 4, 0, 17),
    ];

    const matches = suggestAutoFillAllFreeCourts(courts, entries, [], 'tier_courts', 'four_out', BASE_NOW);
    expect(matches).toHaveLength(2);
    expect(matches.map((m) => m.courtId).sort()).toEqual(['c1', 'c3']);

    const allUsedIds = matches.flatMap((m) => [...m.teamA, ...m.teamB].map((p) => p.id));
    expect(new Set(allUsedIds).size).toBe(8);
  });

  it('12. calculateTierDistribution recommends proportional tier splits for 4 open courts', () => {
    const entries = [
      makeEntry('1', 1),
      makeEntry('2', 1),
      makeEntry('3', 2),
      makeEntry('4', 2),
      makeEntry('5', 3),
      makeEntry('6', 3),
      makeEntry('7', 4),
      makeEntry('8', 4),
    ];

    const summary = calculateTierDistribution(entries, 4);
    expect(summary.totalCheckedIn).toBe(8);
    expect(summary.counts).toEqual({ 1: 2, 2: 2, 3: 2, 4: 2 });
    expect(summary.recommendedCourts).toHaveLength(4);
    expect(summary.recommendedCourts.filter((c) => c.maxTier === 2)).toHaveLength(2);
    expect(summary.recommendedCourts.filter((c) => c.minTier === 3)).toHaveLength(2);
  });
});
