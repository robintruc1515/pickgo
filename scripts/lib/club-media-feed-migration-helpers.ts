export const ALLOWED_SOURCE_BUCKET = 'club-media';
export const CACHE_CONTROL_IMMUTABLE = 'public, max-age=31536000, immutable';
export const DEFAULT_CONCURRENCY = 4;
export const MAX_CONCURRENCY = 5;

const FORBIDDEN_BUCKET_OR_PATH_PATTERN = /(private-financials|financial|receipt|bill)/i;
const LEGACY_FEED_PATH_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/feed\/[a-zA-Z0-9._-]+$/i;

export interface NormalizedFeedPath {
  /** Relative object path inside Supabase Storage bucket `club-media` (no leading bucket prefix) */
  supabasePath: string;
  /** Object key inside Cloudflare R2 bucket `pickgo-media` (`club-media/<club_id>/feed/<file>`) */
  r2Key: string;
  /** Value stored in Postgres (`r2:club-media/<club_id>/feed/<file>`) */
  dbValue: string;
}

/**
 * Strictly locks migration operations to the `club-media` bucket only.
 */
export function assertAllowedClubMediaBucket(bucket: string): void {
  const clean = bucket.trim().toLowerCase();
  if (clean !== ALLOWED_SOURCE_BUCKET) {
    throw new Error(
      `FORBIDDEN_BUCKET: Only "${ALLOWED_SOURCE_BUCKET}" is allowed (received "${bucket}").`,
    );
  }
}

/**
 * Blocks any path referencing private financial data, receipts, or bills.
 */
export function isForbiddenSensitivePath(rawPath: string): boolean {
  return FORBIDDEN_BUCKET_OR_PATH_PATTERN.test(rawPath);
}

/**
 * Strips leading slashes and any repeated `club-media/` prefix so we never produce
 * `club-media/club-media/...`.
 */
function stripClubMediaPrefixes(rawPath: string): string {
  let clean = rawPath.trim().replace(/^\/+/, '');
  while (clean.toLowerCase().startsWith(`${ALLOWED_SOURCE_BUCKET}/`)) {
    clean = clean.slice(ALLOWED_SOURCE_BUCKET.length + 1).replace(/^\/+/, '');
  }
  return clean;
}

/**
 * Returns true if the value is a legacy Supabase `club-media` `/feed/` path
 * that has NOT been migrated to `r2:` or converted to an absolute HTTP(S) URL.
 */
export function isLegacyClubMediaFeedPath(rawValue: string | null | undefined): boolean {
  if (typeof rawValue !== 'string') return false;
  const trimmed = rawValue.trim();
  if (!trimmed) return false;
  if (
    trimmed.startsWith('r2:') ||
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:')
  ) {
    return false;
  }
  if (isForbiddenSensitivePath(trimmed)) {
    return false;
  }
  const stripped = stripClubMediaPrefixes(trimmed);
  if (stripped.includes('..')) {
    return false;
  }
  return LEGACY_FEED_PATH_PATTERN.test(stripped);
}

/**
 * Normalizes a legacy `club-media/.../feed/...` path into canonical Supabase path,
 * R2 key, and Postgres `r2:` value. Throws on forbidden sensitive paths or invalid shapes.
 */
export function normalizeLegacyFeedPath(rawPath: string): NormalizedFeedPath {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error('INVALID_EMPTY_PATH');
  }
  if (isForbiddenSensitivePath(trimmed)) {
    throw new Error(`FORBIDDEN_SENSITIVE_PATH: Refusing to touch "${trimmed}".`);
  }
  if (
    trimmed.startsWith('r2:') ||
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:')
  ) {
    throw new Error(`ALREADY_ABSOLUTE_OR_R2: "${trimmed}" is not a legacy path.`);
  }

  const supabasePath = stripClubMediaPrefixes(trimmed);
  if (supabasePath.includes('..') || !LEGACY_FEED_PATH_PATTERN.test(supabasePath)) {
    throw new Error(`INVALID_FEED_PATH: "${trimmed}" does not match <club_uuid>/feed/<filename>.`);
  }

  const r2Key = `${ALLOWED_SOURCE_BUCKET}/${supabasePath}`;
  return {
    supabasePath,
    r2Key,
    dbValue: `r2:${r2Key}`,
  };
}

/**
 * Infers HTTP Content-Type from a media filename extension.
 */
export function inferContentTypeFromPath(filePath: string): string {
  const lower = filePath.trim().toLowerCase().split('?')[0] ?? '';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  return 'application/octet-stream';
}

/**
 * Recursively collects unique legacy `/feed/` paths from `TEXT`, `TEXT[]`, or `JSONB` values.
 * Throws if a sensitive path containing `/feed/` is detected.
 */
export function extractLegacyFeedPathsFromValue(value: unknown): string[] {
  const found = new Set<string>();

  const visit = (node: unknown) => {
    if (typeof node === 'string') {
      const trimmed = node.trim();
      if (!trimmed) return;
      if (
        !trimmed.startsWith('r2:') &&
        !/^https?:\/\//i.test(trimmed) &&
        trimmed.toLowerCase().includes('/feed/') &&
        isForbiddenSensitivePath(trimmed)
      ) {
        throw new Error(`FORBIDDEN_SENSITIVE_PATH: Refusing to touch "${trimmed}".`);
      }
      if (isLegacyClubMediaFeedPath(trimmed)) {
        found.add(trimmed);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item);
      }
      return;
    }
    if (node && typeof node === 'object') {
      for (const v of Object.values(node as Record<string, unknown>)) {
        visit(v);
      }
    }
  };

  visit(value);
  return Array.from(found);
}

/**
 * Immutably rewrites legacy `/feed/` paths inside `TEXT`, `TEXT[]`, or `JSONB` values
 * using `pathMap` (keyed by original string or normalized `supabasePath`), preserving all
 * unrelated metadata fields untouched.
 */
export function transformValueToR2<T>(value: T, pathMap: ReadonlyMap<string, string>): T {
  const visit = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const trimmed = node.trim();
      if (!trimmed || trimmed.startsWith('r2:') || /^https?:\/\//i.test(trimmed)) {
        return node;
      }
      if (pathMap.has(trimmed)) {
        return pathMap.get(trimmed);
      }
      const stripped = stripClubMediaPrefixes(trimmed);
      if (pathMap.has(stripped)) {
        return pathMap.get(stripped);
      }
      return node;
    }
    if (Array.isArray(node)) {
      return node.map((item) => visit(item));
    }
    if (node && typeof node === 'object') {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        copy[k] = visit(v);
      }
      return copy;
    }
    return node;
  };

  return visit(value) as T;
}

/**
 * Clamps migration worker concurrency strictly within 1..MAX_CONCURRENCY (5).
 */
export function clampConcurrency(raw?: number): number {
  if (!Number.isFinite(raw) || raw === undefined) return DEFAULT_CONCURRENCY;
  return Math.max(1, Math.min(MAX_CONCURRENCY, Math.floor(raw)));
}
