-- Migration 210: Venue-Host Staff Monthly Timesheet, Hourly Payroll Calculation & Shift Time Adjustment Audit
-- 100% additive-only tables/columns. Replaces upsert_venue_staff (8-arg -> 9-arg) to avoid PGRST203 overload ambiguity.
-- Payroll Privacy: column-level REVOKE hides hourly_rate_vnd / hourly_rate_snapshot from direct authenticated SELECT.
-- Wages are readable only by Owner/Admin/Platform Admin (or self via get_my_monthly_timesheet_summary).

-- ============================================================================
-- 1. ADDITIVE COLUMNS
-- ============================================================================

ALTER TABLE public.venue_staff
  ADD COLUMN IF NOT EXISTS hourly_rate_vnd NUMERIC(12,0) NOT NULL DEFAULT 0
    CHECK (hourly_rate_vnd >= 0);

ALTER TABLE public.venue_staff_shifts
  ADD COLUMN IF NOT EXISTS hourly_rate_snapshot NUMERIC(12,0) DEFAULT NULL
    CHECK (hourly_rate_snapshot IS NULL OR hourly_rate_snapshot >= 0),
  ADD COLUMN IF NOT EXISTS adjusted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS adjusted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS adjust_reason TEXT DEFAULT NULL;

-- ============================================================================
-- 2. PAYROLL PRIVACY: COLUMN-LEVEL SELECT HARDENING
-- ============================================================================

REVOKE SELECT ON public.venue_staff FROM authenticated;
GRANT SELECT (
  id, club_id, user_id, staff_role, display_title, permissions_override,
  status, hired_note, added_by, deactivated_at, deactivated_by, created_at, updated_at
) ON public.venue_staff TO authenticated;

REVOKE SELECT ON public.venue_staff_shifts FROM authenticated;
GRANT SELECT (
  id, club_id, staff_id, user_id, role_snapshot, status, clock_in_at, clock_out_at,
  opening_cash_vnd, expected_cash_vnd, counted_cash_vnd, cash_variance_vnd,
  cash_collected_vnd, bank_transfer_collected_vnd, cash_in_vnd, cash_out_vnd,
  handover_note, verified_by, verified_at, verify_note,
  adjusted_by, adjusted_at, adjust_reason, created_at, updated_at
) ON public.venue_staff_shifts TO authenticated;

-- ============================================================================
-- 3. UPGRADE clock_in_venue_shift TO SNAPSHOT hourly_rate_vnd
-- ============================================================================

CREATE OR REPLACE FUNCTION public.clock_in_venue_shift(p_club_id uuid, p_opening_cash_vnd numeric DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_staff public.venue_staff%ROWTYPE;
  v_is_owner_admin BOOLEAN := false;
  v_role_snapshot TEXT;
  v_rate_snapshot NUMERIC(12,0) := 0;
  v_opening NUMERIC(12,0) := COALESCE(p_opening_cash_vnd, 0);
  v_existing UUID;
  v_shift public.venue_staff_shifts%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'VENUE_HOST_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF v_opening < 0 THEN RAISE EXCEPTION 'INVALID_OPENING_CASH'; END IF;
  v_is_owner_admin := public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid);
  SELECT * INTO v_staff FROM public.venue_staff WHERE club_id = p_club_id AND user_id = v_uid AND status = 'active' LIMIT 1;
  IF NOT FOUND AND NOT v_is_owner_admin THEN RAISE EXCEPTION 'FORBIDDEN_VENUE_STAFF_ONLY'; END IF;
  v_role_snapshot := COALESCE(v_staff.staff_role, 'owner_admin');
  v_rate_snapshot := COALESCE(v_staff.hourly_rate_vnd, 0);
  SELECT id INTO v_existing FROM public.venue_staff_shifts WHERE club_id = p_club_id AND user_id = v_uid AND status = 'open' LIMIT 1;
  IF v_existing IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_IN_OPEN_SHIFT'; END IF;
  INSERT INTO public.venue_staff_shifts (
    club_id, staff_id, user_id, role_snapshot, status, clock_in_at, opening_cash_vnd, hourly_rate_snapshot
  )
  VALUES (
    p_club_id, v_staff.id, v_uid, v_role_snapshot, 'open', now(), v_opening, v_rate_snapshot
  )
  RETURNING * INTO v_shift;
  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, v_uid, 'venue_shift_clocked_in', 'venue_staff_shift', v_shift.id,
    jsonb_build_object(
      'role_snapshot', v_shift.role_snapshot,
      'opening_cash_vnd', v_shift.opening_cash_vnd,
      'hourly_rate_snapshot', v_shift.hourly_rate_snapshot
    )
  );
  RETURN to_jsonb(v_shift);
