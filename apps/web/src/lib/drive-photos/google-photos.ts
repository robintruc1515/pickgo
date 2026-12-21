import { isSafeGoogleMediaUrl, parseGoogleDriveFolderId } from './drive-url';

export type ExternalAlbumSource =
  | { provider: 'google_drive'; folderId: string; normalizedUrl: string }
  | { provider: 'google_photos'; normalizedUrl: string };

export interface ScannedGooglePhoto {
  photoId: string;
  driveFileId: string; // Prefixed with `gphoto:` to stay collision-free with Drive IDs
  thumbnailHint: string;
  originalUrl: string;
  downloadUrl: string;
  width: number | null;
  height: number | null;
  takenAt: string | null;
}

export interface GooglePhotosScanResult {
  finalShareUrl: string;
  files: ScannedGooglePhoto[];
  truncated: boolean;
}

const ALLOWED_SHORTLINK_HOSTS = new Set(['photos.app.goo.gl', 'photos.google.com']);
const PW_URL_PREFIX = 'https://lh3.googleusercontent.com/pw/';
const PHOTO_ID_REGEX = /^[A-Za-z0-9_-]{12,160}$/;
const MAX_REDIRECT_HOPS = 5;
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const RESOLVER_UA = 'PickGoPhotoSync/1.0';

/**
 * Automatically detects whether a pasted URL is a Google Drive folder
 * or a Google Photos shared album (`photos.app.goo.gl` / `photos.google.com/share/...`).
 */
