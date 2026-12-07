/**
 * Cloudflare R2 Media Storage configuration helpers for PickGo (`apps/web`).
 *
 * Security & Next.js Bundling Rules:
 * - `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` are strictly server-only
 *   and MUST NEVER be prefixed with `NEXT_PUBLIC_` or exposed to the browser.
 * - `NEXT_PUBLIC_R2_PUBLIC_URL` MUST be accessed via static literal property
 *   access (`process.env.NEXT_PUBLIC_R2_PUBLIC_URL`) — NEVER via dynamic
 *   `process.env[name]` — so Next.js/Webpack inlines it into Client bundles.
 */

export interface R2ServerConfig {
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  bucketName: string;
  publicUrl: string;
}

/**
 * Returns the public base URL for Cloudflare R2 media (without trailing slash).
 * Uses static property access so Next.js inlines `NEXT_PUBLIC_R2_PUBLIC_URL`
 * in both Server and Client Components.
 */
export function getR2PublicBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_R2_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
}

/**
 * Client-safe check for whether R2 public delivery URL is configured.
 */
export function isClientR2Configured(): boolean {
  return Boolean(getR2PublicBaseUrl());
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
 * Normalizes R2 S3 API endpoint:
 * - Trims whitespace and trailing slashes
 * - Defensively strips accidental trailing `/<bucketName>` if pasted into `R2_ENDPOINT`
 */
export function normalizeR2Endpoint(rawEndpoint: string, bucketName: string): string {
  let cleaned = rawEndpoint.trim().replace(/\/+$/, '');
  const trimmedBucket = bucketName.trim();
  if (trimmedBucket && cleaned.endsWith(`/${trimmedBucket}`)) {
    cleaned = cleaned.slice(0, -(trimmedBucket.length + 1)).replace(/\/+$/, '');
  }
  return cleaned;
}

/**
 * Returns the list of missing server-side R2 environment variable names (names only, never values).
 */
export function getMissingR2EnvNames(): string[] {
  if (typeof window !== 'undefined') {
    return getR2PublicBaseUrl() ? [] : ['NEXT_PUBLIC_R2_PUBLIC_URL'];
  }

  const missing: string[] = [];
  if (!(process.env.R2_ACCESS_KEY_ID ?? '').trim()) missing.push('R2_ACCESS_KEY_ID');
  if (!(process.env.R2_SECRET_ACCESS_KEY ?? '').trim()) missing.push('R2_SECRET_ACCESS_KEY');
  if (!(process.env.R2_ENDPOINT ?? '').trim()) missing.push('R2_ENDPOINT');
  if (!(process.env.R2_BUCKET_NAME ?? '').trim()) missing.push('R2_BUCKET_NAME');
  if (!getR2PublicBaseUrl()) missing.push('NEXT_PUBLIC_R2_PUBLIC_URL');
  return missing;
}

/**
 * Checks whether Cloudflare R2 is configured:
 * - In Client Components (`typeof window !== 'undefined'`): checks `Boolean(process.env.NEXT_PUBLIC_R2_PUBLIC_URL)`.
 * - On the Server (`typeof window === 'undefined'`): verifies all 5 R2 env vars are non-empty.
 */
export function isR2Configured(): boolean {
  if (typeof window !== 'undefined') {
    return isClientR2Configured();
  }
  return getMissingR2EnvNames().length === 0;
}

/**
 * Reads and validates full Cloudflare R2 server configuration.
 * Throws if called from the browser or if any required variable is missing.
 */
export function getR2ServerConfig(): R2ServerConfig {
  if (typeof window !== 'undefined') {
    throw new Error('R2_SERVER_CONFIG_FORBIDDEN_IN_BROWSER');
  }

  const accessKeyId = (process.env.R2_ACCESS_KEY_ID ?? '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY ?? '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME ?? '').trim();
  const endpoint = normalizeR2Endpoint(process.env.R2_ENDPOINT ?? '', bucketName);
  const publicUrl = getR2PublicBaseUrl();

  const missing = getMissingR2EnvNames();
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
