-- Migration 050: Public Community Feed RLS & Media Access (Additive-Only)
-- Allows authenticated users (including users with 0 clubs or from other clubs)
-- to read public_community posts, their media in club-media storage, reactions,
-- and comments, and to react/comment unless blocked by the author or club.

-- 1. Helper: check if viewer is blocked by the post's author or club
CREATE OR REPLACE FUNCTION public.is_blocked_from_post(
  p_post_id UUID,
  p_viewer_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.club_posts p
    WHERE p.id = p_post_id
      AND (
        EXISTS (
          SELECT 1
          FROM public.club_members cm
          WHERE cm.club_id = p.club_id
            AND cm.user_id = p_viewer_id
            AND cm.status = 'blocked'
        )
        OR EXISTS (
          SELECT 1
          FROM public.user_friendships uf
          WHERE uf.status = 'blocked'
            AND (
              (uf.user_a_id = p_viewer_id AND uf.user_b_id = p.author_user_id)
              OR (uf.user_b_id = p_viewer_id AND uf.user_a_id = p.author_user_id)
            )
        )
      )
  );
$$;

-- 2. Ensure club_posts SELECT allows authenticated users to read club_only (members) or public_community (all authenticated)
DROP POLICY IF EXISTS "club_posts_select" ON public.club_posts;
CREATE POLICY "club_posts_select"
  ON public.club_posts FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      public.is_club_member(club_id)
      OR visibility = 'public_community'
    )
  );

-- 3. club_post_media SELECT for club members OR public_community posts
DROP POLICY IF EXISTS "club_post_media_public_select" ON public.club_post_media;
CREATE POLICY "club_post_media_public_select"
  ON public.club_post_media FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_media.post_id
        AND p.deleted_at IS NULL
        AND (
          public.is_club_member(p.club_id)
          OR p.visibility = 'public_community'
        )
    )
  );

-- 4. Storage bucket club-media SELECT for media belonging to public_community posts or stories
DROP POLICY IF EXISTS "club_media_public_community_select" ON storage.objects;
CREATE POLICY "club_media_public_community_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'club-media'
    AND (
      EXISTS (
        SELECT 1
        FROM public.club_post_media m
        JOIN public.club_posts p ON p.id = m.post_id
        WHERE m.storage_path = storage.objects.name
          AND p.deleted_at IS NULL
          AND p.visibility = 'public_community'
      )
      OR EXISTS (
        SELECT 1
        FROM public.club_stories s
        WHERE s.media_path = storage.objects.name
          AND s.deleted_at IS NULL
          AND (s.expires_at > now() OR s.is_highlight = true)
          AND s.visibility = 'public_community'
      )
    )
  );

-- 5. club_post_comments SELECT, INSERT, UPDATE for club members OR public_community posts (unless blocked)
DROP POLICY IF EXISTS "club_post_comments_public_select" ON public.club_post_comments;
CREATE POLICY "club_post_comments_public_select"
  ON public.club_post_comments FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_comments.post_id
        AND p.deleted_at IS NULL
        AND (
          public.is_club_member(p.club_id)
          OR p.visibility = 'public_community'
        )
    )
  );

DROP POLICY IF EXISTS "club_post_comments_public_insert" ON public.club_post_comments;
CREATE POLICY "club_post_comments_public_insert"
  ON public.club_post_comments FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_comments.post_id
        AND p.deleted_at IS NULL
        AND (
          public.is_club_member(p.club_id)
          OR p.visibility = 'public_community'
        )
    )
    AND NOT public.is_blocked_from_post(club_post_comments.post_id, auth.uid())
  );

DROP POLICY IF EXISTS "club_post_comments_own_update" ON public.club_post_comments;
CREATE POLICY "club_post_comments_own_update"
  ON public.club_post_comments FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 6. club_post_reactions SELECT, INSERT, UPDATE, DELETE for club members OR public_community posts (unless blocked)
DROP POLICY IF EXISTS "club_post_reactions_public_select" ON public.club_post_reactions;
CREATE POLICY "club_post_reactions_public_select"
  ON public.club_post_reactions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_reactions.post_id
        AND p.deleted_at IS NULL
        AND (
          public.is_club_member(p.club_id)
          OR p.visibility = 'public_community'
        )
    )
  );

DROP POLICY IF EXISTS "club_post_reactions_public_insert" ON public.club_post_reactions;
CREATE POLICY "club_post_reactions_public_insert"
  ON public.club_post_reactions FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_reactions.post_id
        AND p.deleted_at IS NULL
        AND (
          public.is_club_member(p.club_id)
          OR p.visibility = 'public_community'
        )
    )
    AND NOT public.is_blocked_from_post(club_post_reactions.post_id, auth.uid())
  );

DROP POLICY IF EXISTS "club_post_reactions_own_update" ON public.club_post_reactions;
CREATE POLICY "club_post_reactions_own_update"
  ON public.club_post_reactions FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "club_post_reactions_own_delete" ON public.club_post_reactions;
CREATE POLICY "club_post_reactions_own_delete"
  ON public.club_post_reactions FOR DELETE TO authenticated
  USING (user_id = auth.uid());

NOTIFY pgrst, 'reload schema';
