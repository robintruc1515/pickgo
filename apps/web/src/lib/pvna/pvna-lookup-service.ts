import 'server-only';

import { createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export type PvnaLookupStatus = 'verified' | 'not_found' | 'ambiguous' | 'error';

export interface PvnaSanitizedCandidate {
  pvna_code: string | null;
  display_name: string;
  doubles_rating: number | null;
  singles_rating: number | null;
  gender: string | null;
  province: string | null;
  profile_url: string | null;
  source: 'pvna_web_players' | 'external_pro_players';
}

export interface PvnaLookupResult {
  status: PvnaLookupStatus;
  fromCache: boolean;
  phoneMasked: string | null;
  pvnaCode: string | null;
  displayName: string | null;
  doublesRating: number | null;
  singlesRating: number | null;
  gender: string | null;
  province: string | null;
  profileUrl: string | null;
  sourceProvider: string;
  candidates: PvnaSanitizedCandidate[];
  fetchedAt: string;
  errorReason?: string;
}

const DEFAULT_PVNA_API_BASE = 'https://pvna.vn/api/webPlayers';
const ALLOWED_PVNA_HOSTS = new Set(['pvna.vn', 'www.pvna.vn', 'api.pvna.vn']);
const CACHE_TTL_VERIFIED_MS = 48 * 60 * 60 * 1000; // 48 hours
const CACHE_TTL_NEGATIVE_MS = 6 * 60 * 60 * 1000; // 6 hours
const FETCH_TIMEOUT_MS = 6000;

export function normalizeVnPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (!digits) return null;

  let normalized = digits;
  if (normalized.startsWith('84') && normalized.length >= 11 && normalized.length <= 12) {
    normalized = '0' + normalized.slice(2);
  } else if (normalized.length === 9 && /^[35789]/.test(normalized)) {
    normalized = '0' + normalized;
  }

  if (normalized.length < 9 || normalized.length > 11) {
    return null;
  }
  return normalized;
}

export function maskVnPhone(normalized: string): string {
  if (normalized.length <= 6) {
    return '***';
  }
  return `${normalized.slice(0, 4)}***${normalized.slice(-3)}`;
}

export function hashLookupKey(
  keyType: 'phone_hash' | 'pvna_code' | 'profile_url',
  normalizedValue: string,
): string {
  const secret =
    process.env.PVNA_PHONE_HASH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'pickgo-pvna-lookup-hash-v1';
  return createHmac('sha256', secret)
    .update(`${keyType}:${normalizedValue.trim().toLowerCase()}`)
    .digest('hex');
}

export function extractPvnaCodeFromInput(raw: string): {
  code: string | null;
  profileUrl: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { code: null, profileUrl: null };

  // Check if URL on allowlisted pvna.vn domain
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (!ALLOWED_PVNA_HOSTS.has(parsed.hostname.toLowerCase())) {
        return { code: null, profileUrl: null };
      }
      const searchParam =
        parsed.searchParams.get('search') ||
        parsed.searchParams.get('code') ||
        parsed.searchParams.get('playerCode');
      if (searchParam && /^[A-Za-z0-9_-]{4,24}$/.test(searchParam.trim())) {
        return { code: searchParam.trim().toUpperCase(), profileUrl: parsed.toString() };
      }
      const pathSegments = parsed.pathname.split('/').filter(Boolean);
      const lastSeg = pathSegments[pathSegments.length - 1];
      if (lastSeg && /^[A-Za-z0-9_-]{4,36}$/.test(lastSeg)) {
        return { code: lastSeg, profileUrl: parsed.toString() };
      }
      return { code: null, profileUrl: parsed.toString() };
    } catch {
      return { code: null, profileUrl: null };
    }
  }

  // Raw PVNA code (e.g. TPB0KO42)
  const cleaned = trimmed.replace(/\s+/g, '');
  if (/^[A-Za-z0-9_-]{4,24}$/.test(cleaned)) {
    return { code: cleaned.toUpperCase(), profileUrl: null };
  }

  return { code: null, profileUrl: null };
}

function resolvePvnaEndpointBase(): string {
  const custom = process.env.PVNA_LOOKUP_ENDPOINT?.trim();
  if (custom) {
    try {
      const parsed = new URL(custom);
      if (parsed.protocol === 'https:' && ALLOWED_PVNA_HOSTS.has(parsed.hostname.toLowerCase())) {
        return custom;
      }
    } catch {
      // Fallback to default
    }
  }
  return DEFAULT_PVNA_API_BASE;
}

function roundRating(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 10) return null;
  return Math.round(n * 100) / 100;
}

