import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExternalRankingRegionScope } from '@tournament-os/engine';
import {
  downloadAndValidateAvatarBytes,
  extractOgImageFromHtml,
  fetchProfileAvatarUrl,
  isSafeExternalImageUrl,
  JUNK_AVATAR_URL_PATTERN,
  mirrorProPlayerAvatarToStorage,
  slugifyProPlayerKey,
} from './avatar-sync';
import type {
  AvatarCandidateItem,
  AvatarSyncBatchItem,
  AvatarSyncResult,
  ExternalAvatarSource,
} from './types';

const BOT_USER_AGENT = 'PickGo-AvatarBot/1.0 (https://www.pickgo.live)';
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIER_TIMEOUT_MS = 6_000;
const GEMINI_SEARCH_TIMEOUT_MS = 12_000;
const GEMINI_VISION_TIMEOUT_MS = 8_000;
const MAX_STORED_CANDIDATES = 5;
const MAX_TIER4_PROBES = 3;
const BATCH_CONCURRENCY = 3;
const RETRY_AFTER_DAYS = 7;

const SPORTS_KEYWORD_RE =
  /pickleball|tennis|quần vợt|quan vot|vận động viên|van dong vien|tay vợt|tay vot|player|athlete|championship|tour|pro\b|dupr|ppa|mlp/i;

const GENERIC_HUB_PATHS = new Set([
  'https://www.dupr.com/rankings',
  'https://dupr.com/rankings',
  'https://pvna.vn/players',
  'https://www.pvna.vn/players',
  'https://www.ppatour.com/rankings/',
  'https://www.ppatour.com/rankings',
  'https://www.ppatour-asia.com/rankings/',
  'https://www.ppatour-asia.com/rankings',
]);

const SKIP_SOCIAL_HOSTS = [
  'facebook.com',
  'instagram.com',
  'tiktok.com',
  'x.com',
  'twitter.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'pinterest.com',
];

const EXTRA_JUNK_CONTEXT_RE =
  /logo|icon|favicon|banner|sponsor|advert|ads\b|sprite|placeholder|default-avatar|badge|flag|watermark|emoji|illustration|cartoon|clipart|vector|mascot|paddle[-_]?icon|racket[-_]?icon|silhouette|stock[-_]?vector|freepik|vecteezy|shutterstock|istockphoto|dreamstime|123rf|pngtree|clipartmax|cleanpng|flaticon|icons8/i;

export interface ProPlayerForDiscovery {
  id: string;
  canonical_name: string;
  name_normalized: string;
  aliases?: string[] | null;
  country_code?: string | null;
  avatar_url?: string | null;
  avatar_locked?: boolean;
  avatar_candidates?: AvatarCandidateItem[] | null;
  avatar_attempt_count?: number | null;
  profile_links?: Record<string, string> | null;
}

export interface DiscoverAvatarOptions {
  excludeUrls?: string[];
  /** Shared SHA-256 content hashes seen earlier in the same discovery batch (blocks duplicate image bytes). */
  seenContentHashes?: Set<string>;
  /** When true, skips DB write (useful for dry-run / live verification scripts). */
  dryRun?: boolean;
  /** When true, skips Storage upload and only validates bytes (useful when service role key is absent). */
  skipStorageUpload?: boolean;
}

export interface DiscoverAvatarResult {
  status: 'found' | 'not_found' | 'skipped_locked';
  avatar_url?: string | null;
  storage_path?: string | null;
  avatar_source?: ExternalAvatarSource | null;
  raw_source_url?: string | null;
  candidates: AvatarCandidateItem[];
  byte_length?: number;
  reason?: string;
}

export interface VisionCheckResult {
  is_real_human_photo: boolean;
  is_illustration_or_cartoon: boolean;
  is_text_banner_or_logo: boolean;
  has_clear_human_face: boolean;
  confidence: number;
}

export function passesStrictPortraitVision(vision: VisionCheckResult | null): boolean {
  if (!vision) return false;
  return (
    vision.is_real_human_photo === true &&
    vision.is_illustration_or_cartoon === false &&
    vision.is_text_banner_or_logo === false &&
    vision.has_clear_human_face === true &&
    Number(vision.confidence ?? 0) >= 0.75
  );
}

export function normalizeAsciiTokenText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isLikelyJunkImageUrl(
  url: string | null | undefined,
  altOrContext?: string | null,
): boolean {
  if (!url) return true;
  if (!isSafeExternalImageUrl(url)) return true;
  if (JUNK_AVATAR_URL_PATTERN.test(url)) return true;
  if (altOrContext && EXTRA_JUNK_CONTEXT_RE.test(altOrContext)) return true;
  return false;
}

function isGenericHubUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  if (GENERIC_HUB_PATHS.has(trimmed)) return true;
  if (GENERIC_HUB_PATHS.has(trimmed.replace(/\/$/, ''))) return true;
  return false;
}

function isBlockedSocialUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return SKIP_SOCIAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return true;
  }
}

/**
 * Generates clean search name variants including canonical name, ASCII normalized form,
 * reversed Western order for Vietnamese names (e.g. "Lý Hoàng Nam" -> "Hoang Nam Ly"),
 * and saved aliases.
 */
