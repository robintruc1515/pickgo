import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  NewsEventMeta,
  NewsRegionScope,
  NewsSourceRow,
  RawCrawledArticle,
} from './types';

/**
 * Removes Vietnamese diacritics and normalizes text to lowercase ASCII tokens.
 */
export function stripVietnameseAccents(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

/**
 * Strips trailing publisher suffixes added by Google News RSS
 * (e.g. "Giải Pickleball Sông Hàn khởi tranh - Báo Đà Nẵng" -> "Giải Pickleball Sông Hàn khởi tranh").
 */
export function stripPublisherSuffix(rawTitle: string): {
  cleanTitle: string;
  extractedPublisher: string | null;
} {
  const trimmed = rawTitle.trim();
  const dashIdx = trimmed.lastIndexOf(' - ');
  if (dashIdx > 18 && trimmed.length - dashIdx <= 42) {
    const candidatePub = trimmed.slice(dashIdx + 3).trim();
    const candidateTitle = trimmed.slice(0, dashIdx).trim();
    if (candidateTitle.length >= 15 && candidatePub.length >= 2) {
      return { cleanTitle: candidateTitle, extractedPublisher: candidatePub };
    }
  }
  return { cleanTitle: trimmed, extractedPublisher: null };
}

/**
 * Computes a deterministic deduplication hash from normalized title + date bucket (YYYY-MM-DD)
 * so multiple newspapers syndicating the same event are collapsed cleanly.
 */
export function computeNewsDedupeHash(
  title: string,
  publishedAtIso?: string | null,
): string {
  const { cleanTitle } = stripPublisherSuffix(title);
  const normalizedTitle = stripVietnameseAccents(cleanTitle)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let dateBucket = '';
  if (publishedAtIso) {
    const d = new Date(publishedAtIso);
    if (!Number.isNaN(d.getTime())) {
      dateBucket = d.toISOString().slice(0, 10);
    }
  }

  const seed = `${normalizedTitle}|${dateBucket}`;
  return crypto.createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 32);
}

const DANANG_KEYWORDS_ASCII = [
  'da nang',
  'lien chieu',
  'hai chau',
  'son tra',
  'ngu hanh son',
  'cam le',
  'thanh khe',
  'hoa vang',
  'tuyen son',
  'cau song han',
  'bien my khe',
];

/**
 * Detects whether text explicitly mentions Da Nang city, its districts, or major sports complexes.
 */
