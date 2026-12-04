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
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

function resolveContentType(file: Blob | File): string {
  if (file.type) return file.type;
  if ('name' in file && typeof file.name === 'string') {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.mp4')) return 'video/mp4';
    if (lower.endsWith('.mov')) return 'video/quicktime';
  }
  return 'image/webp';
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

/**
 * Hybrid resolver for `club-media` paths:
 * - `r2:` or full HTTP(S) URLs resolve synchronously in 0ms without calling Supabase Storage.
 * - Legacy Supabase `club-media` paths continue using `createSignedUrl`.
 */
export async function resolveClubMediaDisplayUrl(
  supabase: {
    storage: {
      from: (bucket: string) => {
        createSignedUrl: (
          path: string,
          expiresIn: number,
        ) => Promise<{ data: { signedUrl: string } | null }>;
      };
    };
  },
  pathOrUrl: string | null | undefined,
  expiresIn = 3600,
): Promise<string | null> {
  if (!pathOrUrl) return null;
  if (isDirectMediaPath(pathOrUrl)) {
    return resolveMediaUrl(pathOrUrl, 'club-media');
  }
  const { data } = await supabase.storage.from('club-media').createSignedUrl(pathOrUrl, expiresIn);
  return data?.signedUrl ?? null;
}

/**
 * Uploads public/community media to Cloudflare R2 via server-signed Presigned PUT URL.
 * Falls back safely to Supabase Storage only when R2 is not configured in local dev.
 */
export async function uploadMediaToR2(
  file: Blob | File,
  options: UploadMediaOptions,
): Promise<UploadMediaResult> {
  const contentType = resolveContentType(file);
  const canUseR2 = Boolean(getR2PublicBaseUrl());

  if (canUseR2) {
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
      };

      const putRes = await fetch(payload.uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': contentType,
        },
        body: file,
      });

      if (!putRes.ok) {
        throw new Error(`R2 upload failed (${putRes.status})`);
      }

      return {
        path: payload.storagePath,
        publicUrl: payload.publicUrl,
        provider: 'r2',
      };
    }

    // Only fallback to Supabase when server explicitly reports R2 is not configured
    const errPayload = (await presignRes.json().catch(() => null)) as {
      error?: string;
      message?: string;
    } | null;
    if (presignRes.status !== 503 || errPayload?.error !== 'R2_NOT_CONFIGURED') {
      throw new Error(errPayload?.message || errPayload?.error || `Presign failed (${presignRes.status})`);
    }
  }

  // Dev-only fallback to Supabase Storage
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
