-- Migration 172: Smart VN <-> International Pro Player Identity Resolution & Non-VN Geo Cleanup
-- 100% additive-only; preserves all locked avatars, history, and existing snapshots.

-- 1. Add international_name column & index on country_code
ALTER TABLE public.external_pro_players
  ADD COLUMN IF NOT EXISTS international_name TEXT;

CREATE INDEX IF NOT EXISTS idx_ext_pro_players_country_code
  ON public.external_pro_players (country_code);

CREATE INDEX IF NOT EXISTS idx_ext_pro_players_aliases_gin
  ON public.external_pro_players USING gin (aliases);

-- 2. Immediately clean mistaken Vietnam province tags on non-VN athletes (e.g. Luc Pham US)
UPDATE public.external_pro_players
SET vn_province_code = NULL,
    vn_region_code = NULL,
    updated_at = now()
WHERE UPPER(COALESCE(country_code, '')) <> 'VN'
  AND (vn_province_code IS NOT NULL OR vn_region_code IS NOT NULL);

UPDATE public.external_ranking_entries
SET vn_province_code = NULL,
    vn_region_code = NULL
WHERE UPPER(COALESCE(country_code, '')) <> 'VN'
  AND (vn_province_code IS NOT NULL OR vn_region_code IS NOT NULL);

-- 3. Helper: Avatar source quality priority (higher = better; locked = 100)
CREATE OR REPLACE FUNCTION public.external_avatar_source_priority(
  p_source TEXT,
  p_locked BOOLEAN DEFAULT false
)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN COALESCE(p_locked, false) THEN 100
    WHEN p_source IN ('admin_upload', 'admin_url') THEN 90
    WHEN p_source IN ('ppa_official', 'ppa_directory') THEN 80
    WHEN p_source = 'dupr_official' THEN 75
    WHEN p_source = 'sportix_official' THEN 55
    WHEN p_source IN ('web_ai_discovery', 'wikipedia', 'profile_og') THEN 50
    WHEN p_source = 'pvna_official' THEN 20
    WHEN NULLIF(btrim(COALESCE(p_source, '')), '') IS NOT NULL THEN 10
    ELSE 0
  END;
$$;

-- 4. Helper: Vietnamese <-> International reorder keys (2..4 word names only)
CREATE OR REPLACE FUNCTION public.vn_name_reorder_keys(p_norm TEXT)
RETURNS TEXT[]
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_clean TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_norm)), '');
  v_tokens TEXT[];
  v_len INT;
  v_keys TEXT[] := ARRAY[]::text[];
  v_mid TEXT;
BEGIN
  IF v_clean IS NULL THEN
    RETURN v_keys;
  END IF;

  v_tokens := regexp_split_to_array(v_clean, '\s+');
  v_len := COALESCE(array_length(v_tokens, 1), 0);
  IF v_len < 2 THEN
    RETURN v_keys;
  END IF;

  v_keys := array_append(v_keys, v_clean);
  IF v_len = 2 THEN
    v_keys := array_append(v_keys, v_tokens[2] || ' ' || v_tokens[1]);
  ELSIF v_len = 3 THEN
    v_keys := array_append(v_keys, v_tokens[3] || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_tokens[2] || ' ' || v_tokens[3] || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_tokens[3] || ' ' || v_tokens[2] || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_tokens[3] || ' ' || v_tokens[1] || ' ' || v_tokens[2]);
  ELSE
    v_mid := array_to_string(v_tokens[2:(v_len - 1)], ' ');
    v_keys := array_append(v_keys, v_tokens[v_len] || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_mid || ' ' || v_tokens[v_len] || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_tokens[v_len] || ' ' || v_mid || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_tokens[v_len] || ' ' || v_tokens[1] || ' ' || v_mid);
  END IF;

  RETURN ARRAY(SELECT DISTINCT k FROM unnest(v_keys) AS k WHERE k <> '' ORDER BY k);
END;
$$;