export function generateSearchNameVariants(
  canonicalName: string,
  aliases?: string[] | null,
  countryCode?: string | null,
): string[] {
  const out = new Set<string>();
  const add = (v: string | null | undefined) => {
    const clean = (v ?? '').replace(/\s+/g, ' ').trim();
    if (clean.length >= 2) out.add(clean);
  };

  add(canonicalName);
  const ascii = normalizeAsciiTokenText(canonicalName);
  if (ascii) add(ascii);

  const tokens = ascii.split(' ').filter(Boolean);
  if ((countryCode || '').toUpperCase() === 'VN' && tokens.length >= 2) {
    // Vietnamese surname-first -> Western given-name-first (e.g. "ly hoang nam" -> "hoang nam ly")
    add([...tokens.slice(1), tokens[0]].join(' '));
    // Also common 2-word reversed form when 3+ tokens (e.g. "huynh thien phuc" -> "phuc huynh")
    if (tokens.length >= 3) {
      add(`${tokens[tokens.length - 1]} ${tokens[0]}`);
    }
  }

  for (const al of aliases ?? []) {
    const clean = (al ?? '').trim();
    if (clean.length >= 2) add(clean);
  }

  return [...out];
}

/**
 * Verifies a page title / athlete name strictly matches the target player or an alias
 * so homonyms like "Tyra Banks" never match "Hurricane Tyra Black".
 */
export function doesTitleOrTextMatchPlayer(
  candidateText: string | null | undefined,
  canonicalName: string,
  aliases?: string[] | null,
): boolean {
  const targetNorm = normalizeAsciiTokenText(candidateText);
  if (!targetNorm) return false;
  const targetTokens = new Set(targetNorm.split(' ').filter((t) => t.length >= 2));

  const namePool = [canonicalName, ...(aliases ?? [])];
  for (const name of namePool) {
    const nNorm = normalizeAsciiTokenText(name);
    if (!nNorm) continue;
    if (targetNorm === nNorm || targetNorm.includes(nNorm)) return true;

    const nameTokens = nNorm.split(' ').filter((t) => t.length >= 2);
    if (nameTokens.length === 0) continue;

    const matched = nameTokens.filter((t) => targetTokens.has(t));
    // For 1-2 word names require all tokens; for 3+ word names require >= 2 tokens AND the last token (surname/given name)
    if (nameTokens.length <= 2) {
      if (matched.length === nameTokens.length) return true;
    } else {
      const surname = nameTokens[0]!;
      const given = nameTokens[nameTokens.length - 1]!;
      if (
        matched.length >= Math.min(3, nameTokens.length) ||
        (matched.length >= 2 && targetTokens.has(surname) && targetTokens.has(given))
      ) {
        return true;
      }
    }
  }

  return false;
}

