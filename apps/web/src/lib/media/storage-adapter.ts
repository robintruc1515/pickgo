import { createClient } from '../supabase/client';
import { buildR2PublicUrl, getR2PublicBaseUrl } from '../r2/config';

export type MediaScope = 'public-assets' | 'club-media';

export interface UploadMediaOptions {
  scope: MediaScope;
  folder: string;
  clubId?: string | null;
  suffix?: string;
  /** Optional explicit fallback path when falling back to Supabase Storage in local dev without R2 */
  fallbackPath?: string;
}

export interface UploadMediaResult {
  path: string;
  publicUrl: string;
  provider: 'r2' | 'supabase';
}

const MIME_TO_EXT: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
};

export function resolveContentType(file: Blob | File): string {
  const cleanMime = (file.type ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleanMime && cleanMime in MIME_TO_EXT) {
    return cleanMime;
  }
  if ('name' in file && typeof file.name === 'string') {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.mp4')) return 'video/mp4';
    if (lower.endsWith('.mov')) return 'video/quicktime';
    if (lower.endsWith('.webm')) return 'video/webm';
  }
  return cleanMime || 'image/webp';
}

function parseS3XmlError(bodyText: string): { code: string | null; message: string | null } {
  if (!bodyText) return { code: null, message: null };
  const codeMatch = bodyText.match(/<Code>([^<]+)<\/Code>/i);
  const msgMatch = bodyText.match(/<Message>([^<]+)<\/Message>/i);
  return {
    code: codeMatch?.[1]?.trim() ?? null,
    message: msgMatch?.[1]?.trim() ?? null,
  };
}

/**
 * Resolves any stored media path or URL across both Cloudflare R2 (`r2:...`)
 * and legacy Supabase Storage paths/URLs with 100% backward compatibility.
 */
export function resolveMediaUrl(
  pathOrUrl: string | null | undefined,
  supabaseBucketFallback: MediaScope = 'public-assets',
): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;

  // 1. Cloudflare R2 relative key ("r2:<objectKey>")
  if (trimmed.startsWith('r2:')) {
    const objectKey = trimmed.slice(3).replace(/^\/+/, '');
    if (!objectKey) return null;
    return buildR2PublicUrl(objectKey);
  }

  // 2. Full URL, data/blob URI, or app-relative static asset
  if (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }

  // 3. Legacy Supabase Storage relative path
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const cleanPath = trimmed.replace(/^\/+/, '');
  if (!supabaseUrl) return cleanPath;
  return `${supabaseUrl}/storage/v1/object/public/${supabaseBucketFallback}/${cleanPath}`;
}

/**
 * Returns true if the stored path is a direct URL (R2, HTTP(S), blob, data)
 * that does NOT need a Supabase createSignedUrl round-trip.
 */
export function isDirectMediaPath(pathOrUrl: string | null | undefined): boolean {
  if (!pathOrUrl) return false;
  const t = pathOrUrl.trim();
  return t.startsWith('r2:') || /^https?:\/\//i.test(t) || t.startsWith('blob:') || t.startsWith('data:');
}

export interface ClubMediaStorageClient {
  storage: {
    from: (bucket: string) => {
      createSignedUrl: (
        path: string,
        expiresIn: number,
      ) => Promise<{ data: { signedUrl: string } | null }>;
      createSignedUrls?: (
        paths: string[],
        expiresIn: number,
      ) => Promise<{ data: Array<{ path?: string | null; signedUrl?: string | null }> | null }>;
    };
  };
}

const MAX_SIGNED_URL_CACHE_ENTRIES = 1000;
const MAX_SIGNED_URL_CACHE_TTL_MS = 45 * 60 * 1000;
const SIGNED_URL_BATCH_SIZE = 100;

// Browser-only TTL cache and in-flight deduplication to avoid signing storms.
// NEVER shared on the server (typeof window === 'undefined') to prevent cross-user leaks.
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();
const inFlightSingleSign = new Map<string, Promise<string | null>>();

function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined';
}

function getEffectiveCacheTtlMs(expiresInSeconds: number): number {
  const bufferedMs = Math.max(30_000, (expiresInSeconds - 300) * 1000);
  return Math.min(MAX_SIGNED_URL_CACHE_TTL_MS, bufferedMs);
}

function getCachedSignedUrl(path: string): string | null {
  if (!isBrowserRuntime()) return null;
  const entry = signedUrlCache.get(path);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    signedUrlCache.delete(path);
    return null;
  }
  return entry.url;
}

function setCachedSignedUrl(path: string, url: string, expiresInSeconds: number): void {
  if (!isBrowserRuntime() || !path || !url) return;
  if (signedUrlCache.size >= MAX_SIGNED_URL_CACHE_ENTRIES) {
    const oldestKey = signedUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      signedUrlCache.delete(oldestKey);
    }
  }
  signedUrlCache.set(path, {
    url,
    expiresAt: Date.now() + getEffectiveCacheTtlMs(expiresInSeconds),
  });
}

/** Clears the browser-side signed URL cache (primarily for unit tests). */
export function clearClubMediaSignedUrlCache(): void {
  signedUrlCache.clear();
  inFlightSingleSign.clear();
}

