-- Migration 176: Hybrid Google Drive Tournament Photo Albums (R2 WebP Thumbnails + photo_tags)
-- 100% Additive-Only: zero DROP TABLE, zero changes to existing migrations or private-financials.

CREATE TABLE IF NOT EXISTS public.tournament_photo_albums (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  photographer_name TEXT,
  photographer_url TEXT,
  drive_folder_id TEXT,
  drive_folder_url TEXT,
  cover_photo_id UUID,
  cover_thumbnail_url TEXT,
  source_mode TEXT NOT NULL DEFAULT 'hybrid_drive' CHECK (source_mode IN ('hybrid_drive', 'manual_r2')),
  sync_status TEXT NOT NULL DEFAULT 'idle' CHECK (sync_status IN ('idle', 'scanning', 'syncing_thumbs', 'synced', 'partial', 'error')),
  sync_error TEXT,
  last_scanned_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  total_files_found INTEGER NOT NULL DEFAULT 0,
  synced_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  subfolders JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_published BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tournament_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id UUID NOT NULL REFERENCES public.tournament_photo_albums(id) ON DELETE CASCADE,
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL DEFAULT 'drive_hybrid' CHECK (source_type IN ('drive_hybrid', 'manual_highlight')),
  drive_file_id TEXT,
  drive_subfolder_id TEXT,
  drive_subfolder_name TEXT,
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('opening', 'matches', 'finals', 'awards', 'sideline', 'general')),
  file_name TEXT,
  caption TEXT,
  mime_type TEXT,
  width INTEGER,
  height INTEGER,
  file_size_bytes BIGINT,
  taken_at TIMESTAMPTZ,
  drive_thumbnail_source_url TEXT,
  drive_view_url TEXT,
  drive_download_url TEXT,
  r2_thumbnail_path TEXT,
  r2_thumbnail_url TEXT,
  sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'failed')),
  sync_error TEXT,
  sync_attempts INTEGER NOT NULL DEFAULT 0,
  is_featured BOOLEAN NOT NULL DEFAULT false,
  is_hidden BOOLEAN NOT NULL DEFAULT false,
  like_count INTEGER NOT NULL DEFAULT 0,
  tag_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tournament_photo_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id UUID NOT NULL REFERENCES public.tournament_photos(id) ON DELETE CASCADE,
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  tagged_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  tagged_player_id UUID REFERENCES public.players(id) ON DELETE CASCADE,
  tagged_display_name TEXT NOT NULL,
  tagged_by_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_tournament_photo_tags_target CHECK (
    tagged_user_id IS NOT NULL OR tagged_player_id IS NOT NULL
  )
);

