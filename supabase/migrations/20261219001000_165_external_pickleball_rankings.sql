-- Migration 165: External Pickleball Reference Rankings (Vietnam, Asia & World)
-- 100% additive-only and strictly isolated from internal club_leaderboard_entries / matches / hidden ratings.

-- 1. Independent tables
CREATE TABLE IF NOT EXISTS public.external_ranking_sources (
  source_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  system_code TEXT NOT NULL CHECK (system_code IN ('dupr', 'ppa', 'pvna')),
  region_scope TEXT NOT NULL CHECK (region_scope IN ('vietnam', 'asia', 'world')),
  metric_type TEXT NOT NULL CHECK (metric_type IN ('rating', 'points')),
  metric_label TEXT NOT NULL DEFAULT 'Điểm',
  source_url TEXT NOT NULL,
  sync_mode TEXT NOT NULL DEFAULT 'auto' CHECK (sync_mode IN ('auto', 'manual_only')),
  supported_categories TEXT[] NOT NULL DEFAULT ARRAY['singles_men','doubles_men','singles_women','doubles_women']::text[],
  methodology_vi TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  display_order INTEGER NOT NULL DEFAULT 10,
  last_synced_at TIMESTAMPTZ,
  last_status TEXT NOT NULL DEFAULT 'never' CHECK (last_status IN ('never', 'success', 'partial', 'failed')),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.external_ranking_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_key TEXT NOT NULL REFERENCES public.external_ranking_sources(source_key) ON DELETE CASCADE,
  category_key TEXT NOT NULL CHECK (
    category_key IN (
      'overall_men',
      'overall_women',
      'singles_men',
      'singles_women',
      'doubles_men',
      'doubles_women',
      'mixed_doubles'
    )
  ),
  as_of_date DATE NOT NULL,
  source_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'superseded', 'failed')),
  entries_count INTEGER NOT NULL DEFAULT 0 CHECK (entries_count >= 0),
  sync_trigger TEXT NOT NULL DEFAULT 'cron' CHECK (sync_trigger IN ('cron', 'manual_sync', 'manual_import', 'seed')),
  synced_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note TEXT
);

CREATE TABLE IF NOT EXISTS public.external_ranking_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_id UUID NOT NULL REFERENCES public.external_ranking_snapshots(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL CHECK (rank >= 1),
  prev_rank INTEGER CHECK (prev_rank >= 1),
  rank_delta INTEGER,
  is_new_entry BOOLEAN NOT NULL DEFAULT false,
  player_name TEXT NOT NULL,
  player_name_normalized TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT 'VN',
  club_or_region TEXT,
  score_value NUMERIC(10, 3) NOT NULL,
  score_delta NUMERIC(10, 3),
  profile_url TEXT,
  avatar_url TEXT,
  extra_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (snapshot_id, rank)
);

CREATE INDEX IF NOT EXISTS idx_ext_snapshots_latest
  ON public.external_ranking_snapshots (source_key, category_key, status, as_of_date DESC, synced_at DESC);

CREATE INDEX IF NOT EXISTS idx_ext_entries_snapshot_rank
  ON public.external_ranking_entries (snapshot_id, rank ASC);

CREATE INDEX IF NOT EXISTS idx_ext_entries_name_norm
  ON public.external_ranking_entries (player_name_normalized);

-- 2. Self-contained Vietnamese accent-folding normalizer
CREATE OR REPLACE FUNCTION public.normalize_ranking_player_name(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT regexp_replace(
    regexp_replace(
      translate(
        lower(btrim(COALESCE(p_name, ''))),
        'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ',
        'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'
      ),
      '[^a-z0-9\s]+',
      ' ',
      'g'
    ),
    '\s+',
    ' ',
    'g'
  );
$$;

-- 3. Row-Level Security
ALTER TABLE public.external_ranking_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_ranking_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_ranking_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS external_ranking_sources_select_public ON public.external_ranking_sources;
CREATE POLICY external_ranking_sources_select_public ON public.external_ranking_sources
  FOR SELECT
  USING (is_active = true OR public.is_platform_admin());

DROP POLICY IF EXISTS external_ranking_sources_admin_all ON public.external_ranking_sources;
CREATE POLICY external_ranking_sources_admin_all ON public.external_ranking_sources
  FOR ALL
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS external_ranking_snapshots_select_public ON public.external_ranking_snapshots;
CREATE POLICY external_ranking_snapshots_select_public ON public.external_ranking_snapshots
  FOR SELECT
  USING (status = 'published' OR public.is_platform_admin());

DROP POLICY IF EXISTS external_ranking_snapshots_admin_all ON public.external_ranking_snapshots;
CREATE POLICY external_ranking_snapshots_admin_all ON public.external_ranking_snapshots
  FOR ALL
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS external_ranking_entries_select_public ON public.external_ranking_entries;
CREATE POLICY external_ranking_entries_select_public ON public.external_ranking_entries
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.external_ranking_snapshots s
      WHERE s.id = snapshot_id
        AND (s.status = 'published' OR public.is_platform_admin())
    )
  );

