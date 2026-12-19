import type { SupabaseClient } from '@supabase/supabase-js';
import {
  mergeRankingEntryPages,
  normalizeRankingPlayerName,
  resolveVietnamProvince,
  validateRankingSnapshotGuardrail,
  type ExternalRankingCategoryKey,
  type ExternalRankingEntryInput,
  type ExternalRankingMetricType,
} from '@tournament-os/engine';
import { extractRankingsWithGemini } from './ai-parser';
import {
  fetchProfileAvatarUrl,
  isSafeExternalImageUrl,
  mirrorProPlayerAvatarToStorage,
  slugifyProPlayerKey,
} from './avatar-sync';
import type { ExternalRankingSourceRow, SyncSourceResult } from './types';

export type NormalizedRankingEntry = ExternalRankingEntryInput & {
  player_name_normalized: string;
  country_code: string;
};

const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
  'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
};

const FLAG_NAME_TO_ISO: Array<[RegExp, string]> = [
  [/viet\s*nam|vietnam/i, 'VN'],
  [/united[_ -]?states|usa|america/i, 'US'],
  [/hong[_ -]?kong/i, 'HK'],
  [/australia/i, 'AU'],
  [/argentina/i, 'AR'],
  [/bolivia/i, 'BO'],
  [/canada/i, 'CA'],
  [/india/i, 'IN'],
  [/malaysia/i, 'MY'],
  [/romania/i, 'RO'],
  [/south[_ -]?korea|korea/i, 'KR'],
  [/japan/i, 'JP'],
  [/taiwan|chinese[_ -]?taipei/i, 'TW'],
  [/thailand/i, 'TH'],
  [/indonesia/i, 'ID'],
  [/philippines/i, 'PH'],
  [/singapore/i, 'SG'],
  [/spain/i, 'ES'],
  [/france/i, 'FR'],
  [/brazil/i, 'BR'],
  [/united[_ -]?kingdom|great[_ -]?britain|england/i, 'GB'],
  [/germany/i, 'DE'],
  [/italy/i, 'IT'],
  [/chile/i, 'CL'],
  [/colombia/i, 'CO'],
  [/mexico/i, 'MX'],
  [/china/i, 'CN'],
  [/new[_ -]?zealand/i, 'NZ'],
  [/poland/i, 'PL'],
  [/sweden/i, 'SE'],
  [/netherlands/i, 'NL'],
  [/portugal/i, 'PT'],
  [/hungary/i, 'HU'],
  [/czech/i, 'CZ'],
  [/switzerland/i, 'CH'],
  [/austria/i, 'AT'],
  [/peru/i, 'PE'],
  [/ecuador/i, 'EC'],
  [/israel/i, 'IL'],
];

export function inferIsoFromFlagUrl(flagUrl: string | null | undefined, fallback = 'US'): string {
  if (!flagUrl) return fallback.toUpperCase();
  const circleMatch = /\/([a-z]{2})\.(?:svg|png|webp)(?:\?|$)/i.exec(flagUrl);
  if (circleMatch) return circleMatch[1]!.toUpperCase();
  for (const [pattern, iso] of FLAG_NAME_TO_ISO) {
    if (pattern.test(flagUrl)) return iso;
  }
  return fallback.toUpperCase();
}

function decodeBasicHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

