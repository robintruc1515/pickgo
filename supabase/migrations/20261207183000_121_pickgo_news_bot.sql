-- ============================================================================
-- Migration 121: PickGo News Bot (3 Regional Streams: Da Nang • Vietnam • International)
-- 100% Additive-Only — Creates news_sources & news_items, indexes, RLS, and seeds 10 sources
-- ============================================================================

-- 1. Table: public.news_sources
CREATE TABLE IF NOT EXISTS public.news_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  region_scope TEXT NOT NULL CHECK (region_scope IN ('danang', 'vietnam', 'international')),
  source_type TEXT NOT NULL CHECK (source_type IN ('rss', 'google_news_rss', 'youtube_rss', 'pickgo_internal', 'manual')),
  feed_url TEXT NOT NULL UNIQUE,
  keyword_filter TEXT[] NOT NULL DEFAULT '{}'::text[],
  trust_level TEXT NOT NULL DEFAULT 'require_review' CHECK (trust_level IN ('auto_publish', 'require_review')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_fetched_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_news_sources_active_region
  ON public.news_sources (is_active, region_scope);

-- 2. Table: public.news_items
CREATE TABLE IF NOT EXISTS public.news_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id UUID REFERENCES public.news_sources(id) ON DELETE SET NULL,
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL UNIQUE,
  dedupe_hash TEXT NOT NULL,
  region_scope TEXT NOT NULL CHECK (region_scope IN ('danang', 'vietnam', 'international')),
  category TEXT NOT NULL DEFAULT 'hot' CHECK (category IN ('hot', 'tournament', 'registration', 'tips')),
  title TEXT NOT NULL,
  summary_bullets JSONB NOT NULL DEFAULT '[]'::jsonb,
  event_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  thumbnail_url TEXT,
  hot_score INTEGER NOT NULL DEFAULT 50 CHECK (hot_score >= 0 AND hot_score <= 100),
  is_breaking BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected')),
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_news_items_status_region_breaking_pub
  ON public.news_items (status, region_scope, is_breaking DESC, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_news_items_status_breaking_pub
  ON public.news_items (status, is_breaking DESC, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_news_items_dedupe_hash
  ON public.news_items (dedupe_hash);

CREATE INDEX IF NOT EXISTS idx_news_items_source_id
  ON public.news_items (source_id);

-- 3. Row-Level Security & Explicit Grants
ALTER TABLE public.news_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.news_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.news_sources FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.news_sources TO authenticated;

GRANT SELECT ON TABLE public.news_items TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.news_items TO authenticated;

-- 3A. Policies on public.news_sources (Super Admin only)
DROP POLICY IF EXISTS news_sources_super_admin_select ON public.news_sources;
CREATE POLICY news_sources_super_admin_select
  ON public.news_sources
  FOR SELECT TO authenticated
  USING ((SELECT public.is_platform_admin()));

DROP POLICY IF EXISTS news_sources_super_admin_insert ON public.news_sources;
CREATE POLICY news_sources_super_admin_insert
  ON public.news_sources
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_platform_admin()));

DROP POLICY IF EXISTS news_sources_super_admin_update ON public.news_sources;
CREATE POLICY news_sources_super_admin_update
  ON public.news_sources
  FOR UPDATE TO authenticated
  USING ((SELECT public.is_platform_admin()))
  WITH CHECK ((SELECT public.is_platform_admin()));

DROP POLICY IF EXISTS news_sources_super_admin_delete ON public.news_sources;
CREATE POLICY news_sources_super_admin_delete
  ON public.news_sources
  FOR DELETE TO authenticated
  USING ((SELECT public.is_platform_admin()));

-- 3B. Policies on public.news_items (Public read for published, Super Admin full access)
DROP POLICY IF EXISTS news_items_public_published_select ON public.news_items;
CREATE POLICY news_items_public_published_select
  ON public.news_items
  FOR SELECT TO anon, authenticated
  USING (status = 'published');

DROP POLICY IF EXISTS news_items_super_admin_select_all ON public.news_items;
CREATE POLICY news_items_super_admin_select_all
  ON public.news_items
  FOR SELECT TO authenticated
  USING ((SELECT public.is_platform_admin()));

DROP POLICY IF EXISTS news_items_super_admin_insert ON public.news_items;
CREATE POLICY news_items_super_admin_insert
  ON public.news_items
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_platform_admin()));

