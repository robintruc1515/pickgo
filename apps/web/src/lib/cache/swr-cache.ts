'use client';

import { getCached, invalidateCache, setCached } from '../client-cache';

const DEFAULT_TTL_MS = 45_000;

/**
 * Lightweight Stale-While-Revalidate cache (memory + sessionStorage)
 * for instant 0ms tab-switch hydration before background revalidation completes.
 */
export function getSwrCache<T>(key: string, ttlMs = DEFAULT_TTL_MS): T | null {
  return getCached<T>(key, ttlMs);
}

export function setSwrCache<T>(key: string, data: T): void {
  setCached<T>(key, data, true);
}

export function clearSwrCache(keyPrefix?: string): void {
  invalidateCache(keyPrefix);
}
