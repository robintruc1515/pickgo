-- Migration 169: 4-Tier Auto Pro Player Avatar Discovery Queue, Candidates & 1-Click Cycle RPC
-- 100% additive-only; preserves all existing locked avatars and ranking snapshots.

-- 1. Extend external_pro_players with queue & candidates metadata
ALTER TABLE public.external_pro_players
  ADD COLUMN IF NOT EXISTS avatar_candidates JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS avatar_discovery_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS avatar_last_attempt_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS avatar_attempt_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS avatar_next_retry_at TIMESTAMPTZ;

-- Ensure avatar_discovery_status check constraint exists cleanly
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.external_pro_players'::regclass
      AND conname = 'external_pro_players_avatar_discovery_status_check'
  ) THEN
    ALTER TABLE public.external_pro_players
      ADD CONSTRAINT external_pro_players_avatar_discovery_status_check
      CHECK (avatar_discovery_status IN ('pending', 'found', 'not_found', 'verified', 'manual'));
  END IF;
END $$;

-- 2. Backfill discovery status safely for existing rows
UPDATE public.external_pro_players
SET avatar_discovery_status = 'manual'
WHERE avatar_url IS NOT NULL
  AND avatar_source IN ('admin_upload', 'admin_url')
  AND avatar_discovery_status = 'pending';

UPDATE public.external_pro_players
SET avatar_discovery_status = 'verified'
WHERE avatar_url IS NOT NULL
  AND avatar_locked = true
  AND avatar_discovery_status = 'pending';

UPDATE public.external_pro_players
SET avatar_discovery_status = 'found'
WHERE avatar_url IS NOT NULL
  AND avatar_discovery_status = 'pending';

-- 3. Relax avatar_source CHECK constraint to allow automated discovery sources
ALTER TABLE public.external_pro_players
  DROP CONSTRAINT IF EXISTS external_pro_players_avatar_source_check;

ALTER TABLE public.external_pro_players
  ADD CONSTRAINT external_pro_players_avatar_source_check
  CHECK (
    avatar_source IS NULL
    OR avatar_source IN (
      'ppa_official',
      'dupr_official',
      'pvna_official',
      'profile_og',
      'admin_upload',
      'admin_url',
      'ppa_directory',
      'wikipedia',
      'web_ai_discovery',
      'news_og'
    )
  );

-- 4. Partial index optimized for the auto-discovery batch queue
CREATE INDEX IF NOT EXISTS idx_ext_pro_players_avatar_queue
  ON public.external_pro_players (avatar_discovery_status, avatar_next_retry_at)
  WHERE avatar_url IS NULL AND avatar_locked = false;

-- 5. Update admin_list_external_pro_players to expose discovery queue metadata & candidates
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
      p.avatar_candidates,
      p.avatar_discovery_status,
      p.avatar_last_attempt_at,
      p.avatar_attempt_count,
      p.avatar_next_retry_at,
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
      p.avatar_candidates,
      p.avatar_discovery_status,
      p.avatar_last_attempt_at,
      p.avatar_attempt_count,
      p.avatar_next_retry_at,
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

-- 6. New Admin RPC: 1-click cycle to next portrait candidate & reject previous URL
CREATE OR REPLACE FUNCTION public.admin_cycle_pro_player_avatar(
  p_pro_player_id UUID,
  p_next_avatar_url TEXT,
  p_next_storage_path TEXT,
  p_next_source TEXT,
  p_rejected_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pro public.external_pro_players%ROWTYPE;
  v_actor UUID := auth.uid();
  v_clean_next_url TEXT := NULLIF(btrim(COALESCE(p_next_avatar_url, '')), '');
  v_clean_storage_path TEXT := NULLIF(btrim(COALESCE(p_next_storage_path, '')), '');
  v_clean_source TEXT := COALESCE(NULLIF(btrim(p_next_source), ''), 'web_ai_discovery');
  v_rejected_url TEXT := NULLIF(btrim(COALESCE(p_rejected_url, '')), '');
  v_updated_candidates JSONB := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF v_clean_next_url IS NULL THEN
    RAISE EXCEPTION 'INVALID_NEXT_AVATAR_URL';
  END IF;

  IF v_clean_source NOT IN (
    'ppa_official',
    'dupr_official',
    'pvna_official',
    'profile_og',
    'admin_upload',
    'admin_url',
    'ppa_directory',
    'wikipedia',
    'web_ai_discovery',
    'news_og'
  ) THEN
    v_clean_source := 'web_ai_discovery';
  END IF;

  SELECT *
  INTO v_pro
  FROM public.external_pro_players
  WHERE id = p_pro_player_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRO_PLAYER_NOT_FOUND';
  END IF;

  IF v_rejected_url IS NOT NULL AND jsonb_typeof(COALESCE(v_pro.avatar_candidates, '[]'::jsonb)) = 'array' THEN
    SELECT COALESCE(
      jsonb_agg(
        CASE
          WHEN elem->>'url' = v_rejected_url
            THEN elem || jsonb_build_object('rejected', true)
          ELSE elem
        END
      ),
      '[]'::jsonb
    )
    INTO v_updated_candidates
    FROM jsonb_array_elements(COALESCE(v_pro.avatar_candidates, '[]'::jsonb)) AS elem;
  ELSE
    v_updated_candidates := COALESCE(v_pro.avatar_candidates, '[]'::jsonb);
  END IF;

  UPDATE public.external_pro_players
  SET avatar_url = v_clean_next_url,
      avatar_storage_path = COALESCE(v_clean_storage_path, avatar_storage_path),
      avatar_source = v_clean_source,
      avatar_candidates = v_updated_candidates,
      avatar_discovery_status = 'found',
      avatar_updated_at = now(),
      avatar_next_retry_at = NULL,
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
    'admin_cycle_pro_player_avatar',
    'external_pro_player',
    v_pro.id,
    jsonb_build_object(
      'actor_role', CASE WHEN v_actor IS NULL THEN 'system' ELSE 'platform_admin' END,
      'canonical_name', v_pro.canonical_name,
      'next_avatar_url', v_clean_next_url,
      'next_source', v_clean_source,
      'rejected_url', v_rejected_url
    )
  );

  RETURN to_jsonb(v_pro);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_external_pro_players(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_external_pro_players(TEXT, TEXT, INTEGER, INTEGER) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_cycle_pro_player_avatar(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_cycle_pro_player_avatar(UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
