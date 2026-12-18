-- Migration 167: Top 50 External Pickleball Rankings Upgrade + Coverage Matrix + Rank Range Filters
-- 100% additive-only and isolated from internal PickGo leaderboards.

-- 1. Add target_top_n to external_ranking_sources
ALTER TABLE public.external_ranking_sources
  ADD COLUMN IF NOT EXISTS target_top_n INTEGER NOT NULL DEFAULT 50
  CHECK (target_top_n BETWEEN 10 AND 200);

UPDATE public.external_ranking_sources
SET target_top_n = 50
WHERE source_key IN ('dupr_vietnam', 'pvna_vietnam', 'ppa_asia', 'ppa_world', 'dupr_world');

-- 2. Drop legacy 5-arg signature cleanly before creating 7-arg get_public_external_ranking (prevents PostgREST overload ambiguity)
DROP FUNCTION IF EXISTS public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION public.get_public_external_ranking(
  p_source_key TEXT,
  p_category_key TEXT,
  p_search TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0,
  p_rank_min INTEGER DEFAULT NULL,
  p_rank_max INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_source JSONB;
  v_target_top_n INT := 50;
  v_snapshot public.external_ranking_snapshots%ROWTYPE;
  v_search_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_search)), '');
  v_limit INT := GREATEST(1, LEAST(COALESCE(p_limit, 50), 100));
  v_offset INT := GREATEST(0, COALESCE(p_offset, 0));
  v_rank_min INT := CASE WHEN p_rank_min IS NOT NULL AND p_rank_min >= 1 THEN p_rank_min ELSE NULL END;
  v_rank_max INT := CASE WHEN p_rank_max IS NOT NULL AND p_rank_max >= 1 THEN p_rank_max ELSE NULL END;
  v_snapshot_total INT := 0;
  v_total INT := 0;
  v_entries JSONB := '[]'::jsonb;
BEGIN
  SELECT to_jsonb(src), src.target_top_n
  INTO v_source, v_target_top_n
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
      s.target_top_n,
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
      'target_top_n', 50,
      'total_entries_count', 0,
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
      'target_top_n', COALESCE(v_target_top_n, 50),
      'total_entries_count', 0,
      'total_entries', 0,
      'entries', '[]'::jsonb
    );
  END IF;

  SELECT COUNT(*)::int
  INTO v_snapshot_total
  FROM public.external_ranking_entries e
  WHERE e.snapshot_id = v_snapshot.id;

  SELECT COUNT(*)::int
  INTO v_total
  FROM public.external_ranking_entries e
  LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
  WHERE e.snapshot_id = v_snapshot.id
    AND (v_rank_min IS NULL OR e.rank >= v_rank_min)
    AND (v_rank_max IS NULL OR e.rank <= v_rank_max)
    AND (
      v_search_norm IS NULL
      OR e.player_name_normalized LIKE '%' || v_search_norm || '%'
      OR public.normalize_ranking_player_name(e.club_or_region) LIKE '%' || v_search_norm || '%'
      OR (
        p.id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM unnest(p.aliases) AS al
          WHERE al LIKE '%' || v_search_norm || '%'
        )
      )
    );

  SELECT COALESCE(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
  INTO v_entries
  FROM (
    SELECT
      e.id,
      e.snapshot_id,
      e.pro_player_id,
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
      COALESCE(p.avatar_url, e.avatar_url) AS avatar_url,
      e.extra_meta
    FROM public.external_ranking_entries e
    LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
    WHERE e.snapshot_id = v_snapshot.id
      AND (v_rank_min IS NULL OR e.rank >= v_rank_min)
      AND (v_rank_max IS NULL OR e.rank <= v_rank_max)
      AND (
        v_search_norm IS NULL
        OR e.player_name_normalized LIKE '%' || v_search_norm || '%'
        OR public.normalize_ranking_player_name(e.club_or_region) LIKE '%' || v_search_norm || '%'
        OR (
          p.id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM unnest(p.aliases) AS al
            WHERE al LIKE '%' || v_search_norm || '%'
          )
        )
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
    'target_top_n', COALESCE(v_target_top_n, 50),
    'total_entries_count', v_snapshot_total,
    'total_entries', v_total,
    'entries', v_entries
  );
END;
$$;

-- 3. Update admin_list_external_ranking_sources to return target_top_n
CREATE OR REPLACE FUNCTION public.admin_list_external_ranking_sources()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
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
      s.target_top_n,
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

-- 4. New Admin RPC: Top 50 coverage matrix across all source_key x supported_categories
CREATE OR REPLACE FUNCTION public.admin_get_external_ranking_coverage()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      s.source_key,
      s.display_name,
      s.region_scope,
      s.metric_type,
      s.is_active,
      cat.category_key,
      s.target_top_n,
      COALESCE(agg.published_entries_count, 0)::int AS published_entries_count,
      COALESCE(agg.avatars_filled_count, 0)::int AS avatars_filled_count,
      GREATEST(s.target_top_n - COALESCE(agg.published_entries_count, 0)::int, 0)::int AS missing_to_target,
      snap.as_of_date,
      snap.synced_at,
      s.last_status,
      s.last_error
    FROM public.external_ranking_sources s
    CROSS JOIN LATERAL unnest(s.supported_categories) WITH ORDINALITY AS cat(category_key, cat_ord)
    LEFT JOIN LATERAL (
      SELECT sn.id, sn.as_of_date, sn.synced_at
      FROM public.external_ranking_snapshots sn
      WHERE sn.source_key = s.source_key
        AND sn.category_key = cat.category_key
        AND sn.status = 'published'
      ORDER BY sn.as_of_date DESC, sn.synced_at DESC
      LIMIT 1
    ) snap ON true
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::int AS published_entries_count,
        COUNT(*) FILTER (
          WHERE NULLIF(btrim(COALESCE(p.avatar_url, e.avatar_url, '')), '') IS NOT NULL
        )::int AS avatars_filled_count
      FROM public.external_ranking_entries e
      LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
      WHERE e.snapshot_id = snap.id
    ) agg ON snap.id IS NOT NULL
    ORDER BY s.display_order ASC, cat.cat_ord ASC
  ) row_data;

  RETURN jsonb_build_object('items', v_items);
