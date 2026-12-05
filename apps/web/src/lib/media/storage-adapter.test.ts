import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { resolveMediaUrl } from './storage-adapter';
import { getR2S3Client } from '../r2/client';

describe('resolveMediaUrl', () => {
  const originalR2Url = process.env.NEXT_PUBLIC_R2_PUBLIC_URL;
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_R2_PUBLIC_URL = 'https://pub-test-pickgo.r2.dev';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://qsajuybvglbijwmvxzrj.supabase.co';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_R2_PUBLIC_URL = originalR2Url;
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
  });

  it('resolves r2: prefixed keys against NEXT_PUBLIC_R2_PUBLIC_URL', () => {
    expect(resolveMediaUrl('r2:club-media/club-123/1700000000-uuid.webp')).toBe(
      'https://pub-test-pickgo.r2.dev/club-media/club-123/1700000000-uuid.webp',
    );
    expect(resolveMediaUrl('r2:/public-assets/avatars/user-1.webp')).toBe(
      'https://pub-test-pickgo.r2.dev/public-assets/avatars/user-1.webp',
    );
  });

  it('returns full http/https URLs unchanged', () => {
    const supabaseFull =
      'https://qsajuybvglbijwmvxzrj.supabase.co/storage/v1/object/public/public-assets/avatars/old.jpg';
    expect(resolveMediaUrl(supabaseFull)).toBe(supabaseFull);
    expect(resolveMediaUrl('https://lh3.googleusercontent.com/a/avatar')).toBe(
      'https://lh3.googleusercontent.com/a/avatar',
    );
  });

  it('resolves legacy relative Supabase Storage paths with bucket fallback', () => {
    expect(resolveMediaUrl('avatars/user-1/avatar.webp')).toBe(
      'https://qsajuybvglbijwmvxzrj.supabase.co/storage/v1/object/public/public-assets/avatars/user-1/avatar.webp',
    );
    expect(resolveMediaUrl('club-1/photo.webp', 'club-media')).toBe(
      'https://qsajuybvglbijwmvxzrj.supabase.co/storage/v1/object/public/club-media/club-1/photo.webp',
    );
  });

  it('returns null for empty or nullish inputs', () => {
    expect(resolveMediaUrl(null)).toBeNull();
    expect(resolveMediaUrl(undefined)).toBeNull();
    expect(resolveMediaUrl('   ')).toBeNull();
  });
});

describe('getR2S3Client presigned PUT compatibility', () => {
  const envBackup = {
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_ENDPOINT: process.env.R2_ENDPOINT,
    R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
    NEXT_PUBLIC_R2_PUBLIC_URL: process.env.NEXT_PUBLIC_R2_PUBLIC_URL,
  };

  afterEach(() => {
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('omits empty CRC32 checksum and content-length from signed headers for browser PUT', async () => {
    process.env.R2_ACCESS_KEY_ID = 'test-access-key';
    process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key';
    process.env.R2_ENDPOINT = 'https://example-account.r2.cloudflarestorage.com';
    process.env.R2_BUCKET_NAME = 'pickgo-media';
    process.env.NEXT_PUBLIC_R2_PUBLIC_URL = 'https://pub-test-pickgo.r2.dev';

    const s3 = getR2S3Client();
    const cmd = new PutObjectCommand({
      Bucket: 'pickgo-media',
      Key: 'club-media/club-1/feed/sample.webp',
      ContentType: 'image/webp',
    });

    const signed = await getSignedUrl(s3, cmd, { expiresIn: 120 });
    const parsed = new URL(signed);
    expect(parsed.searchParams.has('x-amz-checksum-crc32')).toBe(false);
    expect(parsed.searchParams.has('x-amz-sdk-checksum-algorithm')).toBe(false);
    const signedHeaders = parsed.searchParams.get('X-Amz-SignedHeaders') ?? '';
    expect(signedHeaders).not.toContain('content-length');
  });
});
