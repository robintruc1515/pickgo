import { unstable_cache, revalidateTag } from 'next/cache';
import { cookies } from 'next/headers';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import type {
  ExternalRankingCategoryKey,
} from '@tournament-os/engine';
import { hasSupabaseSessionCookie } from '@/lib/auth/login-helpers';
import type {
  ExternalRankingSourceRow,
  PublicExternalRankingPayload,
  VnRankingGeoSummary,
} from '@/lib/external-rankings/types';
import type { NewsItemRow } from '@/lib/news-bot/types';

export const RANKINGS_CACHE_TAG = 'external-rankings';
export const NEWS_CACHE_TAG = 'pickgo-news';

const PUBLIC_CACHE_REVALIDATE_SECONDS = 120;

/**
 * Strictly cookie-free anon Supabase client safe to use inside `unstable_cache`.
 * Never call `@/lib/supabase/server`'s `createClient()` inside `unstable_cache`
 * because reading `cookies()` throws a dynamic-server-usage error in Next.js 15.
 */
function createPublicAnonClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key';
  return createSupabaseClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * Checks whether the current SSR request carries a Supabase session cookie.
 * Allows public pages (`/rankings`, `/news`) to skip `getCachedUserContext()`
 * entirely for anonymous guests (saving `auth.getUser()` + 4 DB queries).
 */
export async function hasRequestSupabaseAuthCookie(): Promise<boolean> {
  const cookieStore = await cookies();
  const header = cookieStore
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  return hasSupabaseSessionCookie(header);
}

/**
 * Safe wrapper around `revalidateTag` that never crashes outside a Next.js
 * request runtime (e.g. inside Vitest unit tests or standalone scripts).
 */
export function safeRevalidateTag(tag: string): void {
  try {
    revalidateTag(tag);
  } catch {
    // Ignore outside Next.js runtime context
  }
}

export const getCachedRankingSources = unstable_cache(
  async (): Promise<ExternalRankingSourceRow[]> => {
    const supabase = createPublicAnonClient();
    const { data, error } = await supabase
      .from('external_ranking_sources')
      .select(
        'source_key, display_name, system_code, region_scope, metric_type, metric_label, source_url, sync_mode, supported_categories, methodology_vi, is_active, display_order, last_synced_at, last_status, last_error',
      )
      .eq('is_active', true)
      .order('display_order', { ascending: true });

    if (error || !Array.isArray(data)) {
      return [];
    }
    return data as ExternalRankingSourceRow[];
  },
  ['public-ranking-sources-v1'],
  {
    revalidate: PUBLIC_CACHE_REVALIDATE_SECONDS,
    tags: [RANKINGS_CACHE_TAG],
  },
);

export const getCachedPublicRanking = unstable_cache(
  async (
    sourceKey: string,
    categoryKey: ExternalRankingCategoryKey,
    limit = 50,
    offset = 0,
  ): Promise<PublicExternalRankingPayload | null> => {
    const supabase = createPublicAnonClient();
    const { data, error } = await supabase.rpc('get_public_external_ranking', {
      p_source_key: sourceKey,
      p_category_key: categoryKey,
      p_search: null,
      p_limit: limit,
      p_offset: offset,
    });

    if (error || !data) {
      return null;
    }
    return data as PublicExternalRankingPayload;
  },
  ['public-external-ranking-v2'],
  {
    revalidate: PUBLIC_CACHE_REVALIDATE_SECONDS,
    tags: [RANKINGS_CACHE_TAG],
  },
);

export const getCachedVnGeoSummary = unstable_cache(
  async (
    sourceKey: string,
    categoryKey: ExternalRankingCategoryKey,
  ): Promise<VnRankingGeoSummary | null> => {
    const supabase = createPublicAnonClient();
    const { data, error } = await supabase.rpc('get_vn_ranking_geo_summary', {
      p_source_key: sourceKey,
      p_category_key: categoryKey,
    });

    if (error || !data) {
      return null;
    }
    return data as VnRankingGeoSummary;
  },
  ['public-vn-ranking-geo-summary-v1'],
  {
    revalidate: PUBLIC_CACHE_REVALIDATE_SECONDS,
    tags: [RANKINGS_CACHE_TAG],
  },
);

export const getCachedPublishedNews = unstable_cache(
  async (limit = 90): Promise<NewsItemRow[]> => {
    const supabase = createPublicAnonClient();
    const { data, error } = await supabase
      .from('news_items')
      .select(
        'id, source_id, source_name, source_url, dedupe_hash, region_scope, category, title, summary_bullets, event_meta, thumbnail_url, hot_score, is_breaking, status, published_at, created_at',
      )
      .eq('status', 'published')
      .order('is_breaking', { ascending: false })
      .order('published_at', { ascending: false })
      .limit(limit);

    if (error || !Array.isArray(data)) {
      return [];
    }
    return data as NewsItemRow[];
  },
  ['public-published-news-v1'],
  {
    revalidate: PUBLIC_CACHE_REVALIDATE_SECONDS,
    tags: [NEWS_CACHE_TAG],
  },
);
