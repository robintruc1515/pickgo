-- Migration 166: Canonical Pro Player Avatar Directory, Alias Deduplication & Admin Avatar Manager
-- 100% additive-only and strictly isolated from internal profiles / players.

-- 1. Pro Players Canonical Directory
CREATE TABLE IF NOT EXISTS public.external_pro_players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_name TEXT NOT NULL,
  name_normalized TEXT NOT NULL UNIQUE,
  aliases TEXT[] NOT NULL DEFAULT '{}'::text[],
  country_code TEXT NOT NULL DEFAULT 'VN',
  avatar_url TEXT,
  avatar_storage_path TEXT,
  avatar_source TEXT CHECK (
    avatar_source IS NULL
    OR avatar_source IN (
      'ppa_official',
      'dupr_official',
      'pvna_official',
      'profile_og',
      'admin_upload',
      'admin_url'
    )
  ),
  avatar_locked BOOLEAN NOT NULL DEFAULT false,
  avatar_updated_at TIMESTAMPTZ,
  profile_links JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ext_pro_players_aliases_gin
  ON public.external_pro_players USING GIN (aliases);

CREATE INDEX IF NOT EXISTS idx_ext_pro_players_missing_avatar
  ON public.external_pro_players (country_code)
  WHERE avatar_url IS NULL;