export function detectDaNangLocation(text: string | null | undefined): boolean {
  if (!text) return false;
  const ascii = ` ${stripVietnameseAccents(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;

  return DANANG_KEYWORDS_ASCII.some((kw) => ascii.includes(` ${kw} `));
}

/**
 * Refines region_scope: promotes 'vietnam' items mentioning Da Nang directly to 'danang'.
 */
export function refineRegionScope(
  baseScope: NewsRegionScope,
  combinedText: string,
): NewsRegionScope {
  if (baseScope === 'danang') return 'danang';
  if (baseScope === 'vietnam' && detectDaNangLocation(combinedText)) {
    return 'danang';
  }
  return baseScope;
}

export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

export function stripHtmlToExcerpt(html: string, maxChars = 560): string {
  const noScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const decoded = decodeXmlEntities(noScripts)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (decoded.length <= maxChars) return decoded;
  return `${decoded.slice(0, maxChars).trim()}…`;
}

function extractTagContent(block: string, tagNames: string[]): string {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const match = block.match(regex);
    if (match?.[1]) {
      return decodeXmlEntities(match[1]).trim();
    }
  }
  return '';
}

function extractLinkFromEntry(block: string): string {
  const atomHref =
    block.match(/<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["']/i)?.[1] ??
    block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1];
  if (atomHref) {
    return decodeXmlEntities(atomHref).trim();
  }
  const rssLink = extractTagContent(block, ['link']);
  if (rssLink) return rssLink;

  const guidLink = block.match(/<guid(?:\s+isPermaLink=["']true["'])?>([\s\S]*?)<\/guid>/i)?.[1];
  if (guidLink) {
    const cleaned = decodeXmlEntities(guidLink).trim();
    if (/^https?:\/\//i.test(cleaned)) return cleaned;
  }
  return '';
}

function isUsableThumbnailUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  // Filter out Google News 1x1 beacons or generic Google branding icons
  if (
    trimmed.includes('googleusercontent.com/J6_coFbogxhRI9iM864NL_liGXvsQp2AupsKei7z0cNNfDvGUmWUy20nuUhkREQyrpY4bEeIBuc') ||
    trimmed.includes('news.google.com') ||
    trimmed.includes('1x1') ||
    trimmed.includes('pixel.')
  ) {
    return false;
  }
  return true;
}

function extractThumbnailFromEntry(block: string): string | null {
  const candidates: Array<string | undefined> = [
    block.match(/<media:content[^>]+url=["']([^"']+)["']/i)?.[1],
    block.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i)?.[1],
    block.match(/<enclosure[^>]+url=["']([^"']+)["'][^>]*type=["']image\/[^"']+["']/i)?.[1],
    block.match(/<enclosure[^>]+type=["']image\/[^"']+["'][^>]*url=["']([^"']+)["']/i)?.[1],
  ];

  const decodedRaw = decodeXmlEntities(block);
  const imgInHtml = decodedRaw.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i)?.[1];
  candidates.push(imgInHtml);

  for (const c of candidates) {
    if (c) {
      const cleaned = decodeXmlEntities(c).trim();
      if (isUsableThumbnailUrl(cleaned)) {
        return cleaned;
      }
    }
  }
  return null;
}

export function matchesKeywordFilter(
  text: string,
  keywordFilter: string[] | null | undefined,
): boolean {
  if (!keywordFilter || keywordFilter.length === 0) return true;
  const hayAscii = stripVietnameseAccents(text).toLowerCase();
  const hayRaw = text.toLowerCase();
  return keywordFilter.some((kw) => {
    const trimmed = kw.trim().toLowerCase();
    if (!trimmed) return false;
    const kwAscii = stripVietnameseAccents(trimmed);
    return hayRaw.includes(trimmed) || hayAscii.includes(kwAscii);
  });
}

/**
 * Parses RSS 2.0, Google News RSS, Atom, or YouTube RSS XML into normalized RawCrawledArticle records.
 */
export function parseRssOrAtomXml(
  xml: string,
  source: Pick<
    NewsSourceRow,
    'id' | 'name' | 'region_scope' | 'source_type' | 'keyword_filter' | 'trust_level'
  >,
  maxItems = 12,
): RawCrawledArticle[] {
  if (!xml || !xml.trim()) return [];

  const itemBlocks =
    xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) ??
    xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) ??
    [];

  const results: RawCrawledArticle[] = [];

  for (const block of itemBlocks) {
    if (results.length >= maxItems) break;

    const rawTitleWithPub = extractTagContent(block, ['title']);
    const link = extractLinkFromEntry(block);
    if (!rawTitleWithPub || !link || !/^https?:\/\//i.test(link)) {
      continue;
    }

    const sourceTagPublisher = extractTagContent(block, ['source']);
    const { cleanTitle, extractedPublisher } =
      source.source_type === 'google_news_rss'
        ? stripPublisherSuffix(rawTitleWithPub)
        : { cleanTitle: rawTitleWithPub.trim(), extractedPublisher: null };

    const rawDescHtml = extractTagContent(block, [
      'content:encoded',
      'description',
      'summary',
      'content',
      'media:description',
    ]);
    const rawExcerpt = stripHtmlToExcerpt(rawDescHtml, 560);

    const combinedText = `${cleanTitle} ${rawExcerpt}`;
    if (!matchesKeywordFilter(combinedText, source.keyword_filter)) {
      continue;
    }

    const rawPubDate = extractTagContent(block, [
      'pubDate',
      'published',
      'updated',
      'dc:date',
    ]);
    const parsedDate = rawPubDate ? new Date(rawPubDate) : new Date();
    const publishedAt = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    const effectiveSourceName =
      sourceTagPublisher || extractedPublisher || source.name;
    const detectedRegion = refineRegionScope(source.region_scope, combinedText);
    const thumbnailUrl = extractThumbnailFromEntry(block);
    const dedupeHash = computeNewsDedupeHash(cleanTitle, publishedAt);

    results.push({
      sourceId: source.id,
      sourceName: effectiveSourceName,
      sourceUrl: link,
      rawTitle: cleanTitle,
      rawExcerpt,
      publishedAt,
      thumbnailUrl,
      defaultRegion: detectedRegion,
      trustLevel: source.trust_level,
      dedupeHash,
    });
  }

  return results;
}

export const RSS_FEED_TIMEOUT_MS = 7000;

/**
 * Fetches an external RSS/Atom XML feed with timeout and standard reader headers.
 */
export async function fetchExternalRssArticles(
  source: NewsSourceRow,
  maxItems = 10,
): Promise<RawCrawledArticle[]> {
  let res: Response;
  try {
    res = await fetch(source.feed_url, {
      method: 'GET',
      headers: {
        'User-Agent': 'PickGoNewsBot/1.0 (+https://pickgo.live/news)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
      },
      signal: AbortSignal.timeout(RSS_FEED_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === 'TimeoutError' || err.name === 'AbortError')
    ) {
      throw new Error(`Quá thời gian chờ (7s) từ nguồn ${source.name}`);
    }
    throw err;
  }

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} từ nguồn ${source.name}`);
  }

  const xml = await res.text();
  return parseRssOrAtomXml(xml, source, maxItems);
}

