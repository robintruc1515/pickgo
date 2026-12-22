import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExternalRankingRegionScope } from '@tournament-os/engine';
import type { AvatarSyncResult, ExternalAvatarSource } from './types';

const MIN_AVATAR_BYTES = 8 * 1024;
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const IMAGE_FETCH_TIMEOUT_MS = 8_000;
const PROFILE_FETCH_TIMEOUT_MS = 8_000;

export const PRO_PLAYER_AVATARS_BUCKET = 'public-assets';
export const PRO_PLAYER_AVATARS_PREFIX = 'external-rankings/avatars';

export const JUNK_AVATAR_URL_PATTERN =
  /\.(?:svg|gif)(?:\?|$)|(?:^|[\/_\-.?=&])(?:logo|favicon|sprite|placeholder|default-avatar|default|no-avatar|no_avatar|blank|opengraph-image|ppa-asia-photo|upa-ball-icon|ppa-horizontal-blue|share-image|og-default|site-icon|cropped-ppa|flag_of_|circle-flags|illustration|cartoon|clipart|vector|mascot|paddle|racket|icon|icons|banner|silhouette|stock-vector|freepik|vecteezy|shutterstock|istockphoto|dreamstime|123rf|pngtree|clipartmax|cleanpng|flaticon|icons8)(?:[\/_\-.?=&]|$)/i;

export function slugifyProPlayerKey(nameNormalized: string, fallbackId?: string): string {
  const base = (nameNormalized || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  if (base) return base;
  const cleanId = (fallbackId || 'player').replace(/[^a-z0-9-]/gi, '').slice(0, 24);
  return cleanId || 'player';
}

function isPrivateIpv4Host(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true; // Cloud metadata & link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

export function isSafeExternalImageUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    return false;
  }

  if (isPrivateIpv4Host(host)) return false;

  // Reject IPv6 loopback, link-local, unique-local, or IPv4-mapped IPv6
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.includes('127.0.0.1') ||
      host.includes('169.254.') ||
      host.includes('10.') ||
      host.includes('192.168.')
    ) {
      return false;
    }
  }

  return true;
}

function resolveAbsoluteHttpsUrl(candidate: string | null | undefined, baseUrl: string): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim().replace(/&amp;/g, '&');
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return null;
  try {
    const resolved = new URL(trimmed, baseUrl).toString();
    return isSafeExternalImageUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

export function extractOgImageFromHtml(html: string, baseUrl: string): string | null {
  if (!html) return null;

  // 1) OpenGraph / Twitter image meta tags (either attribute order)
  const metaPatterns = [
    /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image|og:image:secure_url)["'][^>]+content=["']([^"']+)["'][^>]*>/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image|og:image:secure_url)["'][^>]*>/i,
  ];
  for (const regex of metaPatterns) {
    const m = regex.exec(html);
    const resolved = resolveAbsoluteHttpsUrl(m?.[1], baseUrl);
    if (resolved && !JUNK_AVATAR_URL_PATTERN.test(resolved)) {
      return resolved;
    }
  }

  // 2) JSON-LD / hydration headshot/photoUrl fields
  const jsonPatterns = [
    /"(?:headshot|photoUrl|profileImage|avatarUrl|imageUrl|playerImage)"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/i,
  ];
  for (const regex of jsonPatterns) {
    const m = regex.exec(html);
    const raw = m?.[1]?.replace(/\\\//g, '/');
    const resolved = resolveAbsoluteHttpsUrl(raw, baseUrl);
    if (resolved) return resolved;
  }

  // 3) Portrait / headshot img tag fallback
  const imgRegex = /<img[^>]+(?:src|data-src)=["']([^"']+)["'][^>]*>/gi;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = imgRegex.exec(html)) !== null) {
    const fullTag = imgMatch[0] ?? '';
    const candidate = imgMatch[1] ?? '';
    if (
      /headshot|player|avatar|portrait|profile/i.test(`${fullTag} ${candidate}`) &&
      !/logo|icon|flag|badge|sponsor|banner|opengraph-image|ppa-asia-photo|upa-ball-icon|cropped-ppa/i.test(
        `${fullTag} ${candidate}`,
      )
    ) {
      const resolved = resolveAbsoluteHttpsUrl(candidate, baseUrl);
      if (resolved && !JUNK_AVATAR_URL_PATTERN.test(resolved)) return resolved;
    }
  }

  return null;
}

