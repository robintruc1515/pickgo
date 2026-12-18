import { describe, expect, it } from 'vitest';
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
});
