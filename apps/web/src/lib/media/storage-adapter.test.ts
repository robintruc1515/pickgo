import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  resolveContentType,
  resolveMediaUrl,
  uploadMediaToR2,
} from './storage-adapter';
import {
  getR2PublicBaseUrl,
  isClientR2Configured,
  isR2Configured,
  normalizeR2Endpoint,
} from '../r2/config';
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

describe('R2 config Next.js client bundle safety & endpoint normalization', () => {
  const envBackup = {
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_ENDPOINT: process.env.R2_ENDPOINT,
    R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
    NEXT_PUBLIC_R2_PUBLIC_URL: process.env.NEXT_PUBLIC_R2_PUBLIC_URL,
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('uses static literal process.env.NEXT_PUBLIC_R2_PUBLIC_URL (never dynamic process.env[name])', () => {
    const configSource = fs
      .readFileSync(path.resolve(__dirname, '../r2/config.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(configSource).toContain('process.env.NEXT_PUBLIC_R2_PUBLIC_URL');
    expect(configSource).not.toMatch(/process\.env\[/);
  });

  it('detects R2 on the client from NEXT_PUBLIC_R2_PUBLIC_URL alone without server secrets', () => {
    delete process.env.R2_ACCESS_KEY_ID;
    delete process.env.R2_SECRET_ACCESS_KEY;
    process.env.NEXT_PUBLIC_R2_PUBLIC_URL = 'https://pub-test-pickgo.r2.dev/';

    vi.stubGlobal('window', {});
    expect(getR2PublicBaseUrl()).toBe('https://pub-test-pickgo.r2.dev');
    expect(isClientR2Configured()).toBe(true);
    expect(isR2Configured()).toBe(true);
  });

  it('normalizes R2_ENDPOINT trailing slash and accidental /<bucketName> suffix', () => {
    expect(
      normalizeR2Endpoint(
        'https://acct.r2.cloudflarestorage.com/pickgo-media/',
        'pickgo-media',
      ),
    ).toBe('https://acct.r2.cloudflarestorage.com');
    expect(
      normalizeR2Endpoint('https://acct.r2.cloudflarestorage.com/', 'pickgo-media'),
    ).toBe('https://acct.r2.cloudflarestorage.com');
  });

  it('strips codec parameters when resolving upload Content-Type', () => {
    const blob = new Blob(['video'], { type: 'video/mp4;codecs=avc1' });
    expect(resolveContentType(blob)).toBe('video/mp4');
  });
});

describe('uploadMediaToR2 presign + PUT routing & production safety', () => {
  const originalFetch = globalThis.fetch;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalR2PublicUrl = process.env.NEXT_PUBLIC_R2_PUBLIC_URL;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
    process.env.NEXT_PUBLIC_R2_PUBLIC_URL = originalR2PublicUrl;
    vi.restoreAllMocks();
  });

  it('always calls POST /api/media/presign and PUTs directly to R2 even if client env was empty', async () => {
    delete process.env.NEXT_PUBLIC_R2_PUBLIC_URL;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            uploadUrl: 'https://acct.r2.cloudflarestorage.com/pickgo-media/key.webp?X-Amz-Signature=123',
            storagePath: 'r2:club-media/club-1/feed/key.webp',
            publicUrl: 'https://pub-test.r2.dev/club-media/club-1/feed/key.webp',
            contentType: 'image/webp',
            headers: { 'Content-Type': 'image/webp' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const blob = new Blob(['webp-bytes'], { type: 'image/webp' });
    const res = await uploadMediaToR2(blob, {
      scope: 'club-media',
      folder: 'club-1/feed',
      clubId: 'club-1',
    });

    expect(res).toEqual({
      path: 'r2:club-media/club-1/feed/key.webp',
      publicUrl: 'https://pub-test.r2.dev/club-media/club-1/feed/key.webp',
      provider: 'r2',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/media/presign');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('r2.cloudflarestorage.com');
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      method: 'PUT',
      mode: 'cors',
      credentials: 'omit',
      headers: { 'Content-Type': 'image/webp' },
    });
  });

  it('logs and throws clear diagnostics on PUT CORS/Signature failure instead of falling back to Supabase', async () => {
    process.env.NEXT_PUBLIC_R2_PUBLIC_URL = 'https://pub-test.r2.dev';
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            uploadUrl: 'https://acct.r2.cloudflarestorage.com/pickgo-media/key.webp',
            storagePath: 'r2:public-assets/avatars/u1/key.webp',
            publicUrl: 'https://pub-test.r2.dev/public-assets/avatars/u1/key.webp',
            contentType: 'image/webp',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          '<Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match</Message></Error>',
          { status: 403 },
        ),
      );

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(
      uploadMediaToR2(new Blob(['img'], { type: 'image/webp' }), {
        scope: 'public-assets',
        folder: 'avatars/u1',
      }),
    ).rejects.toThrow(/HTTP 403 - SignatureDoesNotMatch/);

    expect(errSpy).toHaveBeenCalledWith(
      '[R2 Upload] PUT failed:',
      expect.objectContaining({
        category: 'SIGNATURE_MISMATCH',
        status: 403,
        r2Code: 'SignatureDoesNotMatch',
      }),
    );
  });

  it('never silently falls back to Supabase in production if presign returns 503', async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: 'R2_NOT_CONFIGURED',
          message: 'Cloudflare R2 chưa được cấu hình đầy đủ trên máy chủ.',
        }),
        { status: 503 },
      ),
    ) as unknown as typeof fetch;

    await expect(
      uploadMediaToR2(new Blob(['img'], { type: 'image/webp' }), {
        scope: 'public-assets',
        folder: 'avatars/u1',
      }),
    ).rejects.toThrow(/Cloudflare R2 chưa được cấu hình/);

    expect(errSpy).toHaveBeenCalled();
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

  it('generates path-style URL (no bucket subdomain) and omits automatic CRC32/content-length headers for iOS Safari PUT', async () => {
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

    const signed = await getSignedUrl(s3, cmd, {
      expiresIn: 300,
      signableHeaders: new Set(['host', 'content-type']),
    });
    const parsed = new URL(signed);
    expect(parsed.hostname).toBe('example-account.r2.cloudflarestorage.com');
    expect(parsed.pathname).toBe('/pickgo-media/club-media/club-1/feed/sample.webp');
    expect(parsed.searchParams.has('x-amz-checksum-crc32')).toBe(false);
    expect(parsed.searchParams.has('x-amz-sdk-checksum-algorithm')).toBe(false);
    const signedHeaders = parsed.searchParams.get('X-Amz-SignedHeaders') ?? '';
    expect(signedHeaders).not.toContain('content-length');
    expect(signedHeaders).not.toContain('cache-control');
  });
});
