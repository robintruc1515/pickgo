-- Migration 184: Allow users to edit their own moments (club_posts, club_stories, memory_photos)
-- 100% Additive-Only: ADD COLUMN IF NOT EXISTS, RLS tightening/updates, immutability triggers.
-- Preserves soft deletes, reactions, comments, story views, and original created_at.

-- 1. Add edit tracking columns
ALTER TABLE public.club_posts
  ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ DEFAULT NULL;

ALTER TABLE public.club_stories
  ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE public.memory_photos
  ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- 2. Tighten & complete RLS policies (wrapping auth.uid() as (SELECT auth.uid()))

-- 2a. club_posts UPDATE: author (while active & member), club staff, or platform admin
DROP POLICY IF EXISTS "club_posts_update" ON public.club_posts;
CREATE POLICY "club_posts_update"
  ON public.club_posts
  FOR UPDATE
  USING (
    deleted_at IS NULL
    AND (
      author_user_id = (SELECT auth.uid())
      OR public.is_club_staff(club_id)
      OR public.is_platform_admin()
    )
  )
  WITH CHECK (
    (author_user_id = (SELECT auth.uid()) AND public.is_club_member(club_id))
    OR public.is_club_staff(club_id)
    OR public.is_platform_admin()
  );

-- 2b. club_post_media: replace overly permissive FOR ALL policy with strict author/staff write policies
DROP POLICY IF EXISTS "club_post_media_policy" ON public.club_post_media;
DROP POLICY IF EXISTS "club_post_media_author_insert" ON public.club_post_media;
DROP POLICY IF EXISTS "club_post_media_author_update" ON public.club_post_media;
DROP POLICY IF EXISTS "club_post_media_author_delete" ON public.club_post_media;

CREATE POLICY "club_post_media_author_insert"
  ON public.club_post_media
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_media.post_id
        AND p.deleted_at IS NULL
        AND (
          p.author_user_id = (SELECT auth.uid())
          OR public.is_club_staff(p.club_id)
          OR public.is_platform_admin()
        )
    )
  );

CREATE POLICY "club_post_media_author_update"
  ON public.club_post_media
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_media.post_id
        AND p.deleted_at IS NULL
        AND (
          p.author_user_id = (SELECT auth.uid())
          OR public.is_club_staff(p.club_id)
          OR public.is_platform_admin()
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_media.post_id
        AND p.deleted_at IS NULL
        AND (
          p.author_user_id = (SELECT auth.uid())
          OR public.is_club_staff(p.club_id)
          OR public.is_platform_admin()
        )
    )
  );

CREATE POLICY "club_post_media_author_delete"
  ON public.club_post_media
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_media.post_id
        AND p.deleted_at IS NULL
        AND (
          p.author_user_id = (SELECT auth.uid())
          OR public.is_club_staff(p.club_id)
          OR public.is_platform_admin()
        )
    )
  );

-- 2c. club_post_media_tags DELETE: also allow the parent post author to manage tags while editing
DROP POLICY IF EXISTS "media_tags_delete" ON public.club_post_media_tags;
CREATE POLICY "media_tags_delete"
  ON public.club_post_media_tags
  FOR DELETE
  USING (
    tagged_by = (SELECT auth.uid())
    OR tagged_user_id = (SELECT auth.uid())
    OR public.is_club_staff(club_id)
    OR public.is_platform_admin()
    OR EXISTS (
      SELECT 1
      FROM public.club_post_media m
      JOIN public.club_posts p ON p.id = m.post_id
      WHERE m.id = club_post_media_tags.media_id
        AND p.author_user_id = (SELECT auth.uid())
    )
  );

-- 2d. club_stories UPDATE: author (while active & member), club staff, or platform admin
DROP POLICY IF EXISTS "club_stories_update" ON public.club_stories;
CREATE POLICY "club_stories_update"
  ON public.club_stories
  FOR UPDATE
  USING (
    deleted_at IS NULL
    AND (
      author_user_id = (SELECT auth.uid())
      OR public.is_club_staff(club_id)
      OR public.is_platform_admin()
    )
  )
  WITH CHECK (
    (author_user_id = (SELECT auth.uid()) AND public.is_club_member(club_id))
    OR public.is_club_staff(club_id)
    OR public.is_platform_admin()
  );

