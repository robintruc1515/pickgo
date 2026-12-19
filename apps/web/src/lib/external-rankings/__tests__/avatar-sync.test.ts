import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  doesTitleOrTextMatchPlayer,
  generateSearchNameVariants,
  isLikelyJunkImageUrl,
} from '../avatar-discovery';
import {
  extractOgImageFromHtml,
  isSafeExternalImageUrl,
  slugifyProPlayerKey,
} from '../avatar-sync';

describe('external-rankings avatar-sync helpers', () => {
  it('validates safe public HTTPS image URLs and blocks SSRF/private targets', () => {
    expect(isSafeExternalImageUrl('https://cdn.ppatour.com/players/ben-johns.webp')).toBe(true);
    expect(isSafeExternalImageUrl('https://example.com/photo.jpg?w=512')).toBe(true);

    // Block non-HTTPS, localhost, private IPv4/IPv6, metadata IPs, credentials, custom ports
    expect(isSafeExternalImageUrl('http://cdn.ppatour.com/a.jpg')).toBe(false);
    expect(isSafeExternalImageUrl('https://localhost/a.jpg')).toBe(false);
    expect(isSafeExternalImageUrl('https://127.0.0.1/a.jpg')).toBe(false);
    expect(isSafeExternalImageUrl('https://10.0.0.5/a.jpg')).toBe(false);
    expect(isSafeExternalImageUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeExternalImageUrl('https://192.168.1.10/a.jpg')).toBe(false);
    expect(isSafeExternalImageUrl('https://172.16.0.1/a.jpg')).toBe(false);
    expect(isSafeExternalImageUrl('https://[::1]/a.jpg')).toBe(false);
    expect(isSafeExternalImageUrl('https://user:pass@cdn.example.com/a.jpg')).toBe(false);
    expect(isSafeExternalImageUrl('https://cdn.example.com:8443/a.jpg')).toBe(false);
  });

  it('extracts og:image, JSON headshot, or portrait img URL from profile HTML', () => {
    const htmlOg = `
      <html><head>
        <meta property="og:image" content="/assets/players/ben-johns-headshot.jpg" />
      </head></html>
    `;
    expect(extractOgImageFromHtml(htmlOg, 'https://www.ppatour.com/player/ben-johns')).toBe(
      'https://www.ppatour.com/assets/players/ben-johns-headshot.jpg',
    );

    const htmlJson = `<script>window.__DATA__={"headshot":"https:\\/\\/media.ppatour.com\\/p\\/alw.webp"}</script>`;
    expect(extractOgImageFromHtml(htmlJson, 'https://www.ppatour.com/player/alw')).toBe(
      'https://media.ppatour.com/p/alw.webp',
    );

    const htmlImg = `<div><img class="site-logo" src="/logo.png"/><img class="player-portrait" src="https://cdn.dupr.com/avatars/phuc.jpg"/></div>`;
    expect(extractOgImageFromHtml(htmlImg, 'https://dupr.com/player/1')).toBe(
      'https://cdn.dupr.com/avatars/phuc.jpg',
    );
  });

  it('slugifies normalized player names deterministically', () => {
    expect(slugifyProPlayerKey('truong vinh hien')).toBe('truong-vinh-hien');
    expect(slugifyProPlayerKey('  Ben   Johns! ')).toBe('ben-johns');
    expect(slugifyProPlayerKey('', 'abc-123')).toBe('abc-123');
  });

  it('rejects generic fallback OG images, flags, favicons, and gifs', () => {
    expect(isLikelyJunkImageUrl('https://www.ppatour.com/opengraph-image?71ed8365fafbc871')).toBe(true);
    expect(isLikelyJunkImageUrl('https://www.ppatour-asia.com/wp-content/uploads/2026/10/PPA-Asia-photo.png')).toBe(true);
    expect(isLikelyJunkImageUrl('https://www.ppatour-asia.com/wp-content/uploads/2025/08/Flag_of_Vietnam.svg')).toBe(true);
    expect(isLikelyJunkImageUrl('https://cdn.example.com/favicon.png')).toBe(true);
    expect(isLikelyJunkImageUrl('https://cdn.example.com/anim.gif')).toBe(true);
    expect(isLikelyJunkImageUrl('https://127.0.0.1/photo.jpg')).toBe(true);
    expect(isLikelyJunkImageUrl('https://www.ppatour.com/ppa/pros/ben-johns.jpg')).toBe(false);
    expect(isLikelyJunkImageUrl('https://cdn.example.com/players/ly-hoang-nam.webp')).toBe(false);

    const genericOgHtml = `<meta property="og:image" content="https://www.ppatour-asia.com/wp-content/uploads/2026/10/PPA-Asia-photo.png" />`;
    expect(extractOgImageFromHtml(genericOgHtml, 'https://www.ppatour-asia.com/athlete/phuc-huynh-2/')).toBeNull();
  });

  it('matches player names accurately with Vietnamese aliases and rejects homonyms', () => {
    expect(doesTitleOrTextMatchPlayer('Hoang Nam Ly', 'Lý Hoàng Nam', ['ly hoang nam'])).toBe(true);
    expect(
      doesTitleOrTextMatchPlayer('Phuc Huynh — PPA Tour Profile', 'Huỳnh Thiên Phúc', ['phuc huynh']),
    ).toBe(true);
    expect(doesTitleOrTextMatchPlayer('Tyra Banks', 'Hurricane Tyra Black', [])).toBe(false);
    expect(doesTitleOrTextMatchPlayer('Hurricane Tyra Black', 'Hurricane Tyra Black', [])).toBe(true);
  });

  it('generates Western reversed search variants for Vietnamese player names', () => {
    const variants = generateSearchNameVariants('Lý Hoàng Nam', ['ly hoang nam'], 'VN');
    expect(variants).toContain('Lý Hoàng Nam');
    expect(variants).toContain('ly hoang nam');
    expect(variants).toContain('hoang nam ly');
    expect(variants).toContain('nam ly');
  });

  it('exposes 1-tap auto discovery and 1-click cycle controls in admin avatars panel', () => {
    const panelPath = resolve(
      __dirname,
      '../../../components/admin/admin-pro-player-avatars-panel.tsx',
    );
    const source = readFileSync(panelPath, 'utf8');
    expect(source).toContain('🤖 Tự động tìm & tải ảnh toàn bộ');
    expect(source).toContain('🔄 Đổi ảnh khác');
    expect(source).toContain('/api/admin/rankings/avatars/cycle');
  });
});
