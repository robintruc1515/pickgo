import { createClient } from '../supabase/client';
import { buildR2PublicUrl } from '../r2/config';

export interface StorageSignBucketApi {
  createSignedUrl: (
    path: string,
    expiresIn: number,
  ) => Promise<{ data: { signedUrl: string } | null; error?: unknown }>;
  createSignedUrls?: (
    paths: string[],
    expiresIn: number,
  ) => Promise<{
    data: Array<{ path?: string | null; signedUrl?: string | null; error?: unknown }> | null;
    error?: unknown;
  }>;
}

export interface StorageSignClient {
  storage: {
    from: (bucket: string) => StorageSignBucketApi;
  };
}

export interface BatchSignOptions {
  supabase?: StorageSignClient;
  expiresIn?: number;
}

interface PendingWaiter {
  resolve: (url: string | null) => void;
}

interface PendingBucketQueue {
  bucket: string;
  expiresIn: number;
  supabase: StorageSignClient;
  timer: ReturnType<typeof setTimeout> | null;
  paths: Map<string, PendingWaiter[]>;
}

const MICRO_BATCH_WINDOW_MS = 30;
const MAX_BATCH_SIZE = 50;
const MAX_CACHE_ENTRIES = 1500;
const MAX_CACHE_TTL_MS = 45 * 60 * 1000;
const FAILURE_COOLDOWN_MS = 20 * 1000;

// Browser-only caches, cooldowns, in-flight dedupe, and micro-batch queues.
// NEVER shared during SSR (typeof window === 'undefined') to prevent cross-user leakage.
const urlCache = new Map<string, { url: string; expiresAt: number }>();
const failureCooldown = new Map<string, number>();
const inFlightMap = new Map<string, Promise<string | null>>();
const pendingQueues = new Map<string, PendingBucketQueue>();

function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined';
}

function makeCacheKey(bucket: string, path: string): string {
  return `${bucket}::${path}`;
}

function getEffectiveCacheTtlMs(expiresInSeconds: number): number {
  const bufferedMs = Math.max(30_000, (expiresInSeconds - 300) * 1000);
  return Math.min(MAX_CACHE_TTL_MS, bufferedMs);
}

/**
 * Returns true if the stored path is already a direct/public URL (`r2:`, HTTP(S),
 * blob, data, or app-relative static path) that must NEVER hit Supabase createSignedUrl(s).
 */
export function isDirectStorageUrl(pathOrUrl: string | null | undefined): boolean {
  if (!pathOrUrl) return false;
  const trimmed = pathOrUrl.trim();
  return (
    trimmed.startsWith('r2:') ||
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('/')
  );
}

function resolveDirectUrl(pathOrUrl: string, bucket: string): string | null {
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('r2:')) {
    const objectKey = trimmed.slice(3).replace(/^\/+/, '');
    return objectKey ? buildR2PublicUrl(objectKey) : null;
  }
  if (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const cleanPath = trimmed.replace(/^\/+/, '');
  if (!supabaseUrl) return cleanPath;
  return `${supabaseUrl}/storage/v1/object/public/${bucket}/${cleanPath}`;
}

function getCachedUrl(bucket: string, path: string): string | null {
  if (!isBrowserRuntime()) return null;
  const key = makeCacheKey(bucket, path);
  const entry = urlCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    urlCache.delete(key);
    return null;
  }
  return entry.url;
}

function setCachedUrl(bucket: string, path: string, url: string, expiresInSeconds: number): void {
  if (!isBrowserRuntime() || !path || !url) return;
  const key = makeCacheKey(bucket, path);
  if (urlCache.size >= MAX_CACHE_ENTRIES && !urlCache.has(key)) {
    const oldestKey = urlCache.keys().next().value;
    if (oldestKey !== undefined) {
      urlCache.delete(oldestKey);
    }
  }
  urlCache.set(key, {
    url,
    expiresAt: Date.now() + getEffectiveCacheTtlMs(expiresInSeconds),
  });
  failureCooldown.delete(key);
}

function isInFailureCooldown(bucket: string, path: string): boolean {
  if (!isBrowserRuntime()) return false;
  const key = makeCacheKey(bucket, path);
  const until = failureCooldown.get(key);
  if (until === undefined) return false;
  if (until <= Date.now()) {
    failureCooldown.delete(key);
    return false;
  }
  return true;
}

