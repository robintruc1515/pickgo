import type { SupabaseClient } from '@supabase/supabase-js';
import { buildFallbackNewsBrief, summarizeNewsWithAiEditor } from './ai-editor';
import {
  fetchExternalRssArticles,
  fetchPickGoInternalTournaments,
} from './rss-fetcher';
import type {
  NewsRegionScope,
  NewsSourceRow,
  RawCrawledArticle,
} from './types';

export interface NewsBotRunStats {
  fetched: number;
  inserted: number;
  skipped_duplicate: number;
  sources_scanned: number;
  ai_summarized: number;
  fallback_used: number;
  ai_last_error: string | null;
  by_region: Record<NewsRegionScope, number>;
  errors: Array<{ source: string; error: string }>;
  ran_at: string;
  duration_ms: number;
}

const RSS_CONCURRENCY_LIMIT = 4;
const AI_BUDGET_MS = 38_000;

/**
 * Runs async workers with a bounded concurrency limit using `Promise.allSettled`
 * semantics so slow or failing external feeds cannot abort the overall run.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  if (items.length === 0) return [];
  const concurrency = Math.max(1, Math.min(limit, items.length));
  const results = new Array<PromiseSettledResult<R>>(items.length);
  let nextIndex = 0;

  async function consume() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      try {
        const value = await worker(items[idx] as T);
        results[idx] = { status: 'fulfilled', value };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => consume()));
  return results;
}

/**
 * Interleaves crawled candidates across the 3 regions (`danang`, `vietnam`, `international`)
 * so a single capped run (<= 15 new items) populates all 3 regional feeds evenly.
 */
function interleaveByRegion(candidates: RawCrawledArticle[]): RawCrawledArticle[] {
  const buckets: Record<NewsRegionScope, RawCrawledArticle[]> = {
    danang: [],
    vietnam: [],
    international: [],
  };
  for (const item of candidates) {
    buckets[item.defaultRegion].push(item);
  }

  const ordered: RawCrawledArticle[] = [];
  const order: NewsRegionScope[] = ['danang', 'vietnam', 'international'];
  let idx = 0;
  while (
    buckets.danang.length > idx ||
    buckets.vietnam.length > idx ||
    buckets.international.length > idx
  ) {
    for (const region of order) {
      const candidate = buckets[region][idx];
      if (candidate) ordered.push(candidate);
    }
    idx++;
  }
  return ordered;
}

/**
 * Scans all active `news_sources`, deduplicates by `source_url` & `dedupe_hash`,
 * summarizes up to `maxNewItems` (default 15) articles via AI/fallback editor,
 * inserts into `news_items`, and updates `last_fetched_at` / `last_error`.
 */
