import { S3Client } from '@aws-sdk/client-s3';
import { getR2ServerConfig } from './config';

let cachedClient: S3Client | null = null;
let cachedCacheKey: string | null = null;

/**
 * Returns a server-only singleton S3Client configured for Cloudflare R2.
 * Never import this module from Client Components.
 */
export function getR2S3Client(): S3Client {
  if (typeof window !== 'undefined') {
    throw new Error('R2_S3_CLIENT_FORBIDDEN_IN_BROWSER');
  }

  const cfg = getR2ServerConfig();
  const nextCacheKey = `${cfg.endpoint}|${cfg.accessKeyId}`;
  if (cachedClient && cachedCacheKey === nextCacheKey) {
    return cachedClient;
  }

  cachedClient = new S3Client({
    region: 'auto',
    endpoint: cfg.endpoint,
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