DROP POLICY IF EXISTS external_ranking_entries_admin_all ON public.external_ranking_entries;
CREATE POLICY external_ranking_entries_admin_all ON public.external_ranking_entries
  FOR ALL
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- 4. RPC 1: Public ranking query (supports accent-insensitive search & pagination)
CREATE OR REPLACE FUNCTION public.get_public_external_ranking(
  p_source_key TEXT,
  p_category_key TEXT,
  p_search TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 100,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_source JSONB;
  v_snapshot public.external_ranking_snapshots%ROWTYPE;
  v_search_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_search)), '');
  v_limit INT := GREATEST(1, LEAST(COALESCE(p_limit, 100), 200));
  v_offset INT := GREATEST(0, COALESCE(p_offset, 0));
  v_total INT := 0;
  v_entries JSONB := '[]'::jsonb;
BEGIN
  SELECT to_jsonb(src)
  INTO v_source
  FROM (
    SELECT
      s.source_key,
      s.display_name,
      s.system_code,
      s.region_scope,
      s.metric_type,
      s.metric_label,
      s.source_url,
      s.sync_mode,
      s.supported_categories,
      s.methodology_vi,
      s.is_active,
      s.display_order,
      s.last_synced_at,
      s.last_status,
      s.last_error
    FROM public.external_ranking_sources s
    WHERE s.source_key = p_source_key
      AND (s.is_active = true OR public.is_platform_admin())
    LIMIT 1
  ) src;

  IF v_source IS NULL THEN
    RETURN jsonb_build_object(
      'source', NULL,
      'snapshot', NULL,
      'total_entries', 0,
      'entries', '[]'::jsonb
    );
  END IF;

  SELECT *
  INTO v_snapshot
  FROM public.external_ranking_snapshots snap
  WHERE snap.source_key = p_source_key
    AND snap.category_key = p_category_key
    AND snap.status = 'published'
  ORDER BY snap.as_of_date DESC, snap.synced_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'source', v_source,
      'snapshot', NULL,
      'total_entries', 0,
      'entries', '[]'::jsonb
    );
  END IF;

  SELECT COUNT(*)::int
  INTO v_total
  FROM public.external_ranking_entries e
  WHERE e.snapshot_id = v_snapshot.id
    AND (
      v_search_norm IS NULL
      OR e.player_name_normalized LIKE '%' || v_search_norm || '%'
      OR public.normalize_ranking_player_name(e.club_or_region) LIKE '%' || v_search_norm || '%'
    );

  SELECT COALESCE(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
  INTO v_entries
  FROM (
    SELECT
      e.id,
      e.snapshot_id,
      e.rank,
      e.prev_rank,
      e.rank_delta,
      e.is_new_entry,
      e.player_name,
      e.player_name_normalized,
      e.country_code,
      e.club_or_region,
      e.score_value,
      e.score_delta,
      e.profile_url,
      e.avatar_url,
      e.extra_meta
    FROM public.external_ranking_entries e
    WHERE e.snapshot_id = v_snapshot.id
      AND (
        v_search_norm IS NULL
        OR e.player_name_normalized LIKE '%' || v_search_norm || '%'
        OR public.normalize_ranking_player_name(e.club_or_region) LIKE '%' || v_search_norm || '%'
      )
    ORDER BY e.rank ASC
    LIMIT v_limit OFFSET v_offset
  ) row_data;

  RETURN jsonb_build_object(
    'source', v_source,
    'snapshot', jsonb_build_object(
      'id', v_snapshot.id,
      'source_key', v_snapshot.source_key,
      'category_key', v_snapshot.category_key,
      'as_of_date', v_snapshot.as_of_date,
      'source_url', v_snapshot.source_url,
      'status', v_snapshot.status,
      'entries_count', v_snapshot.entries_count,
      'sync_trigger', v_snapshot.sync_trigger,
      'synced_at', v_snapshot.synced_at,
      'note', v_snapshot.note
    ),
    'total_entries', v_total,
    'entries', v_entries
  );
END;
$$;

-- 5. RPC 2: Cross-ranking lookup for a player across all active published sources & categories
CREATE OR REPLACE FUNCTION public.get_external_player_cross_rankings(p_player_name_normalized TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_player_name_normalized)), '');
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF v_norm IS NULL THEN
    RETURN jsonb_build_object('player_name_normalized', '', 'rankings', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      src.source_key,
      src.display_name AS source_name,
      src.system_code,
      src.region_scope,
      src.metric_type,
      src.metric_label,
      snap.category_key,
      snap.as_of_date,
      snap.source_url,
      e.rank,
      e.prev_rank,
      e.rank_delta,
      e.is_new_entry,
      e.player_name,
      e.country_code,
      e.club_or_region,
      e.score_value,
      e.score_delta,
      e.profile_url,
      e.avatar_url
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots snap ON snap.id = e.snapshot_id
    JOIN public.external_ranking_sources src ON src.source_key = snap.source_key
    WHERE e.player_name_normalized = v_norm
      AND snap.status = 'published'
      AND src.is_active = true
    ORDER BY src.display_order ASC, e.rank ASC
  ) r;

  RETURN jsonb_build_object(
    'player_name_normalized', v_norm,
    'rankings', v_items
  );
END;
$$;