function buildPvnaProfileUrl(playerCode: string | null): string | null {
  if (!playerCode) return null;
  return `https://pvna.vn/players?search=${encodeURIComponent(playerCode)}`;
}

/**
 * Sanitizes a raw PVNA player record.
 * STRICT ZERO-PII: Never reads, stores, or forwards phone/email/cccd/address.
 */
function sanitizePvnaRecord(raw: Record<string, unknown>): PvnaSanitizedCandidate | null {
  const name = String(raw.name ?? raw.fullName ?? raw.nickName ?? '').trim();
  if (!name) return null;

  const pvnaCode = raw.playerCode ? String(raw.playerCode).trim() : null;
  const doublesRating = roundRating(raw.doubleScore ?? raw.doublesScore ?? raw.double_rating);
  const singlesRating = roundRating(raw.singleScore ?? raw.singlesScore ?? raw.single_rating);
  const gender = raw.gender ? String(raw.gender).trim() : null;
  const province = raw.city ? String(raw.city).trim() : raw.province ? String(raw.province).trim() : null;

  return {
    pvna_code: pvnaCode,
    display_name: name,
    doubles_rating: doublesRating,
    singles_rating: singlesRating,
    gender,
    province,
    profile_url: buildPvnaProfileUrl(pvnaCode),
    source: 'pvna_web_players',
  };
}

async function fetchPvnaWebPlayers(searchQuery: string): Promise<{
  ok: boolean;
  candidates: PvnaSanitizedCandidate[];
  errorReason?: string;
}> {
  const base = resolvePvnaEndpointBase();
  const url = new URL(base);
  url.searchParams.set('limit', '5');
  url.searchParams.set('page', '0');
  url.searchParams.set('search', searchQuery);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'PickGo-Tournament-Verifier/1.0',
  };
  if (process.env.PVNA_API_KEY?.trim()) {
    headers.Authorization = `Bearer ${process.env.PVNA_API_KEY.trim()}`;
  }

  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: 'no-store',
    });

    if (!res.ok) {
      return { ok: false, candidates: [], errorReason: `PVNA_HTTP_${res.status}` };
    }

    const json = (await res.json()) as Record<string, unknown>;
    const inner = (json?.data && typeof json.data === 'object' ? json.data : json) as Record<
      string,
      unknown
    >;
    const rawList = Array.isArray(inner.players)
      ? inner.players
      : Array.isArray(inner.data)
        ? inner.data
        : Array.isArray(json)
          ? json
          : [];

    const candidates = rawList
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map(sanitizePvnaRecord)
      .filter((c): c is PvnaSanitizedCandidate => c !== null)
      .slice(0, 5);

    return { ok: true, candidates };
  } catch (err) {
    const msg = err instanceof Error ? err.name : 'FETCH_ERROR';
    return { ok: false, candidates: [], errorReason: msg === 'TimeoutError' ? 'PVNA_TIMEOUT' : 'PVNA_NETWORK_ERROR' };
  }
}

async function findExternalProPlayerSuggestions(
  adminClient: SupabaseClient,
  playerNameHint: string | null | undefined,
): Promise<PvnaSanitizedCandidate[]> {
  const hint = (playerNameHint ?? '').trim();
  if (hint.length < 3) return [];

  const { data } = await adminClient
    .from('external_pro_players')
    .select('display_name, gender, province_name, pvna_rating, profile_url')
    .ilike('display_name', `%${hint}%`)
    .not('pvna_rating', 'is', null)
    .limit(3);

  if (!Array.isArray(data) || data.length === 0) return [];

  return data.map((row) => ({
    pvna_code: null,
    display_name: String(row.display_name ?? ''),
    doubles_rating: roundRating(row.pvna_rating),
    singles_rating: null,
    gender: row.gender ? String(row.gender) : null,
    province: row.province_name ? String(row.province_name) : null,
    profile_url: row.profile_url ? String(row.profile_url) : null,
    source: 'external_pro_players' as const,
  }));
}