function decodeNextImageUrl(rawSrc: string, baseUrl: string): string | null {
  try {
    const cleaned = rawSrc.replace(/&amp;/g, '&');
    if (cleaned.includes('/_next/image')) {
      const u = new URL(cleaned, baseUrl);
      const inner = u.searchParams.get('url');
      if (inner) {
        return new URL(inner, baseUrl).toString();
      }
    }
    return new URL(cleaned, baseUrl).toString();
  } catch {
    return null;
  }
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pushCandidate(
  list: AvatarCandidateItem[],
  seen: Set<string>,
  item: AvatarCandidateItem,
): void {
  const cleanUrl = (item.url ?? '').trim();
  if (!cleanUrl || seen.has(cleanUrl) || isLikelyJunkImageUrl(cleanUrl)) return;
  seen.add(cleanUrl);
  list.push({
    url: cleanUrl,
    source: item.source,
    page_url: item.page_url ?? null,
    score: Math.round(item.score * 100) / 100,
    ...(item.rejected ? { rejected: true } : {}),
  });
}

// ---------------------------------------------------------------------------
// TIER 1: Official PPA Tour, PPA Tour Asia, PVNA & Saved Player Profile URLs
// ---------------------------------------------------------------------------
async function discoverTier1Official(
  player: ProPlayerForDiscovery,
  nameVariants: string[],
  candidates: AvatarCandidateItem[],
  seen: Set<string>,
): Promise<void> {
  const country = (player.country_code || 'US').toUpperCase();
  const tasks: Array<Promise<void>> = [];

  // 1a. Saved per-player profile links (skip generic rankings hub pages)
  const links = player.profile_links ?? {};
  for (const [key, rawUrl] of Object.entries(links)) {
    if (!rawUrl || isGenericHubUrl(rawUrl) || !isSafeExternalImageUrl(rawUrl)) continue;
    const source: ExternalAvatarSource =
      key === 'ppa'
        ? 'ppa_official'
        : key === 'dupr'
          ? 'dupr_official'
          : key === 'pvna'
            ? 'pvna_official'
            : 'profile_og';
    tasks.push(
      (async () => {
        const img = await fetchProfileAvatarUrl(rawUrl);
        if (img && !isLikelyJunkImageUrl(img)) {
          pushCandidate(candidates, seen, {
            url: img,
            source,
            page_url: rawUrl,
            score: 1.0,
          });
        }
      })(),
    );
  }

  // 1b. PVNA API (Vietnam players — read ONLY name & avatarUrl, ZERO PII)
  if (country === 'VN') {
    tasks.push(
      (async () => {
        for (const variant of nameVariants.slice(0, 2)) {
          try {
            const url = `https://pvna.vn/api/webPlayers?search=${encodeURIComponent(variant)}&limit=5`;
            const res = await fetch(url, {
              headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
              redirect: 'follow',
              signal: AbortSignal.timeout(TIER_TIMEOUT_MS),
              cache: 'no-store',
            });
            if (!res.ok) continue;
            const json = (await res.json()) as {
              data?: { players?: Array<Record<string, unknown>> };
              players?: Array<Record<string, unknown>>;
            };
            const list = Array.isArray(json?.data?.players)
              ? json.data.players
              : Array.isArray(json?.players)
                ? json.players
                : [];
            for (const row of list) {
              const rowName = typeof row.name === 'string' ? row.name : '';
              const avatarUrl =
                typeof row.avatarUrl === 'string'
                  ? row.avatarUrl.trim()
                  : typeof row.avatar === 'string'
                    ? row.avatar.trim()
                    : '';
              if (!avatarUrl || !isSafeExternalImageUrl(avatarUrl)) continue;
              if (doesTitleOrTextMatchPlayer(rowName, player.canonical_name, player.aliases)) {
                pushCandidate(candidates, seen, {
                  url: avatarUrl,
                  source: 'pvna_official',
                  page_url: 'https://pvna.vn/players',
                  score: 0.96,
                });
              }
            }
            if (candidates.some((c) => c.source === 'pvna_official')) break;
          } catch {
            // Best-effort per variant
          }
        }
      })(),
    );
  }

  // 1c. PPA Tour official headshot path & athlete page (slug check)
  const slugVariants = [...new Set(nameVariants.map((n) => slugifyProPlayerKey(n)).filter(Boolean))].slice(0, 3);
  tasks.push(
    (async () => {
      for (const slug of slugVariants) {
        const directHeadshot = `https://www.ppatour.com/ppa/pros/${slug}.jpg`;
        try {
          const headRes = await fetch(directHeadshot, {
            method: 'HEAD',
            headers: { 'User-Agent': BROWSER_USER_AGENT },
            redirect: 'follow',
            signal: AbortSignal.timeout(TIER_TIMEOUT_MS),
            cache: 'no-store',
          });
          const ct = (headRes.headers.get('content-type') || '').toLowerCase();
          if (headRes.ok && ct.startsWith('image/')) {
            pushCandidate(candidates, seen, {
              url: directHeadshot,
              source: 'ppa_directory',
              page_url: `https://www.ppatour.com/athletes/${slug}/`,
              score: 1.0,
            });
            break;
          }
        } catch {
          // Continue to HTML fallback
        }

        // Try athlete page only if direct pros/<slug>.jpg missed
        try {
          const athleteUrl = `https://www.ppatour.com/athletes/${slug}/`;
          const res = await fetch(athleteUrl, {
            headers: { 'User-Agent': BROWSER_USER_AGENT },
            redirect: 'follow',
            signal: AbortSignal.timeout(TIER_TIMEOUT_MS),
            cache: 'no-store',
          });
          if (!res.ok) continue;
          const html = await res.text();
          const title = stripHtmlTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
          if (!doesTitleOrTextMatchPlayer(title, player.canonical_name, player.aliases)) continue;

          // Match /ppa/pros/ or /ppa/heroes/ inside <img alt="Player Name" src="/_next/image?url=...">
          const imgRegex = /<img[^>]+>/gi;
          let m: RegExpExecArray | null;
          while ((m = imgRegex.exec(html)) !== null) {
            const tag = m[0];
            if (!/\/ppa\/(?:pros|heroes)\//i.test(tag)) continue;
            const srcMatch = /(?:src|srcset)=["']([^"',\s]+)/i.exec(tag);
            const decoded = srcMatch?.[1] ? decodeNextImageUrl(srcMatch[1], athleteUrl) : null;
            if (decoded && !isLikelyJunkImageUrl(decoded)) {
              pushCandidate(candidates, seen, {
                url: decoded,
                source: 'ppa_directory',
                page_url: athleteUrl,
                score: /\/ppa\/pros\//i.test(decoded) ? 1.0 : 0.94,
              });
            }
          }
          if (candidates.some((c) => c.source === 'ppa_directory')) break;
        } catch {
          // Continue
        }
      }
    })(),
  );

  // 1d. PPA Tour Asia WP-JSON athlete search
  tasks.push(
    (async () => {
      for (const variant of nameVariants.slice(0, 2)) {
        try {
          const apiUrl = `https://www.ppatour-asia.com/wp-json/wp/v2/athlete?search=${encodeURIComponent(variant)}&per_page=3&_embed=1`;
          const res = await fetch(apiUrl, {
            headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
            redirect: 'follow',
            signal: AbortSignal.timeout(TIER_TIMEOUT_MS),
            cache: 'no-store',
          });
          if (!res.ok) continue;
          const rows = (await res.json()) as Array<{
            title?: { rendered?: string };
            link?: string;
            _embedded?: { 'wp:featuredmedia'?: Array<{ source_url?: string }> };
          }>;
          if (!Array.isArray(rows)) continue;
          for (const row of rows) {
            const title = stripHtmlTags(row.title?.rendered ?? '');
            if (!doesTitleOrTextMatchPlayer(title, player.canonical_name, player.aliases)) continue;
            const mediaUrl = row._embedded?.['wp:featuredmedia']?.[0]?.source_url;
            if (mediaUrl && !isLikelyJunkImageUrl(mediaUrl)) {
              pushCandidate(candidates, seen, {
                url: mediaUrl,
                source: 'ppa_directory',
                page_url: row.link ?? null,
                score: 0.95,
              });
            }
          }
        } catch {
          // Best-effort
        }
      }
    })(),
  );

  await Promise.allSettled(tasks);
}

// ---------------------------------------------------------------------------
// TIER 2: Wikipedia & Wikimedia Commons API (Strict Sport Context Verification)
// ---------------------------------------------------------------------------
async function discoverTier2Wikipedia(
  player: ProPlayerForDiscovery,
  nameVariants: string[],
  candidates: AvatarCandidateItem[],
  seen: Set<string>,
): Promise<void> {
  const country = (player.country_code || 'US').toUpperCase();
  const hosts =
    country === 'VN' ? ['vi.wikipedia.org', 'en.wikipedia.org'] : ['en.wikipedia.org'];
  const primaryName = nameVariants[0] ?? player.canonical_name;
  const queries = [`${primaryName} pickleball`, primaryName];

  const tasks: Array<Promise<void>> = [];
  for (const host of hosts) {
    for (const q of queries) {
      tasks.push(
        (async () => {
          try {
            const apiUrl = `https://${host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=3&prop=pageimages|extracts&pithumbsize=512&exintro=1&explaintext=1&exchars=500&format=json`;
            const res = await fetch(apiUrl, {
              headers: { 'User-Agent': BOT_USER_AGENT, Accept: 'application/json' },
              signal: AbortSignal.timeout(TIER_TIMEOUT_MS),
              cache: 'no-store',
            });
            if (!res.ok) return;
            const json = (await res.json()) as {
              query?: {
                pages?: Record<
                  string,
                  {
                    pageid?: number;
                    title?: string;
                    extract?: string;
                    thumbnail?: { source?: string };
                  }
                >;
              };
            };
            const pages = Object.values(json?.query?.pages ?? {});
            for (const page of pages) {
              const title = page.title ?? '';
              const extract = page.extract ?? '';
              const thumb = page.thumbnail?.source ?? '';
              if (!thumb || isLikelyJunkImageUrl(thumb)) continue;
              if (!doesTitleOrTextMatchPlayer(title, player.canonical_name, player.aliases)) {
                continue;
              }
              if (!SPORTS_KEYWORD_RE.test(extract)) continue;

              const score = /pickleball/i.test(extract) ? 0.92 : 0.88;
              pushCandidate(candidates, seen, {
                url: thumb,
                source: 'wikipedia',
                page_url: `https://${host}/?curid=${page.pageid ?? ''}`,
                score,
              });
            }
          } catch {
            // Best-effort
          }
        })(),
      );
    }
  }

  await Promise.allSettled(tasks);
}

// ---------------------------------------------------------------------------
// TIER 3: Gemini Flash + Google Search Grounding (VN & Top 50 News Discovery)
// ---------------------------------------------------------------------------
async function extractPortraitCandidatesFromArticle(
  pageUrl: string,
  player: ProPlayerForDiscovery,
): Promise<AvatarCandidateItem[]> {
  if (!isSafeExternalImageUrl(pageUrl) || isBlockedSocialUrl(pageUrl)) return [];
  const found: AvatarCandidateItem[] = [];
  const localSeen = new Set<string>();

  try {
    const res = await fetch(pageUrl, {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIER_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const finalUrl = res.url || pageUrl;
    if (!isSafeExternalImageUrl(finalUrl)) return [];
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text/html') && !ct.includes('xhtml')) return [];

    const html = await res.text();
    const isOfficialSource = /ppatour|majorleaguepickleball|pickleball\.com|dupr\.com/i.test(
      finalUrl,
    );

    const og = extractOgImageFromHtml(html, finalUrl);
    if (og && !isLikelyJunkImageUrl(og)) {
      pushCandidate(found, localSeen, {
        url: og,
        source: isOfficialSource ? 'web_ai_discovery' : 'news_og',
        page_url: finalUrl,
        score: isOfficialSource ? 0.85 : 0.78,
      });
    }

    // Also inspect <img> tags mentioning player name tokens in alt/src/title
    const imgRegex = /<img[^>]+>/gi;
    let m: RegExpExecArray | null;
    let scanned = 0;
    while ((m = imgRegex.exec(html)) !== null && scanned < 80) {
      scanned += 1;
      const tag = m[0];
      const srcMatch = /(?:data-src|src)=["']([^"']+)["']/i.exec(tag);
      const altMatch = /(?:alt|title)=["']([^"']*)["']/i.exec(tag);
      const rawSrc = srcMatch?.[1] ?? '';
      const altText = altMatch?.[1] ?? '';
      if (!rawSrc || rawSrc.startsWith('data:')) continue;
      if (!doesTitleOrTextMatchPlayer(`${altText} ${rawSrc}`, player.canonical_name, player.aliases)) {
        continue;
      }
      try {
        const resolved = new URL(rawSrc.replace(/&amp;/g, '&'), finalUrl).toString();
        if (!isLikelyJunkImageUrl(resolved, altText)) {
          pushCandidate(found, localSeen, {
            url: resolved,
            source: isOfficialSource ? 'web_ai_discovery' : 'news_og',
            page_url: finalUrl,
            score: isOfficialSource ? 0.86 : 0.82,
          });
        }
      } catch {
        // Skip invalid URL
      }
    }
  } catch {
    // Best-effort per article
  }

  return found.slice(0, 3);
}

async function discoverTier3GeminiSearch(
  player: ProPlayerForDiscovery,
  apiKey: string,
  candidates: AvatarCandidateItem[],
  seen: Set<string>,
): Promise<void> {
  if (!apiKey) return;
  const isVn = (player.country_code || '').toUpperCase() === 'VN';
  const prompt = isVn
    ? `Tìm trang hồ sơ vận động viên hoặc bài báo thể thao uy tín có ảnh chân dung của tay vợt Pickleball Việt Nam "${player.canonical_name}". Ưu tiên nguồn: ppatour-asia.com, ppatour.com, majorleaguepickleball.net, thekitchenpickle.com, vnexpress.net, dantri.com.vn, tuoitre.vn, thanhnien.vn, thethao247.vn, webthethao.vn, 24h.com.vn, pickleball.com. Bỏ qua Facebook/Instagram/TikTok. Liệt kê ngắn gọn tối đa 5 URL trang web phù hợp.`
    : `Find official athlete profile pages or reputable pickleball news articles featuring a clear portrait photo of professional pickleball player "${player.canonical_name}". Prioritize ppatour.com, ppatour-asia.com, majorleaguepickleball.net, dupr.com, usapickleball.org, thedinkpickleball.com, pickleball.com. Exclude Facebook/Instagram/TikTok. List up to 5 relevant page URLs.`;

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  const pageUrls = new Set<string>();

  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: AbortSignal.timeout(GEMINI_SEARCH_TIMEOUT_MS),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            tools: [{ google_search: {} }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 1024,
            },
          }),
        },
      );
      if (!res.ok) continue;

      const json = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
          groundingMetadata?: {
            groundingChunks?: Array<{ web?: { uri?: string } }>;
          };
        }>;
      };

      const first = json.candidates?.[0];
      for (const chunk of first?.groundingMetadata?.groundingChunks ?? []) {
        const uri = chunk?.web?.uri?.trim();
        if (uri && isSafeExternalImageUrl(uri) && !isBlockedSocialUrl(uri) && !isGenericHubUrl(uri)) {
          pageUrls.add(uri);
        }
      }

      const fullText = (first?.content?.parts ?? []).map((p) => p.text ?? '').join('\n');
      const urlMatches = fullText.match(/https:\/\/[^\s)"'>\]\\]+/gi) ?? [];
      for (const rawUrl of urlMatches) {
        const cleaned = rawUrl.replace(/[.,;!?]+$/, '');
        if (
          isSafeExternalImageUrl(cleaned) &&
          !isBlockedSocialUrl(cleaned) &&
          !isGenericHubUrl(cleaned)
        ) {
          pageUrls.add(cleaned);
        }
      }

      if (pageUrls.size > 0) break;
    } catch {
      // Fall back to next model
    }
  }

  const targetPages = [...pageUrls].slice(0, 4);
  if (targetPages.length === 0) return;

  const settled = await Promise.allSettled(
    targetPages.map((u) => extractPortraitCandidatesFromArticle(u, player)),
  );
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    for (const item of s.value) {
      pushCandidate(candidates, seen, item);
    }
  }
}