function markFailureCooldown(bucket: string, path: string): void {
  if (!isBrowserRuntime()) return;
  const key = makeCacheKey(bucket, path);
  failureCooldown.set(key, Date.now() + FAILURE_COOLDOWN_MS);
}

function getClient(options?: BatchSignOptions): StorageSignClient {
  return options?.supabase ?? (createClient() as unknown as StorageSignClient);
}

/**
 * Clears caches, failure cooldowns, in-flight promises, and queued micro-batch timers.
 * Primarily for unit tests and manual cache resets.
 */
export function clearSignedUrlBatcherState(): void {
  for (const queue of pendingQueues.values()) {
    if (queue.timer !== null) {
      clearTimeout(queue.timer);
      queue.timer = null;
    }
  }
  pendingQueues.clear();
  urlCache.clear();
  failureCooldown.clear();
  inFlightMap.clear();
}

async function signChunk(
  supabase: StorageSignClient,
  bucket: string,
  chunkPaths: string[],
  expiresIn: number,
): Promise<Map<string, string | null>> {
  const outcomes = new Map<string, string | null>();
  if (chunkPaths.length === 0) return outcomes;

  const bucketApi = supabase.storage.from(bucket);

  try {
    if (typeof bucketApi.createSignedUrls === 'function') {
      const { data, error } = await bucketApi.createSignedUrls(chunkPaths, expiresIn);
      if (error || !Array.isArray(data)) {
        for (const p of chunkPaths) {
          outcomes.set(p, null);
          markFailureCooldown(bucket, p);
        }
        return outcomes;
      }

      const returned = new Map<string, string | null>();
      for (const entry of data) {
        const entryPath = entry?.path?.trim();
        if (!entryPath) continue;
        if (!entry.error && entry.signedUrl) {
          returned.set(entryPath, entry.signedUrl);
          setCachedUrl(bucket, entryPath, entry.signedUrl, expiresIn);
        } else {
          returned.set(entryPath, null);
          markFailureCooldown(bucket, entryPath);
        }
      }

      for (const p of chunkPaths) {
        if (returned.has(p)) {
          outcomes.set(p, returned.get(p) ?? null);
        } else {
          outcomes.set(p, null);
          markFailureCooldown(bucket, p);
        }
      }
      return outcomes;
    }

    // Fallback for minimal mock clients without `createSignedUrls`
    await Promise.all(
      chunkPaths.map(async (p) => {
        try {
          const { data, error } = await bucketApi.createSignedUrl(p, expiresIn);
          if (!error && data?.signedUrl) {
            outcomes.set(p, data.signedUrl);
            setCachedUrl(bucket, p, data.signedUrl, expiresIn);
          } else {
            outcomes.set(p, null);
            markFailureCooldown(bucket, p);
          }
        } catch {
          outcomes.set(p, null);
          markFailureCooldown(bucket, p);
        }
      }),
    );
    return outcomes;
  } catch {
    for (const p of chunkPaths) {
      outcomes.set(p, null);
      markFailureCooldown(bucket, p);
    }
    return outcomes;
  }
}

async function flushQueue(queueKey: string): Promise<void> {
  const queue = pendingQueues.get(queueKey);
  if (!queue) return;
  pendingQueues.delete(queueKey);
  if (queue.timer !== null) {
    clearTimeout(queue.timer);
    queue.timer = null;
  }

  const entries = Array.from(queue.paths.entries());
  if (entries.length === 0) return;

  for (let i = 0; i < entries.length; i += MAX_BATCH_SIZE) {
    const slice = entries.slice(i, i + MAX_BATCH_SIZE);
    const chunkPaths = slice.map(([path]) => path);
    const outcomes = await signChunk(queue.supabase, queue.bucket, chunkPaths, queue.expiresIn);

    for (const [path, waiters] of slice) {
      const resolvedUrl = outcomes.get(path) ?? null;
      inFlightMap.delete(makeCacheKey(queue.bucket, path));
      for (const waiter of waiters) {
        waiter.resolve(resolvedUrl);
      }
    }
  }
}

/**
 * Resolves a single storage path with:
 * - Instant 0ms pass-through for `r2:`, HTTP(S), blob, data, and `/` paths.
 * - Browser-only 45-minute TTL cache (for 3600s expiry) & 20s failure cooldown (anti-544 storm).
 * - In-flight deduplication and 30ms micro-batching into `createSignedUrls` (max 50 paths/batch).
 */
