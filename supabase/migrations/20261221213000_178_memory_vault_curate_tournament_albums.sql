-- Migration 178: Opt-in Club Curation to link Tournament Google Drive Photo Albums into Memory Vault (Zero Duplication)
-- 100% Additive-Only: zero DROP TABLE, zero auto-push, zero R2 duplication.

-- 1. Link column & unique index on public.memory_albums
ALTER TABLE public.memory_albums
  ADD COLUMN IF NOT EXISTS source_tournament_album_id UUID DEFAULT NULL
    REFERENCES public.tournament_photo_albums(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_albums_club_source_tourney_album
  ON public.memory_albums (club_id, source_tournament_album_id)
  WHERE source_tournament_album_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_memory_albums_source_tourney_album
  ON public.memory_albums (source_tournament_album_id)
  WHERE source_tournament_album_id IS NOT NULL;

-- 2. RPC 1: List curatable tournament photo albums for a club
CREATE OR REPLACE FUNCTION public.list_curatable_tournament_albums_for_club(p_club_id UUID)
RETURNS TABLE (
  album_id UUID,
  tournament_id UUID,
  tournament_name TEXT,
  tournament_slug TEXT,
  tournament_start_date DATE,
  title TEXT,
  cover_thumb_key TEXT,
  photographer_name TEXT,
  synced_thumbs_count INTEGER,
  total_discovered_count INTEGER,
  is_published BOOLEAN,
  already_in_vault BOOLEAN,
  existing_memory_album_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (public.is_club_staff(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  RETURN QUERY
  SELECT
    a.id AS album_id,
    t.id AS tournament_id,
    t.name AS tournament_name,
    t.slug AS tournament_slug,
    t.start_date AS tournament_start_date,
    a.title,
    a.cover_thumbnail_url AS cover_thumb_key,
    a.photographer_name,
    a.synced_count AS synced_thumbs_count,
    a.total_files_found AS total_discovered_count,
    a.is_published,
    (ma.id IS NOT NULL) AS already_in_vault,
    ma.id AS existing_memory_album_id
  FROM public.tournament_photo_albums a
  JOIN public.tournaments t ON t.id = a.tournament_id
  LEFT JOIN public.memory_albums ma
    ON ma.club_id = p_club_id
   AND ma.source_tournament_album_id = a.id
  WHERE t.deleted_at IS NULL
    AND (
      t.club_id = p_club_id
      OR EXISTS (
        SELECT 1
        FROM public.club_tournament_links ctl
        WHERE ctl.club_id = p_club_id
          AND ctl.tournament_id = t.id
      )
      OR public.is_tournament_organizer(t.id, ARRAY['director', 'coordinator'])
      OR public.is_platform_admin()
    )
    AND (
      a.is_published = true
      OR t.club_id = p_club_id
      OR public.is_tournament_organizer(t.id, ARRAY['director', 'coordinator'])
      OR public.is_platform_admin()
    )
  ORDER BY t.start_date DESC NULLS LAST, a.created_at DESC;
END;
$$;

-- 3. RPC 2: Opt-in link a tournament photo album into a club's Memory Vault (zero photo/R2 duplication)
CREATE OR REPLACE FUNCTION public.add_tournament_album_to_memory_vault(
  p_club_id UUID,
  p_source_album_id UUID,
  p_custom_title TEXT DEFAULT NULL,
  p_season_label TEXT DEFAULT NULL,
  p_category TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_source public.tournament_photo_albums%ROWTYPE;
  v_tour_club_id UUID;
  v_tour_start_date DATE;
  v_existing_id UUID;
  v_new_album_id UUID;
  v_title TEXT;
  v_season TEXT;
  v_actor_id UUID := (SELECT auth.uid());
BEGIN
  IF NOT (public.is_club_staff(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  SELECT a.*, t.club_id, t.start_date
  INTO v_source
  FROM public.tournament_photo_albums a
  JOIN public.tournaments t ON t.id = a.tournament_id
  WHERE a.id = p_source_album_id
    AND t.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SOURCE_ALBUM_NOT_FOUND';
  END IF;

  SELECT t.club_id, t.start_date
  INTO v_tour_club_id, v_tour_start_date
  FROM public.tournaments t
  WHERE t.id = v_source.tournament_id;

  IF NOT (
    (
      v_source.is_published = true
      AND (
        v_tour_club_id = p_club_id
        OR EXISTS (
          SELECT 1
          FROM public.club_tournament_links ctl
          WHERE ctl.club_id = p_club_id
            AND ctl.tournament_id = v_source.tournament_id
        )
      )
    )
    OR public.is_tournament_organizer(v_source.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_SOURCE_ALBUM_ACCESS';
  END IF;

  -- Idempotent duplicate guard per club
  SELECT id INTO v_existing_id
  FROM public.memory_albums
  WHERE club_id = p_club_id
    AND source_tournament_album_id = p_source_album_id
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'memory_album_id', v_existing_id,
      'already_existed', true
    );
  END IF;

  v_title := COALESCE(NULLIF(TRIM(p_custom_title), ''), v_source.title);
  v_season := NULLIF(TRIM(p_season_label), '');

  INSERT INTO public.memory_albums (
    club_id,
    source_tournament_album_id,
    tournament_id,
    title,
    season_label,
    event_date,
    cover_photo_path,
    photographer_name,
    photographer_contact_url,
    drive_folder_url,
    drive_folder_id,
    drive_sync_status,
    created_by
  )
  VALUES (
    p_club_id,
    p_source_album_id,
    v_source.tournament_id,
    v_title,
    v_season,
    COALESCE(v_tour_start_date, CURRENT_DATE),
    v_source.cover_thumbnail_url,
    v_source.photographer_name,
    v_source.photographer_url,
    v_source.drive_folder_url,
    v_source.drive_folder_id,
    'synced',
    v_actor_id
  )
  RETURNING id INTO v_new_album_id;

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
    p_club_id,
    v_source.tournament_id,
    v_actor_id,
    'memory_album_curated_from_tournament',
    'memory_album',
    v_new_album_id,
    jsonb_build_object(
      'source_album_id', p_source_album_id,
      'title', v_title,
      'season_label', v_season,
      'category', NULLIF(TRIM(p_category), '')
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'memory_album_id', v_new_album_id,
    'already_existed', false
  );
END;
$$;

-- 4. RPC 3: Safely remove/unlink a curated tournament album from a club's Memory Vault
CREATE OR REPLACE FUNCTION public.remove_curated_tournament_album_from_vault(
  p_memory_album_id UUID,
  p_reason TEXT DEFAULT NULL,
  p_keep_community_photos BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_album public.memory_albums%ROWTYPE;
  v_community_count INTEGER := 0;
  v_mode TEXT;
  v_actor_id UUID := (SELECT auth.uid());
BEGIN
  SELECT * INTO v_album
  FROM public.memory_albums
  WHERE id = p_memory_album_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMORY_ALBUM_NOT_FOUND';
  END IF;

  IF NOT (public.is_club_staff(v_album.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  IF v_album.source_tournament_album_id IS NULL THEN
    RAISE EXCEPTION 'NOT_A_CURATED_TOURNAMENT_ALBUM';
  END IF;

  SELECT COUNT(*)::INTEGER
  INTO v_community_count
  FROM public.memory_photos
  WHERE album_id = p_memory_album_id
    AND source_type = 'upload';

  IF v_community_count > 0 AND p_keep_community_photos = true THEN
    UPDATE public.memory_albums
    SET source_tournament_album_id = NULL
    WHERE id = p_memory_album_id;
    v_mode := 'unlinked_kept_community_photos';
  ELSE
    DELETE FROM public.memory_albums
    WHERE id = p_memory_album_id;
    v_mode := 'deleted_vault_link';
  END IF;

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
    v_album.club_id,
    v_album.tournament_id,
    v_actor_id,
    'memory_album_removed_from_vault',
    'memory_album',
    p_memory_album_id,
    jsonb_build_object(
      'source_tournament_album_id', v_album.source_tournament_album_id,
      'title', v_album.title,
      'reason', NULLIF(TRIM(p_reason), ''),
      'mode', v_mode,
      'community_photos_count', v_community_count
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'memory_album_id', p_memory_album_id,
    'mode', v_mode,
    'community_photos_count', v_community_count
  );
END;
$$;

-- 5. Strict execute grants
REVOKE ALL ON FUNCTION public.list_curatable_tournament_albums_for_club(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_tournament_album_to_memory_vault(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_curated_tournament_album_from_vault(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.list_curatable_tournament_albums_for_club(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_tournament_album_to_memory_vault(UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_curated_tournament_album_from_vault(UUID, TEXT, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';
