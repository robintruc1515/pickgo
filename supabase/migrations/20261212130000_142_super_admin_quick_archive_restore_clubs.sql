-- ============================================================================
-- Migration 142: Super Admin Quick Archive Club (Soft Delete) & Restore RPCs
-- ============================================================================
-- 100% additive-only:
--   1. `public.admin_inspect_club_delete_impact(p_club_id)`
--   2. `public.admin_archive_club(p_club_id, p_reason)`
--   3. `public.admin_restore_club(p_club_id, p_reason)`
--   4. `public.admin_list_archived_clubs(p_limit)`
-- All RPCs enforce `public.is_platform_admin()`, never hard-delete clubs,
-- preserve 100% of linked tournaments & finance ledgers, and log strict UUID
-- `entity_id` rows into `public.audit_logs`.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. RPC: admin_inspect_club_delete_impact (Super Admin only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_inspect_club_delete_impact(
  p_club_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club                  RECORD;
  v_active_members_count  INT := 0;
  v_tournaments_count     INT := 0;
  v_posts_count           INT := 0;
  v_finance_entries_count INT := 0;
  v_last_post_at          TIMESTAMPTZ := NULL;
  v_last_activity_event   TIMESTAMPTZ := NULL;
  v_last_tournament_at    TIMESTAMPTZ := NULL;
  v_last_activity_at      TIMESTAMPTZ := NULL;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  IF p_club_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CLUB_ID';
  END IF;

  SELECT
    c.id,
    c.name,
    c.slug,
    c.created_at,
    c.updated_at,
    c.deleted_at
  INTO v_club
  FROM public.clubs c
  WHERE c.id = p_club_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  SELECT COUNT(*)::int
  INTO v_active_members_count
  FROM public.club_members cm
  WHERE cm.club_id = p_club_id
    AND cm.status = 'active';

  SELECT COUNT(*)::int, MAX(GREATEST(t.updated_at, t.created_at))
  INTO v_tournaments_count, v_last_tournament_at
  FROM public.tournaments t
  WHERE t.club_id = p_club_id;

  IF to_regclass('public.club_posts') IS NOT NULL THEN
    SELECT COUNT(*)::int, MAX(GREATEST(cp.updated_at, cp.created_at))
    INTO v_posts_count, v_last_post_at
    FROM public.club_posts cp
    WHERE cp.club_id = p_club_id
      AND cp.deleted_at IS NULL;
  END IF;

  IF to_regclass('public.club_activities') IS NOT NULL THEN
    SELECT MAX(GREATEST(ca.start_at, ca.created_at))
    INTO v_last_activity_event
    FROM public.club_activities ca
    WHERE ca.club_id = p_club_id;
  END IF;

  IF to_regclass('public.club_finance_ledger_entries') IS NOT NULL THEN
    v_finance_entries_count := v_finance_entries_count + COALESCE((
      SELECT COUNT(*)::int FROM public.club_finance_ledger_entries WHERE club_id = p_club_id
    ), 0);
  END IF;
  IF to_regclass('public.club_fund_ledger') IS NOT NULL THEN
    v_finance_entries_count := v_finance_entries_count + COALESCE((
      SELECT COUNT(*)::int FROM public.club_fund_ledger WHERE club_id = p_club_id
    ), 0);
  END IF;
  IF to_regclass('public.club_finance_transactions') IS NOT NULL THEN
    v_finance_entries_count := v_finance_entries_count + COALESCE((
      SELECT COUNT(*)::int FROM public.club_finance_transactions WHERE club_id = p_club_id
    ), 0);
  END IF;
  IF to_regclass('public.club_dues') IS NOT NULL THEN
    v_finance_entries_count := v_finance_entries_count + COALESCE((
      SELECT COUNT(*)::int FROM public.club_dues WHERE club_id = p_club_id
    ), 0);
  END IF;

  v_last_activity_at := GREATEST(
    v_club.updated_at,
    COALESCE(v_last_post_at, v_club.created_at),
    COALESCE(v_last_activity_event, v_club.created_at),
    COALESCE(v_last_tournament_at, v_club.created_at)
  );

  RETURN jsonb_build_object(
    'club_id', v_club.id,
    'club_name', v_club.name,
    'club_slug', v_club.slug,
    'created_at', v_club.created_at,
    'deleted_at', v_club.deleted_at,
    'active_members_count', v_active_members_count,
    'tournaments_count', v_tournaments_count,
    'posts_count', v_posts_count,
    'finance_entries_count', v_finance_entries_count,
    'last_activity_at', v_last_activity_at,
    'is_likely_test_or_abandoned', (
      v_active_members_count <= 1
      AND v_tournaments_count = 0
      AND v_finance_entries_count = 0
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_inspect_club_delete_impact(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_inspect_club_delete_impact(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. RPC: admin_archive_club (Soft Delete / Archive by Super Admin)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_archive_club(
  p_club_id UUID,
  p_reason  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id                UUID := (SELECT auth.uid());
  v_now                     TIMESTAMPTZ := now();
  v_clean_reason            TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_reason, '')), ''), 'Lưu trữ bởi Super Admin');
  v_club                    RECORD;
  v_active_members_count    INT := 0;
  v_tournaments_count       INT := 0;
  v_cancelled_pending_count INT := 0;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  IF p_club_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CLUB_ID';
  END IF;

  SELECT id, name, slug, deleted_at, status
  INTO v_club
  FROM public.clubs
  WHERE id = p_club_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  IF v_club.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'CLUB_ALREADY_ARCHIVED';
  END IF;

  SELECT COUNT(*)::int
  INTO v_active_members_count
  FROM public.club_members
  WHERE club_id = p_club_id
    AND status = 'active';

  SELECT COUNT(*)::int
  INTO v_tournaments_count
  FROM public.tournaments
  WHERE club_id = p_club_id;

  -- Soft-archive club while preserving tournaments, matches, ledgers, and active memberships
  UPDATE public.clubs
  SET
    deleted_at = v_now,
    deleted_by = v_actor_id,
    archived_at = COALESCE(archived_at, v_now),
    status = 'archived',
    invite_link_enabled = false,
    is_recruiting = false,
    updated_at = v_now
  WHERE id = p_club_id;

  -- Cancel pending / invited join requests (does NOT trigger auto-archive because status <> 'active')
  UPDATE public.club_members
  SET
    status = 'rejected',
    updated_at = v_now
  WHERE club_id = p_club_id
    AND status IN ('pending', 'invited');

  GET DIAGNOSTICS v_cancelled_pending_count = ROW_COUNT;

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
    NULL,
    v_actor_id,
    'super_admin_archive_club',
    'club',
    p_club_id,
    jsonb_build_object(
      'club_name', v_club.name,
      'club_slug', v_club.slug,
      'active_members_count', v_active_members_count,
      'tournaments_count', v_tournaments_count,
      'cancelled_pending_requests', v_cancelled_pending_count,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'club_id', p_club_id,
    'club_name', v_club.name,
    'deleted_at', v_now,
    'active_members_count', v_active_members_count,
    'tournaments_count', v_tournaments_count,
    'reason', v_clean_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_archive_club(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_archive_club(UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. RPC: admin_restore_club (Restore archived club by Super Admin)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_restore_club(
  p_club_id UUID,
  p_reason  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id     UUID := (SELECT auth.uid());
  v_now          TIMESTAMPTZ := now();
  v_clean_reason TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_reason, '')), ''), 'Khôi phục bởi Super Admin');
  v_club         RECORD;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  IF p_club_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CLUB_ID';
  END IF;

  SELECT id, name, slug, deleted_at, status
  INTO v_club
  FROM public.clubs
  WHERE id = p_club_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  IF v_club.deleted_at IS NULL AND COALESCE(v_club.status, 'active') <> 'archived' THEN
    RAISE EXCEPTION 'CLUB_NOT_ARCHIVED';
  END IF;

  UPDATE public.clubs
  SET
    deleted_at = NULL,
    deleted_by = NULL,
    archived_at = NULL,
    status = 'active',
    invite_link_enabled = true,
    is_recruiting = true,
    updated_at = v_now
  WHERE id = p_club_id;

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
    NULL,
    v_actor_id,
    'super_admin_restore_club',
    'club',
    p_club_id,
    jsonb_build_object(
      'club_name', v_club.name,
      'club_slug', v_club.slug,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'club_id', p_club_id,
    'club_name', v_club.name,
    'restored_at', v_now,
    'reason', v_clean_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_restore_club(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_restore_club(UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC: admin_list_archived_clubs (Super Admin list with latest reason)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_archived_clubs(
  p_limit INT DEFAULT 50
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit INT := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'name', r.name,
    'slug', r.slug,
    'logo_url', r.logo_url,
    'created_at', r.created_at,
    'deleted_at', r.deleted_at,
    'archived_at', r.archived_at,
    'club_status', r.club_status,
    'owner_name', r.owner_name,
    'owner_email', r.owner_email,
    'active_members_count', r.active_members_count,
    'tournaments_count', r.tournaments_count,
    'last_archive_action', r.last_archive_action,
    'last_archive_reason', r.last_archive_reason,
    'archived_by_name', r.archived_by_name
  )), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      c.id,
      c.name,
      c.slug,
      c.logo_url,
      c.created_at,
      c.deleted_at,
      c.archived_at,
      COALESCE(c.status, 'archived') AS club_status,
      COALESCE(NULLIF(TRIM(op.display_name), ''), NULLIF(TRIM(op.full_name), ''), NULLIF(TRIM(op.name), ''), 'Chủ CLB') AS owner_name,
      au.email AS owner_email,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'active'
      ), 0) AS active_members_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
      ), 0) AS tournaments_count,
      la.action AS last_archive_action,
      COALESCE(la.details->>'reason', CASE WHEN la.action = 'auto_delete_empty_club' THEN '0 thành viên hoạt động' ELSE NULL END) AS last_archive_reason,
      la.actor_name AS archived_by_name
    FROM public.clubs c
    LEFT JOIN public.profiles op ON op.id = c.created_by
    LEFT JOIN auth.users au ON au.id = c.created_by
    LEFT JOIN LATERAL (
      SELECT
        al.action,
        al.details,
        COALESCE(NULLIF(TRIM(ap.display_name), ''), NULLIF(TRIM(ap.full_name), ''), NULLIF(TRIM(ap.name), ''), 'Hệ thống') AS actor_name
      FROM public.audit_logs al
      LEFT JOIN public.profiles ap ON ap.id = al.actor_id
      WHERE al.entity_id = c.id
        AND al.action IN ('super_admin_archive_club', 'auto_delete_empty_club')
      ORDER BY al.created_at DESC
      LIMIT 1
    ) la ON true
    WHERE c.deleted_at IS NOT NULL
       OR COALESCE(c.status, 'active') = 'archived'
    ORDER BY COALESCE(c.deleted_at, c.archived_at, c.updated_at) DESC
    LIMIT v_limit
  ) r;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', jsonb_array_length(v_items)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_archived_clubs(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_archived_clubs(INT) TO authenticated;

NOTIFY pgrst, 'reload schema';
