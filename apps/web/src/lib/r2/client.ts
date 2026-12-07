import { S3Client } from '@aws-sdk/client-s3';
import { getR2ServerConfig } from './config';

let cachedClient: S3Client | null = null;
let cachedCacheKey: string | null = null;

/**
 * Returns a server-only singleton S3Client configured for Cloudflare R2.
 *
 * Key iOS Safari & R2 compatibility settings:
 * - `region: 'auto'`
 * - `forcePathStyle: true` -> generates `https://<account_id>.r2.cloudflarestorage.com/<bucket>/<key>`
 *   instead of 2-level virtual-hosted `https://<bucket>.<account_id>.r2.cloudflarestorage.com/<key>`,
 *   avoiding iOS Safari wildcard TLS (`*.r2.cloudflarestorage.com`) `Load failed` errors.
 * - `requestChecksumCalculation: 'WHEN_REQUIRED'` & `responseChecksumValidation: 'WHEN_REQUIRED'`
 *   -> disables automatic AWS SDK v3 CRC32 query/header injection that breaks browser PUT signatures.
 */
export function getR2S3Client(): S3Client {
  if (typeof window !== 'undefined') {
    throw new Error('R2_S3_CLIENT_FORBIDDEN_IN_BROWSER');
  }

  const cfg = getR2ServerConfig();
  const nextCacheKey = `${cfg.endpoint}|${cfg.accessKeyId}|path-style`;
  if (cachedClient && cachedCacheKey === nextCacheKey) {
    return cachedClient;
  }

  cachedClient = new S3Client({
    region: 'auto',
    endpoint: cfg.endpoint,
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });
  cachedCacheKey = nextCacheKey;

  return cachedClient;
}
