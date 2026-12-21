-- Migration 183: Optimize storage.objects RLS for club-media & achievement-evidence
-- 100% Additive/Optimization-Only: preserves exact security semantics, NEVER opens private buckets publicly.
-- Collapses 97 nested RLS SubPlans on storage.objects planning down to lightweight STABLE SECURITY DEFINER helpers.

-- 1. Missing lookup indexes
CREATE INDEX IF NOT EXISTS idx_club_members_user_club_active
  ON public.club_members (user_id, club_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_club_stories_thumbnail_path
  ON public.club_stories (thumbnail_path)
  WHERE deleted_at IS NULL AND thumbnail_path IS NOT NULL;

-- 2. Wrap auth.uid() as (SELECT auth.uid()) inside STABLE SECURITY DEFINER helpers
CREATE OR REPLACE FUNCTION public.is_club_member(p_club_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.club_members
    WHERE club_id = p_club_id
      AND user_id = (SELECT auth.uid())
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND is_platform_admin = true
      AND COALESCE(is_suspended, false) = false
  );
$$;

CREATE OR REPLACE FUNCTION public.has_club_role(p_club_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.user_id = (SELECT auth.uid())
      AND cm.status = 'active'
      AND (
        cm.role::text = ANY(p_roles)
        OR (
          cm.role::text = 'coordinator'
          AND (
            'activity_organizer' = ANY(p_roles)
            OR 'tournament_operator' = ANY(p_roles)
          )
        )
        OR EXISTS (
          SELECT 1
          FROM public.club_membership_roles cmr
          WHERE cmr.membership_id = cm.id
            AND cmr.club_id = p_club_id
            AND cmr.revoked_at IS NULL
            AND cmr.role_key = ANY(p_roles)
        )
      )
  );
$$;

-- 3. Dedicated STABLE SECURITY DEFINER storage authorization helpers
--    Eliminates recursive RLS expansion across club_post_media, club_posts, club_stories,
--    achievement_evidence, external_achievements, players, club_recognitions, and club_members.
CREATE OR REPLACE FUNCTION public.can_read_club_media_object(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_prefix text;
BEGIN
  IF p_object_name IS NULL OR p_object_name = '' THEN
    RETURN false;
  END IF;

  v_uid := (SELECT auth.uid());
  v_prefix := split_part(p_object_name, '/', 1);

  -- Fast path 1: active club member reading their own club's folder
  IF v_uid IS NOT NULL
     AND v_prefix ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    IF EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.user_id = v_uid
        AND cm.club_id = v_prefix::uuid
        AND cm.status = 'active'
    ) THEN
      RETURN true;
    END IF;
  END IF;

  -- Fast path 2: active platform admin
  IF v_uid IS NOT NULL AND public.is_platform_admin() THEN
    RETURN true;
  END IF;

  -- Fallback 3: public community feed post media (both full & thumbnail)
  IF EXISTS (
    SELECT 1
    FROM public.club_post_media m
    JOIN public.club_posts p ON p.id = m.post_id
    WHERE (m.storage_path = p_object_name OR m.thumbnail_path = p_object_name)
      AND p.deleted_at IS NULL
      AND p.visibility = 'public_community'
  ) THEN
    RETURN true;
  END IF;

  -- Fallback 4: public community story media (both full & thumbnail)
  IF EXISTS (
    SELECT 1
    FROM public.club_stories s
    WHERE (s.media_path = p_object_name OR s.thumbnail_path = p_object_name)
      AND s.deleted_at IS NULL
      AND (s.expires_at > now() OR s.is_highlight = true)
      AND s.visibility = 'public_community'
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.can_read_club_media_object(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_read_club_media_object(text) TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.can_read_achievement_evidence_object(p_object_name text, p_owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p_owner = (SELECT auth.uid())
    OR public.is_platform_admin()
    OR EXISTS (
      SELECT 1
      FROM public.achievement_evidence ae
      LEFT JOIN public.external_achievements ea ON ea.id = ae.achievement_id
      LEFT JOIN public.players p ON p.id = ea.player_id
      WHERE ae.storage_path = p_object_name
        AND (
          ae.uploaded_by = (SELECT auth.uid())
          OR ae.visibility = 'public'
          OR p.profile_id = (SELECT auth.uid())
          OR (
            ae.visibility = 'club_only'
            AND p.club_id IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM public.club_members cm
              WHERE cm.club_id = p.club_id
                AND cm.user_id = (SELECT auth.uid())
                AND cm.status = 'active'
            )
          )
          OR (
            p.club_id IS NOT NULL
            AND public.has_club_permission(p.club_id, 'verify_achievement')
          )
        )
    );
$$;

REVOKE ALL ON FUNCTION public.can_read_achievement_evidence_object(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_read_achievement_evidence_object(text, uuid) TO authenticated, anon;

-- 4. Replace storage.objects policies with fast helper-backed policies
DROP POLICY IF EXISTS "club_media_member_select" ON storage.objects;
DROP POLICY IF EXISTS "club_media_public_community_select" ON storage.objects;
DROP POLICY IF EXISTS "club_media_select" ON storage.objects;
CREATE POLICY "club_media_select"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'club-media' AND public.can_read_club_media_object(name));

DROP POLICY IF EXISTS "achievement_evidence_storage_select" ON storage.objects;
CREATE POLICY "achievement_evidence_storage_select"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'achievement-evidence' AND public.can_read_achievement_evidence_object(name, owner));

DROP POLICY IF EXISTS "club_media_owner_or_staff_delete" ON storage.objects;
CREATE POLICY "club_media_owner_or_staff_delete"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'club-media'
    AND split_part(name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    AND (
      owner = (SELECT auth.uid())
      OR public.has_club_role(split_part(name, '/', 1)::uuid, ARRAY['owner'::text, 'admin'::text])
    )
  );

DROP POLICY IF EXISTS "club_logos_admin_update" ON storage.objects;
CREATE POLICY "club_logos_admin_update"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'public-assets'
    AND split_part(name, '/', 1) = 'club-logos'
    AND split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.club_id = split_part(name, '/', 2)::uuid
        AND cm.user_id = (SELECT auth.uid())
        AND cm.status = 'active'
        AND cm.role = ANY (ARRAY['owner'::public.club_role, 'admin'::public.club_role])
    )
  );

DROP POLICY IF EXISTS "club_logos_admin_delete" ON storage.objects;
CREATE POLICY "club_logos_admin_delete"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'public-assets'
    AND split_part(name, '/', 1) = 'club-logos'
    AND split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.club_id = split_part(name, '/', 2)::uuid
        AND cm.user_id = (SELECT auth.uid())
        AND cm.status = 'active'
        AND cm.role = ANY (ARRAY['owner'::public.club_role, 'admin'::public.club_role])
    )
  );

ANALYZE public.club_members;
ANALYZE public.club_stories;
ANALYZE public.club_post_media;
ANALYZE public.club_posts;

NOTIFY pgrst, 'reload schema';
