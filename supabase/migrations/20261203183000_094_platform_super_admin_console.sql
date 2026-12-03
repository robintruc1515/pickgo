-- Migration 094: Platform Super Admin Console (/admin)
-- 100% additive-only. Adds Super Admin flags & suspension fields on profiles,
-- ensures audit_logs.club_id is nullable for platform-level actions,
-- and creates 5 SECURITY DEFINER RPCs guarded by public.is_platform_admin().

-- ============================================================================
-- 1. Schema additions (Additive-only)
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;

ALTER TABLE public.audit_logs
  ALTER COLUMN club_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_platform_admin
  ON public.profiles (id)
  WHERE is_platform_admin = true;

CREATE INDEX IF NOT EXISTS idx_profiles_suspended
  ON public.profiles (suspended_at DESC)
  WHERE is_suspended = true;

-- Backfill existing super_admins (including test@pickgo.vn) into profiles.is_platform_admin
UPDATE public.profiles p
SET is_platform_admin = true
WHERE p.is_platform_admin = false
  AND (
    EXISTS (SELECT 1 FROM public.super_admins sa WHERE sa.user_id = p.id)
    OR EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id AND lower(au.email) = 'test@pickgo.vn')
  );

-- ============================================================================
-- 2. Hard Platform Admin Guard Function
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_platform_admin = true AND is_suspended = false
  );
$$;

REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;