/**
 * Hybrid resolver for `club-media` paths:
 * - `r2:` or full HTTP(S) URLs resolve synchronously in 0ms without calling Supabase Storage.
 * - Legacy Supabase `club-media` paths use a browser-only TTL cache + in-flight deduplication.
 */
export async function resolveClubMediaDisplayUrl(
  supabase: ClubMediaStorageClient,
  pathOrUrl: string | null | undefined,
  expiresIn = 3600,
): Promise<string | null> {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;
  if (isDirectMediaPath(trimmed)) {
    return resolveMediaUrl(trimmed, 'club-media');
  }

  const cached = getCachedSignedUrl(trimmed);
  if (cached) return cached;

  if (isBrowserRuntime()) {
    const existing = inFlightSingleSign.get(trimmed);
    if (existing) return existing;
  }

  const request = (async () => {
    try {
      const { data } = await supabase.storage.from('club-media').createSignedUrl(trimmed, expiresIn);
      const signedUrl = data?.signedUrl ?? null;
      if (signedUrl) {
        setCachedSignedUrl(trimmed, signedUrl, expiresIn);
      }
      return signedUrl;
    } finally {
      if (isBrowserRuntime()) {
        inFlightSingleSign.delete(trimmed);
      }
    }
  })();

  if (isBrowserRuntime()) {
    inFlightSingleSign.set(trimmed, request);
  }
  return request;
}

/**
 * Batch hybrid resolver for `club-media` paths:
 * - Deduplicates paths.
 * - Resolves `r2:` / HTTP(S) / blob / data synchronously.
 * - Reuses browser-only TTL cache when available.
 * - Signs remaining legacy Supabase paths in chunked `createSignedUrls` calls (100/batch).
 */
export async function resolveClubMediaDisplayUrlsBatch(
  supabase: ClubMediaStorageClient,
  paths: Array<string | null | undefined>,
  expiresIn = 3600,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const uniquePaths = new Set<string>();
  for (const raw of paths) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (trimmed) uniquePaths.add(trimmed);
  }

  const legacyToSign: string[] = [];
  for (const path of uniquePaths) {
    if (isDirectMediaPath(path)) {
      const resolved = resolveMediaUrl(path, 'club-media');
      if (resolved) result.set(path, resolved);
      continue;
    }
    const cached = getCachedSignedUrl(path);
    if (cached) {
      result.set(path, cached);
      continue;
    }
    legacyToSign.push(path);
  }

  if (legacyToSign.length === 0) {
    return result;
  }

  const bucket = supabase.storage.from('club-media');
  if (typeof bucket.createSignedUrls === 'function') {
    for (let i = 0; i < legacyToSign.length; i += SIGNED_URL_BATCH_SIZE) {
      const chunk = legacyToSign.slice(i, i + SIGNED_URL_BATCH_SIZE);
      const { data } = await bucket.createSignedUrls(chunk, expiresIn);
      for (const entry of data ?? []) {
        const entryPath = entry?.path?.trim();
        const signedUrl = entry?.signedUrl ?? null;
        if (entryPath && signedUrl) {
          result.set(entryPath, signedUrl);
          setCachedSignedUrl(entryPath, signedUrl, expiresIn);
        }
      }
    }
    return result;
  }

  // Fallback for minimal mock clients without `createSignedUrls`
  await Promise.all(
    legacyToSign.map(async (path) => {
      const signedUrl = await resolveClubMediaDisplayUrl(supabase, path, expiresIn);
      if (signedUrl) result.set(path, signedUrl);
    }),
  );
  return result;
}

/**
 * Uploads public/community media (`public-assets` & `club-media`) to Cloudflare R2
 * via server-signed Presigned PUT URL (`POST /api/media/presign`).
 *
 * - Always calls `/api/media/presign` directly so the server validates R2 secrets.
 * - Logs explicit CORS / Signature / HTTP Status diagnostics if presign or PUT fails.
 * - NEVER silently falls back to Supabase Storage in production.
 */