export function stripHtmlToStructuredLines(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');

  const tableNormalized = withoutScripts
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/(p|div|li|section|article|h\d)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return decodeBasicHtmlEntities(tableNormalized)
    .replace(/[ \f\v]+\t[ \f\v]+/g, '\t')
    .replace(/\t+/g, '\t')
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function extractFirstSafeUrl(fragment: string, pattern: RegExp, baseUrl: string): string | null {
  const m = pattern.exec(fragment);
  const raw = m?.[1]?.trim();
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return null;
  try {
    const resolved = new URL(decodeBasicHtmlEntities(raw), baseUrl).toString();
    return isSafeExternalImageUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function tryExtractHtmlTableEntries(
  html: string,
  metricType: ExternalRankingMetricType,
  defaultCountry: string,
  sourceUrl: string,
): NormalizedRankingEntry[] {
  const rows: NormalizedRankingEntry[] = [];
  const trMatches = html.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];

  for (const tr of trMatches) {
    const tdMatches = tr.match(/<td[\s\S]*?<\/td>/gi);
    if (!tdMatches || tdMatches.length < 2) continue;
    const cells = tdMatches.map((td) =>
      decodeBasicHtmlEntities(td.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim(),
    );

    const rankMatch = cells[0]?.match(/^#?(\d+)$/);
    if (!rankMatch) continue;
    const rank = Number(rankMatch[1]);

    let scoreValue: number | null = null;
    let scoreColIdx = -1;
    for (let i = cells.length - 1; i >= 1; i--) {
      const cleaned = cells[i]!.replace(/,/g, metricType === 'points' ? '' : '.').replace(/[^\d.]/g, '');
      if (cleaned && /^\d+(\.\d+)?$/.test(cleaned)) {
        scoreValue = Number(cleaned);
        scoreColIdx = i;
        break;
      }
    }
    if (scoreValue === null || scoreColIdx <= 1) continue;

    const playerName = cells[1]!;
    if (!playerName || playerName.length < 2) continue;

    const profileUrl = extractFirstSafeUrl(tr, /<a[^>]+href=["']([^"']+)["']/i, sourceUrl);
    const imgUrl = extractFirstSafeUrl(
      tr,
      /<img[^>]+(?:src|data-src)=["']([^"']+)["']/i,
      sourceUrl,
    );
    const avatarUrl =
      imgUrl && !/logo|flag|icon|sprite|placeholder/i.test(imgUrl) ? imgUrl : null;

    let countryCode = defaultCountry.toUpperCase();
    let clubOrRegion: string | null = null;
    for (let c = 2; c < scoreColIdx; c++) {
      const val = cells[c]!;
      if (/^[A-Z]{2}$/.test(val)) {
        countryCode = val;
      } else if (val && !clubOrRegion) {
        clubOrRegion = val;
      }
    }

    rows.push({
      rank,
      player_name: playerName,
      player_name_normalized: normalizeRankingPlayerName(playerName),
      country_code: countryCode,
      club_or_region: clubOrRegion,
      score_value:
        metricType === 'rating' ? Math.round(scoreValue * 1000) / 1000 : Math.round(scoreValue),
      profile_url: profileUrl,
      avatar_url: avatarUrl,
    });
  }

  return rows;
}

/**
 * Extracts balanced JSON object starting at `startIdx` ('{') safely.
 */
function extractBalancedJsonObject(src: string, startIdx: number): string | null {
  if (src[startIdx] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(startIdx, i + 1);
    }
  }
  return null;
}

/**
 * Parses Next.js RSC `divisions` payload embedded in `https://www.ppatour.com/rankings/`
 * returning Top N `overall_men` and `overall_women` entries with official headshots.
 */
export function parsePpaWorldRscDivisions(
  html: string,
  maxRank = 50,
): Map<ExternalRankingCategoryKey, NormalizedRankingEntry[]> {
  const result = new Map<ExternalRankingCategoryKey, NormalizedRankingEntry[]>();
  const scriptRegex = /<script>self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptRegex.exec(html)) !== null) {
    const rawChunk = match[1] ?? '';
    if (!rawChunk.includes('divisions')) continue;
    let decoded = '';
    try {
      decoded = JSON.parse(`"${rawChunk}"`) as string;
    } catch {
      continue;
    }

    const divIdx = decoded.indexOf('{"divisions":');
    if (divIdx < 0) continue;
    const jsonText = extractBalancedJsonObject(decoded, divIdx);
    if (!jsonText) continue;

    try {
      const parsed = JSON.parse(jsonText) as {
        divisions?: Array<{
          key?: string;
          entries?: Array<{
            rank?: number;
            slug?: string;
            name?: string;
            points?: number;
            eventsPlayed?: number;
            country?: string;
            countryCode?: string;
            image?: string;
            profileUrl?: string;
          }>;
        }>;
      };

      for (const div of parsed.divisions ?? []) {
        const categoryKey: ExternalRankingCategoryKey | null =
          div.key === 'men'
            ? 'overall_men'
            : div.key === 'women'
              ? 'overall_women'
              : null;
        if (!categoryKey || !Array.isArray(div.entries)) continue;

        const entries: NormalizedRankingEntry[] = [];
        for (let i = 0; i < div.entries.length && entries.length < maxRank; i++) {
          const item = div.entries[i]!;
          const name = (item.name ?? '').trim();
          if (!name || !Number.isFinite(Number(item.points))) continue;
          const profileUrl = item.profileUrl
            ? item.profileUrl.startsWith('http')
              ? item.profileUrl
              : `https://www.ppatour.com${item.profileUrl}`
            : null;
          const avatarUrl =
            typeof item.image === 'string' && isSafeExternalImageUrl(item.image)
              ? item.image
              : null;

          entries.push({
            rank: entries.length + 1,
            player_name: name,
            player_name_normalized: normalizeRankingPlayerName(name),
            country_code: (item.countryCode || 'US').toUpperCase().slice(0, 2),
            club_or_region: item.country?.trim() || null,
            score_value: Math.round(Number(item.points)),
            profile_url: profileUrl,
            avatar_url: avatarUrl,
            extra_meta: {
              tied_rank: item.rank ?? entries.length + 1,
              events_played: item.eventsPlayed ?? null,
            },
          });
        }
        if (entries.length >= 3) {
          result.set(categoryKey, entries);
        }
      }

      if (result.size > 0) return result;
    } catch {
      continue;
    }
  }

  return result;
}

/**
 * Parses `https://www.ppatour-asia.com/wp-json/player-rankings/v1/list` JSON response.
 * Assigns unique sequential ranks to avoid tied-rank collisions while keeping `extra_meta.tied_rank`.
 */
export function parsePpaWpJsonRankings(
  payload: unknown,
  defaultCountry = 'US',
  maxRank = 50,
): NormalizedRankingEntry[] {
  const list = (payload as { data?: { rankings?: unknown } } | null)?.data?.rankings;
  if (!Array.isArray(list)) return [];

  const entries: NormalizedRankingEntry[] = [];
  const seenNames = new Set<string>();

  for (const raw of list) {
    if (entries.length >= maxRank) break;
    const row = raw as {
      full_name?: string;
      slug?: string;
      ranking?: number;
      tournaments_played?: number;
      points?: number;
      flag_img?: string;
    };
    const name = (row.full_name ?? '').trim();
    const norm = normalizeRankingPlayerName(name);
    const points = Number(row.points);
    if (!name || !norm || seenNames.has(norm) || !Number.isFinite(points)) continue;
    seenNames.add(norm);

    const countryCode = inferIsoFromFlagUrl(row.flag_img, defaultCountry);
    entries.push({
      rank: entries.length + 1,
      player_name: name,
      player_name_normalized: norm,
      country_code: countryCode,
      club_or_region: null,
      score_value: Math.round(points),
      profile_url: row.slug ? `https://www.ppatour-asia.com/player/${row.slug}/` : null,
      avatar_url: null,
      extra_meta: {
        tied_rank: Number(row.ranking) || entries.length + 1,
        tournaments_played: Number(row.tournaments_played) || null,
      },
    });
  }

  return entries;
}

/**
 * Parses PVNA `/api/webPlayers` JSON response strictly stripping ALL PII
 * (never reading/storing email, phone, cccd1, or cccd2).
 */
export function parsePvnaWebPlayers(
  payload: unknown,
  scoreField: 'doubleScore' | 'singleScore',
  maxRank = 50,
): NormalizedRankingEntry[] {
  const players = (payload as { data?: { players?: unknown } } | null)?.data?.players;
  if (!Array.isArray(players)) return [];

  const sanitized: Array<{
    name: string;
    norm: string;
    city: string | null;
    score: number;
    avatarUrl: string | null;
    played: number | null;
  }> = [];
  const seenNames = new Set<string>();

  for (const raw of players) {
    const p = raw as {
      name?: string | null;
      nickName?: string | null;
      city?: string | null;
      avatarUrl?: string | null;
      doubleScore?: number | string | null;
      singleScore?: number | string | null;
      matchesPlayedDoubles?: number | null;
      matchesPlayedSingles?: number | null;
    };
    const rawName = (p.name || p.nickName || '').trim();
    const norm = normalizeRankingPlayerName(rawName);
    const rawScore = Number(p[scoreField]);
    if (!rawName || !norm || seenNames.has(norm) || !Number.isFinite(rawScore)) continue;
    if (rawScore < 1.0 || rawScore > 9.0) continue;
    seenNames.add(norm);

    const safeAvatar =
      typeof p.avatarUrl === 'string' && isSafeExternalImageUrl(p.avatarUrl)
        ? p.avatarUrl.trim()
        : null;

    sanitized.push({
      name: rawName,
      norm,
      city: p.city?.trim() || null,
      score: Math.round(rawScore * 1000) / 1000,
      avatarUrl: safeAvatar,
      played:
        scoreField === 'doubleScore'
          ? (p.matchesPlayedDoubles ?? null)
          : (p.matchesPlayedSingles ?? null),
    });
  }

  sanitized.sort((a, b) => b.score - a.score);

  return sanitized.slice(0, maxRank).map((item, idx) => {
    const resolved = item.city ? resolveVietnamProvince(item.city) : null;
    return {
      rank: idx + 1,
      player_name: item.name,
      player_name_normalized: item.norm,
      country_code: 'VN',
      club_or_region: item.city || 'Việt Nam',
      score_value: item.score,
      profile_url: 'https://pvna.vn/players',
      avatar_url: item.avatarUrl,
      ...(resolved
        ? { vn_province_code: resolved.provinceCode, vn_region_code: resolved.regionCode }
        : {}),
      extra_meta: {
        matches_played: item.played,
      },
    };
  });
}

/**
 * Parses public DUPR Webflow ranking sections at `https://www.dupr.com/rankings`:
 * Section 1 -> doubles_men, Section 2 -> doubles_women, Section 3 -> singles_men, Section 4 -> singles_women.
 */
export function parseDuprWebflowRankings(
  html: string,
  maxRank = 50,
): Map<ExternalRankingCategoryKey, NormalizedRankingEntry[]> {
  const result = new Map<ExternalRankingCategoryKey, NormalizedRankingEntry[]>();
  const markers = [...html.matchAll(/class="[^"]*w-dyn-items[^"]*"/g)];
  const mapping: Array<[number, ExternalRankingCategoryKey]> = [
    [1, 'doubles_men'],
    [2, 'doubles_women'],
    [3, 'singles_men'],
    [4, 'singles_women'],
  ];

  for (const [sectionIdx, categoryKey] of mapping) {
    if (!markers[sectionIdx]) continue;
    const start = markers[sectionIdx]!.index ?? 0;
    const end = markers[sectionIdx + 1]?.index ?? html.length;
    const chunk = html.slice(start, end);

    const rowRegex =
      /class="heading-table name">([^<]+)<\/div>[\s\S]{0,480}?class="heading-table right">([^<]+)<\/div>/gi;
    const entries: NormalizedRankingEntry[] = [];
    const seen = new Set<string>();
    let m: RegExpExecArray | null;

    while ((m = rowRegex.exec(chunk)) !== null && entries.length < maxRank) {
      const name = decodeBasicHtmlEntities(m[1] ?? '').trim();
      const score = Number((m[2] ?? '').replace(/,/g, '.').trim());
      const norm = normalizeRankingPlayerName(name);
      if (!name || !norm || seen.has(norm) || !Number.isFinite(score) || score < 1.0 || score > 9.0) {
        continue;
      }
      seen.add(norm);

      entries.push({
        rank: entries.length + 1,
        player_name: name,
        player_name_normalized: norm,
        country_code: 'US',
        club_or_region: null,
        score_value: Math.round(score * 1000) / 1000,
        profile_url: 'https://www.dupr.com/rankings',
        avatar_url: null,
      });
    }

    if (entries.length >= 3) {
      result.set(categoryKey, entries);
    }
  }

  return result;
}

export async function fetchUrlTextForRankings(url: string): Promise<{
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
  error?: string;
}> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(12_000),
      cache: 'no-store',
    });
    const body = await res.text();
    const finalUrl = res.url || url;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        finalUrl,
        contentType: res.headers.get('content-type') || '',
        body,
        error: `Nguồn trả HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      status: res.status,
      finalUrl,
      contentType: res.headers.get('content-type') || '',
      body,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 0,
      finalUrl: url,
      contentType: '',
      body: '',
      error: err instanceof Error ? err.message : 'Lỗi kết nối tới nguồn bảng xếp hạng',
    };
  }
}

export async function fetchViaJinaReader(targetUrl: string): Promise<{
  ok: boolean;
  text: string;
  error?: string;
}> {
  try {
    const jinaUrl = `https://r.jina.ai/${targetUrl}`;
    const res = await fetch(jinaUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': BROWSER_HEADERS['User-Agent']!,
        Accept: 'text/plain',
      },
      signal: AbortSignal.timeout(12_000),
      cache: 'no-store',
    });
    const text = await res.text();
    if (!res.ok || text.length < 100) {
      return {
        ok: false,
        text: '',
        error: `Jina Reader HTTP ${res.status}`,
      };
    }
    return { ok: true, text };
  } catch (err: unknown) {
    return {
      ok: false,
      text: '',
      error: err instanceof Error ? err.message : 'Lỗi Jina Reader fallback',
    };
  }
}

