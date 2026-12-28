-- Migration 209: Venue-Host Staff Management, Role-Based Permissions, Zalo Invite Links & Cashier Shifts
-- 100% additive-only: zero DROP TABLE / DROP FUNCTION / DROP POLICY.
-- Strictly scoped to clubs.club_type = 'venue_host' and gated by has_club_feature(club_id, 'venue_court_management').
-- External venue_staff are NEVER inserted into public.club_members or public.players.

-- ============================================================================
-- 1. NEW TABLES & INDEXES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.venue_staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  staff_role TEXT NOT NULL CHECK (staff_role IN ('venue_manager', 'court_host', 'cashier', 'server')),
  display_title TEXT,
  permissions_override JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  hired_note TEXT,
  added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  deactivated_at TIMESTAMPTZ,
  deactivated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_venue_staff_club_active
  ON public.venue_staff (club_id, status, staff_role);

CREATE INDEX IF NOT EXISTS idx_venue_staff_user_active
  ON public.venue_staff (user_id, status);

CREATE TABLE IF NOT EXISTS public.venue_staff_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  staff_role TEXT NOT NULL CHECK (staff_role IN ('venue_manager', 'court_host', 'cashier', 'server')),
  display_title TEXT,
  permissions_override JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses BETWEEN 1 AND 20),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_venue_staff_invites_club_active
  ON public.venue_staff_invites (club_id, created_at DESC)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.venue_staff_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  staff_id UUID REFERENCES public.venue_staff(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role_snapshot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'verified')),
  clock_in_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  clock_out_at TIMESTAMPTZ,
  opening_cash_vnd NUMERIC(12,0) NOT NULL DEFAULT 0 CHECK (opening_cash_vnd >= 0),
  expected_cash_vnd NUMERIC(12,0),
  counted_cash_vnd NUMERIC(12,0),
  cash_variance_vnd NUMERIC(12,0),
  cash_collected_vnd NUMERIC(12,0) NOT NULL DEFAULT 0,
  bank_transfer_collected_vnd NUMERIC(12,0) NOT NULL DEFAULT 0,
  cash_in_vnd NUMERIC(12,0) NOT NULL DEFAULT 0,
  cash_out_vnd NUMERIC(12,0) NOT NULL DEFAULT 0,
  handover_note TEXT,
  verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  verify_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_venue_staff_single_open_shift
  ON public.venue_staff_shifts (club_id, user_id)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS idx_venue_staff_shifts_club_time
  ON public.venue_staff_shifts (club_id, clock_in_at DESC);

CREATE TABLE IF NOT EXISTS public.venue_shift_cash_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  shift_id UUID NOT NULL REFERENCES public.venue_staff_shifts(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('cash_in', 'cash_out')),
  amount_vnd NUMERIC(12,0) NOT NULL CHECK (amount_vnd > 0),
  category TEXT NOT NULL DEFAULT 'petty_expense'
    CHECK (category IN ('petty_expense', 'change_float', 'owner_drop', 'other')),
  note TEXT NOT NULL,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_venue_shift_cash_movements_shift
  ON public.venue_shift_cash_movements (shift_id, created_at DESC);

-- ============================================================================
-- 2. ADDITIVE COLUMNS ON TRANSACTION & ORDER TABLES
-- ============================================================================

ALTER TABLE public.social_session_entries
  ADD COLUMN IF NOT EXISTS shift_id UUID REFERENCES public.venue_staff_shifts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_social_session_entries_shift_id
  ON public.social_session_entries (shift_id)
  WHERE shift_id IS NOT NULL;

ALTER TABLE public.social_drink_orders
  ADD COLUMN IF NOT EXISTS shift_id UUID REFERENCES public.venue_staff_shifts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS served_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS served_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS paid_recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_social_drink_orders_shift_id
  ON public.social_drink_orders (shift_id)
  WHERE shift_id IS NOT NULL;