END;
$function$;

-- ============================================================================
-- 4. UPGRADE list_club_venue_staff (MASK hourly_rate_vnd FOR NON-OWNER/ADMIN)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.list_club_venue_staff(p_club_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_is_top_admin BOOLEAN := false;
  v_staff JSONB := '[]'::jsonb;
  v_invites JSONB := '[]'::jsonb;
  v_shifts JSONB := '[]'::jsonb;
  v_pending_verify INT := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'VENUE_HOST_ONLY'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_staff') THEN RAISE EXCEPTION 'FORBIDDEN_MANAGE_STAFF'; END IF;
  v_is_top_admin := public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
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
    'hourly_rate_vnd', CASE WHEN v_is_top_admin THEN vs.hourly_rate_vnd ELSE NULL END,
    'created_at', vs.created_at,
    'deactivated_at', vs.deactivated_at,
    'active_shift', (
      SELECT jsonb_build_object('id', sh.id, 'clock_in_at', sh.clock_in_at, 'opening_cash_vnd', sh.opening_cash_vnd)
      FROM public.venue_staff_shifts sh
      WHERE sh.club_id = vs.club_id AND sh.user_id = vs.user_id AND sh.status = 'open'
      LIMIT 1
    )
  ) ORDER BY (vs.status = 'active') DESC, vs.created_at DESC), '[]'::jsonb)
  INTO v_staff
  FROM public.venue_staff vs
  JOIN public.profiles p ON p.id = vs.user_id
  WHERE vs.club_id = p_club_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', i.id, 'staff_role', i.staff_role, 'display_title', i.display_title, 'permissions_override', i.permissions_override,
    'expires_at', i.expires_at, 'max_uses', i.max_uses, 'used_count', i.used_count, 'revoked_at', i.revoked_at, 'created_at', i.created_at
  ) ORDER BY i.created_at DESC), '[]'::jsonb)
  INTO v_invites
  FROM public.venue_staff_invites i
  WHERE i.club_id = p_club_id AND i.revoked_at IS NULL AND i.expires_at > now() AND i.used_count < i.max_uses;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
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
    'adjusted_at', sh.adjusted_at,
    'adjust_reason', sh.adjust_reason,
    'verified_by', sh.verified_by,
    'verified_by_name', (SELECT COALESCE(NULLIF(btrim(vp.display_name), ''), NULLIF(btrim(vp.name), ''), 'Quản lý') FROM public.profiles vp WHERE vp.id = sh.verified_by),
    'verified_at', sh.verified_at,
    'verify_note', sh.verify_note
  ) ORDER BY CASE sh.status WHEN 'closed' THEN 0 WHEN 'open' THEN 1 ELSE 2 END ASC, sh.clock_in_at DESC), '[]'::jsonb)
  INTO v_shifts
  FROM (SELECT * FROM public.venue_staff_shifts WHERE club_id = p_club_id ORDER BY clock_in_at DESC LIMIT 60) sh
  JOIN public.profiles p ON p.id = sh.user_id;

  SELECT COUNT(*)::int INTO v_pending_verify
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

