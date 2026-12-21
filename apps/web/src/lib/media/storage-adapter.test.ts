import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearClubMediaSignedUrlCache,
  resolveClubMediaDisplayUrl,
  resolveClubMediaDisplayUrlsBatch,
  type ClubMediaStorageClient,
} from './storage-adapter';

function createMockSupabase() {
  const createSignedUrl = vi.fn(async (path: string, _expiresIn: number) => ({
    data: { signedUrl: `https://signed.example/${path}` },
  }));
  const createSignedUrls = vi.fn(async (paths: string[], _expiresIn: number) => ({
    data: paths.map((path) => ({
      path,
      signedUrl: `https://signed.example/batch/${path}`,
    })),
  }));
  const client: ClubMediaStorageClient = {
    storage: {
      from: () => ({
        createSignedUrl,
        createSignedUrls,
      }),
    },
  };
  return { client, createSignedUrl, createSignedUrls };
}

describe('storage-adapter club media signed URL batching & caching', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    clearClubMediaSignedUrlCache();
    vi.stubEnv('NEXT_PUBLIC_R2_PUBLIC_URL', 'https://cdn.pickgo.test');
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error restore undefined window for SSR tests
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
    vi.unstubAllEnvs();
    clearClubMediaSignedUrlCache();
  });

  it('resolves direct R2 and HTTP(S) URLs synchronously with zero storage signing calls', async () => {
    const { client, createSignedUrl, createSignedUrls } = createMockSupabase();
    const map = await resolveClubMediaDisplayUrlsBatch(client, [
      'r2:club-media/abc.webp',
      'https://example.com/photo.jpg',
      'blob:https://pickgo.live/1234',
      null,
      '   ',
    ]);

    expect(map.get('r2:club-media/abc.webp')).toBe('https://cdn.pickgo.test/club-media/abc.webp');
    expect(map.get('https://example.com/photo.jpg')).toBe('https://example.com/photo.jpg');
    expect(map.get('blob:https://pickgo.live/1234')).toBe('blob:https://pickgo.live/1234');
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(createSignedUrls).not.toHaveBeenCalled();
  });

  it('deduplicates paths and calls createSignedUrls ONCE for multiple legacy paths', async () => {
    // @ts-expect-error simulate browser runtime
    globalThis.window = {};
    const { client, createSignedUrl, createSignedUrls } = createMockSupabase();

    const map = await resolveClubMediaDisplayUrlsBatch(client, [
      'club-1/a.webp',
      'club-1/b.webp',
      'club-1/a.webp',
      ' club-1/b.webp ',
      'r2:club-media/direct.webp',
    ]);

    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(createSignedUrls).toHaveBeenCalledWith(['club-1/a.webp', 'club-1/b.webp'], 3600);
    expect(map.get('club-1/a.webp')).toBe('https://signed.example/batch/club-1/a.webp');
    expect(map.get('club-1/b.webp')).toBe('https://signed.example/batch/club-1/b.webp');
    expect(map.get('r2:club-media/direct.webp')).toBe(
      'https://cdn.pickgo.test/club-media/direct.webp',
    );
  });

  it('hits browser TTL cache on repeated batch and single lookups', async () => {
    // @ts-expect-error simulate browser runtime
    globalThis.window = {};
    const { client, createSignedUrl, createSignedUrls } = createMockSupabase();

    await resolveClubMediaDisplayUrlsBatch(client, ['club-1/a.webp', 'club-1/b.webp']);
    expect(createSignedUrls).toHaveBeenCalledTimes(1);

    const secondBatch = await resolveClubMediaDisplayUrlsBatch(client, [
      'club-1/a.webp',
      'club-1/b.webp',
    ]);
    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(secondBatch.get('club-1/a.webp')).toBe('https://signed.example/batch/club-1/a.webp');

    const single = await resolveClubMediaDisplayUrl(client, 'club-1/a.webp');
    expect(single).toBe('https://signed.example/batch/club-1/a.webp');
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('bypasses cache on the server (window === undefined) to prevent cross-user leakage', async () => {
    // @ts-expect-error simulate SSR runtime
    delete globalThis.window;
    const { client, createSignedUrls } = createMockSupabase();

    await resolveClubMediaDisplayUrlsBatch(client, ['club-1/secret.webp']);
    await resolveClubMediaDisplayUrlsBatch(client, ['club-1/secret.webp']);

    expect(createSignedUrls).toHaveBeenCalledTimes(2);
  });
});