DO $$
BEGIN
  IF to_regclass('public.court_bookings') IS NOT NULL THEN
    ALTER TABLE public.court_bookings
      ADD COLUMN IF NOT EXISTS shift_id UUID REFERENCES public.venue_staff_shifts(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS paid_recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;
END;
$$;

-- ============================================================================
-- 3. CENTRAL AUTHORIZATION HELPERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public._is_venue_host_club(p_club_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.clubs c
    WHERE c.id = p_club_id
      AND c.deleted_at IS NULL
      AND c.status <> 'archived'
      AND (c.club_type = 'venue_host' OR c.is_venue_owner = true)
  );
$function$;

CREATE OR REPLACE FUNCTION public._is_club_owner_or_admin(p_club_id uuid, p_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.user_id = p_user_id
      AND cm.status = 'active'
      AND cm.role::text IN ('owner', 'admin')
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_active_venue_staff(p_club_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT (SELECT auth.uid()) IS NOT NULL
    AND public._is_venue_host_club(p_club_id)
    AND EXISTS (
      SELECT 1
      FROM public.venue_staff vs
      WHERE vs.club_id = p_club_id
        AND vs.user_id = (SELECT auth.uid())
        AND vs.status = 'active'
    );
$function$;

CREATE OR REPLACE FUNCTION public._get_active_venue_shift_id(p_club_id uuid, p_user_id uuid DEFAULT auth.uid())
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT s.id
  FROM public.venue_staff_shifts s
  WHERE s.club_id = p_club_id
    AND s.user_id = p_user_id
    AND s.status = 'open'
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public._default_venue_role_permissions(p_staff_role text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT CASE p_staff_role
    WHEN 'venue_manager' THEN ARRAY[
      'manage_courts',
      'manage_social_sessions',
      'manage_checkin',
      'collect_payments',
      'serve_orders',
      'manage_canteen_menu',
      'manage_bookings',
      'view_revenue_reports',
      'manage_staff'
    ]::text[]
    WHEN 'court_host' THEN ARRAY[
      'manage_courts',
      'manage_social_sessions',
      'manage_checkin'
    ]::text[]
    WHEN 'cashier' THEN ARRAY[
      'manage_checkin',
      'collect_payments',
      'serve_orders',
      'manage_bookings'
    ]::text[]
    WHEN 'server' THEN ARRAY[
      'serve_orders'
    ]::text[]
    ELSE ARRAY[]::text[]
  END;
$function$;

CREATE OR REPLACE FUNCTION public.has_venue_permission(p_club_id uuid, p_permission text)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_staff RECORD;
  v_perm TEXT := lower(btrim(COALESCE(p_permission, '')));
  v_override_val JSONB;
BEGIN
  IF v_uid IS NULL OR p_club_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_perm NOT IN (
    'manage_courts',
    'manage_social_sessions',
    'manage_checkin',
    'collect_payments',
    'serve_orders',
    'manage_canteen_menu',
    'manage_bookings',
    'view_revenue_reports',
    'manage_staff'
  ) THEN
    RETURN false;
  END IF;

  IF NOT public._is_venue_host_club(p_club_id) THEN
    RETURN false;
  END IF;

  IF public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid) THEN
    RETURN true;
  END IF;

  SELECT vs.staff_role, vs.permissions_override, vs.status
  INTO v_staff
  FROM public.venue_staff vs
  WHERE vs.club_id = p_club_id
    AND vs.user_id = v_uid
    AND vs.status = 'active'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_staff.permissions_override IS NOT NULL
     AND jsonb_typeof(v_staff.permissions_override) = 'object'
     AND v_staff.permissions_override ? v_perm THEN
    v_override_val := v_staff.permissions_override -> v_perm;
    IF jsonb_typeof(v_override_val) = 'boolean' THEN
      RETURN (v_override_val #>> '{}')::boolean;
    END IF;
  END IF;

  RETURN v_perm = ANY(public._default_venue_role_permissions(v_staff.staff_role));
END;
$function$;

CREATE OR REPLACE FUNCTION public._sanitize_venue_permissions_override(p_override jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $function$
DECLARE
  v_out JSONB := '{}'::jsonb;
  v_k TEXT;
  v_v JSONB;
BEGIN
  IF p_override IS NULL OR jsonb_typeof(p_override) <> 'object' THEN
    RETURN '{}'::jsonb;
  END IF;

  FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_override) LOOP
    IF v_k IN (
      'manage_courts',
      'manage_social_sessions',
      'manage_checkin',
      'collect_payments',
      'serve_orders',
      'manage_canteen_menu',
      'manage_bookings',
      'view_revenue_reports',
      'manage_staff'
    ) AND jsonb_typeof(v_v) = 'boolean' THEN
      v_out := jsonb_set(v_out, ARRAY[v_k], v_v, true);
    END IF;
  END LOOP;

  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_venue_access(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_is_venue_host_club BOOLEAN := false;
  v_is_owner_or_admin BOOLEAN := false;
  v_staff public.venue_staff%ROWTYPE;
  v_has_staff_row BOOLEAN := false;
  v_perms TEXT[] := ARRAY[]::text[];
  v_all_perms TEXT[] := ARRAY[
    'manage_courts',
    'manage_social_sessions',
    'manage_checkin',
    'collect_payments',
    'serve_orders',
    'manage_canteen_menu',
    'manage_bookings',
    'view_revenue_reports',
    'manage_staff'
  ]::text[];
  v_p TEXT;
  v_active_shift JSONB := NULL;
BEGIN
  IF p_club_id IS NULL THEN
    RETURN jsonb_build_object(
      'is_venue_host_club', false,
      'is_venue_staff', false,
      'is_owner_or_admin', false,
      'staff_id', NULL,
      'staff_role', NULL,
      'display_title', NULL,
      'permissions', '[]'::jsonb,
      'permissions_override', '{}'::jsonb,
      'active_shift', NULL
    );
  END IF;

  v_is_venue_host_club := public._is_venue_host_club(p_club_id);

  IF v_uid IS NULL OR NOT v_is_venue_host_club THEN
    RETURN jsonb_build_object(
      'is_venue_host_club', v_is_venue_host_club,
      'is_venue_staff', false,
      'is_owner_or_admin', false,
      'staff_id', NULL,
      'staff_role', NULL,
      'display_title', NULL,
      'permissions', '[]'::jsonb,
      'permissions_override', '{}'::jsonb,
      'active_shift', NULL
    );
  END IF;

  v_is_owner_or_admin := public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid);

  SELECT *
  INTO v_staff
  FROM public.venue_staff vs
  WHERE vs.club_id = p_club_id
    AND vs.user_id = v_uid
    AND vs.status = 'active'
  LIMIT 1;
  v_has_staff_row := FOUND;

  IF v_is_owner_or_admin THEN
    v_perms := v_all_perms;
  ELSIF v_has_staff_row THEN
    FOREACH v_p IN ARRAY v_all_perms LOOP
      IF public.has_venue_permission(p_club_id, v_p) THEN
        v_perms := array_append(v_perms, v_p);
      END IF;
    END LOOP;
  END IF;

  IF v_is_owner_or_admin OR v_has_staff_row THEN
    SELECT jsonb_build_object(
      'id', s.id,
      'status', s.status,
      'role_snapshot', s.role_snapshot,
      'clock_in_at', s.clock_in_at,
      'opening_cash_vnd', s.opening_cash_vnd
    )
    INTO v_active_shift
    FROM public.venue_staff_shifts s
    WHERE s.club_id = p_club_id
      AND s.user_id = v_uid
      AND s.status = 'open'
    LIMIT 1;
  END IF;

  RETURN jsonb_build_object(
    'is_venue_host_club', v_is_venue_host_club,
    'is_venue_staff', v_has_staff_row,
    'is_owner_or_admin', v_is_owner_or_admin,
    'staff_id', CASE WHEN v_has_staff_row THEN v_staff.id ELSE NULL END,
    'staff_role', CASE WHEN v_has_staff_row THEN v_staff.staff_role ELSE NULL END,
    'display_title', CASE WHEN v_has_staff_row THEN v_staff.display_title ELSE NULL END,
    'permissions', to_jsonb(v_perms),
    'permissions_override', CASE WHEN v_has_staff_row THEN v_staff.permissions_override ELSE '{}'::jsonb END,
    'active_shift', v_active_shift
  );
END;
$function$;

-- ============================================================================
-- 4. RLS & TABLE GRANTS
-- ============================================================================

ALTER TABLE public.venue_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.venue_staff_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.venue_staff_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.venue_shift_cash_movements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.venue_staff, public.venue_staff_invites, public.venue_staff_shifts, public.venue_shift_cash_movements FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.venue_staff, public.venue_staff_invites, public.venue_staff_shifts, public.venue_shift_cash_movements FROM authenticated;
GRANT SELECT ON public.venue_staff, public.venue_staff_invites, public.venue_staff_shifts, public.venue_shift_cash_movements TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'venue_staff' AND policyname = 'venue_staff_select_self_or_manager'
  ) THEN
    CREATE POLICY venue_staff_select_self_or_manager
      ON public.venue_staff FOR SELECT TO authenticated
      USING (user_id = (SELECT auth.uid()) OR public.has_venue_permission(club_id, 'manage_staff'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'venue_staff_invites' AND policyname = 'venue_staff_invites_select_manager'
  ) THEN
    CREATE POLICY venue_staff_invites_select_manager
      ON public.venue_staff_invites FOR SELECT TO authenticated
      USING (public.has_venue_permission(club_id, 'manage_staff'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'venue_staff_shifts' AND policyname = 'venue_staff_shifts_select_self_or_manager'
  ) THEN
    CREATE POLICY venue_staff_shifts_select_self_or_manager
      ON public.venue_staff_shifts FOR SELECT TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        OR public.has_venue_permission(club_id, 'view_revenue_reports')
        OR public.has_venue_permission(club_id, 'manage_staff')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'venue_shift_cash_movements' AND policyname = 'venue_shift_cash_movements_select_self_or_manager'
  ) THEN
    CREATE POLICY venue_shift_cash_movements_select_self_or_manager
      ON public.venue_shift_cash_movements FOR SELECT TO authenticated
      USING (
        created_by = (SELECT auth.uid())
        OR EXISTS (
          SELECT 1 FROM public.venue_staff_shifts s
          WHERE s.id = venue_shift_cash_movements.shift_id
            AND s.user_id = (SELECT auth.uid())
        )
        OR public.has_venue_permission(club_id, 'view_revenue_reports')
        OR public.has_venue_permission(club_id, 'manage_staff')
      );
  END IF;

  -- Additive SELECT policies so external venue_staff (not in club_members) can read operational venue tables
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'club_courts' AND policyname = 'club_courts_select_venue_staff'
  ) THEN
    CREATE POLICY club_courts_select_venue_staff
      ON public.club_courts FOR SELECT TO authenticated
      USING (public.is_active_venue_staff(club_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'social_sessions' AND policyname = 'social_sessions_select_venue_staff'
  ) THEN
    CREATE POLICY social_sessions_select_venue_staff
      ON public.social_sessions FOR SELECT TO authenticated
      USING (public.is_active_venue_staff(club_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'social_session_entries' AND policyname = 'social_entries_select_venue_staff'
  ) THEN
    CREATE POLICY social_entries_select_venue_staff
      ON public.social_session_entries FOR SELECT TO authenticated
      USING (public.is_active_venue_staff(club_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'social_court_matches' AND policyname = 'social_matches_select_venue_staff'
  ) THEN
    CREATE POLICY social_matches_select_venue_staff
      ON public.social_court_matches FOR SELECT TO authenticated
      USING (public.is_active_venue_staff(club_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'club_canteen_items' AND policyname = 'club_canteen_items_select_venue_staff'
  ) THEN
    CREATE POLICY club_canteen_items_select_venue_staff
      ON public.club_canteen_items FOR SELECT TO authenticated
      USING (public.is_active_venue_staff(club_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'club_entitlements' AND policyname = 'club_entitlements_select_venue_staff'
  ) THEN
    CREATE POLICY club_entitlements_select_venue_staff
      ON public.club_entitlements FOR SELECT TO authenticated
      USING (public.is_active_venue_staff(club_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'social_drink_orders' AND policyname = 'social_drink_orders_select_venue_staff'
  ) THEN
    CREATE POLICY social_drink_orders_select_venue_staff
      ON public.social_drink_orders FOR SELECT TO authenticated
      USING (
        public.has_venue_permission(club_id, 'serve_orders')
        OR public.has_venue_permission(club_id, 'collect_payments')
        OR public.has_venue_permission(club_id, 'view_revenue_reports')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'social_drink_order_items' AND policyname = 'social_drink_order_items_select_venue_staff'
  ) THEN
    CREATE POLICY social_drink_order_items_select_venue_staff
      ON public.social_drink_order_items FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.social_drink_orders o
          WHERE o.id = social_drink_order_items.order_id
            AND (
              public.has_venue_permission(o.club_id, 'serve_orders')
              OR public.has_venue_permission(o.club_id, 'collect_payments')
              OR public.has_venue_permission(o.club_id, 'view_revenue_reports')
            )
        )
      );
  END IF;
END;
$$;

-- ============================================================================
-- 5. INTERNAL HELPER: ALERT RECIPIENTS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_venue_staff_alert_recipients(p_club_id uuid, p_permission text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_perm TEXT := lower(btrim(COALESCE(p_permission, 'serve_orders')));
  v_on_shift_ids UUID[];
  v_fallback_ids UUID[];
  v_result UUID[];
BEGIN
  IF p_club_id IS NULL OR NOT public._is_venue_host_club(p_club_id) THEN
    RETURN '[]'::jsonb;
  END IF;

  -- Priority 1: Active venue_staff with the permission who are currently on an open shift
  SELECT COALESCE(array_agg(DISTINCT vs.user_id), ARRAY[]::uuid[])
  INTO v_on_shift_ids
  FROM public.venue_staff vs
  JOIN public.venue_staff_shifts sh
    ON sh.club_id = vs.club_id
   AND sh.user_id = vs.user_id
   AND sh.status = 'open'
  WHERE vs.club_id = p_club_id
    AND vs.status = 'active'
    AND (
      CASE
        WHEN vs.permissions_override IS NOT NULL
             AND jsonb_typeof(vs.permissions_override) = 'object'
             AND vs.permissions_override ? v_perm
             AND jsonb_typeof(vs.permissions_override -> v_perm) = 'boolean'
          THEN (vs.permissions_override ->> v_perm)::boolean
        ELSE v_perm = ANY(public._default_venue_role_permissions(vs.staff_role))
      END
    );

  IF array_length(v_on_shift_ids, 1) > 0 THEN
    v_result := v_on_shift_ids;
  ELSE
    -- Priority 2: All active venue_staff with the permission + active club owner/admin
    SELECT COALESCE(array_agg(DISTINCT uid), ARRAY[]::uuid[])
    INTO v_fallback_ids
    FROM (
      SELECT vs.user_id AS uid
      FROM public.venue_staff vs
      WHERE vs.club_id = p_club_id
        AND vs.status = 'active'
        AND (
          CASE
            WHEN vs.permissions_override IS NOT NULL
                 AND jsonb_typeof(vs.permissions_override) = 'object'
                 AND vs.permissions_override ? v_perm
                 AND jsonb_typeof(vs.permissions_override -> v_perm) = 'boolean'
              THEN (vs.permissions_override ->> v_perm)::boolean
            ELSE v_perm = ANY(public._default_venue_role_permissions(vs.staff_role))
          END
        )
      UNION
      SELECT cm.user_id AS uid
      FROM public.club_members cm
      WHERE cm.club_id = p_club_id
        AND cm.status = 'active'
        AND cm.role::text IN ('owner', 'admin')
    ) t;
    v_result := v_fallback_ids;
  END IF;

  RETURN COALESCE(to_jsonb(v_result), '[]'::jsonb);
END;
$function$;

-- ============================================================================
-- 6. NEW STAFF, INVITE, SHIFT & ORDER RPCS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_venue_shift_live_summary(p_shift_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_shift public.venue_staff_shifts%ROWTYPE;
  v_cash_entries NUMERIC(12,0) := 0;
  v_transfer_entries NUMERIC(12,0) := 0;
  v_tx_entries INT := 0;
  v_cash_drinks NUMERIC(12,0) := 0;
  v_transfer_drinks NUMERIC(12,0) := 0;
  v_tx_drinks INT := 0;
  v_cash_bookings NUMERIC(12,0) := 0;
  v_transfer_bookings NUMERIC(12,0) := 0;
  v_tx_bookings INT := 0;
  v_cash_in NUMERIC(12,0) := 0;
  v_cash_out NUMERIC(12,0) := 0;
  v_orders_served INT := 0;
  v_total_cash_collected NUMERIC(12,0) := 0;
  v_total_transfer_collected NUMERIC(12,0) := 0;
  v_expected_cash NUMERIC(12,0) := 0;
  v_movements JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_shift
  FROM public.venue_staff_shifts
  WHERE id = p_shift_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIFT_NOT_FOUND';
  END IF;

  IF v_shift.user_id <> v_uid
     AND NOT public.has_venue_permission(v_shift.club_id, 'view_revenue_reports')
     AND NOT public.has_venue_permission(v_shift.club_id, 'manage_staff') THEN
    RAISE EXCEPTION 'FORBIDDEN_SHIFT_ACCESS';
  END IF;

  -- Social ticket payments linked to shift
  SELECT
    COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'cash'), 0)::numeric(12,0),
    COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'bank_transfer'), 0)::numeric(12,0),
    COUNT(*)::int
  INTO v_cash_entries, v_transfer_entries, v_tx_entries
  FROM public.social_session_entries e
  WHERE e.club_id = v_shift.club_id
    AND e.payment_status = 'paid'
    AND e.checkin_status NOT IN ('cancelled', 'no_show')
    AND (
      e.shift_id = v_shift.id
      OR (
        e.shift_id IS NULL
        AND e.paid_recorded_by = v_shift.user_id
        AND e.paid_at IS NOT NULL
        AND e.paid_at >= v_shift.clock_in_at
        AND e.paid_at <= COALESCE(v_shift.clock_out_at, now())
      )
    );

  -- Drink order payments linked to shift
  SELECT
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'cash'), 0)::numeric(12,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'bank_transfer'), 0)::numeric(12,0),
    COUNT(*)::int
  INTO v_cash_drinks, v_transfer_drinks, v_tx_drinks
  FROM public.social_drink_orders o
  WHERE o.club_id = v_shift.club_id
    AND o.status <> 'cancelled'
    AND o.payment_status = 'paid'
    AND (
      (o.shift_id = v_shift.id AND (o.paid_recorded_by = v_shift.user_id OR o.paid_recorded_by IS NULL))
      OR (
        o.shift_id IS NULL
        AND o.paid_recorded_by = v_shift.user_id
        AND o.paid_at IS NOT NULL
        AND o.paid_at >= v_shift.clock_in_at
        AND o.paid_at <= COALESCE(v_shift.clock_out_at, now())
      )
    );

  -- Orders delivered by this staff during the shift
  SELECT COUNT(*)::int
  INTO v_orders_served
  FROM public.social_drink_orders o
  WHERE o.club_id = v_shift.club_id
    AND o.status = 'delivered'
    AND o.served_by = v_shift.user_id
    AND (
      o.shift_id = v_shift.id
      OR (
        COALESCE(o.served_at, o.delivered_at) >= v_shift.clock_in_at
        AND COALESCE(o.served_at, o.delivered_at) <= COALESCE(v_shift.clock_out_at, now())
      )
    );

  -- Optional court_bookings table (guarded)
  IF to_regclass('public.court_bookings') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT
        COALESCE(SUM(total_amount_vnd) FILTER (WHERE payment_method = 'cash'), 0)::numeric(12,0),
        COALESCE(SUM(total_amount_vnd) FILTER (WHERE payment_method = 'bank_transfer'), 0)::numeric(12,0),
        COUNT(*)::int
      FROM public.court_bookings
      WHERE club_id = $1
        AND payment_status = 'paid'
        AND (
          shift_id = $2
          OR (
            shift_id IS NULL
            AND paid_recorded_by = $3
            AND paid_at IS NOT NULL
            AND paid_at >= $4
            AND paid_at <= COALESCE($5, now())
          )
        )
    $sql$
    INTO v_cash_bookings, v_transfer_bookings, v_tx_bookings
    USING v_shift.club_id, v_shift.id, v_shift.user_id, v_shift.clock_in_at, v_shift.clock_out_at;
  END IF;

  -- Petty cash movements
  SELECT
    COALESCE(SUM(m.amount_vnd) FILTER (WHERE m.direction = 'cash_in'), 0)::numeric(12,0),
    COALESCE(SUM(m.amount_vnd) FILTER (WHERE m.direction = 'cash_out'), 0)::numeric(12,0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'direction', m.direction,
          'amount_vnd', m.amount_vnd,
          'category', m.category,
          'note', m.note,
          'created_by', m.created_by,
          'created_at', m.created_at
        ) ORDER BY m.created_at DESC
      ),
      '[]'::jsonb
    )
  INTO v_cash_in, v_cash_out, v_movements
  FROM public.venue_shift_cash_movements m
  WHERE m.shift_id = v_shift.id;

  v_total_cash_collected := v_cash_entries + v_cash_drinks + v_cash_bookings;
  v_total_transfer_collected := v_transfer_entries + v_transfer_drinks + v_transfer_bookings;
  v_expected_cash := v_shift.opening_cash_vnd + v_total_cash_collected + v_cash_in - v_cash_out;

  RETURN jsonb_build_object(
    'shift_id', v_shift.id,
    'club_id', v_shift.club_id,
    'user_id', v_shift.user_id,
    'role_snapshot', v_shift.role_snapshot,
    'status', v_shift.status,
    'clock_in_at', v_shift.clock_in_at,
    'clock_out_at', v_shift.clock_out_at,
    'opening_cash_vnd', v_shift.opening_cash_vnd,
    'cash_collected_vnd', v_total_cash_collected,
    'bank_transfer_collected_vnd', v_total_transfer_collected,
    'cash_in_vnd', v_cash_in,
    'cash_out_vnd', v_cash_out,
    'expected_cash_vnd', v_expected_cash,
    'counted_cash_vnd', v_shift.counted_cash_vnd,
    'cash_variance_vnd', v_shift.cash_variance_vnd,
    'handover_note', v_shift.handover_note,
    'orders_served_count', v_orders_served,
    'transactions_count', (v_tx_entries + v_tx_drinks + v_tx_bookings),
    'movements', v_movements
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.list_club_venue_staff(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_staff JSONB := '[]'::jsonb;
  v_invites JSONB := '[]'::jsonb;
  v_shifts JSONB := '[]'::jsonb;
  v_pending_verify INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN
    RAISE EXCEPTION 'VENUE_HOST_ONLY';
  END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_staff') THEN
    RAISE EXCEPTION 'FORBIDDEN_MANAGE_STAFF';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', vs.id,
        'club_id', vs.club_id,
        'user_id', vs.user_id,
        'display_name', COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên'),
        'avatar_url', p.avatar_url,
        'staff_role', vs.staff_role,
        'display_title', vs.display_title,
        'permissions_override', vs.permissions_override,
        'status', vs.status,
        'hired_note', vs.hired_note,
        'created_at', vs.created_at,
        'deactivated_at', vs.deactivated_at,
        'active_shift', (
          SELECT jsonb_build_object('id', sh.id, 'clock_in_at', sh.clock_in_at, 'opening_cash_vnd', sh.opening_cash_vnd)
          FROM public.venue_staff_shifts sh
          WHERE sh.club_id = vs.club_id AND sh.user_id = vs.user_id AND sh.status = 'open'
          LIMIT 1
        )
      ) ORDER BY (vs.status = 'active') DESC, vs.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_staff
  FROM public.venue_staff vs
  JOIN public.profiles p ON p.id = vs.user_id
  WHERE vs.club_id = p_club_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', i.id,
        'staff_role', i.staff_role,
        'display_title', i.display_title,
        'permissions_override', i.permissions_override,
        'expires_at', i.expires_at,
        'max_uses', i.max_uses,
        'used_count', i.used_count,
        'revoked_at', i.revoked_at,
        'created_at', i.created_at
      ) ORDER BY i.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_invites
  FROM public.venue_staff_invites i
  WHERE i.club_id = p_club_id
    AND i.revoked_at IS NULL
    AND i.expires_at > now()
    AND i.used_count < i.max_uses;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sh.id,
        'user_id', sh.user_id,
        'staff_name', COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên'),
        'avatar_url', p.avatar_url,
        'role_snapshot', sh.role_snapshot,
        'status', sh.status,
        'clock_in_at', sh.clock_in_at,
        'clock_out_at', sh.clock_out_at,
        'opening_cash_vnd', sh.opening_cash_vnd,
        'expected_cash_vnd', sh.expected_cash_vnd,
        'counted_cash_vnd', sh.counted_cash_vnd,
        'cash_variance_vnd', sh.cash_variance_vnd,
        'cash_collected_vnd', sh.cash_collected_vnd,
        'bank_transfer_collected_vnd', sh.bank_transfer_collected_vnd,
        'cash_in_vnd', sh.cash_in_vnd,
        'cash_out_vnd', sh.cash_out_vnd,
        'handover_note', sh.handover_note,
        'verified_by', sh.verified_by,
        'verified_by_name', (
          SELECT COALESCE(NULLIF(btrim(vp.display_name), ''), NULLIF(btrim(vp.name), ''), 'Quản lý')
          FROM public.profiles vp WHERE vp.id = sh.verified_by
        ),
        'verified_at', sh.verified_at,
        'verify_note', sh.verify_note
      ) ORDER BY CASE sh.status WHEN 'closed' THEN 0 WHEN 'open' THEN 1 ELSE 2 END ASC, sh.clock_in_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_shifts
  FROM (
    SELECT * FROM public.venue_staff_shifts
    WHERE club_id = p_club_id
    ORDER BY clock_in_at DESC
    LIMIT 60
  ) sh
  JOIN public.profiles p ON p.id = sh.user_id;

  SELECT COUNT(*)::int
  INTO v_pending_verify
  FROM public.venue_staff_shifts
  WHERE club_id = p_club_id AND status = 'closed';

  RETURN jsonb_build_object(
    'staff', v_staff,
    'invites', v_invites,
    'shifts', v_shifts,
    'pending_verify_count', v_pending_verify
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_venue_staff(
  p_club_id uuid,
  p_target_user_id uuid,
  p_staff_role text,
  p_display_title text DEFAULT NULL::text,
  p_permissions_override jsonb DEFAULT '{}'::jsonb,
  p_status text DEFAULT 'active'::text,
  p_hired_note text DEFAULT NULL::text,
  p_force_close_open_shift boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_role TEXT := lower(btrim(COALESCE(p_staff_role, '')));
  v_status TEXT := lower(btrim(COALESCE(p_status, 'active')));
  v_override JSONB := public._sanitize_venue_permissions_override(p_permissions_override);
  v_is_top_admin BOOLEAN := false;
  v_existing public.venue_staff%ROWTYPE;
  v_open_shift public.venue_staff_shifts%ROWTYPE;
  v_force_closed_shift_id UUID := NULL;
  v_row public.venue_staff%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN
    RAISE EXCEPTION 'VENUE_HOST_ONLY';
  END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_staff') THEN
    RAISE EXCEPTION 'FORBIDDEN_MANAGE_STAFF';
  END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);

  IF v_role NOT IN ('venue_manager', 'court_host', 'cashier', 'server') THEN
    RAISE EXCEPTION 'INVALID_STAFF_ROLE';
  END IF;
  IF v_status NOT IN ('active', 'inactive') THEN
    RAISE EXCEPTION 'INVALID_STAFF_STATUS';
  END IF;
  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'TARGET_USER_REQUIRED';
  END IF;

  v_is_top_admin := public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid);

  IF NOT v_is_top_admin THEN
    IF public._is_club_owner_or_admin(p_club_id, p_target_user_id) THEN
      RAISE EXCEPTION 'FORBIDDEN_CANNOT_MANAGE_OWNER_OR_ADMIN';
    END IF;
    IF v_role = 'venue_manager' THEN
      RAISE EXCEPTION 'FORBIDDEN_CANNOT_ASSIGN_VENUE_MANAGER';
    END IF;
  END IF;

  SELECT * INTO v_existing
  FROM public.venue_staff
  WHERE club_id = p_club_id AND user_id = p_target_user_id
  FOR UPDATE;

  IF FOUND AND NOT v_is_top_admin AND v_existing.staff_role = 'venue_manager' THEN
    RAISE EXCEPTION 'FORBIDDEN_CANNOT_MANAGE_VENUE_MANAGER';
  END IF;

  IF v_status = 'inactive' THEN
    SELECT * INTO v_open_shift
    FROM public.venue_staff_shifts
    WHERE club_id = p_club_id AND user_id = p_target_user_id AND status = 'open'
    FOR UPDATE;

    IF FOUND THEN
      IF NOT COALESCE(p_force_close_open_shift, false) THEN
        RAISE EXCEPTION 'STAFF_HAS_OPEN_SHIFT';
      END IF;
      v_force_closed_shift_id := v_open_shift.id;
      UPDATE public.venue_staff_shifts
      SET
        status = 'closed',
        clock_out_at = now(),
        handover_note = COALESCE(NULLIF(btrim(handover_note), ''), 'Đóng ca tự động khi tạm khóa nhân viên.'),
        updated_at = now()
      WHERE id = v_open_shift.id;
    END IF;
  END IF;

  INSERT INTO public.venue_staff (
    club_id,
    user_id,
    staff_role,
    display_title,
    permissions_override,
    status,
    hired_note,
    added_by,
    deactivated_at,
    deactivated_by,
    updated_at
  )
  VALUES (
    p_club_id,
    p_target_user_id,
    v_role,
    NULLIF(left(btrim(COALESCE(p_display_title, '')), 80), ''),
    v_override,
    v_status,
    NULLIF(left(btrim(COALESCE(p_hired_note, '')), 300), ''),
    v_uid,
    CASE WHEN v_status = 'inactive' THEN now() ELSE NULL END,
    CASE WHEN v_status = 'inactive' THEN v_uid ELSE NULL END,
    now()
  )
  ON CONFLICT (club_id, user_id) DO UPDATE SET
    staff_role = EXCLUDED.staff_role,
    display_title = EXCLUDED.display_title,
    permissions_override = EXCLUDED.permissions_override,
    status = EXCLUDED.status,
    hired_note = COALESCE(EXCLUDED.hired_note, public.venue_staff.hired_note),
    deactivated_at = CASE WHEN EXCLUDED.status = 'inactive' THEN now() ELSE NULL END,
    deactivated_by = CASE WHEN EXCLUDED.status = 'inactive' THEN v_uid ELSE NULL END,
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    CASE WHEN v_status = 'inactive' THEN 'venue_staff_deactivated' ELSE 'venue_staff_upserted' END,
    'venue_staff',
    v_row.id,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'staff_role', v_row.staff_role,
      'display_title', v_row.display_title,
      'permissions_override', v_row.permissions_override,
      'status', v_row.status,
      'force_closed_shift_id', v_force_closed_shift_id
    )
  );

  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_venue_staff_invite(
  p_club_id uuid,
  p_staff_role text,
  p_display_title text DEFAULT NULL::text,
  p_permissions_override jsonb DEFAULT '{}'::jsonb,
  p_expires_days integer DEFAULT 7,
  p_max_uses integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_role TEXT := lower(btrim(COALESCE(p_staff_role, '')));
  v_override JSONB := public._sanitize_venue_permissions_override(p_permissions_override);
  v_days INT := LEAST(GREATEST(COALESCE(p_expires_days, 7), 1), 30);
  v_max_uses INT := LEAST(GREATEST(COALESCE(p_max_uses, 1), 1), 20);
  v_raw_token TEXT;
  v_token_hash TEXT;
  v_club_slug TEXT;
  v_row public.venue_staff_invites%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN
    RAISE EXCEPTION 'VENUE_HOST_ONLY';
  END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_staff') THEN
    RAISE EXCEPTION 'FORBIDDEN_MANAGE_STAFF';
  END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);

  IF v_role NOT IN ('venue_manager', 'court_host', 'cashier', 'server') THEN
    RAISE EXCEPTION 'INVALID_STAFF_ROLE';
  END IF;

  IF v_role = 'venue_manager'
     AND NOT (public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN_CANNOT_ASSIGN_VENUE_MANAGER';
  END IF;

  SELECT slug INTO v_club_slug FROM public.clubs WHERE id = p_club_id;

  v_raw_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_token_hash := encode(sha256(convert_to(v_raw_token, 'UTF8')), 'hex');

  INSERT INTO public.venue_staff_invites (
    club_id,
    token_hash,
    staff_role,
    display_title,
    permissions_override,
    created_by,
    expires_at,
    max_uses
  )
  VALUES (
    p_club_id,
    v_token_hash,
    v_role,
    NULLIF(left(btrim(COALESCE(p_display_title, '')), 80), ''),
    v_override,
    v_uid,
    now() + make_interval(days => v_days),
    v_max_uses
  )
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    'venue_staff_invite_created',
    'venue_staff_invite',
    v_row.id,
    jsonb_build_object(
      'staff_role', v_row.staff_role,
      'display_title', v_row.display_title,
      'max_uses', v_row.max_uses,
      'expires_at', v_row.expires_at
    )
  );

  RETURN jsonb_build_object(
    'invite_id', v_row.id,
    'raw_token', v_raw_token,
    'staff_role', v_row.staff_role,
    'display_title', v_row.display_title,
    'expires_at', v_row.expires_at,
    'max_uses', v_row.max_uses,
    'club_slug', v_club_slug
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_venue_staff_invite_preview(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_clean TEXT := btrim(COALESCE(p_token, ''));
  v_hash TEXT;
  v_inv public.venue_staff_invites%ROWTYPE;
  v_club RECORD;
  v_valid BOOLEAN := true;
  v_reason TEXT := NULL;
BEGIN
  IF length(v_clean) < 16 THEN
    RETURN jsonb_build_object('found', false, 'valid', false, 'reason', 'INVALID_TOKEN');
  END IF;

  v_hash := encode(sha256(convert_to(v_clean, 'UTF8')), 'hex');

  SELECT * INTO v_inv
  FROM public.venue_staff_invites
  WHERE token_hash = v_hash
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false, 'valid', false, 'reason', 'NOT_FOUND');
  END IF;

  SELECT id, name, slug, logo_url, venue_address, location_label, club_type, is_venue_owner, deleted_at, status
  INTO v_club
  FROM public.clubs
  WHERE id = v_inv.club_id;

  IF NOT FOUND OR v_club.deleted_at IS NOT NULL OR v_club.status = 'archived' THEN
    RETURN jsonb_build_object('found', false, 'valid', false, 'reason', 'CLUB_NOT_FOUND');
  END IF;

  IF v_inv.revoked_at IS NOT NULL THEN
    v_valid := false;
    v_reason := 'REVOKED';
  ELSIF v_inv.expires_at <= now() THEN
    v_valid := false;
    v_reason := 'EXPIRED';
  ELSIF v_inv.used_count >= v_inv.max_uses THEN
    v_valid := false;
    v_reason := 'MAX_USES_REACHED';
  ELSIF NOT (v_club.club_type = 'venue_host' OR v_club.is_venue_owner = true) THEN
    v_valid := false;
    v_reason := 'NOT_VENUE_HOST';
  ELSIF NOT public.has_club_feature(v_club.id, 'venue_court_management') THEN
    v_valid := false;
    v_reason := 'FEATURE_REQUIRES_PRO';
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'valid', v_valid,
    'reason', v_reason,
    'club_id', v_club.id,
    'club_name', v_club.name,
    'club_slug', v_club.slug,
    'club_logo_url', v_club.logo_url,
    'club_address', COALESCE(v_club.venue_address, v_club.location_label),
    'staff_role', v_inv.staff_role,
    'display_title', v_inv.display_title,
    'expires_at', v_inv.expires_at,
    'remaining_uses', GREATEST(0, v_inv.max_uses - v_inv.used_count)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.redeem_venue_staff_invite(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_clean TEXT := btrim(COALESCE(p_token, ''));
  v_hash TEXT;
  v_inv public.venue_staff_invites%ROWTYPE;
  v_club_slug TEXT;
  v_staff public.venue_staff%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  IF length(v_clean) < 16 THEN
    RAISE EXCEPTION 'INVALID_INVITE_TOKEN';
  END IF;

  v_hash := encode(sha256(convert_to(v_clean, 'UTF8')), 'hex');

  SELECT * INTO v_inv
  FROM public.venue_staff_invites
  WHERE token_hash = v_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITE_NOT_FOUND';
  END IF;
  IF v_inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'INVITE_REVOKED';
  END IF;
  IF v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'INVITE_EXPIRED';
  END IF;
  IF v_inv.used_count >= v_inv.max_uses THEN
    RAISE EXCEPTION 'INVITE_MAX_USES_REACHED';
  END IF;
  IF NOT public._is_venue_host_club(v_inv.club_id) THEN
    RAISE EXCEPTION 'VENUE_HOST_ONLY';
  END IF;
  PERFORM public._assert_club_venue_feature(v_inv.club_id);

  -- IMPORTANT: NEVER insert into public.club_members or public.players!
  INSERT INTO public.venue_staff (
    club_id,
    user_id,
    staff_role,
    display_title,
    permissions_override,
    status,
    added_by,
    deactivated_at,
    deactivated_by,
    updated_at
  )
  VALUES (
    v_inv.club_id,
    v_uid,
    v_inv.staff_role,
    v_inv.display_title,
    COALESCE(v_inv.permissions_override, '{}'::jsonb),
    'active',
    v_inv.created_by,
    NULL,
    NULL,
    now()
  )
  ON CONFLICT (club_id, user_id) DO UPDATE SET
    staff_role = EXCLUDED.staff_role,
    display_title = COALESCE(EXCLUDED.display_title, public.venue_staff.display_title),
    permissions_override = EXCLUDED.permissions_override,
    status = 'active',
    deactivated_at = NULL,
    deactivated_by = NULL,
    updated_at = now()
  RETURNING * INTO v_staff;

  UPDATE public.venue_staff_invites
  SET used_count = used_count + 1
  WHERE id = v_inv.id;

  SELECT slug INTO v_club_slug FROM public.clubs WHERE id = v_inv.club_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_inv.club_id,
    v_uid,
    'venue_staff_invite_redeemed',
    'venue_staff',
    v_staff.id,
    jsonb_build_object(
      'invite_id', v_inv.id,
      'staff_role', v_staff.staff_role,
      'display_title', v_staff.display_title
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'club_id', v_inv.club_id,
    'club_slug', v_club_slug,
    'staff_id', v_staff.id,
    'staff_role', v_staff.staff_role,
    'display_title', v_staff.display_title
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.revoke_venue_staff_invite(p_invite_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_inv public.venue_staff_invites%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_inv
  FROM public.venue_staff_invites
  WHERE id = p_invite_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITE_NOT_FOUND';
  END IF;
  IF NOT public.has_venue_permission(v_inv.club_id, 'manage_staff') THEN
    RAISE EXCEPTION 'FORBIDDEN_MANAGE_STAFF';
  END IF;
  PERFORM public._assert_club_venue_feature(v_inv.club_id);

  IF v_inv.staff_role = 'venue_manager'
     AND NOT (public.is_platform_admin() OR public._is_club_owner_or_admin(v_inv.club_id, v_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN_CANNOT_MANAGE_VENUE_MANAGER';
  END IF;

  UPDATE public.venue_staff_invites
  SET revoked_at = COALESCE(revoked_at, now())
  WHERE id = p_invite_id
  RETURNING * INTO v_inv;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_inv.club_id,
    v_uid,
    'venue_staff_invite_revoked',
    'venue_staff_invite',
    v_inv.id,
    jsonb_build_object('staff_role', v_inv.staff_role)
  );

  RETURN jsonb_build_object('ok', true, 'invite_id', v_inv.id, 'revoked_at', v_inv.revoked_at);
END;
$function$;

CREATE OR REPLACE FUNCTION public.clock_in_venue_shift(p_club_id uuid, p_opening_cash_vnd numeric DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_staff public.venue_staff%ROWTYPE;
  v_is_owner_admin BOOLEAN := false;
  v_role_snapshot TEXT;
  v_opening NUMERIC(12,0) := COALESCE(p_opening_cash_vnd, 0);
  v_existing UUID;
  v_shift public.venue_staff_shifts%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN
    RAISE EXCEPTION 'VENUE_HOST_ONLY';
  END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);

  IF v_opening < 0 THEN
    RAISE EXCEPTION 'INVALID_OPENING_CASH';
  END IF;

  v_is_owner_admin := public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid);

  SELECT * INTO v_staff
  FROM public.venue_staff
  WHERE club_id = p_club_id AND user_id = v_uid AND status = 'active'
  LIMIT 1;

  IF NOT FOUND AND NOT v_is_owner_admin THEN
    RAISE EXCEPTION 'FORBIDDEN_VENUE_STAFF_ONLY';
  END IF;

  v_role_snapshot := COALESCE(v_staff.staff_role, 'owner_admin');

  SELECT id INTO v_existing
  FROM public.venue_staff_shifts
  WHERE club_id = p_club_id AND user_id = v_uid AND status = 'open'
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    RAISE EXCEPTION 'ALREADY_IN_OPEN_SHIFT';
  END IF;

  INSERT INTO public.venue_staff_shifts (
    club_id,
    staff_id,
    user_id,
    role_snapshot,
    status,
    clock_in_at,
    opening_cash_vnd
  )
  VALUES (
    p_club_id,
    v_staff.id,
    v_uid,
    v_role_snapshot,
    'open',
    now(),
    v_opening
  )
  RETURNING * INTO v_shift;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    'venue_shift_clocked_in',
    'venue_staff_shift',
    v_shift.id,
    jsonb_build_object('role_snapshot', v_shift.role_snapshot, 'opening_cash_vnd', v_shift.opening_cash_vnd)
  );

  RETURN to_jsonb(v_shift);
END;
$function$;

CREATE OR REPLACE FUNCTION public.add_venue_shift_cash_movement(
  p_shift_id uuid,
  p_direction text,
  p_amount_vnd numeric,
  p_category text DEFAULT 'petty_expense'::text,
  p_note text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_dir TEXT := lower(btrim(COALESCE(p_direction, '')));
  v_cat TEXT := lower(btrim(COALESCE(p_category, 'petty_expense')));
  v_note TEXT := left(btrim(COALESCE(p_note, '')), 250);
  v_shift public.venue_staff_shifts%ROWTYPE;
  v_mov public.venue_shift_cash_movements%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  IF v_dir NOT IN ('cash_in', 'cash_out') THEN
    RAISE EXCEPTION 'INVALID_CASH_MOVEMENT_DIRECTION';
  END IF;
  IF v_cat NOT IN ('petty_expense', 'change_float', 'owner_drop', 'other') THEN
    RAISE EXCEPTION 'INVALID_CASH_MOVEMENT_CATEGORY';
  END IF;
  IF COALESCE(p_amount_vnd, 0) <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;
  IF v_note = '' THEN
    RAISE EXCEPTION 'NOTE_REQUIRED';
  END IF;

  SELECT * INTO v_shift
  FROM public.venue_staff_shifts
  WHERE id = p_shift_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIFT_NOT_FOUND';
  END IF;
  PERFORM public._assert_club_venue_feature(v_shift.club_id);

  IF v_shift.status <> 'open' THEN
    RAISE EXCEPTION 'SHIFT_NOT_OPEN';
  END IF;
  IF v_shift.user_id <> v_uid AND NOT public.has_venue_permission(v_shift.club_id, 'manage_staff') THEN
    RAISE EXCEPTION 'FORBIDDEN_SHIFT_ACCESS';
  END IF;

  INSERT INTO public.venue_shift_cash_movements (
    club_id,
    shift_id,
    direction,
    amount_vnd,
    category,
    note,
    created_by
  )
  VALUES (
    v_shift.club_id,
    v_shift.id,
    v_dir,
    ROUND(p_amount_vnd)::numeric(12,0),
    v_cat,
    v_note,
    v_uid
  )
  RETURNING * INTO v_mov;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_shift.club_id,
    v_uid,
    'venue_shift_cash_movement_added',
    'venue_shift_cash_movement',
    v_mov.id,
    jsonb_build_object(
      'shift_id', v_shift.id,
      'direction', v_mov.direction,
      'amount_vnd', v_mov.amount_vnd,
      'category', v_mov.category,
      'note', v_mov.note
    )
  );

  RETURN to_jsonb(v_mov);
END;
$function$;

CREATE OR REPLACE FUNCTION public.clock_out_venue_shift(
  p_shift_id uuid,
  p_counted_cash_vnd numeric,
  p_handover_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_shift public.venue_staff_shifts%ROWTYPE;
  v_summary JSONB;
  v_cash_collected NUMERIC(12,0);
  v_transfer_collected NUMERIC(12,0);
  v_cash_in NUMERIC(12,0);
  v_cash_out NUMERIC(12,0);
  v_expected NUMERIC(12,0);
  v_counted NUMERIC(12,0) := ROUND(GREATEST(COALESCE(p_counted_cash_vnd, 0), 0))::numeric(12,0);
  v_variance NUMERIC(12,0);
  v_note TEXT := NULLIF(left(btrim(COALESCE(p_handover_note, '')), 400), '');
  v_staff_name TEXT;
  v_club_slug TEXT;
  v_manager_ids UUID[];
  v_mgr_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_shift
  FROM public.venue_staff_shifts
  WHERE id = p_shift_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIFT_NOT_FOUND';
  END IF;
  PERFORM public._assert_club_venue_feature(v_shift.club_id);

  IF v_shift.status <> 'open' THEN
    RAISE EXCEPTION 'SHIFT_ALREADY_CLOSED';
  END IF;
  IF v_shift.user_id <> v_uid AND NOT public.has_venue_permission(v_shift.club_id, 'manage_staff') THEN
    RAISE EXCEPTION 'FORBIDDEN_SHIFT_ACCESS';
  END IF;

  v_summary := public.get_venue_shift_live_summary(v_shift.id);
  v_cash_collected := COALESCE((v_summary ->> 'cash_collected_vnd')::numeric, 0);
  v_transfer_collected := COALESCE((v_summary ->> 'bank_transfer_collected_vnd')::numeric, 0);
  v_cash_in := COALESCE((v_summary ->> 'cash_in_vnd')::numeric, 0);
  v_cash_out := COALESCE((v_summary ->> 'cash_out_vnd')::numeric, 0);
  v_expected := COALESCE((v_summary ->> 'expected_cash_vnd')::numeric, v_shift.opening_cash_vnd);
  v_variance := v_counted - v_expected;

  UPDATE public.venue_staff_shifts
  SET
    status = 'closed',
    clock_out_at = now(),
    expected_cash_vnd = v_expected,
    counted_cash_vnd = v_counted,
    cash_variance_vnd = v_variance,
    cash_collected_vnd = v_cash_collected,
    bank_transfer_collected_vnd = v_transfer_collected,
    cash_in_vnd = v_cash_in,
    cash_out_vnd = v_cash_out,
    handover_note = v_note,
    updated_at = now()
  WHERE id = v_shift.id
  RETURNING * INTO v_shift;

  SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(name), ''), 'Nhân viên')
  INTO v_staff_name
  FROM public.profiles
  WHERE id = v_shift.user_id;

  SELECT slug INTO v_club_slug FROM public.clubs WHERE id = v_shift.club_id;

  SELECT COALESCE(array_agg(DISTINCT uid), ARRAY[]::uuid[])
  INTO v_manager_ids
  FROM (
    SELECT cm.user_id AS uid
    FROM public.club_members cm
    WHERE cm.club_id = v_shift.club_id
      AND cm.status = 'active'
      AND cm.role::text IN ('owner', 'admin')
    UNION
    SELECT vs.user_id AS uid
    FROM public.venue_staff vs
    WHERE vs.club_id = v_shift.club_id
      AND vs.status = 'active'
      AND vs.staff_role = 'venue_manager'
  ) m
  WHERE uid <> v_uid;

  IF array_length(v_manager_ids, 1) > 0 THEN
    FOREACH v_mgr_id IN ARRAY v_manager_ids LOOP
      INSERT INTO public.user_notifications (
        recipient_user_id,
        actor_user_id,
        club_id,
        type,
        category,
        entity_type,
        entity_id,
        title,
        body,
        target_url,
        metadata
      )
      VALUES (
        v_mgr_id,
        v_uid,
        v_shift.club_id,
        'system',
        'club',
        'venue_staff_shift',
        v_shift.id,
        'Bàn giao ca chờ duyệt — ' || COALESCE(v_staff_name, 'Nhân viên'),
        'Thực đếm: ' || trim(to_char(v_counted, 'FM999,999,999')) || 'đ • ' ||
          CASE
            WHEN v_variance = 0 THEN 'Khớp két 0đ'
            WHEN v_variance < 0 THEN 'Thiếu ' || trim(to_char(v_variance, 'FM999,999,999')) || 'đ'
            ELSE 'Thừa +' || trim(to_char(v_variance, 'FM999,999,999')) || 'đ'
          END,
        '/clubs/' || COALESCE(v_club_slug, v_shift.club_id::text),
        jsonb_build_object(
          'shift_id', v_shift.id,
          'cash_variance_vnd', v_variance,
          'counted_cash_vnd', v_counted,
          'expected_cash_vnd', v_expected
        )
      );
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_shift.club_id,
    v_uid,
    'venue_shift_clocked_out',
    'venue_staff_shift',
    v_shift.id,
    jsonb_build_object(
      'opening_cash_vnd', v_shift.opening_cash_vnd,
      'cash_collected_vnd', v_cash_collected,
      'bank_transfer_collected_vnd', v_transfer_collected,
      'cash_in_vnd', v_cash_in,
      'cash_out_vnd', v_cash_out,
      'expected_cash_vnd', v_expected,
      'counted_cash_vnd', v_counted,
      'cash_variance_vnd', v_variance,
      'handover_note', v_note
    )
  );

  RETURN to_jsonb(v_shift) || jsonb_build_object('notify_manager_user_ids', COALESCE(to_jsonb(v_manager_ids), '[]'::jsonb));
END;
$function$;

CREATE OR REPLACE FUNCTION public.verify_venue_shift(p_shift_id uuid, p_verify_note text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_shift public.venue_staff_shifts%ROWTYPE;
  v_note TEXT := NULLIF(left(btrim(COALESCE(p_verify_note, '')), 300), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_shift
  FROM public.venue_staff_shifts
  WHERE id = p_shift_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIFT_NOT_FOUND';
  END IF;
  IF NOT public.has_venue_permission(v_shift.club_id, 'manage_staff') THEN
    RAISE EXCEPTION 'FORBIDDEN_MANAGE_STAFF';
  END IF;
  PERFORM public._assert_club_venue_feature(v_shift.club_id);

  IF v_shift.status <> 'closed' THEN
    RAISE EXCEPTION 'SHIFT_MUST_BE_CLOSED_BEFORE_VERIFY';
  END IF;

  UPDATE public.venue_staff_shifts
  SET
    status = 'verified',
    verified_by = v_uid,
    verified_at = now(),
    verify_note = v_note,
    updated_at = now()
  WHERE id = p_shift_id
  RETURNING * INTO v_shift;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_shift.club_id,
    v_uid,
    'venue_shift_verified',
    'venue_staff_shift',
    v_shift.id,
    jsonb_build_object(
      'counted_cash_vnd', v_shift.counted_cash_vnd,
      'expected_cash_vnd', v_shift.expected_cash_vnd,
      'cash_variance_vnd', v_shift.cash_variance_vnd,
      'verify_note', v_note
    )
  );

  RETURN to_jsonb(v_shift);
END;
$function$;

CREATE OR REPLACE FUNCTION public.toggle_club_canteen_item_availability(p_item_id uuid, p_is_available boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_row public.club_canteen_items%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_row FROM public.club_canteen_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CANTEEN_ITEM_NOT_FOUND';
  END IF;

  IF NOT (
    public.has_venue_permission(v_row.club_id, 'serve_orders')
    OR public.has_venue_permission(v_row.club_id, 'manage_canteen_menu')
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;
  PERFORM public._assert_club_venue_feature(v_row.club_id);

  UPDATE public.club_canteen_items
  SET is_available = COALESCE(p_is_available, NOT is_available), updated_at = now()
  WHERE id = p_item_id
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_row.club_id,
    v_uid,
    'club_canteen_item_availability_toggled',
    'club_canteen_item',
    v_row.id,
    jsonb_build_object('name', v_row.name, 'is_available', v_row.is_available)
  );

  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_venue_walkin_drink_order(
  p_club_id uuid,
  p_items jsonb,
  p_session_id uuid DEFAULT NULL::uuid,
  p_customer_name text DEFAULT 'Khách vãng lai'::text,
  p_court_id uuid DEFAULT NULL::uuid,
  p_delivery_location_label text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text,
  p_payment_mode text DEFAULT 'cash_on_delivery'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_court_id UUID := p_court_id;
  v_delivery_label TEXT;
  v_payment_mode TEXT := COALESCE(NULLIF(p_payment_mode, ''), 'cash_on_delivery');
  v_customer_name TEXT := COALESCE(NULLIF(btrim(COALESCE(p_customer_name, '')), ''), 'Khách vãng lai');
  v_shift_id UUID;
  v_order public.social_drink_orders%ROWTYPE;
  v_elem JSONB;
  v_item_id UUID;
  v_qty INT;
  v_item_row public.club_canteen_items%ROWTYPE;
  v_line_total NUMERIC(12,0);
  v_total_vnd NUMERIC(12,0) := 0;
  v_items_snapshot JSONB := '[]'::jsonb;
  v_staff_ids JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  IF NOT (
    public.has_venue_permission(p_club_id, 'serve_orders')
    OR public.has_venue_permission(p_club_id, 'collect_payments')
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);

  IF v_payment_mode NOT IN ('add_to_tab', 'transfer_now', 'cash_on_delivery') THEN
    v_payment_mode := 'cash_on_delivery';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED';
  END IF;

  IF v_court_id IS NOT NULL THEN
    SELECT name INTO v_delivery_label FROM public.club_courts WHERE id = v_court_id AND club_id = p_club_id;
    IF NOT FOUND THEN v_court_id := NULL; END IF;
  END IF;
  v_delivery_label := COALESCE(
    NULLIF(btrim(COALESCE(v_delivery_label, '')), ''),
    NULLIF(btrim(COALESCE(p_delivery_location_label, '')), ''),
    'Quầy lễ tân'
  );

  v_shift_id := public._get_active_venue_shift_id(p_club_id, v_uid);

  INSERT INTO public.social_drink_orders (
    session_id,
    club_id,
    ordered_by_user_id,
    customer_name,
    court_id,
    delivery_location_label,
    note,
    total_amount_vnd,
    status,
    payment_mode,
    payment_status,
    order_source,
    shift_id
  )
  VALUES (
    p_session_id,
    p_club_id,
    v_uid,
    v_customer_name,
    v_court_id,
    v_delivery_label,
    NULLIF(btrim(COALESCE(p_note, '')), ''),
    0,
    'pending',
    v_payment_mode,
    'unpaid',
    'walk_in',
    v_shift_id
  )
  RETURNING * INTO v_order;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_id := (v_elem->>'item_id')::uuid;
    v_qty := COALESCE((v_elem->>'quantity')::integer, 0);
    IF v_qty < 1 OR v_qty > 20 THEN
      RAISE EXCEPTION 'INVALID_ITEM_QUANTITY';
    END IF;
    SELECT * INTO v_item_row
    FROM public.club_canteen_items
    WHERE id = v_item_id AND club_id = p_club_id AND is_active = true AND is_available = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_UNAVAILABLE';
    END IF;
    v_line_total := v_item_row.price_vnd * v_qty;
    v_total_vnd := v_total_vnd + v_line_total;
    INSERT INTO public.social_drink_order_items (
      order_id, item_id, item_name_snapshot, unit_price_vnd, quantity, line_total_vnd
    ) VALUES (
      v_order.id, v_item_row.id, v_item_row.name, v_item_row.price_vnd, v_qty, v_line_total
    );
    v_items_snapshot := v_items_snapshot || jsonb_build_array(
      jsonb_build_object(
        'item_id', v_item_row.id,
        'item_name_snapshot', v_item_row.name,
        'unit_price_vnd', v_item_row.price_vnd,
        'quantity', v_qty,
        'line_total_vnd', v_line_total
      )
    );
  END LOOP;

  UPDATE public.social_drink_orders
  SET total_amount_vnd = v_total_vnd, updated_at = now()
  WHERE id = v_order.id;

  v_staff_ids := public.get_venue_staff_alert_recipients(p_club_id, 'serve_orders');

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'club_id', p_club_id,
    'session_id', p_session_id,
    'customer_name', v_customer_name,
    'court_id', v_court_id,
    'delivery_location_label', v_delivery_label,
    'total_amount_vnd', v_total_vnd,
    'status', 'pending',
    'order_source', 'walk_in',
    'payment_mode', v_payment_mode,
    'payment_status', 'unpaid',
    'items', v_items_snapshot,
    'staff_notify_user_ids', v_staff_ids
  );
END;
$function$;

-- ============================================================================
-- 7. UPGRADE EXISTING VENUE RPCS (EXACT SAME SIGNATURES, GRANULAR PERMISSIONS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_club_effective_entitlements(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid()); v_ent RECORD; v_plan_code TEXT := 'free'; v_status TEXT := 'active'; v_starts_at TIMESTAMPTZ := now();
  v_expires_at TIMESTAMPTZ := NULL; v_is_trial BOOLEAN := false; v_trial_started_at TIMESTAMPTZ := NULL; v_trial_expired BOOLEAN := false; v_trial_days_remaining INT := 0;
  v_is_expired BOOLEAN := false; v_effective_plan TEXT := 'free'; v_cfg RECORD;
  v_base_features JSONB := '{}'::jsonb; v_base_limits JSONB := '{}'::jsonb; v_base_formats JSONB := '{}'::jsonb;
  v_feature_overrides JSONB := '{}'::jsonb; v_limit_overrides JSONB := '{}'::jsonb; v_format_overrides JSONB := '{}'::jsonb;
  v_final_features JSONB := '{}'::jsonb; v_final_limits JSONB := '{}'::jsonb; v_final_formats JSONB := '{}'::jsonb;
  v_active_tour_count INT := 0; v_k TEXT; v_v JSONB; v_admin_note TEXT := NULL; v_updated_at TIMESTAMPTZ := now();
BEGIN
  IF p_club_id IS NULL THEN RAISE EXCEPTION 'INVALID_CLUB_ID'; END IF;
  IF v_uid IS NOT NULL AND NOT (
    public.is_platform_admin()
    OR public.is_club_member(p_club_id)
    OR public.is_active_venue_staff(p_club_id)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_OR_ADMIN_ONLY';
  END IF;
  SELECT ce.plan_code, ce.status, ce.starts_at, ce.expires_at, ce.is_trial, ce.trial_started_at, ce.feature_overrides, ce.limit_overrides, ce.format_overrides, ce.admin_note, ce.updated_at INTO v_ent FROM public.club_entitlements ce WHERE ce.club_id = p_club_id;
  IF FOUND THEN
    v_plan_code := COALESCE(v_ent.plan_code, 'free'); v_status := COALESCE(v_ent.status, 'active'); v_starts_at := v_ent.starts_at; v_expires_at := v_ent.expires_at;
    v_is_trial := COALESCE(v_ent.is_trial, false); v_trial_started_at := v_ent.trial_started_at;
    v_feature_overrides := COALESCE(v_ent.feature_overrides, '{}'::jsonb); v_limit_overrides := COALESCE(v_ent.limit_overrides, '{}'::jsonb); v_format_overrides := COALESCE(v_ent.format_overrides, '{}'::jsonb);
    v_admin_note := v_ent.admin_note; v_updated_at := COALESCE(v_ent.updated_at, now());
  END IF;
  v_is_expired := (v_plan_code <> 'free' AND (v_status = 'expired' OR (v_expires_at IS NOT NULL AND v_expires_at <= now())));
  v_trial_expired := (v_is_trial AND (v_status = 'expired' OR (v_expires_at IS NOT NULL AND v_expires_at <= now())));
  IF v_is_trial AND v_expires_at IS NOT NULL AND v_expires_at > now() AND v_status IN ('active','trial','grace') THEN
    v_trial_days_remaining := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_expires_at - now())) / 86400.0)::int);
  ELSE v_trial_days_remaining := 0; END IF;
  v_effective_plan := CASE WHEN v_status = 'suspended' OR v_is_expired THEN 'free' ELSE v_plan_code END;
  SELECT display_name, monthly_price_vnd, features, limits, allowed_tournament_formats INTO v_cfg FROM public.club_plan_configs WHERE plan_code = v_effective_plan;
  v_base_features := COALESCE(v_cfg.features, '{}'::jsonb); v_base_limits := COALESCE(v_cfg.limits, '{}'::jsonb); v_base_formats := COALESCE(v_cfg.allowed_tournament_formats, '{}'::jsonb);
  v_final_features := v_base_features; v_final_limits := v_base_limits; v_final_formats := v_base_formats;
  IF v_status IN ('active','trial','grace') AND NOT v_is_expired THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(v_feature_overrides) LOOP IF public._is_valid_club_feature_key(v_k) AND jsonb_typeof(v_v)='boolean' THEN v_final_features := jsonb_set(v_final_features, ARRAY[v_k], v_v, true); END IF; END LOOP;
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(v_limit_overrides) LOOP IF jsonb_typeof(v_v)='number' THEN v_final_limits := jsonb_set(v_final_limits, ARRAY[v_k], v_v, true); END IF; END LOOP;
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(v_format_overrides) LOOP IF public._is_valid_tournament_format_key(v_k) AND jsonb_typeof(v_v)='boolean' THEN v_final_formats := jsonb_set(v_final_formats, ARRAY[v_k], v_v, true); END IF; END LOOP;
  END IF;
  SELECT COUNT(*)::int INTO v_active_tour_count FROM public.tournaments t WHERE t.club_id = p_club_id AND t.status::text NOT IN ('completed','cancelled');
  RETURN jsonb_build_object(
    'club_id', p_club_id, 'plan_code', v_plan_code, 'effective_plan', v_effective_plan, 'display_name', COALESCE(v_cfg.display_name, 'CLB Miễn phí (Free)'),
    'monthly_price_vnd', COALESCE(v_cfg.monthly_price_vnd, 0), 'status', v_status, 'starts_at', v_starts_at, 'expires_at', v_expires_at,
    'is_expired', v_is_expired, 'is_trial', v_is_trial, 'trial_started_at', v_trial_started_at, 'trial_days_remaining', v_trial_days_remaining, 'trial_expired', v_trial_expired,
    'features', v_final_features, 'limits', v_final_limits, 'allowed_tournament_formats', v_final_formats,
    'feature_overrides', v_feature_overrides, 'limit_overrides', v_limit_overrides, 'format_overrides', v_format_overrides,
    'active_tournaments_count', v_active_tour_count, 'admin_note', v_admin_note, 'updated_at', v_updated_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_club_court(p_club_id uuid, p_court_id uuid DEFAULT NULL::uuid, p_court_number integer DEFAULT NULL::integer, p_name text DEFAULT NULL::text, p_surface_type text DEFAULT 'outdoor_covered'::text, p_min_skill_tier integer DEFAULT 1, p_max_skill_tier integer DEFAULT 4, p_hourly_rate numeric DEFAULT 0, p_notes text DEFAULT NULL::text, p_is_active boolean DEFAULT true, p_sort_order integer DEFAULT 0, p_min_rating numeric DEFAULT NULL::numeric, p_max_rating numeric DEFAULT NULL::numeric, p_rating_band_label text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_actor_id UUID := auth.uid(); v_row public.club_courts%ROWTYPE; v_num INTEGER; v_name TEXT; v_min INTEGER := LEAST(GREATEST(COALESCE(p_min_skill_tier, 1), 1), 4); v_max INTEGER := LEAST(GREATEST(COALESCE(p_max_skill_tier, 4), 1), 4); v_min_r NUMERIC(4,2) := p_min_rating; v_max_r NUMERIC(4,2) := p_max_rating; v_band_label TEXT;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_courts') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF v_max < v_min THEN RAISE EXCEPTION 'INVALID_SKILL_TIER_RANGE'; END IF;
  IF v_min_r IS NOT NULL AND (v_min_r < 0 OR v_min_r > 10) THEN RAISE EXCEPTION 'INVALID_RATING_RANGE'; END IF;
  IF v_max_r IS NOT NULL AND (v_max_r < 0 OR v_max_r > 10) THEN RAISE EXCEPTION 'INVALID_RATING_RANGE'; END IF;
  IF v_min_r IS NOT NULL AND v_max_r IS NOT NULL AND v_max_r < v_min_r THEN RAISE EXCEPTION 'INVALID_RATING_RANGE'; END IF;
  IF p_surface_type NOT IN ('indoor', 'outdoor_covered', 'outdoor_open') THEN RAISE EXCEPTION 'INVALID_SURFACE_TYPE'; END IF;
  v_band_label := public._format_court_rating_band_label(v_min_r, v_max_r, p_rating_band_label);
  IF p_court_id IS NOT NULL THEN
    SELECT * INTO v_row FROM public.club_courts WHERE id = p_court_id AND club_id = p_club_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'COURT_NOT_FOUND'; END IF;
    UPDATE public.club_courts SET court_number = COALESCE(p_court_number, court_number), name = COALESCE(NULLIF(btrim(p_name), ''), name), surface_type = COALESCE(p_surface_type, surface_type), min_skill_tier = v_min, max_skill_tier = v_max, hourly_rate = GREATEST(COALESCE(p_hourly_rate, hourly_rate), 0), notes = CASE WHEN p_notes IS NOT NULL THEN NULLIF(btrim(p_notes), '') ELSE notes END, is_active = COALESCE(p_is_active, is_active), sort_order = COALESCE(p_sort_order, sort_order), min_rating = v_min_r, max_rating = v_max_r, rating_band_label = v_band_label, updated_at = now() WHERE id = p_court_id RETURNING * INTO v_row;
  ELSE
    IF p_court_number IS NOT NULL AND p_court_number > 0 THEN v_num := p_court_number; ELSE SELECT COALESCE(MAX(court_number), 0) + 1 INTO v_num FROM public.club_courts WHERE club_id = p_club_id; END IF;
    v_name := COALESCE(NULLIF(btrim(p_name), ''), 'Sân ' || v_num::text);
    INSERT INTO public.club_courts (club_id, court_number, name, surface_type, status, min_skill_tier, max_skill_tier, hourly_rate, notes, is_active, sort_order, min_rating, max_rating, rating_band_label)
    VALUES (p_club_id, v_num, v_name, p_surface_type, 'available', v_min, v_max, GREATEST(COALESCE(p_hourly_rate, 0), 0), NULLIF(btrim(COALESCE(p_notes, '')), ''), COALESCE(p_is_active, true), COALESCE(p_sort_order, v_num), v_min_r, v_max_r, v_band_label)
    ON CONFLICT (club_id, court_number) DO UPDATE SET name = EXCLUDED.name, surface_type = EXCLUDED.surface_type, min_skill_tier = EXCLUDED.min_skill_tier, max_skill_tier = EXCLUDED.max_skill_tier, hourly_rate = EXCLUDED.hourly_rate, notes = EXCLUDED.notes, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, min_rating = EXCLUDED.min_rating, max_rating = EXCLUDED.max_rating, rating_band_label = EXCLUDED.rating_band_label, updated_at = now()
    RETURNING * INTO v_row;
  END IF;
  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details) VALUES (p_club_id, v_actor_id, 'club_court_upserted', 'club_court', v_row.id, jsonb_build_object('court_number', v_row.court_number, 'name', v_row.name, 'min_skill_tier', v_row.min_skill_tier, 'max_skill_tier', v_row.max_skill_tier, 'min_rating', v_row.min_rating, 'max_rating', v_row.max_rating, 'rating_band_label', v_row.rating_band_label, 'status', v_row.status, 'is_active', v_row.is_active));
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.toggle_club_court_status(p_court_id uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_actor_id UUID := auth.uid(); v_row public.club_courts%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_status NOT IN ('available', 'occupied', 'reserved_private', 'maintenance') THEN RAISE EXCEPTION 'INVALID_COURT_STATUS'; END IF;
  SELECT * INTO v_row FROM public.club_courts WHERE id = p_court_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'COURT_NOT_FOUND'; END IF;
  IF NOT public.has_venue_permission(v_row.club_id, 'manage_courts') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(v_row.club_id);
  UPDATE public.club_courts SET status = p_status, updated_at = now() WHERE id = p_court_id RETURNING * INTO v_row;
  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details) VALUES (v_row.club_id, v_actor_id, 'club_court_status_changed', 'club_court', v_row.id, jsonb_build_object('court_number', v_row.court_number, 'status', v_row.status));
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_social_session(p_club_id uuid, p_title text, p_session_date date, p_start_time time without time zone, p_end_time time without time zone, p_max_players integer DEFAULT 24, p_member_fee numeric DEFAULT 50000, p_guest_fee numeric DEFAULT 70000, p_allow_public_dropin boolean DEFAULT true, p_matching_mode text DEFAULT 'tier_courts'::text, p_rotation_rule text DEFAULT 'four_out'::text, p_target_score integer DEFAULT 11, p_active_court_ids uuid[] DEFAULT '{}'::uuid[], p_court_tier_overrides jsonb DEFAULT '{}'::jsonb, p_division_mode text DEFAULT NULL::text, p_rating_system text DEFAULT NULL::text, p_rating_tolerance numeric DEFAULT 0.15, p_rating_max_spread numeric DEFAULT 0.60)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_actor_id UUID := auth.uid(); v_club RECORD; v_slug TEXT; v_div_mode TEXT; v_rating_sys TEXT; v_tol NUMERIC(3,2) := LEAST(GREATEST(COALESCE(p_rating_tolerance, 0.15), 0), 1.0); v_spread NUMERIC(3,2) := LEAST(GREATEST(COALESCE(p_rating_max_spread, 0.60), 0.1), 3.0); v_row public.social_sessions%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_social_sessions') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF btrim(COALESCE(p_title, '')) = '' THEN RAISE EXCEPTION 'TITLE_REQUIRED'; END IF;
  SELECT slug, default_court_division_mode, default_rating_system INTO v_club FROM public.clubs WHERE id = p_club_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLUB_NOT_FOUND'; END IF;
  v_div_mode := COALESCE(NULLIF(lower(btrim(COALESCE(p_division_mode, ''))), ''), v_club.default_court_division_mode, 'paddle_tier');
  IF v_div_mode NOT IN ('paddle_tier', 'rating_scale') THEN v_div_mode := 'paddle_tier'; END IF;
  v_rating_sys := COALESCE(NULLIF(lower(btrim(COALESCE(p_rating_system, ''))), ''), v_club.default_rating_system, 'pvna');
  IF v_rating_sys NOT IN ('pvna', 'dupr', 'custom') THEN v_rating_sys := 'pvna'; END IF;
  v_slug := left(regexp_replace(lower(COALESCE(v_club.slug, 'pickgo')), '[^a-z0-9]+', '-', 'g'), 28) || '-' || to_char(p_session_date, 'MMDD') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  INSERT INTO public.social_sessions (club_id, title, session_date, start_time, end_time, max_players, member_fee, guest_fee, allow_public_dropin, public_slug, matching_mode, rotation_rule, target_score, status, active_court_ids, court_tier_overrides, created_by, division_mode, rating_system, rating_tolerance, rating_max_spread)
  VALUES (p_club_id, btrim(p_title), p_session_date, p_start_time, p_end_time, GREATEST(COALESCE(p_max_players, 24), 4), GREATEST(COALESCE(p_member_fee, 50000), 0), GREATEST(COALESCE(p_guest_fee, 70000), 0), COALESCE(p_allow_public_dropin, true), v_slug, COALESCE(NULLIF(p_matching_mode, ''), 'tier_courts'), COALESCE(NULLIF(p_rotation_rule, ''), 'four_out'), CASE WHEN p_target_score IN (11, 15, 21) THEN p_target_score ELSE 11 END, 'open', COALESCE(p_active_court_ids, '{}'), COALESCE(p_court_tier_overrides, '{}'::jsonb), v_actor_id, v_div_mode, v_rating_sys, v_tol, v_spread)
  RETURNING * INTO v_row;
  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details) VALUES (p_club_id, v_actor_id, 'social_session_created', 'social_session', v_row.id, jsonb_build_object('title', v_row.title, 'session_date', v_row.session_date, 'matching_mode', v_row.matching_mode, 'rotation_rule', v_row.rotation_rule, 'division_mode', v_row.division_mode, 'rating_system', v_row.rating_system, 'public_slug', v_row.public_slug));
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.assign_social_court_match(p_session_id uuid, p_court_id uuid, p_team_a_entry_ids uuid[], p_team_b_entry_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_actor_id UUID := auth.uid(); v_session public.social_sessions%ROWTYPE; v_court public.club_courts%ROWTYPE; v_all_ids UUID[]; v_distinct_count INTEGER; v_playing_count INTEGER; v_active_match_count INTEGER; v_round_number INTEGER; v_match public.social_court_matches%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  IF NOT public.has_venue_permission(v_session.club_id, 'manage_social_sessions') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(v_session.club_id);
  IF array_length(p_team_a_entry_ids, 1) IS DISTINCT FROM 2 OR array_length(p_team_b_entry_ids, 1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'INVALID_TEAM_SIZE_MUST_BE_2V2'; END IF;
  v_all_ids := p_team_a_entry_ids || p_team_b_entry_ids;
  SELECT count(DISTINCT x)::integer INTO v_distinct_count FROM unnest(v_all_ids) AS x;
  IF v_distinct_count <> 4 THEN RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_MATCH'; END IF;
  SELECT * INTO v_court FROM public.club_courts WHERE id = p_court_id AND club_id = v_session.club_id FOR UPDATE;
  IF NOT FOUND OR NOT v_court.is_active THEN RAISE EXCEPTION 'COURT_NOT_AVAILABLE'; END IF;
  IF v_court.status IN ('maintenance', 'reserved_private', 'occupied') THEN RAISE EXCEPTION 'COURT_BUSY_OR_MAINTENANCE'; END IF;
  SELECT count(*)::integer INTO v_active_match_count FROM public.social_court_matches WHERE session_id = p_session_id AND court_id = p_court_id AND status IN ('calling', 'playing');
  IF v_active_match_count > 0 THEN RAISE EXCEPTION 'COURT_HAS_ACTIVE_MATCH'; END IF;
  PERFORM 1 FROM public.social_session_entries WHERE id = ANY(v_all_ids) AND session_id = p_session_id FOR UPDATE;
  SELECT count(*)::integer INTO v_playing_count FROM public.social_session_entries WHERE id = ANY(v_all_ids) AND session_id = p_session_id AND checkin_status = 'playing';
  IF v_playing_count > 0 THEN RAISE EXCEPTION 'PLAYER_ALREADY_PLAYING'; END IF;
  SELECT count(*)::integer INTO v_playing_count FROM public.social_session_entries WHERE id = ANY(v_all_ids) AND session_id = p_session_id;
  IF v_playing_count <> 4 THEN RAISE EXCEPTION 'ENTRY_NOT_IN_SESSION'; END IF;
  SELECT COALESCE(MAX(round_number), 0) + 1 INTO v_round_number FROM public.social_court_matches WHERE session_id = p_session_id;
  INSERT INTO public.social_court_matches (session_id, club_id, court_id, round_number, team_a_entry_ids, team_b_entry_ids, status, started_at, created_by) VALUES (p_session_id, v_session.club_id, p_court_id, v_round_number, p_team_a_entry_ids, p_team_b_entry_ids, 'playing', now(), v_actor_id) RETURNING * INTO v_match;
  UPDATE public.social_session_entries SET checkin_status = 'playing' WHERE id = ANY(v_all_ids) AND session_id = p_session_id;
  UPDATE public.club_courts SET status = 'occupied', updated_at = now() WHERE id = p_court_id;
  IF v_session.status = 'open' THEN UPDATE public.social_sessions SET status = 'in_progress', updated_at = now() WHERE id = p_session_id; END IF;
  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details) VALUES (v_session.club_id, v_actor_id, 'social_court_match_assigned', 'social_court_match', v_match.id, jsonb_build_object('session_id', p_session_id, 'court_id', p_court_id, 'court_name', v_court.name, 'round_number', v_round_number));
  RETURN to_jsonb(v_match);
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_social_court_match(p_match_id uuid, p_score_a integer DEFAULT NULL::integer, p_score_b integer DEFAULT NULL::integer, p_winner_side text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_actor_id UUID := auth.uid(); v_match public.social_court_matches%ROWTYPE; v_session public.social_sessions%ROWTYPE; v_all_ids UUID[]; v_winner TEXT := NULLIF(lower(btrim(COALESCE(p_winner_side, ''))), ''); v_winner_ids UUID[] := '{}'; v_loser_ids UUID[] := '{}'; v_stay_ids UUID[] := '{}';
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_match FROM public.social_court_matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MATCH_NOT_FOUND'; END IF;
  IF NOT public.has_venue_permission(v_match.club_id, 'manage_social_sessions') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(v_match.club_id);
  IF v_match.status IN ('completed', 'cancelled') THEN RETURN to_jsonb(v_match); END IF;
  SELECT * INTO v_session FROM public.social_sessions WHERE id = v_match.session_id;
  IF v_winner IS NULL AND p_score_a IS NOT NULL AND p_score_b IS NOT NULL AND p_score_a <> p_score_b THEN v_winner := CASE WHEN p_score_a > p_score_b THEN 'a' ELSE 'b' END; END IF;
  IF v_winner IS NOT NULL AND v_winner NOT IN ('a', 'b') THEN RAISE EXCEPTION 'INVALID_WINNER_SIDE'; END IF;
  v_all_ids := v_match.team_a_entry_ids || v_match.team_b_entry_ids;
  UPDATE public.social_court_matches SET score_a = p_score_a, score_b = p_score_b, winner_side = v_winner, status = 'completed', ended_at = now() WHERE id = p_match_id RETURNING * INTO v_match;
  IF v_winner = 'a' THEN v_winner_ids := v_match.team_a_entry_ids; v_loser_ids := v_match.team_b_entry_ids; ELSIF v_winner = 'b' THEN v_winner_ids := v_match.team_b_entry_ids; v_loser_ids := v_match.team_a_entry_ids; END IF;
  UPDATE public.social_session_entries SET checkin_status = 'checked_in', games_played = games_played + 1, consecutive_wins = CASE WHEN v_winner IS NOT NULL AND id = ANY(v_winner_ids) THEN consecutive_wins + 1 ELSE 0 END, last_match_ended_at = now(), queue_joined_at = now() WHERE id = ANY(v_all_ids) AND session_id = v_match.session_id;
  UPDATE public.club_courts SET status = 'available', updated_at = now() WHERE id = v_match.court_id;
  IF v_winner IS NOT NULL AND v_session.rotation_rule IN ('winner_stays_cap2', 'winner_split_cap2') THEN SELECT COALESCE(array_agg(id), '{}') INTO v_stay_ids FROM public.social_session_entries WHERE id = ANY(v_winner_ids) AND consecutive_wins < 2; END IF;
  RETURN jsonb_build_object('match', to_jsonb(v_match), 'stay_suggestion_entry_ids', to_jsonb(v_stay_ids), 'rotation_rule', v_session.rotation_rule);
END;
$function$;

CREATE OR REPLACE FUNCTION public.join_or_add_social_entry(p_session_id uuid, p_user_id uuid DEFAULT NULL::uuid, p_player_id uuid DEFAULT NULL::uuid, p_display_name text DEFAULT NULL::text, p_gender text DEFAULT NULL::text, p_is_guest boolean DEFAULT false, p_skill_tier integer DEFAULT NULL::integer, p_auto_checkin boolean DEFAULT false, p_rating_value numeric DEFAULT NULL::numeric, p_rating_source text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_actor_id UUID := auth.uid(); v_session public.social_sessions%ROWTYPE; v_is_host BOOLEAN; v_target_user_id UUID; v_target_player_id UUID := p_player_id; v_name TEXT; v_gender TEXT; v_is_guest BOOLEAN := COALESCE(p_is_guest, false); v_tier INTEGER; v_rating_val NUMERIC(4,2) := p_rating_value; v_rating_src TEXT := COALESCE(NULLIF(lower(btrim(COALESCE(p_rating_source, ''))), ''), 'unset'); v_active_count INTEGER; v_status TEXT; v_fee NUMERIC(12,0); v_existing public.social_session_entries%ROWTYPE; v_row public.social_session_entries%ROWTYPE; v_pl RECORD;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  PERFORM public._assert_club_venue_feature(v_session.club_id);
  IF v_session.status NOT IN ('draft', 'open', 'in_progress') THEN RAISE EXCEPTION 'SESSION_CLOSED'; END IF;
  v_is_host := public.has_venue_permission(v_session.club_id, 'manage_checkin');
  IF v_is_guest THEN IF NOT v_is_host THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF; v_target_user_id := NULL;
  ELSE v_target_user_id := COALESCE(p_user_id, v_actor_id); IF v_target_user_id <> v_actor_id AND NOT v_is_host THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF; IF NOT v_is_host AND NOT public.is_club_member(v_session.club_id) AND NOT v_session.allow_public_dropin THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY'; END IF; END IF;
  IF v_target_user_id IS NOT NULL THEN SELECT * INTO v_existing FROM public.social_session_entries WHERE session_id = p_session_id AND user_id = v_target_user_id AND checkin_status <> 'cancelled' LIMIT 1; IF FOUND THEN RETURN to_jsonb(v_existing); END IF; END IF;
  v_name := NULLIF(btrim(COALESCE(p_display_name, '')), ''); v_gender := NULLIF(lower(btrim(COALESCE(p_gender, ''))), ''); IF v_gender NOT IN ('male', 'female', 'other') THEN v_gender := NULL; END IF;
  IF v_target_user_id IS NOT NULL THEN
    SELECT COALESCE(v_name, NULLIF(btrim(display_name), ''), NULLIF(btrim(full_name), ''), 'Thành viên'), COALESCE(v_gender, CASE WHEN gender::text IN ('male', 'female', 'other') THEN gender::text ELSE NULL END) INTO v_name, v_gender FROM public.profiles WHERE id = v_target_user_id;
    IF v_target_player_id IS NULL THEN SELECT id INTO v_target_player_id FROM public.players WHERE club_id = v_session.club_id AND profile_id = v_target_user_id LIMIT 1; END IF;
    IF NOT public.is_club_member(v_session.club_id) THEN v_is_guest := true; END IF;
  END IF;
  v_name := COALESCE(v_name, 'Khách mới');
  IF p_skill_tier IS NOT NULL AND p_skill_tier BETWEEN 1 AND 4 THEN v_tier := p_skill_tier; ELSE v_tier := public._resolve_player_public_tier_order(v_session.club_id, v_target_user_id, v_target_player_id); END IF;
  IF v_rating_val IS NOT NULL THEN
    IF v_rating_val < 0 OR v_rating_val > 10 THEN RAISE EXCEPTION 'INVALID_RATING_VALUE'; END IF;
    IF v_rating_src NOT IN ('pvna_verified', 'dupr_profile', 'self_declared', 'zalo_poll', 'host_assigned') THEN v_rating_src := CASE WHEN v_is_host THEN 'host_assigned' ELSE 'self_declared' END; END IF;
  ELSIF v_session.division_mode = 'rating_scale' AND (v_target_player_id IS NOT NULL OR v_target_user_id IS NOT NULL) THEN
    SELECT pvna_doubles_rating, pvna_rating, pvna_singles_rating, pvna_verified_at, dupr_rating INTO v_pl FROM public.players WHERE (v_target_player_id IS NOT NULL AND id = v_target_player_id) OR (v_target_user_id IS NOT NULL AND profile_id = v_target_user_id AND club_id = v_session.club_id) ORDER BY (id = v_target_player_id) DESC LIMIT 1;
    IF FOUND THEN
      IF v_session.rating_system = 'pvna' THEN v_rating_val := COALESCE(v_pl.pvna_doubles_rating, v_pl.pvna_rating, v_pl.pvna_singles_rating); IF v_rating_val IS NOT NULL THEN v_rating_src := CASE WHEN v_pl.pvna_verified_at IS NOT NULL THEN 'pvna_verified' ELSE 'self_declared' END; END IF;
      ELSIF v_session.rating_system = 'dupr' THEN v_rating_val := v_pl.dupr_rating; IF v_rating_val IS NOT NULL THEN v_rating_src := 'dupr_profile'; END IF; END IF;
    END IF;
  ELSE v_rating_src := 'unset'; END IF;
  SELECT count(*)::integer INTO v_active_count FROM public.social_session_entries WHERE session_id = p_session_id AND checkin_status NOT IN ('cancelled', 'left', 'waitlist');
  IF v_is_host AND p_auto_checkin THEN v_status := 'checked_in'; ELSIF v_active_count >= v_session.max_players THEN v_status := 'waitlist'; ELSE v_status := 'registered'; END IF;
  v_fee := CASE WHEN v_is_guest THEN v_session.guest_fee ELSE v_session.member_fee END;
  INSERT INTO public.social_session_entries (session_id, club_id, player_id, user_id, display_name, gender, is_guest, skill_tier, rating_value, rating_source, checkin_status, payment_status, fee_amount, checked_in_at, queue_joined_at)
  VALUES (p_session_id, v_session.club_id, v_target_player_id, v_target_user_id, v_name, v_gender, v_is_guest, v_tier, v_rating_val, v_rating_src, v_status, 'unpaid', v_fee, CASE WHEN v_status = 'checked_in' THEN now() ELSE NULL END, now())
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_social_entry_status(p_entry_id uuid, p_checkin_status text DEFAULT NULL::text, p_payment_status text DEFAULT NULL::text, p_skill_tier integer DEFAULT NULL::integer, p_fee_amount numeric DEFAULT NULL::numeric, p_rating_value numeric DEFAULT NULL::numeric, p_rating_source text DEFAULT NULL::text, p_payment_method text DEFAULT NULL::text, p_payment_note text DEFAULT NULL::text, p_apply_to_tab_drinks boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_entry public.social_session_entries%ROWTYPE;
  v_can_checkin BOOLEAN := false;
  v_can_collect BOOLEAN := false;
  v_is_self_cancel BOOLEAN := false;
  v_wants_payment_edit BOOLEAN := false;
  v_wants_checkin_edit BOOLEAN := false;
  v_old_payment TEXT;
  v_norm_method TEXT := NULLIF(lower(btrim(COALESCE(p_payment_method, ''))), '');
  v_norm_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
  v_next_payment TEXT;
  v_tab_drinks_count INTEGER := 0;
  v_active_shift_id UUID := NULL;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_norm_method IS NOT NULL AND v_norm_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN RAISE EXCEPTION 'INVALID_PAYMENT_METHOD'; END IF;
  SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ENTRY_NOT_FOUND'; END IF;

  v_wants_payment_edit := (p_payment_status IS NOT NULL OR p_fee_amount IS NOT NULL OR v_norm_method IS NOT NULL OR p_payment_note IS NOT NULL);
  v_wants_checkin_edit := (p_checkin_status IS NOT NULL OR p_skill_tier IS NOT NULL OR p_rating_value IS NOT NULL OR p_rating_source IS NOT NULL);

  v_is_self_cancel := (
    v_entry.user_id = v_actor_id
    AND p_checkin_status = 'cancelled'
    AND NOT v_wants_payment_edit
    AND p_skill_tier IS NULL AND p_rating_value IS NULL AND p_rating_source IS NULL
  );

  IF NOT v_is_self_cancel THEN
    PERFORM public._assert_club_venue_feature(v_entry.club_id);
  END IF;

  v_can_checkin := public.has_venue_permission(v_entry.club_id, 'manage_checkin');
  v_can_collect := public.has_venue_permission(v_entry.club_id, 'collect_payments');
  v_old_payment := v_entry.payment_status;

  IF v_wants_payment_edit AND NOT v_can_collect THEN
    RAISE EXCEPTION 'FORBIDDEN_COLLECT_PAYMENTS';
  END IF;

  IF v_wants_checkin_edit AND NOT v_can_checkin THEN
    IF v_entry.user_id IS DISTINCT FROM v_actor_id THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
    IF p_skill_tier IS NOT NULL OR p_rating_value IS NOT NULL OR p_rating_source IS NOT NULL THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
    IF p_checkin_status NOT IN ('cancelled', 'resting', 'checked_in') THEN
      RAISE EXCEPTION 'FORBIDDEN_STATUS_TRANSITION';
    END IF;
  END IF;

  IF NOT v_wants_payment_edit AND NOT v_wants_checkin_edit AND NOT (v_can_checkin OR v_can_collect) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  IF p_rating_value IS NOT NULL AND (p_rating_value < 0 OR p_rating_value > 10) THEN
    RAISE EXCEPTION 'INVALID_RATING_VALUE';
  END IF;

  v_next_payment := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_status, ''))), ''), v_entry.payment_status);

  IF v_can_collect AND v_next_payment = 'paid' THEN
    v_active_shift_id := public._get_active_venue_shift_id(v_entry.club_id, v_actor_id);
  END IF;

  UPDATE public.social_session_entries SET
    checkin_status = COALESCE(NULLIF(p_checkin_status, ''), checkin_status),
    payment_status = v_next_payment,
    payment_method = CASE WHEN v_next_payment = 'unpaid' AND v_norm_method IS NULL THEN 'unspecified' WHEN v_norm_method IS NOT NULL THEN v_norm_method ELSE payment_method END,
    payment_note = CASE WHEN v_next_payment = 'unpaid' AND p_payment_note IS NULL THEN NULL WHEN p_payment_note IS NOT NULL THEN v_norm_note ELSE payment_note END,
    paid_at = CASE WHEN v_next_payment = 'paid' THEN COALESCE(paid_at, now()) WHEN v_next_payment = 'unpaid' THEN NULL ELSE paid_at END,
    paid_recorded_by = CASE WHEN v_next_payment = 'paid' THEN COALESCE(paid_recorded_by, v_actor_id) WHEN v_next_payment = 'unpaid' THEN NULL ELSE paid_recorded_by END,
    shift_id = CASE WHEN v_next_payment = 'paid' THEN COALESCE(shift_id, v_active_shift_id) WHEN v_next_payment = 'unpaid' THEN NULL ELSE shift_id END,
    skill_tier = CASE WHEN p_skill_tier BETWEEN 1 AND 4 THEN p_skill_tier ELSE skill_tier END,
    fee_amount = CASE WHEN p_fee_amount IS NOT NULL AND p_fee_amount >= 0 THEN p_fee_amount ELSE fee_amount END,
    rating_value = CASE WHEN p_rating_source = 'unset' THEN NULL WHEN p_rating_value IS NOT NULL THEN p_rating_value ELSE rating_value END,
    rating_source = CASE WHEN p_rating_source = 'unset' THEN 'unset' WHEN p_rating_value IS NOT NULL THEN COALESCE(NULLIF(lower(btrim(p_rating_source)), ''), 'host_assigned') ELSE rating_source END,
    checked_in_at = CASE WHEN p_checkin_status = 'checked_in' AND checked_in_at IS NULL THEN now() ELSE checked_in_at END,
    queue_joined_at = CASE WHEN p_checkin_status = 'checked_in' AND checkin_status IN ('registered', 'resting', 'waitlist') THEN now() ELSE queue_joined_at END
  WHERE id = p_entry_id RETURNING * INTO v_entry;

  IF v_can_collect AND p_payment_status = 'paid' AND COALESCE(p_apply_to_tab_drinks, true) THEN
    WITH updated_drinks AS (
      UPDATE public.social_drink_orders SET
        payment_status = 'paid',
        payment_method = COALESCE(v_norm_method, v_entry.payment_method, 'unspecified'),
        payment_note = CASE WHEN p_payment_note IS NOT NULL THEN v_norm_note ELSE payment_note END,
        paid_at = COALESCE(paid_at, now()),
        paid_recorded_by = COALESCE(paid_recorded_by, v_actor_id),
        shift_id = COALESCE(shift_id, v_active_shift_id),
        served_by = COALESCE(served_by, v_actor_id),
        updated_at = now()
      WHERE entry_id = p_entry_id AND status <> 'cancelled' AND payment_status = 'unpaid' AND payment_mode = 'add_to_tab'
      RETURNING id
    ) SELECT count(*)::integer INTO v_tab_drinks_count FROM updated_drinks;
  END IF;

  IF v_can_collect AND p_payment_status = 'paid' AND (v_old_payment IS DISTINCT FROM 'paid' OR v_tab_drinks_count > 0) THEN
    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      v_entry.club_id,
      v_actor_id,
      'social_entry_payment_confirmed',
      'social_session_entry',
      v_entry.id,
      jsonb_build_object(
        'session_id', v_entry.session_id,
        'display_name', v_entry.display_name,
        'fee_amount', v_entry.fee_amount,
        'is_guest', v_entry.is_guest,
        'payment_method', v_entry.payment_method,
        'payment_note', v_entry.payment_note,
        'shift_id', v_entry.shift_id,
        'tab_drinks_settled_count', v_tab_drinks_count
      )
    );
  END IF;

  RETURN to_jsonb(v_entry) || jsonb_build_object('tab_drinks_settled_count', v_tab_drinks_count);
