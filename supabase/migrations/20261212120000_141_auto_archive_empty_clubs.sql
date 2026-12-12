-- ============================================================================
-- Migration 141: Auto-Archive Clubs With Zero Active Members (Safe Soft-Delete)
-- ============================================================================
-- 100% additive-only:
--   1. Ensures soft-delete / archive columns & partial indexes exist on `clubs`
--      and `club_members`.
--   2. Adds `public.auto_archive_club_if_empty(p_club_id, p_reason)` which
--      locks the club row, verifies active_members = 0, soft-archives the club
--      without cascading/deleting any tournaments or financial ledgers, rejects
--      dangling pending/invited requests, and writes a strict UUID `audit_logs`
--      entry (`action = 'auto_delete_empty_club'`).
--   3. Attaches `AFTER UPDATE OF status OR DELETE ON public.club_members` trigger
--      to auto-archive immediately when the last active member leaves/is removed.
--   4. Adds Super Admin RPC `public.cleanup_empty_clubs(p_dry_run)` with a
--      10-minute grace window for newly created clubs (still empty after >10m,
--      or already having left/suspended/blocked exit history).
--   5. Hardens `list_recruiting_clubs`, `get_club_invite_preview`,
--      `admin_list_clubs`, and `admin_get_platform_overview` to exclude
--      archived/deleted/0-member clubs from active club listings.
--   6. Runs one-time cleanup at end of migration and reloads PostgREST schema.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns & Partial Indexes (idempotent)
-- ---------------------------------------------------------------------------
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS invite_link_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_recruiting BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_clubs_active_not_deleted
  ON public.clubs (created_at DESC)
  WHERE deleted_at IS NULL AND status <> 'archived';

CREATE INDEX IF NOT EXISTS idx_club_members_club_active
  ON public.club_members (club_id)
  WHERE status = 'active';

-- ---------------------------------------------------------------------------
-- 2. Atomic Empty-Club Soft-Archive Function (internal / SECURITY DEFINER)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_archive_club_if_empty(
  p_club_id UUID,
  p_reason  TEXT DEFAULT 'zero_active_members'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now                     TIMESTAMPTZ := now();
  v_actor_id                UUID := auth.uid();
  v_club                    RECORD;
  v_active_count            INT := 0;
  v_tournaments_count       INT := 0;
  v_tournament_links_count  INT := 0;
  v_finance_records_count   INT := 0;
  v_cancelled_pending_count INT := 0;
  v_clean_reason            TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_reason, '')), ''), 'zero_active_members');
