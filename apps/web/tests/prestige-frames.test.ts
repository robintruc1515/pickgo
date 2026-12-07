import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  computeFrameProgress,
  getFrameCatalogMeta,
  getFrameRarityLabelVi,
  isCompactAvatarSize,
  isGlintFrameKey,
  isMythicHoloFrameKey,
  normalizePrestigeFrameKey,
  PRESTIGE_FRAME_CATALOG,
  resolvePrestigeFrameCandidates,
} from '../src/lib/prestige-frames';

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

describe('PickGo Prestige Avatar Frame Catalog & Helpers', () => {
  it('lists all 7 canonical frames in exact progression order with zero emojis', () => {
    expect(PRESTIGE_FRAME_CATALOG.map((f) => f.assetKey)).toEqual([
      'frame_default',
      'frame_uncommon_rising',
      'frame_rare_elite',
      'frame_epic_mvp',
      'frame_club_legend',
      'frame_legendary_champion',
      'frame_mythic_prestige',
    ]);

    for (const item of PRESTIGE_FRAME_CATALOG) {
      expect(EMOJI_REGEX.test(item.name)).toBe(false);
      expect(EMOJI_REGEX.test(item.description)).toBe(false);
      expect(EMOJI_REGEX.test(item.rarityLabel)).toBe(false);
      expect(EMOJI_REGEX.test(item.unlockRequirement)).toBe(false);
      expect(EMOJI_REGEX.test(item.shortHint)).toBe(false);
    }

    const showcaseSrc = readFileSync(
      resolve(__dirname, '../src/components/social/titles-and-frames-section.tsx'),
      'utf8',
    );
    expect(EMOJI_REGEX.test(showcaseSrc)).toBe(false);
  });

  it('enables glint only on top 4 tiers, mythic holo on mythic only, and compact mode for <=40px', () => {
    expect(isGlintFrameKey('frame_default')).toBe(false);
    expect(isGlintFrameKey('frame_uncommon_rising')).toBe(false);
    expect(isGlintFrameKey('frame_rare_elite')).toBe(false);
    expect(isGlintFrameKey('frame_epic_mvp')).toBe(true);
    expect(isGlintFrameKey('frame_club_legend')).toBe(true);
    expect(isGlintFrameKey('frame_legendary_champion')).toBe(true);
    expect(isGlintFrameKey('frame_mythic_prestige')).toBe(true);

    expect(isMythicHoloFrameKey('frame_legendary_champion')).toBe(false);
    expect(isMythicHoloFrameKey('frame_mythic_prestige')).toBe(true);

    expect(isCompactAvatarSize('xs')).toBe(true);
    expect(isCompactAvatarSize('sm')).toBe(true);
    expect(isCompactAvatarSize('md')).toBe(false);
    expect(isCompactAvatarSize('tile')).toBe(false);
    expect(isCompactAvatarSize('showcase')).toBe(false);
  });

  it('normalizes unknown keys/rarities and returns exact Vietnamese rarity labels', () => {
    expect(normalizePrestigeFrameKey('frame_common_pine')).toBe('frame_default');
    expect(normalizePrestigeFrameKey(null, 'mythic')).toBe('frame_mythic_prestige');
    expect(normalizePrestigeFrameKey(null, 'epic')).toBe('frame_epic_mvp');
    expect(getFrameCatalogMeta('frame_club_legend').name).toBe('Khiên Xanh Hoàng Kim CLB');

    expect(getFrameRarityLabelVi('uncommon')).toBe('Không phổ biến');
    expect(getFrameRarityLabelVi('rare')).toBe('Hiếm');
    expect(getFrameRarityLabelVi('epic')).toBe('Sử thi');
    expect(getFrameRarityLabelVi('legendary')).toBe('Huyền thoại');
    expect(getFrameRarityLabelVi('mythic')).toBe('Thần thoại');
  });

  it('prioritizes .png/.webp raster frame URLs and returns empty array for SVG/default', () => {
    expect(
      resolvePrestigeFrameCandidates({
        key: 'frame_default',
        asset_url: '/prestige/frame_default.png',
      }),
    ).toEqual([]);

    expect(
      resolvePrestigeFrameCandidates({
        key: 'frame_rare_elite',
        asset_url: '/prestige/v1/frames/frame_rare_elite.svg',
      }),
    ).toEqual([]);

    expect(
      resolvePrestigeFrameCandidates({
        key: 'frame_legendary_champion',
        asset_url: '/prestige/frame_legendary_champion.png',
      }),
    ).toEqual(['/prestige/frame_legendary_champion.png']);
  });

  it('computes frame progress clamped within 0..100%', () => {
    const partial = computeFrameProgress('frame_rare_elite', {
      matchesPlayed: 25,
      matchesWon: 12,
      championCount: 0,
      clubLegendCount: 0,
      isOwned: false,
    });
    expect(partial.current).toBe(25);
    expect(partial.target).toBe(50);
    expect(partial.pct).toBe(50);

    const owned = computeFrameProgress('frame_mythic_prestige', {
      matchesPlayed: 0,
      matchesWon: 0,
      championCount: 0,
      clubLegendCount: 0,
      isOwned: true,
    });
    expect(owned.pct).toBe(100);
  });
});
