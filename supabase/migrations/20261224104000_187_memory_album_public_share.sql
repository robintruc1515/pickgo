-- Migration 187: Smart Zalo Memory Share — public share tokens & Zero-PII RPCs
-- 100% additive-only (no db reset, no table drops).

ALTER TABLE public.memory_albums
  ADD COLUMN IF NOT EXISTS public_share_token TEXT;

ALTER TABLE public.memory_albums
  ADD COLUMN IF NOT EXISTS is_public_share_enabled BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_albums_public_share_token
  ON public.memory_albums (public_share_token)
  WHERE public_share_token IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 1. RPC: toggle_memory_album_public_share
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.toggle_memory_album_public_share(
  p_album_id UUID,
  p_enabled BOOLEAN,
  p_regenerate_token BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_album public.memory_albums%ROWTYPE;
  v_token TEXT;
  v_can_manage BOOLEAN := false;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_album
  FROM public.memory_albums
  WHERE id = p_album_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMORY_ALBUM_NOT_FOUND';
  END IF;

  v_can_manage := (
    v_album.created_by = v_actor
    OR public.is_club_staff(v_album.club_id)
    OR public.is_platform_admin()
  );

  IF NOT v_can_manage THEN
    RAISE EXCEPTION 'FORBIDDEN_ALBUM_SHARE_MANAGE';
  END IF;

  v_token := NULLIF(btrim(COALESCE(v_album.public_share_token, '')), '');

  IF (p_enabled AND v_token IS NULL) OR p_regenerate_token THEN
    -- 16-char URL-safe random token (A-Za-z0-9-_)
    v_token := replace(replace(replace(encode(extensions.gen_random_bytes(12), 'base64'), '+', '-'), '/', '_'), '=', '');
  END IF;

  UPDATE public.memory_albums
  SET is_public_share_enabled = COALESCE(p_enabled, false),
      public_share_token = v_token
  WHERE id = p_album_id
  RETURNING * INTO v_album;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_album.club_id,
    v_album.tournament_id,
    v_actor,
    'toggle_memory_album_public_share',
    'memory_album',
    p_album_id,
    jsonb_build_object(
      'is_public_share_enabled', v_album.is_public_share_enabled,
      'regenerated', COALESCE(p_regenerate_token, false)
    )
  );

  RETURN jsonb_build_object(
    'album_id', v_album.id,
    'is_public_share_enabled', v_album.is_public_share_enabled,
    'public_share_token', v_album.public_share_token
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. RPC: get_public_shared_memory_album (Zero PII, callable by anon & authenticated)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_shared_memory_album(
  p_share_token TEXT,
  p_photo_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_token TEXT := NULLIF(btrim(COALESCE(p_share_token, '')), '');
  v_album public.memory_albums%ROWTYPE;
  v_club RECORD;
  v_src_photographer_name TEXT := NULL;
  v_src_photographer_url TEXT := NULL;
  v_src_drive_url TEXT := NULL;
  v_src_tournament_name TEXT := NULL;
  v_src_tournament_slug TEXT := NULL;
  v_photos JSONB := '[]'::jsonb;
  v_tagged_names JSONB := '[]'::jsonb;
  v_total_photos INT := 0;
BEGIN
  IF v_token IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_SHARE_TOKEN');
  END IF;

  SELECT * INTO v_album
  FROM public.memory_albums
  WHERE public_share_token = v_token
    AND is_public_share_enabled = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SHARE_LINK_NOT_FOUND_OR_DISABLED');
  END IF;

  SELECT id, name, slug, logo_url, deleted_at
  INTO v_club
  FROM public.clubs
  WHERE id = v_album.club_id
  LIMIT 1;

  IF NOT FOUND OR v_club.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CLUB_UNAVAILABLE');
  END IF;

  IF v_album.source_tournament_album_id IS NOT NULL THEN
    SELECT tpa.photographer_name, tpa.photographer_url, tpa.drive_folder_url,
           t.name, t.slug
    INTO v_src_photographer_name, v_src_photographer_url, v_src_drive_url,
         v_src_tournament_name, v_src_tournament_slug
    FROM public.tournament_photo_albums tpa
    LEFT JOIN public.tournaments t ON t.id = tpa.tournament_id
    WHERE tpa.id = v_album.source_tournament_album_id
      AND tpa.is_published = true
    LIMIT 1;
  END IF;

  WITH combined_photos AS (
    -- Club memory photos
    SELECT
      mp.id,
      mp.storage_path,
      mp.original_url,
      mp.download_url,
      mp.caption,
      mp.category,
      mp.source_type,
      mp.drive_subfolder_name,
      mp.is_pinned_hero,
      mp.created_at,
      COALESCE(
        (
          SELECT jsonb_agg(DISTINCT pl.name)
          FROM public.memory_photo_tags mpt
          JOIN public.players pl ON pl.id = mpt.player_id
          WHERE mpt.photo_id = mp.id AND NULLIF(btrim(pl.name), '') IS NOT NULL
        ),
        '[]'::jsonb
      ) AS tagged_names
    FROM public.memory_photos mp
    WHERE mp.album_id = v_album.id
      AND mp.media_type = 'image'
      AND mp.moderation_status = 'approved'

    UNION ALL

    -- Curated linked tournament photos (when source_tournament_album_id is set)
    SELECT
      tp.id,
      COALESCE(tp.r2_thumbnail_path, tp.r2_thumbnail_url, tp.drive_thumbnail_source_url, '') AS storage_path,
      tp.drive_view_url AS original_url,
      tp.drive_download_url AS download_url,
      tp.caption,
      tp.category,
      'google_drive'::text AS source_type,
      tp.drive_subfolder_name,
      tp.is_featured AS is_pinned_hero,
      tp.created_at,
      COALESCE(
        (
          SELECT jsonb_agg(DISTINCT tpt.tagged_display_name)
          FROM public.tournament_photo_tags tpt
          WHERE tpt.photo_id = tp.id AND NULLIF(btrim(tpt.tagged_display_name), '') IS NOT NULL
        ),
        '[]'::jsonb
      ) AS tagged_names
    FROM public.tournament_photos tp
    WHERE v_album.source_tournament_album_id IS NOT NULL
      AND tp.album_id = v_album.source_tournament_album_id
      AND tp.is_hidden = false
      AND COALESCE(tp.r2_thumbnail_path, tp.r2_thumbnail_url, tp.drive_thumbnail_source_url, '') <> ''
  )
  SELECT
    COUNT(*)::int,
    COALESCE(
      jsonb_agg(
        to_jsonb(cp)
        ORDER BY
          CASE WHEN p_photo_id IS NOT NULL AND cp.id = p_photo_id THEN 0 ELSE 1 END ASC,
          cp.is_pinned_hero DESC,
          cp.created_at DESC
      ),
      '[]'::jsonb
    )
  INTO v_total_photos, v_photos
  FROM combined_photos cp;

  SELECT COALESCE(jsonb_agg(DISTINCT nm), '[]'::jsonb)
  INTO v_tagged_names
  FROM (
    SELECT jsonb_array_elements_text(elem->'tagged_names') AS nm
    FROM jsonb_array_elements(v_photos) AS elem
    LIMIT 100
  ) t
  WHERE NULLIF(btrim(nm), '') IS NOT NULL;

  RETURN jsonb_build_object(
    'ok', true,
    'album', jsonb_build_object(
      'id', v_album.id,
      'title', v_album.title,
      'season_label', v_album.season_label,
      'event_date', v_album.event_date,
      'description', v_album.description,
      'source_provider', v_album.source_provider,
      'drive_folder_url', COALESCE(v_src_drive_url, v_album.drive_folder_url),
      'photographer_name', COALESCE(v_src_photographer_name, v_album.photographer_name),
      'photographer_contact_url', COALESCE(v_src_photographer_url, v_album.photographer_contact_url),
      'tournament_name', v_src_tournament_name,
      'tournament_slug', v_src_tournament_slug,
      'public_share_token', v_album.public_share_token
    ),
    'club', jsonb_build_object(
      'id', v_club.id,
      'name', v_club.name,
      'slug', v_club.slug,
      'logo_url', v_club.logo_url
    ),
    'total_photos', v_total_photos,
    'highlighted_tagged_names', v_tagged_names,
    'photos', v_photos
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.toggle_memory_album_public_share(UUID, BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_memory_album_public_share(UUID, BOOLEAN, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.get_public_shared_memory_album(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_shared_memory_album(TEXT, UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