// ---------------------------------------------------------------------------
// TIER 4: Gemini Flash Vision Portrait Verification
// ---------------------------------------------------------------------------
export async function verifyPortraitWithGeminiVision(
  bytes: Uint8Array,
  mimeType: string,
  apiKey: string,
): Promise<VisionCheckResult | null> {
  if (!apiKey || bytes.byteLength === 0 || bytes.byteLength > 3 * 1024 * 1024) return null;
  const base64 = Buffer.from(bytes).toString('base64');
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];

  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: AbortSignal.timeout(GEMINI_VISION_TIMEOUT_MS),
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: 'Inspect this image strictly for use as a real sports athlete profile avatar. Reject illustrations, cartoons, drawings of paddles/rackets, vector art, posters, event banners, images dominated by text overlays, logos, memes, screenshots, or images without a clear real human face. Return pure JSON only: {"is_real_human_photo": boolean, "is_illustration_or_cartoon": boolean, "is_text_banner_or_logo": boolean, "has_clear_human_face": boolean, "confidence": number between 0 and 1}.',
                  },
                  {
                    inline_data: {
                      mime_type: mimeType || 'image/jpeg',
                      data: base64,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.0,
              maxOutputTokens: 200,
              responseMimeType: 'application/json',
            },
          }),
        },
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = (json.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? '')
        .join('')
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = JSON.parse(rawText) as Partial<VisionCheckResult>;
      if (typeof parsed.is_real_human_photo === 'boolean') {
        return {
          is_real_human_photo: parsed.is_real_human_photo,
          is_illustration_or_cartoon: Boolean(parsed.is_illustration_or_cartoon),
          is_text_banner_or_logo: Boolean(parsed.is_text_banner_or_logo),
          has_clear_human_face: Boolean(parsed.has_clear_human_face),
          confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0))),
        };
      }
    } catch {
      // Try fallback model
    }
  }
  return null;
}

