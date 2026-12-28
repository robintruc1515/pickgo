-- Migration 208: Auto 7-Day Club Pro Trial for New Venue-Host Clubs (1/User Anti-Abuse Lock)
-- 100% additive-only migration. Zero DROP statements.

-- 1. Immutable anti-abuse redemption table (UNIQUE per user_id; club_id SET NULL on hard delete)
CREATE TABLE IF NOT EXISTS public.club_trial_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  club_id UUID REFERENCES public.clubs(id) ON DELETE SET NULL,
  trial_type TEXT NOT NULL DEFAULT 'venue_host_pro_7d',
  duration_days INTEGER NOT NULL DEFAULT 7 CHECK (duration_days BETWEEN 1 AND 90),
  granted_by TEXT NOT NULL DEFAULT 'auto_signup' CHECK (granted_by IN ('auto_signup', 'auto_convert', 'platform_admin')),
  granted_by_admin_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id)
);

ALTER TABLE public.club_trial_redemptions ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.club_trial_redemptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.club_trial_redemptions TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'club_trial_redemptions'
      AND policyname = 'club_trial_redemptions_select_own_or_admin'
  ) THEN
    CREATE POLICY club_trial_redemptions_select_own_or_admin
      ON public.club_trial_redemptions
      FOR SELECT
      USING (user_id = (SELECT auth.uid()) OR public.is_platform_admin());
  END IF;
END $$;

-- 2. Additive columns on public.club_entitlements
ALTER TABLE public.club_entitlements
  ADD COLUMN IF NOT EXISTS is_trial BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS trial_notified_2d_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS trial_notified_1d_at TIMESTAMPTZ DEFAULT NULL;