async function readValidCache(
  adminClient: SupabaseClient,
  keyType: 'phone_hash' | 'pvna_code' | 'profile_url',
  keyHash: string,
): Promise<PvnaLookupResult | null> {
  const { data } = await adminClient
    .from('pvna_lookup_cache')
    .select(
      'phone_masked, status, pvna_code, pvna_display_name, pvna_doubles_rating, pvna_singles_rating, pvna_gender, pvna_province, pvna_profile_url, source_provider, raw_candidates_json, fetched_at, expires_at',
    )
    .eq('lookup_key_type', keyType)
    .eq('lookup_key_hash', keyHash)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (!data) return null;

  return {
    status: data.status as PvnaLookupStatus,
    fromCache: true,
    phoneMasked: data.phone_masked ?? null,
    pvnaCode: data.pvna_code ?? null,
    displayName: data.pvna_display_name ?? null,
    doublesRating: roundRating(data.pvna_doubles_rating),
    singlesRating: roundRating(data.pvna_singles_rating),
    gender: data.pvna_gender ?? null,
    province: data.pvna_province ?? null,
    profileUrl: data.pvna_profile_url ?? null,
    sourceProvider: data.source_provider ?? 'pvna_web_players',
    candidates: Array.isArray(data.raw_candidates_json)
      ? (data.raw_candidates_json as PvnaSanitizedCandidate[])
      : [],
    fetchedAt: String(data.fetched_at),
  };
}

async function writeCache(
  adminClient: SupabaseClient,
  keyType: 'phone_hash' | 'pvna_code' | 'profile_url',
  keyHash: string,
  result: PvnaLookupResult,
): Promise<void> {
  // Never overwrite a valid verified cache entry with a transient error
  if (result.status === 'error') {
    const existing = await readValidCache(adminClient, keyType, keyHash);
    if (existing && existing.status === 'verified') {
      return;
    }
  }

  const ttlMs = result.status === 'verified' ? CACHE_TTL_VERIFIED_MS : CACHE_TTL_NEGATIVE_MS;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  await adminClient.from('pvna_lookup_cache').upsert(
    {
      lookup_key_type: keyType,
      lookup_key_hash: keyHash,
      phone_masked: result.phoneMasked,
      status: result.status,
      pvna_code: result.pvnaCode,
      pvna_display_name: result.displayName,
      pvna_doubles_rating: result.doublesRating,
      pvna_singles_rating: result.singlesRating,
      pvna_gender: result.gender,
      pvna_province: result.province,
      pvna_profile_url: result.profileUrl,
      source_provider: result.sourceProvider,
      raw_candidates_json: result.candidates.length > 0 ? result.candidates : null,
      fetched_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
    },
    { onConflict: 'lookup_key_type,lookup_key_hash' },
  );
}

export async function lookupPvnaByPhone(
  adminClient: SupabaseClient,
  rawPhone: string | null | undefined,
  options?: { playerNameHint?: string | null; forceRefresh?: boolean },
): Promise<PvnaLookupResult> {
  const nowIso = new Date().toISOString();
  const normalized = normalizeVnPhone(rawPhone);
  if (!normalized) {
    return {
      status: 'not_found',
      fromCache: false,
      phoneMasked: null,
      pvnaCode: null,
      displayName: null,
      doublesRating: null,
      singlesRating: null,
      gender: null,
      province: null,
      profileUrl: null,
      sourceProvider: 'pvna_web_players',
      candidates: [],
      fetchedAt: nowIso,
      errorReason: 'INVALID_OR_MISSING_PHONE',
    };
  }

  const phoneMasked = maskVnPhone(normalized);
  const keyHash = hashLookupKey('phone_hash', normalized);

  if (!options?.forceRefresh) {
    const cached = await readValidCache(adminClient, 'phone_hash', keyHash);
    if (cached) {
      return cached;
    }
  }

  const fetched = await fetchPvnaWebPlayers(normalized);
  if (!fetched.ok) {
    const errRes: PvnaLookupResult = {
      status: 'error',
      fromCache: false,
      phoneMasked,
      pvnaCode: null,
      displayName: null,
      doublesRating: null,
      singlesRating: null,
      gender: null,
      province: null,
      profileUrl: null,
      sourceProvider: 'pvna_web_players',
      candidates: [],
      fetchedAt: nowIso,
      errorReason: fetched.errorReason ?? 'PVNA_UNAVAILABLE',
    };
    await writeCache(adminClient, 'phone_hash', keyHash, errRes);
    return errRes;
  }

  if (fetched.candidates.length === 1) {
    const match = fetched.candidates[0];
    const verifiedRes: PvnaLookupResult = {
      status: 'verified',
      fromCache: false,
      phoneMasked,
      pvnaCode: match.pvna_code,
      displayName: match.display_name,
      doublesRating: match.doubles_rating,
      singlesRating: match.singles_rating,
      gender: match.gender,
      province: match.province,
      profileUrl: match.profile_url,
      sourceProvider: 'pvna_web_players',
      candidates: [match],
      fetchedAt: nowIso,
    };
    await writeCache(adminClient, 'phone_hash', keyHash, verifiedRes);
    return verifiedRes;
  }

  if (fetched.candidates.length > 1) {
    const ambiguousRes: PvnaLookupResult = {
      status: 'ambiguous',
      fromCache: false,
      phoneMasked,
      pvnaCode: null,
      displayName: null,
      doublesRating: null,
      singlesRating: null,
      gender: null,
      province: null,
      profileUrl: null,
      sourceProvider: 'pvna_web_players',
      candidates: fetched.candidates,
      fetchedAt: nowIso,
    };
    await writeCache(adminClient, 'phone_hash', keyHash, ambiguousRes);
    return ambiguousRes;
  }

  // Fallback Tier 2: Check local external_pro_players by name hint ONLY as ambiguous suggestions (never auto-verified)
  const suggestions = await findExternalProPlayerSuggestions(
    adminClient,
    options?.playerNameHint,
  );

  const notFoundOrAmbiguous: PvnaLookupResult = {
    status: suggestions.length > 0 ? 'ambiguous' : 'not_found',
    fromCache: false,
    phoneMasked,
    pvnaCode: null,
    displayName: null,
    doublesRating: null,
    singlesRating: null,
    gender: null,
    province: null,
    profileUrl: null,
    sourceProvider: suggestions.length > 0 ? 'external_pro_players_hint' : 'pvna_web_players',
    candidates: suggestions,
    fetchedAt: nowIso,
  };
  await writeCache(adminClient, 'phone_hash', keyHash, notFoundOrAmbiguous);
  return notFoundOrAmbiguous;
}

