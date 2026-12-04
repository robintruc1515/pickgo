import { describe, expect, it } from 'vitest';
import {
  CARD_COLLECTION_ORDER,
  CARD_THEME_METADATA,
  RARE_CARD_KEYS,
  computeBestWinStreak,
  evaluateRareCardUnlocks,
  formatClubRarityLabel,
  isClutchWin,
  normalizeCardCollectionKey,
  resolveCardVisualSpec,
} from '../src/lib/player-card/rare-card-themes';

describe('rare-card-themes pure logic & metadata', () => {
  it('computes longest consecutive win streak chronologically', () => {
    expect(computeBestWinStreak([])).toBe(0);
    expect(
      computeBestWinStreak([
        { isWin: true },
        { isWin: true },
        { isWin: false },
        { isWin: true },
        { isWin: true },
        { isWin: true },
        { isWin: true },
        { isWin: true },
        { isWin: false },
        { isWin: true },
      ]),
    ).toBe(5);
  });

  it('detects clutch wins strictly by 1-2 point margin in deciding final set', () => {
    expect(isClutchWin([], true)).toBe(false);
    expect(isClutchWin([{ myScore: 11, oppScore: 9 }], true)).toBe(true);
    expect(isClutchWin([{ myScore: 11, oppScore: 10 }], true)).toBe(true);
    expect(isClutchWin([{ myScore: 15, oppScore: 13 }], true)).toBe(true);
    // Win by 3 points is NOT clutch
    expect(isClutchWin([{ myScore: 11, oppScore: 8 }], true)).toBe(false);
    // Losing a close set does NOT count
    expect(isClutchWin([{ myScore: 9, oppScore: 11 }], false)).toBe(false);
    // BO3 match: Set 1 11-4, Set 2 8-11, Deciding Set 3 12-10 -> clutch win
    expect(
      isClutchWin(
        [
          { myScore: 11, oppScore: 4 },
          { myScore: 8, oppScore: 11 },
          { myScore: 12, oppScore: 10 },
        ],
        true,
      ),
    ).toBe(true);
  });

  it('evaluates all 7 rare card unlock thresholds accurately', () => {
    const lockedAll = evaluateRareCardUnlocks({
      bestStreak: 4,
      matchesCount: 99,
      winsCount: 99,
      clutchWins: 9,
      morningAttendance: 9,
      totalAttendance: 19,
      championsCount: 2,
    });
    expect(lockedAll.every((c) => !c.is_unlocked)).toBe(true);

    const unlockedAll = evaluateRareCardUnlocks({
      bestStreak: 10,
      matchesCount: 100,
      winsCount: 100,
      clutchWins: 10,
      morningAttendance: 10,
      totalAttendance: 10,
      championsCount: 3,
    });
    expect(unlockedAll.map((c) => c.card_key)).toEqual([...RARE_CARD_KEYS]);
    expect(unlockedAll.every((c) => c.is_unlocked)).toBe(true);
  });

  it('supports alternative unlock paths (undefeated RR season, 20 total sessions, Hall of Fame)', () => {
    const altUnlocked = evaluateRareCardUnlocks({
      bestStreak: 4,
      matchesCount: 12,
      winsCount: 10,
      clutchWins: 2,
      morningAttendance: 0,
      totalAttendance: 20,
      championsCount: 1,
      undefeatedSeason: true,
      hasHallOfFame: true,
    });
    const map = new Map(altUnlocked.map((c) => [c.card_key, c.is_unlocked]));
    expect(map.get('streak_5')).toBe(false);
    expect(map.get('streak_10')).toBe(true);
    expect(map.get('early_bird_10')).toBe(true);
    expect(map.get('mythic_immortal')).toBe(true);
  });

  it('defines 9 distinct Vietnamese collectible card specs with normalized legacy keys', () => {
    expect(CARD_COLLECTION_ORDER).toHaveLength(9);
    expect(normalizeCardCollectionKey('classic')).toBe('tier_auto');
    expect(normalizeCardCollectionKey('gold')).toBe('tier_auto');
    expect(normalizeCardCollectionKey('minimal')).toBe('snow_minimal');
    expect(normalizeCardCollectionKey('streak_5')).toBe('streak_5');
    expect(normalizeCardCollectionKey(null)).toBe('tier_auto');

    for (const key of CARD_COLLECTION_ORDER) {
      const meta = CARD_THEME_METADATA[key];
      const spec = resolveCardVisualSpec(key, 'tier_3');
      expect(meta.title.length).toBeGreaterThan(3);
      expect(meta.rarityLabel).not.toMatch(/Rookie V|Lv\.1/i);
      expect(spec.bgStops).toHaveLength(3);
    }

    expect(resolveCardVisualSpec('matches_100', 'tier_1').watermarkText).toBe('100');
    expect(resolveCardVisualSpec('mythic_immortal', 'tier_4').isMythic).toBe(true);
    expect(formatClubRarityLabel(6.7)).toBe('Chỉ 6,7% thành viên CLB sở hữu');
    expect(formatClubRarityLabel(0)).toBe('Chưa thành viên CLB nào sở hữu — Hãy là người đầu tiên!');
  });
});