-- 3. Check current user's trial eligibility
CREATE OR REPLACE FUNCTION public.get_my_venue_trial_eligibility()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_row public.club_trial_redemptions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_row
  FROM public.club_trial_redemptions
  WHERE user_id = v_uid
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'eligible', true,
      'already_used_at', NULL,
      'trial_expires_at', NULL,
      'trial_days', 7
    );
  END IF;

  RETURN jsonb_build_object(
    'eligible', false,
    'already_used_at', v_row.started_at,
    'trial_expires_at', v_row.expires_at,
    'trial_days', 7
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_my_venue_trial_eligibility() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_venue_trial_eligibility() TO authenticated, service_role;

-- 4. Internal atomic trial granter (service_role / internal SECURITY DEFINER callers only)
CREATE OR REPLACE FUNCTION public.grant_venue_host_pro_trial_internal(
  p_user_id uuid,
  p_club_id uuid,
  p_source text DEFAULT 'auto_signup'::text,
  p_planned_courts integer DEFAULT NULL::integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_source TEXT := CASE
    WHEN p_source IN ('auto_signup', 'auto_convert', 'platform_admin') THEN p_source
    ELSE 'auto_signup'
  END;
  v_club_name TEXT;
  v_existing_ent public.club_entitlements%ROWTYPE;
  v_trial_expires_at TIMESTAMPTZ;
  v_seeded INT := 0;
  v_half INT := 0;
  v_i INT := 0;
BEGIN
  IF p_user_id IS NULL OR p_club_id IS NULL THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'INVALID_ARGS', 'courts_seeded', 0);
  END IF;

  SELECT name INTO v_club_name FROM public.clubs WHERE id = p_club_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'CLUB_NOT_FOUND', 'courts_seeded', 0);
  END IF;

  -- Do not consume trial if club already has active non-trial paid Pro/Enterprise lasting >= 7 days (or lifetime)
  SELECT * INTO v_existing_ent
  FROM public.club_entitlements
  WHERE club_id = p_club_id;

  IF FOUND
     AND v_existing_ent.plan_code IN ('pro', 'enterprise')
     AND v_existing_ent.status = 'active'
     AND COALESCE(v_existing_ent.is_trial, false) = false
     AND (v_existing_ent.expires_at IS NULL OR v_existing_ent.expires_at > now() + interval '7 days') THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'ALREADY_HAS_PAID_PRO', 'courts_seeded', 0);
  END IF;

  INSERT INTO public.club_trial_redemptions (
    user_id,
    club_id,
    trial_type,
    duration_days,
    granted_by,
    started_at,
    expires_at
  ) VALUES (
    p_user_id,
    p_club_id,
    'venue_host_pro_7d',
    7,
    v_source,
    now(),
    now() + interval '7 days'
  )
  ON CONFLICT (user_id) DO NOTHING
  RETURNING expires_at INTO v_trial_expires_at;

  IF v_trial_expires_at IS NULL THEN
    RETURN jsonb_build_object('granted', false, 'reason', 'ALREADY_USED', 'courts_seeded', 0);
  END IF;

  INSERT INTO public.club_entitlements (
    club_id,
    plan_code,
    status,
    is_trial,
    trial_started_at,
    starts_at,
    expires_at,
    expiry_notified_7d_at,
    expiry_notified_3d_at,
    trial_notified_2d_at,
    trial_notified_1d_at,
    admin_note,
    updated_by,
    updated_at
  ) VALUES (
    p_club_id,
    'pro',
    'active',
    true,
    now(),
    now(),
    v_trial_expires_at,
    NULL,
    NULL,
    NULL,
    NULL,
    'Tự động tặng 7 ngày dùng thử CLB Pro (' || v_source || ')',
    p_user_id,
    now()
  )
  ON CONFLICT (club_id) DO UPDATE SET
    plan_code = 'pro',
    status = 'active',
    is_trial = true,
    trial_started_at = now(),
    starts_at = now(),
    expires_at = v_trial_expires_at,
    expiry_notified_7d_at = NULL,
    expiry_notified_3d_at = NULL,
    trial_notified_2d_at = NULL,
    trial_notified_1d_at = NULL,
    admin_note = 'Tự động tặng 7 ngày dùng thử CLB Pro (' || v_source || ')',
    updated_by = p_user_id,
    updated_at = now();

  -- Sync legacy club_subscriptions
  IF EXISTS (SELECT 1 FROM public.club_subscriptions WHERE club_id = p_club_id) THEN
    UPDATE public.club_subscriptions
    SET plan = 'club_pro', status = 'active', expires_at = v_trial_expires_at, activated_by = p_user_id
    WHERE club_id = p_club_id;
  ELSE
    INSERT INTO public.club_subscriptions (club_id, plan, status, expires_at, activated_by)
    VALUES (p_club_id, 'club_pro', 'active', v_trial_expires_at, p_user_id);
  END IF;

  -- Auto-seed sample courts if none exist yet and planned count is in 1..20
  IF p_planned_courts IS NOT NULL
     AND p_planned_courts BETWEEN 1 AND 20
     AND NOT EXISTS (SELECT 1 FROM public.club_courts WHERE club_id = p_club_id) THEN
    v_half := ceil(p_planned_courts / 2.0)::int;
    FOR v_i IN 1..p_planned_courts LOOP
      INSERT INTO public.club_courts (
        club_id, court_number, name, surface_type, status,
        min_skill_tier, max_skill_tier, hourly_rate, is_active, sort_order
      ) VALUES (
        p_club_id,
        v_i,
        'Sân ' || v_i::text,
        'outdoor_covered',
        'available',
        1,
        4,
        120000,
        true,
        v_i
      );
      v_seeded := v_seeded + 1;
    END LOOP;
  END IF;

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
  ) VALUES (
    p_user_id,
    p_user_id,
    p_club_id,
    'system',
    'club',
    'club_entitlement',
    p_club_id,
    '🎁 Tặng 7 ngày dùng thử CLB Pro!',
    format(
      'Chúc mừng! Cụm sân %s được tặng 7 ngày dùng thử gói CLB Pro miễn phí đến ngày %s.',
      COALESCE(v_club_name, ''),
      to_char(v_trial_expires_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY')
    ),
    '/clubs/' || p_club_id::text,
    jsonb_build_object(
      'is_trial', true,
      'source', v_source,
      'expires_at', v_trial_expires_at,
      'courts_seeded', v_seeded
    )
  );

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    p_user_id,
    'auto_grant_venue_pro_trial',
    'club',
    p_club_id,
    jsonb_build_object(
      'club_name', v_club_name,
      'source', v_source,
      'duration_days', 7,
      'expires_at', v_trial_expires_at,
      'courts_seeded', v_seeded
    )
  );

  RETURN jsonb_build_object(
    'granted', true,
    'expires_at', v_trial_expires_at,
    'courts_seeded', v_seeded
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.grant_venue_host_pro_trial_internal(uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_venue_host_pro_trial_internal(uuid, uuid, text, integer) TO service_role;

-- 5. Update get_club_effective_entitlements to expose is_trial, trial_started_at, trial_days_remaining, trial_expired
CREATE OR REPLACE FUNCTION public.get_club_effective_entitlements(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid                     UUID := (SELECT auth.uid());
  v_ent                     RECORD;
  v_plan_code               TEXT := 'free';
  v_status                  TEXT := 'active';
  v_starts_at               TIMESTAMPTZ := now();
  v_expires_at              TIMESTAMPTZ := NULL;
  v_is_trial                BOOLEAN := false;
  v_trial_started_at        TIMESTAMPTZ := NULL;
  v_trial_expired           BOOLEAN := false;
  v_trial_days_remaining    INT := 0;
  v_is_expired              BOOLEAN := false;
  v_effective_plan          TEXT := 'free';
  v_cfg                     RECORD;
  v_base_features           JSONB := '{}'::jsonb;
  v_base_limits             JSONB := '{}'::jsonb;
  v_base_formats            JSONB := '{}'::jsonb;
  v_feature_overrides       JSONB := '{}'::jsonb;
  v_limit_overrides         JSONB := '{}'::jsonb;
  v_format_overrides        JSONB := '{}'::jsonb;
  v_final_features          JSONB := '{}'::jsonb;
  v_final_limits            JSONB := '{}'::jsonb;
  v_final_formats           JSONB := '{}'::jsonb;
  v_active_tour_count       INT := 0;
  v_k                       TEXT;
  v_v                       JSONB;
  v_admin_note              TEXT := NULL;
  v_updated_at              TIMESTAMPTZ := now();
BEGIN
  IF p_club_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CLUB_ID';
  END IF;

  IF v_uid IS NOT NULL THEN
    IF NOT (public.is_platform_admin() OR public.is_club_member(p_club_id)) THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_OR_ADMIN_ONLY';
    END IF;
  END IF;

  SELECT
    ce.plan_code,
    ce.status,
    ce.starts_at,
    ce.expires_at,
    ce.is_trial,
    ce.trial_started_at,
    ce.feature_overrides,
    ce.limit_overrides,
    ce.format_overrides,
    ce.admin_note,
    ce.updated_at
  INTO v_ent
  FROM public.club_entitlements ce
  WHERE ce.club_id = p_club_id;

  IF FOUND THEN
    v_plan_code := COALESCE(v_ent.plan_code, 'free');
    v_status := COALESCE(v_ent.status, 'active');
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
      v_status = 'expired'
      OR (v_expires_at IS NOT NULL AND v_expires_at <= now())
    )
  );

  v_trial_expired := (
    v_is_trial
    AND (
      v_status = 'expired'
      OR (v_expires_at IS NOT NULL AND v_expires_at <= now())
    )
  );

  IF v_is_trial AND v_expires_at IS NOT NULL AND v_expires_at > now() AND v_status IN ('active', 'trial', 'grace') THEN
    v_trial_days_remaining := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_expires_at - now())) / 86400.0)::int);
  ELSE
    v_trial_days_remaining := 0;
  END IF;

  IF v_status = 'suspended' OR v_is_expired THEN
    v_effective_plan := 'free';
  ELSE
    v_effective_plan := v_plan_code;
  END IF;

  SELECT
    display_name,
    monthly_price_vnd,
    features,
    limits,
    allowed_tournament_formats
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
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(v_feature_overrides)
    LOOP
      IF public._is_valid_club_feature_key(v_k) AND jsonb_typeof(v_v) = 'boolean' THEN
        v_final_features := jsonb_set(v_final_features, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;

    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(v_limit_overrides)
    LOOP
      IF jsonb_typeof(v_v) = 'number' THEN
        v_final_limits := jsonb_set(v_final_limits, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;

    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(v_format_overrides)
    LOOP
      IF public._is_valid_tournament_format_key(v_k) AND jsonb_typeof(v_v) = 'boolean' THEN
        v_final_formats := jsonb_set(v_final_formats, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;
  END IF;

  SELECT COUNT(*)::int
  INTO v_active_tour_count
  FROM public.tournaments t
  WHERE t.club_id = p_club_id
    AND t.status::text NOT IN ('completed', 'cancelled');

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

-- 6. Update create_club_with_type to auto-grant 7-day Pro trial for new venue_host clubs
CREATE OR REPLACE FUNCTION public.create_club_with_type(
  p_name text,
  p_slug text,
  p_club_type text DEFAULT 'community'::text,
  p_description text DEFAULT NULL::text,
  p_region_city text DEFAULT NULL::text,
  p_region_district text DEFAULT NULL::text,
  p_location_label text DEFAULT NULL::text,
  p_home_venue_id uuid DEFAULT NULL::uuid,
  p_home_venue_name text DEFAULT NULL::text,
  p_home_maps_url text DEFAULT NULL::text,
  p_lat double precision DEFAULT NULL::double precision,
  p_lng double precision DEFAULT NULL::double precision,
  p_location_source text DEFAULT 'manual'::text,
  p_is_recruiting boolean DEFAULT true,
  p_require_member_approval boolean DEFAULT true,
  p_venue_address text DEFAULT NULL::text,
  p_planned_court_count integer DEFAULT NULL::integer,
  p_default_social_fee numeric DEFAULT 50000,
  p_venue_operating_hours jsonb DEFAULT '{"open": "05:00", "close": "22:30"}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_type TEXT := lower(btrim(COALESCE(p_club_type, 'community')));
  v_name TEXT := btrim(COALESCE(p_name, ''));
  v_slug TEXT := lower(btrim(COALESCE(p_slug, '')));
  v_city TEXT := public.normalize_vn_city_name(p_region_city);
  v_club public.clubs%ROWTYPE;
  v_has_venue_feature BOOLEAN := false;
  v_trial_res JSONB := '{"granted": false, "expires_at": null, "courts_seeded": 0}'::jsonb;
  v_seeded_courts INT := 0;
  v_half INT := 0;
  v_i INT := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_type NOT IN ('community', 'venue_host') THEN RAISE EXCEPTION 'INVALID_CLUB_TYPE'; END IF;
  IF length(v_name) < 2 THEN RAISE EXCEPTION 'INVALID_CLUB_NAME'; END IF;
  IF length(v_slug) < 3 THEN RAISE EXCEPTION 'INVALID_CLUB_SLUG'; END IF;
  IF p_planned_court_count IS NOT NULL AND (p_planned_court_count < 1 OR p_planned_court_count > 100) THEN
    RAISE EXCEPTION 'INVALID_COURT_COUNT';
  END IF;

  INSERT INTO public.clubs (
    name, slug, created_by, club_type, is_venue_owner, description,
    region_city, region_district, location_label, home_venue_id, home_venue_name, home_maps_url,
    lat, lng, location_source, is_recruiting, require_member_approval,
    venue_address, planned_court_count, default_social_fee, venue_operating_hours
  ) VALUES (
    v_name, v_slug, v_uid, v_type, (v_type = 'venue_host'),
    NULLIF(left(btrim(COALESCE(p_description, '')), 1000), ''),
    v_city,
    NULLIF(btrim(COALESCE(p_region_district, '')), ''),
    NULLIF(btrim(COALESCE(p_location_label, '')), ''),
    p_home_venue_id,
    NULLIF(btrim(COALESCE(p_home_venue_name, '')), ''),
    NULLIF(btrim(COALESCE(p_home_maps_url, '')), ''),
    p_lat, p_lng,
    COALESCE(NULLIF(btrim(COALESCE(p_location_source, '')), ''), 'manual'),
    COALESCE(p_is_recruiting, true),
    COALESCE(p_require_member_approval, true),
    CASE WHEN v_type = 'venue_host' THEN NULLIF(left(btrim(COALESCE(p_venue_address, '')), 500), '') ELSE NULL END,
    CASE WHEN v_type = 'venue_host' THEN p_planned_court_count ELSE NULL END,
    GREATEST(0, COALESCE(p_default_social_fee, 50000)),
    COALESCE(p_venue_operating_hours, '{"open": "05:00", "close": "22:30"}'::jsonb)
  )
  RETURNING * INTO v_club;

  IF v_type = 'venue_host' THEN
    v_trial_res := public.grant_venue_host_pro_trial_internal(v_uid, v_club.id, 'auto_signup', p_planned_court_count);
    v_seeded_courts := COALESCE((v_trial_res->>'courts_seeded')::int, 0);
  END IF;

  v_has_venue_feature := public.has_club_feature(v_club.id, 'venue_court_management');

  IF v_type = 'venue_host'
     AND v_has_venue_feature
     AND v_seeded_courts = 0
     AND p_planned_court_count IS NOT NULL
     AND p_planned_court_count BETWEEN 1 AND 30
     AND NOT EXISTS (SELECT 1 FROM public.club_courts WHERE club_id = v_club.id) THEN
    v_half := ceil(p_planned_court_count / 2.0)::int;
    FOR v_i IN 1..p_planned_court_count LOOP
      INSERT INTO public.club_courts (
        club_id, court_number, name, surface_type, status, min_skill_tier, max_skill_tier, hourly_rate, is_active, sort_order
      ) VALUES (
        v_club.id, v_i, 'Sân ' || v_i::text, 'outdoor_covered', 'available',
        CASE WHEN v_i <= v_half AND p_planned_court_count >= 2 THEN 1 ELSE CASE WHEN p_planned_court_count >= 2 THEN 3 ELSE 1 END END,
        CASE WHEN v_i <= v_half AND p_planned_court_count >= 2 THEN 2 ELSE 4 END,
        120000, true, v_i
      );
      v_seeded_courts := v_seeded_courts + 1;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club.id, v_uid, 'club_created', 'club', v_club.id,
    jsonb_build_object(
      'club_type', v_club.club_type,
      'is_venue_owner', v_club.is_venue_owner,
      'planned_court_count', v_club.planned_court_count,
      'venue_address', v_club.venue_address,
      'seeded_courts_count', v_seeded_courts,
      'has_venue_feature', v_has_venue_feature,
      'trial_granted', COALESCE((v_trial_res->>'granted')::boolean, false),
      'trial_expires_at', v_trial_res->'expires_at'
    )
  );

  RETURN jsonb_build_object(
    'id', v_club.id,
    'slug', v_club.slug,
    'name', v_club.name,
    'club_type', v_club.club_type,
    'is_venue_owner', v_club.is_venue_owner,
    'planned_court_count', v_club.planned_court_count,
    'venue_address', v_club.venue_address,
    'seeded_courts_count', v_seeded_courts,
    'courts_seeded', v_seeded_courts,
    'has_venue_feature', v_has_venue_feature,
    'trial_granted', COALESCE((v_trial_res->>'granted')::boolean, false),
    'trial_expires_at', v_trial_res->'expires_at'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_club_with_type(
  text, text, text, text, text, text, text, uuid, text, text,
  double precision, double precision, text, boolean, boolean, text, integer, numeric, jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_club_with_type(
  text, text, text, text, text, text, text, uuid, text, text,
  double precision, double precision, text, boolean, boolean, text, integer, numeric, jsonb
) TO authenticated, service_role;

-- 7. Update convert_club_type to auto-grant trial when converting community -> venue_host
CREATE OR REPLACE FUNCTION public.convert_club_type(
  p_club_id uuid,
  p_target_type text,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_target TEXT := lower(btrim(COALESCE(p_target_type, '')));
  v_club public.clubs%ROWTYPE;
  v_clean_reason TEXT := NULLIF(left(btrim(COALESCE(p_reason, '')), 300), '');
  v_trial_res JSONB := '{"granted": false, "expires_at": null, "courts_seeded": 0}'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT (public.is_platform_admin() OR public.has_club_role(p_club_id, ARRAY['owner'])) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_OWNER_ONLY';
  END IF;
  IF v_target NOT IN ('community', 'venue_host') THEN RAISE EXCEPTION 'INVALID_CLUB_TYPE'; END IF;

  SELECT * INTO v_club FROM public.clubs WHERE id = p_club_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLUB_NOT_FOUND'; END IF;

  IF v_club.club_type = 'venue_host' AND v_target = 'community' THEN
    IF EXISTS (SELECT 1 FROM public.social_sessions ss WHERE ss.club_id = p_club_id AND ss.status IN ('open', 'in_progress')) THEN
      RAISE EXCEPTION 'ACTIVE_SOCIAL_SESSION_EXISTS';
    END IF;
  END IF;

  UPDATE public.clubs
  SET club_type = v_target, is_venue_owner = (v_target = 'venue_host'), updated_at = now()
  WHERE id = p_club_id;

  IF v_club.club_type = 'community' AND v_target = 'venue_host' THEN
    v_trial_res := public.grant_venue_host_pro_trial_internal(v_uid, p_club_id, 'auto_convert', v_club.planned_court_count);
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, v_uid, 'club_type_changed', 'club', p_club_id,
    jsonb_build_object(
      'old_value', v_club.club_type,
      'new_value', v_target,
      'reason', v_clean_reason,
      'trial_granted', COALESCE((v_trial_res->>'granted')::boolean, false)
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'club_id', p_club_id,
    'old_club_type', v_club.club_type,
    'club_type', v_target,
    'is_venue_owner', (v_target = 'venue_host'),
    'trial_granted', COALESCE((v_trial_res->>'granted')::boolean, false),
    'trial_expires_at', v_trial_res->'expires_at',
    'courts_seeded', COALESCE((v_trial_res->>'courts_seeded')::int, 0)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.convert_club_type(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_club_type(uuid, text, text) TO authenticated, service_role;

-- 8. Update admin_review_platform_upgrade_order to clear is_trial & stack remaining days
CREATE OR REPLACE FUNCTION public.admin_review_platform_upgrade_order(
  p_order_id uuid,
  p_decision text,
  p_review_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_order public.platform_subscription_orders%ROWTYPE;
  v_club_name TEXT;
  v_new_expires_at TIMESTAMPTZ;
  v_note TEXT := NULLIF(trim(COALESCE(p_review_note, '')), '');
  v_recipient UUID;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;
  IF p_decision NOT IN ('approve', 'reject') THEN RAISE EXCEPTION 'INVALID_DECISION'; END IF;
  IF p_decision = 'reject' AND (v_note IS NULL OR length(v_note) < 3) THEN
    RAISE EXCEPTION 'REJECT_REASON_REQUIRED';
  END IF;
  SELECT * INTO v_order FROM public.platform_subscription_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
  IF v_order.status NOT IN ('pending_payment', 'pending_review') THEN RAISE EXCEPTION 'ORDER_ALREADY_REVIEWED'; END IF;
  SELECT name INTO v_club_name FROM public.clubs WHERE id = v_order.club_id;
  IF p_decision = 'approve' THEN
    IF v_order.order_type IN ('club_pro_1m', 'club_pro_6m', 'club_pro_12m') THEN
      INSERT INTO public.club_entitlements (
        club_id, plan_code, status, is_trial, starts_at, expires_at,
        expiry_notified_7d_at, expiry_notified_3d_at, trial_notified_2d_at, trial_notified_1d_at,
        admin_note, updated_by, updated_at
      ) VALUES (
        v_order.club_id, 'pro', 'active', false, now(), now() + make_interval(days => v_order.duration_days),
        NULL, NULL, NULL, NULL,
        COALESCE(v_note, 'Tự nâng cấp qua VietQR ' || v_order.order_code), v_uid, now()
      ) ON CONFLICT (club_id) DO UPDATE SET
        plan_code = 'pro',
        status = 'active',
        is_trial = false,
        expires_at = GREATEST(COALESCE(public.club_entitlements.expires_at, now()), now()) + make_interval(days => v_order.duration_days),
        expiry_notified_7d_at = NULL,
        expiry_notified_3d_at = NULL,
        trial_notified_2d_at = NULL,
        trial_notified_1d_at = NULL,
        admin_note = COALESCE(v_note, 'Gia hạn qua VietQR ' || v_order.order_code),
        updated_by = v_uid,
        updated_at = now()
      RETURNING expires_at INTO v_new_expires_at;
    ELSIF v_order.order_type = 'tournament_pass' THEN
      IF v_order.tournament_id IS NULL THEN RAISE EXCEPTION 'TOURNAMENT_REQUIRED_FOR_PASS'; END IF;
      INSERT INTO public.tournament_passes (tournament_id, club_id, is_active, activated_by, order_id)
      VALUES (v_order.tournament_id, v_order.club_id, true, v_uid, v_order.id)
      ON CONFLICT (tournament_id) DO UPDATE SET
        is_active = true, club_id = EXCLUDED.club_id, activated_by = EXCLUDED.activated_by, order_id = EXCLUDED.order_id;
    END IF;
    UPDATE public.platform_subscription_orders
    SET status = 'approved', reviewed_by = v_uid, reviewed_at = now(), review_note = v_note, updated_at = now()
    WHERE id = p_order_id RETURNING * INTO v_order;
    FOR v_recipient IN
      SELECT DISTINCT uid FROM (
        SELECT v_order.requested_by AS uid
        UNION
        SELECT cm.user_id AS uid FROM public.club_members cm
        WHERE cm.club_id = v_order.club_id AND cm.status = 'active' AND cm.role = 'owner'
      ) r WHERE uid IS NOT NULL
    LOOP
      INSERT INTO public.user_notifications (
        recipient_user_id, actor_user_id, club_id, type, category, entity_type, entity_id, title, body, target_url, metadata
      ) VALUES (
        v_recipient, v_uid, v_order.club_id, 'system', 'club', 'platform_subscription_order', v_order.id,
        CASE WHEN v_order.order_type = 'tournament_pass' THEN '🎟️ Đã kích hoạt Vé Mở Lẻ Giải!' ELSE format('💎 CLB %s đã kích hoạt gói Pro!', COALESCE(v_club_name, '')) END,
        CASE WHEN v_order.order_type = 'tournament_pass' THEN format('Đơn %s đã được duyệt. Giải đấu của bạn đã mở toàn bộ tính năng Pro.', v_order.order_code) ELSE format('CLB %s đã được kích hoạt gói Pro đến ngày %s.', COALESCE(v_club_name, ''), to_char(v_new_expires_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY')) END,
        '/clubs/' || v_order.club_id::text || '/settings#club-plan-card',
        jsonb_build_object('order_id', v_order.id, 'order_code', v_order.order_code, 'expires_at', v_new_expires_at)
      );
    END LOOP;
  ELSE
    UPDATE public.platform_subscription_orders
    SET status = 'rejected', reviewed_by = v_uid, reviewed_at = now(), review_note = v_note, updated_at = now()
    WHERE id = p_order_id RETURNING * INTO v_order;
    INSERT INTO public.user_notifications (
      recipient_user_id, actor_user_id, club_id, type, category, entity_type, entity_id, title, body, target_url, metadata
    ) VALUES (
      v_order.requested_by, v_uid, v_order.club_id, 'system', 'club', 'platform_subscription_order', v_order.id,
      '⚠️ Đơn nâng cấp CLB chưa được duyệt', format('Đơn %s bị từ chối: %s', v_order.order_code, v_note),
      '/clubs/' || v_order.club_id::text || '/settings?upgrade=1#club-plan-card',
      jsonb_build_object('order_id', v_order.id, 'order_code', v_order.order_code, 'review_note', v_note)
    );
  END IF;
  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_order.club_id, v_order.tournament_id, v_uid,
    CASE WHEN p_decision = 'approve' THEN 'approve_platform_upgrade_order' ELSE 'reject_platform_upgrade_order' END,
    'platform_subscription_order', v_order.id,
    jsonb_build_object('order_code', v_order.order_code, 'order_type', v_order.order_type, 'amount_vnd', v_order.amount_vnd, 'duration_days', v_order.duration_days, 'new_expires_at', v_new_expires_at, 'review_note', v_note)
  );
  RETURN jsonb_build_object('order', to_jsonb(v_order), 'new_expires_at', v_new_expires_at);
END;
$function$;

-- 9. Update admin_set_club_entitlement to manage is_trial cleanly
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
  v_actor_id        UUID := (SELECT auth.uid());
  v_now             TIMESTAMPTZ := now();
  v_clean_plan      TEXT := LOWER(BTRIM(COALESCE(p_plan_code, 'free')));
  v_clean_status    TEXT := LOWER(BTRIM(COALESCE(p_status, 'active')));
  v_clean_note      TEXT := NULLIF(BTRIM(COALESCE(p_admin_note, '')), '');
  v_is_trial        BOOLEAN := false;
  v_club            RECORD;
  v_before          RECORD;
  v_valid_f_over    JSONB := '{}'::jsonb;
  v_valid_l_over    JSONB := '{}'::jsonb;
  v_valid_fmt_over  JSONB := '{}'::jsonb;
  v_k               TEXT;
  v_v               JSONB;
  v_sub_plan        TEXT;
  v_sub_status      TEXT;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY'; END IF;
  IF p_club_id IS NULL THEN RAISE EXCEPTION 'INVALID_CLUB_ID'; END IF;
  IF v_clean_plan NOT IN ('free', 'pro', 'enterprise') THEN RAISE EXCEPTION 'INVALID_PLAN_CODE'; END IF;
  IF v_clean_status NOT IN ('active', 'trial', 'grace', 'expired', 'suspended') THEN RAISE EXCEPTION 'INVALID_ENTITLEMENT_STATUS'; END IF;

  v_is_trial := (v_clean_status = 'trial');

  SELECT id, name, slug INTO v_club FROM public.clubs WHERE id = p_club_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLUB_NOT_FOUND'; END IF;

  SELECT plan_code, status, expires_at, is_trial, feature_overrides, limit_overrides, format_overrides
  INTO v_before FROM public.club_entitlements WHERE club_id = p_club_id;

  IF p_feature_overrides IS NOT NULL AND jsonb_typeof(p_feature_overrides) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_feature_overrides)
    LOOP
      IF NOT public._is_valid_club_feature_key(v_k) THEN RAISE EXCEPTION 'INVALID_FEATURE_OVERRIDE_KEY: %', v_k; END IF;
      IF jsonb_typeof(v_v) = 'boolean' THEN
        v_valid_f_over := jsonb_set(v_valid_f_over, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;
  END IF;

  IF p_limit_overrides IS NOT NULL AND jsonb_typeof(p_limit_overrides) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_limit_overrides)
    LOOP
      IF v_k IN ('max_members', 'max_active_tournaments', 'max_courts_per_tournament', 'max_storage_mb') AND jsonb_typeof(v_v) = 'number' THEN
        v_valid_l_over := jsonb_set(v_valid_l_over, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;
  END IF;

  IF p_format_overrides IS NULL THEN
    v_valid_fmt_over := COALESCE(v_before.format_overrides, '{}'::jsonb);
  ELSIF jsonb_typeof(p_format_overrides) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_format_overrides)
    LOOP
      IF NOT public._is_valid_tournament_format_key(v_k) THEN RAISE EXCEPTION 'INVALID_TOURNAMENT_FORMAT_KEY: %', v_k; END IF;
      IF jsonb_typeof(v_v) <> 'boolean' THEN RAISE EXCEPTION 'INVALID_TOURNAMENT_FORMAT_VALUE_TYPE: %', v_k; END IF;
      v_valid_fmt_over := jsonb_set(v_valid_fmt_over, ARRAY[v_k], v_v, true);
    END LOOP;
  END IF;

  INSERT INTO public.club_entitlements (
    club_id, plan_code, status, is_trial, trial_started_at, starts_at, expires_at,
    trial_notified_2d_at, trial_notified_1d_at,
    feature_overrides, limit_overrides, format_overrides, admin_note, updated_by, updated_at
  ) VALUES (
    p_club_id, v_clean_plan, v_clean_status, v_is_trial, CASE WHEN v_is_trial THEN v_now ELSE NULL END, v_now, p_expires_at,
    NULL, NULL,
    v_valid_f_over, v_valid_l_over, v_valid_fmt_over, v_clean_note, v_actor_id, v_now
  )
  ON CONFLICT (club_id) DO UPDATE SET
    plan_code = EXCLUDED.plan_code,
    status = EXCLUDED.status,
    is_trial = EXCLUDED.is_trial,
    trial_started_at = CASE WHEN EXCLUDED.is_trial THEN COALESCE(public.club_entitlements.trial_started_at, v_now) ELSE public.club_entitlements.trial_started_at END,
    expires_at = EXCLUDED.expires_at,
    trial_notified_2d_at = NULL,
    trial_notified_1d_at = NULL,
    feature_overrides = EXCLUDED.feature_overrides,
    limit_overrides = EXCLUDED.limit_overrides,
    format_overrides = EXCLUDED.format_overrides,
    admin_note = EXCLUDED.admin_note,
    updated_by = EXCLUDED.updated_by,
    updated_at = EXCLUDED.updated_at;

  v_sub_plan := CASE WHEN v_clean_plan IN ('pro', 'enterprise') THEN 'club_pro' ELSE 'free' END;
  v_sub_status := CASE
    WHEN v_clean_status IN ('active', 'trial', 'grace') AND (p_expires_at IS NULL OR p_expires_at >= v_now) THEN 'active'
    ELSE 'expired'
  END;

  IF EXISTS (SELECT 1 FROM public.club_subscriptions WHERE club_id = p_club_id) THEN
    UPDATE public.club_subscriptions SET plan = v_sub_plan, status = v_sub_status, expires_at = p_expires_at, activated_by = v_actor_id WHERE club_id = p_club_id;
  ELSE
    INSERT INTO public.club_subscriptions (club_id, plan, status, expires_at, activated_by) VALUES (p_club_id, v_sub_plan, v_sub_status, p_expires_at, v_actor_id);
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

-- 10. Update admin_list_clubs_entitlements to include club_type & trial fields
CREATE OR REPLACE FUNCTION public.admin_list_clubs_entitlements(
  p_plan_filter text DEFAULT 'all'::text,
  p_search text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_filter       TEXT := LOWER(BTRIM(COALESCE(p_plan_filter, 'all')));
  v_search       TEXT := NULLIF(BTRIM(COALESCE(p_search, '')), '');
  v_plan_configs JSONB;
  v_items        JSONB := '[]'::jsonb;
  v_count_all    INT := 0;
  v_count_pro    INT := 0;
  v_count_free   INT := 0;
  v_count_exp    INT := 0;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'plan_code', cpc.plan_code,
    'display_name', cpc.display_name,
    'monthly_price_vnd', cpc.monthly_price_vnd,
    'features', cpc.features,
    'limits', cpc.limits,
    'allowed_tournament_formats', COALESCE(cpc.allowed_tournament_formats, '{}'::jsonb),
    'updated_at', cpc.updated_at,
    'clubs_count', COALESCE((
      SELECT COUNT(*)::int FROM public.club_entitlements ce2
      JOIN public.clubs cl2 ON cl2.id = ce2.club_id
      WHERE ce2.plan_code = cpc.plan_code AND cl2.deleted_at IS NULL AND COALESCE(cl2.status, 'active') <> 'archived'
    ), 0)
  ) ORDER BY CASE cpc.plan_code WHEN 'free' THEN 1 WHEN 'pro' THEN 2 ELSE 3 END), '[]'::jsonb)
  INTO v_plan_configs FROM public.club_plan_configs cpc;

  WITH base AS (
    SELECT c.id AS club_id, c.name AS club_name, c.slug AS club_slug, c.logo_url, c.club_type, c.created_at,
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'active'), 0) AS active_members_count,
      public.get_club_effective_entitlements(c.id) AS eff
    FROM public.clubs c
    WHERE c.deleted_at IS NULL AND COALESCE(c.status, 'active') <> 'archived'
  ),
  shaped AS (
    SELECT b.*,
      (b.eff->>'plan_code') AS plan_code,
      (b.eff->>'effective_plan') AS effective_plan,
      (b.eff->>'expires_at')::timestamptz AS expires_at,
      COALESCE((b.eff->>'is_expired')::boolean, false) AS is_expired,
      ((b.eff->>'plan_code') <> 'free' AND (COALESCE((b.eff->>'is_expired')::boolean, false) OR ((b.eff->>'expires_at') IS NOT NULL AND (b.eff->>'expires_at')::timestamptz <= now() + interval '7 days'))) AS is_expiring_or_expired
    FROM base b
  )
  SELECT COUNT(*)::int, COUNT(*) FILTER (WHERE effective_plan IN ('pro', 'enterprise'))::int, COUNT(*) FILTER (WHERE effective_plan = 'free')::int, COUNT(*) FILTER (WHERE is_expiring_or_expired)::int
  INTO v_count_all, v_count_pro, v_count_free, v_count_exp FROM shaped;

  WITH base AS (
    SELECT c.id AS club_id, c.name AS club_name, c.slug AS club_slug, c.logo_url, c.club_type, c.created_at,
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'active'), 0) AS active_members_count,
      public.get_club_effective_entitlements(c.id) AS eff
    FROM public.clubs c
    WHERE c.deleted_at IS NULL AND COALESCE(c.status, 'active') <> 'archived'
      AND (v_search IS NULL OR c.name ILIKE '%' || v_search || '%' OR c.slug ILIKE '%' || v_search || '%')
  ),
  shaped AS (
    SELECT b.club_id, b.club_name, b.club_slug, b.logo_url, b.club_type, b.created_at, b.active_members_count,
      (b.eff->>'plan_code') AS plan_code,
      (b.eff->>'effective_plan') AS effective_plan,
      (b.eff->>'status') AS status,
      (b.eff->>'expires_at')::timestamptz AS expires_at,
      COALESCE((b.eff->>'is_expired')::boolean, false) AS is_expired,
      COALESCE((b.eff->>'is_trial')::boolean, false) AS is_trial,
      COALESCE((b.eff->>'trial_days_remaining')::int, 0) AS trial_days_remaining,
      COALESCE((b.eff->>'trial_expired')::boolean, false) AS trial_expired,
      ((b.eff->>'plan_code') <> 'free' AND (COALESCE((b.eff->>'is_expired')::boolean, false) OR ((b.eff->>'expires_at') IS NOT NULL AND (b.eff->>'expires_at')::timestamptz <= now() + interval '7 days'))) AS is_expiring_or_expired,
      (COALESCE((SELECT COUNT(*)::int FROM jsonb_each(COALESCE(b.eff->'feature_overrides', '{}'::jsonb))), 0)
        + COALESCE((SELECT COUNT(*)::int FROM jsonb_each(COALESCE(b.eff->'format_overrides', '{}'::jsonb))), 0)) AS overrides_count,
      COALESCE(b.eff->'feature_overrides', '{}'::jsonb) AS feature_overrides,
      COALESCE(b.eff->'limit_overrides', '{}'::jsonb) AS limit_overrides,
      COALESCE(b.eff->'format_overrides', '{}'::jsonb) AS format_overrides,
      COALESCE(b.eff->'features', '{}'::jsonb) AS effective_features,
      COALESCE(b.eff->'limits', '{}'::jsonb) AS effective_limits,
      COALESCE(b.eff->'allowed_tournament_formats', '{}'::jsonb) AS allowed_tournament_formats,
      b.eff->>'admin_note' AS admin_note,
      b.eff->>'updated_at' AS entitlement_updated_at
    FROM base b
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'club_id', s.club_id,
    'club_name', s.club_name,
    'club_slug', s.club_slug,
    'logo_url', s.logo_url,
    'club_type', s.club_type,
    'created_at', s.created_at,
    'active_members_count', s.active_members_count,
    'plan_code', s.plan_code,
    'effective_plan', s.effective_plan,
    'status', s.status,
    'expires_at', s.expires_at,
    'is_expired', s.is_expired,
    'is_trial', s.is_trial,
    'trial_days_remaining', s.trial_days_remaining,
    'trial_expired', s.trial_expired,
    'is_expiring_or_expired', s.is_expiring_or_expired,
    'overrides_count', s.overrides_count,
    'feature_overrides', s.feature_overrides,
    'limit_overrides', s.limit_overrides,
    'format_overrides', s.format_overrides,
    'effective_features', s.effective_features,
    'effective_limits', s.effective_limits,
    'allowed_tournament_formats', s.allowed_tournament_formats,
    'admin_note', s.admin_note,
    'updated_at', s.entitlement_updated_at
  ) ORDER BY (s.effective_plan IN ('pro', 'enterprise')) DESC, s.active_members_count DESC, s.club_name ASC), '[]'::jsonb)
  INTO v_items FROM shaped s
  WHERE v_filter = 'all'
     OR (v_filter = 'pro' AND s.effective_plan IN ('pro', 'enterprise'))
     OR (v_filter = 'free' AND s.effective_plan = 'free')
     OR (v_filter = 'expiring' AND s.is_expiring_or_expired);

  RETURN jsonb_build_object(
    'plan_configs', v_plan_configs,
    'counts', jsonb_build_object('all', v_count_all, 'pro', v_count_pro, 'free', v_count_free, 'expiring_or_expired', v_count_exp),
    'items', v_items
  );
END;
$function$;

-- 11. New RPC: admin_grant_extra_club_trial (Super Admin override / extension)
CREATE OR REPLACE FUNCTION public.admin_grant_extra_club_trial(
  p_club_id uuid,
  p_extra_days integer DEFAULT 7,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_clean_reason TEXT := btrim(COALESCE(p_reason, ''));
  v_club_name TEXT;
  v_new_expires_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_extra_days IS NULL OR p_extra_days < 1 OR p_extra_days > 60 THEN
    RAISE EXCEPTION 'INVALID_EXTRA_DAYS';
  END IF;

  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  SELECT name INTO v_club_name FROM public.clubs WHERE id = p_club_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  INSERT INTO public.club_entitlements (
    club_id, plan_code, status, is_trial, trial_started_at, starts_at, expires_at,
    trial_notified_2d_at, trial_notified_1d_at, expiry_notified_7d_at, expiry_notified_3d_at,
    admin_note, updated_by, updated_at
  ) VALUES (
    p_club_id, 'pro', 'active', true, now(), now(), now() + make_interval(days => p_extra_days),
    NULL, NULL, NULL, NULL,
    v_clean_reason, v_uid, now()
  )
  ON CONFLICT (club_id) DO UPDATE SET
    plan_code = 'pro',
    status = 'active',
    is_trial = true,
    trial_started_at = COALESCE(public.club_entitlements.trial_started_at, now()),
    expires_at = GREATEST(COALESCE(public.club_entitlements.expires_at, now()), now()) + make_interval(days => p_extra_days),
    trial_notified_2d_at = NULL,
    trial_notified_1d_at = NULL,
    expiry_notified_7d_at = NULL,
    expiry_notified_3d_at = NULL,
    admin_note = v_clean_reason,
    updated_by = v_uid,
    updated_at = now()
  RETURNING expires_at INTO v_new_expires_at;

  IF EXISTS (SELECT 1 FROM public.club_subscriptions WHERE club_id = p_club_id) THEN
    UPDATE public.club_subscriptions SET plan = 'club_pro', status = 'active', expires_at = v_new_expires_at, activated_by = v_uid WHERE club_id = p_club_id;
  ELSE
    INSERT INTO public.club_subscriptions (club_id, plan, status, expires_at, activated_by) VALUES (p_club_id, 'club_pro', 'active', v_new_expires_at, v_uid);
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, v_uid, 'admin_grant_extra_club_trial', 'club', p_club_id,
    jsonb_build_object(
      'club_name', v_club_name,
      'extra_days', p_extra_days,
      'new_expires_at', v_new_expires_at,
      'reason', v_clean_reason
    )
  );

  RETURN public.get_club_effective_entitlements(p_club_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_grant_extra_club_trial(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_extra_club_trial(uuid, integer, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