function mergeCandidatesList(
  existing: AvatarCandidateItem[] | null | undefined,
  fresh: AvatarCandidateItem[],
): AvatarCandidateItem[] {
  const byUrl = new Map<string, AvatarCandidateItem>();
  for (const item of existing ?? []) {
    if (!item?.url) continue;
    byUrl.set(item.url, { ...item });
  }
  for (const item of fresh) {
    if (!item?.url) continue;
    const prev = byUrl.get(item.url);
    byUrl.set(item.url, {
      ...item,
      ...(prev?.rejected ? { rejected: true } : {}),
    });
  }
  return [...byUrl.values()]
    .sort((a, b) => Number(Boolean(a.rejected)) - Number(Boolean(b.rejected)) || b.score - a.score)
    .slice(0, MAX_STORED_CANDIDATES);
}

/**
 * 4-tier zero-touch portrait discovery pipeline for a single external pro player:
 *   Tier 1: Official PPA Tour / PPA Asia / PVNA / saved profile_links
 *   Tier 2: Wikipedia & Wikimedia Commons API (strict sports extract verification)
 *   Tier 3: Gemini 2.5 Flash + Google Search Grounding (VN & Top 50 web/news)
 *   Tier 4: Technical byte check + Gemini Flash Vision filter + WebP mirror to public-assets
 */