export async function fetchProfileAvatarUrl(profileUrl: string): Promise<string | null> {
  if (!isSafeExternalImageUrl(profileUrl)) return null;
  try {
    const res = await fetch(profileUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'PickGo-RankingsAvatarBot/1.0 (+https://www.pickgo.live/rankings)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(PROFILE_FETCH_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok || !isSafeExternalImageUrl(res.url || profileUrl)) {
      return null;
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/')) {
      return res.url || profileUrl;
    }
    const html = await res.text();
    return extractOgImageFromHtml(html, res.url || profileUrl);
  } catch {
    return null;
  }
}

function inferImageExtension(contentType: string, sourceUrl: string): { ext: string; mime: string } | null {
  const cleanType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleanType === 'image/webp') return { ext: 'webp', mime: 'image/webp' };
  if (cleanType === 'image/jpeg' || cleanType === 'image/jpg') return { ext: 'jpg', mime: 'image/jpeg' };
  if (cleanType === 'image/png') return { ext: 'png', mime: 'image/png' };
  if (cleanType === 'image/gif') return { ext: 'gif', mime: 'image/gif' };
  if (cleanType.startsWith('image/') && cleanType !== 'image/svg+xml') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  const lowerUrl = sourceUrl.toLowerCase();
  if (lowerUrl.includes('.webp')) return { ext: 'webp', mime: 'image/webp' };
  if (lowerUrl.includes('.png')) return { ext: 'png', mime: 'image/png' };
  if (lowerUrl.includes('.jpg') || lowerUrl.includes('.jpeg')) return { ext: 'jpg', mime: 'image/jpeg' };
  return null;
}

export interface MirrorAvatarResult {
  ok: boolean;
  publicUrl?: string;
  storagePath?: string;
  contentType?: string;
  byteLength?: number;
  error?: string;
}

export interface DownloadedAvatarResult {
  ok: boolean;
  bytes?: Uint8Array;
  contentType?: string;
  finalUrl?: string;
  error?: string;
}

export interface ConvertedWebpResult {
  bytes: Uint8Array;
  contentType: string;
  ext: string;
  convertedToWebp: boolean;
}

/**
 * Safely downloads an external HTTPS portrait (SSRF-checked before & after redirects,
 * strictly image/jpeg | image/png | image/webp, 8KB..5MB).
 */