-- ============================================================================
-- 5. NEW RPCS: ADJUST SHIFT TIME, CLUB MONTHLY TIMESHEET, MY SUMMARY
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_adjust_venue_shift_time(
  p_shift_id uuid,
  p_clock_in_at timestamptz,
  p_clock_out_at timestamptz,
  p_reason text,
  p_override_hourly_rate numeric DEFAULT NULL::numeric
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_shift public.venue_staff_shifts%ROWTYPE;
  v_reason TEXT := left(btrim(COALESCE(p_reason, '')), 300);
  v_old_value JSONB;
  v_new_value JSONB;
  v_next_rate NUMERIC(12,0);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_reason = '' THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
  IF p_clock_in_at IS NULL OR p_clock_out_at IS NULL
     OR p_clock_out_at <= p_clock_in_at
     OR (p_clock_out_at - p_clock_in_at) > interval '24 hours' THEN
    RAISE EXCEPTION 'INVALID_SHIFT_TIME_RANGE';
  END IF;
  IF p_override_hourly_rate IS NOT NULL AND p_override_hourly_rate < 0 THEN
    RAISE EXCEPTION 'INVALID_HOURLY_RATE';
  END IF;

  SELECT * INTO v_shift
  FROM public.venue_staff_shifts
  WHERE id = p_shift_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'SHIFT_NOT_FOUND'; END IF;
  IF NOT public._is_venue_host_club(v_shift.club_id) THEN RAISE EXCEPTION 'VENUE_HOST_ONLY'; END IF;
  IF NOT (public.is_platform_admin() OR public._is_club_owner_or_admin(v_shift.club_id, v_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN_OWNER_OR_ADMIN_ONLY';
  END IF;
  PERFORM public._assert_club_venue_feature(v_shift.club_id);

  v_next_rate := CASE
    WHEN p_override_hourly_rate IS NOT NULL THEN ROUND(p_override_hourly_rate)::numeric(12,0)
    ELSE v_shift.hourly_rate_snapshot
  END;

  v_old_value := jsonb_build_object(
    'clock_in_at', v_shift.clock_in_at,
    'clock_out_at', v_shift.clock_out_at,
    'status', v_shift.status,
    'hourly_rate_snapshot', v_shift.hourly_rate_snapshot
  );

  UPDATE public.venue_staff_shifts
  SET
    clock_in_at = p_clock_in_at,
    clock_out_at = p_clock_out_at,
    status = CASE WHEN status = 'open' THEN 'closed' ELSE status END,
    hourly_rate_snapshot = v_next_rate,
    adjusted_by = v_uid,
    adjusted_at = now(),
    adjust_reason = v_reason,
    updated_at = now()
  WHERE id = p_shift_id
  RETURNING * INTO v_shift;

  v_new_value := jsonb_build_object(
    'clock_in_at', v_shift.clock_in_at,
    'clock_out_at', v_shift.clock_out_at,
    'status', v_shift.status,
    'hourly_rate_snapshot', v_shift.hourly_rate_snapshot
  );

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_shift.club_id,
    v_uid,
    'adjust_venue_shift_time',
    'venue_staff_shift',
    v_shift.id,
    jsonb_build_object(
      'old_value', v_old_value,
      'new_value', v_new_value,
      'reason', v_reason
    )
  );

  RETURN to_jsonb(v_shift);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_club_monthly_timesheet(
  p_club_id uuid,
  p_year integer,
  p_month integer,
  p_include_unverified boolean DEFAULT true
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_club RECORD;
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
  v_is_read_only BOOLEAN := false;
  v_open_count INT := 0;
  v_unverified_count INT := 0;
  v_anomalous_count INT := 0;
  v_staff_summary JSONB := '[]'::jsonb;
  v_shifts JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_year IS NULL OR p_month IS NULL OR p_year < 2020 OR p_year > 2100 OR p_month < 1 OR p_month > 12 THEN
    RAISE EXCEPTION 'INVALID_YEAR_MONTH';
  END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'VENUE_HOST_ONLY'; END IF;
  IF NOT (public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN_OWNER_OR_ADMIN_ONLY';
  END IF;

  SELECT name, slug INTO v_club FROM public.clubs WHERE id = p_club_id;
  v_is_read_only := NOT public.has_club_feature(p_club_id, 'venue_court_management');

  v_start := make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'Asia/Ho_Chi_Minh');
  v_end := v_start + interval '1 month';

  WITH month_shifts AS (
    SELECT
      sh.id AS shift_id,
      sh.user_id,
      COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên') AS display_name,
      COALESCE(vs.staff_role, sh.role_snapshot) AS staff_role,
      vs.display_title,
      sh.status,
      sh.clock_in_at,
      sh.clock_out_at,
      CASE
        WHEN sh.status <> 'open' AND sh.clock_out_at IS NOT NULL AND sh.clock_out_at > sh.clock_in_at
          THEN ROUND((EXTRACT(EPOCH FROM (sh.clock_out_at - sh.clock_in_at)) / 60.0)::numeric, 2)
        ELSE 0::numeric
      END AS duration_minutes,
      COALESCE(sh.hourly_rate_snapshot, vs.hourly_rate_vnd, 0)::numeric(12,0) AS hourly_rate_vnd,
      sh.cash_variance_vnd,
      sh.handover_note,
      sh.adjust_reason,
      sh.adjusted_at,
      (sh.status <> 'open' AND sh.clock_out_at IS NOT NULL AND EXTRACT(EPOCH FROM (sh.clock_out_at - sh.clock_in_at)) > 50400) AS is_anomalous
    FROM public.venue_staff_shifts sh
    JOIN public.profiles p ON p.id = sh.user_id
    LEFT JOIN public.venue_staff vs ON vs.club_id = sh.club_id AND vs.user_id = sh.user_id
    WHERE sh.club_id = p_club_id
      AND sh.clock_in_at >= v_start
      AND sh.clock_in_at < v_end
  ),
  all_people AS (
    SELECT
      vs.user_id,
      vs.id AS staff_id,
      COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên') AS display_name,
      vs.staff_role,
      vs.display_title,
      vs.status,
      COALESCE(vs.hourly_rate_vnd, 0)::numeric(12,0) AS current_hourly_rate_vnd
    FROM public.venue_staff vs
    JOIN public.profiles p ON p.id = vs.user_id
    WHERE vs.club_id = p_club_id
    UNION
    SELECT
      ms.user_id,
      NULL::uuid AS staff_id,
      ms.display_name,
      ms.staff_role,
      ms.display_title,
      'active'::text AS status,
      0::numeric(12,0) AS current_hourly_rate_vnd
    FROM month_shifts ms
    WHERE NOT EXISTS (
      SELECT 1 FROM public.venue_staff vs2
      WHERE vs2.club_id = p_club_id AND vs2.user_id = ms.user_id
    )
  ),
  agg AS (
    SELECT
      ms.user_id,
      COUNT(*) FILTER (WHERE ms.status = 'verified')::int AS verified_shifts_count,
      COUNT(*) FILTER (WHERE ms.status = 'closed')::int AS closed_shifts_count,
      COUNT(*) FILTER (WHERE ms.status = 'open')::int AS open_shifts_count,
      COUNT(*) FILTER (
        WHERE (ms.status = 'verified') OR (COALESCE(p_include_unverified, true) AND ms.status = 'closed')
      )::int AS counted_shifts_count,
      COALESCE(SUM(ms.duration_minutes) FILTER (
        WHERE (ms.status = 'verified') OR (COALESCE(p_include_unverified, true) AND ms.status = 'closed')
      ), 0)::numeric(14,2) AS total_minutes,
      COALESCE(SUM(ROUND((ms.duration_minutes / 60.0) * ms.hourly_rate_vnd)) FILTER (
        WHERE (ms.status = 'verified') OR (COALESCE(p_include_unverified, true) AND ms.status = 'closed')
      ), 0)::numeric(14,0) AS total_pay_vnd
    FROM month_shifts ms
    GROUP BY ms.user_id
  )
  SELECT
    COALESCE((SELECT COUNT(*) FROM month_shifts WHERE status = 'open'), 0)::int,
    COALESCE((SELECT COUNT(*) FROM month_shifts WHERE status = 'closed'), 0)::int,
    COALESCE((SELECT COUNT(*) FROM month_shifts WHERE is_anomalous = true), 0)::int,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', ap.user_id,
        'staff_id', ap.staff_id,
        'display_name', ap.display_name,
        'staff_role', ap.staff_role,
        'display_title', ap.display_title,
        'status', ap.status,
        'current_hourly_rate_vnd', ap.current_hourly_rate_vnd,
        'verified_shifts_count', COALESCE(a.verified_shifts_count, 0),
        'closed_shifts_count', COALESCE(a.closed_shifts_count, 0),
        'open_shifts_count', COALESCE(a.open_shifts_count, 0),
        'counted_shifts_count', COALESCE(a.counted_shifts_count, 0),
        'total_minutes', COALESCE(a.total_minutes, 0),
        'total_hours', ROUND(COALESCE(a.total_minutes, 0) / 60.0, 2),
        'total_pay_vnd', COALESCE(a.total_pay_vnd, 0)
      ) ORDER BY COALESCE(a.total_pay_vnd, 0) DESC, COALESCE(a.total_minutes, 0) DESC, ap.display_name ASC)
      FROM all_people ap
      LEFT JOIN agg a ON a.user_id = ap.user_id
    ), '[]'::jsonb),
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'shift_id', ms.shift_id,
        'user_id', ms.user_id,
        'display_name', ms.display_name,
        'staff_role', ms.staff_role,
        'status', ms.status,
        'clock_in_at', ms.clock_in_at,
        'clock_out_at', ms.clock_out_at,
        'duration_minutes', ms.duration_minutes,
        'hourly_rate_vnd', ms.hourly_rate_vnd,
        'shift_pay_vnd', CASE
          WHEN ms.status <> 'open' THEN ROUND((ms.duration_minutes / 60.0) * ms.hourly_rate_vnd)::numeric(14,0)
          ELSE 0::numeric(14,0)
        END,
        'cash_variance_vnd', ms.cash_variance_vnd,
        'handover_note', ms.handover_note,
        'adjust_reason', ms.adjust_reason,
        'adjusted_at', ms.adjusted_at,
        'is_anomalous', ms.is_anomalous
      ) ORDER BY ms.clock_in_at ASC)
      FROM month_shifts ms
    ), '[]'::jsonb)
  INTO v_open_count, v_unverified_count, v_anomalous_count, v_staff_summary, v_shifts;

  RETURN jsonb_build_object(
    'meta', jsonb_build_object(
      'club_name', v_club.name,
      'club_slug', v_club.slug,
      'year', p_year,
      'month', p_month,
      'include_unverified', COALESCE(p_include_unverified, true),
      'is_read_only', v_is_read_only,
      'open_shifts_count', v_open_count,
      'unverified_shifts_count', v_unverified_count,
      'anomalous_shifts_count', v_anomalous_count
    ),
    'staff_summary', v_staff_summary,
    'shifts', v_shifts
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_monthly_timesheet_summary(
  p_club_id uuid,
  p_year integer,
  p_month integer
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
  v_current_rate NUMERIC(12,0) := 0;
  v_shifts_count INT := 0;
  v_open_count INT := 0;
  v_total_minutes NUMERIC(14,2) := 0;
  v_estimated_pay NUMERIC(14,0) := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_year IS NULL OR p_month IS NULL OR p_year < 2020 OR p_year > 2100 OR p_month < 1 OR p_month > 12 THEN
    RAISE EXCEPTION 'INVALID_YEAR_MONTH';
  END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'VENUE_HOST_ONLY'; END IF;

  v_start := make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'Asia/Ho_Chi_Minh');
  v_end := v_start + interval '1 month';

  SELECT COALESCE(vs.hourly_rate_vnd, 0)::numeric(12,0)
  INTO v_current_rate
  FROM public.venue_staff vs
  WHERE vs.club_id = p_club_id AND vs.user_id = v_uid
  LIMIT 1;

  SELECT
    COUNT(*) FILTER (WHERE sh.status IN ('closed', 'verified'))::int,
    COUNT(*) FILTER (WHERE sh.status = 'open')::int,
    COALESCE(SUM(
      CASE WHEN sh.status IN ('closed', 'verified') AND sh.clock_out_at IS NOT NULL AND sh.clock_out_at > sh.clock_in_at
        THEN ROUND((EXTRACT(EPOCH FROM (sh.clock_out_at - sh.clock_in_at)) / 60.0)::numeric, 2)
        ELSE 0::numeric
      END
    ), 0)::numeric(14,2),
    COALESCE(SUM(
      CASE WHEN sh.status IN ('closed', 'verified') AND sh.clock_out_at IS NOT NULL AND sh.clock_out_at > sh.clock_in_at
        THEN ROUND(((EXTRACT(EPOCH FROM (sh.clock_out_at - sh.clock_in_at)) / 3600.0) * COALESCE(sh.hourly_rate_snapshot, v_current_rate, 0))::numeric)
        ELSE 0::numeric
      END
    ), 0)::numeric(14,0)
  INTO v_shifts_count, v_open_count, v_total_minutes, v_estimated_pay
  FROM public.venue_staff_shifts sh
  WHERE sh.club_id = p_club_id
    AND sh.user_id = v_uid
    AND sh.clock_in_at >= v_start
    AND sh.clock_in_at < v_end;

  RETURN jsonb_build_object(
    'year', p_year,
    'month', p_month,
    'shifts_count', v_shifts_count,
    'open_shifts_count', v_open_count,
    'total_minutes', v_total_minutes,
    'total_hours', ROUND(v_total_minutes / 60.0, 2),
    'current_hourly_rate_vnd', COALESCE(v_current_rate, 0),
    'estimated_pay_vnd', v_estimated_pay
  );
END;
$function$;

-- ============================================================================
-- 6. UPGRADE upsert_venue_staff (8-ARG -> 9-ARG WITH p_hourly_rate_vnd)
-- ============================================================================

DROP FUNCTION IF EXISTS public.upsert_venue_staff(uuid, uuid, text, text, jsonb, text, text, boolean);

CREATE OR REPLACE FUNCTION public.upsert_venue_staff(
  p_club_id uuid,
  p_target_user_id uuid,
  p_staff_role text,
  p_display_title text DEFAULT NULL::text,
  p_permissions_override jsonb DEFAULT '{}'::jsonb,
  p_status text DEFAULT 'active'::text,
  p_hired_note text DEFAULT NULL::text,
  p_force_close_open_shift boolean DEFAULT false,
  p_hourly_rate_vnd numeric DEFAULT NULL::numeric
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_role TEXT := lower(btrim(COALESCE(p_staff_role, '')));
  v_status TEXT := lower(btrim(COALESCE(p_status, 'active')));
  v_override JSONB := public._sanitize_venue_permissions_override(p_permissions_override);
  v_is_top_admin BOOLEAN := false;
  v_existing public.venue_staff%ROWTYPE;
  v_has_existing BOOLEAN := false;
  v_open_shift public.venue_staff_shifts%ROWTYPE;
  v_force_closed_shift_id UUID := NULL;
  v_old_rate NUMERIC(12,0) := 0;
  v_new_rate NUMERIC(12,0) := 0;
  v_row public.venue_staff%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'VENUE_HOST_ONLY'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_staff') THEN RAISE EXCEPTION 'FORBIDDEN_MANAGE_STAFF'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);

  IF v_role NOT IN ('venue_manager', 'court_host', 'cashier', 'server') THEN RAISE EXCEPTION 'INVALID_STAFF_ROLE'; END IF;
  IF v_status NOT IN ('active', 'inactive') THEN RAISE EXCEPTION 'INVALID_STAFF_STATUS'; END IF;
  IF p_target_user_id IS NULL THEN RAISE EXCEPTION 'TARGET_USER_REQUIRED'; END IF;
  IF p_hourly_rate_vnd IS NOT NULL AND p_hourly_rate_vnd < 0 THEN RAISE EXCEPTION 'INVALID_HOURLY_RATE'; END IF;

  v_is_top_admin := public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid);
  IF NOT v_is_top_admin THEN
    IF public._is_club_owner_or_admin(p_club_id, p_target_user_id) THEN RAISE EXCEPTION 'FORBIDDEN_CANNOT_MANAGE_OWNER_OR_ADMIN'; END IF;
    IF v_role = 'venue_manager' THEN RAISE EXCEPTION 'FORBIDDEN_CANNOT_ASSIGN_VENUE_MANAGER'; END IF;
    IF p_hourly_rate_vnd IS NOT NULL THEN RAISE EXCEPTION 'FORBIDDEN_OWNER_OR_ADMIN_ONLY'; END IF;
  END IF;

  SELECT * INTO v_existing FROM public.venue_staff WHERE club_id = p_club_id AND user_id = p_target_user_id FOR UPDATE;
  v_has_existing := FOUND;
  IF v_has_existing THEN
    v_old_rate := COALESCE(v_existing.hourly_rate_vnd, 0);
    IF NOT v_is_top_admin AND v_existing.staff_role = 'venue_manager' THEN
      RAISE EXCEPTION 'FORBIDDEN_CANNOT_MANAGE_VENUE_MANAGER';
    END IF;
  END IF;

  v_new_rate := CASE
    WHEN p_hourly_rate_vnd IS NOT NULL THEN ROUND(p_hourly_rate_vnd)::numeric(12,0)
    ELSE v_old_rate
  END;

  IF v_status = 'inactive' THEN
    SELECT * INTO v_open_shift FROM public.venue_staff_shifts WHERE club_id = p_club_id AND user_id = p_target_user_id AND status = 'open' FOR UPDATE;
    IF FOUND THEN
      IF NOT COALESCE(p_force_close_open_shift, false) THEN RAISE EXCEPTION 'STAFF_HAS_OPEN_SHIFT'; END IF;
      v_force_closed_shift_id := v_open_shift.id;
      UPDATE public.venue_staff_shifts
      SET status = 'closed', clock_out_at = now(), handover_note = COALESCE(NULLIF(btrim(handover_note), ''), 'Đóng ca tự động khi tạm khóa nhân viên.'), updated_at = now()
      WHERE id = v_open_shift.id;
    END IF;
  END IF;

  INSERT INTO public.venue_staff (
    club_id, user_id, staff_role, display_title, permissions_override, status, hired_note,
    hourly_rate_vnd, added_by, deactivated_at, deactivated_by, updated_at
  )
  VALUES (
    p_club_id, p_target_user_id, v_role, NULLIF(left(btrim(COALESCE(p_display_title, '')), 80), ''), v_override, v_status,
    NULLIF(left(btrim(COALESCE(p_hired_note, '')), 300), ''), v_new_rate, v_uid,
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
    hourly_rate_vnd = CASE WHEN p_hourly_rate_vnd IS NOT NULL THEN v_new_rate ELSE public.venue_staff.hourly_rate_vnd END,
    deactivated_at = CASE WHEN EXCLUDED.status = 'inactive' THEN now() ELSE NULL END,
    deactivated_by = CASE WHEN EXCLUDED.status = 'inactive' THEN v_uid ELSE NULL END,
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, v_uid,
    CASE WHEN v_status = 'inactive' THEN 'venue_staff_deactivated' ELSE 'venue_staff_upserted' END,
    'venue_staff', v_row.id,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'staff_role', v_row.staff_role,
      'display_title', v_row.display_title,
      'permissions_override', v_row.permissions_override,
      'status', v_row.status,
      'force_closed_shift_id', v_force_closed_shift_id
    )
  );

  IF p_hourly_rate_vnd IS NOT NULL AND (NOT v_has_existing OR v_new_rate IS DISTINCT FROM v_old_rate) THEN
    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      p_club_id, v_uid, 'update_venue_staff_hourly_rate', 'venue_staff', v_row.id,
      jsonb_build_object(
        'target_user_id', p_target_user_id,
        'old_value', v_old_rate,
        'new_value', v_new_rate,
        'reason', COALESCE(NULLIF(left(btrim(COALESCE(p_hired_note, '')), 200), ''), 'Cập nhật đơn giá lương/giờ')
      )
    );
  END IF;

  RETURN to_jsonb(v_row);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_adjust_venue_shift_time(uuid, timestamptz, timestamptz, text, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_club_monthly_timesheet(uuid, integer, integer, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_monthly_timesheet_summary(uuid, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upsert_venue_staff(uuid, uuid, text, text, jsonb, text, text, boolean, numeric) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_adjust_venue_shift_time(uuid, timestamptz, timestamptz, text, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_club_monthly_timesheet(uuid, integer, integer, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_monthly_timesheet_summary(uuid, integer, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_venue_staff(uuid, uuid, text, text, jsonb, text, text, boolean, numeric) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
