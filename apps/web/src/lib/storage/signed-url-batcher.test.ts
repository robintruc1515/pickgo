import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSignedUrlBatcherState,
  getBatchedSignedUrl,
  getBatchedSignedUrls,
  type StorageSignClient,
} from './signed-url-batcher';

function createMockSupabase(
  handler?: (paths: string[], expiresIn: number) => Promise<{
    data: Array<{ path?: string | null; signedUrl?: string | null; error?: unknown }> | null;
    error?: unknown;
  }>,
) {
  const createSignedUrl = vi.fn(async (path: string, _expiresIn: number) => ({
    data: { signedUrl: `https://signed.example/single/${path}` },
  }));
  const createSignedUrls = vi.fn(
    handler ??
      (async (paths: string[], _expiresIn: number) => ({
        data: paths.map((path) => ({
          path,
          signedUrl: `https://signed.example/batch/${path}`,
        })),
      })),
  );
  const client: StorageSignClient = {
    storage: {
      from: () => ({
        createSignedUrl,
        createSignedUrls,
      }),
    },
  };
  return { client, createSignedUrl, createSignedUrls };
}

describe('signed-url-batcher', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    vi.useFakeTimers();
    clearSignedUrlBatcherState();
    vi.stubEnv('NEXT_PUBLIC_R2_PUBLIC_URL', 'https://cdn.pickgo.test');
    // @ts-expect-error simulate browser runtime
    globalThis.window = {};
  });

  afterEach(() => {
    clearSignedUrlBatcherState();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    if (originalWindow === undefined) {
      // @ts-expect-error restore undefined window for SSR tests
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  it('batches 20 concurrent getBatchedSignedUrl calls into 1 single createSignedUrls call', async () => {
    const { client, createSignedUrl, createSignedUrls } = createMockSupabase();
    const paths = Array.from({ length: 20 }, (_, i) => `club-1/feed/img-${i}-thumb.webp`);

    const promises = paths.map((p) => getBatchedSignedUrl('club-media', p, { supabase: client }));
    await vi.advanceTimersByTimeAsync(35);
    const results = await Promise.all(promises);

    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(createSignedUrls).toHaveBeenCalledWith(paths, 3600);
    expect(results[0]).toBe('https://signed.example/batch/club-1/feed/img-0-thumb.webp');
    expect(results[19]).toBe('https://signed.example/batch/club-1/feed/img-19-thumb.webp');
  });

  it('chunks more than 50 concurrent paths into batches of at most 50', async () => {
    const { client, createSignedUrls } = createMockSupabase();
    const paths = Array.from({ length: 65 }, (_, i) => `club-1/feed/p-${i}.webp`);

    const promise = getBatchedSignedUrls('club-media', paths, { supabase: client });
    const map = await promise;

    expect(createSignedUrls).toHaveBeenCalledTimes(2);
    expect(createSignedUrls.mock.calls[0]?.[0]).toHaveLength(50);
    expect(createSignedUrls.mock.calls[1]?.[0]).toHaveLength(15);
    expect(map.size).toBe(65);
  });

  it('serves repeated lookups from memory cache with 0 network calls within TTL', async () => {
    const { client, createSignedUrls } = createMockSupabase();

    const firstPromise = getBatchedSignedUrl('club-media', 'club-1/feed/a-thumb.webp', {
      supabase: client,
    });
    await vi.advanceTimersByTimeAsync(35);
    const first = await firstPromise;

    const second = await getBatchedSignedUrl('club-media', 'club-1/feed/a-thumb.webp', {
      supabase: client,
    });
    const batchSecond = await getBatchedSignedUrls('club-media', ['club-1/feed/a-thumb.webp'], {
      supabase: client,
    });

    expect(first).toBe('https://signed.example/batch/club-1/feed/a-thumb.webp');
    expect(second).toBe(first);
    expect(batchSecond.get('club-1/feed/a-thumb.webp')).toBe(first);
    expect(createSignedUrls).toHaveBeenCalledTimes(1);
  });

  it('deduplicates identical concurrent in-flight paths into 1 request', async () => {
    const { client, createSignedUrls } = createMockSupabase();

    const p1 = getBatchedSignedUrl('club-media', 'club-1/feed/dup.webp', { supabase: client });
    const p2 = getBatchedSignedUrl('club-media', 'club-1/feed/dup.webp', { supabase: client });
    const p3 = getBatchedSignedUrls('club-media', ['club-1/feed/dup.webp'], { supabase: client });

    await vi.advanceTimersByTimeAsync(35);
    const [r1, r2, m3] = await Promise.all([p1, p2, p3]);

    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(createSignedUrls).toHaveBeenCalledWith(['club-1/feed/dup.webp'], 3600);
    expect(r1).toBe('https://signed.example/batch/club-1/feed/dup.webp');
    expect(r2).toBe(r1);
    expect(m3.get('club-1/feed/dup.webp')).toBe(r1);
  });

  it('returns r2: and https:// URLs synchronously with 0 network calls', async () => {
    const { client, createSignedUrl, createSignedUrls } = createMockSupabase();

    const r2Url = await getBatchedSignedUrl('club-media', 'r2:club-media/feed/new.webp', {
      supabase: client,
    });
    const httpUrl = await getBatchedSignedUrl('club-media', 'https://example.com/pic.webp', {
      supabase: client,
    });

    expect(r2Url).toBe('https://cdn.pickgo.test/club-media/feed/new.webp');
    expect(httpUrl).toBe('https://example.com/pic.webp');
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(createSignedUrls).not.toHaveBeenCalled();
  });

  it('applies a 20s failure cooldown after 544/5xx errors to stop retry storms', async () => {
    const { client, createSignedUrls } = createMockSupabase(async () => ({
      data: null,
      error: { status: 544, message: 'Database timeout' },
    }));

    const firstAttempt = getBatchedSignedUrl('club-media', 'club-1/feed/broken.webp', {
      supabase: client,
    });
    await vi.advanceTimersByTimeAsync(35);
    expect(await firstAttempt).toBeNull();
    expect(createSignedUrls).toHaveBeenCalledTimes(1);

    // Immediate retry within 20s cooldown MUST NOT hit Supabase Storage
    const retryDuringCooldown = await getBatchedSignedUrl(
      'club-media',
      'club-1/feed/broken.webp',
      { supabase: client },
    );
    expect(retryDuringCooldown).toBeNull();
    expect(createSignedUrls).toHaveBeenCalledTimes(1);

    // After cooldown expires, a fresh request is allowed
    await vi.advanceTimersByTimeAsync(21_000);
    const retryAfterCooldown = getBatchedSignedUrl('club-media', 'club-1/feed/broken.webp', {
      supabase: client,
    });
    await vi.advanceTimersByTimeAsync(35);
    await retryAfterCooldown;
    expect(createSignedUrls).toHaveBeenCalledTimes(2);
  });

  it('bypasses shared cache during SSR (window === undefined)', async () => {
    // @ts-expect-error simulate SSR runtime
    delete globalThis.window;
    const { client, createSignedUrls } = createMockSupabase();

    await getBatchedSignedUrl('club-media', 'club-1/feed/ssr.webp', { supabase: client });
    await getBatchedSignedUrl('club-media', 'club-1/feed/ssr.webp', { supabase: client });

    expect(createSignedUrls).toHaveBeenCalledTimes(2);
  });
});