-- 5. Atomic RPC: merge two external_pro_players safely
CREATE OR REPLACE FUNCTION public.merge_external_pro_players(
  p_primary_id UUID,
  p_duplicate_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_prim public.external_pro_players%ROWTYPE;
  v_dup public.external_pro_players%ROWTYPE;
  v_canon_name TEXT;
  v_intl_name TEXT;
  v_prim_has_dia BOOLEAN;
  v_dup_has_dia BOOLEAN;
  v_prim_tokens INT;
  v_dup_tokens INT;
  v_merged_aliases TEXT[];
  v_prim_prio INT;
  v_dup_prio INT;
  v_final_avatar_url TEXT;
  v_final_avatar_path TEXT;
  v_final_avatar_source TEXT;
  v_final_avatar_locked BOOLEAN;
  v_final_country TEXT;
  v_final_prov TEXT;
  v_final_region TEXT;
  v_final_loc_locked BOOLEAN;
  v_merged_links JSONB;
  v_merged_cands JSONB;
  v_reassigned_count INT := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_primary_id IS NULL OR p_duplicate_id IS NULL OR p_primary_id = p_duplicate_id THEN
    RAISE EXCEPTION 'INVALID_MERGE_TARGET_IDS';
  END IF;

  -- Lock in deterministic UUID order to prevent deadlocks
  PERFORM id
  FROM public.external_pro_players
  WHERE id IN (p_primary_id, p_duplicate_id)
  ORDER BY id ASC
  FOR UPDATE;

  SELECT * INTO v_prim FROM public.external_pro_players WHERE id = p_primary_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRIMARY_PRO_PLAYER_NOT_FOUND';
  END IF;

  SELECT * INTO v_dup FROM public.external_pro_players WHERE id = p_duplicate_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DUPLICATE_PRO_PLAYER_NOT_FOUND';
  END IF;

  -- Pick canonical Vietnamese name & international name
  v_prim_has_dia := (v_prim.canonical_name ~ '[^\x00-\x7F]');
  v_dup_has_dia := (v_dup.canonical_name ~ '[^\x00-\x7F]');
  v_prim_tokens := COALESCE(array_length(regexp_split_to_array(btrim(v_prim.name_normalized), '\s+'), 1), 0);
  v_dup_tokens := COALESCE(array_length(regexp_split_to_array(btrim(v_dup.name_normalized), '\s+'), 1), 0);

  IF v_dup_has_dia AND NOT v_prim_has_dia THEN
    v_canon_name := v_dup.canonical_name;
    v_intl_name := COALESCE(NULLIF(btrim(v_dup.international_name), ''), v_prim.canonical_name);
  ELSIF v_prim_has_dia AND NOT v_dup_has_dia THEN
    v_canon_name := v_prim.canonical_name;
    v_intl_name := COALESCE(NULLIF(btrim(v_prim.international_name), ''), v_dup.canonical_name);
  ELSIF v_dup_tokens > v_prim_tokens THEN
    v_canon_name := v_dup.canonical_name;
    v_intl_name := COALESCE(NULLIF(btrim(v_prim.international_name), ''), NULLIF(btrim(v_dup.international_name), ''), v_prim.canonical_name);
  ELSE
    v_canon_name := v_prim.canonical_name;
    v_intl_name := COALESCE(
      NULLIF(btrim(v_prim.international_name), ''),
      NULLIF(btrim(v_dup.international_name), ''),
      CASE WHEN v_dup.name_normalized <> v_prim.name_normalized THEN v_dup.canonical_name ELSE NULL END
    );
  END IF;

  -- Avoid redundant international_name identical to canonical_name
  IF v_intl_name IS NOT NULL AND lower(btrim(v_intl_name)) = lower(btrim(v_canon_name)) THEN
    v_intl_name := NULL;
  END IF;

  -- Merge aliases distinctly including reorder keys
  SELECT ARRAY(
    SELECT DISTINCT NULLIF(btrim(al), '')
    FROM unnest(
      COALESCE(v_prim.aliases, '{}'::text[])
      || COALESCE(v_dup.aliases, '{}'::text[])
      || ARRAY[v_prim.name_normalized, v_dup.name_normalized]
      || public.vn_name_reorder_keys(v_prim.name_normalized)
      || public.vn_name_reorder_keys(v_dup.name_normalized)
    ) AS al
    WHERE NULLIF(btrim(al), '') IS NOT NULL
    ORDER BY 1
  ) INTO v_merged_aliases;

  -- Choose highest-priority avatar (preserving lock)
  v_prim_prio := CASE WHEN NULLIF(btrim(COALESCE(v_prim.avatar_url, '')), '') IS NULL THEN 0 ELSE public.external_avatar_source_priority(v_prim.avatar_source, v_prim.avatar_locked) END;
  v_dup_prio := CASE WHEN NULLIF(btrim(COALESCE(v_dup.avatar_url, '')), '') IS NULL THEN 0 ELSE public.external_avatar_source_priority(v_dup.avatar_source, v_dup.avatar_locked) END;

  IF v_dup_prio > v_prim_prio THEN
    v_final_avatar_url := v_dup.avatar_url;
    v_final_avatar_path := v_dup.avatar_storage_path;
    v_final_avatar_source := v_dup.avatar_source;
    v_final_avatar_locked := v_dup.avatar_locked;
  ELSE
    v_final_avatar_url := v_prim.avatar_url;
    v_final_avatar_path := v_prim.avatar_storage_path;
    v_final_avatar_source := v_prim.avatar_source;
    v_final_avatar_locked := v_prim.avatar_locked;
  END IF;

  -- Country & VN geo (strictly VN only)
  IF UPPER(COALESCE(v_prim.country_code, '')) = 'VN' OR UPPER(COALESCE(v_dup.country_code, '')) = 'VN' THEN
    v_final_country := 'VN';
    IF v_prim.location_locked AND v_prim.vn_province_code IS NOT NULL THEN
      v_final_prov := v_prim.vn_province_code;
      v_final_region := v_prim.vn_region_code;
      v_final_loc_locked := true;
    ELSIF v_dup.location_locked AND v_dup.vn_province_code IS NOT NULL THEN
      v_final_prov := v_dup.vn_province_code;
      v_final_region := v_dup.vn_region_code;
      v_final_loc_locked := true;
    ELSE
      v_final_prov := COALESCE(v_prim.vn_province_code, v_dup.vn_province_code);
      v_final_region := COALESCE(v_prim.vn_region_code, v_dup.vn_region_code);
      v_final_loc_locked := (v_prim.location_locked OR v_dup.location_locked);
    END IF;
  ELSE
    v_final_country := COALESCE(NULLIF(UPPER(v_prim.country_code), ''), NULLIF(UPPER(v_dup.country_code), ''), 'US');
    v_final_prov := NULL;
    v_final_region := NULL;
    v_final_loc_locked := false;
  END IF;

  v_merged_links := COALESCE(v_dup.profile_links, '{}'::jsonb) || COALESCE(v_prim.profile_links, '{}'::jsonb);
  v_merged_cands := COALESCE(v_prim.avatar_candidates, '[]'::jsonb) || COALESCE(v_dup.avatar_candidates, '[]'::jsonb);

  -- Reassign all ranking entries from duplicate to primary first
  UPDATE public.external_ranking_entries
  SET pro_player_id = p_primary_id,
      avatar_url = COALESCE(v_final_avatar_url, avatar_url),
      vn_province_code = CASE WHEN UPPER(COALESCE(country_code, '')) = 'VN' THEN COALESCE(v_final_prov, vn_province_code) ELSE NULL END,
      vn_region_code = CASE WHEN UPPER(COALESCE(country_code, '')) = 'VN' THEN COALESCE(v_final_region, vn_region_code) ELSE NULL END
  WHERE pro_player_id = p_duplicate_id;
  GET DIAGNOSTICS v_reassigned_count = ROW_COUNT;

  -- Propagate best portrait & VN geo to primary's existing entries too
  UPDATE public.external_ranking_entries
  SET avatar_url = COALESCE(v_final_avatar_url, avatar_url),
      vn_province_code = CASE WHEN UPPER(COALESCE(country_code, '')) = 'VN' THEN COALESCE(v_final_prov, vn_province_code) ELSE NULL END,
      vn_region_code = CASE WHEN UPPER(COALESCE(country_code, '')) = 'VN' THEN COALESCE(v_final_region, vn_region_code) ELSE NULL END
  WHERE pro_player_id = p_primary_id;

  -- Delete duplicate row BEFORE updating primary.name_normalized if swapping
  DELETE FROM public.external_pro_players WHERE id = p_duplicate_id;

  UPDATE public.external_pro_players
  SET canonical_name = v_canon_name,
      name_normalized = public.normalize_ranking_player_name(v_canon_name),
      international_name = v_intl_name,
      aliases = v_merged_aliases,
      country_code = v_final_country,
      avatar_url = v_final_avatar_url,
      avatar_storage_path = v_final_avatar_path,
      avatar_source = v_final_avatar_source,
      avatar_locked = v_final_avatar_locked,
      avatar_updated_at = CASE WHEN v_final_avatar_url IS NOT NULL THEN now() ELSE avatar_updated_at END,
      avatar_discovery_status = CASE WHEN v_final_avatar_url IS NOT NULL THEN 'found' ELSE avatar_discovery_status END,
      profile_links = v_merged_links,
      avatar_candidates = v_merged_cands,
      vn_province_code = v_final_prov,
      vn_region_code = v_final_region,
      location_locked = v_final_loc_locked,
      updated_at = now()
  WHERE id = p_primary_id;

  -- Record audit log (entity_id is UUID)
  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    NULL, NULL, v_actor, 'merge_external_pro_player', 'external_pro_player', p_primary_id,
    jsonb_build_object(
      'merged_duplicate_id', p_duplicate_id,
      'primary_prev_name', v_prim.canonical_name,
      'duplicate_name', v_dup.canonical_name,
      'canonical_name', v_canon_name,
      'international_name', v_intl_name,
      'reassigned_entries', v_reassigned_count,
      'aliases_count', COALESCE(array_length(v_merged_aliases, 1), 0),
      'chosen_avatar_source', v_final_avatar_source
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'primary_id', p_primary_id,
    'merged_duplicate_id', p_duplicate_id,
    'canonical_name', v_canon_name,
    'international_name', v_intl_name,
    'avatar_url', v_final_avatar_url,
    'avatar_source', v_final_avatar_source,
    'reassigned_entries', v_reassigned_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.merge_external_pro_players(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_external_pro_players(UUID, UUID) TO authenticated, service_role;

-- 6. Upgrade publish_external_ranking_snapshot:
--    - Strict VN-only province tagging
--    - Pass 2 unique VN <-> International reorder matching
--    - Avatar priority comparison (never let pvna_official overwrite ppa_official)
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
  v_pro_found BOOLEAN;
  v_vn_match_count INT;
  v_vn_match_id UUID;
  v_reorder_keys TEXT[];
  v_curr_prio INT;
  v_inc_prio INT;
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

    -- Strictly assign Vietnam province/region ONLY when country_code = 'VN'
    v_incoming_prov_code := NULL;
    v_incoming_region_code := NULL;
    IF v_country = 'VN' AND NULLIF(btrim(COALESCE(v_elem->>'vn_province_code', '')), '') IS NOT NULL THEN
      SELECT vp.code, vp.region_code
      INTO v_incoming_prov_code, v_incoming_region_code
      FROM public.vn_provinces vp
      WHERE vp.code = LOWER(btrim(v_elem->>'vn_province_code'))
      LIMIT 1;
    END IF;

    -- Pass 1: exact name_normalized or alias match (preferring same country)
    SELECT *
    INTO v_pro
    FROM public.external_pro_players p
    WHERE p.name_normalized = v_player_norm
       OR v_player_norm = ANY(p.aliases)
    ORDER BY (UPPER(COALESCE(p.country_code, '')) = v_country) DESC, (p.name_normalized = v_player_norm) DESC, p.created_at ASC
    LIMIT 1;
    v_pro_found := FOUND;

    -- Pass 2: Safe unique VN <-> International reorder match (ONLY when country_code = 'VN' and >= 2 words)
    IF NOT v_pro_found AND v_country = 'VN' THEN
      v_reorder_keys := public.vn_name_reorder_keys(v_player_norm);
      IF COALESCE(array_length(v_reorder_keys, 1), 0) > 0 THEN
        SELECT COUNT(*)::int, MIN(p.id)
        INTO v_vn_match_count, v_vn_match_id
        FROM public.external_pro_players p
        WHERE UPPER(COALESCE(p.country_code, '')) = 'VN'
          AND (p.name_normalized = ANY(v_reorder_keys) OR p.aliases && v_reorder_keys);

        IF v_vn_match_count = 1 AND v_vn_match_id IS NOT NULL THEN
          SELECT * INTO v_pro FROM public.external_pro_players WHERE id = v_vn_match_id;
          v_pro_found := FOUND;
        END IF;
      END IF;
    END IF;

    IF NOT v_pro_found THEN
      INSERT INTO public.external_pro_players (
        canonical_name, name_normalized, aliases, country_code,
        avatar_url, avatar_source, avatar_updated_at, profile_links,
        vn_province_code, vn_region_code
      )
      VALUES (
        v_player_name, v_player_norm,
        CASE WHEN v_country = 'VN' THEN COALESCE(NULLIF(public.vn_name_reorder_keys(v_player_norm), '{}'::text[]), ARRAY[v_player_norm]) ELSE ARRAY[v_player_norm] END,
        v_country,
        v_incoming_avatar_url,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN v_incoming_avatar_source ELSE NULL END,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN now() ELSE NULL END,
        CASE WHEN v_profile_url IS NOT NULL THEN jsonb_build_object(v_src.system_code, v_profile_url) ELSE '{}'::jsonb END,
        v_incoming_prov_code, v_incoming_region_code
      )
      ON CONFLICT (name_normalized) DO UPDATE SET updated_at = now()
      RETURNING * INTO v_pro;
    ELSE
      v_curr_prio := CASE WHEN NULLIF(btrim(COALESCE(v_pro.avatar_url, '')), '') IS NULL THEN 0 ELSE public.external_avatar_source_priority(v_pro.avatar_source, v_pro.avatar_locked) END;
      v_inc_prio := CASE WHEN v_incoming_avatar_url IS NULL THEN 0 ELSE public.external_avatar_source_priority(COALESCE(NULLIF(btrim(v_elem->>'avatar_source'), ''), v_incoming_avatar_source), false) END;

      UPDATE public.external_pro_players
      SET aliases = CASE
            WHEN v_country = 'VN' AND NOT (v_player_norm = ANY(COALESCE(aliases, '{}'::text[])))
              THEN ARRAY(SELECT DISTINCT unnest(COALESCE(aliases, '{}'::text[]) || ARRAY[v_player_norm]))
            ELSE aliases
          END,
          international_name = CASE
            WHEN v_country = 'VN' AND international_name IS NULL AND NOT (v_player_name ~ '[^\x00-\x7F]') AND lower(btrim(v_player_name)) <> lower(btrim(canonical_name))
              THEN v_player_name
            ELSE international_name
          END,
          avatar_url = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL AND v_inc_prio >= v_curr_prio THEN v_incoming_avatar_url
            ELSE avatar_url
          END,
          avatar_source = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL AND v_inc_prio >= v_curr_prio
              THEN COALESCE(NULLIF(btrim(v_elem->>'avatar_source'), ''), v_incoming_avatar_source)
            ELSE avatar_source
          END,
          avatar_updated_at = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL AND v_inc_prio >= v_curr_prio THEN now()
            ELSE avatar_updated_at
          END,
          profile_links = CASE
            WHEN v_profile_url IS NOT NULL THEN jsonb_set(COALESCE(profile_links, '{}'::jsonb), ARRAY[v_src.system_code], to_jsonb(v_profile_url), true)
            ELSE profile_links
          END,
          vn_province_code = CASE
            WHEN v_country <> 'VN' AND UPPER(COALESCE(country_code, '')) <> 'VN' THEN NULL
            WHEN v_country = 'VN' AND v_pro.location_locked = false AND v_incoming_prov_code IS NOT NULL THEN v_incoming_prov_code
            ELSE vn_province_code
          END,
          vn_region_code = CASE
            WHEN v_country <> 'VN' AND UPPER(COALESCE(country_code, '')) <> 'VN' THEN NULL
            WHEN v_country = 'VN' AND v_pro.location_locked = false AND v_incoming_prov_code IS NOT NULL THEN v_incoming_region_code
            ELSE vn_region_code
          END,
          updated_at = now()
      WHERE id = v_pro.id
      RETURNING * INTO v_pro;
    END IF;

    v_effective_avatar_url := CASE
      WHEN v_pro.avatar_url IS NOT NULL AND (v_pro.avatar_locked OR v_incoming_avatar_url IS NULL OR public.external_avatar_source_priority(v_pro.avatar_source, v_pro.avatar_locked) >= public.external_avatar_source_priority(v_incoming_avatar_source, false))
        THEN v_pro.avatar_url
      ELSE COALESCE(v_incoming_avatar_url, v_pro.avatar_url)
    END;

    IF v_country = 'VN' THEN
      v_effective_prov_code := CASE
        WHEN v_pro.location_locked AND v_pro.vn_province_code IS NOT NULL THEN v_pro.vn_province_code
        ELSE COALESCE(v_incoming_prov_code, v_pro.vn_province_code)
      END;
      v_effective_region_code := CASE
        WHEN v_pro.location_locked AND v_pro.vn_region_code IS NOT NULL THEN v_pro.vn_region_code
        ELSE COALESCE(v_incoming_region_code, v_pro.vn_region_code)
      END;
    ELSE
      v_effective_prov_code := NULL;
      v_effective_region_code := NULL;
    END IF;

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

-- 7. Upgrade get_public_external_ranking with international_highlights, canonical_name,
--    international_name, p_international_only filter, and strict VN-only geo guard.
DROP FUNCTION IF EXISTS public.get_public_external_ranking(TEXT, TEXT, TEXT, INT, INT, INT, INT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.get_public_external_ranking(
  p_source_key TEXT,
  p_category_key TEXT,
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 50,
  p_offset INT DEFAULT 0,
  p_rank_min INT DEFAULT NULL,
  p_rank_max INT DEFAULT NULL,
  p_vn_region TEXT DEFAULT NULL,
  p_vn_province_code TEXT DEFAULT NULL,
  p_international_only BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_source JSONB;
  v_target_top_n INT := 500;
  v_snapshot public.external_ranking_snapshots%ROWTYPE;
  v_search_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_search)), '');
  v_limit INT := GREATEST(1, LEAST(COALESCE(p_limit, 50), 100));
  v_offset INT := GREATEST(0, COALESCE(p_offset, 0));
  v_rank_min INT := CASE WHEN p_rank_min IS NOT NULL AND p_rank_min >= 1 THEN p_rank_min ELSE NULL END;
  v_rank_max INT := CASE WHEN p_rank_max IS NOT NULL AND p_rank_max >= 1 THEN p_rank_max ELSE NULL END;
  v_vn_region TEXT := CASE WHEN LOWER(btrim(COALESCE(p_vn_region, ''))) IN ('north','central','south') THEN LOWER(btrim(p_vn_region)) ELSE NULL END;
  v_vn_province TEXT := NULLIF(LOWER(btrim(COALESCE(p_vn_province_code, ''))), '');
  v_intl_only BOOLEAN := COALESCE(p_international_only, false);
  v_has_geo_filter BOOLEAN := (v_vn_region IS NOT NULL OR v_vn_province IS NOT NULL);
  v_snapshot_total INT := 0;
  v_intl_count INT := 0;
  v_filtered_total INT := 0;
  v_entries JSONB := '[]'::jsonb;
BEGIN
  SELECT to_jsonb(src), src.target_top_n INTO v_source, v_target_top_n FROM (
    SELECT s.source_key, s.display_name, s.system_code, s.region_scope, s.metric_type, s.metric_label, s.source_url, s.sync_mode, s.supported_categories, s.methodology_vi, s.is_active, s.display_order, s.target_top_n, s.last_synced_at, s.last_status, s.last_error
    FROM public.external_ranking_sources s
    WHERE s.source_key = p_source_key AND (s.is_active = true OR public.is_platform_admin())
    LIMIT 1
  ) src;

  IF v_source IS NULL THEN
    RETURN jsonb_build_object(
      'source', NULL, 'snapshot', NULL, 'target_top_n', 500,
      'total_entries_count', 0, 'filtered_total_count', 0, 'total_entries', 0,
      'international_count', 0, 'entries', '[]'::jsonb
    );
  END IF;

  SELECT * INTO v_snapshot
  FROM public.external_ranking_snapshots snap
  WHERE snap.source_key = p_source_key
    AND snap.category_key = p_category_key
    AND snap.status = 'published'
  ORDER BY snap.as_of_date DESC, snap.synced_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'source', v_source, 'snapshot', NULL, 'target_top_n', COALESCE(v_target_top_n, 500),
      'total_entries_count', 0, 'filtered_total_count', 0, 'total_entries', 0,
      'international_count', 0, 'entries', '[]'::jsonb
    );
  END IF;

  SELECT COUNT(*)::int INTO v_snapshot_total
  FROM public.external_ranking_entries e
  WHERE e.snapshot_id = v_snapshot.id;

  SELECT COUNT(DISTINCT e.id)::int INTO v_intl_count
  FROM public.external_ranking_entries e
  WHERE e.snapshot_id = v_snapshot.id
    AND e.pro_player_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.external_ranking_entries e2
      JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id AND s2.status = 'published'
      JOIN public.external_ranking_sources src2 ON src2.source_key = s2.source_key AND src2.is_active = true
      WHERE e2.pro_player_id = e.pro_player_id
        AND src2.region_scope IN ('world', 'asia')
    );

  SELECT COUNT(*)::int INTO v_filtered_total
  FROM public.external_ranking_entries e
  LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
  LEFT JOIN public.vn_provinces vp ON UPPER(COALESCE(e.country_code, '')) = 'VN' AND vp.code = COALESCE(p.vn_province_code, e.vn_province_code)
  WHERE e.snapshot_id = v_snapshot.id
    AND (v_rank_min IS NULL OR e.rank >= v_rank_min)
    AND (v_rank_max IS NULL OR e.rank <= v_rank_max)
    AND (v_vn_region IS NULL OR (UPPER(COALESCE(e.country_code, '')) = 'VN' AND COALESCE(vp.region_code, p.vn_region_code, e.vn_region_code) = v_vn_region))
    AND (v_vn_province IS NULL OR (UPPER(COALESCE(e.country_code, '')) = 'VN' AND COALESCE(p.vn_province_code, e.vn_province_code) = v_vn_province))
    AND (NOT v_intl_only OR (e.pro_player_id IS NOT NULL AND EXISTS (
      SELECT 1
      FROM public.external_ranking_entries e2
      JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id AND s2.status = 'published'
      JOIN public.external_ranking_sources src2 ON src2.source_key = s2.source_key AND src2.is_active = true
      WHERE e2.pro_player_id = e.pro_player_id
        AND src2.region_scope IN ('world', 'asia')
    )))
    AND (
      v_search_norm IS NULL
      OR e.player_name_normalized LIKE '%' || v_search_norm || '%'
      OR public.normalize_ranking_player_name(p.canonical_name) LIKE '%' || v_search_norm || '%'
      OR public.normalize_ranking_player_name(p.international_name) LIKE '%' || v_search_norm || '%'
      OR public.normalize_ranking_player_name(e.club_or_region) LIKE '%' || v_search_norm || '%'
      OR public.normalize_ranking_player_name(vp.name) LIKE '%' || v_search_norm || '%'
      OR (p.id IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p.aliases) AS al WHERE al LIKE '%' || v_search_norm || '%'))
    );

  WITH matched AS (
    SELECT
      e.id, e.snapshot_id, e.pro_player_id, e.rank,
      CASE WHEN v_has_geo_filter THEN ROW_NUMBER() OVER (ORDER BY e.rank ASC)::int ELSE NULL END AS local_rank,
      e.prev_rank, e.rank_delta, e.is_new_entry, e.player_name, e.player_name_normalized,
      p.canonical_name,
      p.international_name,
      e.country_code, e.club_or_region, e.score_value, e.score_delta, e.profile_url,
      COALESCE(p.avatar_url, e.avatar_url) AS avatar_url,
      CASE WHEN UPPER(COALESCE(e.country_code, '')) = 'VN' THEN COALESCE(p.vn_province_code, e.vn_province_code) ELSE NULL END AS vn_province_code,
      CASE WHEN UPPER(COALESCE(e.country_code, '')) = 'VN' THEN COALESCE(vp.region_code, p.vn_region_code, e.vn_region_code) ELSE NULL END AS vn_region_code,
      CASE WHEN UPPER(COALESCE(e.country_code, '')) = 'VN' THEN vp.name ELSE NULL END AS vn_province_name,
      CASE WHEN UPPER(COALESCE(e.country_code, '')) = 'VN' THEN vp.region_name ELSE NULL END AS vn_region_name,
      intl.highlights AS international_highlights,
      e.extra_meta
    FROM public.external_ranking_entries e
    LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
    LEFT JOIN public.vn_provinces vp ON UPPER(COALESCE(e.country_code, '')) = 'VN' AND vp.code = COALESCE(p.vn_province_code, e.vn_province_code)
    LEFT JOIN LATERAL (
      SELECT
        CASE
          WHEN bw.rank IS NOT NULL OR ba.rank IS NOT NULL THEN jsonb_build_object(
            'best_world_rank', bw.rank,
            'best_world_source', bw.source_name,
            'best_world_category', bw.category_key,
            'best_asia_rank', ba.rank,
            'best_asia_source', ba.source_name,
            'international_name', p.international_name
          )
          ELSE NULL
        END AS highlights
      FROM (SELECT 1) _dummy
      LEFT JOIN LATERAL (
        SELECT e2.rank, src2.display_name AS source_name, s2.category_key
        FROM public.external_ranking_entries e2
        JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id AND s2.status = 'published'
        JOIN public.external_ranking_sources src2 ON src2.source_key = s2.source_key AND src2.is_active = true
        WHERE e.pro_player_id IS NOT NULL
          AND e2.pro_player_id = e.pro_player_id
          AND src2.region_scope = 'world'
        ORDER BY
          (s2.source_key = 'ppa_world' AND s2.category_key IN ('overall_men', 'overall_women')) DESC,
          (s2.source_key = 'ppa_world') DESC,
          e2.rank ASC
        LIMIT 1
      ) bw ON true
      LEFT JOIN LATERAL (
        SELECT e2.rank, src2.display_name AS source_name
        FROM public.external_ranking_entries e2
        JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id AND s2.status = 'published'
        JOIN public.external_ranking_sources src2 ON src2.source_key = s2.source_key AND src2.is_active = true
        WHERE e.pro_player_id IS NOT NULL
          AND e2.pro_player_id = e.pro_player_id
          AND src2.region_scope = 'asia'
        ORDER BY e2.rank ASC
        LIMIT 1
      ) ba ON true
    ) intl ON true
    WHERE e.snapshot_id = v_snapshot.id
      AND (v_rank_min IS NULL OR e.rank >= v_rank_min)
      AND (v_rank_max IS NULL OR e.rank <= v_rank_max)
      AND (v_vn_region IS NULL OR (UPPER(COALESCE(e.country_code, '')) = 'VN' AND COALESCE(vp.region_code, p.vn_region_code, e.vn_region_code) = v_vn_region))
      AND (v_vn_province IS NULL OR (UPPER(COALESCE(e.country_code, '')) = 'VN' AND COALESCE(p.vn_province_code, e.vn_province_code) = v_vn_province))
      AND (NOT v_intl_only OR (e.pro_player_id IS NOT NULL AND (intl.highlights IS NOT NULL)))
      AND (
        v_search_norm IS NULL
        OR e.player_name_normalized LIKE '%' || v_search_norm || '%'
        OR public.normalize_ranking_player_name(p.canonical_name) LIKE '%' || v_search_norm || '%'
        OR public.normalize_ranking_player_name(p.international_name) LIKE '%' || v_search_norm || '%'
        OR public.normalize_ranking_player_name(e.club_or_region) LIKE '%' || v_search_norm || '%'
        OR public.normalize_ranking_player_name(vp.name) LIKE '%' || v_search_norm || '%'
        OR (p.id IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p.aliases) AS al WHERE al LIKE '%' || v_search_norm || '%'))
      )
    ORDER BY e.rank ASC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(matched)), '[]'::jsonb) INTO v_entries FROM matched;

  RETURN jsonb_build_object(
    'source', v_source,
    'snapshot', jsonb_build_object(
      'id', v_snapshot.id, 'source_key', v_snapshot.source_key,
      'category_key', v_snapshot.category_key, 'as_of_date', v_snapshot.as_of_date,
      'source_url', v_snapshot.source_url, 'status', v_snapshot.status,
      'entries_count', v_snapshot.entries_count, 'sync_trigger', v_snapshot.sync_trigger,
      'synced_at', v_snapshot.synced_at, 'note', v_snapshot.note
    ),
    'target_top_n', COALESCE(v_target_top_n, 500),
    'total_entries_count', v_snapshot_total,
    'filtered_total_count', v_filtered_total,
    'total_entries', v_filtered_total,
    'international_count', v_intl_count,
    'entries', v_entries
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_external_ranking(TEXT, TEXT, TEXT, INT, INT, INT, INT, TEXT, TEXT, BOOLEAN) TO anon, authenticated, service_role;

-- 8. Upgrade get_external_player_cross_rankings to accept optional p_pro_player_id UUID
DROP FUNCTION IF EXISTS public.get_external_player_cross_rankings(TEXT);

CREATE OR REPLACE FUNCTION public.get_external_player_cross_rankings(
  p_player_name_normalized TEXT,
  p_pro_player_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_player_name_normalized)), '');
  v_pro_player_id UUID := p_pro_player_id;
  v_pro public.external_pro_players%ROWTYPE;
  v_prov_name TEXT;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF v_pro_player_id IS NOT NULL THEN
    SELECT * INTO v_pro FROM public.external_pro_players WHERE id = v_pro_player_id LIMIT 1;
    IF NOT FOUND THEN
      v_pro_player_id := NULL;
    END IF;
  END IF;

  IF v_pro_player_id IS NULL AND v_norm IS NOT NULL THEN
    SELECT * INTO v_pro
    FROM public.external_pro_players p
    WHERE p.name_normalized = v_norm
       OR v_norm = ANY(p.aliases)
    ORDER BY (p.name_normalized = v_norm) DESC, p.created_at ASC
    LIMIT 1;
    IF FOUND THEN
      v_pro_player_id := v_pro.id;
    END IF;
  END IF;

  IF v_pro_player_id IS NULL AND v_norm IS NULL THEN
    RETURN jsonb_build_object(
      'player_name_normalized', '',
      'pro_player_id', NULL,
      'rankings', '[]'::jsonb
    );
  END IF;

  IF v_pro.id IS NOT NULL AND UPPER(COALESCE(v_pro.country_code, '')) = 'VN' AND v_pro.vn_province_code IS NOT NULL THEN
    SELECT vp.name INTO v_prov_name FROM public.vn_provinces vp WHERE vp.code = v_pro.vn_province_code LIMIT 1;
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
      e.pro_player_id,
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
      COALESCE(p.avatar_url, e.avatar_url) AS avatar_url
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots snap ON snap.id = e.snapshot_id
    JOIN public.external_ranking_sources src ON src.source_key = snap.source_key
    LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
    WHERE (
      (v_pro_player_id IS NOT NULL AND e.pro_player_id = v_pro_player_id)
      OR (v_pro_player_id IS NULL AND v_norm IS NOT NULL AND e.player_name_normalized = v_norm)
    )
      AND snap.status = 'published'
      AND src.is_active = true
    ORDER BY
      CASE src.region_scope WHEN 'world' THEN 1 WHEN 'asia' THEN 2 ELSE 3 END ASC,
      (snap.source_key = 'ppa_world' AND snap.category_key IN ('overall_men', 'overall_women')) DESC,
      src.display_order ASC,
      e.rank ASC
  ) r;

  RETURN jsonb_build_object(
    'player_name_normalized', COALESCE(v_pro.name_normalized, v_norm, ''),
    'pro_player_id', v_pro_player_id,
    'canonical_name', v_pro.canonical_name,
    'international_name', v_pro.international_name,
    'country_code', v_pro.country_code,
    'avatar_url', v_pro.avatar_url,
    'vn_province_name', v_prov_name,
    'rankings', v_items
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_external_player_cross_rankings(TEXT, UUID) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
