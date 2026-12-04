import { describe, expect, it } from 'vitest';
import {
  computeClubNameFontSize,
  computeNextMilestoneProgress,
  formatDominantHandVi,
  formatPlayerSerial,
  isChampionGoldUnlocked,
  resolveCollectibleCardTheme,
  resolveFormMomentumLabel,
  resolveSkillTierDisplay,
} from '../src/lib/player-card-collectible';

describe('player card collectible theme & Vietnamese formatters', () => {
  it('evolves card material palette dynamically across the 4 paddle tiers', () => {
    const bronze = resolveCollectibleCardTheme('classic', 'tier_1');
    const silver = resolveCollectibleCardTheme('classic', 'tier_2');
    const gold = resolveCollectibleCardTheme('classic', 'tier_3');
    const platinum = resolveCollectibleCardTheme('classic', 'tier_4');

    expect(bronze.bgStops).toEqual(['#1F120A', '#4A2614', '#24140B']);
    expect(bronze.hasSunburst).toBe(false);
    expect(bronze.hasHolographic).toBe(false);

    expect(silver.bgStops).toEqual(['#0F172A', '#334155', '#1E293B']);
    expect(silver.hasDiagonalSheen).toBe(true);
    expect(silver.hasHolographic).toBe(false);

    expect(gold.bgStops).toEqual(['#071D15', '#0F3D2E', '#165B43']);
    expect(gold.hasSunburst).toBe(true);
    expect(gold.hasGoldDust).toBe(true);
    expect(gold.hasHolographic).toBe(false);

    expect(platinum.bgStops).toEqual(['#05161A', '#0C353D', '#132A4A']);
    expect(platinum.hasSunburst).toBe(true);
    expect(platinum.hasHolographic).toBe(true);
  });

  it('provides minimal daylight and unlockable champion gold materials', () => {
    const minimal = resolveCollectibleCardTheme('minimal', 'tier_4');
    const champion = resolveCollectibleCardTheme('gold', 'tier_1');

    expect(minimal.isLight).toBe(true);
    expect(minimal.bgStops[0]).toBe('#F8F9FA');
    expect(champion.isChampionGold).toBe(true);
    expect(champion.hasSunburst).toBe(true);
  });

  it('unlocks Champion Gold only for gold podium, champion/MVP, or legendary+ honors', () => {
    expect(isChampionGoldUnlocked([], { gold: 0, silver: 2, bronze: 1 })).toBe(false);
    expect(
      isChampionGoldUnlocked([{ name: 'Tay Vợt Bền Bỉ', rarity: 'rare' }], {
        gold: 0,
        silver: 1,
        bronze: 0,
      }),
    ).toBe(false);

    expect(isChampionGoldUnlocked([], { gold: 1, silver: 0, bronze: 0 })).toBe(true);
    expect(
      isChampionGoldUnlocked([{ name: 'Cúp Vô Địch Nội Bộ', rarity: 'epic' }]),
    ).toBe(true);
    expect(isChampionGoldUnlocked([{ name: 'Huyền Thoại CLB', rarity: 'legendary' }])).toBe(
      true,
    );
    expect(isChampionGoldUnlocked([{ key: 'cup_club_gold', name: 'Cúp Vàng' }])).toBe(true);
  });

  it('formats Vietnamese identity & serial labels without raw English terms', () => {
    expect(formatDominantHandVi('left')).toBe('Tay trái');
    expect(formatDominantHandVi('right')).toBe('Tay phải');
    expect(formatDominantHandVi(null)).toBeNull();

    expect(formatPlayerSerial('550e8400-e29b-41d4-a716-44665544abcd')).toBe(
      '2026 • #PG-ABCD',
    );

    expect(resolveSkillTierDisplay('tier_1', null)).toEqual({
      tierCode: 'tier_1',
      tierLabel: 'Vợt Đồng',
    });
    expect(resolveSkillTierDisplay(null, 'Vợt Bạch Kim')).toEqual({
      tierCode: 'tier_4',
      tierLabel: 'Vợt Bạch Kim',
    });
    expect(resolveSkillTierDisplay(null, null).tierLabel).not.toMatch(/rookie/i);
  });

  it('computes milestone progress and recent form momentum accurately', () => {
    const rookie = computeNextMilestoneProgress(4, 0);
    expect(rookie.label).toBe('Còn 6 trận đạt Tay Vợt Bền Bỉ');
    expect(rookie.progressPct).toBe(40);

    expect(resolveFormMomentumLabel([])).toBe('🌱 Sẵn sàng ra sân');
    expect(resolveFormMomentumLabel(['L', 'W', 'W', 'W'])).toBe('🔥 Đang vào phom');
    expect(resolveFormMomentumLabel(['W', 'L', 'L', 'L'])).toBe('⚡ Ổn định');

    expect(computeClubNameFontSize('CLB Ngắn', 'canvas')).toBe(30);
    expect(
      computeClubNameFontSize('Câu Lạc Bộ Pickleball Hoàng Hôn Mở Rộng Thành Phố', 'canvas'),
    ).toBe(18);
  });
});
