import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FESTIVE_SNOW_PARTICLES,
  MOBILE_MAX_SNOW_PARTICLES,
  isCleanScoreboardRoute,
} from '../festive-snowfall';
import { HEADER_SNOW_STORAGE_KEY } from '../../layout/header-snowfall';

const WEB_SRC = path.resolve(__dirname, '../../../');

function readWebFile(relPath: string): string {
  return fs.readFileSync(path.join(WEB_SRC, relPath), 'utf8');
}

describe('Festive Christmas Edition — Snowfall, Fairy Lights, Santa Logo & Clean Scoreboards', () => {
  it('configures 18–24 lightweight multi-layer snow particles within 3px–8px and opacity 0.35–0.75 (capped <= 12 on mobile)', () => {
    expect(FESTIVE_SNOW_PARTICLES.length).toBeGreaterThanOrEqual(18);
    expect(FESTIVE_SNOW_PARTICLES.length).toBeLessThanOrEqual(24);
    expect(MOBILE_MAX_SNOW_PARTICLES).toBeLessThanOrEqual(12);

    for (const p of FESTIVE_SNOW_PARTICLES) {
      expect(p.size).toBeGreaterThanOrEqual(3);
      expect(p.size).toBeLessThanOrEqual(8);
      expect(p.opacity).toBeGreaterThanOrEqual(0.35);
      expect(p.opacity).toBeLessThanOrEqual(0.75);
    }
  });

  it('disables full-screen snowfall on live outdoor scoreboards and referee courts while enabling main tabs', () => {
    expect(isCleanScoreboardRoute('/live/gay-som-season-9')).toBe(true);
    expect(isCleanScoreboardRoute('/referee/match-123')).toBe(true);
    expect(isCleanScoreboardRoute('/clubs/club-1/live/session-9')).toBe(true);

    expect(isCleanScoreboardRoute('/feed')).toBe(false);
    expect(isCleanScoreboardRoute('/tournaments')).toBe(false);
    expect(isCleanScoreboardRoute('/clubs')).toBe(false);
    expect(isCleanScoreboardRoute('/notifications')).toBe(false);
    expect(isCleanScoreboardRoute('/profile')).toBe(false);
    expect(isCleanScoreboardRoute('/login')).toBe(false);
  });

  it('respects data-snow="off" toggle and prefers-reduced-motion: reduce in globals.css', () => {
    expect(HEADER_SNOW_STORAGE_KEY).toBe('pickgo_header_snow');
    const css = readWebFile('app/globals.css');
    expect(css).toContain("html[data-snow='off'] .festive-snow-layer");
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('.festive-snowflake');
    expect(css).toContain('.fairy-bulb-a');
  });

  it('wires Santa hat wordmark, fairy lights, greeting strip, festive bottom nav, and unviewed story gradient ring', () => {
    const topBar = readWebFile('components/layout/facebook-top-bar.tsx');
    const sidebar = readWebFile('components/layout/sidebar.tsx');
    const loginPage = readWebFile('app/(auth)/login/page.tsx');
    const bottomNav = readWebFile('components/layout/zalo-bottom-nav.tsx');
    const storiesBar = readWebFile('components/social/stories-bar.tsx');
    const unifiedFeed = readWebFile('components/social/unified-feed-client.tsx');
    const profileActions = readWebFile('components/profile/profile-header-actions.tsx');
    const livePortal = readWebFile('components/live/live-portal-client.tsx');

    expect(topBar).toContain('PickGoSantaWordmark');
    expect(sidebar).toContain('PickGoSantaWordmark');
    expect(loginPage).toContain('PickGoSantaWordmark');
    expect(loginPage).toContain('FestiveSnowfall');

    expect(bottomNav).toContain('border-[#C9A227]/35');
    expect(bottomNav).toContain('bottom-nav-active-gold-dot');

    expect(storiesBar).toContain('from-[#C81E3A] via-[#C9A227] to-[#0F3D2E]');
    expect(unifiedFeed).toContain('FestiveGreetingStrip');
    expect(profileActions).toContain('Hiệu ứng tuyết rơi Giáng sinh');

    // Operational live scoreboards keep animated fairy lights & snowfall disabled for 60fps mobile Safari
    expect(livePortal).not.toContain('<ChristmasFairyLights');
  });
});
