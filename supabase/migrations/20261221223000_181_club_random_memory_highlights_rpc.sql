-- Migration 181: Lightweight RPC for Polaroid Random Memory Flip Deck on club highlight banner
-- 100% Additive-Only: zero DROP TABLE, zero changes to existing migrations or Realtime.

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

  WITH all_candidates AS (
    -- Source A: Club Memory Vault photos (upload, google_drive, google_photos)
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
      COALESCE(mp.is_pinned_hero, false) AS is_featured,
      mp.created_at AS sort_ts
    FROM public.memory_photos mp
    JOIN public.memory_albums ma ON ma.id = mp.album_id
    WHERE ma.club_id = p_club_id
      AND (v_can_read_club OR ma.is_public = true)
      AND mp.media_type = 'image'
      AND mp.moderation_status = 'approved'
      AND mp.drive_sync_status = 'synced'
      AND NULLIF(TRIM(mp.storage_path), '') IS NOT NULL

    UNION ALL

    -- Source B: Tournament photos opted into this club's Memory Vault via source_tournament_album_id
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
      COALESCE(tp.is_featured, false) AS is_featured,
      tp.created_at AS sort_ts
    FROM public.memory_albums ma
    JOIN public.tournament_photo_albums tpa ON tpa.id = ma.source_tournament_album_id
    JOIN public.tournaments t ON t.id = tpa.tournament_id
    JOIN public.tournament_photos tp ON tp.album_id = tpa.id
    WHERE ma.club_id = p_club_id
      AND (v_can_read_club OR ma.is_public = true)
      AND t.deleted_at IS NULL
      AND tpa.is_published = true
      AND tp.is_hidden = false
      AND tp.sync_status = 'synced'
      AND COALESCE(NULLIF(TRIM(tp.r2_thumbnail_path), ''), NULLIF(TRIM(tp.r2_thumbnail_url), '')) IS NOT NULL
  ),
  counted AS (
    SELECT COUNT(*)::INTEGER AS cnt FROM all_candidates
  ),
  pool AS (
    SELECT ac.*
    FROM all_candidates ac
    ORDER BY ac.is_featured DESC, ac.sort_ts DESC
    LIMIT 400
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
  SELECT
    (SELECT cnt FROM counted),
    COALESCE(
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
  INTO v_total_count, v_photos;

  RETURN jsonb_build_object(
    'total_count', COALESCE(v_total_count, 0),
    'photos', COALESCE(v_photos, '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_club_random_memory_highlights(UUID, INTEGER, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_club_random_memory_highlights(UUID, INTEGER, UUID[]) TO authenticated, anon;

NOTIFY pgrst, 'reload schema';
