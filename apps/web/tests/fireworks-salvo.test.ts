import { describe, expect, it } from 'vitest';
import {
  getFireworkSalvoConfig,
  NORDIC_FIREWORKS_COLORS,
} from '../src/lib/honor-reveal-logic';

describe('Fireworks salvo choreography by rarity and reduced motion', () => {
  it('uses the Nordic Sporty Christmas color palette', () => {
    expect(NORDIC_FIREWORKS_COLORS).toContain('#C9A227');
    expect(NORDIC_FIREWORKS_COLORS).toContain('#FDE047');
    expect(NORDIC_FIREWORKS_COLORS).toContain('#C81E3A');
    expect(NORDIC_FIREWORKS_COLORS).toContain('#FFFFFF');
    expect(NORDIC_FIREWORKS_COLORS).toContain('#34D399');
  });

  it('gives common/uncommon 1 gentle salvo without confetti or replay pill', () => {
    for (const rarity of ['common', 'uncommon']) {
      const cfg = getFireworkSalvoConfig(rarity, 'title_award', false);
      expect(cfg.tier).toBe('subtle');
      expect(cfg.salvos).toBe(1);
      expect(cfg.enableConfetti).toBe(false);
      expect(cfg.enableGoldenRain).toBe(false);
      expect(cfg.showReplayFireworksButton).toBe(false);
      expect(cfg.allowTapToFire).toBe(true);
    }
  });

  it('gives rare/epic 2 vivid salvos with metallic confetti', () => {
    for (const rarity of ['rare', 'epic']) {
      const cfg = getFireworkSalvoConfig(rarity, 'title_award', false);
      expect(cfg.tier).toBe('vivid');
      expect(cfg.salvos).toBe(2);
      expect(cfg.enableConfetti).toBe(true);
      expect(cfg.enableGoldenRain).toBe(false);
      expect(cfg.showReplayFireworksButton).toBe(false);
    }
  });

  it('gives legendary/mythic and rare_card_unlock 3 rapid salvos, golden rain & replay trigger', () => {
    const cases: Array<[string, 'title_award' | 'club_award_grant' | 'rare_card_unlock']> = [
      ['legendary', 'title_award'],
      ['mythic', 'club_award_grant'],
      ['common', 'rare_card_unlock'],
    ];
    for (const [rarity, kind] of cases) {
      const cfg = getFireworkSalvoConfig(rarity, kind, false);
      expect(cfg.tier).toBe('grand');
      expect(cfg.salvos).toBe(3);
      expect(cfg.enableConfetti).toBe(true);
      expect(cfg.enableGoldenRain).toBe(true);
      expect(cfg.showReplayFireworksButton).toBe(true);
    }
  });

  it('disables fireworks, rain, and tap-to-fire cleanly when reducedMotion is enabled', () => {
    const cfg = getFireworkSalvoConfig('mythic', 'rare_card_unlock', true);
    expect(cfg.salvos).toBe(0);
    expect(cfg.sparksPerBurst).toBe(0);
    expect(cfg.enableConfetti).toBe(false);
    expect(cfg.enableGoldenRain).toBe(false);
    expect(cfg.showReplayFireworksButton).toBe(false);
    expect(cfg.allowTapToFire).toBe(false);
  });
});