-- 2. Link column on external_ranking_entries
ALTER TABLE public.external_ranking_entries
  ADD COLUMN IF NOT EXISTS pro_player_id UUID REFERENCES public.external_pro_players(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ext_entries_pro_player_id
  ON public.external_ranking_entries (pro_player_id);

-- 3. RLS for external_pro_players
ALTER TABLE public.external_pro_players ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS external_pro_players_select_public ON public.external_pro_players;
CREATE POLICY external_pro_players_select_public ON public.external_pro_players
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS external_pro_players_admin_all ON public.external_pro_players;
CREATE POLICY external_pro_players_admin_all ON public.external_pro_players
  FOR ALL
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- 4. Storage policies on public-assets for external-rankings/* (complementing public_assets_select & public_assets_insert_auth)
DROP POLICY IF EXISTS external_ranking_avatars_admin_update ON storage.objects;
CREATE POLICY external_ranking_avatars_admin_update ON storage.objects
  FOR UPDATE
  USING (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'external-rankings'
    AND public.is_platform_admin()
  )
  WITH CHECK (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'external-rankings'
    AND public.is_platform_admin()
  );

DROP POLICY IF EXISTS external_ranking_avatars_admin_delete ON storage.objects;
CREATE POLICY external_ranking_avatars_admin_delete ON storage.objects
  FOR DELETE
  USING (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'external-rankings'
    AND public.is_platform_admin()
  );

-- 5. Backfill canonical pro players from existing ranking entries (with canonical Huynh Thien Phuc / Phuc Huynh alias)
INSERT INTO public.external_pro_players (
  canonical_name,
  name_normalized,
  aliases,
  country_code
)
VALUES (
  'Huỳnh Thiên Phúc',
  'huynh thien phuc',
  ARRAY['phuc huynh', 'huynh thien phuc', 'thien phuc huynh']::text[],
  'VN'
)
ON CONFLICT (name_normalized) DO UPDATE
SET aliases = (
  SELECT ARRAY(
    SELECT DISTINCT x
    FROM unnest(
      public.external_pro_players.aliases || ARRAY['phuc huynh', 'huynh thien phuc', 'thien phuc huynh']::text[]
    ) AS x
    WHERE btrim(x) <> ''
  )
);

DO $$
DECLARE
  v_rec RECORD;
  v_pro_id UUID;
BEGIN
  FOR v_rec IN
    SELECT DISTINCT ON (e.player_name_normalized)
      e.player_name,
      e.player_name_normalized,
      e.country_code,
      e.avatar_url,
      e.profile_url,
      src.system_code
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    JOIN public.external_ranking_sources src ON src.source_key = s.source_key
    ORDER BY e.player_name_normalized, (s.status = 'published') DESC, e.rank ASC
  LOOP
    SELECT p.id
    INTO v_pro_id
    FROM public.external_pro_players p
    WHERE p.name_normalized = v_rec.player_name_normalized
       OR v_rec.player_name_normalized = ANY(p.aliases)
    ORDER BY (p.name_normalized = v_rec.player_name_normalized) DESC, p.created_at ASC
    LIMIT 1;

    IF v_pro_id IS NULL THEN
      INSERT INTO public.external_pro_players (
        canonical_name,
        name_normalized,
        aliases,
        country_code,
        avatar_url,
        profile_links
      )
      VALUES (
        v_rec.player_name,
        v_rec.player_name_normalized,
        ARRAY[v_rec.player_name_normalized],
        COALESCE(NULLIF(UPPER(v_rec.country_code), ''), 'VN'),
        NULLIF(btrim(COALESCE(v_rec.avatar_url, '')), ''),
        CASE
          WHEN NULLIF(btrim(COALESCE(v_rec.profile_url, '')), '') IS NOT NULL
            THEN jsonb_build_object(v_rec.system_code, btrim(v_rec.profile_url))
          ELSE '{}'::jsonb
        END
      )
      ON CONFLICT (name_normalized) DO UPDATE
      SET updated_at = now()
      RETURNING id INTO v_pro_id;
    ELSIF NULLIF(btrim(COALESCE(v_rec.profile_url, '')), '') IS NOT NULL THEN
      UPDATE public.external_pro_players
      SET profile_links = jsonb_set(
        COALESCE(profile_links, '{}'::jsonb),
        ARRAY[v_rec.system_code],
        to_jsonb(btrim(v_rec.profile_url)),
        true
      )
      WHERE id = v_pro_id;
    END IF;
  END LOOP;

  -- Link all existing external_ranking_entries rows
  UPDATE public.external_ranking_entries e
  SET pro_player_id = p.id
  FROM public.external_pro_players p
  WHERE e.pro_player_id IS NULL
    AND (
      p.name_normalized = e.player_name_normalized
      OR e.player_name_normalized = ANY(p.aliases)
    );
END $$;

-- 6. Upgrade publish_external_ranking_snapshot to resolve/preserve canonical pro player avatars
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

  v_incoming_avatar_source := CASE v_src.system_code
    WHEN 'ppa' THEN 'ppa_official'
    WHEN 'dupr' THEN 'dupr_official'
    WHEN 'pvna' THEN 'pvna_official'
    ELSE 'profile_og'
  END;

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
    v_incoming_avatar_url := NULLIF(btrim(COALESCE(v_elem->>'avatar_url', '')), '');
    v_extra_meta := CASE WHEN jsonb_typeof(v_elem->'extra_meta') = 'object' THEN v_elem->'extra_meta' ELSE '{}'::jsonb END;

    -- Resolve canonical pro player record by name_normalized OR aliases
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
      -- Update profile link & unlocked avatar ONLY when incoming avatar is non-empty; NEVER clear existing avatar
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

-- 7. Upgrade public ranking read RPCs to always join canonical pro_player avatar in real time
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
  LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
  WHERE e.snapshot_id = v_snapshot.id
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
    'total_entries', v_total,
    'entries', v_entries
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_external_player_cross_rankings(p_player_name_normalized TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_player_name_normalized)), '');
  v_pro_player_id UUID;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF v_norm IS NULL THEN
    RETURN jsonb_build_object('player_name_normalized', '', 'rankings', '[]'::jsonb);
  END IF;

  SELECT p.id
  INTO v_pro_player_id
  FROM public.external_pro_players p
  WHERE p.name_normalized = v_norm
     OR v_norm = ANY(p.aliases)
  ORDER BY (p.name_normalized = v_norm) DESC, p.created_at ASC
  LIMIT 1;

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
      OR e.player_name_normalized = v_norm
    )
      AND snap.status = 'published'
      AND src.is_active = true
    ORDER BY src.display_order ASC, e.rank ASC
  ) r;

  RETURN jsonb_build_object(
    'player_name_normalized', v_norm,
    'pro_player_id', v_pro_player_id,
    'rankings', v_items
  );
END;
$$;

-- 8. New Admin RPC: upsert avatar, lock state, and aliases
CREATE OR REPLACE FUNCTION public.upsert_external_pro_player_avatar(
  p_pro_player_id UUID,
  p_avatar_url TEXT DEFAULT NULL,
  p_avatar_storage_path TEXT DEFAULT NULL,
  p_avatar_source TEXT DEFAULT 'admin_upload',
  p_lock BOOLEAN DEFAULT true,
  p_aliases TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pro public.external_pro_players%ROWTYPE;
  v_actor UUID := auth.uid();
  v_clean_url TEXT := NULLIF(btrim(COALESCE(p_avatar_url, '')), '');
  v_clean_path TEXT := NULLIF(btrim(COALESCE(p_avatar_storage_path, '')), '');
  v_clean_source TEXT := COALESCE(NULLIF(btrim(p_avatar_source), ''), 'admin_upload');
  v_clean_aliases TEXT[];
  v_dup_rec RECORD;
  v_merged_aliases TEXT[];
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT *
  INTO v_pro
  FROM public.external_pro_players
  WHERE id = p_pro_player_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRO_PLAYER_NOT_FOUND';
  END IF;

  IF v_clean_source NOT IN (
    'ppa_official', 'dupr_official', 'pvna_official', 'profile_og', 'admin_upload', 'admin_url'
  ) THEN
    v_clean_source := 'admin_upload';
  END IF;

  IF p_aliases IS NOT NULL THEN
    SELECT ARRAY(
      SELECT DISTINCT norm_val
      FROM (
        SELECT public.normalize_ranking_player_name(raw_val) AS norm_val
        FROM unnest(p_aliases || ARRAY[v_pro.name_normalized]) AS raw_val
      ) t
      WHERE norm_val <> ''
      ORDER BY norm_val
    )
    INTO v_clean_aliases;

    -- Merge any duplicate pro_player records whose name_normalized is now covered by aliases
    FOR v_dup_rec IN
      SELECT id, aliases, avatar_url, profile_links
      FROM public.external_pro_players
      WHERE id <> v_pro.id
        AND (
          name_normalized = ANY(v_clean_aliases)
          OR aliases && v_clean_aliases
        )
    LOOP
      UPDATE public.external_ranking_entries
      SET pro_player_id = v_pro.id
      WHERE pro_player_id = v_dup_rec.id;

      SELECT ARRAY(
        SELECT DISTINCT x
        FROM unnest(v_clean_aliases || COALESCE(v_dup_rec.aliases, '{}'::text[])) AS x
        WHERE x <> ''
        ORDER BY x
      )
      INTO v_merged_aliases;
      v_clean_aliases := v_merged_aliases;

      UPDATE public.external_pro_players
      SET profile_links = COALESCE(v_dup_rec.profile_links, '{}'::jsonb) || COALESCE(profile_links, '{}'::jsonb)
      WHERE id = v_pro.id;

      DELETE FROM public.external_pro_players WHERE id = v_dup_rec.id;
    END LOOP;

    -- Link any entries matching those aliases directly to this canonical player
    UPDATE public.external_ranking_entries
    SET pro_player_id = v_pro.id
    WHERE player_name_normalized = ANY(v_clean_aliases)
      AND (pro_player_id IS NULL OR pro_player_id <> v_pro.id);
  END IF;

  UPDATE public.external_pro_players
  SET avatar_url = COALESCE(v_clean_url, avatar_url),
      avatar_storage_path = COALESCE(v_clean_path, avatar_storage_path),
      avatar_source = CASE WHEN v_clean_url IS NOT NULL THEN v_clean_source ELSE avatar_source END,
      avatar_locked = COALESCE(p_lock, avatar_locked),
      avatar_updated_at = CASE WHEN v_clean_url IS NOT NULL THEN now() ELSE avatar_updated_at END,
      aliases = COALESCE(v_clean_aliases, aliases),
      updated_at = now()
  WHERE id = v_pro.id
  RETURNING * INTO v_pro;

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
    'upsert_external_pro_player_avatar',
    'external_pro_player',
    v_pro.id,
    jsonb_build_object(
      'actor_role', CASE WHEN v_actor IS NULL THEN 'system' ELSE 'platform_admin' END,
      'canonical_name', v_pro.canonical_name,
      'avatar_url', v_pro.avatar_url,
      'avatar_source', v_pro.avatar_source,
      'avatar_locked', v_pro.avatar_locked,
      'aliases', v_pro.aliases
    )
  );

  RETURN to_jsonb(v_pro);
END;
$$;

-- 9. New Admin RPC: list canonical pro players with aggregated highest rank & filters
CREATE OR REPLACE FUNCTION public.admin_list_external_pro_players(
  p_filter TEXT DEFAULT 'missing',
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
  v_filter TEXT := COALESCE(NULLIF(LOWER(TRIM(p_filter)), ''), 'missing');
  v_search_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_search)), '');
  v_limit INT := GREATEST(1, LEAST(COALESCE(p_limit, 100), 200));
  v_offset INT := GREATEST(0, COALESCE(p_offset, 0));
  v_total INT := 0;
  v_missing_count INT := 0;
  v_with_avatar_count INT := 0;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE NULLIF(btrim(COALESCE(avatar_url, '')), '') IS NULL)::int,
    COUNT(*) FILTER (WHERE NULLIF(btrim(COALESCE(avatar_url, '')), '') IS NOT NULL)::int
  INTO v_missing_count, v_with_avatar_count
  FROM public.external_pro_players;

  WITH ranked AS (
    SELECT
      p.id,
      p.canonical_name,
      p.name_normalized,
      p.aliases,
      p.country_code,
      p.avatar_url,
      p.avatar_storage_path,
      p.avatar_source,
      p.avatar_locked,
      p.avatar_updated_at,
      p.profile_links,
      MIN(e.rank) FILTER (WHERE snap.status = 'published') AS best_rank,
      COUNT(e.id) FILTER (WHERE snap.status = 'published')::int AS appearances_count,
      ARRAY_REMOVE(ARRAY_AGG(DISTINCT src.region_scope) FILTER (WHERE snap.status = 'published'), NULL) AS region_scopes,
      (
        SELECT src2.display_name
        FROM public.external_ranking_entries e2
        JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id
        JOIN public.external_ranking_sources src2 ON src2.source_key = s2.source_key
        WHERE e2.pro_player_id = p.id AND s2.status = 'published'
        ORDER BY e2.rank ASC, s2.as_of_date DESC
        LIMIT 1
      ) AS top_source_name,
      (
        SELECT e2.club_or_region
        FROM public.external_ranking_entries e2
        JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id
        WHERE e2.pro_player_id = p.id AND s2.status = 'published'
        ORDER BY (e2.club_or_region IS NOT NULL) DESC, e2.rank ASC
        LIMIT 1
      ) AS top_club_or_region
    FROM public.external_pro_players p
    LEFT JOIN public.external_ranking_entries e ON e.pro_player_id = p.id
    LEFT JOIN public.external_ranking_snapshots snap ON snap.id = e.snapshot_id
    LEFT JOIN public.external_ranking_sources src ON src.source_key = snap.source_key
    GROUP BY p.id
  ),
  filtered AS (
    SELECT *
    FROM ranked r
    WHERE (
      v_filter = 'all'
      OR (v_filter = 'missing' AND NULLIF(btrim(COALESCE(r.avatar_url, '')), '') IS NULL)
      OR (v_filter IN ('vietnam', 'asia', 'world') AND v_filter = ANY(COALESCE(r.region_scopes, '{}'::text[])))
    )
    AND (
      v_search_norm IS NULL
      OR r.name_normalized LIKE '%' || v_search_norm || '%'
      OR EXISTS (
        SELECT 1 FROM unnest(r.aliases) AS al WHERE al LIKE '%' || v_search_norm || '%'
      )
    )
  )
  SELECT COUNT(*)::int INTO v_total FROM filtered;

  WITH ranked AS (
    SELECT
      p.id,
      p.canonical_name,
      p.name_normalized,
      p.aliases,
      p.country_code,
      p.avatar_url,
      p.avatar_storage_path,
      p.avatar_source,
      p.avatar_locked,
      p.avatar_updated_at,
      p.profile_links,
      MIN(e.rank) FILTER (WHERE snap.status = 'published') AS best_rank,
      COUNT(e.id) FILTER (WHERE snap.status = 'published')::int AS appearances_count,
      ARRAY_REMOVE(ARRAY_AGG(DISTINCT src.region_scope) FILTER (WHERE snap.status = 'published'), NULL) AS region_scopes,
      (
        SELECT src2.display_name
        FROM public.external_ranking_entries e2
        JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id
        JOIN public.external_ranking_sources src2 ON src2.source_key = s2.source_key
        WHERE e2.pro_player_id = p.id AND s2.status = 'published'
        ORDER BY e2.rank ASC, s2.as_of_date DESC
        LIMIT 1
      ) AS top_source_name,
      (
        SELECT e2.club_or_region
        FROM public.external_ranking_entries e2
        JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id
        WHERE e2.pro_player_id = p.id AND s2.status = 'published'
        ORDER BY (e2.club_or_region IS NOT NULL) DESC, e2.rank ASC
        LIMIT 1
      ) AS top_club_or_region
    FROM public.external_pro_players p
    LEFT JOIN public.external_ranking_entries e ON e.pro_player_id = p.id
    LEFT JOIN public.external_ranking_snapshots snap ON snap.id = e.snapshot_id
    LEFT JOIN public.external_ranking_sources src ON src.source_key = snap.source_key
    GROUP BY p.id
  ),
  filtered AS (
    SELECT *
    FROM ranked r
    WHERE (
      v_filter = 'all'
      OR (v_filter = 'missing' AND NULLIF(btrim(COALESCE(r.avatar_url, '')), '') IS NULL)
      OR (v_filter IN ('vietnam', 'asia', 'world') AND v_filter = ANY(COALESCE(r.region_scopes, '{}'::text[])))
    )
    AND (
      v_search_norm IS NULL
      OR r.name_normalized LIKE '%' || v_search_norm || '%'
      OR EXISTS (
        SELECT 1 FROM unnest(r.aliases) AS al WHERE al LIKE '%' || v_search_norm || '%'
      )
    )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY
      (NULLIF(btrim(COALESCE(avatar_url, '')), '') IS NULL) DESC,
      best_rank ASC NULLS LAST,
      appearances_count DESC,
      canonical_name ASC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(paged)), '[]'::jsonb)
  INTO v_items
  FROM paged;

  RETURN jsonb_build_object(
    'total', v_total,
    'missing_count', v_missing_count,
    'with_avatar_count', v_with_avatar_count,
    'items', v_items
  );
END;
$$;

GRANT SELECT ON public.external_pro_players TO anon, authenticated;
GRANT ALL ON public.external_pro_players TO service_role;

REVOKE ALL ON FUNCTION public.upsert_external_pro_player_avatar(UUID, TEXT, TEXT, TEXT, BOOLEAN, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_external_pro_player_avatar(UUID, TEXT, TEXT, TEXT, BOOLEAN, TEXT[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_external_pro_players(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_external_pro_players(TEXT, TEXT, INTEGER, INTEGER) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_external_player_cross_rankings(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_external_player_cross_rankings(TEXT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
