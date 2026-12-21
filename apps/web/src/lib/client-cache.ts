'use client';

interface CacheEntry<T> {
  data: T;
  ts: number;
}

const MAX_MEMORY_ENTRIES = 120;
const SESSION_PREFIX = 'pickgo_swr:';
const memoryCache = new Map<string, CacheEntry<unknown>>();

function evictIfNeeded(): void {
  if (memoryCache.size <= MAX_MEMORY_ENTRIES) return;
  // Map preserves insertion order; drop oldest entries first
  const overflow = memoryCache.size - MAX_MEMORY_ENTRIES;
  const iter = memoryCache.keys();
  for (let i = 0; i < overflow; i += 1) {
    const next = iter.next();
    if (next.done) break;
    memoryCache.delete(next.value);
  }
}

/**
 * Lightweight in-memory SWR cache with optional sessionStorage persistence.
 * Powers instant 0ms tab/filter switching without hanging grey skeletons.
 */
export function getCached<T>(key: string, ttlMs = 60_000): T | null {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem) {
    if (now - mem.ts < ttlMs) {
      return mem.data as T;
    }
    memoryCache.delete(key);
  }

  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (!parsed || typeof parsed.ts !== 'number') return null;
    if (now - parsed.ts >= ttlMs) {
      window.sessionStorage.removeItem(`${SESSION_PREFIX}${key}`);
      return null;
    }
    memoryCache.set(key, parsed);
    evictIfNeeded();
    return parsed.data;
  } catch {
    return null;
  }
}

export function setCached<T>(key: string, data: T, persistSession = false): void {
  const entry: CacheEntry<T> = { data, ts: Date.now() };
  // Re-insert to keep LRU-like recency order
  memoryCache.delete(key);
  memoryCache.set(key, entry);
  evictIfNeeded();

  if (!persistSession || typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(`${SESSION_PREFIX}${key}`, JSON.stringify(entry));
  } catch {
    // Ignore quota exceeded / private browsing errors
  }
}

export function invalidateCache(prefix?: string): void {
  if (!prefix) {
    memoryCache.clear();
    if (typeof window !== 'undefined') {
      try {
        const toRemove: string[] = [];
        for (let i = 0; i < window.sessionStorage.length; i += 1) {
          const k = window.sessionStorage.key(i);
          if (k && k.startsWith(SESSION_PREFIX)) toRemove.push(k);
        }
        for (const k of toRemove) window.sessionStorage.removeItem(k);
      } catch {
        // Ignore storage errors
      }
    }
    return;
  }

  for (const k of Array.from(memoryCache.keys())) {
    if (k.startsWith(prefix)) memoryCache.delete(k);
  }
  if (typeof window !== 'undefined') {
    try {
      const targetPrefix = `${SESSION_PREFIX}${prefix}`;
      const toRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(targetPrefix)) toRemove.push(k);
      }
      for (const k of toRemove) window.sessionStorage.removeItem(k);
    } catch {
      // Ignore storage errors
    }
  }
}

export function buildRankingsCacheKey(params: {
  sourceKey: string;
  categoryKey: string;
  search?: string;
  rangeKey?: string;
  regionFilter?: string | null;
  provinceFilter?: string | null;
  internationalOnly?: boolean;
  offset?: number;
}): string {
  const s = (params.search ?? '').trim().toLowerCase();
  const range = params.rangeKey ?? 'all';
  const region = params.regionFilter ?? '';
  const province = params.provinceFilter ?? '';
  const intl = params.internationalOnly ? '1' : '0';
  const offset = params.offset ?? 0;
  return `rankings:${params.sourceKey}|${params.categoryKey}|${s}|${range}|${region}|${province}|${intl}|${offset}`;
}