export async function discoverAndMirrorProPlayerAvatar(
  adminClient: SupabaseClient | null,
  player: ProPlayerForDiscovery,
  options: DiscoverAvatarOptions = {},
): Promise<DiscoverAvatarResult> {
  if (player.avatar_locked) {
    return {
      status: 'skipped_locked',
      candidates: player.avatar_candidates ?? [],
      reason: 'Ảnh đã được khóa (avatar_locked = true).',
    };
  }

  const excludedSet = new Set<string>();
  for (const u of options.excludeUrls ?? []) {
    if (u) excludedSet.add(u.trim());
  }
  for (const c of player.avatar_candidates ?? []) {
    if (c?.rejected && c.url) excludedSet.add(c.url.trim());
  }

  const seen = new Set<string>(excludedSet);
  const discovered: AvatarCandidateItem[] = [];
  const nameVariants = generateSearchNameVariants(
    player.canonical_name,
    player.aliases,
    player.country_code,
  );
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();

  // Tier 1: Official sources (fastest, highest precision)
  await discoverTier1Official(player, nameVariants, discovered, seen);

  // Tier 2: Wikipedia (free, fast, verified sports context)
  if (discovered.length < 2) {
    await discoverTier2Wikipedia(player, nameVariants, discovered, seen);
  }

  // Tier 3: Gemini Search Grounding (only when fewer than 2 strong candidates found)
  if (discovered.length < 2 && apiKey) {
    await discoverTier3GeminiSearch(player, apiKey, discovered, seen);
  }

  // Rank candidates by score DESC
  const sortedCandidates = [...discovered].sort((a, b) => b.score - a.score);
  const mergedCandidates = mergeCandidatesList(player.avatar_candidates, sortedCandidates);

  // Tier 4: Validate top 3 candidates technically + Vision check for Tier 3 news/web images
  let selectedCandidate: AvatarCandidateItem | null = null;
  let mirroredPublicUrl: string | null = null;
  let mirroredStoragePath: string | null = null;
  let verifiedByteLength = 0;

  for (const cand of sortedCandidates.slice(0, MAX_TIER4_PROBES)) {
    // Block any candidate URL already saved on another pro player (anti shared default/clipart avatar)
    if (adminClient) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: dupUrlRows } = await (adminClient as any)
        .from('external_pro_players')
        .select('id')
        .neq('id', player.id)
        .eq('avatar_url', cand.url)
        .limit(1);
      if (Array.isArray(dupUrlRows) && dupUrlRows.length > 0) {
        for (const mc of mergedCandidates) {
          if (mc.url === cand.url) mc.rejected = true;
        }
        continue;
      }
    }

    const dl = await downloadAndValidateAvatarBytes(cand.url);
    if (!dl.ok || !dl.bytes) continue;

    // Block identical image byte payloads across players within the same discovery batch
    const contentHash = createHash('sha256').update(dl.bytes).digest('hex');
    if (options.seenContentHashes?.has(contentHash)) {
      for (const mc of mergedCandidates) {
        if (mc.url === cand.url) mc.rejected = true;
      }
      continue;
    }

    // Strict Vision check applies to ALL non-PPA-studio candidates when GEMINI_API_KEY is available
    const isTrustedPpaStudio =
      cand.source === 'ppa_official' || cand.source === 'ppa_directory';
    const needsVision = !isTrustedPpaStudio && Boolean(apiKey);
    if (needsVision) {
      const vision = await verifyPortraitWithGeminiVision(
        dl.bytes,
        dl.contentType ?? 'image/jpeg',
        apiKey,
      );
      if (vision && !passesStrictPortraitVision(vision)) {
        // Mark rejected inside merged candidates
        for (const mc of mergedCandidates) {
          if (mc.url === cand.url) mc.rejected = true;
        }
        continue;
      }
    }

    if (options.skipStorageUpload || !adminClient) {
      options.seenContentHashes?.add(contentHash);
      selectedCandidate = cand;
      mirroredPublicUrl = cand.url;
      verifiedByteLength = dl.bytes.byteLength;
      break;
    }

    const mirrored = await mirrorProPlayerAvatarToStorage(
      adminClient,
      cand.url,
      slugifyProPlayerKey(player.name_normalized, player.id),
      { bytes: dl.bytes, contentType: dl.contentType },
    );
    if (mirrored.ok && mirrored.publicUrl) {
      options.seenContentHashes?.add(contentHash);
      selectedCandidate = cand;
      mirroredPublicUrl = mirrored.publicUrl;
      mirroredStoragePath = mirrored.storagePath ?? null;
      verifiedByteLength = mirrored.byteLength ?? dl.bytes.byteLength;
      break;
    }
  }

  const nextAttemptCount = Number(player.avatar_attempt_count ?? 0) + 1;
  const nowIso = new Date().toISOString();

  if (selectedCandidate && mirroredPublicUrl) {
    if (!options.dryRun && adminClient) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (adminClient as any)
        .from('external_pro_players')
        .update({
          avatar_url: mirroredPublicUrl,
          avatar_storage_path: mirroredStoragePath,
          avatar_source: selectedCandidate.source,
          avatar_candidates: mergedCandidates,
          avatar_discovery_status: 'found',
          avatar_last_attempt_at: nowIso,
          avatar_attempt_count: nextAttemptCount,
          avatar_next_retry_at: null,
          avatar_updated_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', player.id)
        .eq('avatar_locked', false);
    }

    return {
      status: 'found',
      avatar_url: mirroredPublicUrl,
      storage_path: mirroredStoragePath,
      avatar_source: selectedCandidate.source,
      raw_source_url: selectedCandidate.url,
      candidates: mergedCandidates,
      byte_length: verifiedByteLength,
    };
  }

  // Not found after all 3 tiers -> schedule retry in 7 days to preserve quota
  const retryAtIso = new Date(Date.now() + RETRY_AFTER_DAYS * 24 * 60 * 60 * 1000).toISOString();
  if (!options.dryRun && adminClient) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (adminClient as any)
      .from('external_pro_players')
      .update({
        avatar_candidates: mergedCandidates,
        avatar_discovery_status: 'not_found',
        avatar_last_attempt_at: nowIso,
        avatar_attempt_count: nextAttemptCount,
        avatar_next_retry_at: retryAtIso,
        updated_at: nowIso,
      })
      .eq('id', player.id)
      .eq('avatar_locked', false);
  }

  return {
    status: 'not_found',
    candidates: mergedCandidates,
    reason: 'Không tìm thấy ảnh chân dung hợp lệ qua cả 3 tầng nguồn.',
  };
}

