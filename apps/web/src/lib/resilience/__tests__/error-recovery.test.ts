import { describe, expect, it, vi } from 'vitest';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_STORAGE_KEY,
  formatDiagnosticErrorCode,
  isChunkLoadError,
  isTransientNetworkError,
  safeSupabaseQuery,
  tryAutoRecoverChunkError,
} from '../error-recovery';

describe('Error recovery & resilience helpers', () => {
  it('detects ChunkLoadError and iOS Safari module script failures accurately', () => {
    const chunkErr = new Error('Loading chunk 4821 failed.');
    chunkErr.name = 'ChunkLoadError';
    expect(isChunkLoadError(chunkErr)).toBe(true);

    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('Failed to find Server Action "abc123"'))).toBe(true);

    expect(isChunkLoadError(new Error('Row violates RLS policy'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it('guards ChunkLoadError auto-reload behind a 15-second sessionStorage cooldown', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    expect(tryAutoRecoverChunkError(mockStorage, 100_000)).toBe(true);
    expect(store.get(CHUNK_RELOAD_STORAGE_KEY)).toBe('100000');

    // Within 15s cooldown: must NOT reload again
    expect(tryAutoRecoverChunkError(mockStorage, 100_000 + 5_000)).toBe(false);
    expect(tryAutoRecoverChunkError(mockStorage, 100_000 + CHUNK_RELOAD_COOLDOWN_MS)).toBe(false);

    // After 15s window expires: allowed again
    expect(
      tryAutoRecoverChunkError(mockStorage, 100_000 + CHUNK_RELOAD_COOLDOWN_MS + 1),
    ).toBe(true);

    // Null or failing storage safely returns false without throwing
    expect(tryAutoRecoverChunkError(null, 200_000)).toBe(false);
    expect(
      tryAutoRecoverChunkError(
        {
          getItem: () => {
            throw new Error('SecurityError');
          },
          setItem: () => {},
        },
        200_000,
      ),
    ).toBe(false);
  });

  it('formats error digest or first 60 characters of message cleanly', () => {
    expect(formatDiagnosticErrorCode({ digest: 'NEXT_HTTP_500_XYZ', message: 'boom' })).toBe(
      'NEXT_HTTP_500_XYZ',
    );
    const longMsg = 'canceling statement due to statement timeout on tournaments table query extra text';
    const formatted = formatDiagnosticErrorCode({ message: longMsg });
    expect(formatted.length).toBe(60);
    expect(formatted).toBe(longMsg.slice(0, 60));
    expect(formatDiagnosticErrorCode(null)).toBe('UNKNOWN');
  });

  it('retries transient network errors once via safeSupabaseQuery and falls back safely without throwing', async () => {
    expect(isTransientNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isTransientNetworkError({ message: 'canceling statement due to statement timeout' })).toBe(
      true,
    );
    expect(isTransientNetworkError({ message: 'permission denied for table x' })).toBe(false);

    // Fails once with transient error, then succeeds on 2nd try
    const retrySpy = vi
      .fn<() => Promise<{ data: string[] | null; error: unknown }>>()
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValueOnce({ data: ['ok'], error: null });

    const recovered = await safeSupabaseQuery(retrySpy, [], { delayMs: 0 });
    expect(recovered.data).toEqual(['ok']);
    expect(recovered.error).toBeNull();
    expect(recovered.retried).toBe(true);
    expect(retrySpy).toHaveBeenCalledTimes(2);

    // Non-transient error falls back cleanly on 1st attempt without retrying
    const nonRetrySpy = vi
      .fn<() => Promise<{ data: string[] | null; error: unknown }>>()
      .mockResolvedValueOnce({ data: null, error: { message: 'column missing' } });

    const degraded = await safeSupabaseQuery(nonRetrySpy, ['fallback'], { delayMs: 0 });
    expect(degraded.data).toEqual(['fallback']);
    expect(degraded.retried).toBe(false);
    expect(nonRetrySpy).toHaveBeenCalledTimes(1);
  });
});