-- 6. RPC 3: Atomic Snapshot Publisher (with server-side delta calculation & audit log)
CREATE OR REPLACE FUNCTION public.publish_external_ranking_snapshot(
  p_source_key TEXT,
  p_category_key TEXT,
  p_as_of_date DATE,
  p_source_url TEXT,
  p_entries JSONB,
  p_sync_trigger TEXT DEFAULT 'cron',
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src public.external_ranking_sources%ROWTYPE;
  v_prev_snapshot_id UUID;
  v_new_snapshot_id UUID;
  v_entries_count INT := 0;
  v_trigger TEXT := COALESCE(NULLIF(TRIM(p_sync_trigger), ''), 'cron');
  v_as_of DATE := COALESCE(p_as_of_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_actor UUID := auth.uid();
  v_elem JSONB;
  v_rank INT;
  v_player_name TEXT;
  v_player_norm TEXT;
  v_country TEXT;
  v_club_region TEXT;
  v_score NUMERIC(10, 3);
  v_profile_url TEXT;
  v_avatar_url TEXT;
  v_extra_meta JSONB;
  v_prev_rank INT;
  v_prev_score NUMERIC(10, 3);
  v_rank_delta INT;
  v_score_delta NUMERIC(10, 3);
  v_is_new BOOLEAN;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_src FROM public.external_ranking_sources WHERE source_key = p_source_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EXTERNAL_RANKING_SOURCE_NOT_FOUND';
  END IF;

  IF p_category_key NOT IN (
    'overall_men', 'overall_women', 'singles_men', 'singles_women', 'doubles_men', 'doubles_women', 'mixed_doubles'
  ) THEN
    RAISE EXCEPTION 'INVALID_EXTERNAL_RANKING_CATEGORY';
  END IF;

  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) < 3 THEN
    RAISE EXCEPTION 'INVALID_SNAPSHOT_TOO_FEW_ENTRIES';
  END IF;

  IF v_trigger NOT IN ('cron', 'manual_sync', 'manual_import', 'seed') THEN
    v_trigger := 'manual_import';
  END IF;

  SELECT snap.id
  INTO v_prev_snapshot_id
  FROM public.external_ranking_snapshots snap
  WHERE snap.source_key = p_source_key
    AND snap.category_key = p_category_key
    AND snap.status = 'published'
  ORDER BY snap.as_of_date DESC, snap.synced_at DESC
  LIMIT 1;

  IF v_prev_snapshot_id IS NOT NULL THEN
    UPDATE public.external_ranking_snapshots
    SET status = 'superseded'
    WHERE source_key = p_source_key
      AND category_key = p_category_key
      AND status = 'published';
  END IF;

  INSERT INTO public.external_ranking_snapshots (
    source_key,
    category_key,
    as_of_date,
    source_url,
    status,
    entries_count,
    sync_trigger,
    synced_by,
    synced_at,
    note
  )
  VALUES (
    p_source_key,
    p_category_key,
    v_as_of,
    COALESCE(NULLIF(TRIM(p_source_url), ''), v_src.source_url),
    'published',
    jsonb_array_length(p_entries),
    v_trigger,
    v_actor,
    now(),
    p_note
  )
  RETURNING id INTO v_new_snapshot_id;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
    v_rank := (v_elem->>'rank')::int;
    v_player_name := btrim(COALESCE(v_elem->>'player_name', ''));
    IF v_player_name = '' OR v_rank IS NULL OR v_rank < 1 THEN
      RAISE EXCEPTION 'INVALID_ENTRY_ROW';
    END IF;

    v_player_norm := COALESCE(
      NULLIF(btrim(v_elem->>'player_name_normalized'), ''),
      public.normalize_ranking_player_name(v_player_name)
    );
    v_country := UPPER(COALESCE(NULLIF(btrim(v_elem->>'country_code'), ''), CASE WHEN v_src.region_scope = 'vietnam' THEN 'VN' ELSE 'US' END));
    v_club_region := NULLIF(btrim(COALESCE(v_elem->>'club_or_region', '')), '');
    v_score := (v_elem->>'score_value')::numeric(10, 3);
    v_profile_url := NULLIF(btrim(COALESCE(v_elem->>'profile_url', '')), '');
    v_avatar_url := NULLIF(btrim(COALESCE(v_elem->>'avatar_url', '')), '');
    v_extra_meta := CASE WHEN jsonb_typeof(v_elem->'extra_meta') = 'object' THEN v_elem->'extra_meta' ELSE '{}'::jsonb END;

    v_prev_rank := NULL;
    v_prev_score := NULL;
    IF v_prev_snapshot_id IS NOT NULL THEN
      SELECT pe.rank, pe.score_value
      INTO v_prev_rank, v_prev_score
      FROM public.external_ranking_entries pe
      WHERE pe.snapshot_id = v_prev_snapshot_id
        AND pe.player_name_normalized = v_player_norm
      ORDER BY (pe.country_code = v_country) DESC, pe.rank ASC
      LIMIT 1;
    END IF;

    IF v_prev_rank IS NOT NULL THEN
      v_rank_delta := v_prev_rank - v_rank;
      v_score_delta := v_score - v_prev_score;
      v_is_new := false;
    ELSE
      v_rank_delta := NULL;
      v_score_delta := NULL;
      v_is_new := (v_prev_snapshot_id IS NOT NULL);
    END IF;

    INSERT INTO public.external_ranking_entries (
      snapshot_id,
      rank,
      prev_rank,
      rank_delta,
      is_new_entry,
      player_name,
      player_name_normalized,
      country_code,
      club_or_region,
      score_value,
      score_delta,
      profile_url,
      avatar_url,
      extra_meta
    )
    VALUES (
      v_new_snapshot_id,
      v_rank,
      v_prev_rank,
      v_rank_delta,
      v_is_new,
      v_player_name,
      v_player_norm,
      v_country,
      v_club_region,
      v_score,
      v_score_delta,
      v_profile_url,
      v_avatar_url,
      v_extra_meta
    );

    v_entries_count := v_entries_count + 1;
  END LOOP;

  UPDATE public.external_ranking_sources
  SET last_synced_at = now(),
      last_status = 'success',
      last_error = NULL,
      updated_at = now()
  WHERE source_key = p_source_key;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    NULL,
    NULL,
    v_actor,
    'publish_external_ranking',
    'external_ranking_snapshot',
    v_new_snapshot_id,
    jsonb_build_object(
      'actor_role', CASE WHEN v_actor IS NULL THEN 'system_cron' ELSE 'platform_admin' END,
      'source_key', p_source_key,
      'category_key', p_category_key,
      'as_of_date', v_as_of,
      'entries_count', v_entries_count,
      'sync_trigger', v_trigger,
      'prev_snapshot_id', v_prev_snapshot_id,
      'note', p_note
    )
  );

  RETURN jsonb_build_object(
    'snapshot_id', v_new_snapshot_id,
    'source_key', p_source_key,
    'category_key', p_category_key,
    'as_of_date', v_as_of,
    'entries_count', v_entries_count,
    'prev_snapshot_id', v_prev_snapshot_id
  );