export interface AutoAvatarBatchOptions {
  batch_size?: number;
  region_scope?: ExternalRankingRegionScope | 'all';
  max_rank?: number;
  include_not_found_retry?: boolean;
}

/**
 * Processes a bounded batch (default 6, max 8, concurrency 3) of missing pro player portraits,
 * strictly prioritizing highest published rank (`rank ASC`) and skipping locked/cooldown rows.
 */
export async function runAutoAvatarDiscoveryBatch(
  adminClient: SupabaseClient,
  options: AutoAvatarBatchOptions = {},
): Promise<AvatarSyncResult> {
  const batchSize = Math.max(1, Math.min(options.batch_size ?? 6, 8));
  const maxRank = Math.max(1, Math.min(options.max_rank ?? 500, 500));
  const includeRetry = Boolean(options.include_not_found_retry);
  const filterKey =
    options.region_scope && options.region_scope !== 'all' ? options.region_scope : 'missing';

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
      not_found: 0,
      skipped: 0,
      failed: 0,
      total_candidates: 0,
      remaining_missing_count: 0,
      has_more: false,
      next_cursor_offset: 0,
      items: [],
      details: [],
    };
  }

  const nowMs = Date.now();
  const allItems = listPayload.items as Array<
    ProPlayerForDiscovery & {
      best_rank: number | null;
      avatar_next_retry_at?: string | null;
      avatar_discovery_status?: string | null;
    }
  >;

  const eligible = allItems.filter((item) => {
    if (item.avatar_url || item.avatar_locked) return false;
    if (item.best_rank !== null && item.best_rank > maxRank) return false;
    if (!includeRetry && item.avatar_next_retry_at) {
      const retryMs = Date.parse(item.avatar_next_retry_at);
      if (Number.isFinite(retryMs) && retryMs > nowMs) return false;
    }
    return true;
  });

  // Sort strictly across 3 priority bands: Top 1-50 -> Top 51-150 -> Top 151-500
  const getRankBand = (rank: number | null) => {
    const r = rank ?? 9999;
    if (r <= 50) return 0;
    if (r <= 150) return 1;
    return 2;
  };
  eligible.sort(
    (a, b) =>
      getRankBand(a.best_rank) - getRankBand(b.best_rank) ||
      (a.best_rank ?? 9999) - (b.best_rank ?? 9999) ||
      a.canonical_name.localeCompare(b.canonical_name),
  );

  const batch = eligible.slice(0, batchSize);
  const seenContentHashes = new Set<string>();
  const items: AvatarSyncBatchItem[] = [];
  let updated = 0;
  let notFound = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < batch.length; i += BATCH_CONCURRENCY) {
    const slice = batch.slice(i, i + BATCH_CONCURRENCY);
    const settled = await Promise.allSettled(
      slice.map((player) =>
        discoverAndMirrorProPlayerAvatar(adminClient, player, { seenContentHashes }),
      ),
    );

    for (let j = 0; j < settled.length; j++) {
      const player = slice[j]!;
      const outcome = settled[j]!;
      if (outcome.status === 'rejected') {
        failed += 1;
        items.push({
          pro_player_id: player.id,
          canonical_name: player.canonical_name,
          status: 'failed',
          reason: outcome.reason instanceof Error ? outcome.reason.message : 'Lỗi quét ảnh',
        });
        continue;
      }

      const res = outcome.value;
      if (res.status === 'found' && res.avatar_url) {
        updated += 1;
        items.push({
          pro_player_id: player.id,
          canonical_name: player.canonical_name,
          status: 'updated',
          avatar_url: res.avatar_url,
          avatar_source: res.avatar_source ?? null,
        });
      } else if (res.status === 'skipped_locked') {
        skipped += 1;
        items.push({
          pro_player_id: player.id,
          canonical_name: player.canonical_name,
          status: 'skipped',
          reason: res.reason,
        });
      } else {
        notFound += 1;
        items.push({
          pro_player_id: player.id,
          canonical_name: player.canonical_name,
          status: 'not_found',
          reason: res.reason,
        });
      }
    }
  }

  const remaining = Math.max(0, eligible.length - batch.length);

  return {
    processed: batch.length,
    updated,
    not_found: notFound,
    skipped,
    failed,
    total_candidates: eligible.length,
    remaining_missing_count: remaining,
    has_more: remaining > 0,
    next_cursor_offset: 0,
    items,
    details: items.map((it) => ({
      pro_player_id: it.pro_player_id,
      canonical_name: it.canonical_name,
      status: it.status,
      reason: it.reason,
      avatar_url: it.avatar_url ?? undefined,
      avatar_source: it.avatar_source ?? null,
    })),
  };
}

export interface AuditCleanAvatarsOptions {
  batch_size?: number;
  offset?: number;
  dry_run?: boolean;
}

export interface AuditCleanAvatarItem {
  pro_player_id: string;
  canonical_name: string;
  avatar_source: string | null;
  action: 'kept' | 'cleaned' | 'skipped';
  reason: string;
  vision?: VisionCheckResult | null;
}

