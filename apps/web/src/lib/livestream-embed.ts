export type LivestreamPlatform = 'youtube' | 'facebook' | 'custom';
export type OverlayPosition = 'bl' | 'tl' | 'br' | 'tr';

export function resolveOverlayPosition(raw?: string | null): OverlayPosition {
  if (raw === 'tl' || raw === 'tr' || raw === 'br' || raw === 'bl') {
    return raw;
  }
  return 'bl';
}

export function resolveOverlayScale(raw?: string | number | null): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return 1;
  return Math.min(1.5, Math.max(0.7, Number(num.toFixed(2))));
}

export interface LivestreamEmbedResult {
  valid: boolean;
  platform: LivestreamPlatform;
  originalUrl: string;
  embedUrl: string | null;
  externalOnly: boolean;
  platformLabel: string;
}

const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;

/**
 * Extract a clean YouTube video ID from standard watch, youtu.be, live, embed, or shorts URLs.
 */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
      return YOUTUBE_ID_PATTERN.test(seg) ? seg : null;
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments[0] === 'watch' || segments.length === 0) {
        const v = parsed.searchParams.get('v') ?? '';
        return YOUTUBE_ID_PATTERN.test(v) ? v : null;
      }
      if (['live', 'embed', 'shorts', 'v'].includes(segments[0] ?? '') && segments[1]) {
        return YOUTUBE_ID_PATTERN.test(segments[1]) ? segments[1] : null;
      }
      const vFallback = parsed.searchParams.get('v') ?? '';
      return YOUTUBE_ID_PATTERN.test(vFallback) ? vFallback : null;
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Detect platform ('youtube' | 'facebook' | 'custom') from an HTTP(S) livestream URL.
 */
export function detectLivestreamPlatform(rawUrl: string): LivestreamPlatform {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (
      host === 'youtu.be' ||
      host === 'youtube.com' ||
      host.endsWith('.youtube.com')
    ) {
      return 'youtube';
    }
    if (
      host === 'fb.watch' ||
      host === 'facebook.com' ||
      host.endsWith('.facebook.com')
    ) {
      return 'facebook';
    }
  } catch {
    // fallback handled below
  }
  return 'custom';
}

/**
 * Normalize a livestream URL into an embeddable YouTube/Facebook iframe URL or external-only fallback.
 */
export function parseLivestreamEmbed(rawUrl: string | null | undefined): LivestreamEmbedResult {
  const cleaned = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!cleaned) {
    return {
      valid: false,
      platform: 'custom',
      originalUrl: '',
      embedUrl: null,
      externalOnly: true,
      platformLabel: 'Livestream',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return {
      valid: false,
      platform: 'custom',
      originalUrl: cleaned,
      embedUrl: null,
      externalOnly: true,
      platformLabel: 'Livestream',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      platform: 'custom',
      originalUrl: cleaned,
      embedUrl: null,
      externalOnly: true,
      platformLabel: 'Livestream',
    };
  }

  const platform = detectLivestreamPlatform(cleaned);

  if (platform === 'youtube') {
    const videoId = extractYouTubeVideoId(cleaned);
    if (videoId) {
      return {
        valid: true,
        platform: 'youtube',
        originalUrl: cleaned,
        embedUrl: `https://www.youtube.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0`,
        externalOnly: false,
        platformLabel: 'YouTube Live',
      };
    }
    return {
      valid: true,
      platform: 'youtube',
      originalUrl: cleaned,
      embedUrl: null,
      externalOnly: true,
      platformLabel: 'YouTube Live',
    };
  }

  if (platform === 'facebook') {
    return {
      valid: true,
      platform: 'facebook',
      originalUrl: cleaned,
      embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(cleaned)}&show_text=false&autoplay=true`,
      externalOnly: false,
      platformLabel: 'Facebook Live',
    };
  }

  return {
    valid: true,
    platform: 'custom',
    originalUrl: cleaned,
    embedUrl: null,
    externalOnly: true,
    platformLabel: 'Livestream',
  };
}