END;
$$;

-- 5. Update publish_external_ranking_snapshot to deduplicate rank/name, support up to 200 rows, and update exact entries_count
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
  v_incoming_avatar_url TEXT;
  v_incoming_avatar_source TEXT;
  v_effective_avatar_url TEXT;
  v_extra_meta JSONB;
  v_pro public.external_pro_players%ROWTYPE;
  v_prev_rank INT;
  v_prev_score NUMERIC(10, 3);
  v_rank_delta INT;
  v_score_delta NUMERIC(10, 3);
  v_is_new BOOLEAN;
  v_seen_ranks INT[] := '{}'::int[];
  v_seen_norms TEXT[] := '{}'::text[];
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
    0,
    v_trigger,
    v_actor,
    now(),
    p_note
  )
  RETURNING id INTO v_new_snapshot_id;

  v_incoming_avatar_source := CASE v_src.system_code
    WHEN 'ppa' THEN 'ppa_official'
    WHEN 'dupr' THEN 'dupr_official'
    WHEN 'pvna' THEN 'pvna_official'
    ELSE 'profile_og'
  END;

  FOR v_elem IN
    SELECT elem
    FROM jsonb_array_elements(p_entries) AS elem
    WHERE (elem->>'rank') ~ '^\d+$'
    ORDER BY (elem->>'rank')::int ASC
    LIMIT 250
  LOOP
    EXIT WHEN v_entries_count >= 200;

    v_rank := (v_elem->>'rank')::int;
    v_player_name := btrim(COALESCE(v_elem->>'player_name', ''));
    IF v_player_name = '' OR v_rank IS NULL OR v_rank < 1 THEN
      CONTINUE;
    END IF;

    v_player_norm := COALESCE(
      NULLIF(btrim(v_elem->>'player_name_normalized'), ''),
      public.normalize_ranking_player_name(v_player_name)
    );
    IF v_player_norm = '' THEN
      CONTINUE;
    END IF;

    -- Deduplicate by rank and normalized player name
    IF v_rank = ANY(v_seen_ranks) OR v_player_norm = ANY(v_seen_norms) THEN
      CONTINUE;
    END IF;

    v_seen_ranks := array_append(v_seen_ranks, v_rank);
    v_seen_norms := array_append(v_seen_norms, v_player_norm);

    v_country := UPPER(COALESCE(NULLIF(btrim(v_elem->>'country_code'), ''), CASE WHEN v_src.region_scope = 'vietnam' THEN 'VN' ELSE 'US' END));
    v_club_region := NULLIF(btrim(COALESCE(v_elem->>'club_or_region', '')), '');
    v_score := (v_elem->>'score_value')::numeric(10, 3);
    v_profile_url := NULLIF(btrim(COALESCE(v_elem->>'profile_url', '')), '');
    v_incoming_avatar_url := NULLIF(btrim(COALESCE(v_elem->>'avatar_url', '')), '');
    v_extra_meta := CASE WHEN jsonb_typeof(v_elem->'extra_meta') = 'object' THEN v_elem->'extra_meta' ELSE '{}'::jsonb END;

    SELECT *
    INTO v_pro
    FROM public.external_pro_players p
    WHERE p.name_normalized = v_player_norm
       OR v_player_norm = ANY(p.aliases)
    ORDER BY (p.name_normalized = v_player_norm) DESC, p.created_at ASC
    LIMIT 1;

    IF NOT FOUND THEN
      INSERT INTO public.external_pro_players (
        canonical_name,
        name_normalized,
        aliases,
        country_code,
        avatar_url,
        avatar_source,
        avatar_updated_at,
        profile_links
      )
      VALUES (
        v_player_name,
        v_player_norm,
        ARRAY[v_player_norm],
        v_country,
        v_incoming_avatar_url,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN v_incoming_avatar_source ELSE NULL END,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN now() ELSE NULL END,
        CASE WHEN v_profile_url IS NOT NULL THEN jsonb_build_object(v_src.system_code, v_profile_url) ELSE '{}'::jsonb END
      )
      ON CONFLICT (name_normalized) DO UPDATE
      SET updated_at = now()
      RETURNING * INTO v_pro;
    ELSE
      IF v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL THEN
        UPDATE public.external_pro_players
        SET avatar_url = v_incoming_avatar_url,
            avatar_source = COALESCE(NULLIF(btrim(v_elem->>'avatar_source'), ''), v_incoming_avatar_source),
            avatar_updated_at = now(),
            profile_links = CASE
              WHEN v_profile_url IS NOT NULL THEN jsonb_set(COALESCE(profile_links, '{}'::jsonb), ARRAY[v_src.system_code], to_jsonb(v_profile_url), true)
              ELSE profile_links
            END,
            updated_at = now()
        WHERE id = v_pro.id
        RETURNING * INTO v_pro;
      ELSIF v_profile_url IS NOT NULL THEN
        UPDATE public.external_pro_players
        SET profile_links = jsonb_set(COALESCE(profile_links, '{}'::jsonb), ARRAY[v_src.system_code], to_jsonb(v_profile_url), true),
            updated_at = now()
        WHERE id = v_pro.id
        RETURNING * INTO v_pro;
      END IF;
    END IF;

    v_effective_avatar_url := CASE
      WHEN v_pro.avatar_locked AND v_pro.avatar_url IS NOT NULL THEN v_pro.avatar_url
      ELSE COALESCE(v_incoming_avatar_url, v_pro.avatar_url)
    END;

    v_prev_rank := NULL;
    v_prev_score := NULL;
    IF v_prev_snapshot_id IS NOT NULL THEN
      SELECT pe.rank, pe.score_value
      INTO v_prev_rank, v_prev_score
      FROM public.external_ranking_entries pe
      WHERE pe.snapshot_id = v_prev_snapshot_id
        AND (pe.pro_player_id = v_pro.id OR pe.player_name_normalized = v_player_norm)
      ORDER BY (pe.pro_player_id = v_pro.id) DESC, (pe.country_code = v_country) DESC, pe.rank ASC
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
      pro_player_id,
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
      v_pro.id,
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
      v_effective_avatar_url,
      v_extra_meta
    );

    v_entries_count := v_entries_count + 1;
  END LOOP;

  IF v_entries_count < 3 THEN
    RAISE EXCEPTION 'INVALID_SNAPSHOT_TOO_FEW_ENTRIES';
  END IF;

  UPDATE public.external_ranking_snapshots
  SET entries_count = v_entries_count
  WHERE id = v_new_snapshot_id;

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

REVOKE ALL ON FUNCTION public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_get_external_ranking_coverage() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_external_ranking_coverage() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_external_ranking_sources() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_external_ranking_sources() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