export async function lookupPvnaByCodeOrUrl(
  adminClient: SupabaseClient,
  rawInput: string,
  options?: { forceRefresh?: boolean },
): Promise<PvnaLookupResult> {
  const nowIso = new Date().toISOString();
  const { code } = extractPvnaCodeFromInput(rawInput);

  if (!code) {
    return {
      status: 'not_found',
      fromCache: false,
      phoneMasked: null,
      pvnaCode: null,
      displayName: null,
      doublesRating: null,
      singlesRating: null,
      gender: null,
      province: null,
      profileUrl: null,
      sourceProvider: 'pvna_web_players',
      candidates: [],
      fetchedAt: nowIso,
      errorReason: 'INVALID_PVNA_CODE_OR_URL',
    };
  }

  const keyHash = hashLookupKey('pvna_code', code);
  if (!options?.forceRefresh) {
    const cached = await readValidCache(adminClient, 'pvna_code', keyHash);
    if (cached) {
      return cached;
    }
  }

  const fetched = await fetchPvnaWebPlayers(code);
  if (!fetched.ok) {
    return {
      status: 'error',
      fromCache: false,
      phoneMasked: null,
      pvnaCode: null,
      displayName: null,
      doublesRating: null,
      singlesRating: null,
      gender: null,
      province: null,
      profileUrl: null,
      sourceProvider: 'pvna_web_players',
      candidates: [],
      fetchedAt: nowIso,
      errorReason: fetched.errorReason ?? 'PVNA_UNAVAILABLE',
    };
  }

  const exact = fetched.candidates.find(
    (c) => c.pvna_code && c.pvna_code.toUpperCase() === code.toUpperCase(),
  );
  const chosen = exact ?? (fetched.candidates.length === 1 ? fetched.candidates[0] : null);

  if (chosen) {
    const verifiedRes: PvnaLookupResult = {
      status: 'verified',
      fromCache: false,
      phoneMasked: null,
      pvnaCode: chosen.pvna_code,
      displayName: chosen.display_name,
      doublesRating: chosen.doubles_rating,
      singlesRating: chosen.singles_rating,
      gender: chosen.gender,
      province: chosen.province,
      profileUrl: chosen.profile_url,
      sourceProvider: 'pvna_web_players',
      candidates: [chosen],
      fetchedAt: nowIso,
    };
    await writeCache(adminClient, 'pvna_code', keyHash, verifiedRes);
    return verifiedRes;
  }

  const notFoundRes: PvnaLookupResult = {
    status: fetched.candidates.length > 1 ? 'ambiguous' : 'not_found',
    fromCache: false,
    phoneMasked: null,
    pvnaCode: null,
    displayName: null,
    doublesRating: null,
    singlesRating: null,
    gender: null,
    province: null,
    profileUrl: null,
    sourceProvider: 'pvna_web_players',
    candidates: fetched.candidates,
    fetchedAt: nowIso,
  };
  await writeCache(adminClient, 'pvna_code', keyHash, notFoundRes);
  return notFoundRes;
}