export function detectExternalAlbumSource(
  rawInput: string | null | undefined,
): ExternalAlbumSource | null {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) return null;

  const driveFolderId = parseGoogleDriveFolderId(trimmed);
  if (driveFolderId) {
    const normalizedUrl = trimmed.startsWith('http')
      ? trimmed
      : `https://drive.google.com/drive/folders/${driveFolderId}`;
    return {
      provider: 'google_drive',
      folderId: driveFolderId,
      normalizedUrl,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  if (host === 'photos.app.goo.gl') {
    const code = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (/^[A-Za-z0-9_-]{6,64}$/.test(code)) {
      return {
        provider: 'google_photos',
        normalizedUrl: `https://photos.app.goo.gl/${code}`,
      };
    }
    return null;
  }

  if (host === 'photos.google.com') {
    if (/^\/share\/[A-Za-z0-9_-]{10,}/.test(parsed.pathname)) {
      return {
        provider: 'google_photos',
        normalizedUrl: parsed.toString(),
      };
    }
    return null;
  }

  return null;
}

function isAllowedGooglePhotosHost(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    return ALLOWED_SHORTLINK_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function extractSharePathAndKey(finalShareUrl: string): {
  sharePath: string | null;
  keyQuery: string;
} {
  try {
    const u = new URL(finalShareUrl);
    const match = u.pathname.match(/^\/share\/([A-Za-z0-9_-]+)/);
    const keyParam = u.searchParams.get('key');
    return {
      sharePath: match ? match[1]! : null,
      keyQuery: keyParam ? `?key=${encodeURIComponent(keyParam)}` : '',
    };
  } catch {
    return { sharePath: null, keyQuery: '' };
  }
}

function parseTimestampMs(raw: unknown): string | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const minMs = Date.UTC(2000, 0, 1);
  const maxMs = Date.UTC(2100, 0, 1);
  if (raw < minMs || raw > maxMs) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function stripGoogleSizeSuffix(url: string): string {
  return url.replace(/=(?:[a-z0-9-]+)$/i, '');
}

/**
 * Pure HTML parser for public Google Photos share pages (`AF_initDataCallback` `ds:1`).
 * Strictly accepts only `https://lh3.googleusercontent.com/pw/...` image entries.
 */
export function parseGooglePhotosShareHtml(
  html: string,
  finalShareUrl: string,
  maxFiles = 1000,
): { files: ScannedGooglePhoto[]; truncated: boolean } {
  const { sharePath, keyQuery } = extractSharePathAndKey(finalShareUrl);
  const safeMax = Math.max(1, Math.min(2000, Math.round(maxFiles)));
  const seen = new Set<string>();
  const files: ScannedGooglePhoto[] = [];
  let truncated = false;

  const pushPhoto = (input: {
    photoId: string;
    rawBaseUrl: string;
    width?: number | null;
    height?: number | null;
    takenAt?: string | null;
  }) => {
    if (files.length >= safeMax) {
      truncated = true;
      return;
    }
    const photoId = input.photoId.trim();
    if (!PHOTO_ID_REGEX.test(photoId) || seen.has(photoId)) return;

    const cleanBase = stripGoogleSizeSuffix(input.rawBaseUrl.trim());
    if (!cleanBase.startsWith(PW_URL_PREFIX) || !isSafeGoogleMediaUrl(cleanBase)) return;

    seen.add(photoId);
    const originalUrl = sharePath
      ? `https://photos.google.com/share/${sharePath}/photo/${encodeURIComponent(photoId)}${keyQuery}`
      : finalShareUrl;

    files.push({
      photoId,
      driveFileId: `gphoto:${photoId}`,
      thumbnailHint: `${cleanBase}=w640`,
      originalUrl,
      downloadUrl: `${cleanBase}=d`,
      width:
        typeof input.width === 'number' && Number.isFinite(input.width) && input.width > 0
          ? Math.round(input.width)
          : null,
      height:
        typeof input.height === 'number' && Number.isFinite(input.height) && input.height > 0
          ? Math.round(input.height)
          : null,
      takenAt: input.takenAt ?? null,
    });
  };

  // Primary strategy: parse AF_initDataCallback ds:* JSON blocks
  const blockRegex =
    /AF_initDataCallback\(\{key:\s*'ds:\d+'[\s\S]*?data:(\[[\s\S]*?\]),\s*sideChannel/g;
  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = blockRegex.exec(html)) !== null) {
    const rawData = blockMatch[1];
    if (!rawData || !rawData.includes(PW_URL_PREFIX)) continue;
    try {
      const parsed = JSON.parse(rawData) as unknown;
      if (!Array.isArray(parsed) || !Array.isArray(parsed[1])) continue;
      for (const item of parsed[1]) {
        if (!Array.isArray(item)) continue;
        const photoId = typeof item[0] === 'string' ? item[0] : null;
        const mediaArr = Array.isArray(item[1]) ? item[1] : null;
        const rawUrl = mediaArr && typeof mediaArr[0] === 'string' ? mediaArr[0] : null;
        if (!photoId || !rawUrl || !rawUrl.startsWith(PW_URL_PREFIX)) continue;

        pushPhoto({
          photoId,
          rawBaseUrl: rawUrl,
          width: mediaArr && typeof mediaArr[1] === 'number' ? mediaArr[1] : null,
          height: mediaArr && typeof mediaArr[2] === 'number' ? mediaArr[2] : null,
          takenAt: parseTimestampMs(item[2]),
        });
        if (truncated) break;
      }
    } catch {
      // Fall through to regex fallback if JSON structure changes
    }
    if (files.length > 0) break;
  }

  // Fallback strategy if AF_initDataCallback JSON layout changed
  if (files.length === 0) {
    const fallbackRegex =
      /\["([A-Za-z0-9_-]{18,120})",\["(https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_-]+)"(?:,(\d+),(\d+))?/g;
    let m: RegExpExecArray | null;
    while ((m = fallbackRegex.exec(html)) !== null) {
      pushPhoto({
        photoId: m[1]!,
        rawBaseUrl: m[2]!,
        width: m[3] ? Number(m[3]) : null,
        height: m[4] ? Number(m[4]) : null,
      });
      if (truncated) break;
    }
  }

  return { files, truncated };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Server-side resolver & extractor for public Google Photos shared albums.
 * Strict SSRF allowlist: `photos.app.goo.gl` and `photos.google.com/share/...` only.
 */
export async function fetchGooglePhotosPublicAlbum(
  shareUrl: string,
  maxFiles = 1000,
): Promise<GooglePhotosScanResult> {
  const detected = detectExternalAlbumSource(shareUrl);
  if (!detected || detected.provider !== 'google_photos') {
    throw new Error('Link Google Photos không hợp lệ.');
  }

  let currentUrl = detected.normalizedUrl;

  // Resolve shortlinks (`photos.app.goo.gl`) with non-browser UA to avoid JS interstitial page
  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
    if (!isAllowedGooglePhotosHost(currentUrl)) {
      throw new Error('BLOCKED_UNSAFE_GOOGLE_PHOTOS_REDIRECT');
    }
    const parsed = new URL(currentUrl);
    if (
      parsed.hostname.toLowerCase() === 'photos.google.com' &&
      parsed.pathname.startsWith('/share/')
    ) {
      break;
    }

    const res = await fetchWithTimeout(
      currentUrl,
      {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': RESOLVER_UA },
      },
      10_000,
    );

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('GOOGLE_PHOTOS_REDIRECT_MISSING_LOCATION');
      const nextUrl = new URL(loc, currentUrl).toString();
      if (!isAllowedGooglePhotosHost(nextUrl)) {
        throw new Error('BLOCKED_UNSAFE_GOOGLE_PHOTOS_REDIRECT');
      }
      currentUrl = nextUrl;
      continue;
    }

    if (res.ok) {
      // Safety net: extract share URL from HTML interstitial if returned HTTP 200
      const html = await res.text();
      const match = html.match(/https:\/\/photos\.google\.com\/share\/[^"'<\s\\]+/);
      if (match && isAllowedGooglePhotosHost(match[0])) {
        currentUrl = match[0];
        break;
      }
    }

    throw new Error(`Không thể mở đường dẫn Google Photos (HTTP ${res.status}).`);
  }

  if (!currentUrl.startsWith('https://photos.google.com/share/')) {
    throw new Error('Link sau chuyển hướng không phải album chia sẻ Google Photos hợp lệ.');
  }

  const pageRes = await fetchWithTimeout(
    currentUrl,
    {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    },
    10_000,
  );

  const finalUrl = pageRes.url || currentUrl;
  if (!finalUrl.startsWith('https://photos.google.com/share/')) {
    throw new Error('BLOCKED_UNSAFE_GOOGLE_PHOTOS_FINAL_URL');
  }
  if (!pageRes.ok) {
    throw new Error(`Google Photos trả về lỗi HTTP ${pageRes.status}.`);
  }

  const html = await pageRes.text();
  const { files, truncated } = parseGooglePhotosShareHtml(html, finalUrl, maxFiles);

  return {
    finalShareUrl: finalUrl,
    files,
    truncated,
  };
}