DROP POLICY IF EXISTS news_items_super_admin_update ON public.news_items;
CREATE POLICY news_items_super_admin_update
  ON public.news_items
  FOR UPDATE TO authenticated
  USING ((SELECT public.is_platform_admin()))
  WITH CHECK ((SELECT public.is_platform_admin()));

DROP POLICY IF EXISTS news_items_super_admin_delete ON public.news_items;
CREATE POLICY news_items_super_admin_delete
  ON public.news_items
  FOR DELETE TO authenticated
  USING ((SELECT public.is_platform_admin()));

-- 4. Seed 10 Official Sources Across 3 Regions (ON CONFLICT DO NOTHING)
INSERT INTO public.news_sources (
  name,
  region_scope,
  source_type,
  feed_url,
  keyword_filter,
  trust_level,
  is_active
)
VALUES
  -- 1. Đà Nẵng (danang)
  (
    'Google News • Pickleball Đà Nẵng',
    'danang',
    'google_news_rss',
    'https://news.google.com/rss/search?q=pickleball+%22%C4%90%C3%A0+N%E1%BA%B5ng%22&hl=vi&gl=VN&ceid=VN:vi',
    '{}'::text[],
    'auto_publish',
    true
  ),
  (
    'Google News • Giải Pickleball Đà Nẵng',
    'danang',
    'google_news_rss',
    'https://news.google.com/rss/search?q=%22gi%E1%BA%A3i+pickleball%22+%22%C4%90%C3%A0+N%E1%BA%B5ng%22&hl=vi&gl=VN&ceid=VN:vi',
    '{}'::text[],
    'auto_publish',
    true
  ),
  (
    'Giải đấu công khai PickGo Đà Nẵng',
    'danang',
    'pickgo_internal',
    'pickgo://tournaments/danang',
    '{}'::text[],
    'auto_publish',
    true
  ),
  -- 2. Việt Nam (vietnam)
  (
    'Google News • Pickleball Việt Nam',
    'vietnam',
    'google_news_rss',
    'https://news.google.com/rss/search?q=pickleball+%22Vi%E1%BB%87t+Nam%22&hl=vi&gl=VN&ceid=VN:vi',
    '{}'::text[],
    'auto_publish',
    true
  ),
  (
    'Google News • Giải đấu & PVNA',
    'vietnam',
    'google_news_rss',
    'https://news.google.com/rss/search?q=(%22gi%E1%BA%A3i+pickleball%22+OR+PVNA+OR+%22PPA+Tour+Asia%22)&hl=vi&gl=VN&ceid=VN:vi',
    '{}'::text[],
    'auto_publish',
    true
  ),
  (
    'VnExpress Thể Thao (Lọc Pickleball)',
    'vietnam',
    'rss',
    'https://vnexpress.net/rss/the-thao.rss',
    ARRAY['pickleball'],
    'auto_publish',
    true
  ),
  (
    'Tuổi Trẻ Thể Thao (Lọc Pickleball)',
    'vietnam',
    'rss',
    'https://tuoitre.vn/rss/the-thao.rss',
    ARRAY['pickleball'],
    'auto_publish',
    true
  ),
  -- 3. Quốc tế (international)
  (
    'The Dink Pickleball',
    'international',
    'rss',
    'https://www.thedinkpickleball.com/rss/',
    '{}'::text[],
    'auto_publish',
    true
  ),
  (
    'PPA Tour News',
    'international',
    'google_news_rss',
    'https://news.google.com/rss/search?q=%22PPA+Tour%22+OR+%22Major+League+Pickleball%22+pickleball&hl=en-US&gl=US&ceid=US:en',
    '{}'::text[],
    'auto_publish',
    true
  ),
  (
    'DUPR & Quốc tế',
    'international',
    'google_news_rss',
    'https://news.google.com/rss/search?q=DUPR+pickleball+tournament&hl=en-US&gl=US&ceid=US:en',
    '{}'::text[],
    'require_review',
    true
  )
ON CONFLICT (feed_url) DO NOTHING;

NOTIFY pgrst, 'reload schema';
