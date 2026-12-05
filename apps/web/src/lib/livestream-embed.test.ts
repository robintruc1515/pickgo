import { describe, expect, it } from 'vitest';
import {
  detectLivestreamPlatform,
  extractYouTubeVideoId,
  parseLivestreamEmbed,
} from './livestream-embed';

describe('livestream-embed', () => {
  it('parses youtube.com/watch?v=ID to mobile-ready autoplay embed URL', () => {
    const res = parseLivestreamEmbed('https://www.youtube.com/watch?v=jfKfPfyJRdk&t=12s');
    expect(res).toEqual({
      valid: true,
      platform: 'youtube',
      originalUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk&t=12s',
      embedUrl: 'https://www.youtube.com/embed/jfKfPfyJRdk?autoplay=1&playsinline=1&rel=0',
      externalOnly: false,
      platformLabel: 'YouTube Live',
    });
  });

  it('parses youtu.be/ID and youtube.com/live/ID and shorts URLs', () => {
    expect(parseLivestreamEmbed('https://youtu.be/dQw4w9WgXcQ?si=abc').embedUrl).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1&rel=0',
    );
    expect(parseLivestreamEmbed('https://www.youtube.com/live/abcDEF12345?feature=share').embedUrl).toBe(
      'https://www.youtube.com/embed/abcDEF12345?autoplay=1&playsinline=1&rel=0',
    );
    expect(parseLivestreamEmbed('https://m.youtube.com/shorts/xyz98765432').embedUrl).toBe(
      'https://www.youtube.com/embed/xyz98765432?autoplay=1&playsinline=1&rel=0',
    );
    expect(extractYouTubeVideoId('https://www.youtube.com/embed/abcDEF12345')).toBe('abcDEF12345');
  });

  it('parses Facebook Live videos and fb.watch URLs', () => {
    const fbVideo = parseLivestreamEmbed('https://www.facebook.com/pickgo/videos/123456789012345');
    expect(fbVideo.valid).toBe(true);
    expect(fbVideo.platform).toBe('facebook');
    expect(fbVideo.externalOnly).toBe(false);
    expect(fbVideo.platformLabel).toBe('Facebook Live');
    expect(fbVideo.embedUrl).toBe(
      'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fpickgo%2Fvideos%2F123456789012345&show_text=false&autoplay=true',
    );

    const fbWatch = parseLivestreamEmbed('https://fb.watch/xYz123AbC/');
    expect(fbWatch.valid).toBe(true);
    expect(fbWatch.platform).toBe('facebook');
    expect(fbWatch.externalOnly).toBe(false);
  });

  it('marks custom URLs as externalOnly while remaining valid', () => {
    const res = parseLivestreamEmbed('https://live.example.com/court-1');
    expect(res).toEqual({
      valid: true,
      platform: 'custom',
      originalUrl: 'https://live.example.com/court-1',
      embedUrl: null,
      externalOnly: true,
      platformLabel: 'Livestream',
    });
  });

  it('rejects empty, malformed, and non-http(s) protocols', () => {
    expect(parseLivestreamEmbed('')).toMatchObject({ valid: false, embedUrl: null, externalOnly: true });
    expect(parseLivestreamEmbed('   ')).toMatchObject({ valid: false, embedUrl: null });
    expect(parseLivestreamEmbed('javascript:alert(1)')).toMatchObject({ valid: false, embedUrl: null });
    expect(parseLivestreamEmbed('not-a-url')).toMatchObject({ valid: false, embedUrl: null });
  });

  it('detects platform accurately', () => {
    expect(detectLivestreamPlatform('https://youtu.be/abc123')).toBe('youtube');
    expect(detectLivestreamPlatform('https://m.facebook.com/watch/?v=123')).toBe('facebook');
    expect(detectLivestreamPlatform('https://twitch.tv/pickgo')).toBe('custom');
  });
});