CREATE TABLE IF NOT EXISTS public.tournament_photo_likes (
  photo_id UUID NOT NULL REFERENCES public.tournament_photos(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (photo_id, user_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_tournament_photo_albums_tournament
  ON public.tournament_photo_albums(tournament_id, is_published, sort_order, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_photos_album_drive_id
  ON public.tournament_photos(album_id, drive_file_id)
  WHERE drive_file_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tournament_photos_public_grid
  ON public.tournament_photos(tournament_id, album_id, is_hidden, sync_status, category, taken_at DESC NULLS LAST, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tournament_photos_featured
  ON public.tournament_photos(tournament_id, is_featured, created_at DESC)
  WHERE is_hidden = false AND sync_status = 'synced' AND is_featured = true;

CREATE INDEX IF NOT EXISTS idx_tournament_photos_album_sync_status
  ON public.tournament_photos(album_id, sync_status, sync_attempts);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_photo_tags_user_unique
  ON public.tournament_photo_tags(photo_id, tagged_user_id)
  WHERE tagged_user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_photo_tags_player_unique
  ON public.tournament_photo_tags(photo_id, tagged_player_id)
  WHERE tagged_player_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tournament_photo_tags_lookup_user
  ON public.tournament_photo_tags(tagged_user_id, created_at DESC)
  WHERE tagged_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tournament_photo_tags_lookup_player
  ON public.tournament_photo_tags(tagged_player_id, created_at DESC)
  WHERE tagged_player_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tournament_photo_tags_tournament
  ON public.tournament_photo_tags(tournament_id, photo_id);

CREATE INDEX IF NOT EXISTS idx_tournament_photo_likes_user
  ON public.tournament_photo_likes(user_id, photo_id);

-- Atomic counter triggers
CREATE OR REPLACE FUNCTION public.trg_sync_tournament_photo_like_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.tournament_photos
    SET like_count = like_count + 1,
        updated_at = now()
    WHERE id = NEW.photo_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.tournament_photos
    SET like_count = GREATEST(0, like_count - 1),
        updated_at = now()
    WHERE id = OLD.photo_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_tournament_photo_likes_count ON public.tournament_photo_likes;
CREATE TRIGGER trg_tournament_photo_likes_count
  AFTER INSERT OR DELETE ON public.tournament_photo_likes
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_tournament_photo_like_count();

CREATE OR REPLACE FUNCTION public.trg_sync_tournament_photo_tag_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.tournament_photos
    SET tag_count = tag_count + 1,
        updated_at = now()
    WHERE id = NEW.photo_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.tournament_photos
    SET tag_count = GREATEST(0, tag_count - 1),
        updated_at = now()
    WHERE id = OLD.photo_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_tournament_photo_tags_count ON public.tournament_photo_tags;
CREATE TRIGGER trg_tournament_photo_tags_count
  AFTER INSERT OR DELETE ON public.tournament_photo_tags
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_tournament_photo_tag_count();

-- Helper RPC to refresh album aggregates safely
CREATE OR REPLACE FUNCTION public.refresh_tournament_album_counts(p_album_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_album public.tournament_photo_albums%ROWTYPE;
  v_total INTEGER := 0;
  v_synced INTEGER := 0;
  v_failed INTEGER := 0;
  v_pending INTEGER := 0;
  v_cover_id UUID;
  v_cover_url TEXT;
  v_next_status TEXT;
  v_subfolders JSONB;
BEGIN
  SELECT * INTO v_album
  FROM public.tournament_photo_albums
  WHERE id = p_album_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ALBUM_NOT_FOUND';
  END IF;

  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.is_platform_admin()
     AND NOT public.is_tournament_organizer(v_album.tournament_id, ARRAY['director', 'coordinator']) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT
    COUNT(*)::INTEGER,
    COUNT(*) FILTER (WHERE sync_status = 'synced')::INTEGER,
    COUNT(*) FILTER (WHERE sync_status = 'failed')::INTEGER,
    COUNT(*) FILTER (WHERE sync_status = 'pending')::INTEGER
  INTO v_total, v_synced, v_failed, v_pending
  FROM public.tournament_photos
  WHERE album_id = p_album_id;

  -- Preserve existing cover if still synced & visible, else pick first featured/synced photo
  SELECT p.id, COALESCE(p.r2_thumbnail_path, p.r2_thumbnail_url)
  INTO v_cover_id, v_cover_url
  FROM public.tournament_photos p
  WHERE p.id = v_album.cover_photo_id
    AND p.album_id = p_album_id
    AND p.is_hidden = false
    AND p.sync_status = 'synced'
  LIMIT 1;

  IF v_cover_id IS NULL THEN
    SELECT p.id, COALESCE(p.r2_thumbnail_path, p.r2_thumbnail_url)
    INTO v_cover_id, v_cover_url
    FROM public.tournament_photos p
    WHERE p.album_id = p_album_id
      AND p.is_hidden = false
      AND p.sync_status = 'synced'
    ORDER BY p.is_featured DESC, p.taken_at DESC NULLS LAST, p.created_at ASC
    LIMIT 1;
  END IF;

  -- Refresh subfolder photo counts while keeping existing subfolder metadata
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sf.elem->>'id',
        'name', sf.elem->>'name',
        'category', COALESCE(sf.elem->>'category', 'general'),
        'photo_count', COALESCE((
          SELECT COUNT(*)::INTEGER
          FROM public.tournament_photos p
          WHERE p.album_id = p_album_id
            AND p.drive_subfolder_id = (sf.elem->>'id')
            AND p.is_hidden = false
            AND p.sync_status = 'synced'
        ), 0)
      )
    ),
    '[]'::jsonb
  )
  INTO v_subfolders
  FROM jsonb_array_elements(COALESCE(v_album.subfolders, '[]'::jsonb)) AS sf(elem);

  IF v_total = 0 THEN
    v_next_status := 'idle';
  ELSIF v_pending > 0 THEN
    v_next_status := 'syncing_thumbs';
  ELSIF v_failed > 0 AND v_synced > 0 THEN
    v_next_status := 'partial';
  ELSIF v_failed > 0 AND v_synced = 0 THEN
    v_next_status := 'error';
  ELSE
    v_next_status := 'synced';
  END IF;

  UPDATE public.tournament_photo_albums
  SET total_files_found = v_total,
      synced_count = v_synced,
      failed_count = v_failed,
      cover_photo_id = v_cover_id,
      cover_thumbnail_url = v_cover_url,
      subfolders = v_subfolders,
      sync_status = v_next_status,
      last_synced_at = CASE WHEN v_pending = 0 THEN now() ELSE last_synced_at END,
      updated_at = now()
  WHERE id = p_album_id;

  RETURN jsonb_build_object(
    'album_id', p_album_id,
    'total_files_found', v_total,
    'synced_count', v_synced,
    'failed_count', v_failed,
    'pending_count', v_pending,
    'sync_status', v_next_status,
    'cover_photo_id', v_cover_id,
    'cover_thumbnail_url', v_cover_url
  );
END;
$$;

-- RLS
ALTER TABLE public.tournament_photo_albums ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_photo_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_photo_likes ENABLE ROW LEVEL SECURITY;

-- Policies: tournament_photo_albums
DROP POLICY IF EXISTS tournament_photo_albums_select ON public.tournament_photo_albums;
CREATE POLICY tournament_photo_albums_select ON public.tournament_photo_albums
  FOR SELECT
  USING (
    (
      is_published = true
      AND EXISTS (
        SELECT 1 FROM public.tournaments t
        WHERE t.id = tournament_id
          AND t.deleted_at IS NULL
      )
    )
    OR public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

DROP POLICY IF EXISTS tournament_photo_albums_insert ON public.tournament_photo_albums;
CREATE POLICY tournament_photo_albums_insert ON public.tournament_photo_albums
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

DROP POLICY IF EXISTS tournament_photo_albums_update ON public.tournament_photo_albums;
CREATE POLICY tournament_photo_albums_update ON public.tournament_photo_albums
  FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  )
  WITH CHECK (
    public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

DROP POLICY IF EXISTS tournament_photo_albums_delete ON public.tournament_photo_albums;
CREATE POLICY tournament_photo_albums_delete ON public.tournament_photo_albums
  FOR DELETE
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

-- Policies: tournament_photos
DROP POLICY IF EXISTS tournament_photos_select ON public.tournament_photos;
CREATE POLICY tournament_photos_select ON public.tournament_photos
  FOR SELECT
  USING (
    (
      is_hidden = false
      AND sync_status = 'synced'
      AND EXISTS (
        SELECT 1 FROM public.tournament_photo_albums a
        JOIN public.tournaments t ON t.id = a.tournament_id
        WHERE a.id = album_id
          AND a.is_published = true
          AND t.deleted_at IS NULL
      )
    )
    OR public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

DROP POLICY IF EXISTS tournament_photos_insert ON public.tournament_photos;
CREATE POLICY tournament_photos_insert ON public.tournament_photos
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

DROP POLICY IF EXISTS tournament_photos_update ON public.tournament_photos;
CREATE POLICY tournament_photos_update ON public.tournament_photos
  FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  )
  WITH CHECK (
    public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

DROP POLICY IF EXISTS tournament_photos_delete ON public.tournament_photos;
CREATE POLICY tournament_photos_delete ON public.tournament_photos
  FOR DELETE
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

-- Policies: tournament_photo_tags
DROP POLICY IF EXISTS tournament_photo_tags_select ON public.tournament_photo_tags;
CREATE POLICY tournament_photo_tags_select ON public.tournament_photo_tags
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.tournament_photos p
      JOIN public.tournament_photo_albums a ON a.id = p.album_id
      JOIN public.tournaments t ON t.id = a.tournament_id
      WHERE p.id = photo_id
        AND p.is_hidden = false
        AND p.sync_status = 'synced'
        AND a.is_published = true
        AND t.deleted_at IS NULL
    )
    OR tagged_user_id = (SELECT auth.uid())
    OR tagged_by_user_id = (SELECT auth.uid())
    OR public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

DROP POLICY IF EXISTS tournament_photo_tags_insert ON public.tournament_photo_tags;
CREATE POLICY tournament_photo_tags_insert ON public.tournament_photo_tags
  FOR INSERT
  TO authenticated
  WITH CHECK (
    tagged_by_user_id = (SELECT auth.uid())
    AND (
      public.is_platform_admin()
      OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
      OR EXISTS (
        SELECT 1 FROM public.tournament_photos p
        JOIN public.tournament_photo_albums a ON a.id = p.album_id
        JOIN public.tournaments t ON t.id = a.tournament_id
        WHERE p.id = photo_id
          AND p.is_hidden = false
          AND p.sync_status = 'synced'
          AND a.is_published = true
          AND t.deleted_at IS NULL
      )
    )
  );

DROP POLICY IF EXISTS tournament_photo_tags_delete ON public.tournament_photo_tags;
CREATE POLICY tournament_photo_tags_delete ON public.tournament_photo_tags
  FOR DELETE
  TO authenticated
  USING (
    tagged_by_user_id = (SELECT auth.uid())
    OR tagged_user_id = (SELECT auth.uid())
    OR public.is_platform_admin()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

-- Policies: tournament_photo_likes (own rows only for zero-PII; aggregate like_count lives on tournament_photos)
DROP POLICY IF EXISTS tournament_photo_likes_select ON public.tournament_photo_likes;
CREATE POLICY tournament_photo_likes_select ON public.tournament_photo_likes
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS tournament_photo_likes_insert ON public.tournament_photo_likes;
CREATE POLICY tournament_photo_likes_insert ON public.tournament_photo_likes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.tournament_photos p
      JOIN public.tournament_photo_albums a ON a.id = p.album_id
      JOIN public.tournaments t ON t.id = a.tournament_id
      WHERE p.id = photo_id
        AND p.is_hidden = false
        AND p.sync_status = 'synced'
        AND a.is_published = true
        AND t.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS tournament_photo_likes_delete ON public.tournament_photo_likes;
CREATE POLICY tournament_photo_likes_delete ON public.tournament_photo_likes
  FOR DELETE
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- Grants
GRANT SELECT ON public.tournament_photo_albums, public.tournament_photos, public.tournament_photo_tags TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tournament_photo_albums, public.tournament_photos, public.tournament_photo_tags, public.tournament_photo_likes TO authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_tournament_album_counts(UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
