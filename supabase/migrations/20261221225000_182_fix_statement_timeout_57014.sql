-- Migration 182: Eliminate Postgres 57014 statement timeouts
-- 100% Additive-Only: CREATE INDEX IF NOT EXISTS + CREATE OR REPLACE FUNCTION.
-- Never increases statement_timeout, never modifies/drops tables or historical data.

-- 1. Covering & lookup indexes eliminating storage.objects RLS Seq Scans
--    (club_media_public_community_select & achievement_evidence_storage_select)
CREATE INDEX IF NOT EXISTS idx_club_post_media_post_id
  ON public.club_post_media (post_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_club_post_media_storage_path
  ON public.club_post_media (storage_path)
  WHERE storage_path IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_club_post_media_thumbnail_path
  ON public.club_post_media (thumbnail_path)
  WHERE thumbnail_path IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_club_stories_media_path
  ON public.club_stories (media_path)
  WHERE deleted_at IS NULL AND media_path IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_achievement_evidence_storage_path
  ON public.achievement_evidence (storage_path)
  WHERE storage_path IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_club_posts_club_pinned_created_active
  ON public.club_posts (club_id, is_pinned DESC, created_at DESC)
  WHERE deleted_at IS NULL;

-- 2. Memory Vault & Highlight Deck covering indexes
CREATE INDEX IF NOT EXISTS idx_memory_photos_album_club_source_sync
  ON public.memory_photos (album_id, club_id, source_type, drive_sync_status);

CREATE INDEX IF NOT EXISTS idx_memory_photos_club_highlight_deck
  ON public.memory_photos (club_id, is_pinned_hero DESC, created_at DESC, album_id)
  WHERE media_type = 'image'
    AND moderation_status = 'approved'
    AND drive_sync_status = 'synced';

CREATE INDEX IF NOT EXISTS idx_tournament_photos_album_highlight_deck
  ON public.tournament_photos (album_id, is_featured DESC, created_at DESC)
  WHERE is_hidden = false
    AND sync_status = 'synced';

-- 3. Optimize get_club_random_memory_highlights:
--    - Resolve allowed memory_albums once.
--    - Compute counts via Index-Only Scan (no CASE/TRIM over 1,700+ rows).
--    - Stream top 150 candidates per source in index order before randomizing.
CREATE OR REPLACE FUNCTION public.get_club_random_memory_highlights(
  p_club_id UUID,
  p_limit INTEGER DEFAULT 15,
  p_exclude_ids UUID[] DEFAULT ARRAY[]::uuid[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_can_read_club BOOLEAN := false;
  v_limit INTEGER := LEAST(24, GREATEST(1, COALESCE(p_limit, 15)));
  v_exclude UUID[] := COALESCE(p_exclude_ids, ARRAY[]::uuid[]);
  v_allowed_album_ids UUID[] := ARRAY[]::uuid[];
  v_linked_tour_album_ids UUID[] := ARRAY[]::uuid[];
  v_mem_count INTEGER := 0;
  v_tour_count INTEGER := 0;
  v_total_count INTEGER := 0;
  v_photos JSONB := '[]'::jsonb;
BEGIN
  IF p_club_id IS NULL THEN
    RETURN jsonb_build_object('total_count', 0, 'photos', '[]'::jsonb);
  END IF;

  -- Ensure club exists and is not deleted/archived
  PERFORM 1
  FROM public.clubs c
  WHERE c.id = p_club_id
    AND c.deleted_at IS NULL
    AND COALESCE(c.status, 'active') <> 'archived';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('total_count', 0, 'photos', '[]'::jsonb);
  END IF;

  v_can_read_club := public.is_club_member(p_club_id) OR public.is_platform_admin();

  -- Resolve accessible Memory Vault albums and any opted-in tournament albums once
  SELECT
    COALESCE(array_agg(ma.id), ARRAY[]::uuid[]),
    COALESCE(
      array_agg(DISTINCT ma.source_tournament_album_id)
        FILTER (WHERE ma.source_tournament_album_id IS NOT NULL),
      ARRAY[]::uuid[]
    )
  INTO v_allowed_album_ids, v_linked_tour_album_ids
  FROM public.memory_albums ma
  WHERE ma.club_id = p_club_id
    AND (v_can_read_club OR ma.is_public = true);

  IF cardinality(v_allowed_album_ids) = 0 THEN
    RETURN jsonb_build_object('total_count', 0, 'photos', '[]'::jsonb);
  END IF;

  -- Fast Index-Only count for Memory Vault photos
  SELECT COUNT(*)::INTEGER
  INTO v_mem_count
  FROM public.memory_photos mp
  WHERE mp.club_id = p_club_id
    AND mp.album_id = ANY(v_allowed_album_ids)
    AND mp.media_type = 'image'
    AND mp.moderation_status = 'approved'
    AND mp.drive_sync_status = 'synced';

  -- Only touch tournament tables when this club actually linked tournament albums
  IF cardinality(v_linked_tour_album_ids) > 0 THEN
    SELECT COUNT(*)::INTEGER
    INTO v_tour_count
    FROM public.tournament_photo_albums tpa
    JOIN public.tournaments t ON t.id = tpa.tournament_id
    JOIN public.tournament_photos tp ON tp.album_id = tpa.id
    WHERE tpa.id = ANY(v_linked_tour_album_ids)
      AND t.deleted_at IS NULL
      AND tpa.is_published = true
      AND tp.is_hidden = false
      AND tp.sync_status = 'synced';
  END IF;

  v_total_count := COALESCE(v_mem_count, 0) + COALESCE(v_tour_count, 0);

  IF v_total_count = 0 THEN
    RETURN jsonb_build_object('total_count', 0, 'photos', '[]'::jsonb);
  END IF;

  WITH mem_pool AS (
    SELECT
      mp.id,
      'memory'::text AS source,
      ma.id AS memory_album_id,
      ma.title AS album_title,
      COALESCE(
        NULLIF(TRIM(mp.caption), ''),
        NULLIF(TRIM(mp.drive_subfolder_name), ''),
        CASE mp.category
          WHEN 'opening' THEN 'Khai mạc'
          WHEN 'match' THEN 'Thi đấu'
          WHEN 'matches' THEN 'Thi đấu'
          WHEN 'finals' THEN 'Bán kết & CK'
          WHEN 'podium' THEN 'Trao giải'
          WHEN 'awards' THEN 'Trao giải'
          WHEN 'gala' THEN 'Gala'
          WHEN 'sideline' THEN 'Hậu trường'
          WHEN 'highlight' THEN 'Khoảnh khắc nổi bật'
          ELSE NULL
        END
      ) AS caption,
      TRIM(mp.storage_path) AS thumb_path,
      COALESCE(mp.taken_at, mp.created_at) AS taken_at,
      COALESCE(mp.is_pinned_hero, false) AS is_featured
    FROM (
      SELECT
        mp_inner.id,
        mp_inner.album_id,
        mp_inner.caption,
        mp_inner.drive_subfolder_name,
        mp_inner.category,
        mp_inner.storage_path,
        mp_inner.taken_at,
        mp_inner.created_at,
        mp_inner.is_pinned_hero
      FROM public.memory_photos mp_inner
      WHERE v_mem_count > 0
        AND mp_inner.club_id = p_club_id
        AND mp_inner.album_id = ANY(v_allowed_album_ids)
        AND mp_inner.media_type = 'image'
        AND mp_inner.moderation_status = 'approved'
        AND mp_inner.drive_sync_status = 'synced'
        AND NULLIF(TRIM(mp_inner.storage_path), '') IS NOT NULL
      ORDER BY mp_inner.is_pinned_hero DESC, mp_inner.created_at DESC
      LIMIT 150
    ) mp
    JOIN public.memory_albums ma ON ma.id = mp.album_id
  ),
  tour_pool AS (
    SELECT
      tp.id,
      'tournament'::text AS source,
      ma.id AS memory_album_id,
      ma.title AS album_title,
      COALESCE(
        NULLIF(TRIM(tp.caption), ''),
        NULLIF(TRIM(tp.drive_subfolder_name), ''),
        CASE tp.category
          WHEN 'opening' THEN 'Khai mạc'
          WHEN 'matches' THEN 'Thi đấu'
          WHEN 'finals' THEN 'Bán kết & CK'
          WHEN 'awards' THEN 'Trao giải'
          WHEN 'sideline' THEN 'Hậu trường'
          ELSE NULL
        END
      ) AS caption,
      COALESCE(NULLIF(TRIM(tp.r2_thumbnail_path), ''), NULLIF(TRIM(tp.r2_thumbnail_url), '')) AS thumb_path,
      COALESCE(tp.taken_at, tp.created_at) AS taken_at,
      COALESCE(tp.is_featured, false) AS is_featured
    FROM (
      SELECT
        tp_inner.id,
        tp_inner.album_id,
        tp_inner.caption,
        tp_inner.drive_subfolder_name,
        tp_inner.category,
        tp_inner.r2_thumbnail_path,
        tp_inner.r2_thumbnail_url,
        tp_inner.taken_at,
        tp_inner.created_at,
        tp_inner.is_featured
      FROM public.tournament_photos tp_inner
      JOIN public.tournament_photo_albums tpa ON tpa.id = tp_inner.album_id
      JOIN public.tournaments t ON t.id = tpa.tournament_id
      WHERE v_tour_count > 0
        AND cardinality(v_linked_tour_album_ids) > 0
        AND tp_inner.album_id = ANY(v_linked_tour_album_ids)
        AND t.deleted_at IS NULL
        AND tpa.is_published = true
        AND tp_inner.is_hidden = false
        AND tp_inner.sync_status = 'synced'
        AND COALESCE(NULLIF(TRIM(tp_inner.r2_thumbnail_path), ''), NULLIF(TRIM(tp_inner.r2_thumbnail_url), '')) IS NOT NULL
      ORDER BY tp_inner.is_featured DESC, tp_inner.created_at DESC
      LIMIT 150
    ) tp
    JOIN public.memory_albums ma
      ON ma.club_id = p_club_id
     AND ma.id = ANY(v_allowed_album_ids)
     AND ma.source_tournament_album_id = tp.album_id
  ),
  pool AS (
    SELECT * FROM mem_pool
    UNION ALL
    SELECT * FROM tour_pool
  ),
  filtered AS (
    SELECT p.*
    FROM pool p
    WHERE cardinality(v_exclude) = 0 OR NOT (p.id = ANY(v_exclude))
  ),
  chosen_source AS (
    SELECT * FROM filtered
    UNION ALL
    SELECT p.*
    FROM pool p
    WHERE NOT EXISTS (SELECT 1 FROM filtered)
  ),
  picked AS (
    SELECT
      id,
      source,
      memory_album_id,
      album_title,
      caption,
      thumb_path,
      taken_at
    FROM chosen_source
    ORDER BY CASE WHEN is_featured THEN random() * 0.7 ELSE random() END
    LIMIT v_limit
  )
  SELECT COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', pk.id,
          'source', pk.source,
          'memory_album_id', pk.memory_album_id,
          'album_title', pk.album_title,
          'caption', pk.caption,
          'thumb_path', pk.thumb_path,
          'taken_at', pk.taken_at
        )
      )
      FROM picked pk
    ),
    '[]'::jsonb
  )
  INTO v_photos;

  RETURN jsonb_build_object(
    'total_count', v_total_count,
    'photos', COALESCE(v_photos, '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_club_random_memory_highlights(UUID, INTEGER, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_club_random_memory_highlights(UUID, INTEGER, UUID[]) TO authenticated, anon;

ANALYZE public.club_post_media;
ANALYZE public.club_stories;
ANALYZE public.club_posts;
ANALYZE public.memory_photos;
ANALYZE public.tournament_photos;
ANALYZE public.achievement_evidence;

NOTIFY pgrst, 'reload schema';