export async function downloadAndValidateAvatarBytes(
  externalImageUrl: string,
  options: { minBytes?: number; maxBytes?: number; timeoutMs?: number } = {},
): Promise<DownloadedAvatarResult> {
  if (!isSafeExternalImageUrl(externalImageUrl)) {
    return { ok: false, error: 'URL ảnh phải dùng HTTPS công khai hợp lệ.' };
  }
  const minBytes = options.minBytes ?? MIN_AVATAR_BYTES;
  const maxBytes = options.maxBytes ?? MAX_AVATAR_BYTES;
  const timeoutMs = options.timeoutMs ?? IMAGE_FETCH_TIMEOUT_MS;

  try {
    const res = await fetch(externalImageUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/webp,image/jpeg,image/png,*/*;q=0.5',
      },
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });

    if (!res.ok) {
      return { ok: false, error: `Nguồn ảnh trả HTTP ${res.status}.` };
    }
    const finalUrl = res.url || externalImageUrl;
    if (!isSafeExternalImageUrl(finalUrl)) {
      return { ok: false, error: 'URL chuyển hướng không hợp lệ hoặc không an toàn.' };
    }

    const rawType = (res.headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() ?? '';
    const allowedTypes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
    const format = allowedTypes.has(rawType)
      ? rawType === 'image/jpg'
        ? 'image/jpeg'
        : rawType
      : (() => {
          const inferred = inferImageExtension(rawType, finalUrl);
          return inferred && inferred.ext !== 'gif' ? inferred.mime : null;
        })();

    if (!format || rawType.includes('svg') || rawType.includes('gif') || rawType.startsWith('text/')) {
      return { ok: false, error: 'Chỉ chấp nhận tệp ảnh JPEG, PNG hoặc WebP hợp lệ.' };
    }

    const declaredLength = Number(res.headers.get('content-length') || '0');
    if (declaredLength > maxBytes) {
      return { ok: false, error: 'Dung lượng ảnh vượt quá giới hạn tối đa 5MB.' };
    }

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength < minBytes) {
      return { ok: false, error: `Ảnh quá nhỏ (${arrayBuf.byteLength}B < ${minBytes}B).` };
    }
    if (arrayBuf.byteLength > maxBytes) {
      return { ok: false, error: 'Dung lượng ảnh vượt quá giới hạn tối đa 5MB.' };
    }

    return {
      ok: true,
      bytes: new Uint8Array(arrayBuf),
      contentType: format,
      finalUrl,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể tải ảnh từ liên kết đã chọn.',
    };
  }
}

/**
 * Normalizes portrait bytes to a 512x512 WebP headshot using sharp when available.
 * Gracefully falls back to original bytes if sharp is unavailable at runtime.
 */
export async function convertImageBytesToWebp(
  bytes: Uint8Array,
  fallbackContentType = 'image/jpeg',
): Promise<ConvertedWebpResult> {
  try {
    const sharpMod = await import('sharp');
    const sharpFn = sharpMod.default;
    if (typeof sharpFn === 'function') {
      const output = await sharpFn(Buffer.from(bytes))
        .rotate()
        .resize(512, 512, { fit: 'cover', position: 'attention' })
        .webp({ quality: 84 })
        .toBuffer();
      if (output && output.byteLength > 0) {
        return {
          bytes: new Uint8Array(output),
          contentType: 'image/webp',
          ext: 'webp',
          convertedToWebp: true,
        };
      }
    }
  } catch {
    // Graceful fallback below
  }
  const fallback = inferImageExtension(fallbackContentType, '');
  return {
    bytes,
    contentType: fallback?.mime ?? 'image/jpeg',
    ext: fallback?.ext ?? 'jpg',
    convertedToWebp: false,
  };
}

/**
 * Downloads an external HTTPS portrait safely (SSRF-checked, 8s timeout, 8KB..5MB),
 * converts it to 512x512 WebP when sharp is available, and mirrors it to Supabase Storage
 * `public-assets/external-rankings/avatars/...`.
 */
export async function mirrorProPlayerAvatarToStorage(
  adminClient: SupabaseClient,
  externalImageUrl: string,
  proPlayerSlug: string,
  prefetched?: { bytes?: Uint8Array; contentType?: string; suffix?: string },
): Promise<MirrorAvatarResult> {
  let rawBytes = prefetched?.bytes;
  let rawMime = prefetched?.contentType;

  if (!rawBytes || rawBytes.byteLength === 0) {
    const dl = await downloadAndValidateAvatarBytes(externalImageUrl, {
      minBytes: prefetched?.suffix === 'manual' ? 1 : MIN_AVATAR_BYTES,
    });
    if (!dl.ok || !dl.bytes) {
      return { ok: false, error: dl.error || 'Không thể tải ảnh từ liên kết đã chọn.' };
    }
    rawBytes = dl.bytes;
    rawMime = dl.contentType;
  }

  try {
    const processed = await convertImageBytesToWebp(rawBytes, rawMime || 'image/jpeg');
    const safeSlug = slugifyProPlayerKey(proPlayerSlug);
    const suffixPart = prefetched?.suffix
      ? `-${prefetched.suffix.replace(/[^a-z0-9-]/gi, '').slice(0, 12)}`
      : '';
    const storagePath = `${PRO_PLAYER_AVATARS_PREFIX}/${safeSlug}${suffixPart}.${processed.ext}`;

    const { error: uploadErr } = await adminClient.storage
      .from(PRO_PLAYER_AVATARS_BUCKET)
      .upload(storagePath, processed.bytes, {
        contentType: processed.contentType,
        cacheControl: '604800',
        upsert: true,
      });

    if (uploadErr) {
      return { ok: false, error: uploadErr.message };
    }

    const {
      data: { publicUrl },
    } = adminClient.storage.from(PRO_PLAYER_AVATARS_BUCKET).getPublicUrl(storagePath);

    return {
      ok: true,
      publicUrl: `${publicUrl}?v=${Date.now()}`,
      storagePath,
      contentType: processed.contentType,
      byteLength: processed.bytes.byteLength,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể tải ảnh từ liên kết đã chọn.',
    };
  }
}

interface MissingProPlayerCandidate {
  id: string;
  canonical_name: string;
  name_normalized: string;
  profile_links: Record<string, string> | null;
  best_rank: number | null;
  region_scopes: string[] | null;
}

export interface SyncMissingAvatarsOptions {
  batch_size?: number;
  limit?: number;
  region_scope?: ExternalRankingRegionScope | 'all';
  max_rank?: number;
  cursor_offset?: number;
}

/**
 * Best-effort batched scanner triggered by Super Admin to hydrate missing portraits
 * for Top N pro players from their saved official profile URLs (`ppa`, `dupr`, `pvna`).
 */
export async function syncMissingProPlayerAvatars(
  adminClient: SupabaseClient,
  options: SyncMissingAvatarsOptions = {},
): Promise<AvatarSyncResult> {
  const batchSize = Math.max(1, Math.min(options.batch_size ?? options.limit ?? 12, 15));
  const maxRank = Math.max(1, Math.min(options.max_rank ?? 50, 200));
  const cursorOffset = Math.max(0, options.cursor_offset ?? 0);
  const filterKey =
    options.region_scope && options.region_scope !== 'all' ? options.region_scope : 'missing';

  // Use admin_list_external_pro_players sorted strictly by highest published rank
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: listPayload, error: listErr } = await (adminClient as any).rpc(
    'admin_list_external_pro_players',
    {
      p_filter: filterKey,
      p_search: null,
      p_limit: 200,
      p_offset: 0,
    },
  );

  if (listErr || !listPayload || !Array.isArray(listPayload.items)) {
    return {
      processed: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
      total_candidates: 0,
      remaining_missing_count: 0,
      has_more: false,
      next_cursor_offset: cursorOffset,
      details: [],
    };
  }

  const allItems = listPayload.items as Array<
    MissingProPlayerCandidate & { avatar_url?: string | null; avatar_locked?: boolean }
  >;
  const eligibleCandidates = allItems.filter(
    (item) =>
      !item.avatar_url &&
      !item.avatar_locked &&
      (item.best_rank === null || item.best_rank <= maxRank),
  );

  const candidates = eligibleCandidates.slice(cursorOffset, cursorOffset + batchSize);
  const nextCursorOffset = cursorOffset + candidates.length;
  const remainingCount = Math.max(0, eligibleCandidates.length - nextCursorOffset);

  const result: AvatarSyncResult = {
    processed: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    total_candidates: eligibleCandidates.length,
    remaining_missing_count: remainingCount,
    has_more: nextCursorOffset < eligibleCandidates.length,
    next_cursor_offset: nextCursorOffset,
    details: [],
  };

  for (const player of candidates) {
    result.processed += 1;
    const links = player.profile_links ?? {};
    const orderedUrls: Array<{ url: string; source: ExternalAvatarSource }> = [];
    if (links.ppa) orderedUrls.push({ url: links.ppa, source: 'ppa_official' });
    if (links.dupr) orderedUrls.push({ url: links.dupr, source: 'dupr_official' });
    if (links.pvna) orderedUrls.push({ url: links.pvna, source: 'pvna_official' });
    for (const [k, v] of Object.entries(links)) {
      if (v && !['ppa', 'dupr', 'pvna'].includes(k)) {
        orderedUrls.push({ url: v, source: 'profile_og' });
      }
    }

    if (orderedUrls.length === 0) {
      result.skipped += 1;
      result.details.push({
        pro_player_id: player.id,
        canonical_name: player.canonical_name,
        status: 'skipped',
        reason: 'Chưa có link hồ sơ gốc để quét ảnh.',
      });
      continue;
    }

    let mirrored: MirrorAvatarResult | null = null;
    let matchedSource: ExternalAvatarSource = 'profile_og';

    for (const candidate of orderedUrls) {
      const foundImgUrl = await fetchProfileAvatarUrl(candidate.url);
      if (!foundImgUrl) continue;
      const attempt = await mirrorProPlayerAvatarToStorage(
        adminClient,
        foundImgUrl,
        slugifyProPlayerKey(player.name_normalized, player.id),
      );
      if (attempt.ok && attempt.publicUrl) {
        mirrored = attempt;
        matchedSource = candidate.source;
        break;
      }
    }

    if (!mirrored || !mirrored.publicUrl) {
      result.failed += 1;
      result.details.push({
        pro_player_id: player.id,
        canonical_name: player.canonical_name,
        status: 'failed',
        reason: 'Không tìm thấy ảnh chân dung hợp lệ trên trang hồ sơ gốc.',
      });
      continue;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: upsertErr } = await (adminClient as any).rpc(
      'upsert_external_pro_player_avatar',
      {
        p_pro_player_id: player.id,
        p_avatar_url: mirrored.publicUrl,
        p_avatar_storage_path: mirrored.storagePath ?? null,
        p_avatar_source: matchedSource,
        p_lock: false,
        p_aliases: null,
      },
    );

    if (upsertErr) {
      result.failed += 1;
      result.details.push({
        pro_player_id: player.id,
        canonical_name: player.canonical_name,
        status: 'failed',
        reason: upsertErr.message,
      });
    } else {
      result.updated += 1;
      result.details.push({
        pro_player_id: player.id,
        canonical_name: player.canonical_name,
        status: 'updated',
        avatar_url: mirrored.publicUrl,
      });
    }
  }

  return result;
}