END;
$function$;

CREATE OR REPLACE FUNCTION public.settle_social_entry_combined_bill(p_entry_id uuid, p_mark_entry_paid boolean DEFAULT true, p_mark_drinks_paid boolean DEFAULT true, p_payment_method text DEFAULT 'unspecified'::text, p_payment_note text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_entry public.social_session_entries%ROWTYPE;
  v_fee_settled NUMERIC(12,0) := 0;
  v_drinks_count INTEGER := 0;
  v_drinks_settled NUMERIC(12,0) := 0;
  v_norm_method TEXT := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_method, ''))), ''), 'unspecified');
  v_norm_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
  v_active_shift_id UUID := NULL;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_norm_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN RAISE EXCEPTION 'INVALID_PAYMENT_METHOD'; END IF;
  SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ENTRY_NOT_FOUND'; END IF;
  IF NOT public.has_venue_permission(v_entry.club_id, 'collect_payments') THEN RAISE EXCEPTION 'FORBIDDEN_COLLECT_PAYMENTS'; END IF;
  PERFORM public._assert_club_venue_feature(v_entry.club_id);

  v_active_shift_id := public._get_active_venue_shift_id(v_entry.club_id, v_actor_id);

  IF COALESCE(p_mark_entry_paid, true) AND v_entry.payment_status IN ('unpaid', 'pending_review') THEN
    v_fee_settled := v_entry.fee_amount;
    UPDATE public.social_session_entries
    SET
      payment_status = 'paid',
      payment_method = v_norm_method,
      payment_note = COALESCE(v_norm_note, payment_note),
      paid_at = COALESCE(paid_at, now()),
      paid_recorded_by = COALESCE(paid_recorded_by, v_actor_id),
      shift_id = COALESCE(shift_id, v_active_shift_id)
    WHERE id = p_entry_id;
  END IF;

  IF COALESCE(p_mark_drinks_paid, true) THEN
    SELECT count(*)::integer, COALESCE(SUM(total_amount_vnd), 0)
    INTO v_drinks_count, v_drinks_settled
    FROM public.social_drink_orders
    WHERE entry_id = p_entry_id AND status <> 'cancelled' AND payment_status = 'unpaid';
    IF v_drinks_count > 0 THEN
      UPDATE public.social_drink_orders
      SET
        payment_status = 'paid',
        payment_method = v_norm_method,
        payment_note = COALESCE(v_norm_note, payment_note),
        paid_at = COALESCE(paid_at, now()),
        paid_recorded_by = COALESCE(paid_recorded_by, v_actor_id),
        shift_id = COALESCE(shift_id, v_active_shift_id),
        served_by = COALESCE(served_by, v_actor_id),
        updated_at = now()
      WHERE entry_id = p_entry_id AND status <> 'cancelled' AND payment_status = 'unpaid';
    END IF;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_entry.club_id,
    v_actor_id,
    'social_combined_bill_settled',
    'social_session_entry',
    p_entry_id,
    jsonb_build_object(
      'session_id', v_entry.session_id,
      'display_name', v_entry.display_name,
      'session_fee_settled', v_fee_settled,
      'drinks_orders_settled_count', v_drinks_count,
      'drinks_amount_settled', v_drinks_settled,
      'total_settled_vnd', v_fee_settled + v_drinks_settled,
      'payment_method', v_norm_method,
      'payment_note', v_norm_note,
      'shift_id', v_active_shift_id
    )
  );

  RETURN jsonb_build_object(
    'entry_id', p_entry_id,
    'session_fee_settled', v_fee_settled,
    'drinks_orders_settled_count', v_drinks_count,
    'drinks_amount_settled', v_drinks_settled,
    'total_settled_vnd', v_fee_settled + v_drinks_settled,
    'payment_method', v_norm_method,
    'payment_note', v_norm_note
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_social_drink_order(p_session_id uuid, p_items jsonb, p_entry_id uuid DEFAULT NULL::uuid, p_customer_name text DEFAULT NULL::text, p_court_id uuid DEFAULT NULL::uuid, p_delivery_location_label text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_payment_mode text DEFAULT 'add_to_tab'::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_uid UUID := auth.uid(); v_session public.social_sessions%ROWTYPE; v_is_host BOOLEAN := false; v_entry public.social_session_entries%ROWTYPE; v_entry_id UUID := NULL; v_customer_name TEXT; v_court_id UUID := p_court_id; v_delivery_label TEXT; v_payment_mode TEXT := COALESCE(NULLIF(p_payment_mode, ''), 'add_to_tab'); v_order_count INTEGER := 0; v_total_vnd NUMERIC(12,0) := 0; v_order public.social_drink_orders%ROWTYPE; v_elem JSONB; v_item_id UUID; v_qty INTEGER; v_item_row public.club_canteen_items%ROWTYPE; v_line_total NUMERIC(12,0); v_items_snapshot JSONB := '[]'::jsonb; v_staff_ids JSONB := '[]'::jsonb; v_shift_id UUID := NULL;
BEGIN
  IF v_payment_mode NOT IN ('add_to_tab', 'transfer_now', 'cash_on_delivery') THEN v_payment_mode := 'add_to_tab'; END IF;
  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  PERFORM public._assert_club_venue_feature(v_session.club_id);
  IF v_session.status NOT IN ('open', 'in_progress') THEN RAISE EXCEPTION 'SESSION_CLOSED'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED'; END IF;
  IF v_uid IS NOT NULL THEN
    v_is_host := public.has_venue_permission(v_session.club_id, 'serve_orders')
      OR public.has_venue_permission(v_session.club_id, 'collect_payments');
    IF v_is_host THEN
      v_shift_id := public._get_active_venue_shift_id(v_session.club_id, v_uid);
    END IF;
  END IF;
  IF p_entry_id IS NOT NULL THEN
    SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id AND session_id = p_session_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'ENTRY_NOT_IN_SESSION'; END IF;
    IF NOT v_is_host AND NOT v_session.allow_public_dropin AND v_entry.user_id IS DISTINCT FROM v_uid THEN RAISE EXCEPTION 'FORBIDDEN_ORDER_ENTRY'; END IF;
    v_entry_id := v_entry.id;
  ELSIF v_uid IS NOT NULL THEN
    SELECT * INTO v_entry FROM public.social_session_entries WHERE session_id = p_session_id AND user_id = v_uid AND checkin_status <> 'cancelled' LIMIT 1;
    IF FOUND THEN v_entry_id := v_entry.id; ELSIF NOT v_is_host AND NOT v_session.allow_public_dropin THEN RAISE EXCEPTION 'MUST_JOIN_SESSION_FIRST'; END IF;
  ELSIF NOT v_session.allow_public_dropin THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT v_is_host THEN
    IF v_entry_id IS NOT NULL THEN SELECT count(*)::integer INTO v_order_count FROM public.social_drink_orders WHERE session_id = p_session_id AND entry_id = v_entry_id AND status <> 'cancelled';
    ELSIF v_uid IS NOT NULL THEN SELECT count(*)::integer INTO v_order_count FROM public.social_drink_orders WHERE session_id = p_session_id AND ordered_by_user_id = v_uid AND status <> 'cancelled'; END IF;
    IF v_order_count >= 20 THEN RAISE EXCEPTION 'ORDER_LIMIT_EXCEEDED'; END IF;
  END IF;
  v_customer_name := NULLIF(btrim(COALESCE(p_customer_name, '')), '');
  IF v_customer_name IS NULL AND v_entry_id IS NOT NULL THEN v_customer_name := v_entry.display_name; END IF;
  IF v_customer_name IS NULL AND v_uid IS NOT NULL THEN SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(full_name), ''), 'Khách') INTO v_customer_name FROM public.profiles WHERE id = v_uid; END IF;
  v_customer_name := COALESCE(v_customer_name, 'Khách sân');
  IF v_court_id IS NULL AND v_entry_id IS NOT NULL THEN
    SELECT m.court_id, c.name INTO v_court_id, v_delivery_label FROM public.social_court_matches m JOIN public.club_courts c ON c.id = m.court_id WHERE m.session_id = p_session_id AND m.status IN ('calling', 'playing') AND (v_entry_id = ANY(m.team_a_entry_ids) OR v_entry_id = ANY(m.team_b_entry_ids)) ORDER BY m.started_at DESC LIMIT 1;
  ELSIF v_court_id IS NOT NULL THEN
    SELECT name INTO v_delivery_label FROM public.club_courts WHERE id = v_court_id AND club_id = v_session.club_id;
    IF NOT FOUND THEN v_court_id := NULL; END IF;
  END IF;
  v_delivery_label := COALESCE(NULLIF(btrim(COALESCE(v_delivery_label, '')), ''), NULLIF(btrim(COALESCE(p_delivery_location_label, '')), ''), 'Khu chờ / Quầy');
  INSERT INTO public.social_drink_orders (session_id, club_id, entry_id, ordered_by_user_id, customer_name, court_id, delivery_location_label, note, total_amount_vnd, status, payment_mode, payment_status, shift_id)
  VALUES (p_session_id, v_session.club_id, v_entry_id, v_uid, v_customer_name, v_court_id, v_delivery_label, NULLIF(btrim(COALESCE(p_note, '')), ''), 0, 'pending', v_payment_mode, 'unpaid', v_shift_id) RETURNING * INTO v_order;
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_id := (v_elem->>'item_id')::uuid; v_qty := COALESCE((v_elem->>'quantity')::integer, 0);
    IF v_qty < 1 OR v_qty > 20 THEN RAISE EXCEPTION 'INVALID_ITEM_QUANTITY'; END IF;
    SELECT * INTO v_item_row FROM public.club_canteen_items WHERE id = v_item_id AND club_id = v_session.club_id AND is_active = true AND is_available = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_UNAVAILABLE'; END IF;
    v_line_total := v_item_row.price_vnd * v_qty; v_total_vnd := v_total_vnd + v_line_total;
    INSERT INTO public.social_drink_order_items (order_id, item_id, item_name_snapshot, unit_price_vnd, quantity, line_total_vnd) VALUES (v_order.id, v_item_row.id, v_item_row.name, v_item_row.price_vnd, v_qty, v_line_total);
    v_items_snapshot := v_items_snapshot || jsonb_build_array(jsonb_build_object('item_id', v_item_row.id, 'item_name_snapshot', v_item_row.name, 'unit_price_vnd', v_item_row.price_vnd, 'quantity', v_qty, 'line_total_vnd', v_line_total));
  END LOOP;
  UPDATE public.social_drink_orders SET total_amount_vnd = v_total_vnd, updated_at = now() WHERE id = v_order.id;
  v_staff_ids := public.get_venue_staff_alert_recipients(v_session.club_id, 'serve_orders');
  RETURN jsonb_build_object('order_id', v_order.id, 'session_id', p_session_id, 'entry_id', v_entry_id, 'customer_name', v_customer_name, 'court_id', v_court_id, 'delivery_location_label', v_delivery_label, 'total_amount_vnd', v_total_vnd, 'status', 'pending', 'payment_mode', v_payment_mode, 'payment_status', 'unpaid', 'items', v_items_snapshot, 'staff_notify_user_ids', v_staff_ids);
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_social_drink_order_status(p_order_id uuid, p_status text, p_payment_status text DEFAULT NULL::text, p_cancel_reason text DEFAULT NULL::text, p_entry_id uuid DEFAULT NULL::uuid, p_payment_method text DEFAULT NULL::text, p_payment_note text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_order public.social_drink_orders%ROWTYPE;
  v_can_serve BOOLEAN := false;
  v_can_collect BOOLEAN := false;
  v_is_self_cancel BOOLEAN := false;
  v_wants_payment_edit BOOLEAN := false;
  v_wants_status_edit BOOLEAN := false;
  v_next_status TEXT := lower(btrim(COALESCE(p_status, '')));
  v_next_payment TEXT;
  v_norm_method TEXT := NULLIF(lower(btrim(COALESCE(p_payment_method, ''))), '');
  v_norm_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
  v_active_shift_id UUID := NULL;
  v_wm public.water_matches%ROWTYPE;
  v_win_role TEXT;
  v_include_referee BOOLEAN := false;
  v_auto_settled BOOLEAN := false;
  v_participant_user_ids JSONB := '[]'::jsonb;
BEGIN
  IF v_next_status NOT IN ('pending', 'preparing', 'delivering', 'delivered', 'cancelled') THEN RAISE EXCEPTION 'INVALID_ORDER_STATUS'; END IF;
  IF v_norm_method IS NOT NULL AND v_norm_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN RAISE EXCEPTION 'INVALID_PAYMENT_METHOD'; END IF;
  SELECT * INTO v_order FROM public.social_drink_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;

  v_wants_payment_edit := (p_payment_status IS NOT NULL OR v_norm_method IS NOT NULL OR p_payment_note IS NOT NULL);
  v_wants_status_edit := (v_next_status IS DISTINCT FROM v_order.status);

  v_is_self_cancel := (
    v_next_status = 'cancelled'
    AND v_order.status = 'pending'
    AND NOT v_wants_payment_edit
    AND ((v_uid IS NOT NULL AND v_order.ordered_by_user_id = v_uid) OR (p_entry_id IS NOT NULL AND v_order.entry_id = p_entry_id))
  );

  IF NOT v_is_self_cancel THEN
    PERFORM public._assert_club_venue_feature(v_order.club_id);
  END IF;

  IF v_uid IS NOT NULL THEN
    v_can_serve := public.has_venue_permission(v_order.club_id, 'serve_orders');
    v_can_collect := public.has_venue_permission(v_order.club_id, 'collect_payments');
  END IF;

  IF NOT v_is_self_cancel THEN
    IF v_wants_payment_edit AND NOT v_can_collect THEN
      RAISE EXCEPTION 'FORBIDDEN_COLLECT_PAYMENTS';
    END IF;
    IF v_wants_status_edit AND NOT v_can_serve THEN
      RAISE EXCEPTION 'FORBIDDEN_SERVE_ORDERS';
    END IF;
    IF NOT (v_can_serve OR v_can_collect) THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
  END IF;

  IF v_next_status = 'cancelled' THEN
    v_next_payment := 'waived';
  ELSE
    v_next_payment := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_status, ''))), ''), v_order.payment_status);
    IF v_next_payment NOT IN ('unpaid', 'paid', 'waived') THEN RAISE EXCEPTION 'INVALID_PAYMENT_STATUS'; END IF;
  END IF;

  IF v_uid IS NOT NULL AND (v_can_serve OR v_can_collect) THEN
    v_active_shift_id := public._get_active_venue_shift_id(v_order.club_id, v_uid);
  END IF;

  UPDATE public.social_drink_orders SET
    status = v_next_status,
    payment_status = v_next_payment,
    payment_method = CASE WHEN v_next_payment = 'unpaid' AND v_norm_method IS NULL THEN 'unspecified' WHEN v_norm_method IS NOT NULL THEN v_norm_method ELSE payment_method END,
    payment_note = CASE WHEN v_next_payment = 'unpaid' AND p_payment_note IS NULL THEN NULL WHEN p_payment_note IS NOT NULL THEN v_norm_note ELSE payment_note END,
    cancel_reason = CASE WHEN v_next_status = 'cancelled' THEN COALESCE(NULLIF(btrim(p_cancel_reason), ''), cancel_reason) ELSE cancel_reason END,
    served_by = CASE WHEN v_can_serve AND v_next_status IN ('preparing', 'delivering', 'delivered') THEN v_uid ELSE served_by END,
    served_at = CASE WHEN v_can_serve AND v_next_status IN ('preparing', 'delivering', 'delivered') THEN COALESCE(served_at, now()) ELSE served_at END,
    delivered_at = CASE WHEN v_next_status = 'delivered' AND delivered_at IS NULL THEN now() ELSE delivered_at END,
    paid_at = CASE WHEN v_next_payment = 'paid' THEN COALESCE(paid_at, now()) WHEN v_next_payment = 'unpaid' THEN NULL ELSE paid_at END,
    paid_recorded_by = CASE WHEN v_can_collect AND v_next_payment = 'paid' THEN COALESCE(paid_recorded_by, v_uid) WHEN v_next_payment = 'unpaid' THEN NULL ELSE paid_recorded_by END,
    shift_id = CASE
      WHEN v_can_collect AND v_next_payment = 'paid' THEN COALESCE(v_active_shift_id, shift_id)
      WHEN (v_can_serve OR v_can_collect) AND v_active_shift_id IS NOT NULL THEN COALESCE(shift_id, v_active_shift_id)
      ELSE shift_id
    END,
    updated_at = now()
  WHERE id = p_order_id RETURNING * INTO v_order;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_order.club_id,
    v_uid,
    'social_drink_order_updated',
    'social_drink_order',
    p_order_id,
    jsonb_build_object(
      'session_id', v_order.session_id,
      'water_match_id', v_order.water_match_id,
      'order_source', v_order.order_source,
      'status', v_order.status,
      'payment_status', v_order.payment_status,
      'payment_method', v_order.payment_method,
      'payment_note', v_order.payment_note,
      'total_amount_vnd', v_order.total_amount_vnd,
      'served_by', v_order.served_by,
      'paid_recorded_by', v_order.paid_recorded_by,
      'shift_id', v_order.shift_id,
      'cancel_reason', v_order.cancel_reason
    )
  );

  IF v_order.water_match_id IS NOT NULL AND v_next_status = 'delivered' THEN
    SELECT * INTO v_wm FROM public.water_matches WHERE id = v_order.water_match_id AND deleted_at IS NULL AND status = 'completed' AND treat_status = 'pending' FOR UPDATE;
    IF FOUND THEN
      UPDATE public.water_matches SET treat_status = 'settled', treat_settled_at = now(), treat_settled_by = v_uid, version = version + 1, updated_at = now() WHERE id = v_order.water_match_id;
      v_win_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_a' ELSE 'team_b' END;
      v_include_referee := COALESCE(v_wm.drink_rule->'loser_pays_for', '[]'::jsonb) @> '["referee"]'::jsonb;
      UPDATE public.water_match_participants SET treat_received_at = COALESCE(treat_received_at, now()), treat_received_by = COALESCE(treat_received_by, v_uid) WHERE water_match_id = v_order.water_match_id AND (role = v_win_role OR (v_include_referee AND role = 'referee'));
      INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details) VALUES (v_order.club_id, v_uid, 'water_match_auto_settled_by_canteen', 'water_match', v_order.water_match_id, jsonb_build_object('order_id', v_order.id, 'delivered_by', v_uid, 'total_amount_vnd', v_order.total_amount_vnd, 'delivery_location_label', v_order.delivery_location_label));
      v_auto_settled := true;
    END IF;
    SELECT COALESCE(jsonb_agg(DISTINCT pl.profile_id), '[]'::jsonb) INTO v_participant_user_ids FROM public.water_match_participants wmp JOIN public.players pl ON pl.id = wmp.player_id WHERE wmp.water_match_id = v_order.water_match_id AND pl.profile_id IS NOT NULL;
  END IF;

  RETURN to_jsonb(v_order) || jsonb_build_object('water_match_auto_settled', v_auto_settled, 'participant_user_ids', v_participant_user_ids);