export interface AuditCleanAvatarsResult {
  checked: number;
  cleaned: number;
  kept: number;
  skipped: number;
  remaining: number;
  has_more: boolean;
  next_offset: number;
  used_vision: boolean;
  items: AuditCleanAvatarItem[];
}

/**
 * Audits non-locked pro player avatars (excluding trusted PPA studio & manual admin uploads)
 * with strict Gemini Flash Vision check and clears illustrations, cartoons, logos, or text banners.
 */
export async function auditAndCleanBadAvatars(
  adminClient: SupabaseClient,
  options: AuditCleanAvatarsOptions = {},
): Promise<AuditCleanAvatarsResult> {
  const batchSize = Math.max(1, Math.min(options.batch_size ?? 12, 24));
  const offset = Math.max(0, options.offset ?? 0);
  const dryRun = Boolean(options.dry_run);
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: rows, error } = await (adminClient as any)
    .from('external_pro_players')
    .select('id, canonical_name, avatar_url, avatar_source, avatar_locked')
    .eq('avatar_locked', false)
    .not('avatar_url', 'is', null)
    .not('avatar_source', 'in', '(ppa_official,ppa_directory,admin_upload,admin_url)')
    .order('updated_at', { ascending: false })
    .range(offset, offset + batchSize - 1);

  if (error || !Array.isArray(rows) || rows.length === 0) {
    return {
      checked: 0,
      cleaned: 0,
      kept: 0,
      skipped: 0,
      remaining: 0,
      has_more: false,
      next_offset: offset,
      used_vision: Boolean(apiKey),
      items: [],
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { count: totalEligible } = await (adminClient as any)
    .from('external_pro_players')
    .select('id', { count: 'exact', head: true })
    .eq('avatar_locked', false)
    .not('avatar_url', 'is', null)
    .not('avatar_source', 'in', '(ppa_official,ppa_directory,admin_upload,admin_url)');

  const items: AuditCleanAvatarItem[] = [];
  let cleaned = 0;
  let kept = 0;
  let skipped = 0;

  for (const row of rows as Array<{
    id: string;
    canonical_name: string;
    avatar_url: string;
    avatar_source: string | null;
    avatar_locked: boolean;
  }>) {
    if (row.avatar_locked || !row.avatar_url) {
      skipped += 1;
      items.push({
        pro_player_id: row.id,
        canonical_name: row.canonical_name,
        avatar_source: row.avatar_source,
        action: 'skipped',
        reason: 'Ảnh đã khóa hoặc rỗng.',
      });
      continue;
    }

    let shouldClean = false;
    let reason = 'Ảnh chân dung hợp lệ.';
    let vision: VisionCheckResult | null = null;

    if (JUNK_AVATAR_URL_PATTERN.test(row.avatar_url) || EXTRA_JUNK_CONTEXT_RE.test(row.avatar_url)) {
      shouldClean = true;
      reason = 'URL chứa mẫu banner/logo/minh họa.';
    } else if (apiKey) {
      const dl = await downloadAndValidateAvatarBytes(row.avatar_url);
      if (!dl.ok || !dl.bytes) {
        shouldClean = true;
        reason = 'Không tải được ảnh hoặc file lỗi/quá nhỏ.';
      } else {
        vision = await verifyPortraitWithGeminiVision(
          dl.bytes,
          dl.contentType ?? 'image/jpeg',
          apiKey,
        );
        if (vision && !passesStrictPortraitVision(vision)) {
          shouldClean = true;
          if (vision.is_illustration_or_cartoon) {
            reason = `Ảnh minh họa / hoạt hình (conf=${vision.confidence.toFixed(2)}).`;
          } else if (vision.is_text_banner_or_logo) {
            reason = `Ảnh banner chữ / logo / poster (conf=${vision.confidence.toFixed(2)}).`;
          } else if (!vision.is_real_human_photo || !vision.has_clear_human_face) {
            reason = `Không rõ khuôn mặt VĐV thật (conf=${vision.confidence.toFixed(2)}).`;
          } else {
            reason = `Độ tin cậy thấp (${vision.confidence.toFixed(2)} < 0.75).`;
          }
        }
      }
    }

    if (shouldClean) {
      if (!dryRun) {
        const nowIso = new Date().toISOString();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (adminClient as any)
          .from('external_pro_players')
          .update({
            avatar_url: null,
            avatar_storage_path: null,
            avatar_source: null,
            avatar_discovery_status: 'pending',
            avatar_next_retry_at: null,
            updated_at: nowIso,
          })
          .eq('id', row.id)
          .eq('avatar_locked', false);

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (adminClient as any)
          .from('external_ranking_entries')
          .update({ avatar_url: null })
          .eq('pro_player_id', row.id);
      }
      cleaned += 1;
      items.push({
        pro_player_id: row.id,
        canonical_name: row.canonical_name,
        avatar_source: row.avatar_source,
        action: 'cleaned',
        reason,
        vision,
      });
    } else {
      kept += 1;
      items.push({
        pro_player_id: row.id,
        canonical_name: row.canonical_name,
        avatar_source: row.avatar_source,
        action: 'kept',
        reason,
        vision,
      });
    }
  }

  const totalNum = typeof totalEligible === 'number' ? totalEligible : offset + rows.length;
  const nextOffset = dryRun ? offset + rows.length : offset + kept + skipped;
  const remaining = Math.max(0, totalNum - (offset + rows.length));

  return {
    checked: rows.length,
    cleaned,
    kept,
    skipped,
    remaining,
    has_more: remaining > 0,
    next_offset: nextOffset,
    used_vision: Boolean(apiKey),
    items,
  };
}
