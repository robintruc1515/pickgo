import { DeleteObjectsCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { buildR2PublicUrl, getR2ServerConfig } from '@/lib/r2/config';
import { getR2S3Client } from '@/lib/r2/client';

export interface UploadedThumbResult {
  storagePath: string;
  objectKey: string;
  publicUrl: string;
  width: number | null;
  height: number | null;
  contentType: string;
}

function sanitizeKeySegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'photo';
}

function extFromContentType(ct: string): string {
  if (ct === 'image/webp') return 'webp';
  if (ct === 'image/png') return 'png';
  if (ct === 'image/gif') return 'gif';
  return 'jpg';
}

const ALLOWED_THUMB_PREFIXES = [
  'public-assets/tournament-photos/',
  'club-media/memories/',
] as const;

function isAllowedThumbPrefix(path: string): boolean {
  const clean = path.replace(/^\/+/, '');
  if (!clean || clean.includes('..')) return false;
  return ALLOWED_THUMB_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

/**
 * Optimizes a fetched Drive thumbnail to ~640px WebP (q78) via dynamic `sharp` import,
 * falling back to uploading the raw JPEG/PNG/WebP buffer if sharp is unavailable at runtime.
 * `storagePrefix` must start with `public-assets/tournament-photos/` or `club-media/memories/`.
 */
export async function optimizeAndUploadDriveThumb(input: {
  storagePrefix: string;
  driveFileId: string;
  buffer: Buffer;
  sourceContentType: string;
}): Promise<UploadedThumbResult> {
  const normalizedPrefix = input.storagePrefix.replace(/^\/+|\/+$/g, '');
  if (!isAllowedThumbPrefix(`${normalizedPrefix}/`)) {
    throw new Error('INVALID_STORAGE_PREFIX');
  }

  let uploadBuffer = input.buffer;
  let contentType = input.sourceContentType || 'image/jpeg';
  let width: number | null = null;
  let height: number | null = null;

  try {
    const sharpMod = await import('sharp');
    const sharpFn = sharpMod.default;
    const processed = await sharpFn(input.buffer, { failOn: 'none' })
      .rotate()
      .resize({ width: 640, withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer({ resolveWithObject: true });
    uploadBuffer = processed.data;
    contentType = 'image/webp';
    width = processed.info.width ?? null;
    height = processed.info.height ?? null;
  } catch {
    // Graceful fallback: keep original buffer if native sharp fails in serverless runtime
  }

  const ext = extFromContentType(contentType);
  const safeFileId = sanitizeKeySegment(input.driveFileId);
  const objectKey = `${normalizedPrefix}/${safeFileId}.${ext}`;

  const cfg = getR2ServerConfig();
  const s3 = getR2S3Client();

  await s3.send(
    new PutObjectCommand({
      Bucket: cfg.bucketName,
      Key: objectKey,
      Body: uploadBuffer,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    }),
  );

  return {
    storagePath: `r2:${objectKey}`,
    objectKey,
    publicUrl: buildR2PublicUrl(objectKey),
    width,
    height,
    contentType,
  };
}

/**
 * Tournament wrapper storing under `public-assets/tournament-photos/<tournamentId>/<albumId>/`.
 */
export async function optimizeAndUploadTournamentThumb(input: {
  tournamentId: string;
  albumId: string;
  driveFileId: string;
  buffer: Buffer;
  sourceContentType: string;
}): Promise<UploadedThumbResult> {
  return optimizeAndUploadDriveThumb({
    storagePrefix: `public-assets/tournament-photos/${input.tournamentId}/${input.albumId}`,
    driveFileId: input.driveFileId,
    buffer: input.buffer,
    sourceContentType: input.sourceContentType,
  });
}

/**
 * Deletes R2 objects in chunks of 1000 keys (S3/R2 DeleteObjects limit).
 * Restricted strictly to `public-assets/tournament-photos/` and `club-media/memories/`.
 */
export async function deleteR2AlbumObjects(r2Paths: Array<string | null | undefined>): Promise<number> {
  const keys = Array.from(
    new Set(
      r2Paths
        .map((p) => (p ?? '').trim())
        .filter((p) => p.startsWith('r2:'))
        .map((p) => p.slice(3).replace(/^\/+/, ''))
        .filter((k) => isAllowedThumbPrefix(k)),
    ),
  );
  if (keys.length === 0) return 0;

  const cfg = getR2ServerConfig();
  const s3 = getR2S3Client();
  let deleted = 0;

  for (let i = 0; i < keys.length; i += 1000) {
    const chunk = keys.slice(i, i + 1000);
    await s3.send(
      new DeleteObjectsCommand({
        Bucket: cfg.bucketName,
        Delete: {
          Objects: chunk.map((Key) => ({ Key })),
          Quiet: true,
        },
      }),
    );
    deleted += chunk.length;
  }

  return deleted;
}
