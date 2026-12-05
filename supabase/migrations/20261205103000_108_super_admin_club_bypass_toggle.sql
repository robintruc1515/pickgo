-- ============================================================================
-- Migration 108: Super Admin Club Bypass Toggle (Additive-Only)
-- ============================================================================
-- Goals:
-- 1. Add profiles.super_admin_club_bypass_enabled BOOLEAN NOT NULL DEFAULT true.
-- 2. Keep public.is_platform_admin() unchanged so Super Admin retains access
--    to /admin even when club bypass is toggled OFF.
-- 3. Add public.is_platform_admin_club_bypass() and update club read-only
--    bypass RLS policies + list_recruiting_clubs() to honor this toggle.
-- 4. Add public.set_super_admin_club_bypass(boolean) and
--    public.get_club_guest_preview(text) so Super Admin can toggle between
--    System Mode and Regular Guest View in 1 tap without touching club_members.
-- ============================================================================

-- 1. Column on public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS super_admin_club_bypass_enabled BOOLEAN NOT NULL DEFAULT true;

-- 2. Canonical bypass helper (false whenever toggle is OFF or user is not platform admin)
CREATE OR REPLACE FUNCTION public.is_platform_admin_club_bypass()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND is_platform_admin = true
      AND COALESCE(is_suspended, false) = false
      AND COALESCE(super_admin_club_bypass_enabled, true) = true
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_platform_admin_club_bypass() TO authenticated;

-- 3. Secure RPC to toggle the Super Admin's own club bypass preference
CREATE OR REPLACE FUNCTION public.set_super_admin_club_bypass(p_enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next boolean := COALESCE(p_enabled, false);
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  UPDATE public.profiles
  SET super_admin_club_bypass_enabled = v_next,
      updated_at = now()
  WHERE id = auth.uid();

  RETURN jsonb_build_object(
    'success', true,
    'super_admin_club_bypass_enabled', v_next
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_super_admin_club_bypass(boolean) TO authenticated;

-- 4. Guest preview RPC for Super Admin when bypass is OFF on /clubs/[clubId]
CREATE OR REPLACE FUNCTION public.get_club_guest_preview(p_club_ref text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref TEXT := NULLIF(TRIM(COALESCE(p_club_ref, '')), '');
  v_club public.clubs%ROWTYPE;
  v_member_count INT := 0;
  v_my_status TEXT := NULL;
BEGIN
  IF NOT public.is_platform_admin() OR v_ref IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  IF v_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT * INTO v_club
    FROM public.clubs
    WHERE id = v_ref::uuid
      AND deleted_at IS NULL
    LIMIT 1;
  ELSE
    SELECT * INTO v_club
    FROM public.clubs
    WHERE slug = v_ref
      AND deleted_at IS NULL
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT count(*)::int
  INTO v_member_count
  FROM public.club_members
  WHERE club_id = v_club.id
    AND status = 'active';

  SELECT status
  INTO v_my_status
  FROM public.club_members
  WHERE club_id = v_club.id
    AND user_id = auth.uid()
  LIMIT 1;

  RETURN jsonb_build_object(
    'found', true,
    'club', jsonb_build_object(
      'id', v_club.id,
      'name', v_club.name,
      'slug', v_club.slug,
      'logo_url', v_club.logo_url,
      'description', v_club.description,
      'location_label', v_club.location_label,
      'recruiting_note', v_club.recruiting_note,
      'is_recruiting', COALESCE(v_club.is_recruiting, true),
      'require_member_approval', COALESCE(v_club.require_member_approval, true),
      'member_count', v_member_count
    ),
    'my_status', v_my_status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_club_guest_preview(text) TO authenticated;

-- 5. Update Super Admin club read policies from Migration 106 to honor the toggle
DROP POLICY IF EXISTS "clubs_select_platform_admin" ON public.clubs;
CREATE POLICY "clubs_select_platform_admin"
  ON public.clubs
  FOR SELECT
  TO authenticated
  USING (deleted_at IS NULL AND public.is_platform_admin_club_bypass());

DO $$
DECLARE
  v_tbl TEXT;
  v_soft_tables TEXT[] := ARRAY[
    'club_posts',
    'club_stories',
    'water_matches'
  ];
  v_std_tables TEXT[] := ARRAY[
    'club_members',
    'club_post_media',
    'club_post_media_tags',
    'club_post_comments',
    'club_post_reactions',
    'club_polls',
    'club_poll_options',
    'club_poll_votes',
    'club_chat_channels',
    'club_chat_messages',
    'club_chat_message_media',
    'club_chat_message_reactions',
    'club_chat_pins',
    'club_activities',
    'club_activity_rsvps',
    'club_payment_channels',
    'club_fund_ledger',
    'club_finance_categories',
    'club_finance_ledger_entries',
    'club_finance_transactions',
    'club_dues',
    'club_badges',
    'player_badges',
    'club_trophies',
    'hall_records',
    'member_ranks',
    'club_challenges',
    'club_award_catalog',
    'club_award_grants',
    'club_recognitions',
    'club_leaderboard_periods',
    'club_leaderboard_entries',
    'memory_albums',
    'memory_photos',
    'memory_photo_tags',
    'water_match_participants'
  ];
  v_policy TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY v_soft_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      v_policy := v_tbl || '_platform_admin_select';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_policy, v_tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (deleted_at IS NULL AND public.is_platform_admin_club_bypass())',
        v_policy,
        v_tbl
      );
    END IF;
  END LOOP;

  FOREACH v_tbl IN ARRAY v_std_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      v_policy := v_tbl || '_platform_admin_select';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_policy, v_tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_platform_admin_club_bypass())',
        v_policy,
        v_tbl
      );
    END IF;
  END LOOP;
END $$;

-- 6. Keep strict active member_count from Migration 107 + honor club bypass toggle
CREATE OR REPLACE FUNCTION public.list_recruiting_clubs(p_search text DEFAULT NULL::text)
 RETURNS TABLE(
   id uuid,
   name text,
   slug text,
   logo_url text,
   description text,
   location_label text,
   recruiting_note text,
   require_member_approval boolean,
   member_count bigint,
   my_status text,
   my_role text
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    c.id,
    c.name,
    c.slug,
    c.logo_url,
    c.description,
    c.location_label,
    c.recruiting_note,
    c.require_member_approval,
    (
      SELECT count(*)::bigint
      FROM public.club_members cm_cnt
      WHERE cm_cnt.club_id = c.id
        AND cm_cnt.status = 'active'
    ) AS member_count,
    cm_me.status AS my_status,
    cm_me.role::text AS my_role
  FROM public.clubs c
  LEFT JOIN public.club_members cm_me
    ON cm_me.club_id = c.id
   AND cm_me.user_id = auth.uid()
  WHERE c.deleted_at IS NULL
    AND COALESCE(c.status, 'active') <> 'archived'
    AND (c.is_recruiting = true OR public.is_platform_admin_club_bypass())
    AND (cm_me.status IS NULL OR cm_me.status <> 'blocked')
    AND (
      p_search IS NULL
      OR trim(p_search) = ''
      OR c.name ILIKE '%' || trim(p_search) || '%'
      OR coalesce(c.location_label, '') ILIKE '%' || trim(p_search) || '%'
      OR coalesce(c.recruiting_note, '') ILIKE '%' || trim(p_search) || '%'
    )
  ORDER BY
    CASE WHEN cm_me.status = 'pending' THEN 0 ELSE 1 END,
    member_count DESC,
    c.created_at DESC
  LIMIT 50;
$function$;

GRANT EXECUTE ON FUNCTION public.list_recruiting_clubs(TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
