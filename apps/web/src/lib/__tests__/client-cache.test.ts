import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildRankingsCacheKey,
  getCached,
  invalidateCache,
  setCached,
} from '../client-cache';
import { clearSwrCache, getSwrCache, setSwrCache } from '../cache/swr-cache';

describe('client-cache', () => {
  afterEach(() => {
    invalidateCache();
    vi.useRealTimers();
  });

  it('stores and retrieves cached values before TTL expires', () => {
    setCached('tab:clubs', [{ id: '1', name: 'PickGo' }]);
    expect(getCached<Array<{ id: string }>>('tab:clubs', 60_000)).toEqual([
      { id: '1', name: 'PickGo' },
    ]);
  });

  it('expires entries after TTL', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T00:00:00Z'));
    setCached('tab:feed', { count: 10 });

    vi.advanceTimersByTime(60_001);
    expect(getCached('tab:feed', 60_000)).toBeNull();
  });

  it('invalidates only matching prefixes when provided', () => {
    setCached('rankings:pvna', { rows: [1] });
    setCached('rankings:ppa', { rows: [2] });
    setCached('stories:c1', [{ id: 's1' }]);

    invalidateCache('rankings:');

    expect(getCached('rankings:pvna')).toBeNull();
    expect(getCached('rankings:ppa')).toBeNull();
    expect(getCached('stories:c1')).toEqual([{ id: 's1' }]);
  });

  it('builds deterministic and distinct keys for rankings filters', () => {
    const k1 = buildRankingsCacheKey({
      sourceKey: 'pvna_vietnam',
      categoryKey: 'singles_men',
      rangeKey: 'all',
      regionFilter: null,
      provinceFilter: null,
      offset: 0,
    });
    const k2 = buildRankingsCacheKey({
      sourceKey: 'pvna_vietnam',
      categoryKey: 'singles_men',
      rangeKey: 'all',
      regionFilter: 'central',
      provinceFilter: 'da_nang',
      offset: 0,
    });
    const k3 = buildRankingsCacheKey({
      sourceKey: 'pvna_vietnam',
      categoryKey: 'singles_men',
      rangeKey: 'all',
      regionFilter: null,
      provinceFilter: null,
      offset: 50,
    });

    expect(k1).toBe(
      buildRankingsCacheKey({
        sourceKey: 'pvna_vietnam',
        categoryKey: 'singles_men',
      }),
    );
    expect(k1).not.toBe(k2);
    expect(k1).not.toBe(k3);
  });

  it('supports backwards-compatible swr-cache wrappers', () => {
    setSwrCache('notifications:u1', { unreadCount: 3 });
    expect(getSwrCache<{ unreadCount: number }>('notifications:u1')).toEqual({
      unreadCount: 3,
    });

    clearSwrCache('notifications:');
    expect(getSwrCache('notifications:u1')).toBeNull();
  });
});
