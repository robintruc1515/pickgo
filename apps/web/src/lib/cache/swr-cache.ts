'use client';

interface CacheEntry<T> {
  data: T;
  ts: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const DEFAULT_TTL_MS = 45_000;

/**
 * Lightweight Stale-While-Revalidate cache (memory + sessionStorage)
 * for instant 0ms tab-switch hydration before background revalidation completes.
 */
export function getSwrCache<T>(key: string, ttlMs = DEFAULT_TTL_MS): T | null {
  const mem = memoryCache.get(key);
  if (mem && Date.now() - mem.ts < ttlMs) {
    return mem.data as T;
  }

  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(`pickgo_swr:${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (!parsed || typeof parsed.ts !== 'number') return null;
    if (Date.now() - parsed.ts >= ttlMs) {
      window.sessionStorage.removeItem(`pickgo_swr:${key}`);
      return null;
    }
    memoryCache.set(key, parsed);
    return parsed.data;
  } catch {
    return null;
  }
}

export function setSwrCache<T>(key: string, data: T): void {
  const entry: CacheEntry<T> = { data, ts: Date.now() };
  memoryCache.set(key, entry);

  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(`pickgo_swr:${key}`, JSON.stringify(entry));
  } catch {
    // Ignore quota exceeded / private browsing errors
  }
}

export function clearSwrCache(keyPrefix?: string): void {
  if (!keyPrefix) {
    memoryCache.clear();
    return;
  }
  for (const k of memoryCache.keys()) {
    if (k.startsWith(keyPrefix)) memoryCache.delete(k);
  }
}