export async function getBatchedSignedUrl(
  bucket: string,
  pathOrUrl: string | null | undefined,
  options?: BatchSignOptions,
): Promise<string | null> {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;

  if (isDirectStorageUrl(trimmed)) {
    return resolveDirectUrl(trimmed, bucket);
  }

  const expiresIn = options?.expiresIn ?? 3600;
  const supabase = getClient(options);

  // SSR guard: never share queues/caches across server requests
  if (!isBrowserRuntime()) {
    const outcomes = await signChunk(supabase, bucket, [trimmed], expiresIn);
    return outcomes.get(trimmed) ?? null;
  }

  const cached = getCachedUrl(bucket, trimmed);
  if (cached) return cached;

  if (isInFailureCooldown(bucket, trimmed)) {
    return null;
  }

  const key = makeCacheKey(bucket, trimmed);
  const existingPromise = inFlightMap.get(key);
  if (existingPromise) {
    return existingPromise;
  }

  const queueKey = `${bucket}::${expiresIn}`;
  let queue = pendingQueues.get(queueKey);
  if (!queue) {
    queue = {
      bucket,
      expiresIn,
      supabase,
      timer: null,
      paths: new Map(),
    };
    pendingQueues.set(queueKey, queue);
  } else {
    queue.supabase = supabase;
  }

  const promise = new Promise<string | null>((resolve) => {
    const waiters = queue!.paths.get(trimmed) ?? [];
    waiters.push({ resolve });
    queue!.paths.set(trimmed, waiters);
  });

  inFlightMap.set(key, promise);

  if (queue.paths.size >= MAX_BATCH_SIZE) {
    void flushQueue(queueKey);
  } else if (queue.timer === null) {
    queue.timer = setTimeout(() => {
      void flushQueue(queueKey);
    }, MICRO_BATCH_WINDOW_MS);
  }

  return promise;
}

/**
 * Resolves a batch of paths immediately in chunks of 50 (reusing cache, cooldown,
 * and in-flight promises).
 */
export async function getBatchedSignedUrls(
  bucket: string,
  paths: Array<string | null | undefined>,
  options?: BatchSignOptions,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const uniquePaths = new Set<string>();
  for (const raw of paths) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (trimmed) uniquePaths.add(trimmed);
  }

  if (uniquePaths.size === 0) return result;

  const expiresIn = options?.expiresIn ?? 3600;
  const supabase = getClient(options);
  const toJoin: Array<{ path: string; promise: Promise<string | null> }> = [];
  const toSign: string[] = [];

  for (const path of uniquePaths) {
    if (isDirectStorageUrl(path)) {
      const direct = resolveDirectUrl(path, bucket);
      if (direct) result.set(path, direct);
      continue;
    }

    if (isBrowserRuntime()) {
      const cached = getCachedUrl(bucket, path);
      if (cached) {
        result.set(path, cached);
        continue;
      }
      if (isInFailureCooldown(bucket, path)) {
        continue;
      }
      const existing = inFlightMap.get(makeCacheKey(bucket, path));
      if (existing) {
        toJoin.push({ path, promise: existing });
        continue;
      }
    }

    toSign.push(path);
  }

  const tasks: Array<Promise<void>> = [];

  if (toJoin.length > 0) {
    tasks.push(
      Promise.all(
        toJoin.map(async ({ path, promise }) => {
          const url = await promise;
          if (url) result.set(path, url);
        }),
      ).then(() => undefined),
    );
  }

  for (let i = 0; i < toSign.length; i += MAX_BATCH_SIZE) {
    const chunk = toSign.slice(i, i + MAX_BATCH_SIZE);
    const chunkPromise = signChunk(supabase, bucket, chunk, expiresIn);

    if (isBrowserRuntime()) {
      for (const path of chunk) {
        const key = makeCacheKey(bucket, path);
        const itemPromise = chunkPromise
          .then((outcomes) => outcomes.get(path) ?? null)
          .finally(() => {
            inFlightMap.delete(key);
          });
        inFlightMap.set(key, itemPromise);
      }
    }

    tasks.push(
      chunkPromise.then((outcomes) => {
        for (const [path, url] of outcomes.entries()) {
          if (url) result.set(path, url);
        }
      }),
    );
  }

  if (tasks.length > 0) {
    await Promise.all(tasks);
  }

  return result;
}
