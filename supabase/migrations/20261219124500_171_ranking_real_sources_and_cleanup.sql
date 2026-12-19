-- Migration 171: Add Sportix Vietnam Ranking Source, Confirm PVNA URL & Clear Known Bad Non-Locked Avatars
-- 100% additive-only; preserves all locked avatars, ranking history, and internal club leaderboards.

-- 1. Relax system_code & avatar_source CHECK constraints to support Sportix
ALTER TABLE public.external_ranking_sources
  DROP CONSTRAINT IF EXISTS external_ranking_sources_system_code_check;

ALTER TABLE public.external_ranking_sources
  ADD CONSTRAINT external_ranking_sources_system_code_check
  CHECK (system_code = ANY (ARRAY['dupr'::text, 'ppa'::text, 'pvna'::text, 'sportix'::text]));

ALTER TABLE public.external_pro_players
  DROP CONSTRAINT IF EXISTS external_pro_players_avatar_source_check;

ALTER TABLE public.external_pro_players
  ADD CONSTRAINT external_pro_players_avatar_source_check
  CHECK (
    avatar_source IS NULL OR avatar_source = ANY (ARRAY[
      'ppa_official'::text,
      'dupr_official'::text,
      'pvna_official'::text,
      'sportix_official'::text,
      'profile_og'::text,
      'admin_upload'::text,
      'admin_url'::text,
      'ppa_directory'::text,
      'wikipedia'::text,
      'web_ai_discovery'::text,
      'news_og'::text
    ])
  );

-- 2. Confirm PVNA canonical source URL and add Sportix Vietnam source
UPDATE public.external_ranking_sources
SET source_url = 'https://pvna.vn/players',
    updated_at = now()
WHERE source_key = 'pvna_vietnam';

UPDATE public.external_ranking_sources
SET display_order = CASE source_key
  WHEN 'ppa_asia' THEN 4
  WHEN 'ppa_world' THEN 5
  WHEN 'dupr_world' THEN 6
  ELSE display_order
END,
    updated_at = now()
WHERE source_key IN ('ppa_asia', 'ppa_world', 'dupr_world');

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
  target_top_n
)
VALUES (
  'sportix_vietnam',
  'Sportix Việt Nam',
  'sportix',
  'vietnam',
  'rating',
  'Điểm SR',
  'https://www.sportix.vn/bang-xep-hang',
  'auto',
  ARRAY['doubles_men', 'singles_men', 'doubles_women', 'singles_women']::text[],
  'Bảng xếp hạng cộng đồng Sportix Việt Nam dựa trên chỉ số trình độ Sportix Rating (SR) cập nhật sau các giải đấu và kèo giao lưu xác thực trên hệ thống Sportix.',
  true,
  3,
  500
)
ON CONFLICT (source_key) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  system_code = EXCLUDED.system_code,
  region_scope = EXCLUDED.region_scope,
  metric_type = EXCLUDED.metric_type,
  metric_label = EXCLUDED.metric_label,
  source_url = EXCLUDED.source_url,
  supported_categories = EXCLUDED.supported_categories,
  methodology_vi = EXCLUDED.methodology_vi,
  display_order = EXCLUDED.display_order,
  target_top_n = EXCLUDED.target_top_n,
  updated_at = now();

