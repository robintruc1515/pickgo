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
  normalizeRareCardProgressItem,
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

  it('supports alternative unlock paths (undefeated RR season, back_to_back, 20 total sessions, Hall of Fame)', () => {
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
    expect(map.get('streak_5')).toBe(true);
    expect(map.get('streak_10')).toBe(true);
    expect(map.get('early_bird_10')).toBe(true);
    expect(map.get('mythic_immortal')).toBe(true);

    const b2bUnlocked = evaluateRareCardUnlocks({
      bestStreak: 3,
      matchesCount: 12,
      winsCount: 9,
      clutchWins: 0,
      morningAttendance: 1,
      totalAttendance: 5,
      championsCount: 1,
      hasBackToBackTitle: true,
    });
    const b2bMap = new Map(b2bUnlocked.map((c) => [c.card_key, c.is_unlocked]));
    expect(b2bMap.get('streak_5')).toBe(false);
    expect(b2bMap.get('streak_10')).toBe(true);
    expect(b2bMap.get('early_bird_10')).toBe(false);
  });

  it('normalizes server RPC card progress items with progress_pct and newly_unlocked', () => {
    const parsed = normalizeRareCardProgressItem({
      card_key: 'matches_100',
      unlocked: false,
      current_value: 46,
      target_value: 100,
      progress_pct: 46,
      newly_unlocked: false,
      progress_label: 'Hoàn thành 46/100 trận giải đấu chính thức',
      club_rarity_pct: 8.5,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.is_unlocked).toBe(false);
    expect(parsed?.current_value).toBe(46);
    expect(parsed?.target_value).toBe(100);
    expect(parsed?.progress_pct).toBe(46);
    expect(parsed?.club_rarity_pct).toBe(8.5);
  });

  it('defines 9 distinct Vietnamese FIFA collectible card specs with normalized legacy keys', () => {
    expect(CARD_COLLECTION_ORDER).toHaveLength(9);
    expect(normalizeCardCollectionKey('classic')).toBe('tier_auto');
    expect(normalizeCardCollectionKey('gold')).toBe('tier_auto');
    expect(normalizeCardCollectionKey('minimal')).toBe('snow_minimal');
    expect(normalizeCardCollectionKey('streak_5')).toBe('streak_5');
    expect(normalizeCardCollectionKey(null)).toBe('tier_auto');

    expect(CARD_THEME_METADATA.streak_5.title).toBe('Ngọn Lửa Bất Bại');
    expect(CARD_THEME_METADATA.streak_10.title).toBe('Lôi Đình Toàn Thắng');
    expect(CARD_THEME_METADATA.matches_100.title).toBe('Chiến Binh Bách Chiến');
    expect(CARD_THEME_METADATA.wins_100.title).toBe('Bách Thắng Hoàng Kim');
    expect(CARD_THEME_METADATA.clutch_10.title).toBe('Trái Tim Băng Giá');
    expect(CARD_THEME_METADATA.early_bird_10.title).toBe('Bình Minh Gáy Sớm');
    expect(CARD_THEME_METADATA.mythic_immortal.title).toBe('Huyền Thoại Bất Tử');

    for (const key of CARD_COLLECTION_ORDER) {
      const meta = CARD_THEME_METADATA[key];
      const spec = resolveCardVisualSpec(key, 'tier_3');
      expect(meta.title.length).toBeGreaterThan(3);
      expect(meta.rarityLabel).not.toMatch(/Rookie V|Lv\.1|right •/i);
      expect(spec.bgStops).toHaveLength(3);
    }

    expect(resolveCardVisualSpec('matches_100', 'tier_1').watermarkText).toBe('100');
    expect(resolveCardVisualSpec('mythic_immortal', 'tier_4').isMythic).toBe(true);
    expect(formatClubRarityLabel(6.7)).toBe('Chỉ 6,7% thành viên CLB sở hữu');
    expect(formatClubRarityLabel(0)).toBe('Chưa thành viên CLB nào sở hữu — Hãy là người đầu tiên!');
  });
});