export function getTodayVietnamDateIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '12';
  const d = parts.find((p) => p.type === 'day')?.value ?? '19';
  return `${y}-${m}-${d}`;
}

export async function recordExternalRankingSyncFailure(
  adminClient: SupabaseClient,
  sourceKey: string,
  errorMessage: string,
): Promise<void> {
  await adminClient
    .from('external_ranking_sources')
    .update({
      last_status: 'failed',
      last_error: errorMessage.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .eq('source_key', sourceKey);
}

async function fetchPpaDivisionCategories(
  defaultCountry: string,
  maxRank: number,
  rankFrom = 1,
): Promise<Map<ExternalRankingCategoryKey, NormalizedRankingEntry[]>> {
  const targets: Array<{ category: ExternalRankingCategoryKey; gender: 'M' | 'F'; division: string }> = [
    { category: 'singles_men', gender: 'M', division: 'singles' },
    { category: 'doubles_men', gender: 'M', division: 'doubles' },
    { category: 'singles_women', gender: 'F', division: 'singles' },
    { category: 'doubles_women', gender: 'F', division: 'doubles' },
    { category: 'mixed_doubles', gender: 'M', division: 'mixed' },
  ];

  const pageSize = 50;
  const startPage = Math.max(1, Math.floor((rankFrom - 1) / pageSize) + 1);
  const endPage = Math.max(startPage, Math.ceil(maxRank / pageSize));
  const out = new Map<ExternalRankingCategoryKey, NormalizedRankingEntry[]>();

  const settled = await Promise.allSettled(
    targets.map(async (t) => {
      const collected: NormalizedRankingEntry[] = [];
      const seenNorms = new Set<string>();
      for (let page = startPage; page <= endPage; page++) {
        const apiUrl = `https://www.ppatour-asia.com/wp-json/player-rankings/v1/list?gender=${t.gender}&division_type=${t.division}&ranking_type=rank&page=${page}&page_size=${pageSize}`;
        const res = await fetch(apiUrl, {
          headers: { ...BROWSER_HEADERS, Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
          cache: 'no-store',
        });
        if (!res.ok) break;
        const json = await res.json();
        const pageEntries = parsePpaWpJsonRankings(json, defaultCountry, pageSize);
        if (pageEntries.length === 0) break;
        const baseRank = (page - 1) * pageSize;
        for (let i = 0; i < pageEntries.length; i++) {
          const item = pageEntries[i]!;
          if (seenNorms.has(item.player_name_normalized)) continue;
          seenNorms.add(item.player_name_normalized);
          collected.push({
            ...item,
            rank: baseRank + i + 1,
          });
        }
        if (pageEntries.length < pageSize) break;
      }
      return collected.length >= 3 ? { category: t.category, entries: collected } : null;
    }),
  );

  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value) {
      out.set(s.value.category, s.value.entries);
    }
  }
  return out;
}

async function mirrorTopEntryAvatarsBestEffort(
  adminClient: SupabaseClient,
  entries: NormalizedRankingEntry[],
  maxMirrorCount = 15,
): Promise<void> {
  const candidates: NormalizedRankingEntry[] = [];
  for (const entry of entries) {
    if (candidates.length >= maxMirrorCount) break;
    if (!entry.avatar_url && !entry.profile_url) continue;
    // Skip checking if avatar already looks like PickGo Storage URL
    if (entry.avatar_url?.includes('external-rankings/avatars/')) continue;
    candidates.push(entry);
  }

  for (let i = 0; i < candidates.length; i += 4) {
    const batch = candidates.slice(i, i + 4);
    await Promise.allSettled(
      batch.map(async (entry) => {
        const { data: existingPro } = await adminClient
          .from('external_pro_players')
          .select('avatar_url, avatar_locked')
          .or(
            `name_normalized.eq.${entry.player_name_normalized},aliases.cs.{${entry.player_name_normalized}}`,
          )
          .limit(1)
          .maybeSingle();

        const proRow = existingPro as { avatar_url?: string | null; avatar_locked?: boolean } | null;
        if (proRow?.avatar_locked || proRow?.avatar_url) return;

        const direct = entry.avatar_url?.trim();
        const imgUrl =
          direct && isSafeExternalImageUrl(direct)
            ? direct
            : entry.profile_url
              ? await fetchProfileAvatarUrl(entry.profile_url)
              : null;
        if (!imgUrl) return;

        const mirrored = await mirrorProPlayerAvatarToStorage(
          adminClient,
          imgUrl,
          slugifyProPlayerKey(entry.player_name_normalized),
        );
        if (mirrored.ok && mirrored.publicUrl) {
          entry.avatar_url = mirrored.publicUrl;
        }
      }),
    );
  }
}

export interface SyncExternalRankingOptions {
  rank_from?: number;
  rank_to?: number;
  merge_with_current?: boolean;
}

/**
 * Fetches and validates an external ranking source across supported categories up to `target_top_n` (500),
 * supporting chunked pagination (`rank_from`..`rank_to`) and merging cleanly with existing published rows.
 */
export async function syncExternalRankingSource(
  adminClient: SupabaseClient,
  source: ExternalRankingSourceRow,
  syncTrigger: 'cron' | 'manual_sync' = 'cron',
  options: SyncExternalRankingOptions = {},
): Promise<SyncSourceResult> {
  const sourceMaxTop = Math.max(10, Math.min(source.target_top_n ?? 500, 1000));
  const rankFrom = Math.max(1, Math.min(options.rank_from ?? 1, sourceMaxTop));
  const rankTo = Math.max(
    rankFrom,
    Math.min(options.rank_to ?? Math.min(rankFrom + 99, sourceMaxTop), sourceMaxTop),
  );
  const shouldMerge = Boolean(options.merge_with_current) || rankFrom > 1;
  const targetTopN = sourceMaxTop;
  const defaultCountry = source.region_scope === 'vietnam' ? 'VN' : 'US';
  const asOfDate = getTodayVietnamDateIso();

  // Respect manual-only sources (e.g., DUPR Vietnam which locks country filter behind login)
  if (source.sync_mode === 'manual_only') {
    console.info('[rankings/sync]', {
      source_key: source.source_key,
      final_url: source.source_url,
      http_status: 200,
      parser_used: 'manual_only',
      parsed_count: 0,
    });
    return {
      source_key: source.source_key,
      display_name: source.display_name,
      ok: true,
      manual_required: true,
      status_mode: 'manual_assisted',
      status_badge:
        source.source_key === 'dupr_vietnam' ? 'DUPR khóa đăng nhập' : 'Cần nhập nhanh',
      parser_used: 'manual_only',
      final_url: source.source_url,
      http_status: 200,
      error:
        source.source_key === 'dupr_vietnam'
          ? 'DUPR khóa bộ lọc Việt Nam sau đăng nhập — giữ nguyên bản đã công bố. Bấm Nhập nhanh để dán bảng.'
          : 'Nguồn yêu cầu đăng nhập — giữ nguyên bản đã công bố. Bấm Nhập nhanh để dán bảng.',
    };
  }

  let parserUsed: 'json_api' | 'html_dom' | 'jina_reader_ai' = 'html_dom';
  let finalUrl = source.source_url;
  let httpStatus = 200;
  let categoriesMap = new Map<ExternalRankingCategoryKey, NormalizedRankingEntry[]>();

  try {
    if (source.source_key === 'ppa_world') {
      parserUsed = 'json_api';
      const [worldHtmlRes, divisionMap] = await Promise.all([
        rankFrom === 1
          ? fetchUrlTextForRankings('https://www.ppatour.com/rankings/')
          : Promise.resolve({ ok: false, status: 200, finalUrl: 'https://www.ppatour.com/rankings/', body: '' }),
        fetchPpaDivisionCategories('US', rankTo, rankFrom),
      ]);
      httpStatus = worldHtmlRes.status;
      finalUrl = worldHtmlRes.finalUrl;

      if (worldHtmlRes.ok) {
        const overallMap = parsePpaWorldRscDivisions(worldHtmlRes.body, Math.min(rankTo, 100));
        for (const [k, v] of overallMap) categoriesMap.set(k, v);
      }
      for (const [k, v] of divisionMap) categoriesMap.set(k, v);
    } else if (source.source_key === 'ppa_asia') {
      parserUsed = 'json_api';
      finalUrl = 'https://www.ppatour-asia.com/wp-json/player-rankings/v1/list';
      categoriesMap = await fetchPpaDivisionCategories('US', rankTo, rankFrom);
      if (categoriesMap.size === 0) {
        parserUsed = 'jina_reader_ai';
        const jina = await fetchViaJinaReader(source.source_url);
        if (jina.ok) {
          const ai = await extractRankingsWithGemini({
            rawContent: jina.text,
            sourceName: source.display_name,
            categoryKey: source.supported_categories[0] ?? 'singles_men',
            metricType: source.metric_type,
            defaultCountry,
            sourceUrl: source.source_url,
            targetTopN,
          });
          if (ai.entries.length >= 3) {
            categoriesMap.set(source.supported_categories[0] ?? 'singles_men', ai.entries);
          }
        }
      }
    } else if (source.source_key === 'pvna_vietnam') {
      parserUsed = 'json_api';
      finalUrl = 'https://pvna.vn/api/webPlayers';
      const pvnaTargets: Array<{
        category: ExternalRankingCategoryKey;
        gender: 'male' | 'female';
        scoreField: 'doubleScore' | 'singleScore';
      }> = [
        { category: 'doubles_men', gender: 'male', scoreField: 'doubleScore' },
        { category: 'singles_men', gender: 'male', scoreField: 'singleScore' },
        { category: 'doubles_women', gender: 'female', scoreField: 'doubleScore' },
        { category: 'singles_women', gender: 'female', scoreField: 'singleScore' },
      ];

      const pvnaPageSize = 50;
      const pvnaStartPage = Math.max(1, Math.floor((rankFrom - 1) / pvnaPageSize) + 1);
      const pvnaEndPage = Math.max(pvnaStartPage, Math.ceil(rankTo / pvnaPageSize));

      const settled = await Promise.allSettled(
        pvnaTargets.map(async (t) => {
          const collected: NormalizedRankingEntry[] = [];
          const seenNorms = new Set<string>();
          for (let page = pvnaStartPage; page <= pvnaEndPage; page++) {
            const apiUrl = `https://pvna.vn/api/webPlayers?limit=${pvnaPageSize}&page=${Math.max(0, page - 1)}&gender=${t.gender}&sortBy=${t.scoreField}&sortOrder=desc`;
            const res = await fetch(apiUrl, {
              headers: { ...BROWSER_HEADERS, Accept: 'application/json' },
              signal: AbortSignal.timeout(10_000),
              cache: 'no-store',
            });
            if (!res.ok) break;
            const json = await res.json();
            const pageEntries = parsePvnaWebPlayers(json, t.scoreField, pvnaPageSize);
            if (pageEntries.length === 0) break;
            const baseRank = (page - 1) * pvnaPageSize;
            for (let i = 0; i < pageEntries.length; i++) {
              const entry = pageEntries[i]!;
              if (seenNorms.has(entry.player_name_normalized)) continue;
              seenNorms.add(entry.player_name_normalized);
              collected.push({ ...entry, rank: baseRank + i + 1 });
            }
            if (pageEntries.length < pvnaPageSize) break;
          }
          return collected.length >= 1 ? { category: t.category, entries: collected } : null;
        }),
      );

      for (const s of settled) {
        if (s.status === 'fulfilled' && s.value) {
          categoriesMap.set(s.value.category, s.value.entries);
        }
      }

      if (categoriesMap.size === 0) {
        parserUsed = 'jina_reader_ai';
        const jina = await fetchViaJinaReader('https://pvna.vn/players');
        if (jina.ok) {
          const ai = await extractRankingsWithGemini({
            rawContent: jina.text,
            sourceName: source.display_name,
            categoryKey: 'doubles_men',
            metricType: 'rating',
            defaultCountry: 'VN',
            sourceUrl: 'https://pvna.vn/players',
            targetTopN,
          });
          if (ai.entries.length >= 3) {
            categoriesMap.set('doubles_men', ai.entries);
          }
        }
      }
    } else if (source.source_key === 'dupr_world') {
      parserUsed = 'html_dom';
      const fetched = await fetchUrlTextForRankings('https://www.dupr.com/rankings');
      httpStatus = fetched.status;
      finalUrl = fetched.finalUrl;

      if (fetched.ok) {
        categoriesMap = parseDuprWebflowRankings(fetched.body, targetTopN);
      }

      if (categoriesMap.size === 0) {
        parserUsed = 'jina_reader_ai';
        const jina = await fetchViaJinaReader('https://www.dupr.com/rankings');
        if (jina.ok) {
          const ai = await extractRankingsWithGemini({
            rawContent: jina.text,
            sourceName: source.display_name,
            categoryKey: 'doubles_men',
            metricType: 'rating',
            defaultCountry: 'US',
            sourceUrl: 'https://www.dupr.com/rankings',
            targetTopN,
          });
          if (ai.entries.length >= 3) {
            categoriesMap.set('doubles_men', ai.entries);
          }
        }
      }
    } else {
      // Generic fallback: direct HTML -> table/AI -> Jina Reader + AI
      const targetCat = source.supported_categories[0] ?? 'doubles_men';
      const fetched = await fetchUrlTextForRankings(source.source_url);
      httpStatus = fetched.status;
      finalUrl = fetched.finalUrl;

      let entries: NormalizedRankingEntry[] = [];
      if (fetched.ok) {
        entries = tryExtractHtmlTableEntries(
          fetched.body,
          source.metric_type,
          defaultCountry,
          finalUrl,
        );
        if (entries.length < 3) {
          const stripped = stripHtmlToStructuredLines(fetched.body);
          const ai = await extractRankingsWithGemini({
            rawContent: stripped,
            sourceName: source.display_name,
            categoryKey: targetCat,
            metricType: source.metric_type,
            defaultCountry,
            sourceUrl: finalUrl,
            targetTopN,
          });
          entries = ai.entries;
        }
      }
      if (entries.length < 3) {
        parserUsed = 'jina_reader_ai';
        const jina = await fetchViaJinaReader(finalUrl);
        if (jina.ok) {
          const ai = await extractRankingsWithGemini({
            rawContent: jina.text,
            sourceName: source.display_name,
            categoryKey: targetCat,
            metricType: source.metric_type,
            defaultCountry,
            sourceUrl: finalUrl,
            targetTopN,
          });
          entries = mergeRankingEntryPages(entries, ai.entries, targetTopN);
        }
      }
      if (entries.length >= 3) {
        categoriesMap.set(targetCat, entries);
      }
    }

    if (categoriesMap.size === 0) {
      const reason = `Nguồn ${source.display_name} không trả về bảng hợp lệ (HTTP ${httpStatus || 'ERR'}) — giữ nguyên bản đã công bố.`;
      await recordExternalRankingSyncFailure(adminClient, source.source_key, reason);
      console.info('[rankings/sync]', {
        source_key: source.source_key,
        final_url: finalUrl,
        http_status: httpStatus,
        parser_used: parserUsed,
        parsed_count: 0,
      });
      return {
        source_key: source.source_key,
        display_name: source.display_name,
        ok: false,
        status_mode: 'error',
        status_badge: httpStatus && httpStatus >= 300 ? `HTTP ${httpStatus}` : 'Lỗi nguồn',
        parser_used: parserUsed,
        final_url: finalUrl,
        http_status: httpStatus,
        error: reason,
      };
    }

    const categoryResults: Array<{
      category_key: string;
      entries_count: number;
      ok: boolean;
      error?: string;
    }> = [];
    let totalEntriesPublished = 0;
    let syncedCount = 0;
    let mirroredForSource = false;

    for (const [catKey, incomingEntries] of categoriesMap.entries()) {
      const { data: prevSnap } = await adminClient
        .from('external_ranking_snapshots')
        .select('id, entries_count')
        .eq('source_key', source.source_key)
        .eq('category_key', catKey)
        .eq('status', 'published')
        .order('as_of_date', { ascending: false })
        .order('synced_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const prevSnapRow = prevSnap as { id?: string; entries_count?: number } | null;
      const prevCount = prevSnapRow?.entries_count ?? 0;
      let entries = incomingEntries;

      if (shouldMerge && prevSnapRow?.id) {
        const { data: prevRows } = await adminClient
          .from('external_ranking_entries')
          .select(
            'rank, player_name, player_name_normalized, country_code, club_or_region, score_value, profile_url, avatar_url, vn_province_code, vn_region_code',
          )
          .eq('snapshot_id', prevSnapRow.id)
          .order('rank', { ascending: true })
          .limit(500);
        if (Array.isArray(prevRows) && prevRows.length > 0) {
          entries = mergeRankingEntryPages(
            prevRows as NormalizedRankingEntry[],
            incomingEntries,
            targetTopN,
          );
        }
      }

      const guardrail = validateRankingSnapshotGuardrail(
        entries,
        prevCount,
        source.metric_type,
        { targetTopN, allowShrinkOverride: shouldMerge },
      );

      if (!guardrail.valid) {
        categoryResults.push({
          category_key: catKey,
          entries_count: entries.length,
          ok: false,
          error: guardrail.errors.join(' '),
        });
        continue;
      }

      // Mirror up to 15 portraits best-effort for the primary category per sync run to stay within Serverless timeout
      if (!mirroredForSource) {
        mirroredForSource = true;
        await mirrorTopEntryAvatarsBestEffort(adminClient, entries, 15);
      }

      const { error: pubError } = await adminClient.rpc('publish_external_ranking_snapshot', {
        p_source_key: source.source_key,
        p_category_key: catKey,
        p_as_of_date: asOfDate,
        p_source_url: source.source_url,
        p_entries: entries,
        p_sync_trigger: syncTrigger,
        p_note: `Đồng bộ tự động ${parserUsed} (${entries.length}/${targetTopN})`,
      });

      if (pubError) {
        categoryResults.push({
          category_key: catKey,
          entries_count: entries.length,
          ok: false,
          error: pubError.message,
        });
      } else {
        syncedCount += 1;
        totalEntriesPublished += entries.length;
        categoryResults.push({
          category_key: catKey,
          entries_count: entries.length,
          ok: true,
        });
      }
    }

    console.info('[rankings/sync]', {
      source_key: source.source_key,
      final_url: finalUrl,
      http_status: httpStatus,
      parser_used: parserUsed,
      categories_synced: syncedCount,
      total_entries: totalEntriesPublished,
    });

    if (syncedCount === 0) {
      const firstErr =
        categoryResults.find((c) => !c.ok)?.error ||
        `Không thể công bố dữ liệu mới cho ${source.display_name}.`;
      await recordExternalRankingSyncFailure(adminClient, source.source_key, firstErr);
      return {
        source_key: source.source_key,
        display_name: source.display_name,
        ok: false,
        status_mode: 'error',
        status_badge: httpStatus && httpStatus >= 300 ? `HTTP ${httpStatus}` : 'Lỗi công bố',
        parser_used: parserUsed,
        final_url: finalUrl,
        http_status: httpStatus,
        categories_synced: 0,
        total_categories: source.supported_categories.length,
        category_results: categoryResults,
        error: firstErr,
      };
    }

    const primaryCount = categoryResults[0]?.entries_count ?? totalEntriesPublished;
    return {
      source_key: source.source_key,
      display_name: source.display_name,
      ok: true,
      status_mode: 'synced',
      status_badge: `✓ ${primaryCount} VĐV`,
      category_key: categoryResults[0]?.category_key,
      entries_count: primaryCount,
      categories_synced: syncedCount,
      total_categories: source.supported_categories.length,
      parser_used: parserUsed,
      final_url: finalUrl,
      http_status: httpStatus,
      category_results: categoryResults,
    };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : 'Lỗi không xác định khi đồng bộ';
    await recordExternalRankingSyncFailure(adminClient, source.source_key, errMsg);
    return {
      source_key: source.source_key,
      display_name: source.display_name,
      ok: false,
      status_mode: 'error',
      status_badge: httpStatus && httpStatus >= 300 ? `HTTP ${httpStatus}` : 'Lỗi nguồn',
      parser_used: parserUsed,
      final_url: finalUrl,
      http_status: httpStatus,
      error: errMsg,
    };
  }
}
