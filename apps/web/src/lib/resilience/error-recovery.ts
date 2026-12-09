import { isRetryableSupabaseAuthError } from '../auth/login-helpers';

export const CHUNK_RELOAD_STORAGE_KEY = 'pickgo_chunk_reload_ts';
export const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

function extractErrorFields(error: unknown): {
  name: string;
  message: string;
  digest: string;
  status?: number;
} {
  if (!error) {
    return { name: '', message: '', digest: '' };
  }
  if (typeof error === 'string') {
    return { name: '', message: error, digest: '' };
  }
  if (typeof error === 'object') {
    const obj = error as {
      name?: unknown;
      message?: unknown;
      digest?: unknown;
      status?: unknown;
    };
    return {
      name: typeof obj.name === 'string' ? obj.name : '',
      message: typeof obj.message === 'string' ? obj.message : '',
      digest: typeof obj.digest === 'string' ? obj.digest : '',
      status: typeof obj.status === 'number' ? obj.status : undefined,
    };
  }
  return { name: '', message: String(error), digest: '' };
}

/**
 * Detects stale-deploy dynamic import / chunk errors common on iOS Safari & PWA
 * immediately after a new Vercel deployment.
 */
export function isChunkLoadError(error: unknown): boolean {
  const { name, message } = extractErrorFields(error);
  const combined = `${name} ${message}`.toLowerCase();
  if (!combined.trim()) return false;

  return (
    name === 'ChunkLoadError' ||
    combined.includes('chunkloaderror') ||
    combined.includes('loading chunk') ||
    combined.includes('failed to load chunk') ||
    combined.includes('loading css chunk') ||
    combined.includes('importing a module script failed') ||
    combined.includes('failed to fetch dynamically imported module') ||
    combined.includes('failed to find server action') ||
    combined.includes('dynamically imported module')
  );
}

/**
 * Detects temporary network/timeout/5xx errors that merit a quick 1x retry
 * when an iPhone PWA wakes from background.
 */
export function isTransientNetworkError(error: unknown): boolean {
  if (isRetryableSupabaseAuthError(error)) {
    return true;
  }
  const { message, status } = extractErrorFields(error);
  if (typeof status === 'number' && (status === 0 || status >= 500)) {
    return true;
  }
  const msg = message.toLowerCase();
  return (
    msg.includes('statement timeout') ||
    msg.includes('canceling statement') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('fetch failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('networkerror') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('socket hang up')
  );
}

/**
 * Prevents infinite reload loops when auto-recovering `ChunkLoadError` by allowing
 * at most one reload per `CHUNK_RELOAD_COOLDOWN_MS` (15 seconds) in `sessionStorage`.
 */
export function tryAutoRecoverChunkError(
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
  nowMs = Date.now(),
): boolean {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.sessionStorage
        : null;

  if (!targetStorage) return false;

  try {
    const raw = targetStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
    const lastTs = raw ? Number.parseInt(raw, 10) : 0;
    if (Number.isFinite(lastTs) && lastTs > 0 && nowMs - lastTs <= CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    targetStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(nowMs));
    return true;
  } catch {
    // Private browsing or blocked sessionStorage: fail closed (do not risk reload loop)
    return false;
  }
}

/**
 * Produces a compact diagnostic code (`error.digest` or first 60 chars of `error.message`)
 * for display at the bottom of error cards.
 */
export function formatDiagnosticErrorCode(
  error: { digest?: string; name?: string; message?: string } | null | undefined,
): string {
  const { name, message, digest } = extractErrorFields(error);
  if (digest.trim()) {
    return digest.trim().slice(0, 60);
  }
  const cleanMsg = message.replace(/\s+/g, ' ').trim();
  if (cleanMsg) {
    return cleanMsg.slice(0, 60);
  }
  if (name.trim()) {
    return name.trim().slice(0, 60);
  }
  return 'UNKNOWN';
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs a Supabase query safely in Server Components:
 * - Retries 1x after `delayMs` (default 400ms) on transient network/timeout blips.
 * - Never throws; returns `fallback` when the query fails so auxiliary queries
 *   cannot crash the entire page.
 */
export async function safeSupabaseQuery<
  TRes extends { data: unknown; error: unknown },
  TFallback = NonNullable<TRes['data']>,
>(
  fn: () => PromiseLike<TRes>,
  fallback: TFallback,
  options?: { delayMs?: number },
): Promise<{
  data: TFallback extends null ? NonNullable<TRes['data']> | null : NonNullable<TRes['data']>;
  error: unknown | null;
  retried: boolean;
}> {
  const delayMs = options?.delayMs ?? 400;

  const runOnce = async (): Promise<{
    data: TRes['data'] | null;
    error: unknown | null;
    threw: boolean;
  }> => {
    try {
      const res = await fn();
      return { data: res.data, error: res.error ?? null, threw: false };
    } catch (err) {
      return { data: null, error: err, threw: true };
    }
  };

  type ReturnData = TFallback extends null
    ? NonNullable<TRes['data']> | null
    : NonNullable<TRes['data']>;

  const first = await runOnce();
  if (!first.threw && !first.error) {
    return {
      data: (first.data === null || first.data === undefined ? fallback : first.data) as ReturnData,
      error: null,
      retried: false,
    };
  }

  if (isTransientNetworkError(first.error)) {
    if (delayMs > 0) {
      await waitMs(delayMs);
    }
    const second = await runOnce();
    if (!second.threw && !second.error) {
      return {
        data: (second.data === null || second.data === undefined
          ? fallback
          : second.data) as ReturnData,
        error: null,
        retried: true,
      };
    }
    return { data: fallback as ReturnData, error: second.error, retried: true };
  }

  return { data: fallback as ReturnData, error: first.error, retried: false };
}