-- 3. Update publish_external_ranking_snapshot to map 'sportix' -> 'sportix_official'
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
  v_max_entries INT := 500;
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
  v_incoming_prov_code TEXT;
  v_incoming_region_code TEXT;
  v_effective_prov_code TEXT;
  v_effective_region_code TEXT;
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

  v_max_entries := GREATEST(500, LEAST(COALESCE(v_src.target_top_n, 500), 1000));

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
    source_key, category_key, as_of_date, source_url, status,
    entries_count, sync_trigger, synced_by, synced_at, note
  )
  VALUES (
    p_source_key, p_category_key, v_as_of,
    COALESCE(NULLIF(TRIM(p_source_url), ''), v_src.source_url),
    'published', 0, v_trigger, v_actor, now(), p_note
  )
  RETURNING id INTO v_new_snapshot_id;

  v_incoming_avatar_source := CASE v_src.system_code
    WHEN 'ppa' THEN 'ppa_official'
    WHEN 'dupr' THEN 'dupr_official'
    WHEN 'pvna' THEN 'pvna_official'
    WHEN 'sportix' THEN 'sportix_official'
    ELSE 'profile_og'
  END;

  FOR v_elem IN
    SELECT elem
    FROM jsonb_array_elements(p_entries) AS elem
    WHERE (elem->>'rank') ~ '^\d+$'
    ORDER BY (elem->>'rank')::int ASC
    LIMIT 1000
  LOOP
    EXIT WHEN v_entries_count >= v_max_entries;

    v_rank := (v_elem->>'rank')::int;
    v_player_name := btrim(COALESCE(v_elem->>'player_name', ''));
    IF v_player_name = '' OR v_rank IS NULL OR v_rank < 1 THEN CONTINUE; END IF;

    v_player_norm := COALESCE(
      NULLIF(btrim(v_elem->>'player_name_normalized'), ''),
      public.normalize_ranking_player_name(v_player_name)
    );
    IF v_player_norm = '' THEN CONTINUE; END IF;

    IF v_rank = ANY(v_seen_ranks) OR v_player_norm = ANY(v_seen_norms) THEN CONTINUE; END IF;
    v_seen_ranks := array_append(v_seen_ranks, v_rank);
    v_seen_norms := array_append(v_seen_norms, v_player_norm);

    v_country := UPPER(COALESCE(NULLIF(btrim(v_elem->>'country_code'), ''), CASE WHEN v_src.region_scope = 'vietnam' THEN 'VN' ELSE 'US' END));
    v_club_region := NULLIF(btrim(COALESCE(v_elem->>'club_or_region', '')), '');
    v_score := (v_elem->>'score_value')::numeric(10, 3);
    v_profile_url := NULLIF(btrim(COALESCE(v_elem->>'profile_url', '')), '');
    v_incoming_avatar_url := NULLIF(btrim(COALESCE(v_elem->>'avatar_url', '')), '');
    v_extra_meta := CASE WHEN jsonb_typeof(v_elem->'extra_meta') = 'object' THEN v_elem->'extra_meta' ELSE '{}'::jsonb END;

    -- Validate incoming vn_province_code against public.vn_provinces
    v_incoming_prov_code := NULL;
    v_incoming_region_code := NULL;
    IF NULLIF(btrim(COALESCE(v_elem->>'vn_province_code', '')), '') IS NOT NULL THEN
      SELECT vp.code, vp.region_code
      INTO v_incoming_prov_code, v_incoming_region_code
      FROM public.vn_provinces vp
      WHERE vp.code = LOWER(btrim(v_elem->>'vn_province_code'))
      LIMIT 1;
    END IF;

    SELECT *
    INTO v_pro
    FROM public.external_pro_players p
    WHERE p.name_normalized = v_player_norm
       OR v_player_norm = ANY(p.aliases)
    ORDER BY (p.name_normalized = v_player_norm) DESC, p.created_at ASC
    LIMIT 1;

    IF NOT FOUND THEN
      INSERT INTO public.external_pro_players (
        canonical_name, name_normalized, aliases, country_code,
        avatar_url, avatar_source, avatar_updated_at, profile_links,
        vn_province_code, vn_region_code
      )
      VALUES (
        v_player_name, v_player_norm, ARRAY[v_player_norm], v_country,
        v_incoming_avatar_url,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN v_incoming_avatar_source ELSE NULL END,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN now() ELSE NULL END,
        CASE WHEN v_profile_url IS NOT NULL THEN jsonb_build_object(v_src.system_code, v_profile_url) ELSE '{}'::jsonb END,
        v_incoming_prov_code, v_incoming_region_code
      )
      ON CONFLICT (name_normalized) DO UPDATE SET updated_at = now()
      RETURNING * INTO v_pro;
    ELSE
      UPDATE public.external_pro_players
      SET avatar_url = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL THEN v_incoming_avatar_url
            ELSE avatar_url
          END,
          avatar_source = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL
              THEN COALESCE(NULLIF(btrim(v_elem->>'avatar_source'), ''), v_incoming_avatar_source)
            ELSE avatar_source
          END,
          avatar_updated_at = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL THEN now()
            ELSE avatar_updated_at
          END,
          profile_links = CASE
            WHEN v_profile_url IS NOT NULL THEN jsonb_set(COALESCE(profile_links, '{}'::jsonb), ARRAY[v_src.system_code], to_jsonb(v_profile_url), true)
            ELSE profile_links
          END,
          vn_province_code = CASE
            WHEN v_pro.location_locked = false AND v_incoming_prov_code IS NOT NULL THEN v_incoming_prov_code
            ELSE vn_province_code
          END,
          vn_region_code = CASE
            WHEN v_pro.location_locked = false AND v_incoming_prov_code IS NOT NULL THEN v_incoming_region_code
            ELSE vn_region_code
          END,
          updated_at = now()
      WHERE id = v_pro.id
      RETURNING * INTO v_pro;
    END IF;

    v_effective_avatar_url := CASE
      WHEN v_pro.avatar_locked AND v_pro.avatar_url IS NOT NULL THEN v_pro.avatar_url
      ELSE COALESCE(v_incoming_avatar_url, v_pro.avatar_url)
    END;

    v_effective_prov_code := CASE
      WHEN v_pro.location_locked AND v_pro.vn_province_code IS NOT NULL THEN v_pro.vn_province_code
      ELSE COALESCE(v_incoming_prov_code, v_pro.vn_province_code)
    END;
    v_effective_region_code := CASE
      WHEN v_pro.location_locked AND v_pro.vn_region_code IS NOT NULL THEN v_pro.vn_region_code
      ELSE COALESCE(v_incoming_region_code, v_pro.vn_region_code)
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
      snapshot_id, pro_player_id, rank, prev_rank, rank_delta, is_new_entry,
      player_name, player_name_normalized, country_code, club_or_region,
      score_value, score_delta, profile_url, avatar_url,
      vn_province_code, vn_region_code, extra_meta
    )
    VALUES (
      v_new_snapshot_id, v_pro.id, v_rank, v_prev_rank, v_rank_delta, v_is_new,
      v_player_name, v_player_norm, v_country, v_club_region,
      v_score, v_score_delta, v_profile_url, v_effective_avatar_url,
      v_effective_prov_code, v_effective_region_code, v_extra_meta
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
  SET last_synced_at = now(), last_status = 'success', last_error = NULL, updated_at = now()
  WHERE source_key = p_source_key;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    NULL, NULL, v_actor, 'publish_external_ranking', 'external_ranking_snapshot', v_new_snapshot_id,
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

-- 4. Clean up known cartoon/banner non-locked PVNA avatars (preserves avatar_locked = true)
UPDATE public.external_pro_players
SET avatar_url = NULL,
    avatar_storage_path = NULL,
    avatar_source = NULL,
    avatar_discovery_status = 'pending',
    avatar_next_retry_at = NULL,
    updated_at = now()
WHERE avatar_locked = false
  AND avatar_source = 'pvna_official'
  AND name_normalized IN ('ly hoang nam', 'trinh linh giang', 'pham minh tuan');

UPDATE public.external_ranking_entries e
SET avatar_url = NULL
FROM public.external_pro_players p
WHERE e.pro_player_id = p.id
  AND p.avatar_locked = false
  AND p.avatar_url IS NULL
  AND e.player_name_normalized IN ('ly hoang nam', 'trinh linh giang', 'pham minh tuan');

NOTIFY pgrst, 'reload schema';