END;
$function$;

CREATE OR REPLACE FUNCTION public.list_club_live_canteen_orders(p_club_id uuid, p_session_id uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid(); v_orders JSONB := '[]'::jsonb; v_pending_count INTEGER := 0; v_wm_pending_count INTEGER := 0;
  v_paid NUMERIC(12,0) := 0; v_unpaid NUMERIC(12,0) := 0; v_today DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT (
    public.has_venue_permission(p_club_id, 'serve_orders')
    OR public.has_venue_permission(p_club_id, 'collect_payments')
    OR public.has_venue_permission(p_club_id, 'view_revenue_reports')
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', o.id, 'session_id', o.session_id, 'club_id', o.club_id, 'entry_id', o.entry_id, 'water_match_id', o.water_match_id,
    'order_source', o.order_source, 'ordered_by_user_id', o.ordered_by_user_id, 'customer_name', o.customer_name, 'court_id', o.court_id,
    'delivery_location_label', o.delivery_location_label, 'note', o.note, 'total_amount_vnd', o.total_amount_vnd, 'status', o.status,
    'payment_mode', o.payment_mode, 'payment_status', o.payment_status, 'payment_method', o.payment_method, 'payment_note', o.payment_note,
    'served_by', o.served_by, 'served_at', o.served_at, 'paid_recorded_by', o.paid_recorded_by, 'shift_id', o.shift_id,
    'cancel_reason', o.cancel_reason, 'delivered_at', o.delivered_at, 'paid_at', o.paid_at, 'created_at', o.created_at,
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'item_id', i.item_id, 'item_name_snapshot', i.item_name_snapshot, 'unit_price_vnd', i.unit_price_vnd, 'quantity', i.quantity, 'line_total_vnd', i.line_total_vnd)) FROM public.social_drink_order_items i WHERE i.order_id = o.id), '[]'::jsonb)
  ) ORDER BY CASE o.status WHEN 'pending' THEN 0 WHEN 'preparing' THEN 1 WHEN 'delivering' THEN 2 WHEN 'delivered' THEN 3 ELSE 4 END ASC, o.created_at DESC), '[]'::jsonb)
  INTO v_orders FROM public.social_drink_orders o
  WHERE o.club_id = p_club_id AND ((o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today OR o.status IN ('pending', 'preparing', 'delivering') OR (p_session_id IS NOT NULL AND o.session_id = p_session_id));
  SELECT COALESCE(COUNT(*) FILTER (WHERE o.status IN ('pending', 'preparing', 'delivering')), 0)::integer,
    COALESCE(COUNT(*) FILTER (WHERE o.order_source = 'water_match' AND o.status IN ('pending', 'preparing', 'delivering')), 0)::integer,
    COALESCE(SUM(CASE WHEN o.status <> 'cancelled' AND o.payment_status = 'paid' THEN o.total_amount_vnd ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN o.status <> 'cancelled' AND o.payment_status = 'unpaid' THEN o.total_amount_vnd ELSE 0 END), 0)
  INTO v_pending_count, v_wm_pending_count, v_paid, v_unpaid FROM public.social_drink_orders o
  WHERE o.club_id = p_club_id AND ((o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today OR o.status IN ('pending', 'preparing', 'delivering') OR (p_session_id IS NOT NULL AND o.session_id = p_session_id));
  RETURN jsonb_build_object('orders', v_orders, 'pending_count', v_pending_count, 'water_match_pending_count', v_wm_pending_count, 'revenue_paid_vnd', v_paid, 'revenue_unpaid_vnd', v_unpaid);
END;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_club_canteen_item(p_club_id uuid, p_item_id uuid DEFAULT NULL::uuid, p_name text DEFAULT NULL::text, p_category text DEFAULT 'drink'::text, p_price_vnd numeric DEFAULT 0, p_unit_label text DEFAULT 'chai'::text, p_image_url text DEFAULT NULL::text, p_is_available boolean DEFAULT true, p_is_active boolean DEFAULT true, p_sort_order integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_actor_id UUID := auth.uid(); v_row public.club_canteen_items%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_canteen_menu') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF p_category NOT IN ('drink', 'electrolyte', 'coffee_tea', 'snack', 'gear') THEN RAISE EXCEPTION 'INVALID_CANTEEN_CATEGORY'; END IF;
  IF COALESCE(p_price_vnd, 0) < 0 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;
  IF p_item_id IS NOT NULL THEN
    SELECT * INTO v_row FROM public.club_canteen_items WHERE id = p_item_id AND club_id = p_club_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'CANTEEN_ITEM_NOT_FOUND'; END IF;
    UPDATE public.club_canteen_items SET name = COALESCE(NULLIF(btrim(p_name), ''), name), category = COALESCE(NULLIF(p_category, ''), category), price_vnd = CASE WHEN p_price_vnd IS NOT NULL THEN p_price_vnd ELSE price_vnd END, unit_label = COALESCE(NULLIF(btrim(p_unit_label), ''), unit_label), image_url = CASE WHEN p_image_url IS NOT NULL THEN NULLIF(btrim(p_image_url), '') ELSE image_url END, is_available = COALESCE(p_is_available, is_available), is_active = COALESCE(p_is_active, is_active), sort_order = COALESCE(p_sort_order, sort_order), updated_at = now() WHERE id = p_item_id RETURNING * INTO v_row;
  ELSE
    IF btrim(COALESCE(p_name, '')) = '' THEN RAISE EXCEPTION 'ITEM_NAME_REQUIRED'; END IF;
    INSERT INTO public.club_canteen_items (club_id, name, category, price_vnd, unit_label, image_url, is_available, is_active, sort_order) VALUES (p_club_id, btrim(p_name), p_category, COALESCE(p_price_vnd, 0), COALESCE(NULLIF(btrim(p_unit_label), ''), 'chai'), NULLIF(btrim(COALESCE(p_image_url, '')), ''), COALESCE(p_is_available, true), COALESCE(p_is_active, true), COALESCE(p_sort_order, 0)) RETURNING * INTO v_row;
  END IF;
  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details) VALUES (p_club_id, v_actor_id, 'club_canteen_item_upserted', 'club_canteen_item', v_row.id, jsonb_build_object('name', v_row.name, 'category', v_row.category, 'price_vnd', v_row.price_vnd, 'is_available', v_row.is_available, 'is_active', v_row.is_active));
  RETURN to_jsonb(v_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_venue_transaction_payment(p_club_id uuid, p_source_type text, p_record_id uuid, p_payment_method text, p_payment_note text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_source TEXT := lower(btrim(COALESCE(p_source_type, '')));
  v_method TEXT := lower(btrim(COALESCE(p_payment_method, '')));
  v_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
  v_old_method TEXT;
  v_old_note TEXT;
  v_old_status TEXT;
  v_active_shift_id UUID;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'collect_payments') THEN RAISE EXCEPTION 'FORBIDDEN_COLLECT_PAYMENTS'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF v_source NOT IN ('social_ticket', 'canteen_order', 'court_booking') THEN RAISE EXCEPTION 'INVALID_SOURCE_TYPE'; END IF;
  IF v_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN RAISE EXCEPTION 'INVALID_PAYMENT_METHOD'; END IF;

  v_active_shift_id := public._get_active_venue_shift_id(p_club_id, v_uid);

  IF v_source = 'social_ticket' THEN
    SELECT payment_status, payment_method, payment_note INTO v_old_status, v_old_method, v_old_note FROM public.social_session_entries WHERE id = p_record_id AND club_id = p_club_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_NOT_FOUND'; END IF;
    IF v_old_status <> 'paid' THEN RAISE EXCEPTION 'TRANSACTION_NOT_PAID'; END IF;
    UPDATE public.social_session_entries
    SET
      payment_method = v_method,
      payment_note = v_note,
      paid_recorded_by = COALESCE(paid_recorded_by, v_uid),
      shift_id = COALESCE(shift_id, v_active_shift_id)
    WHERE id = p_record_id AND club_id = p_club_id;
  ELSIF v_source = 'canteen_order' THEN
    SELECT payment_status, payment_method, payment_note INTO v_old_status, v_old_method, v_old_note FROM public.social_drink_orders WHERE id = p_record_id AND club_id = p_club_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_NOT_FOUND'; END IF;
    IF v_old_status <> 'paid' THEN RAISE EXCEPTION 'TRANSACTION_NOT_PAID'; END IF;
    UPDATE public.social_drink_orders
    SET
      payment_method = v_method,
      payment_note = v_note,
      paid_recorded_by = COALESCE(paid_recorded_by, v_uid),
      shift_id = COALESCE(shift_id, v_active_shift_id),
      updated_at = now()
    WHERE id = p_record_id AND club_id = p_club_id;
  ELSIF v_source = 'court_booking' THEN
    IF to_regclass('public.court_bookings') IS NULL THEN RAISE EXCEPTION 'COURT_BOOKINGS_NOT_ENABLED'; END IF;
    EXECUTE 'SELECT payment_status, payment_method, payment_note FROM public.court_bookings WHERE id = $1 AND club_id = $2 FOR UPDATE' INTO v_old_status, v_old_method, v_old_note USING p_record_id, p_club_id;
    IF v_old_status IS NULL THEN RAISE EXCEPTION 'RECORD_NOT_FOUND'; END IF;
    IF v_old_status <> 'paid' THEN RAISE EXCEPTION 'TRANSACTION_NOT_PAID'; END IF;
    EXECUTE 'UPDATE public.court_bookings SET payment_method = $1, payment_note = $2, paid_recorded_by = COALESCE(paid_recorded_by, $5), shift_id = COALESCE(shift_id, $6), updated_at = now() WHERE id = $3 AND club_id = $4' USING v_method, v_note, p_record_id, p_club_id, v_uid, v_active_shift_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    'venue_transaction_payment_updated',
    v_source,
    p_record_id,
    jsonb_build_object('source_type', v_source, 'old_payment_method', v_old_method, 'new_payment_method', v_method, 'old_payment_note', v_old_note, 'new_payment_note', v_note)
  );
  RETURN jsonb_build_object('ok', true, 'source_type', v_source, 'record_id', p_record_id, 'payment_method', v_method, 'payment_note', v_note);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_club_venue_revenue_summary(p_club_id uuid, p_from_date date, p_to_date date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid()); v_from DATE := COALESCE(p_from_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 30); v_to DATE := COALESCE(p_to_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_has_feature BOOLEAN := false; v_has_history BOOLEAN := false; v_sessions JSONB := '[]'::jsonb; v_top_items JSONB := '[]'::jsonb; v_transactions JSONB := '[]'::jsonb; v_by_staff JSONB := '[]'::jsonb;
  v_tickets_paid NUMERIC(14,0) := 0; v_tickets_unpaid NUMERIC(14,0) := 0; v_social_cash NUMERIC(14,0) := 0; v_social_transfer NUMERIC(14,0) := 0; v_social_unspecified NUMERIC(14,0) := 0;
  v_member_entries INT := 0; v_guest_entries INT := 0;
  v_canteen_paid NUMERIC(14,0) := 0; v_canteen_unpaid NUMERIC(14,0) := 0; v_canteen_cash NUMERIC(14,0) := 0; v_canteen_transfer NUMERIC(14,0) := 0; v_canteen_unspecified NUMERIC(14,0) := 0; v_canteen_orders INT := 0;
  v_booking_paid NUMERIC(14,0) := 0; v_booking_cash NUMERIC(14,0) := 0; v_booking_transfer NUMERIC(14,0) := 0; v_booking_unspecified NUMERIC(14,0) := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'view_revenue_reports') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY'; END IF;
  v_has_feature := public.has_club_feature(p_club_id, 'venue_court_management');
  SELECT EXISTS (SELECT 1 FROM public.social_sessions s WHERE s.club_id = p_club_id) INTO v_has_history;
  IF NOT (v_has_feature OR v_has_history) THEN RAISE EXCEPTION 'FEATURE_REQUIRES_PRO'; END IF;

  WITH sess AS (SELECT s.id, s.title, s.session_date, s.start_time, s.end_time, s.status FROM public.social_sessions s WHERE s.club_id = p_club_id AND s.session_date BETWEEN v_from AND v_to),
  ticket_agg AS (
    SELECT e.session_id, COUNT(*)::INT AS entries_count, COUNT(*) FILTER (WHERE NOT e.is_guest)::INT AS member_count, COUNT(*) FILTER (WHERE e.is_guest)::INT AS guest_count,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid'), 0)::NUMERIC(14,0) AS tickets_paid,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid' AND e.payment_method = 'cash'), 0)::NUMERIC(14,0) AS tickets_cash,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid' AND e.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS tickets_transfer,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid' AND e.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0) AS tickets_unspecified,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status IN ('unpaid', 'pending_review')), 0)::NUMERIC(14,0) AS tickets_unpaid
    FROM public.social_session_entries e JOIN sess s ON s.id = e.session_id WHERE e.checkin_status NOT IN ('cancelled', 'no_show') GROUP BY e.session_id
  ),
  drink_agg AS (
    SELECT o.session_id,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid'), 0)::NUMERIC(14,0) AS canteen_paid,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'cash'), 0)::NUMERIC(14,0) AS canteen_cash,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS canteen_transfer,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0) AS canteen_unspecified,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status <> 'paid' AND o.payment_status <> 'waived'), 0)::NUMERIC(14,0) AS canteen_unpaid
    FROM public.social_drink_orders o JOIN sess s ON s.id = o.session_id WHERE o.status <> 'cancelled' GROUP BY o.session_id
  ),
  synced AS (SELECT tx.source_social_session_id AS session_id, tx.id AS tx_id FROM public.club_finance_transactions tx WHERE tx.club_id = p_club_id AND tx.source_social_session_id IS NOT NULL AND tx.status NOT IN ('rejected', 'reversed'))
  SELECT COALESCE(SUM(COALESCE(ta.tickets_paid, 0)), 0)::NUMERIC(14,0), COALESCE(SUM(COALESCE(ta.tickets_unpaid, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.tickets_cash, 0)), 0)::NUMERIC(14,0), COALESCE(SUM(COALESCE(ta.tickets_transfer, 0)), 0)::NUMERIC(14,0), COALESCE(SUM(COALESCE(ta.tickets_unspecified, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.member_count, 0)), 0)::INT, COALESCE(SUM(COALESCE(ta.guest_count, 0)), 0)::INT,
    COALESCE(jsonb_agg(jsonb_build_object(
      'session_id', s.id, 'title', s.title, 'session_date', s.session_date, 'start_time', to_char(s.start_time, 'HH24:MI'), 'end_time', to_char(s.end_time, 'HH24:MI'),
      'status', s.status, 'entries_count', COALESCE(ta.entries_count, 0),
      'tickets_paid_vnd', COALESCE(ta.tickets_paid, 0), 'tickets_unpaid_vnd', COALESCE(ta.tickets_unpaid, 0),
      'canteen_paid_vnd', COALESCE(da.canteen_paid, 0), 'canteen_unpaid_vnd', COALESCE(da.canteen_unpaid, 0),
      'total_collected_vnd', COALESCE(ta.tickets_paid, 0) + COALESCE(da.canteen_paid, 0),
      'cash_total_vnd', COALESCE(ta.tickets_cash, 0) + COALESCE(da.canteen_cash, 0),
      'bank_transfer_total_vnd', COALESCE(ta.tickets_transfer, 0) + COALESCE(da.canteen_transfer, 0),
      'unspecified_total_vnd', COALESCE(ta.tickets_unspecified, 0) + COALESCE(da.canteen_unspecified, 0),
      'synced_to_ledger', (sy.tx_id IS NOT NULL), 'ledger_transaction_id', sy.tx_id
    ) ORDER BY s.session_date DESC, s.start_time DESC), '[]'::jsonb)
  INTO v_tickets_paid, v_tickets_unpaid, v_social_cash, v_social_transfer, v_social_unspecified, v_member_entries, v_guest_entries, v_sessions
  FROM sess s LEFT JOIN ticket_agg ta ON ta.session_id = s.id LEFT JOIN drink_agg da ON da.session_id = s.id LEFT JOIN synced sy ON sy.session_id = s.id;

  SELECT COUNT(*)::INT,
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'cash'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status <> 'paid' AND o.payment_status <> 'waived'), 0)::NUMERIC(14,0)
  INTO v_canteen_orders, v_canteen_paid, v_canteen_cash, v_canteen_transfer, v_canteen_unspecified, v_canteen_unpaid
  FROM public.social_drink_orders o WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('item_name', t.item_name, 'qty', t.qty, 'revenue_vnd', t.revenue_vnd) ORDER BY t.qty DESC, t.revenue_vnd DESC), '[]'::jsonb)
  INTO v_top_items
  FROM (
    SELECT oi.item_name_snapshot AS item_name, SUM(oi.quantity)::INT AS qty, SUM(oi.line_total_vnd)::NUMERIC(14,0) AS revenue_vnd
    FROM public.social_drink_order_items oi JOIN public.social_drink_orders o ON o.id = oi.order_id
    WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to
    GROUP BY oi.item_name_snapshot ORDER BY qty DESC, revenue_vnd DESC LIMIT 5
  ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'source_type', tx.source_type, 'record_id', tx.record_id, 'session_id', tx.session_id,
    'session_title', tx.session_title, 'customer_name', tx.customer_name, 'description', tx.description,
    'amount_vnd', tx.amount_vnd, 'payment_method', tx.payment_method, 'payment_note', tx.payment_note,
    'recorded_by_name', tx.recorded_by_name, 'occurred_at', tx.occurred_at
  ) ORDER BY tx.occurred_at DESC), '[]'::jsonb)
  INTO v_transactions
  FROM (
    (SELECT 'social_ticket'::text AS source_type, e.id AS record_id, e.session_id AS session_id, s.title AS session_title, e.display_name AS customer_name,
      CASE WHEN e.is_guest THEN 'Vé khách lẻ' ELSE 'Vé thành viên' END AS description, e.fee_amount::NUMERIC(14,0) AS amount_vnd,
      e.payment_method AS payment_method, e.payment_note AS payment_note,
      (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), '')) FROM public.profiles p WHERE p.id = e.paid_recorded_by) AS recorded_by_name,
      COALESCE(e.paid_at, e.checked_in_at, e.created_at) AS occurred_at
     FROM public.social_session_entries e JOIN public.social_sessions s ON s.id = e.session_id
     WHERE e.club_id = p_club_id AND s.session_date BETWEEN v_from AND v_to AND e.checkin_status NOT IN ('cancelled', 'no_show') AND e.payment_status = 'paid' AND e.fee_amount > 0)
    UNION ALL
    (SELECT 'canteen_order'::text AS source_type, o.id AS record_id, o.session_id AS session_id,
      COALESCE(s.title, CASE WHEN o.order_source = 'water_match' THEN 'Kèo Nước' ELSE 'Khách vãng lai' END) AS session_title,
      o.customer_name AS customer_name,
      COALESCE((SELECT string_agg(oi.quantity::text || '× ' || oi.item_name_snapshot, ', ') FROM public.social_drink_order_items oi WHERE oi.order_id = o.id), 'Đơn quầy nước') AS description,
      o.total_amount_vnd::NUMERIC(14,0) AS amount_vnd, o.payment_method AS payment_method, o.payment_note AS payment_note,
      (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), '')) FROM public.profiles p WHERE p.id = COALESCE(o.paid_recorded_by, o.served_by)) AS recorded_by_name,
      COALESCE(o.paid_at, o.created_at) AS occurred_at
     FROM public.social_drink_orders o LEFT JOIN public.social_sessions s ON s.id = o.session_id
     WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND o.payment_status = 'paid' AND o.total_amount_vnd > 0 AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to)
    ORDER BY occurred_at DESC LIMIT 200
  ) tx;

  -- Compact per-staff performance summary (Zero PII: display_name/name only)
  WITH collected AS (
    SELECT e.paid_recorded_by AS user_id,
      COUNT(*)::INT AS tx_count,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'cash'), 0)::NUMERIC(14,0) AS cash_vnd,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS transfer_vnd,
      COALESCE(SUM(e.fee_amount), 0)::NUMERIC(14,0) AS total_vnd
    FROM public.social_session_entries e
    JOIN public.social_sessions s ON s.id = e.session_id
    WHERE e.club_id = p_club_id AND s.session_date BETWEEN v_from AND v_to
      AND e.checkin_status NOT IN ('cancelled', 'no_show') AND e.payment_status = 'paid'
      AND e.paid_recorded_by IS NOT NULL
    GROUP BY e.paid_recorded_by
    UNION ALL
    SELECT COALESCE(o.paid_recorded_by, o.served_by) AS user_id,
      COUNT(*)::INT AS tx_count,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'cash'), 0)::NUMERIC(14,0) AS cash_vnd,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS transfer_vnd,
      COALESCE(SUM(o.total_amount_vnd), 0)::NUMERIC(14,0) AS total_vnd
    FROM public.social_drink_orders o
    WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND o.payment_status = 'paid'
      AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to
      AND COALESCE(o.paid_recorded_by, o.served_by) IS NOT NULL
    GROUP BY COALESCE(o.paid_recorded_by, o.served_by)
  ),
  served AS (
    SELECT o.served_by AS user_id, COUNT(*)::INT AS orders_served
    FROM public.social_drink_orders o
    WHERE o.club_id = p_club_id AND o.status = 'delivered'
      AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to
      AND o.served_by IS NOT NULL
    GROUP BY o.served_by
  ),
  staff_ids AS (
    SELECT user_id FROM collected
    UNION
    SELECT user_id FROM served
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'user_id', si.user_id,
    'staff_name', COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên'),
    'transactions_count', COALESCE(ca.tx_count, 0),
    'cash_collected_vnd', COALESCE(ca.cash_vnd, 0),
    'bank_transfer_collected_vnd', COALESCE(ca.transfer_vnd, 0),
    'total_collected_vnd', COALESCE(ca.total_vnd, 0),
    'orders_served_count', COALESCE(sv.orders_served, 0)
  ) ORDER BY COALESCE(ca.total_vnd, 0) DESC, COALESCE(sv.orders_served, 0) DESC), '[]'::jsonb)
  INTO v_by_staff
  FROM staff_ids si
  JOIN public.profiles p ON p.id = si.user_id
  LEFT JOIN (
    SELECT user_id, SUM(tx_count)::INT AS tx_count, SUM(cash_vnd)::NUMERIC(14,0) AS cash_vnd, SUM(transfer_vnd)::NUMERIC(14,0) AS transfer_vnd, SUM(total_vnd)::NUMERIC(14,0) AS total_vnd
    FROM collected GROUP BY user_id
  ) ca ON ca.user_id = si.user_id
  LEFT JOIN served sv ON sv.user_id = si.user_id;

  RETURN jsonb_build_object(
    'from_date', v_from, 'to_date', v_to, 'is_read_only', (NOT v_has_feature),
    'totals', jsonb_build_object('total_collected_vnd', v_tickets_paid + v_canteen_paid + v_booking_paid, 'social_tickets_paid_vnd', v_tickets_paid, 'social_tickets_unpaid_vnd', v_tickets_unpaid, 'social_member_entries', v_member_entries, 'social_guest_entries', v_guest_entries, 'canteen_paid_vnd', v_canteen_paid, 'canteen_unpaid_vnd', v_canteen_unpaid, 'canteen_orders_count', v_canteen_orders, 'court_bookings_revenue_vnd', v_booking_paid, 'total_unpaid_vnd', v_tickets_unpaid + v_canteen_unpaid),
    'payment_breakdown', jsonb_build_object('cash_total_vnd', v_social_cash + v_canteen_cash + v_booking_cash, 'bank_transfer_total_vnd', v_social_transfer + v_canteen_transfer + v_booking_transfer, 'unspecified_total_vnd', v_social_unspecified + v_canteen_unspecified + v_booking_unspecified, 'social_cash_vnd', v_social_cash, 'social_transfer_vnd', v_social_transfer, 'social_unspecified_vnd', v_social_unspecified, 'canteen_cash_vnd', v_canteen_cash, 'canteen_transfer_vnd', v_canteen_transfer, 'canteen_unspecified_vnd', v_canteen_unspecified, 'booking_cash_vnd', v_booking_cash, 'booking_transfer_vnd', v_booking_transfer, 'booking_unspecified_vnd', v_booking_unspecified),
    'top_canteen_items', v_top_items, 'sessions', v_sessions, 'transactions', v_transactions, 'by_staff', v_by_staff
  );
