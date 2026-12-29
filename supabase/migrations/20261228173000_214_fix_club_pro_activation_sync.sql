-- ============================================================================
-- Migration 214: Fix Club Pro Activation Sync Between /admin, /admin/saas, DB & VenueHostClubWorkspace
-- 100% Additive-Only • Preserves All Existing RPC Signatures
-- ============================================================================

-- 1. Ensure 'pro' and 'enterprise' plan configs always enable venue_court_management
UPDATE public.club_plan_configs
SET features = jsonb_set(COALESCE(features, '{}'::jsonb), '{venue_court_management}', 'true'::jsonb, true),
    updated_at = now()
WHERE plan_code IN ('pro', 'enterprise')
  AND COALESCE((features ->> 'venue_court_management')::boolean, false) = false;

-- 2. Normalize any legacy 'club_pro' rows in club_entitlements -> 'pro'
UPDATE public.club_entitlements
SET plan_code = 'pro', updated_at = now()
WHERE lower(btrim(plan_code)) = 'club_pro';

-- 3. Backfill split-brain clubs where legacy club_subscriptions says active 'club_pro'
--    while club_entitlements remained 'free' (fixes Club 'Test': 3585b842-f8a2-4fd4-98f8-2633ae7ce9af)
INSERT INTO public.club_entitlements (
  club_id, plan_code, status, is_trial, starts_at, expires_at,
  feature_overrides, limit_overrides, format_overrides, admin_note, updated_at
)
SELECT
  cs.club_id,
  'pro',
  'active',
  false,
  COALESCE(cs.created_at, now()),
  cs.expires_at,
  '{}'::jsonb,
  '{}'::jsonb,
  '{}'::jsonb,
  'Auto-synced from active club_subscriptions (migration 214)',
  now()
FROM public.club_subscriptions cs
LEFT JOIN public.club_entitlements ce ON ce.club_id = cs.club_id
WHERE cs.plan = 'club_pro'
  AND cs.status = 'active'
  AND (cs.expires_at IS NULL OR cs.expires_at > now())
  AND (ce.club_id IS NULL OR lower(btrim(ce.plan_code)) = 'free')
ON CONFLICT (club_id) DO UPDATE SET
  plan_code = 'pro',
  status = 'active',
  is_trial = false,
  expires_at = EXCLUDED.expires_at,
  feature_overrides = public.club_entitlements.feature_overrides - 'venue_court_management',
  admin_note = COALESCE(public.club_entitlements.admin_note, EXCLUDED.admin_note),
  updated_at = now();

-- Ensure no accidental venue_court_management=false override blocks active Pro venue_host clubs
UPDATE public.club_entitlements ce
SET feature_overrides = ce.feature_overrides - 'venue_court_management',
    updated_at = now()
FROM public.clubs c
WHERE c.id = ce.club_id
  AND c.club_type = 'venue_host'
  AND lower(btrim(ce.plan_code)) IN ('pro', 'enterprise')
  AND ce.status IN ('active', 'trial', 'grace')
  AND (ce.expires_at IS NULL OR ce.expires_at > now())
  AND ce.feature_overrides ? 'venue_court_management'
  AND (ce.feature_overrides ->> 'venue_court_management') = 'false';

-- 4. Sync clubs.is_venue_owner = true for active Pro venue_host clubs
UPDATE public.clubs c
SET is_venue_owner = true, updated_at = now()
FROM public.club_entitlements ce
WHERE ce.club_id = c.id
  AND c.club_type = 'venue_host'
  AND lower(btrim(ce.plan_code)) IN ('pro', 'enterprise')
  AND ce.status IN ('active', 'trial', 'grace')
  AND (ce.expires_at IS NULL OR ce.expires_at > now())
  AND COALESCE(c.is_venue_owner, false) = false;

-- Record audit log for Club Test sync
INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
SELECT
  c.id,
  NULL,
  'club_pro_entitlement_synced_migration_214',
  'club',
  c.id,
  jsonb_build_object('slug', c.slug, 'plan_code', 'pro', 'status', 'active', 'is_venue_owner', c.is_venue_owner)