/**
 * Pulls newly created or registration-open public tournaments on PickGo (`pickgo_internal`).
 */
export async function fetchPickGoInternalTournaments(
  supabase: SupabaseClient,
  source: NewsSourceRow,
  publicAppUrl = 'https://pickgo.live',
): Promise<RawCrawledArticle[]> {
  const { data: rows, error } = await supabase
    .from('tournaments')
    .select(
      'id, name, slug, status, start_date, end_date, location, venue_name, venue_address, created_at, clubs!tournaments_club_id_fkey(name)',
    )
    .in('status', ['registration', 'registration_closed', 'in_progress'])
    .order('created_at', { ascending: false })
    .limit(25);

  if (error) {
    throw new Error(`Lỗi đọc giải nội bộ PickGo: ${error.message}`);
  }

  const requireDaNang = source.feed_url.includes('/danang') || source.region_scope === 'danang';
  const base = publicAppUrl.replace(/\/+$/, '') || 'https://pickgo.live';
  const articles: RawCrawledArticle[] = [];

  for (const row of rows ?? []) {
    const locBundle = [
      row.name,
      row.location,
      row.venue_name,
      row.venue_address,
    ]
      .filter(Boolean)
      .join(' ');

    const isDaNang = detectDaNangLocation(locBundle);
    if (requireDaNang && !isDaNang) continue;

    const clubObj = row.clubs as unknown as { name?: string } | null;
    const organizer = clubObj?.name || 'Giải Pickleball PickGo';
    const isRegOpen = row.status === 'registration';
    const targetUrl = isRegOpen
      ? `${base}/register/${row.slug}`
      : `${base}/live/${row.slug}`;

    const eventMeta: NewsEventMeta = {
      event_date: row.start_date ?? null,
      location: row.location || (isDaNang ? 'Đà Nẵng' : 'Việt Nam'),
      venue_name: row.venue_name ?? null,
      registration_url: isRegOpen ? targetUrl : null,
    };

    const rawTitle = isRegOpen
      ? `Mở đăng ký: ${row.name}`
      : `Sôi động giải đấu: ${row.name}`;

    const rawExcerpt = [
      `Đơn vị tổ chức: ${organizer}.`,
      row.start_date ? `Ngày khởi tranh: ${row.start_date}.` : '',
      row.venue_name || row.location
        ? `Địa điểm: ${[row.venue_name, row.location].filter(Boolean).join(', ')}.`
        : '',
      isRegOpen ? 'Đang mở cổng đăng ký trực tuyến trên PickGo.' : 'Theo dõi trực tiếp bảng đấu và tỷ số live trên PickGo.',
    ]
      .filter(Boolean)
      .join(' ');

    articles.push({
      sourceId: source.id,
      sourceName: `PickGo • ${organizer}`,
      sourceUrl: targetUrl,
      rawTitle,
      rawExcerpt,
      publishedAt: row.created_at ?? new Date().toISOString(),
      thumbnailUrl: null,
      defaultRegion: isDaNang ? 'danang' : source.region_scope,
      trustLevel: source.trust_level,
      dedupeHash: computeNewsDedupeHash(row.name, row.start_date ?? row.created_at),
      precomputedEventMeta: eventMeta,
    });
  }

  return articles;
}

function isBlockedPrivateHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(lower)) return true;
  if (/^10\./.test(lower)) return true;
  if (/^192\.168\./.test(lower)) return true;
  if (/^169\.254\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return true;
  return false;
}

/**
 * Safely fetches public OpenGraph metadata + short visible snippet from a news/event URL
 * for Super Admin Quick-Ingest (with SSRF protection and 7s timeout).
 */
export async function fetchUrlMetadataForQuickIngest(rawUrl: string): Promise<{
  canonicalUrl: string;
  sourceName: string;
  title: string;
  excerpt: string;
  thumbnailUrl: string | null;
}> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Đường dẫn URL không hợp lệ.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Chỉ hỗ trợ đường dẫn http:// hoặc https://.');
  }
  if (isBlockedPrivateHostname(parsed.hostname)) {
    throw new Error('Không cho phép truy cập địa chỉ nội bộ.');
  }

  const fallbackHost = parsed.hostname.replace(/^www\./i, '');

  try {
    const res = await fetch(parsed.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'PickGoNewsBot/1.0 (+https://pickgo.live/news)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      },
      signal: AbortSignal.timeout(7000),
      cache: 'no-store',
    });

    if (!res.ok) {
      return {
        canonicalUrl: parsed.toString(),
        sourceName: fallbackHost,
        title: fallbackHost,
        excerpt: '',
        thumbnailUrl: null,
      };
    }

    const html = (await res.text()).slice(0, 180_000);
    const pickMeta = (prop: string) =>
      html.match(
        new RegExp(
          `<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`,
          'i',
        ),
      )?.[1] ??
      html.match(
        new RegExp(
          `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`,
          'i',
        ),
      )?.[1] ??
      '';

    const ogTitle = decodeXmlEntities(pickMeta('og:title') || pickMeta('twitter:title')).trim();
    const tagTitle = decodeXmlEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
    const ogDesc = decodeXmlEntities(
      pickMeta('og:description') || pickMeta('description') || pickMeta('twitter:description'),
    ).trim();
    const ogSite = decodeXmlEntities(pickMeta('og:site_name')).trim();
    const ogImage = decodeXmlEntities(pickMeta('og:image') || pickMeta('twitter:image')).trim();

    const paragraphMatches = html.match(/<p(?:\s[^>]*)?>[\s\S]*?<\/p>/gi) ?? [];
    const bodySnippet = stripHtmlToExcerpt(paragraphMatches.slice(0, 6).join(' '), 800);

    return {
      canonicalUrl: parsed.toString(),
      sourceName: ogSite || fallbackHost,
      title: ogTitle || tagTitle || `Bản tin từ ${fallbackHost}`,
      excerpt: [ogDesc, bodySnippet].filter(Boolean).join(' ').slice(0, 1000),
      thumbnailUrl: isUsableThumbnailUrl(ogImage) ? ogImage : null,
    };
  } catch {
    return {
      canonicalUrl: parsed.toString(),
      sourceName: fallbackHost,
      title: `Bản tin từ ${fallbackHost}`,
      excerpt: '',
      thumbnailUrl: null,
    };
  }
}