END;
$function$;

-- ============================================================================
-- 8. EXPLICIT FUNCTION PRIVILEGES (REVOKE PUBLIC/ANON WHERE NON-PUBLIC)
-- ============================================================================

REVOKE ALL ON FUNCTION public._is_venue_host_club(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._is_club_owner_or_admin(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._get_active_venue_shift_id(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._default_venue_role_permissions(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._sanitize_venue_permissions_override(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_active_venue_staff(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_venue_permission(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_venue_access(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_venue_staff_alert_recipients(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_club_venue_staff(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upsert_venue_staff(uuid, uuid, text, text, jsonb, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_venue_staff_invite(uuid, text, text, jsonb, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.redeem_venue_staff_invite(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_venue_staff_invite(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clock_in_venue_shift(uuid, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_venue_shift_cash_movement(uuid, text, numeric, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_venue_shift_live_summary(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clock_out_venue_shift(uuid, numeric, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.verify_venue_shift(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.toggle_club_canteen_item_availability(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_venue_walkin_drink_order(uuid, jsonb, uuid, text, uuid, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_club_effective_entitlements(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upsert_club_court(uuid, uuid, integer, text, text, integer, integer, numeric, text, boolean, integer, numeric, numeric, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.toggle_club_court_status(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_social_session(uuid, text, date, time, time, integer, numeric, numeric, boolean, text, text, integer, uuid[], jsonb, text, text, numeric, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.assign_social_court_match(uuid, uuid, uuid[], uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.complete_social_court_match(uuid, integer, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_or_add_social_entry(uuid, uuid, uuid, text, text, boolean, integer, boolean, numeric, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_social_entry_status(uuid, text, text, integer, numeric, numeric, text, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.settle_social_entry_combined_bill(uuid, boolean, boolean, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_club_live_canteen_orders(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upsert_club_canteen_item(uuid, uuid, text, text, numeric, text, text, boolean, boolean, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_venue_transaction_payment(uuid, text, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_club_venue_revenue_summary(uuid, date, date) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public._is_venue_host_club(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._is_club_owner_or_admin(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._get_active_venue_shift_id(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_active_venue_staff(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_venue_permission(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_venue_access(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_venue_staff_alert_recipients(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_club_venue_staff(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_venue_staff(uuid, uuid, text, text, jsonb, text, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_venue_staff_invite(uuid, text, text, jsonb, integer, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.redeem_venue_staff_invite(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_venue_staff_invite(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clock_in_venue_shift(uuid, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.add_venue_shift_cash_movement(uuid, text, numeric, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_venue_shift_live_summary(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clock_out_venue_shift(uuid, numeric, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_venue_shift(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.toggle_club_canteen_item_availability(uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_venue_walkin_drink_order(uuid, jsonb, uuid, text, uuid, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_club_effective_entitlements(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_club_court(uuid, uuid, integer, text, text, integer, integer, numeric, text, boolean, integer, numeric, numeric, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.toggle_club_court_status(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_social_session(uuid, text, date, time, time, integer, numeric, numeric, boolean, text, text, integer, uuid[], jsonb, text, text, numeric, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.assign_social_court_match(uuid, uuid, uuid[], uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.complete_social_court_match(uuid, integer, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.join_or_add_social_entry(uuid, uuid, uuid, text, text, boolean, integer, boolean, numeric, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_social_entry_status(uuid, text, text, integer, numeric, numeric, text, text, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.settle_social_entry_combined_bill(uuid, boolean, boolean, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_club_live_canteen_orders(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_club_canteen_item(uuid, uuid, text, text, numeric, text, text, boolean, boolean, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_venue_transaction_payment(uuid, text, uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_club_venue_revenue_summary(uuid, date, date) TO authenticated, service_role;

-- Public invite preview is explicitly callable by anon + authenticated (Zero PII)
GRANT EXECUTE ON FUNCTION public.get_venue_staff_invite_preview(text) TO anon, authenticated, service_role;

-- Drop-in public social drink ordering stays compatible with anonymous drop-in players
GRANT EXECUTE ON FUNCTION public.create_social_drink_order(uuid, jsonb, uuid, text, uuid, text, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_social_drink_order_status(uuid, text, text, text, uuid, text, text) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