export async function runNewsBotCrawl(
  supabase: SupabaseClient,
  options?: { maxNewItems?: number; publicAppUrl?: string },
): Promise<NewsBotRunStats> {
  const startedAt = Date.now();
  const maxNewItems = Math.min(25, Math.max(1, options?.maxNewItems ?? 15));
  const publicAppUrl = options?.publicAppUrl ?? 'https://pickgo.live';

  const stats: NewsBotRunStats = {
    fetched: 0,
    inserted: 0,
    skipped_duplicate: 0,
    sources_scanned: 0,
    ai_summarized: 0,
    fallback_used: 0,
    ai_last_error: null,
    by_region: { danang: 0, vietnam: 0, international: 0 },
    errors: [],
    ran_at: new Date().toISOString(),
    duration_ms: 0,
  };

  const { data: sourceRows, error: srcErr } = await supabase
    .from('news_sources')
    .select('*')
    .eq('is_active', true)
    .order('region_scope', { ascending: true });

  if (srcErr) {
    throw new Error(`Không thể tải danh sách nguồn tin: ${srcErr.message}`);
  }

  const activeSources = (sourceRows ?? []) as NewsSourceRow[];
  stats.sources_scanned = activeSources.length;
  if (activeSources.length === 0) {
    stats.duration_ms = Date.now() - startedAt;
    return stats;
  }

  // Fetch active sources in bounded concurrent batches with per-source error isolation
  const crawlSettled = await runWithConcurrency(
    activeSources,
    RSS_CONCURRENCY_LIMIT,
    async (source) => {
      const nowIso = new Date().toISOString();
      try {
        let items: RawCrawledArticle[] = [];
        if (source.source_type === 'pickgo_internal') {
          items = await fetchPickGoInternalTournaments(supabase, source, publicAppUrl);
        } else if (
          source.source_type === 'rss' ||
          source.source_type === 'google_news_rss' ||
          source.source_type === 'youtube_rss'
        ) {
          items = await fetchExternalRssArticles(source, 8);
        }

        await supabase
          .from('news_sources')
          .update({ last_fetched_at: nowIso, last_error: null })
          .eq('id', source.id);

        return items;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi kết nối nguồn RSS';
        stats.errors.push({ source: source.name, error: msg });
        await supabase
          .from('news_sources')
          .update({ last_fetched_at: nowIso, last_error: msg.slice(0, 300) })
          .eq('id', source.id);
        return [] as RawCrawledArticle[];
      }
    },
  );

  const allCrawled = crawlSettled.flatMap((result, idx) => {
    if (result.status === 'fulfilled') return result.value;
    const sourceName = activeSources[idx]?.name ?? 'Nguồn RSS';
    const msg =
      result.reason instanceof Error ? result.reason.message : 'Lỗi quét nguồn RSS';
    stats.errors.push({ source: sourceName, error: msg });
    return [] as RawCrawledArticle[];
  });
  stats.fetched = allCrawled.length;
  if (allCrawled.length === 0) {
    stats.duration_ms = Date.now() - startedAt;
    return stats;
  }

  // Intra-batch deduplication first
  const seenUrls = new Set<string>();
  const seenHashes = new Set<string>();
  const uniqueBatch: RawCrawledArticle[] = [];

  for (const item of interleaveByRegion(allCrawled)) {
    if (seenUrls.has(item.sourceUrl) || seenHashes.has(item.dedupeHash)) {
      stats.skipped_duplicate++;
      continue;
    }
    seenUrls.add(item.sourceUrl);
    seenHashes.add(item.dedupeHash);
    uniqueBatch.push(item);
  }

  // Check existing URLs & dedupe_hashes in DB
  const candidateUrls = uniqueBatch.map((i) => i.sourceUrl);
  const candidateHashes = uniqueBatch.map((i) => i.dedupeHash);

  const [{ data: existingByUrl }, { data: existingByHash }] = await Promise.all([
    supabase.from('news_items').select('source_url').in('source_url', candidateUrls),
    supabase.from('news_items').select('dedupe_hash').in('dedupe_hash', candidateHashes),
  ]);

  const dbUrlSet = new Set((existingByUrl ?? []).map((r) => r.source_url as string));
  const dbHashSet = new Set((existingByHash ?? []).map((r) => r.dedupe_hash as string));

  const freshCandidates: RawCrawledArticle[] = [];
  for (const item of uniqueBatch) {
    if (dbUrlSet.has(item.sourceUrl) || dbHashSet.has(item.dedupeHash)) {
      stats.skipped_duplicate++;
      continue;
    }
    freshCandidates.push(item);
  }

  const toProcess = freshCandidates.slice(0, maxNewItems);

  for (const raw of toProcess) {
    try {
      const editorialInput = {
        rawTitle: raw.rawTitle,
        rawExcerpt: raw.rawExcerpt,
        sourceName: raw.sourceName,
        sourceUrl: raw.sourceUrl,
        defaultRegion: raw.defaultRegion,
        precomputedEventMeta: raw.precomputedEventMeta,
      };
      const edited =
        Date.now() - startedAt >= AI_BUDGET_MS
          ? buildFallbackNewsBrief(editorialInput)
          : await summarizeNewsWithAiEditor(editorialInput);

      const status = raw.trustLevel === 'auto_publish' ? 'published' : 'pending';

      const { error: insErr } = await supabase.from('news_items').insert({
        source_id: raw.sourceId,
        source_name: raw.sourceName,
        source_url: raw.sourceUrl,
        dedupe_hash: raw.dedupeHash,
        region_scope: edited.region_scope,
        category: edited.category,
        title: edited.title,
        summary_bullets: edited.summary_bullets,
        event_meta: edited.event_meta,
        thumbnail_url: raw.thumbnailUrl,
        hot_score: edited.hot_score,
        is_breaking: false,
        status,
        published_at: raw.publishedAt,
      });

      if (insErr) {
        if (insErr.code === '23505') {
          stats.skipped_duplicate++;
        } else {
          stats.errors.push({ source: raw.sourceName, error: insErr.message });
        }
      } else {
        stats.inserted++;
        if (edited.used_ai) {
          stats.ai_summarized++;
        } else {
          stats.fallback_used++;
          if (edited.ai_error && !stats.ai_last_error) {
            stats.ai_last_error = edited.ai_error;
          }
        }
        stats.by_region[edited.region_scope] =
          (stats.by_region[edited.region_scope] ?? 0) + 1;
      }
    } catch (err) {
      stats.errors.push({
        source: raw.sourceName,
        error: err instanceof Error ? err.message : 'Lỗi biên tập tin',
      });
    }
  }

  stats.duration_ms = Date.now() - startedAt;
  return stats;
}