-- 2e. memory_photos UPDATE: uploader, club staff, or platform admin
DROP POLICY IF EXISTS "memory_photos_staff_update" ON public.memory_photos;
DROP POLICY IF EXISTS "memory_photos_author_or_staff_update" ON public.memory_photos;
CREATE POLICY "memory_photos_author_or_staff_update"
  ON public.memory_photos
  FOR UPDATE
  USING (
    uploaded_by = (SELECT auth.uid())
    OR public.is_club_staff(club_id)
    OR public.is_platform_admin()
  )
  WITH CHECK (
    uploaded_by = (SELECT auth.uid())
    OR public.is_club_staff(club_id)
    OR public.is_platform_admin()
  );

-- 3. Immutability triggers protecting author/uploader, club_id, created_at, and moderation_status

CREATE OR REPLACE FUNCTION public.trg_fn_protect_club_posts_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.is_public := (NEW.visibility = 'public_community');

  IF (SELECT auth.uid()) IS NOT NULL AND NOT public.is_platform_admin() THEN
    IF NEW.author_user_id IS DISTINCT FROM OLD.author_user_id
       OR NEW.club_id IS DISTINCT FROM OLD.club_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'FORBIDDEN_IMMUTABLE_FIELD: Cannot modify author_user_id, club_id, or created_at on club_posts.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_club_posts_immutable ON public.club_posts;
CREATE TRIGGER trg_protect_club_posts_immutable
  BEFORE UPDATE ON public.club_posts
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_protect_club_posts_immutable();

CREATE OR REPLACE FUNCTION public.trg_fn_protect_club_stories_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();

  IF (SELECT auth.uid()) IS NOT NULL AND NOT public.is_platform_admin() THEN
    IF NEW.author_user_id IS DISTINCT FROM OLD.author_user_id
       OR NEW.club_id IS DISTINCT FROM OLD.club_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.media_path IS DISTINCT FROM OLD.media_path THEN
      RAISE EXCEPTION 'FORBIDDEN_IMMUTABLE_FIELD: Cannot modify author_user_id, club_id, created_at, or media_path on club_stories.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_club_stories_immutable ON public.club_stories;
CREATE TRIGGER trg_protect_club_stories_immutable
  BEFORE UPDATE ON public.club_stories
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_protect_club_stories_immutable();

CREATE OR REPLACE FUNCTION public.trg_fn_protect_memory_photos_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();

  IF (SELECT auth.uid()) IS NOT NULL AND NOT public.is_platform_admin() THEN
    IF NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
       OR NEW.club_id IS DISTINCT FROM OLD.club_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.source_type IS DISTINCT FROM OLD.source_type THEN
      RAISE EXCEPTION 'FORBIDDEN_IMMUTABLE_FIELD: Cannot modify uploaded_by, club_id, created_at, or source_type on memory_photos.';
    END IF;

    IF NOT public.is_club_staff(OLD.club_id) THEN
      IF NEW.moderation_status IS DISTINCT FROM OLD.moderation_status
         OR NEW.is_pinned_hero IS DISTINCT FROM OLD.is_pinned_hero
         OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
         OR NEW.drive_file_id IS DISTINCT FROM OLD.drive_file_id
         OR NEW.original_url IS DISTINCT FROM OLD.original_url
         OR NEW.download_url IS DISTINCT FROM OLD.download_url
         OR NEW.drive_sync_status IS DISTINCT FROM OLD.drive_sync_status THEN
        RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY_FIELD: Only club staff can modify moderation, pin status, or source file fields on memory_photos.';
      END IF;
    END IF;

    IF NEW.album_id IS DISTINCT FROM OLD.album_id THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.memory_albums ma
        WHERE ma.id = NEW.album_id
          AND ma.club_id = OLD.club_id
          AND ma.source_tournament_album_id IS NULL
      ) THEN
        RAISE EXCEPTION 'INVALID_TARGET_ALBUM: Target album must belong to the same club and cannot be a linked tournament album.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_memory_photos_immutable ON public.memory_photos;
CREATE TRIGGER trg_protect_memory_photos_immutable
  BEFORE UPDATE ON public.memory_photos
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_protect_memory_photos_immutable();

NOTIFY pgrst, 'reload schema';