BEGIN
  IF p_club_id IS NULL THEN
    RETURN jsonb_build_object('archived', false, 'reason', 'null_club_id');
  END IF;

  SELECT
    c.id,
    c.name,
    c.slug,
    c.status,
    c.deleted_at,
    c.created_at
  INTO v_club
  FROM public.clubs c
  WHERE c.id = p_club_id
    AND c.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('archived', false, 'club_id', p_club_id, 'reason', 'already_deleted_or_missing');
  END IF;

  SELECT COUNT(*)::int
  INTO v_active_count
  FROM public.club_members cm
  WHERE cm.club_id = p_club_id
    AND cm.status = 'active';

  IF v_active_count > 0 THEN
    RETURN jsonb_build_object(
      'archived', false,
      'club_id', p_club_id,
      'active_members', v_active_count
    );
  END IF;

  -- Preserve 100% of tournaments and financial ledgers; count only for audit transparency
  SELECT COUNT(*)::int
  INTO v_tournaments_count
  FROM public.tournaments t
  WHERE t.club_id = p_club_id;

  IF to_regclass('public.club_tournament_links') IS NOT NULL THEN
    SELECT COUNT(*)::int
    INTO v_tournament_links_count
    FROM public.club_tournament_links ctl
    WHERE ctl.club_id = p_club_id;
  END IF;

  IF to_regclass('public.club_finance_ledger_entries') IS NOT NULL THEN
    v_finance_records_count := v_finance_records_count + COALESCE((
      SELECT COUNT(*)::int FROM public.club_finance_ledger_entries WHERE club_id = p_club_id
    ), 0);
  END IF;
  IF to_regclass('public.club_fund_ledger') IS NOT NULL THEN
    v_finance_records_count := v_finance_records_count + COALESCE((
      SELECT COUNT(*)::int FROM public.club_fund_ledger WHERE club_id = p_club_id
    ), 0);
  END IF;
  IF to_regclass('public.club_finance_transactions') IS NOT NULL THEN
    v_finance_records_count := v_finance_records_count + COALESCE((
      SELECT COUNT(*)::int FROM public.club_finance_transactions WHERE club_id = p_club_id
    ), 0);
  END IF;
  IF to_regclass('public.club_dues') IS NOT NULL THEN
    v_finance_records_count := v_finance_records_count + COALESCE((
      SELECT COUNT(*)::int FROM public.club_dues WHERE club_id = p_club_id
    ), 0);
  END IF;

  -- Soft-archive the club without touching linked tournaments or ledgers
  UPDATE public.clubs
  SET
    deleted_at = v_now,
    deleted_by = COALESCE(deleted_by, v_actor_id),
    archived_at = COALESCE(archived_at, v_now),
    status = 'archived',
    invite_link_enabled = false,
    is_recruiting = false,
    updated_at = v_now
  WHERE id = p_club_id
    AND deleted_at IS NULL;

  -- Cancel dangling join requests / invitations (does NOT re-trigger auto-archive)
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
    'auto_delete_empty_club',
    'club',
    p_club_id,
    jsonb_build_object(
      'club_name', v_club.name,
      'club_slug', v_club.slug,
      'reason', v_clean_reason,
      'has_tournaments', (v_tournaments_count > 0 OR v_tournament_links_count > 0),
      'tournaments_count', v_tournaments_count,
      'tournament_links_count', v_tournament_links_count,
      'finance_records_count', v_finance_records_count,
      'cancelled_pending_requests', v_cancelled_pending_count,
      'archived_at', v_now
    )
  );

  RETURN jsonb_build_object(
    'archived', true,
    'club_id', p_club_id,
    'name', v_club.name,
    'slug', v_club.slug,
    'tournaments_count', v_tournaments_count,
    'has_tournaments', (v_tournaments_count > 0 OR v_tournament_links_count > 0),
    'finance_records_count', v_finance_records_count,
    'cancelled_pending_requests', v_cancelled_pending_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.auto_archive_club_if_empty(UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Trigger on `public.club_members` When Last Active Member Exits
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_auto_archive_club_on_last_member_exit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (TG_OP = 'DELETE' AND OLD.status = 'active')
     OR (TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status IS DISTINCT FROM 'active') THEN
    PERFORM public.auto_archive_club_if_empty(OLD.club_id, 'last_member_left_or_removed');
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_auto_archive_club_on_last_member_exit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_club_members_auto_archive_empty_club ON public.club_members;
CREATE TRIGGER trg_club_members_auto_archive_empty_club
  AFTER UPDATE OF status OR DELETE ON public.club_members
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_auto_archive_club_on_last_member_exit();

-- ---------------------------------------------------------------------------
-- 4. RPC: Super Admin Batch Cleanup of Empty Clubs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_empty_clubs(
  p_dry_run BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role       TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '');
  v_rec            RECORD;
  v_res            JSONB;
  v_items          JSONB := '[]'::jsonb;
  v_count          INT := 0;
  v_archived_count INT := 0;
BEGIN
  -- Enforce Super Admin when called from client/PostgREST sessions; allow internal migration DO blocks
  IF v_jwt_role IN ('authenticated', 'anon') OR auth.uid() IS NOT NULL THEN
    IF NOT public.is_platform_admin() THEN
      RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
    END IF;
  END IF;

  FOR v_rec IN
    SELECT
      c.id,
      c.name,
      c.slug,
      c.created_at,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
      ), 0) AS tournaments_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_tournament_links ctl
        WHERE ctl.club_id = c.id
      ), 0) AS tournament_links_count
    FROM public.clubs c
    WHERE c.deleted_at IS NULL
      AND COALESCE(c.status, 'active') <> 'archived'
      AND NOT EXISTS (
        SELECT 1
        FROM public.club_members cm
        WHERE cm.club_id = c.id
          AND cm.status = 'active'
      )
      AND (
        c.created_at < now() - interval '10 minutes'
        OR EXISTS (
          SELECT 1
          FROM public.club_members cm2
          WHERE cm2.club_id = c.id
            AND cm2.status IN ('left', 'suspended', 'blocked')
        )
      )
    ORDER BY c.created_at ASC
  LOOP
    v_count := v_count + 1;

    IF COALESCE(p_dry_run, false) THEN
      v_items := v_items || jsonb_build_object(
        'id', v_rec.id,
        'name', v_rec.name,
        'slug', v_rec.slug,
        'created_at', v_rec.created_at,
        'tournaments_count', v_rec.tournaments_count,
        'has_tournaments', (v_rec.tournaments_count > 0 OR v_rec.tournament_links_count > 0),
        'archived', false
      );
    ELSE
      v_res := public.auto_archive_club_if_empty(v_rec.id, 'scheduled_empty_club_cleanup');
      IF COALESCE((v_res->>'archived')::boolean, false) THEN
        v_archived_count := v_archived_count + 1;
      END IF;
      v_items := v_items || jsonb_build_object(
        'id', v_rec.id,
        'name', v_rec.name,
        'slug', v_rec.slug,
        'created_at', v_rec.created_at,
        'tournaments_count', v_rec.tournaments_count,
        'has_tournaments', (v_rec.tournaments_count > 0 OR v_rec.tournament_links_count > 0),
        'archived', COALESCE((v_res->>'archived')::boolean, false)
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'dry_run', COALESCE(p_dry_run, false),
    'count', v_count,
    'archived_count', v_archived_count,
    'clubs', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_empty_clubs(BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cleanup_empty_clubs(BOOLEAN) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Harden Club Query RPCs Against Deleted / Archived / 0-Member Clubs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_recruiting_clubs(
  p_search TEXT DEFAULT NULL
)
RETURNS TABLE (
  id                      UUID,
  name                    TEXT,
  slug                    TEXT,
  logo_url                TEXT,
  description             TEXT,
  location_label          TEXT,
  recruiting_note         TEXT,
  require_member_approval BOOLEAN,
  member_count            BIGINT,
  my_status               TEXT,
  my_role                 TEXT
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
    AND EXISTS (
      SELECT 1
      FROM public.club_members cm_has
      WHERE cm_has.club_id = c.id
        AND cm_has.status = 'active'
    )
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
$$;

CREATE OR REPLACE FUNCTION public.get_club_invite_preview(
  p_invite_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club         RECORD;
  v_member_count INT;
  v_my_status    TEXT;
BEGIN
  SELECT
    id,
    name,
    slug,
    logo_url,
    description,
    invite_link_enabled,
    require_member_approval
  INTO v_club
  FROM public.clubs
  WHERE upper(invite_code) = upper(trim(p_invite_code))
    AND deleted_at IS NULL
    AND COALESCE(status, 'active') <> 'archived'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT count(*)::int
  INTO v_member_count
  FROM public.club_members
  WHERE club_id = v_club.id
    AND status = 'active';

  IF auth.uid() IS NOT NULL THEN
    SELECT status
    INTO v_my_status
    FROM public.club_members
    WHERE club_id = v_club.id
      AND user_id = auth.uid();
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'club', jsonb_build_object(
      'id', v_club.id,
      'name', v_club.name,
      'slug', v_club.slug,
      'logo_url', v_club.logo_url,
      'description', v_club.description,
      'invite_link_enabled', v_club.invite_link_enabled,
      'require_member_approval', v_club.require_member_approval,
      'member_count', v_member_count
    ),
    'my_status', v_my_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_clubs(
  p_search TEXT DEFAULT NULL,
  p_plan   TEXT DEFAULT 'all',
  p_limit  INTEGER DEFAULT 30,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_search         TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_plan           TEXT := COALESCE(NULLIF(TRIM(p_plan), ''), 'all');
  v_limit          INTEGER := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_offset         INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_total          INTEGER := 0;
  v_archived_count INTEGER := 0;
  v_items          JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT COUNT(*)::int
  INTO v_archived_count
  FROM public.clubs c
  WHERE c.deleted_at IS NOT NULL
     OR COALESCE(c.status, 'active') = 'archived';

  WITH club_rows AS (
    SELECT
      c.id,
      c.name,
      c.slug,
      c.logo_url,
      c.created_at,
      c.created_by,
      c.deleted_at,
      c.archived_at,
      COALESCE(c.status, 'active') AS club_status,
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
        WHERE pl.club_id = c.id AND pl.profile_id IS NULL AND pl.is_archived = false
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
      CASE
        WHEN v_plan = 'archived' THEN (c.deleted_at IS NOT NULL OR COALESCE(c.status, 'active') = 'archived')
        ELSE (c.deleted_at IS NULL AND COALESCE(c.status, 'active') <> 'archived')
      END
    )
      AND (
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
    WHERE v_plan IN ('all', 'archived') OR plan = v_plan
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
      c.deleted_at,
      c.archived_at,
      COALESCE(c.status, 'active') AS club_status,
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
        WHERE pl.club_id = c.id AND pl.profile_id IS NULL AND pl.is_archived = false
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
      CASE
        WHEN v_plan = 'archived' THEN (c.deleted_at IS NOT NULL OR COALESCE(c.status, 'active') = 'archived')
        ELSE (c.deleted_at IS NULL AND COALESCE(c.status, 'active') <> 'archived')
      END
    )
      AND (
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
    WHERE v_plan IN ('all', 'archived') OR plan = v_plan
    ORDER BY
      CASE WHEN v_plan = 'archived' THEN COALESCE(deleted_at, archived_at, created_at) END DESC NULLS LAST,
      member_count DESC,
      tournament_count DESC,
      created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(filtered)), '[]'::jsonb)
  INTO v_items
  FROM filtered;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'archived_count', v_archived_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_clubs(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_clubs(TEXT, TEXT, INTEGER, INTEGER) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_get_platform_overview()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_totals      JSONB;
  v_growth      JSONB;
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
    'total_clubs', (SELECT COUNT(*)::int FROM public.clubs WHERE deleted_at IS NULL AND COALESCE(status, 'active') <> 'archived'),
    'archived_clubs', (SELECT COUNT(*)::int FROM public.clubs WHERE deleted_at IS NOT NULL OR COALESCE(status, 'active') = 'archived'),
    'pro_clubs', (
      SELECT COUNT(DISTINCT cs.club_id)::int
      FROM public.club_subscriptions cs
      JOIN public.clubs c ON c.id = cs.club_id
      WHERE cs.plan = 'club_pro'
        AND cs.status = 'active'
        AND c.deleted_at IS NULL
        AND COALESCE(c.status, 'active') <> 'archived'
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
    'ghost_players', (SELECT COUNT(*)::int FROM public.players WHERE profile_id IS NULL AND is_archived = false),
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

-- ---------------------------------------------------------------------------
-- 6. Run One-Time Backlog Cleanup (archives zero-member clubs such as Pick Thách Đấu)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  PERFORM public.cleanup_empty_clubs(false);
END
$$;

NOTIFY pgrst, 'reload schema';
