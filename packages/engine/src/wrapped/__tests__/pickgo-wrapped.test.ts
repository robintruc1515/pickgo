import { describe, expect, it } from 'vitest';
import {
  computeWrappedPersona,
  formatWrappedShareCaption,
  formatWrappedTimeSlotVi,
  formatWrappedWeekdayVi,
  type PickGoWrappedStats,
} from '../pickgo-wrapped.js';

const FORBIDDEN_ENGLISH_RE =
  /\b(MVP|King|Queen|Master|Pro|Champion|Warrior|Sniper|Boss|Legends?|Rookie|Beast|Clutch|Grinder|Ace)\b/i;

function makeStats(overrides: Partial<PickGoWrappedStats> = {}): PickGoWrappedStats {
  return {
    year: 2026,
    display_name: 'Minh Khôi',
    avatar_url: null,
    primary_club_name: 'PickGo Club',
    skill_tier_code: 'tier_2',
    skill_tier_name: 'Vợt Bạc',
    matches_played: 0,
    matches_won: 0,
    win_rate: 0,
    longest_win_streak: 0,
    points_for: 0,
    points_against: 0,
    tournaments_played: 0,
    podium_gold: 0,
    podium_silver: 0,
    podium_bronze: 0,
    titles_count: 0,
    featured_title_name: null,
    social_sessions_count: 0,
    social_games_played: 0,
    water_matches_played: 0,
    water_matches_won: 0,
    water_drinks_earned: 0,
    most_active_month: null,
    most_active_month_matches: 0,
    most_active_weekday: null,
    most_active_slot: null,
    top_partner: null,
    top_rival: null,
    tagged_photos_count: 0,
    photo_likes_received: 0,
    hero_photo_url: null,
    top_tournament_name: null,
    ...overrides,
  };
}

describe('pickgo-wrapped', () => {
  it('returns 100% pure-Vietnamese titles across all 7 persona branches', () => {
    const cases: Array<[string, PickGoWrappedStats]> = [
      ['rookie_2027', makeStats()],
      ['tournament_hunter', makeStats({ matches_played: 8, tournaments_played: 1, podium_gold: 1 })],
      ['victory_sniper', makeStats({ matches_played: 15, matches_won: 11, win_rate: 73.3 })],
      ['water_boss', makeStats({ water_matches_played: 10, water_drinks_earned: 12 })],
      ['dawn_warrior', makeStats({ matches_played: 5, most_active_slot: 'sang' })],
      ['night_owl', makeStats({ matches_played: 5, most_active_slot: 'toi' })],
      ['social_connector', makeStats({ social_sessions_count: 4, most_active_slot: 'chieu' })],
    ];

    for (const [expectedKey, stats] of cases) {
      const result = computeWrappedPersona(stats);
      expect(result.key).toBe(expectedKey);
      expect(result.title).not.toMatch(FORBIDDEN_ENGLISH_RE);
      expect(result.subtitle).not.toMatch(FORBIDDEN_ENGLISH_RE);
    }
  });

  it('formats Vietnamese weekday and time slot labels', () => {
    expect(formatWrappedWeekdayVi(0)).toBe('Chủ nhật');
    expect(formatWrappedWeekdayVi(6)).toBe('Thứ 7');
    expect(formatWrappedWeekdayVi(null)).toBe('Cuối tuần');
    expect(formatWrappedTimeSlotVi('sang')).toBe('Buổi sáng');
    expect(formatWrappedTimeSlotVi('chieu')).toBe('Buổi chiều');
    expect(formatWrappedTimeSlotVi('toi')).toBe('Buổi tối');
  });

  it('formats Zalo share caption with stats and /wrapped link', () => {
    const stats = makeStats({
      matches_played: 24,
      matches_won: 18,
      win_rate: 75,
      podium_gold: 1,
      podium_silver: 1,
      social_sessions_count: 6,
      water_matches_played: 9,
      water_drinks_earned: 5,
      top_partner: { name: 'Huy Trần', matches: 10, wins: 8, win_rate: 80 },
    });
    const persona = computeWrappedPersona(stats);
    const caption = formatWrappedShareCaption(stats, persona, 'https://pickgo.live/');

    expect(caption).toContain('Minh Khôi');
    expect(caption).toContain(persona.title);
    expect(caption).toContain('24 trận chính thức');
    expect(caption).toContain('Huy Trần');
    expect(caption).toContain('https://pickgo.live/wrapped');
    expect(caption).not.toContain('live//wrapped');
    expect(caption).not.toMatch(FORBIDDEN_ENGLISH_RE);
  });

  it('formats encouraging caption for 0-data users', () => {
    const stats = makeStats();
    const persona = computeWrappedPersona(stats);
    const caption = formatWrappedShareCaption(stats, persona);
    expect(persona.key).toBe('rookie_2027');
    expect(caption).toContain('Tân Binh Sẵn Sàng 2027');
    expect(caption).toContain('https://pickgo.live/wrapped');
  });
});