FROM public.clubs c
WHERE c.id = '3585b842-f8a2-4fd4-98f8-2633ae7ce9af';

-- 5. Harden get_club_effective_entitlements (normalizes 'club_pro' -> 'pro', allows Super Admin, exact expiry math)
CREATE OR REPLACE FUNCTION public.get_club_effective_entitlements(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_ent RECORD;
  v_plan_code TEXT := 'free';
  v_status TEXT := 'active';
  v_starts_at TIMESTAMPTZ := now();
  v_expires_at TIMESTAMPTZ := NULL;
  v_is_trial BOOLEAN := false;
  v_trial_started_at TIMESTAMPTZ := NULL;
  v_trial_expired BOOLEAN := false;
  v_trial_days_remaining INT := 0;
  v_is_expired BOOLEAN := false;
  v_effective_plan TEXT := 'free';
  v_cfg RECORD;
  v_base_features JSONB := '{}'::jsonb;
  v_base_limits JSONB := '{}'::jsonb;
  v_base_formats JSONB := '{}'::jsonb;
  v_feature_overrides JSONB := '{}'::jsonb;
  v_limit_overrides JSONB := '{}'::jsonb;
  v_format_overrides JSONB := '{}'::jsonb;
  v_final_features JSONB := '{}'::jsonb;
  v_final_limits JSONB := '{}'::jsonb;
  v_final_formats JSONB := '{}'::jsonb;
  v_active_tour_count INT := 0;
  v_k TEXT;
  v_v JSONB;
  v_admin_note TEXT := NULL;
  v_updated_at TIMESTAMPTZ := now();
BEGIN
  IF p_club_id IS NULL THEN RAISE EXCEPTION 'INVALID_CLUB_ID'; END IF;
  IF v_uid IS NOT NULL AND NOT (
    public.is_platform_admin()
    OR public.is_club_member(p_club_id)
    OR public.is_active_venue_staff(p_club_id)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_OR_ADMIN_ONLY';
  END IF;

  SELECT
    ce.plan_code, ce.status, ce.starts_at, ce.expires_at,
    ce.is_trial, ce.trial_started_at,
    ce.feature_overrides, ce.limit_overrides, ce.format_overrides,
    ce.admin_note, ce.updated_at
  INTO v_ent
  FROM public.club_entitlements ce
  WHERE ce.club_id = p_club_id
  ORDER BY ce.updated_at DESC NULLS LAST
  LIMIT 1;

  IF FOUND THEN
    v_plan_code := lower(btrim(COALESCE(v_ent.plan_code, 'free')));
    IF v_plan_code = 'club_pro' THEN v_plan_code := 'pro'; END IF;
    v_status := lower(btrim(COALESCE(v_ent.status, 'active')));
    v_starts_at := v_ent.starts_at;
    v_expires_at := v_ent.expires_at;
    v_is_trial := COALESCE(v_ent.is_trial, false);
    v_trial_started_at := v_ent.trial_started_at;
    v_feature_overrides := COALESCE(v_ent.feature_overrides, '{}'::jsonb);
    v_limit_overrides := COALESCE(v_ent.limit_overrides, '{}'::jsonb);
    v_format_overrides := COALESCE(v_ent.format_overrides, '{}'::jsonb);
    v_admin_note := v_ent.admin_note;
    v_updated_at := COALESCE(v_ent.updated_at, now());
  END IF;

  v_is_expired := (
    v_plan_code <> 'free'
    AND (
      v_status IN ('expired', 'suspended')
      OR (v_expires_at IS NOT NULL AND v_expires_at <= now())
    )
  );
  v_trial_expired := (
    v_is_trial
    AND (
      v_status IN ('expired', 'suspended')
      OR (v_expires_at IS NOT NULL AND v_expires_at <= now())
    )
  );

  IF v_is_trial AND v_expires_at IS NOT NULL AND v_expires_at > now() AND v_status IN ('active', 'trial', 'grace') THEN
    v_trial_days_remaining := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_expires_at - now())) / 86400.0)::int);
  ELSE
    v_trial_days_remaining := 0;
  END IF;

  v_effective_plan := CASE WHEN v_status = 'suspended' OR v_is_expired THEN 'free' ELSE v_plan_code END;

  SELECT display_name, monthly_price_vnd, features, limits, allowed_tournament_formats
  INTO v_cfg
  FROM public.club_plan_configs
  WHERE plan_code = v_effective_plan;

  v_base_features := COALESCE(v_cfg.features, '{}'::jsonb);
  v_base_limits := COALESCE(v_cfg.limits, '{}'::jsonb);
  v_base_formats := COALESCE(v_cfg.allowed_tournament_formats, '{}'::jsonb);
  v_final_features := v_base_features;
  v_final_limits := v_base_limits;
  v_final_formats := v_base_formats;

  IF v_status IN ('active', 'trial', 'grace') AND NOT v_is_expired THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(v_feature_overrides) LOOP
      IF public._is_valid_club_feature_key(v_k) AND jsonb_typeof(v_v) = 'boolean' THEN
        v_final_features := jsonb_set(v_final_features, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(v_limit_overrides) LOOP
      IF jsonb_typeof(v_v) = 'number' THEN
        v_final_limits := jsonb_set(v_final_limits, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(v_format_overrides) LOOP
      IF public._is_valid_tournament_format_key(v_k) AND jsonb_typeof(v_v) = 'boolean' THEN
        v_final_formats := jsonb_set(v_final_formats, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;
  END IF;

  SELECT COUNT(*)::int INTO v_active_tour_count
  FROM public.tournaments t
  WHERE t.club_id = p_club_id AND t.status::text NOT IN ('completed', 'cancelled');

  RETURN jsonb_build_object(
    'club_id', p_club_id,
    'plan_code', v_plan_code,
    'effective_plan', v_effective_plan,
    'display_name', COALESCE(v_cfg.display_name, 'CLB Miễn phí (Free)'),
    'monthly_price_vnd', COALESCE(v_cfg.monthly_price_vnd, 0),
    'status', v_status,
    'starts_at', v_starts_at,
    'expires_at', v_expires_at,
    'is_expired', v_is_expired,
    'is_trial', v_is_trial,
    'trial_started_at', v_trial_started_at,
    'trial_days_remaining', v_trial_days_remaining,
    'trial_expired', v_trial_expired,
    'features', v_final_features,
    'limits', v_final_limits,
    'allowed_tournament_formats', v_final_formats,
    'feature_overrides', v_feature_overrides,
    'limit_overrides', v_limit_overrides,
    'format_overrides', v_format_overrides,
    'active_tournaments_count', v_active_tour_count,
    'admin_note', v_admin_note,
    'updated_at', v_updated_at
  );
END;
$function$;

-- 6. Harden has_club_feature with identical normalization & expiry formula
CREATE OR REPLACE FUNCTION public.has_club_feature(p_club_id uuid, p_feature_key text)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_clean_key TEXT := NULLIF(BTRIM(COALESCE(p_feature_key, '')), '');
  v_ent RECORD;
  v_plan_code TEXT := 'free';
  v_status TEXT := 'active';
  v_expires_at TIMESTAMPTZ := NULL;
  v_is_expired BOOLEAN := false;
  v_effective_plan TEXT := 'free';
  v_feature_over JSONB := '{}'::jsonb;
  v_base_features JSONB := '{}'::jsonb;
BEGIN
  IF p_club_id IS NULL OR v_clean_key IS NULL THEN RETURN false; END IF;
  IF NOT public._is_valid_club_feature_key(v_clean_key) THEN RETURN false; END IF;

  SELECT ce.plan_code, ce.status, ce.expires_at, ce.feature_overrides
  INTO v_ent
  FROM public.club_entitlements ce
  WHERE ce.club_id = p_club_id
  ORDER BY ce.updated_at DESC NULLS LAST
  LIMIT 1;

  IF FOUND THEN
    v_plan_code := lower(btrim(COALESCE(v_ent.plan_code, 'free')));
    IF v_plan_code = 'club_pro' THEN v_plan_code := 'pro'; END IF;
    v_status := lower(btrim(COALESCE(v_ent.status, 'active')));
    v_expires_at := v_ent.expires_at;
    v_feature_over := COALESCE(v_ent.feature_overrides, '{}'::jsonb);
  END IF;

  v_is_expired := (
    v_plan_code <> 'free'
    AND (
      v_status IN ('expired', 'suspended')
      OR (v_expires_at IS NOT NULL AND v_expires_at <= now())
    )
  );

  IF v_status = 'suspended' OR v_is_expired THEN
    v_effective_plan := 'free';
  ELSE
    v_effective_plan := v_plan_code;
  END IF;

  SELECT COALESCE(features, '{}'::jsonb)
  INTO v_base_features
  FROM public.club_plan_configs
  WHERE plan_code = v_effective_plan;

  IF v_status IN ('active', 'trial', 'grace')
     AND NOT v_is_expired
     AND v_feature_over ? v_clean_key
     AND jsonb_typeof(v_feature_over -> v_clean_key) = 'boolean' THEN
    RETURN (v_feature_over ->> v_clean_key)::boolean;
  END IF;

  RETURN COALESCE((v_base_features ->> v_clean_key)::boolean, false);
END;
$function$;

-- 7. Upgrade admin_set_club_entitlement: normalize 'club_pro'->'pro', force is_trial=false on paid, auto-sync clubs.is_venue_owner
CREATE OR REPLACE FUNCTION public.admin_set_club_entitlement(
  p_club_id uuid,
  p_plan_code text,
  p_status text DEFAULT 'active'::text,
  p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_feature_overrides jsonb DEFAULT '{}'::jsonb,
  p_limit_overrides jsonb DEFAULT '{}'::jsonb,
  p_admin_note text DEFAULT NULL::text,
  p_format_overrides jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := (SELECT auth.uid());
  v_now TIMESTAMPTZ := now();
  v_clean_plan TEXT := lower(btrim(COALESCE(p_plan_code, 'free')));
  v_clean_status TEXT := lower(btrim(COALESCE(p_status, 'active')));
  v_clean_note TEXT := NULLIF(btrim(COALESCE(p_admin_note, '')), '');
  v_is_trial BOOLEAN;
  v_club RECORD;
  v_before RECORD;
  v_valid_f_over JSONB := '{}'::jsonb;
  v_valid_l_over JSONB := '{}'::jsonb;
  v_valid_fmt_over JSONB := '{}'::jsonb;
  v_k TEXT;
  v_v JSONB;
  v_sub_plan TEXT;
  v_sub_status TEXT;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY'; END IF;
  IF p_club_id IS NULL THEN RAISE EXCEPTION 'INVALID_CLUB_ID'; END IF;
  IF v_clean_plan = 'club_pro' THEN v_clean_plan := 'pro'; END IF;
  IF v_clean_plan NOT IN ('free', 'pro', 'enterprise') THEN RAISE EXCEPTION 'INVALID_PLAN_CODE'; END IF;
  IF v_clean_status NOT IN ('active', 'trial', 'grace', 'expired', 'suspended') THEN RAISE EXCEPTION 'INVALID_ENTITLEMENT_STATUS'; END IF;
  v_is_trial := (v_clean_plan IN ('pro', 'enterprise') AND v_clean_status = 'trial');

  SELECT id, name, slug, club_type, is_venue_owner INTO v_club FROM public.clubs WHERE id = p_club_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLUB_NOT_FOUND'; END IF;

  SELECT plan_code, status, expires_at, is_trial, feature_overrides, limit_overrides, format_overrides
  INTO v_before
  FROM public.club_entitlements
  WHERE club_id = p_club_id;

  IF p_feature_overrides IS NOT NULL AND jsonb_typeof(p_feature_overrides) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_feature_overrides) LOOP
      IF NOT public._is_valid_club_feature_key(v_k) THEN RAISE EXCEPTION 'INVALID_FEATURE_OVERRIDE_KEY: %', v_k; END IF;
      IF jsonb_typeof(v_v) = 'boolean' THEN v_valid_f_over := jsonb_set(v_valid_f_over, ARRAY[v_k], v_v, true); END IF;
    END LOOP;
  END IF;

  IF p_limit_overrides IS NOT NULL AND jsonb_typeof(p_limit_overrides) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_limit_overrides) LOOP
      IF v_k IN ('max_members', 'max_active_tournaments', 'max_courts_per_tournament', 'max_storage_mb') AND jsonb_typeof(v_v) = 'number' THEN
        v_valid_l_over := jsonb_set(v_valid_l_over, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;
  END IF;

  IF p_format_overrides IS NULL THEN
    v_valid_fmt_over := COALESCE(v_before.format_overrides, '{}'::jsonb);
  ELSIF jsonb_typeof(p_format_overrides) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_format_overrides) LOOP
      IF NOT public._is_valid_tournament_format_key(v_k) THEN RAISE EXCEPTION 'INVALID_TOURNAMENT_FORMAT_KEY: %', v_k; END IF;
      IF jsonb_typeof(v_v) <> 'boolean' THEN RAISE EXCEPTION 'INVALID_TOURNAMENT_FORMAT_VALUE_TYPE: %', v_k; END IF;
      v_valid_fmt_over := jsonb_set(v_valid_fmt_over, ARRAY[v_k], v_v, true);
    END LOOP;
  END IF;

  INSERT INTO public.club_entitlements (
    club_id, plan_code, status, is_trial, trial_started_at, starts_at, expires_at,
    trial_notified_2d_at, trial_notified_1d_at, feature_overrides, limit_overrides,
    format_overrides, admin_note, updated_by, updated_at
  ) VALUES (
    p_club_id, v_clean_plan, v_clean_status, v_is_trial,
    CASE WHEN v_is_trial THEN v_now ELSE NULL END, v_now, p_expires_at,
    NULL, NULL, v_valid_f_over, v_valid_l_over,
    v_valid_fmt_over, v_clean_note, v_actor_id, v_now
  )
  ON CONFLICT (club_id) DO UPDATE SET
    plan_code = EXCLUDED.plan_code,
    status = EXCLUDED.status,
    is_trial = EXCLUDED.is_trial,
    trial_started_at = CASE WHEN EXCLUDED.is_trial THEN COALESCE(public.club_entitlements.trial_started_at, v_now) ELSE NULL END,
    expires_at = EXCLUDED.expires_at,
    trial_notified_2d_at = NULL,
    trial_notified_1d_at = NULL,
    feature_overrides = EXCLUDED.feature_overrides,
    limit_overrides = EXCLUDED.limit_overrides,
    format_overrides = EXCLUDED.format_overrides,
    admin_note = EXCLUDED.admin_note,
    updated_by = EXCLUDED.updated_by,
    updated_at = EXCLUDED.updated_at;

  -- Keep legacy club_subscriptions table strictly synchronized
  v_sub_plan := CASE WHEN v_clean_plan IN ('pro', 'enterprise') THEN 'club_pro' ELSE 'free' END;
  v_sub_status := CASE
    WHEN v_clean_status IN ('active', 'trial', 'grace') AND (p_expires_at IS NULL OR p_expires_at > v_now) THEN 'active'
    ELSE 'expired'
  END;
  IF EXISTS (SELECT 1 FROM public.club_subscriptions WHERE club_id = p_club_id) THEN
    UPDATE public.club_subscriptions
    SET plan = v_sub_plan, status = v_sub_status, expires_at = p_expires_at, activated_by = v_actor_id
    WHERE club_id = p_club_id;
  ELSE
    INSERT INTO public.club_subscriptions (club_id, plan, status, expires_at, activated_by)
    VALUES (p_club_id, v_sub_plan, v_sub_status, p_expires_at, v_actor_id);
  END IF;

  -- Auto-sync clubs.is_venue_owner = true for active venue_host Pro clubs
  IF v_club.club_type = 'venue_host' AND public.has_club_feature(p_club_id, 'venue_court_management') THEN
    UPDATE public.clubs SET is_venue_owner = true, updated_at = v_now
    WHERE id = p_club_id AND COALESCE(is_venue_owner, false) = false;
  END IF;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, NULL, v_actor_id, 'super_admin_update_club_entitlement', 'club', p_club_id,
    jsonb_build_object(
      'club_name', v_club.name,
      'before_plan_code', v_before.plan_code, 'after_plan_code', v_clean_plan,
      'before_status', v_before.status, 'after_status', v_clean_status,
      'before_is_trial', v_before.is_trial, 'after_is_trial', v_is_trial,
      'before_expires_at', v_before.expires_at, 'after_expires_at', p_expires_at,
      'admin_note', v_clean_note
    )
  );

  RETURN public.get_club_effective_entitlements(p_club_id);
END;
$function$;

-- 8. Fix admin_list_clubs to read authoritative get_club_effective_entitlements instead of legacy club_subscriptions
CREATE OR REPLACE FUNCTION public.admin_list_clubs(
  p_search text DEFAULT NULL::text,
  p_plan text DEFAULT 'all'::text,
  p_limit integer DEFAULT 30,
  p_offset integer DEFAULT 0,
  p_region_city text DEFAULT NULL::text,
  p_club_type text DEFAULT 'all'::text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_search TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_plan TEXT := COALESCE(NULLIF(TRIM(p_plan), ''), 'all');
  v_club_type TEXT := lower(COALESCE(NULLIF(TRIM(p_club_type), ''), 'all'));
  v_region_raw TEXT := NULLIF(TRIM(COALESCE(p_region_city, '')), '');
  v_region_norm TEXT := NULL;
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_today DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_total INTEGER := 0;
  v_archived_count INTEGER := 0;
  v_items JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY'; END IF;
  IF v_region_raw IS NOT NULL AND v_region_raw <> 'all' AND v_region_raw <> '__unlocated__' THEN
    v_region_norm := lower(trim(COALESCE(public.normalize_vn_city_name(v_region_raw), v_region_raw)));
  END IF;
  SELECT COUNT(*)::int INTO v_archived_count FROM public.clubs c WHERE c.deleted_at IS NOT NULL OR COALESCE(c.status, 'active') = 'archived';

  WITH club_rows AS (
    SELECT
      c.id, c.name, c.slug, c.logo_url, c.created_at, c.created_by, c.deleted_at, c.archived_at,
      COALESCE(c.status, 'active') AS club_status, c.club_type, c.is_venue_owner, c.planned_court_count, c.venue_address,
      c.location_label, public.normalize_vn_city_name(c.region_city) AS region_city, c.region_district,
      c.home_venue_id, c.home_venue_name, c.home_maps_url, c.lat, c.lng, c.location_source, (c.lat IS NOT NULL AND c.lng IS NOT NULL) AS has_geo_pin,
      COALESCE(NULLIF(TRIM(op.display_name), ''), NULLIF(TRIM(op.full_name), ''), NULLIF(TRIM(op.name), ''), 'Chủ CLB') AS owner_name,
      au.email AS owner_email,
      CASE WHEN (eff.ent ->> 'effective_plan') IN ('pro', 'enterprise') THEN 'club_pro' ELSE 'free' END AS plan,
      COALESCE(eff.ent ->> 'plan_code', 'free') AS plan_code,
      COALESCE(eff.ent ->> 'effective_plan', 'free') AS effective_plan,
      COALESCE((eff.ent ->> 'is_expired')::boolean, false) AS is_expired,
      COALESCE((eff.ent ->> 'is_trial')::boolean, false) AS is_trial,
      COALESCE((eff.ent ->> 'trial_days_remaining')::int, 0) AS trial_days_remaining,
      COALESCE((eff.ent ->> 'trial_expired')::boolean, false) AS trial_expired,
      COALESCE(eff.ent ->> 'status', 'active') AS subscription_status,
      (eff.ent ->> 'expires_at')::timestamptz AS expires_at,
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'active'), 0) AS member_count,
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'pending'), 0) AS pending_member_count,
      COALESCE((SELECT COUNT(*)::int FROM public.tournaments t WHERE t.club_id = c.id), 0) AS tournament_count,
      COALESCE((SELECT COUNT(*)::int FROM public.tournaments t WHERE t.club_id = c.id AND t.status::text IN ('in_progress', 'registration_open', 'active', 'live')), 0) AS active_tournament_count,
      COALESCE((SELECT COUNT(*)::int FROM public.players pl WHERE pl.club_id = c.id AND pl.profile_id IS NULL AND pl.is_archived = false), 0) AS ghost_player_count,
      COALESCE((SELECT COUNT(*)::int FROM public.club_courts ct WHERE ct.club_id = c.id AND ct.is_active = true), 0) AS active_courts_count,
      COALESCE((SELECT COUNT(*)::int FROM public.social_sessions ss WHERE ss.club_id = c.id AND ss.status IN ('open', 'in_progress') AND ss.session_date >= v_today), 0) AS open_social_sessions_count
    FROM public.clubs c
    LEFT JOIN public.profiles op ON op.id = c.created_by
    LEFT JOIN auth.users au ON au.id = c.created_by
    LEFT JOIN LATERAL (SELECT public.get_club_effective_entitlements(c.id) AS ent) eff ON true
    WHERE (CASE WHEN v_plan = 'archived' THEN (c.deleted_at IS NOT NULL OR COALESCE(c.status, 'active') = 'archived') ELSE (c.deleted_at IS NULL AND COALESCE(c.status, 'active') <> 'archived') END)
      AND (v_club_type = 'all' OR c.club_type = v_club_type)
      AND (v_search IS NULL OR c.name ILIKE '%' || v_search || '%' OR c.slug ILIKE '%' || v_search || '%' OR COALESCE(c.location_label, '') ILIKE '%' || v_search || '%' OR COALESCE(c.venue_address, '') ILIKE '%' || v_search || '%' OR COALESCE(c.home_venue_name, '') ILIKE '%' || v_search || '%' OR COALESCE(c.region_city, '') ILIKE '%' || v_search || '%' OR COALESCE(op.display_name, op.full_name, op.name, '') ILIKE '%' || v_search || '%' OR COALESCE(au.email, '') ILIKE '%' || v_search || '%')
      AND (v_region_raw IS NULL OR v_region_raw = 'all' OR (v_region_raw = '__unlocated__' AND (c.lat IS NULL OR c.lng IS NULL)) OR (v_region_norm IS NOT NULL AND lower(trim(COALESCE(public.normalize_vn_city_name(c.region_city), ''))) = v_region_norm))
  ), filtered AS (
    SELECT * FROM club_rows WHERE v_plan IN ('all', 'archived') OR plan = v_plan
  )
  SELECT COUNT(*)::int INTO v_total FROM filtered;

  WITH club_rows AS (
    SELECT
      c.id, c.name, c.slug, c.logo_url, c.created_at, c.created_by, c.deleted_at, c.archived_at,
      COALESCE(c.status, 'active') AS club_status, c.club_type, c.is_venue_owner, c.planned_court_count, c.venue_address,
      c.location_label, public.normalize_vn_city_name(c.region_city) AS region_city, c.region_district,
      c.home_venue_id, c.home_venue_name, c.home_maps_url, c.lat, c.lng, c.location_source, (c.lat IS NOT NULL AND c.lng IS NOT NULL) AS has_geo_pin,
      COALESCE(NULLIF(TRIM(op.display_name), ''), NULLIF(TRIM(op.full_name), ''), NULLIF(TRIM(op.name), ''), 'Chủ CLB') AS owner_name,
      au.email AS owner_email,
      CASE WHEN (eff.ent ->> 'effective_plan') IN ('pro', 'enterprise') THEN 'club_pro' ELSE 'free' END AS plan,
      COALESCE(eff.ent ->> 'plan_code', 'free') AS plan_code,
      COALESCE(eff.ent ->> 'effective_plan', 'free') AS effective_plan,
      COALESCE((eff.ent ->> 'is_expired')::boolean, false) AS is_expired,
      COALESCE((eff.ent ->> 'is_trial')::boolean, false) AS is_trial,
      COALESCE((eff.ent ->> 'trial_days_remaining')::int, 0) AS trial_days_remaining,
      COALESCE((eff.ent ->> 'trial_expired')::boolean, false) AS trial_expired,
      COALESCE(eff.ent ->> 'status', 'active') AS subscription_status,
      (eff.ent ->> 'expires_at')::timestamptz AS expires_at,
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'active'), 0) AS member_count,
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'pending'), 0) AS pending_member_count,
      COALESCE((SELECT COUNT(*)::int FROM public.tournaments t WHERE t.club_id = c.id), 0) AS tournament_count,
      COALESCE((SELECT COUNT(*)::int FROM public.tournaments t WHERE t.club_id = c.id AND t.status::text IN ('in_progress', 'registration_open', 'active', 'live')), 0) AS active_tournament_count,
      COALESCE((SELECT COUNT(*)::int FROM public.players pl WHERE pl.club_id = c.id AND pl.profile_id IS NULL AND pl.is_archived = false), 0) AS ghost_player_count,
      COALESCE((SELECT COUNT(*)::int FROM public.club_courts ct WHERE ct.club_id = c.id AND ct.is_active = true), 0) AS active_courts_count,
      COALESCE((SELECT COUNT(*)::int FROM public.social_sessions ss WHERE ss.club_id = c.id AND ss.status IN ('open', 'in_progress') AND ss.session_date >= v_today), 0) AS open_social_sessions_count
    FROM public.clubs c
    LEFT JOIN public.profiles op ON op.id = c.created_by
    LEFT JOIN auth.users au ON au.id = c.created_by
    LEFT JOIN LATERAL (SELECT public.get_club_effective_entitlements(c.id) AS ent) eff ON true
    WHERE (CASE WHEN v_plan = 'archived' THEN (c.deleted_at IS NOT NULL OR COALESCE(c.status, 'active') = 'archived') ELSE (c.deleted_at IS NULL AND COALESCE(c.status, 'active') <> 'archived') END)
      AND (v_club_type = 'all' OR c.club_type = v_club_type)
      AND (v_search IS NULL OR c.name ILIKE '%' || v_search || '%' OR c.slug ILIKE '%' || v_search || '%' OR COALESCE(c.location_label, '') ILIKE '%' || v_search || '%' OR COALESCE(c.venue_address, '') ILIKE '%' || v_search || '%' OR COALESCE(c.home_venue_name, '') ILIKE '%' || v_search || '%' OR COALESCE(c.region_city, '') ILIKE '%' || v_search || '%' OR COALESCE(op.display_name, op.full_name, op.name, '') ILIKE '%' || v_search || '%' OR COALESCE(au.email, '') ILIKE '%' || v_search || '%')
      AND (v_region_raw IS NULL OR v_region_raw = 'all' OR (v_region_raw = '__unlocated__' AND (c.lat IS NULL OR c.lng IS NULL)) OR (v_region_norm IS NOT NULL AND lower(trim(COALESCE(public.normalize_vn_city_name(c.region_city), ''))) = v_region_norm))
  ), filtered AS (
    SELECT * FROM club_rows WHERE v_plan IN ('all', 'archived') OR plan = v_plan
    ORDER BY CASE WHEN v_plan = 'archived' THEN COALESCE(deleted_at, archived_at, created_at) END DESC NULLS LAST, member_count DESC, tournament_count DESC, created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(filtered)), '[]'::jsonb) INTO v_items FROM filtered;

  RETURN jsonb_build_object('items', v_items, 'total', v_total, 'limit', v_limit, 'offset', v_offset, 'archived_count', v_archived_count);
END;
$function$;

NOTIFY pgrst, 'reload schema';
