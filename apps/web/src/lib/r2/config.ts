/**
 * Cloudflare R2 Media Storage configuration helpers for PickGo (`apps/web`).
 *
 * Security rules:
 * - `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` are strictly server-only
 *   and MUST NEVER be prefixed with `NEXT_PUBLIC_` or imported into client code.
 * - `NEXT_PUBLIC_R2_PUBLIC_URL` is safe for client & server URL building.
 */

export interface R2ServerConfig {
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  bucketName: string;
  publicUrl: string;
}

function readTrimmedEnv(name: string): string {
  return (process.env[name] ?? '').trim();
}

/**
 * Returns the public base URL for Cloudflare R2 media (without trailing slash).
 * Safe to call in both Server and Client Components.
 */
export function getR2PublicBaseUrl(): string {
  return readTrimmedEnv('NEXT_PUBLIC_R2_PUBLIC_URL').replace(/\/+$/, '');
}

/**
 * Builds a full public URL for a stored R2 object key.
 * Safe to call in both Server and Client Components.
 */
export function buildR2PublicUrl(objectKey: string): string {
  const base = getR2PublicBaseUrl();
  const cleanKey = objectKey.replace(/^\/+/, '');
  return base ? `${base}/${cleanKey}` : cleanKey;
}

/**
 * Checks whether all server-side R2 credentials & bucket config are present.
 * Always returns false in browser contexts.
 */
export function isR2Configured(): boolean {
  if (typeof window !== 'undefined') return false;
  return Boolean(
    readTrimmedEnv('R2_ACCESS_KEY_ID') &&
      readTrimmedEnv('R2_SECRET_ACCESS_KEY') &&
      readTrimmedEnv('R2_ENDPOINT') &&
      readTrimmedEnv('R2_BUCKET_NAME') &&
      getR2PublicBaseUrl(),
  );
}

/**
 * Reads and validates full Cloudflare R2 server configuration.
 * Throws if called from the browser or if any required variable is missing.
 */
export function getR2ServerConfig(): R2ServerConfig {
  if (typeof window !== 'undefined') {
    throw new Error('R2_SERVER_CONFIG_FORBIDDEN_IN_BROWSER');
  }

  const accessKeyId = readTrimmedEnv('R2_ACCESS_KEY_ID');
  const secretAccessKey = readTrimmedEnv('R2_SECRET_ACCESS_KEY');
  const endpoint = readTrimmedEnv('R2_ENDPOINT').replace(/\/+$/, '');
  const bucketName = readTrimmedEnv('R2_BUCKET_NAME');
  const publicUrl = getR2PublicBaseUrl();

  const missing: string[] = [];
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (!endpoint) missing.push('R2_ENDPOINT');
  if (!bucketName) missing.push('R2_BUCKET_NAME');
  if (!publicUrl) missing.push('NEXT_PUBLIC_R2_PUBLIC_URL');

  if (missing.length > 0) {
    throw new Error(`Missing Cloudflare R2 environment variables: ${missing.join(', ')}`);
  }

  return {
    accessKeyId,
    secretAccessKey,
    endpoint,
    bucketName,
    publicUrl,
  };
}
