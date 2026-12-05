-- ============================================================================
-- Migration 106: Direct System-Mode Club Access for Super Admin (Additive-Only)
-- ============================================================================
-- Goals:
-- 1. Re-affirm public.is_platform_admin() checks active non-suspended platform admin.
-- 2. Allow Super Admin to SELECT non-deleted clubs & club module data directly
--    without requiring approval or inserting fake rows into public.club_members.
-- 3. Keep strict club_id RLS isolation for all regular users.
-- 4. Update public.list_recruiting_clubs() so Super Admin sees non-recruiting
--    or approval-gated clubs too, while keeping real member_count untouched.
-- ============================================================================

-- 1. Re-affirm canonical Super Admin helper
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
    WHERE id = auth.uid()
      AND is_platform_admin = true
      AND COALESCE(is_suspended, false) = false
  );
$$;

-- 2. Explicit SELECT policy on public.clubs for Super Admin (non-soft-deleted)
DROP POLICY IF EXISTS "clubs_select_platform_admin" ON public.clubs;
CREATE POLICY "clubs_select_platform_admin"
  ON public.clubs
  FOR SELECT
  TO authenticated
  USING (deleted_at IS NULL AND public.is_platform_admin());

-- 3. Additive SELECT policies across club sub-tables (read-only system view)
--    Does NOT alter is_club_member(), does NOT insert into club_members,
--    and does NOT weaken regular user policies.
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
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (deleted_at IS NULL AND public.is_platform_admin())',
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
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_platform_admin())',
        v_policy,
        v_tbl
      );
    END IF;
  END LOOP;
END $$;

-- 4. Allow Super Admin to list all non-archived clubs in list_recruiting_clubs
--    while keeping member_count strictly limited to real active members.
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
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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
      FROM (
        SELECT cm_cnt.user_id
        FROM public.club_members cm_cnt
        WHERE cm_cnt.club_id = c.id
          AND cm_cnt.status = 'active'
        UNION
        SELECT c.created_by AS user_id
        WHERE c.created_by IS NOT NULL
      ) active_users
    ) AS member_count,
    cm_me.status AS my_status,
    cm_me.role::text AS my_role
  FROM public.clubs c
  LEFT JOIN public.club_members cm_me
    ON cm_me.club_id = c.id
   AND cm_me.user_id = auth.uid()
  WHERE c.deleted_at IS NULL
    AND COALESCE(c.status, 'active') <> 'archived'
    AND (c.is_recruiting = true OR public.is_platform_admin())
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
$$;

NOTIFY pgrst, 'reload schema';