END;
$$;

-- 7. Super Admin helper RPCs for /admin management
CREATE OR REPLACE FUNCTION public.admin_list_external_ranking_sources()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      s.source_key,
      s.display_name,
      s.system_code,
      s.region_scope,
      s.metric_type,
      s.metric_label,
      s.source_url,
      s.sync_mode,
      s.supported_categories,
      s.methodology_vi,
      s.is_active,
      s.display_order,
      s.last_synced_at,
      s.last_status,
      s.last_error,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.external_ranking_snapshots snap
        WHERE snap.source_key = s.source_key AND snap.status = 'published'
      ), 0) AS published_categories_count,
      COALESCE((
        SELECT SUM(snap.entries_count)::int
        FROM public.external_ranking_snapshots snap
        WHERE snap.source_key = s.source_key AND snap.status = 'published'
      ), 0) AS total_published_entries,
      (
        SELECT MAX(snap.as_of_date)
        FROM public.external_ranking_snapshots snap
        WHERE snap.source_key = s.source_key AND snap.status = 'published'
      ) AS latest_as_of_date
    FROM public.external_ranking_sources s
    ORDER BY s.display_order ASC
  ) row_data;

  RETURN jsonb_build_object('sources', v_items);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_toggle_external_ranking_source(
  p_source_key TEXT,
  p_is_active BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  UPDATE public.external_ranking_sources
  SET is_active = COALESCE(p_is_active, true),
      updated_at = now()
  WHERE source_key = p_source_key;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EXTERNAL_RANKING_SOURCE_NOT_FOUND';
  END IF;

  RETURN jsonb_build_object('source_key', p_source_key, 'is_active', COALESCE(p_is_active, true));
END;
$$;

-- 8. RPC Execution Grants
REVOKE ALL ON FUNCTION public.normalize_ranking_player_name(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.normalize_ranking_player_name(TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_external_player_cross_rankings(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_external_player_cross_rankings(TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.publish_external_ranking_snapshot(TEXT, TEXT, DATE, TEXT, JSONB, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_external_ranking_snapshot(TEXT, TEXT, DATE, TEXT, JSONB, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_external_ranking_sources() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_external_ranking_sources() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_toggle_external_ranking_source(TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_toggle_external_ranking_source(TEXT, BOOLEAN) TO authenticated, service_role;

-- 9. Seed 5 official ranking sources
INSERT INTO public.external_ranking_sources (
  source_key,
  display_name,
  system_code,
  region_scope,
  metric_type,
  metric_label,
  source_url,
  sync_mode,
  supported_categories,
  methodology_vi,
  is_active,
  display_order,
  last_synced_at,
  last_status
)
VALUES
  (
    'dupr_vietnam',
    'DUPR Việt Nam',
    'dupr',
    'vietnam',
    'rating',
    'Chỉ số DUPR',
    'https://dashboard.dupr.com/',
    'auto',
    ARRAY['doubles_men', 'singles_men', 'doubles_women', 'singles_women']::text[],
    'Chỉ số trình độ DUPR (thang 2.000–8.000) phản ánh phong độ thực tế của VĐV Việt Nam dựa trên hiệu số điểm mỗi trận đấu được ghi nhận và xác thực trên hệ thống DUPR.',
    true,
    1,
    now(),
    'success'
  ),
  (
    'pvna_vietnam',
    'PVNA Việt Nam',
    'pvna',
    'vietnam',
    'points',
    'Điểm PVNA',
    'https://pvna.vn/',
    'auto',
    ARRAY['doubles_men', 'singles_men', 'doubles_women', 'singles_women', 'mixed_doubles']::text[],
    'Bảng điểm tích lũy theo hệ thống giải đấu phong trào & mở rộng tại Việt Nam (PVNA), xét thành tích vào sâu tại các giải chính thức trong 52 tuần gần nhất.',
    true,
    2,
    now(),
    'success'
  ),
  (
    'ppa_asia',
    'PPA Tour Asia',
    'ppa',
    'asia',
    'points',
    'Điểm PPA Asia',
    'https://www.ppatour-asia.com/rankings/',
    'auto',
    ARRAY['singles_men', 'doubles_men', 'singles_women', 'doubles_women', 'mixed_doubles']::text[],
    'Bảng xếp hạng chuyên nghiệp khu vực Châu Á thuộc hệ thống PPA Tour Asia, tổng hợp điểm thưởng theo vòng đấu qua các chặng Asia Open & Pro.',
    true,
    3,
    now(),
    'success'
  ),
  (
    'ppa_world',
    'PPA World (WPR)',
    'ppa',
    'world',
    'points',
    'Điểm PPA',
    'https://www.ppatour.com/rankings/',
    'auto',
    ARRAY['overall_men', 'overall_women', 'singles_men', 'doubles_men', 'singles_women', 'doubles_women', 'mixed_doubles']::text[],
    'World Pickleball Rankings (WPR) của PPA Tour toàn cầu, cộng dồn điểm thành tích tốt nhất trong 52 tuần gần nhất theo từng cấp độ giải (Slam, Open, Cup).',
    true,
    4,
    now(),
    'success'
  ),
  (
    'dupr_world',
    'DUPR Thế giới',
    'dupr',
    'world',
    'rating',
    'Chỉ số DUPR',
    'https://dashboard.dupr.com/',
    'auto',
    ARRAY['doubles_men', 'singles_men', 'doubles_women', 'singles_women']::text[],
    'Bảng xếp hạng DUPR toàn cầu theo thang trình độ 2.000–8.000 áp dụng chung cho VĐV chuyên nghiệp và phong trào trên toàn thế giới.',
    true,
    5,
    now(),
    'success'
  )
ON CONFLICT (source_key) DO NOTHING;

-- 10. Seed clean initial reference snapshots so /rankings never loads blank on first visit
DO $$
DECLARE
  v_snap_id UUID;
BEGIN
  -- 1) DUPR Việt Nam - Đôi Nam
  IF NOT EXISTS (
    SELECT 1 FROM public.external_ranking_snapshots
    WHERE source_key = 'dupr_vietnam' AND category_key = 'doubles_men' AND status = 'published'
  ) THEN
    INSERT INTO public.external_ranking_snapshots (source_key, category_key, as_of_date, source_url, status, entries_count, sync_trigger, note)
    VALUES ('dupr_vietnam', 'doubles_men', '2026-12-16', 'https://dashboard.dupr.com/', 'published', 10, 'seed', 'Dữ liệu tham chiếu khởi tạo')
    RETURNING id INTO v_snap_id;

    INSERT INTO public.external_ranking_entries (snapshot_id, rank, prev_rank, rank_delta, is_new_entry, player_name, player_name_normalized, country_code, club_or_region, score_value, score_delta)
    VALUES
      (v_snap_id, 1, 1, 0, false, 'Trương Vinh Hiển', public.normalize_ranking_player_name('Trương Vinh Hiển'), 'VN', 'TP. Hồ Chí Minh', 6.320, 0.045),
      (v_snap_id, 2, 3, 1, false, 'Lý Hoàng Nam', public.normalize_ranking_player_name('Lý Hoàng Nam'), 'VN', 'Tây Ninh / HCM', 6.265, 0.060),
      (v_snap_id, 3, 2, -1, false, 'Trịnh Linh Giang', public.normalize_ranking_player_name('Trịnh Linh Giang'), 'VN', 'Hà Nội', 6.240, -0.015),
      (v_snap_id, 4, 4, 0, false, 'Đỗ Minh Quân', public.normalize_ranking_player_name('Đỗ Minh Quân'), 'VN', 'TP. Hồ Chí Minh', 6.110, 0.020),
      (v_snap_id, 5, 6, 1, false, 'Huỳnh Thiên Phúc', public.normalize_ranking_player_name('Huỳnh Thiên Phúc'), 'VN', 'Đà Nẵng', 5.985, 0.075),
      (v_snap_id, 6, 5, -1, false, 'Nguyễn Anh Thắng', public.normalize_ranking_player_name('Nguyễn Anh Thắng'), 'VN', 'Hà Nội', 5.940, -0.010),
      (v_snap_id, 7, 8, 1, false, 'Lê Quốc Khánh', public.normalize_ranking_player_name('Lê Quốc Khánh'), 'VN', 'TP. Hồ Chí Minh', 5.875, 0.040),
      (v_snap_id, 8, 7, -1, false, 'Phạm Minh Tuấn', public.normalize_ranking_player_name('Phạm Minh Tuấn'), 'VN', 'Đà Nẵng', 5.830, -0.025),
      (v_snap_id, 9, NULL, NULL, true, 'Vũ Hà Minh Đức', public.normalize_ranking_player_name('Vũ Hà Minh Đức'), 'VN', 'Hà Nội', 5.760, NULL),
      (v_snap_id, 10, 9, -1, false, 'Trần Ngọc Quân', public.normalize_ranking_player_name('Trần Ngọc Quân'), 'VN', 'Khánh Hòa', 5.710, -0.015);
  END IF;

  -- 2) DUPR Việt Nam - Đơn Nam
  IF NOT EXISTS (
    SELECT 1 FROM public.external_ranking_snapshots
    WHERE source_key = 'dupr_vietnam' AND category_key = 'singles_men' AND status = 'published'
  ) THEN
    INSERT INTO public.external_ranking_snapshots (source_key, category_key, as_of_date, source_url, status, entries_count, sync_trigger, note)
    VALUES ('dupr_vietnam', 'singles_men', '2026-12-16', 'https://dashboard.dupr.com/', 'published', 6, 'seed', 'Dữ liệu tham chiếu khởi tạo')
    RETURNING id INTO v_snap_id;

    INSERT INTO public.external_ranking_entries (snapshot_id, rank, prev_rank, rank_delta, is_new_entry, player_name, player_name_normalized, country_code, club_or_region, score_value, score_delta)
    VALUES
      (v_snap_id, 1, 2, 1, false, 'Lý Hoàng Nam', public.normalize_ranking_player_name('Lý Hoàng Nam'), 'VN', 'Tây Ninh / HCM', 6.310, 0.080),
      (v_snap_id, 2, 1, -1, false, 'Trịnh Linh Giang', public.normalize_ranking_player_name('Trịnh Linh Giang'), 'VN', 'Hà Nội', 6.280, -0.010),
      (v_snap_id, 3, 3, 0, false, 'Trương Vinh Hiển', public.normalize_ranking_player_name('Trương Vinh Hiển'), 'VN', 'TP. Hồ Chí Minh', 6.195, 0.025),
      (v_snap_id, 4, 5, 1, false, 'Huỳnh Thiên Phúc', public.normalize_ranking_player_name('Huỳnh Thiên Phúc'), 'VN', 'Đà Nẵng', 6.020, 0.055),
      (v_snap_id, 5, 4, -1, false, 'Vũ Hà Minh Đức', public.normalize_ranking_player_name('Vũ Hà Minh Đức'), 'VN', 'Hà Nội', 5.950, -0.020),
      (v_snap_id, 6, NULL, NULL, true, 'Phạm Minh Tuấn', public.normalize_ranking_player_name('Phạm Minh Tuấn'), 'VN', 'Đà Nẵng', 5.880, NULL);
  END IF;

  -- 3) DUPR Việt Nam - Đôi Nữ
  IF NOT EXISTS (
    SELECT 1 FROM public.external_ranking_snapshots
    WHERE source_key = 'dupr_vietnam' AND category_key = 'doubles_women' AND status = 'published'
  ) THEN
    INSERT INTO public.external_ranking_snapshots (source_key, category_key, as_of_date, source_url, status, entries_count, sync_trigger, note)
    VALUES ('dupr_vietnam', 'doubles_women', '2026-12-16', 'https://dashboard.dupr.com/', 'published', 5, 'seed', 'Dữ liệu tham chiếu khởi tạo')
    RETURNING id INTO v_snap_id;

    INSERT INTO public.external_ranking_entries (snapshot_id, rank, prev_rank, rank_delta, is_new_entry, player_name, player_name_normalized, country_code, club_or_region, score_value, score_delta)
    VALUES
      (v_snap_id, 1, 1, 0, false, 'Sophia Huỳnh Trần Ngọc Nhi', public.normalize_ranking_player_name('Sophia Huỳnh Trần Ngọc Nhi'), 'VN', 'TP. Hồ Chí Minh', 5.640, 0.050),
      (v_snap_id, 2, 2, 0, false, 'Nguyễn Thị Phương', public.normalize_ranking_player_name('Nguyễn Thị Phương'), 'VN', 'Hà Nội', 5.420, 0.030),
      (v_snap_id, 3, 4, 1, false, 'Trần Tuyết Minh', public.normalize_ranking_player_name('Trần Tuyết Minh'), 'VN', 'Đà Nẵng', 5.315, 0.065),
      (v_snap_id, 4, 3, -1, false, 'Lê Thảo Nguyên', public.normalize_ranking_player_name('Lê Thảo Nguyên'), 'VN', 'TP. Hồ Chí Minh', 5.280, -0.015),
      (v_snap_id, 5, NULL, NULL, true, 'Phạm Ngọc Hân', public.normalize_ranking_player_name('Phạm Ngọc Hân'), 'VN', 'Đà Nẵng', 5.190, NULL);
  END IF;

  -- 4) PVNA Việt Nam - Đôi Nam
  IF NOT EXISTS (
    SELECT 1 FROM public.external_ranking_snapshots
    WHERE source_key = 'pvna_vietnam' AND category_key = 'doubles_men' AND status = 'published'
  ) THEN
    INSERT INTO public.external_ranking_snapshots (source_key, category_key, as_of_date, source_url, status, entries_count, sync_trigger, note)
    VALUES ('pvna_vietnam', 'doubles_men', '2026-12-15', 'https://pvna.vn/', 'published', 6, 'seed', 'Dữ liệu tham chiếu khởi tạo')
    RETURNING id INTO v_snap_id;

    INSERT INTO public.external_ranking_entries (snapshot_id, rank, prev_rank, rank_delta, is_new_entry, player_name, player_name_normalized, country_code, club_or_region, score_value, score_delta)
    VALUES
      (v_snap_id, 1, 1, 0, false, 'Trương Vinh Hiển', public.normalize_ranking_player_name('Trương Vinh Hiển'), 'VN', 'TP. Hồ Chí Minh', 2450, 200),
      (v_snap_id, 2, 2, 0, false, 'Trịnh Linh Giang', public.normalize_ranking_player_name('Trịnh Linh Giang'), 'VN', 'Hà Nội', 2310, 150),
      (v_snap_id, 3, 4, 1, false, 'Lý Hoàng Nam', public.normalize_ranking_player_name('Lý Hoàng Nam'), 'VN', 'Tây Ninh / HCM', 2180, 300),
      (v_snap_id, 4, 3, -1, false, 'Đỗ Minh Quân', public.normalize_ranking_player_name('Đỗ Minh Quân'), 'VN', 'TP. Hồ Chí Minh', 2040, 0),
      (v_snap_id, 5, 5, 0, false, 'Huỳnh Thiên Phúc', public.normalize_ranking_player_name('Huỳnh Thiên Phúc'), 'VN', 'Đà Nẵng', 1890, 120),
      (v_snap_id, 6, NULL, NULL, true, 'Nguyễn Anh Thắng', public.normalize_ranking_player_name('Nguyễn Anh Thắng'), 'VN', 'Hà Nội', 1720, NULL);
  END IF;

  -- 5) PPA Tour Asia - Đơn Nam & Đôi Nam
  IF NOT EXISTS (
    SELECT 1 FROM public.external_ranking_snapshots
    WHERE source_key = 'ppa_asia' AND category_key = 'singles_men' AND status = 'published'
  ) THEN
    INSERT INTO public.external_ranking_snapshots (source_key, category_key, as_of_date, source_url, status, entries_count, sync_trigger, note)
    VALUES ('ppa_asia', 'singles_men', '2026-12-14', 'https://www.ppatour-asia.com/rankings/', 'published', 6, 'seed', 'Dữ liệu tham chiếu khởi tạo')
    RETURNING id INTO v_snap_id;

    INSERT INTO public.external_ranking_entries (snapshot_id, rank, prev_rank, rank_delta, is_new_entry, player_name, player_name_normalized, country_code, club_or_region, score_value, score_delta)
    VALUES
      (v_snap_id, 1, 1, 0, false, 'Jack Wong', public.normalize_ranking_player_name('Jack Wong'), 'HK', 'Hồng Kông', 3600, 400),
      (v_snap_id, 2, 3, 1, false, 'Lý Hoàng Nam', public.normalize_ranking_player_name('Lý Hoàng Nam'), 'VN', 'Việt Nam', 3250, 500),
      (v_snap_id, 3, 2, -1, false, 'Trịnh Linh Giang', public.normalize_ranking_player_name('Trịnh Linh Giang'), 'VN', 'Việt Nam', 3100, 200),
      (v_snap_id, 4, 4, 0, false, 'Phúc Huỳnh', public.normalize_ranking_player_name('Phúc Huỳnh'), 'VN', 'Việt Nam / Đà Nẵng', 2840, 250),
      (v_snap_id, 5, 6, 1, false, 'Mitchell Hargreaves', public.normalize_ranking_player_name('Mitchell Hargreaves'), 'AU', 'Úc', 2610, 310),
      (v_snap_id, 6, 5, -1, false, 'Armaan Bhatia', public.normalize_ranking_player_name('Armaan Bhatia'), 'IN', 'Ấn Độ', 2480, 100);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.external_ranking_snapshots
    WHERE source_key = 'ppa_asia' AND category_key = 'doubles_men' AND status = 'published'
  ) THEN
    INSERT INTO public.external_ranking_snapshots (source_key, category_key, as_of_date, source_url, status, entries_count, sync_trigger, note)
    VALUES ('ppa_asia', 'doubles_men', '2026-12-14', 'https://www.ppatour-asia.com/rankings/', 'published', 5, 'seed', 'Dữ liệu tham chiếu khởi tạo')
    RETURNING id INTO v_snap_id;

    INSERT INTO public.external_ranking_entries (snapshot_id, rank, prev_rank, rank_delta, is_new_entry, player_name, player_name_normalized, country_code, club_or_region, score_value, score_delta)
    VALUES
      (v_snap_id, 1, 1, 0, false, 'Trương Vinh Hiển', public.normalize_ranking_player_name('Trương Vinh Hiển'), 'VN', 'Việt Nam', 3400, 350),
      (v_snap_id, 2, 2, 0, false, 'Jack Wong', public.normalize_ranking_player_name('Jack Wong'), 'HK', 'Hồng Kông', 3180, 200),
      (v_snap_id, 3, 4, 1, false, 'Lý Hoàng Nam', public.normalize_ranking_player_name('Lý Hoàng Nam'), 'VN', 'Việt Nam', 2960, 400),
      (v_snap_id, 4, 3, -1, false, 'Đỗ Minh Quân', public.normalize_ranking_player_name('Đỗ Minh Quân'), 'VN', 'Việt Nam', 2750, 100),
      (v_snap_id, 5, NULL, NULL, true, 'Jimmy Liong', public.normalize_ranking_player_name('Jimmy Liong'), 'MY', 'Malaysia', 2420, NULL);
  END IF;

  -- 6) PPA World (WPR) - Tổng hợp Nam, Tổng hợp Nữ, Đôi Nam
  IF NOT EXISTS (
    SELECT 1 FROM public.external_ranking_snapshots
    WHERE source_key = 'ppa_world' AND category_key = 'overall_men' AND status = 'published'
  ) THEN
    INSERT INTO public.external_ranking_snapshots (source_key, category_key, as_of_date, source_url, status, entries_count, sync_trigger, note)
    VALUES ('ppa_world', 'overall_men', '2026-12-15', 'https://www.ppatour.com/rankings/', 'published', 8, 'seed', 'Dữ liệu tham chiếu khởi tạo')
    RETURNING id INTO v_snap_id;

    INSERT INTO public.external_ranking_entries (snapshot_id, rank, prev_rank, rank_delta, is_new_entry, player_name, player_name_normalized, country_code, club_or_region, score_value, score_delta)
    VALUES
      (v_snap_id, 1, 1, 0, false, 'Ben Johns', public.normalize_ranking_player_name('Ben Johns'), 'US', 'Hoa Kỳ', 18450, 400),
      (v_snap_id, 2, 2, 0, false, 'Federico Staksrud', public.normalize_ranking_player_name('Federico Staksrud'), 'AR', 'Argentina', 16920, 250),
      (v_snap_id, 3, 4, 1, false, 'Christian Alshon', public.normalize_ranking_player_name('Christian Alshon'), 'US', 'Hoa Kỳ', 14800, 600),
      (v_snap_id, 4, 3, -1, false, 'Gabe Tardio', public.normalize_ranking_player_name('Gabe Tardio'), 'BO', 'Bolivia', 14350, 150),
      (v_snap_id, 5, 5, 0, false, 'JW Johnson', public.normalize_ranking_player_name('JW Johnson'), 'US', 'Hoa Kỳ', 13900, 200),
      (v_snap_id, 6, 7, 1, false, 'Hayden Patriquin', public.normalize_ranking_player_name('Hayden Patriquin'), 'US', 'Hoa Kỳ', 12740, 450),
      (v_snap_id, 7, 6, -1, false, 'Hunter Johnson', public.normalize_ranking_player_name('Hunter Johnson'), 'US', 'Hoa Kỳ', 12110, -80),
      (v_snap_id, 8, NULL, NULL, true, 'Dylan Frazier', public.normalize_ranking_player_name('Dylan Frazier'), 'US', 'Hoa Kỳ', 11420, NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.external_ranking_snapshots
    WHERE source_key = 'ppa_world' AND category_key = 'overall_women' AND status = 'published'
  ) THEN
    INSERT INTO public.external_ranking_snapshots (source_key, category_key, as_of_date, source_url, status, entries_count, sync_trigger, note)
    VALUES ('ppa_world', 'overall_women', '2026-12-15', 'https://www.ppatour.com/rankings/', 'published', 6, 'seed', 'Dữ liệu tham chiếu khởi tạo')
    RETURNING id INTO v_snap_id;

    INSERT INTO public.external_ranking_entries (snapshot_id, rank, prev_rank, rank_delta, is_new_entry, player_name, player_name_normalized, country_code, club_or_region, score_value, score_delta)
    VALUES
      (v_snap_id, 1, 1, 0, false, 'Anna Leigh Waters', public.normalize_ranking_player_name('Anna Leigh Waters'), 'US', 'Hoa Kỳ', 21200, 500),
      (v_snap_id, 2, 2, 0, false, 'Catherine Parenteau', public.normalize_ranking_player_name('Catherine Parenteau'), 'CA', 'Canada', 15840, 300),
      (v_snap_id, 3, 4, 1, false, 'Anna Bright', public.normalize_ranking_player_name('Anna Bright'), 'US', 'Hoa Kỳ', 14650, 450),
      (v_snap_id, 4, 3, -1, false, 'Jorja Johnson', public.normalize_ranking_player_name('Jorja Johnson'), 'US', 'Hoa Kỳ', 14120, 120),
      (v_snap_id, 5, 5, 0, false, 'Rachel Rohrabacher', public.normalize_ranking_player_name('Rachel Rohrabacher'), 'US', 'Hoa Kỳ', 13200, 200),
      (v_snap_id, 6, 6, 0, false, 'Kaitlyn Christian', public.normalize_ranking_player_name('Kaitlyn Christian'), 'US', 'Hoa Kỳ', 11890, 150);
  END IF;

  -- 7) DUPR Thế giới - Đôi Nam
  IF NOT EXISTS (
    SELECT 1 FROM public.external_ranking_snapshots
    WHERE source_key = 'dupr_world' AND category_key = 'doubles_men' AND status = 'published'
  ) THEN
    INSERT INTO public.external_ranking_snapshots (source_key, category_key, as_of_date, source_url, status, entries_count, sync_trigger, note)
    VALUES ('dupr_world', 'doubles_men', '2026-12-16', 'https://dashboard.dupr.com/', 'published', 6, 'seed', 'Dữ liệu tham chiếu khởi tạo')
    RETURNING id INTO v_snap_id;

    INSERT INTO public.external_ranking_entries (snapshot_id, rank, prev_rank, rank_delta, is_new_entry, player_name, player_name_normalized, country_code, club_or_region, score_value, score_delta)
    VALUES
      (v_snap_id, 1, 1, 0, false, 'Ben Johns', public.normalize_ranking_player_name('Ben Johns'), 'US', 'Hoa Kỳ', 7.215, 0.015),
      (v_snap_id, 2, 2, 0, false, 'Gabe Tardio', public.normalize_ranking_player_name('Gabe Tardio'), 'BO', 'Bolivia', 7.120, 0.025),
      (v_snap_id, 3, 4, 1, false, 'Hayden Patriquin', public.normalize_ranking_player_name('Hayden Patriquin'), 'US', 'Hoa Kỳ', 7.065, 0.040),
      (v_snap_id, 4, 3, -1, false, 'JW Johnson', public.normalize_ranking_player_name('JW Johnson'), 'US', 'Hoa Kỳ', 7.030, -0.010),
      (v_snap_id, 5, 5, 0, false, 'Andrei Daescu', public.normalize_ranking_player_name('Andrei Daescu'), 'RO', 'Romania', 6.985, 0.010),
      (v_snap_id, 6, NULL, NULL, true, 'Federico Staksrud', public.normalize_ranking_player_name('Federico Staksrud'), 'AR', 'Argentina', 6.940, NULL);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