export async function uploadMediaToR2(
  file: Blob | File,
  options: UploadMediaOptions,
): Promise<UploadMediaResult> {
  const contentType = resolveContentType(file);

  const presignRes = await fetch('/api/media/presign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      scope: options.scope,
      folder: options.folder,
      clubId: options.clubId ?? null,
      suffix: options.suffix,
      contentType,
      fileSize: file.size,
    }),
  });

  if (presignRes.ok) {
    const payload = (await presignRes.json()) as {
      uploadUrl: string;
      storagePath: string;
      publicUrl: string;
      contentType?: string;
      headers?: Record<string, string>;
    };

    const signedContentType = payload.contentType || contentType;
    const putHeaders: Record<string, string> =
      payload.headers && Object.keys(payload.headers).length > 0
        ? { ...payload.headers }
        : { 'Content-Type': signedContentType };

    let uploadHost = 'r2.cloudflarestorage.com';
    try {
      uploadHost = new URL(payload.uploadUrl).host;
    } catch {
      // Keep default host label
    }

    let putRes: Response;
    try {
      putRes = await fetch(payload.uploadUrl, {
        method: 'PUT',
        mode: 'cors',
        credentials: 'omit',
        headers: putHeaders,
        body: file,
      });
    } catch (networkErr) {
      const detail = networkErr instanceof Error ? networkErr.message : String(networkErr);
      console.error('[R2 Upload] PUT blocked (CORS or Network error):', {
        reason: 'CORS_OR_NETWORK_ERROR',
        uploadHost,
        scope: options.scope,
        folder: options.folder,
        contentType: signedContentType,
        detail,
      });
      throw new Error(
        `Không thể tải ảnh lên Cloudflare R2 (CORS hoặc kết nối mạng tới ${uploadHost} bị chặn: ${detail}).`,
      );
    }

    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => '');
      const { code: r2Code, message: r2Message } = parseS3XmlError(errText);
      const category =
        putRes.status === 403 && r2Code === 'SignatureDoesNotMatch'
          ? 'SIGNATURE_MISMATCH'
          : putRes.status === 403
            ? 'R2_FORBIDDEN_OR_EXPIRED'
            : 'R2_HTTP_STATUS_ERROR';

      console.error('[R2 Upload] PUT failed:', {
        category,
        status: putRes.status,
        statusText: putRes.statusText,
        r2Code,
        r2Message,
        uploadHost,
        scope: options.scope,
        folder: options.folder,
        contentType: signedContentType,
      });

      const codeSuffix = r2Code ? ` - ${r2Code}` : '';
      throw new Error(`Tải ảnh lên Cloudflare R2 thất bại (HTTP ${putRes.status}${codeSuffix}).`);
    }

    return {
      path: payload.storagePath,
      publicUrl: payload.publicUrl,
      provider: 'r2',
    };
  }

  const errPayload = (await presignRes.json().catch(() => null)) as {
    error?: string;
    message?: string;
    missing?: string[];
  } | null;

  const isServerR2Unconfigured =
    presignRes.status === 503 && errPayload?.error === 'R2_NOT_CONFIGURED';
  const allowLocalDevSupabaseFallback =
    isServerR2Unconfigured &&
    process.env.NODE_ENV !== 'production' &&
    !getR2PublicBaseUrl();

  if (!allowLocalDevSupabaseFallback) {
    console.error('[R2 Upload] Presign failed:', {
      status: presignRes.status,
      error: errPayload?.error ?? 'UNKNOWN_PRESIGN_ERROR',
      message: errPayload?.message,
      missing: errPayload?.missing,
      scope: options.scope,
      folder: options.folder,
      contentType,
    });
    throw new Error(
      errPayload?.message || errPayload?.error || `Presign failed (HTTP ${presignRes.status})`,
    );
  }

  // Strictly local-dev fallback when R2 is intentionally unconfigured
  const supabase = createClient();
  const ext = MIME_TO_EXT[contentType] ?? 'webp';
  const cleanFolder = options.folder.replace(/^\/+|\/+$/g, '');
  const cleanSuffix = options.suffix ? `-${options.suffix}` : '';
  const fallbackKey =
    options.fallbackPath ??
    `${cleanFolder}/${Date.now()}-${crypto.randomUUID()}${cleanSuffix}.${ext}`;

  const { error } = await supabase.storage.from(options.scope).upload(fallbackKey, file, {
    contentType,
    cacheControl: '31536000',
    upsert: false,
  });

  if (error) {
    throw new Error(error.message);
  }

  const { data } = supabase.storage.from(options.scope).getPublicUrl(fallbackKey);
  return {
    path: fallbackKey,
    publicUrl: data.publicUrl,
    provider: 'supabase',
  };
}

/**
 * Extracts an `r2:` path from either a raw `r2:...` string or a full R2 public URL.
 */
export function extractR2StoragePath(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (trimmed.startsWith('r2:')) return trimmed;
  const r2Base = getR2PublicBaseUrl();
  if (r2Base && trimmed.startsWith(`${r2Base}/`)) {
    return `r2:${trimmed.slice(r2Base.length + 1)}`;
  }
  return null;
}

/**
 * Deletes an old media asset from R2 (via `/api/media/delete`) or legacy Supabase Storage.
 */
export async function deleteMediaAsset(
  pathOrUrl: string | null | undefined,
  supabaseBucket: MediaScope = 'public-assets',
): Promise<void> {
  if (!pathOrUrl) return;
  const r2Path = extractR2StoragePath(pathOrUrl);
  if (r2Path) {
    await fetch('/api/media/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storagePath: r2Path }),
    }).catch(() => {});
    return;
  }

  // Legacy Supabase public URL or relative path
  const marker = `/storage/v1/object/public/${supabaseBucket}/`;
  const idx = pathOrUrl.indexOf(marker);
  const legacyPath =
    idx >= 0 ? decodeURIComponent(pathOrUrl.slice(idx + marker.length).split('?')[0]) : pathOrUrl;
  if (!legacyPath || /^https?:\/\//i.test(legacyPath)) return;

  const supabase = createClient();
  await supabase.storage.from(supabaseBucket).remove([legacyPath]).catch(() => {});
}