-- ============================================================================
-- 3. RPC 1: Platform Overview Metrics, 7-Day Growth & Recent System Audit Logs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_get_platform_overview()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_totals JSONB;
  v_growth JSONB;
  v_recent_logs JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT jsonb_build_object(
    'total_users', (SELECT COUNT(*)::int FROM public.profiles),
    'new_users_7d', (SELECT COUNT(*)::int FROM public.profiles WHERE created_at >= now() - interval '7 days'),
    'active_users_7d', (SELECT COUNT(*)::int FROM auth.users WHERE last_sign_in_at >= now() - interval '7 days'),
    'suspended_users', (SELECT COUNT(*)::int FROM public.profiles WHERE is_suspended = true),
    'platform_admins', (SELECT COUNT(*)::int FROM public.profiles WHERE is_platform_admin = true AND is_suspended = false),
    'total_clubs', (SELECT COUNT(*)::int FROM public.clubs),
    'pro_clubs', (
      SELECT COUNT(DISTINCT club_id)::int
      FROM public.club_subscriptions
      WHERE plan = 'club_pro' AND status = 'active'
    ),
    'total_tournaments', (SELECT COUNT(*)::int FROM public.tournaments),
    'active_tournaments', (
      SELECT COUNT(*)::int
      FROM public.tournaments
      WHERE status::text IN ('in_progress', 'registration_open', 'active', 'live')
    ),
    'completed_tournaments', (
      SELECT COUNT(*)::int
      FROM public.tournaments
      WHERE status::text = 'completed'
    ),
    'total_matches', (SELECT COUNT(*)::int FROM public.matches),
    'completed_matches', (
      SELECT COUNT(*)::int
      FROM public.matches
      WHERE status::text = 'completed'
    ),
    'total_players', (SELECT COUNT(*)::int FROM public.players),
    'ghost_players', (SELECT COUNT(*)::int FROM public.players WHERE profile_id IS NULL),
    'total_posts', (SELECT COUNT(*)::int FROM public.club_posts),
    'total_messages', (SELECT COUNT(*)::int FROM public.club_chat_messages)
  ) INTO v_totals;

  WITH days AS (
    SELECT generate_series(
      (current_date - interval '6 days')::date,
      current_date,
      interval '1 day'
    )::date AS d
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'date', to_char(days.d, 'YYYY-MM-DD'),
        'label', to_char(days.d, 'DD/MM'),
        'new_users', COALESCE((
          SELECT COUNT(*)::int FROM public.profiles p
          WHERE (p.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = days.d
        ), 0),
        'new_tournaments', COALESCE((
          SELECT COUNT(*)::int FROM public.tournaments t
          WHERE (t.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = days.d
        ), 0),
        'completed_matches', COALESCE((
          SELECT COUNT(*)::int FROM public.matches m
          WHERE m.completed_at IS NOT NULL
            AND (m.completed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = days.d
        ), 0)
      )
      ORDER BY days.d ASC
    ),
    '[]'::jsonb
  ) INTO v_growth
  FROM days;

  SELECT COALESCE(
    jsonb_agg(row_json ORDER BY created_at DESC),
    '[]'::jsonb
  ) INTO v_recent_logs
  FROM (
    SELECT
      al.created_at,
      jsonb_build_object(
        'id', al.id,
        'action', al.action,
        'entity_type', al.entity_type,
        'entity_id', al.entity_id,
        'club_id', al.club_id,
        'actor_id', al.actor_id,
        'actor_name', COALESCE(ap.display_name, ap.full_name, ap.name, 'Hệ thống'),
        'details', al.details,
        'created_at', al.created_at
      ) AS row_json
    FROM public.audit_logs al
    LEFT JOIN public.profiles ap ON ap.id = al.actor_id
    ORDER BY al.created_at DESC
    LIMIT 12
  ) sub;

  RETURN jsonb_build_object(
    'totals', v_totals,
    'growth_7d', v_growth,
    'recent_audit_logs', v_recent_logs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_platform_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_platform_overview() TO authenticated;

-- ============================================================================
-- 4. RPC 2: List Platform Members (with Private Phone, Auth Info & Career Stats)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_list_members(
  p_search TEXT DEFAULT NULL,
  p_status TEXT DEFAULT 'all',
  p_limit INTEGER DEFAULT 30,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_search TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_status TEXT := COALESCE(NULLIF(TRIM(p_status), ''), 'all');
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_total INTEGER := 0;
  v_items JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  WITH base AS (
    SELECT
      p.id,
      COALESCE(NULLIF(TRIM(p.display_name), ''), NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.name), ''), 'Chưa đặt tên') AS display_name,
      p.full_name,
      p.avatar_url,
      p.gender::text AS gender,
      au.email,
      COALESCE(NULLIF(TRIM(ppc.phone_number), ''), NULLIF(TRIM(p.phone), '')) AS phone_number,
      p.is_platform_admin,
      p.is_suspended,
      p.suspended_reason,
      p.suspended_at,
      p.created_at,
      au.last_sign_in_at,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.user_id = p.id AND cm.status = 'active'
      ), 0) AS club_count,
      COALESCE((
        SELECT COUNT(DISTINCT pl.id)::int
        FROM public.players pl
        WHERE pl.profile_id = p.id
      ), 0) AS linked_player_count,
      COALESCE((
        SELECT SUM(vcs.matches_played)::int
        FROM public.players pl
        JOIN public.v_player_career_stats vcs ON vcs.player_id = pl.id
        WHERE pl.profile_id = p.id
      ), 0) AS matches_played,
      COALESCE((
        SELECT SUM(vcs.tournaments_played)::int
        FROM public.players pl
        JOIN public.v_player_career_stats vcs ON vcs.player_id = pl.id
        WHERE pl.profile_id = p.id
      ), 0) AS tournaments_played
    FROM public.profiles p
    LEFT JOIN auth.users au ON au.id = p.id
    LEFT JOIN public.profile_private_contacts ppc ON ppc.user_id = p.id
    WHERE (
      v_status = 'all'
      OR (v_status = 'active' AND p.is_suspended = false)
      OR (v_status = 'suspended' AND p.is_suspended = true)
      OR (v_status = 'admin' AND p.is_platform_admin = true)
    )
    AND (
      v_search IS NULL
      OR p.name ILIKE '%' || v_search || '%'
      OR COALESCE(p.display_name, '') ILIKE '%' || v_search || '%'
      OR COALESCE(p.full_name, '') ILIKE '%' || v_search || '%'
      OR COALESCE(au.email, '') ILIKE '%' || v_search || '%'
      OR COALESCE(ppc.phone_number, p.phone, '') ILIKE '%' || v_search || '%'
    )
  )
  SELECT COUNT(*)::int INTO v_total FROM base;

  WITH base AS (
    SELECT
      p.id,
      COALESCE(NULLIF(TRIM(p.display_name), ''), NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.name), ''), 'Chưa đặt tên') AS display_name,
      p.full_name,
      p.avatar_url,
      p.gender::text AS gender,
      au.email,
      COALESCE(NULLIF(TRIM(ppc.phone_number), ''), NULLIF(TRIM(p.phone), '')) AS phone_number,
      p.is_platform_admin,
      p.is_suspended,
      p.suspended_reason,
      p.suspended_at,
      p.created_at,
      au.last_sign_in_at,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.user_id = p.id AND cm.status = 'active'
      ), 0) AS club_count,
      COALESCE((
        SELECT COUNT(DISTINCT pl.id)::int
        FROM public.players pl
        WHERE pl.profile_id = p.id
      ), 0) AS linked_player_count,
      COALESCE((
        SELECT SUM(vcs.matches_played)::int
        FROM public.players pl
        JOIN public.v_player_career_stats vcs ON vcs.player_id = pl.id
        WHERE pl.profile_id = p.id
      ), 0) AS matches_played,
      COALESCE((
        SELECT SUM(vcs.tournaments_played)::int
        FROM public.players pl
        JOIN public.v_player_career_stats vcs ON vcs.player_id = pl.id
        WHERE pl.profile_id = p.id
      ), 0) AS tournaments_played
    FROM public.profiles p
    LEFT JOIN auth.users au ON au.id = p.id
    LEFT JOIN public.profile_private_contacts ppc ON ppc.user_id = p.id
    WHERE (
      v_status = 'all'
      OR (v_status = 'active' AND p.is_suspended = false)
      OR (v_status = 'suspended' AND p.is_suspended = true)
      OR (v_status = 'admin' AND p.is_platform_admin = true)
    )
    AND (
      v_search IS NULL
      OR p.name ILIKE '%' || v_search || '%'
      OR COALESCE(p.display_name, '') ILIKE '%' || v_search || '%'
      OR COALESCE(p.full_name, '') ILIKE '%' || v_search || '%'
      OR COALESCE(au.email, '') ILIKE '%' || v_search || '%'
      OR COALESCE(ppc.phone_number, p.phone, '') ILIKE '%' || v_search || '%'
    )
    ORDER BY p.is_platform_admin DESC, p.created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(base)), '[]'::jsonb)
  INTO v_items
  FROM base;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_members(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_members(TEXT, TEXT, INTEGER, INTEGER) TO authenticated;

-- ============================================================================
-- 5. RPC 3: Toggle User Suspension (with Audit Log)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_toggle_user_suspension(
  p_target_user_id UUID,
  p_suspend BOOLEAN,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_target RECORD;
  v_clean_reason TEXT := NULLIF(TRIM(COALESCE(p_reason, '')), '');
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_TARGET_USER';
  END IF;

  IF p_target_user_id = v_actor_id THEN
    RAISE EXCEPTION 'CANNOT_SUSPEND_SELF';
  END IF;

  SELECT id, name, display_name, is_platform_admin, is_suspended
  INTO v_target
  FROM public.profiles
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  IF p_suspend AND v_target.is_platform_admin THEN
    RAISE EXCEPTION 'CANNOT_SUSPEND_PLATFORM_ADMIN';
  END IF;

  UPDATE public.profiles
  SET
    is_suspended = p_suspend,
    suspended_reason = CASE WHEN p_suspend THEN COALESCE(v_clean_reason, 'Khóa bởi Super Admin') ELSE NULL END,
    suspended_at = CASE WHEN p_suspend THEN now() ELSE NULL END,
    updated_at = now()
  WHERE id = p_target_user_id;

  INSERT INTO public.audit_logs (
    club_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    NULL,
    v_actor_id,
    CASE WHEN p_suspend THEN 'platform_suspend_user' ELSE 'platform_unsuspend_user' END,
    'profile',
    p_target_user_id,
    jsonb_build_object(
      'target_name', COALESCE(v_target.display_name, v_target.name),
      'is_suspended', p_suspend,
      'reason', CASE WHEN p_suspend THEN COALESCE(v_clean_reason, 'Khóa bởi Super Admin') ELSE NULL END
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_target_user_id,
    'is_suspended', p_suspend,
    'suspended_reason', CASE WHEN p_suspend THEN COALESCE(v_clean_reason, 'Khóa bởi Super Admin') ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_toggle_user_suspension(UUID, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_toggle_user_suspension(UUID, BOOLEAN, TEXT) TO authenticated;

-- ============================================================================
-- 6. RPC 4: Grant / Revoke Platform Super Admin Role (Synced with super_admins)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_set_platform_admin(
  p_target_user_id UUID,
  p_is_admin BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_target RECORD;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_TARGET_USER';
  END IF;

  IF p_target_user_id = v_actor_id AND NOT p_is_admin THEN
    RAISE EXCEPTION 'CANNOT_DEMOTE_SELF';
  END IF;

  SELECT id, name, display_name, is_platform_admin, is_suspended
  INTO v_target
  FROM public.profiles
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  IF p_is_admin AND v_target.is_suspended THEN
    RAISE EXCEPTION 'CANNOT_PROMOTE_SUSPENDED_USER';
  END IF;

  UPDATE public.profiles
  SET
    is_platform_admin = p_is_admin,
    updated_at = now()
  WHERE id = p_target_user_id;

  IF p_is_admin THEN
    INSERT INTO public.super_admins (user_id, role_label)
    VALUES (p_target_user_id, 'super_admin')
    ON CONFLICT (user_id) DO NOTHING;
  ELSE
    DELETE FROM public.super_admins
    WHERE user_id = p_target_user_id;
  END IF;

  INSERT INTO public.audit_logs (
    club_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    NULL,
    v_actor_id,
    CASE WHEN p_is_admin THEN 'platform_grant_admin' ELSE 'platform_revoke_admin' END,
    'profile',
    p_target_user_id,
    jsonb_build_object(
      'target_name', COALESCE(v_target.display_name, v_target.name),
      'is_platform_admin', p_is_admin
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_target_user_id,
    'is_platform_admin', p_is_admin
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_platform_admin(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_platform_admin(UUID, BOOLEAN) TO authenticated;

-- ============================================================================
-- 7. RPC 5: List All Platform Clubs (with Plan, Owner & Activity Counts)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_list_clubs(
  p_search TEXT DEFAULT NULL,
  p_plan TEXT DEFAULT 'all',
  p_limit INTEGER DEFAULT 30,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_search TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_plan TEXT := COALESCE(NULLIF(TRIM(p_plan), ''), 'all');
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_total INTEGER := 0;
  v_items JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  WITH club_rows AS (
    SELECT
      c.id,
      c.name,
      c.slug,
      c.logo_url,
      c.created_at,
      c.created_by,
      COALESCE(NULLIF(TRIM(op.display_name), ''), NULLIF(TRIM(op.full_name), ''), NULLIF(TRIM(op.name), ''), 'Chủ CLB') AS owner_name,
      au.email AS owner_email,
      CASE
        WHEN cs.plan = 'club_pro' AND cs.status = 'active' THEN 'club_pro'
        ELSE 'free'
      END AS plan,
      COALESCE(cs.status, 'active') AS subscription_status,
      cs.expires_at,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'active'
      ), 0) AS member_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'pending'
      ), 0) AS pending_member_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
      ), 0) AS tournament_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
          AND t.status::text IN ('in_progress', 'registration_open', 'active', 'live')
      ), 0) AS active_tournament_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.players pl
        WHERE pl.club_id = c.id AND pl.profile_id IS NULL
      ), 0) AS ghost_player_count
    FROM public.clubs c
    LEFT JOIN public.profiles op ON op.id = c.created_by
    LEFT JOIN auth.users au ON au.id = c.created_by
    LEFT JOIN LATERAL (
      SELECT s.plan, s.status, s.expires_at
      FROM public.club_subscriptions s
      WHERE s.club_id = c.id
      ORDER BY s.created_at DESC
      LIMIT 1
    ) cs ON true
    WHERE (
      v_search IS NULL
      OR c.name ILIKE '%' || v_search || '%'
      OR c.slug ILIKE '%' || v_search || '%'
      OR COALESCE(op.display_name, op.full_name, op.name, '') ILIKE '%' || v_search || '%'
      OR COALESCE(au.email, '') ILIKE '%' || v_search || '%'
    )
  ),
  filtered AS (
    SELECT *
    FROM club_rows
    WHERE v_plan = 'all' OR plan = v_plan
  )
  SELECT COUNT(*)::int INTO v_total FROM filtered;

  WITH club_rows AS (
    SELECT
      c.id,
      c.name,
      c.slug,
      c.logo_url,
      c.created_at,
      c.created_by,
      COALESCE(NULLIF(TRIM(op.display_name), ''), NULLIF(TRIM(op.full_name), ''), NULLIF(TRIM(op.name), ''), 'Chủ CLB') AS owner_name,
      au.email AS owner_email,
      CASE
        WHEN cs.plan = 'club_pro' AND cs.status = 'active' THEN 'club_pro'
        ELSE 'free'
      END AS plan,
      COALESCE(cs.status, 'active') AS subscription_status,
      cs.expires_at,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'active'
      ), 0) AS member_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'pending'
      ), 0) AS pending_member_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
      ), 0) AS tournament_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
          AND t.status::text IN ('in_progress', 'registration_open', 'active', 'live')
      ), 0) AS active_tournament_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.players pl
        WHERE pl.club_id = c.id AND pl.profile_id IS NULL
      ), 0) AS ghost_player_count
    FROM public.clubs c
    LEFT JOIN public.profiles op ON op.id = c.created_by
    LEFT JOIN auth.users au ON au.id = c.created_by
    LEFT JOIN LATERAL (
      SELECT s.plan, s.status, s.expires_at
      FROM public.club_subscriptions s
      WHERE s.club_id = c.id
      ORDER BY s.created_at DESC
      LIMIT 1
    ) cs ON true
    WHERE (
      v_search IS NULL
      OR c.name ILIKE '%' || v_search || '%'
      OR c.slug ILIKE '%' || v_search || '%'
      OR COALESCE(op.display_name, op.full_name, op.name, '') ILIKE '%' || v_search || '%'
      OR COALESCE(au.email, '') ILIKE '%' || v_search || '%'
    )
  ),
  filtered AS (
    SELECT *
    FROM club_rows
    WHERE v_plan = 'all' OR plan = v_plan
    ORDER BY member_count DESC, tournament_count DESC, created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(filtered)), '[]'::jsonb)
  INTO v_items
  FROM filtered;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_clubs(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_clubs(TEXT, TEXT, INTEGER, INTEGER) TO authenticated;
