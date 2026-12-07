import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isFullBleedMobileRoute } from '../src/components/layout/mobile-route-shell';

const MANIFEST_PATH = resolve(__dirname, '../public/manifest.json');
const ROOT_LAYOUT_PATH = resolve(__dirname, '../src/app/layout.tsx');

describe('Edge-to-Edge Full-Bleed Mobile PWA Configuration', () => {
  it('configures manifest.json with standalone + minimal-ui override and Nordic Pine theme color', () => {
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as {
      display: string;
      display_override: string[];
      background_color: string;
      theme_color: string;
    };

    expect(manifest.display).toBe('standalone');
    expect(manifest.display_override).toEqual(['standalone', 'minimal-ui']);
    expect(manifest.background_color).toBe('#FFFFFF');
    expect(manifest.theme_color).toBe('#0F3D2E');
  });

  it('enables viewportFit cover and 100dvh body in RootLayout', () => {
    const layoutSrc = readFileSync(ROOT_LAYOUT_PATH, 'utf8');
    expect(layoutSrc).toContain("viewportFit: 'cover'");
    expect(layoutSrc).toContain("statusBarStyle: 'default'");
    expect(layoutSrc).toContain('min-h-[100dvh]');
  });

  it('classifies primary mobile hubs/details as full-bleed while keeping form routes padded', () => {
    expect(isFullBleedMobileRoute('/feed')).toBe(true);
    expect(isFullBleedMobileRoute('/clubs')).toBe(true);
    expect(isFullBleedMobileRoute('/clubs/gay-som')).toBe(true);
    expect(isFullBleedMobileRoute('/clubs/gay-som/feed')).toBe(true);
    expect(isFullBleedMobileRoute('/clubs/gay-som/chat')).toBe(true);
    expect(isFullBleedMobileRoute('/tournaments')).toBe(true);
    expect(isFullBleedMobileRoute('/tournaments/tour-123')).toBe(true);
    expect(isFullBleedMobileRoute('/notifications')).toBe(true);
    expect(isFullBleedMobileRoute('/profile')).toBe(true);
    expect(isFullBleedMobileRoute('/members/user-1')).toBe(true);
    expect(isFullBleedMobileRoute('/chat/dm')).toBe(true);

    // Secondary creation/admin forms retain mobile side padding
    expect(isFullBleedMobileRoute('/clubs/new')).toBe(false);
    expect(isFullBleedMobileRoute('/tournaments/new')).toBe(false);
    expect(isFullBleedMobileRoute('/clubs/gay-som/settings')).toBe(false);
    expect(isFullBleedMobileRoute('/admin')).toBe(false);
  });
});
