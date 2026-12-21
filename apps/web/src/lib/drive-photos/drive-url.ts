import type { PhotoCategory } from './types';

const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{18,120}$/;

const SAFE_GOOGLE_HOSTS = new Set([
  'www.googleapis.com',
  'drive.google.com',
  'lh3.googleusercontent.com',
]);

function isAllowedGoogleHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (SAFE_GOOGLE_HOSTS.has(lower)) return true;
  if (lower.endsWith('.googleusercontent.com') && lower.length > '.googleusercontent.com'.length) {
    return true;
  }
  return false;
}

/**
 * Extracts a Google Drive folder ID from common sharing URL formats or raw folder ID.
 * Returns null for invalid strings, non-Google domains, or file-only URLs (`/file/d/...`).
 */
export function parseGoogleDriveFolderId(rawInput: string | null | undefined): string | null {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) return null;

  // Raw Drive folder ID
  if (!trimmed.includes('/') && !trimmed.includes(':') && DRIVE_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.hostname.toLowerCase() !== 'drive.google.com') return null;

  const pathname = parsed.pathname;

  // Explicitly reject single-file URLs
  if (/^\/file\/d\//i.test(pathname)) return null;

  // Match /drive/folders/<ID>, /drive/u/0/folders/<ID>, /drive/mobile/folders/<ID>
  const folderMatch = pathname.match(/\/folders\/([a-zA-Z0-9_-]{18,120})(?:[/?#]|$)/);
  if (folderMatch && DRIVE_ID_REGEX.test(folderMatch[1]!)) {
    return folderMatch[1]!;
  }

  // Match /open?id=<ID> or /folderview?id=<ID>
  if (/^\/(open|folderview)\/?$/i.test(pathname)) {
    const idParam = parsed.searchParams.get('id')?.trim() ?? '';
    if (DRIVE_ID_REGEX.test(idParam)) {
      return idParam;
    }
  }

  return null;
}

/**
 * Normalizes a Vietnamese string to lowercase ASCII without diacritics for keyword matching.
 */
function foldVietnamese(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Classifies a level-1 Google Drive subfolder name into a tournament photo category.
 */
export function classifySubfolderCategory(folderName: string | null | undefined): PhotoCategory {
  const folded = foldVietnamese(folderName ?? '');
  if (!folded) return 'general';

  if (/\b(khai mac|mo man|opening|intro|khai truong|chao co)\b/.test(folded)) {
    return 'opening';
  }
  if (/\b(trao giai|be mac|award|awards|podium|vinh danh|huy chuong|cup|ceremony|closing)\b/.test(folded)) {
    return 'awards';
  }
  if (/\b(chung ket|ban ket|tranh hang|final|finals|semi|knockout|ko|playoff|tu ket)\b/.test(folded)) {
    return 'finals';
  }
  if (/\b(hau truong|ben le|giao luu|tap the|dong doi|check in|checkin|sideline|behind|fan|khach moi|luu niem|team photo|group photo)\b/.test(folded)) {
    return 'sideline';
  }
  if (/\b(thi dau|vong bang|tran dau|tran|san|match|matches|group|pool|court|action|day 1|day 2|ngay 1|ngay 2)\b/.test(folded)) {
    return 'matches';
  }
  return 'general';
}

/**
 * Strict SSRF guard for server-side requests to Google Drive / Googleusercontent media URLs.
 */
export function isSafeGoogleMediaUrl(rawUrl: string | null | undefined): boolean {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  return isAllowedGoogleHost(parsed.hostname);
}

/**
 * Upgrades Drive thumbnail URLs from tiny default `=s220` to higher resolution (e.g. `=s800`)
 * before server-side WebP optimization. Rejects non-Google URLs.
 */
export function normalizeDriveThumbnailUrl(
  rawUrl: string | null | undefined,
  targetSize = 800,
): string | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!isSafeGoogleMediaUrl(trimmed)) return null;

  const safeSize = Math.max(320, Math.min(1600, Math.round(targetSize)));

  // Replace trailing Google sizing suffix (=s220, =w400-h300, =s1600-no, etc.)
  if (/=(?:s\d+|w\d+(?:-h\d+)?)(?:-[a-z0-9]+)*$/i.test(trimmed)) {
    return trimmed.replace(/=(?:s\d+|w\d+(?:-h\d+)?)(?:-[a-z0-9]+)*$/i, `=s${safeSize}`);
  }

  return trimmed;
}

/**
 * Maps a Drive subfolder category (plus optional folder name for gala keywords)
 * onto the values permitted by `public.memory_photos_category_check`.
 */
export type MemoryPhotoCategory = 'general' | 'match' | 'podium' | 'gala' | 'highlight';

export function mapDriveCategoryToMemoryCategory(
  category: PhotoCategory,
  folderName?: string | null,
): MemoryPhotoCategory {
  const folded = foldVietnamese(folderName ?? '');
  if (folded && /\b(gala|tiec|party|lien hoan|dinner|yearend|year end|tat nien)\b/.test(folded)) {
    return 'gala';
  }
  if (category === 'awards') return 'podium';
  if (category === 'matches' || category === 'finals') return 'match';
  if (category === 'opening') return 'highlight';
  if (category === 'sideline') return 'gala';
  return 'general';
}

/**
 * Safe URL check for external links rendered in `<a href>` (blocks javascript:, data:, etc.).
 */
export function isSafeHttpUrl(rawUrl: string | null | undefined): boolean {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  return parsed.protocol === 'https:' || parsed.protocol === 'http:';
}
