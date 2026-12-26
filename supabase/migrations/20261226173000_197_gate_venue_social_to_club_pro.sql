-- Migration 197: Gate Cụm Sân & Điều Hành Xé Vé (`venue_court_management`) to Club Pro plan
-- Additive-only migration. Safe to apply on production without reset.

-- 1. Idempotently ensure `venue_court_management` defaults in `public.club_plan_configs`
UPDATE public.club_plan_configs
SET features = jsonb_set(COALESCE(features, '{}'::jsonb), '{venue_court_management}', 'false'::jsonb, true),
    updated_at = now()
WHERE plan_code = 'free';

UPDATE public.club_plan_configs
SET features = jsonb_set(COALESCE(features, '{}'::jsonb), '{venue_court_management}', 'true'::jsonb, true),
    updated_at = now()
WHERE plan_code IN ('pro', 'enterprise');

-- 2. Make `has_club_feature` safe for non-members, guests, triggers & public RPCs (zero PII, boolean only)
CREATE OR REPLACE FUNCTION public.has_club_feature(
  p_club_id UUID,
  p_feature_key TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_key       TEXT := NULLIF(BTRIM(COALESCE(p_feature_key, '')), '');
  v_ent             RECORD;
  v_plan_code       TEXT := 'free';
  v_status          TEXT := 'active';
  v_expires_at      TIMESTAMPTZ := NULL;
  v_is_expired      BOOLEAN := false;
  v_effective_plan  TEXT := 'free';
  v_feature_over    JSONB := '{}'::jsonb;
  v_base_features   JSONB := '{}'::jsonb;
BEGIN
  IF p_club_id IS NULL OR v_clean_key IS NULL THEN
    RETURN false;
  END IF;

  IF NOT public._is_valid_club_feature_key(v_clean_key) THEN
    RETURN false;
  END IF;

  SELECT
    ce.plan_code,
    ce.status,
    ce.expires_at,
    ce.feature_overrides
  INTO v_ent
  FROM public.club_entitlements ce
  WHERE ce.club_id = p_club_id;

  IF FOUND THEN
    v_plan_code := COALESCE(v_ent.plan_code, 'free');
    v_status := COALESCE(v_ent.status, 'active');
    v_expires_at := v_ent.expires_at;
    v_feature_over := COALESCE(v_ent.feature_overrides, '{}'::jsonb);
  END IF;

  v_is_expired := (
    v_plan_code <> 'free'
    AND (
      v_status = 'expired'
      OR (v_expires_at IS NOT NULL AND v_expires_at < now())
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
$$;

-- 3. Shared assertion helper raising standardized error code
CREATE OR REPLACE FUNCTION public._assert_club_venue_feature(p_club_id UUID)
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.has_club_feature(p_club_id, 'venue_court_management') THEN
    RAISE EXCEPTION 'FEATURE_REQUIRES_PRO: Tính năng Cụm Sân & Điều Hành Xé Vé chỉ dành cho CLB Trả phí (Pro).';
  END IF;
END;
$$;

-- 4. Trigger locking `clubs.is_venue_owner = true` to Club Pro (always allows turning OFF)
CREATE OR REPLACE FUNCTION public.trg_fn_clubs_gate_venue_owner_pro()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.is_venue_owner = true AND COALESCE(OLD.is_venue_owner, false) = false THEN
    PERFORM public._assert_club_venue_feature(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clubs_gate_venue_owner_pro ON public.clubs;
CREATE TRIGGER trg_clubs_gate_venue_owner_pro
  BEFORE UPDATE OF is_venue_owner ON public.clubs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_clubs_gate_venue_owner_pro();

-- 5. Guard all 19 venue/social/canteen RPCs + expose `venue_feature_enabled` in public board RPC

-- 5.1 update_club_venue_owner_mode (allow turning OFF)
CREATE OR REPLACE FUNCTION public.update_club_venue_owner_mode(
  p_club_id uuid,
  p_is_venue_owner boolean,
  p_operating_hours jsonb DEFAULT NULL::jsonb,
  p_default_social_fee numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_club RECORD;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_platform_admin() OR public.has_club_role(p_club_id, ARRAY['owner'])) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_OWNER_ONLY';
  END IF;

  IF COALESCE(p_is_venue_owner, false) THEN
    PERFORM public._assert_club_venue_feature(p_club_id);
  END IF;

  UPDATE public.clubs
  SET
    is_venue_owner = COALESCE(p_is_venue_owner, is_venue_owner),
    venue_operating_hours = COALESCE(p_operating_hours, venue_operating_hours),
    default_social_fee = CASE
      WHEN p_default_social_fee IS NOT NULL AND p_default_social_fee >= 0 THEN p_default_social_fee
      ELSE default_social_fee
    END,
    updated_at = now()
  WHERE id = p_club_id
  RETURNING id, is_venue_owner, venue_operating_hours, default_social_fee
  INTO v_club;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_actor_id,
    'club_venue_owner_mode_updated',
    'club',
    p_club_id,
    jsonb_build_object(
      'is_venue_owner', v_club.is_venue_owner,
      'venue_operating_hours', v_club.venue_operating_hours,
      'default_social_fee', v_club.default_social_fee
    )
  );

  RETURN jsonb_build_object(
    'club_id', v_club.id,
    'is_venue_owner', v_club.is_venue_owner,
    'venue_operating_hours', v_club.venue_operating_hours,
    'default_social_fee', v_club.default_social_fee
  );
END;
$function$;

-- 5.2 update_club_venue_division_settings
CREATE OR REPLACE FUNCTION public.update_club_venue_division_settings(
  p_club_id uuid,
  p_division_mode text,
  p_rating_system text,
  p_custom_presets jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_mode TEXT := lower(btrim(COALESCE(p_division_mode, 'paddle_tier')));
  v_sys TEXT := lower(btrim(COALESCE(p_rating_system, 'pvna')));
  v_club RECORD;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT (public.is_club_staff(p_club_id) OR public.is_club_venue_host(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF v_mode NOT IN ('paddle_tier', 'rating_scale') THEN RAISE EXCEPTION 'INVALID_DIVISION_MODE'; END IF;
  IF v_sys NOT IN ('pvna', 'dupr', 'custom') THEN RAISE EXCEPTION 'INVALID_RATING_SYSTEM'; END IF;

  UPDATE public.clubs
  SET
    default_court_division_mode = v_mode,
    default_rating_system = v_sys,
    custom_rating_presets = CASE
      WHEN p_custom_presets IS NOT NULL AND jsonb_typeof(p_custom_presets) = 'array' THEN p_custom_presets
      ELSE custom_rating_presets
    END,
    updated_at = now()
  WHERE id = p_club_id
  RETURNING id, default_court_division_mode, default_rating_system, custom_rating_presets
  INTO v_club;

  IF NOT FOUND THEN RAISE EXCEPTION 'CLUB_NOT_FOUND'; END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, v_actor_id, 'club_venue_division_settings_updated', 'club', p_club_id,
    jsonb_build_object(
      'default_court_division_mode', v_club.default_court_division_mode,
      'default_rating_system', v_club.default_rating_system,
      'custom_rating_presets', v_club.custom_rating_presets
    )
  );

  RETURN jsonb_build_object(
    'club_id', v_club.id,
    'default_court_division_mode', v_club.default_court_division_mode,
    'default_rating_system', v_club.default_rating_system,
    'custom_rating_presets', v_club.custom_rating_presets
  );
END;
$function$;

-- 5.3 upsert_club_court
CREATE OR REPLACE FUNCTION public.upsert_club_court(
  p_club_id uuid,
  p_court_id uuid DEFAULT NULL::uuid,
  p_court_number integer DEFAULT NULL::integer,
  p_name text DEFAULT NULL::text,
  p_surface_type text DEFAULT 'outdoor_covered'::text,
  p_min_skill_tier integer DEFAULT 1,
  p_max_skill_tier integer DEFAULT 4,
  p_hourly_rate numeric DEFAULT 0,
  p_notes text DEFAULT NULL::text,
  p_is_active boolean DEFAULT true,
  p_sort_order integer DEFAULT 0,
  p_min_rating numeric DEFAULT NULL::numeric,
  p_max_rating numeric DEFAULT NULL::numeric,
  p_rating_band_label text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_row public.club_courts%ROWTYPE;
  v_num INTEGER;
  v_name TEXT;
  v_min INTEGER := LEAST(GREATEST(COALESCE(p_min_skill_tier, 1), 1), 4);
  v_max INTEGER := LEAST(GREATEST(COALESCE(p_max_skill_tier, 4), 1), 4);
  v_min_r NUMERIC(4,2) := p_min_rating;
  v_max_r NUMERIC(4,2) := p_max_rating;
  v_band_label TEXT;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT (public.is_club_venue_host(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;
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

    UPDATE public.club_courts
    SET
      court_number = COALESCE(p_court_number, court_number),
      name = COALESCE(NULLIF(btrim(p_name), ''), name),
      surface_type = COALESCE(p_surface_type, surface_type),
      min_skill_tier = v_min,
      max_skill_tier = v_max,
      hourly_rate = GREATEST(COALESCE(p_hourly_rate, hourly_rate), 0),
      notes = CASE WHEN p_notes IS NOT NULL THEN NULLIF(btrim(p_notes), '') ELSE notes END,
      is_active = COALESCE(p_is_active, is_active),
      sort_order = COALESCE(p_sort_order, sort_order),
      min_rating = v_min_r,
      max_rating = v_max_r,
      rating_band_label = v_band_label,
      updated_at = now()
    WHERE id = p_court_id
    RETURNING * INTO v_row;
  ELSE
    IF p_court_number IS NOT NULL AND p_court_number > 0 THEN
      v_num := p_court_number;
    ELSE
      SELECT COALESCE(MAX(court_number), 0) + 1 INTO v_num FROM public.club_courts WHERE club_id = p_club_id;
    END IF;
    v_name := COALESCE(NULLIF(btrim(p_name), ''), 'Sân ' || v_num::text);

    INSERT INTO public.club_courts (
      club_id, court_number, name, surface_type, status,
      min_skill_tier, max_skill_tier, hourly_rate, notes, is_active, sort_order,
      min_rating, max_rating, rating_band_label
    )
    VALUES (
      p_club_id, v_num, v_name, p_surface_type, 'available',
      v_min, v_max, GREATEST(COALESCE(p_hourly_rate, 0), 0),
      NULLIF(btrim(COALESCE(p_notes, '')), ''), COALESCE(p_is_active, true),
      COALESCE(p_sort_order, v_num),
      v_min_r, v_max_r, v_band_label
    )
    ON CONFLICT (club_id, court_number) DO UPDATE SET
      name = EXCLUDED.name,
      surface_type = EXCLUDED.surface_type,
      min_skill_tier = EXCLUDED.min_skill_tier,
      max_skill_tier = EXCLUDED.max_skill_tier,
      hourly_rate = EXCLUDED.hourly_rate,
      notes = EXCLUDED.notes,
      is_active = EXCLUDED.is_active,
      sort_order = EXCLUDED.sort_order,
      min_rating = EXCLUDED.min_rating,
      max_rating = EXCLUDED.max_rating,
      rating_band_label = EXCLUDED.rating_band_label,
      updated_at = now()
    RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, v_actor_id, 'club_court_upserted', 'club_court', v_row.id,
    jsonb_build_object(
      'court_number', v_row.court_number, 'name', v_row.name,
      'min_skill_tier', v_row.min_skill_tier, 'max_skill_tier', v_row.max_skill_tier,
      'min_rating', v_row.min_rating, 'max_rating', v_row.max_rating,
      'rating_band_label', v_row.rating_band_label, 'status', v_row.status, 'is_active', v_row.is_active
    )
  );

  RETURN to_jsonb(v_row);
END;
$function$;

-- 5.4 toggle_club_court_status
CREATE OR REPLACE FUNCTION public.toggle_club_court_status(
  p_court_id uuid,
  p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_row public.club_courts%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_status NOT IN ('available', 'occupied', 'reserved_private', 'maintenance') THEN
    RAISE EXCEPTION 'INVALID_COURT_STATUS';
  END IF;

  SELECT * INTO v_row FROM public.club_courts WHERE id = p_court_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COURT_NOT_FOUND';
  END IF;

  IF NOT public.is_club_venue_host(v_row.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(v_row.club_id);

  UPDATE public.club_courts
  SET status = p_status, updated_at = now()
  WHERE id = p_court_id
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_row.club_id,
    v_actor_id,
    'club_court_status_changed',
    'club_court',
    v_row.id,
    jsonb_build_object('court_number', v_row.court_number, 'status', v_row.status)
  );

  RETURN to_jsonb(v_row);
END;
$function$;

-- 5.5 create_social_session
CREATE OR REPLACE FUNCTION public.create_social_session(
  p_club_id uuid,
  p_title text,
  p_session_date date,
  p_start_time time without time zone,
  p_end_time time without time zone,
  p_max_players integer DEFAULT 24,
  p_member_fee numeric DEFAULT 50000,
  p_guest_fee numeric DEFAULT 70000,
  p_allow_public_dropin boolean DEFAULT true,
  p_matching_mode text DEFAULT 'tier_courts'::text,
  p_rotation_rule text DEFAULT 'four_out'::text,
  p_target_score integer DEFAULT 11,
  p_active_court_ids uuid[] DEFAULT '{}'::uuid[],
  p_court_tier_overrides jsonb DEFAULT '{}'::jsonb,
  p_division_mode text DEFAULT NULL::text,
  p_rating_system text DEFAULT NULL::text,
  p_rating_tolerance numeric DEFAULT 0.15,
  p_rating_max_spread numeric DEFAULT 0.60
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_club RECORD;
  v_slug TEXT;
  v_div_mode TEXT;
  v_rating_sys TEXT;
  v_tol NUMERIC(3,2) := LEAST(GREATEST(COALESCE(p_rating_tolerance, 0.15), 0), 1.0);
  v_spread NUMERIC(3,2) := LEAST(GREATEST(COALESCE(p_rating_max_spread, 0.60), 0.1), 3.0);
  v_row public.social_sessions%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT (public.is_club_venue_host(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF btrim(COALESCE(p_title, '')) = '' THEN RAISE EXCEPTION 'TITLE_REQUIRED'; END IF;

  SELECT slug, default_court_division_mode, default_rating_system INTO v_club FROM public.clubs WHERE id = p_club_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLUB_NOT_FOUND'; END IF;

  v_div_mode := COALESCE(NULLIF(lower(btrim(COALESCE(p_division_mode, ''))), ''), v_club.default_court_division_mode, 'paddle_tier');
  IF v_div_mode NOT IN ('paddle_tier', 'rating_scale') THEN v_div_mode := 'paddle_tier'; END IF;

  v_rating_sys := COALESCE(NULLIF(lower(btrim(COALESCE(p_rating_system, ''))), ''), v_club.default_rating_system, 'pvna');
  IF v_rating_sys NOT IN ('pvna', 'dupr', 'custom') THEN v_rating_sys := 'pvna'; END IF;

  v_slug := left(regexp_replace(lower(COALESCE(v_club.slug, 'pickgo')), '[^a-z0-9]+', '-', 'g'), 28)
    || '-' || to_char(p_session_date, 'MMDD')
    || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  INSERT INTO public.social_sessions (
    club_id, title, session_date, start_time, end_time,
    max_players, member_fee, guest_fee, allow_public_dropin,
    public_slug, matching_mode, rotation_rule, target_score,
    status, active_court_ids, court_tier_overrides, created_by,
    division_mode, rating_system, rating_tolerance, rating_max_spread
  )
  VALUES (
    p_club_id, btrim(p_title), p_session_date, p_start_time, p_end_time,
    GREATEST(COALESCE(p_max_players, 24), 4), GREATEST(COALESCE(p_member_fee, 50000), 0), GREATEST(COALESCE(p_guest_fee, 70000), 0),
    COALESCE(p_allow_public_dropin, true), v_slug,
    COALESCE(NULLIF(p_matching_mode, ''), 'tier_courts'), COALESCE(NULLIF(p_rotation_rule, ''), 'four_out'),
    CASE WHEN p_target_score IN (11, 15, 21) THEN p_target_score ELSE 11 END,
    'open', COALESCE(p_active_court_ids, '{}'), COALESCE(p_court_tier_overrides, '{}'::jsonb), v_actor_id,
    v_div_mode, v_rating_sys, v_tol, v_spread
  )
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, v_actor_id, 'social_session_created', 'social_session', v_row.id,
    jsonb_build_object(
      'title', v_row.title, 'session_date', v_row.session_date,
      'matching_mode', v_row.matching_mode, 'rotation_rule', v_row.rotation_rule,
      'division_mode', v_row.division_mode, 'rating_system', v_row.rating_system, 'public_slug', v_row.public_slug
    )
  );

  RETURN to_jsonb(v_row);
END;
$function$;

-- 5.6 update_social_session_settings
CREATE OR REPLACE FUNCTION public.update_social_session_settings(
  p_session_id uuid,
  p_matching_mode text DEFAULT NULL::text,
  p_rotation_rule text DEFAULT NULL::text,
  p_status text DEFAULT NULL::text,
  p_active_court_ids uuid[] DEFAULT NULL::uuid[],
  p_court_tier_overrides jsonb DEFAULT NULL::jsonb,
  p_division_mode text DEFAULT NULL::text,
  p_rating_system text DEFAULT NULL::text,
  p_rating_tolerance numeric DEFAULT NULL::numeric,
  p_rating_max_spread numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_row public.social_sessions%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_row FROM public.social_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  IF NOT (public.is_club_venue_host(v_row.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;
  PERFORM public._assert_club_venue_feature(v_row.club_id);

  UPDATE public.social_sessions
  SET
    matching_mode = COALESCE(NULLIF(p_matching_mode, ''), matching_mode),
    rotation_rule = COALESCE(NULLIF(p_rotation_rule, ''), rotation_rule),
    status = COALESCE(NULLIF(p_status, ''), status),
    active_court_ids = COALESCE(p_active_court_ids, active_court_ids),
    court_tier_overrides = COALESCE(p_court_tier_overrides, court_tier_overrides),
    division_mode = CASE WHEN p_division_mode IN ('paddle_tier', 'rating_scale') THEN p_division_mode ELSE division_mode END,
    rating_system = CASE WHEN p_rating_system IN ('pvna', 'dupr', 'custom') THEN p_rating_system ELSE rating_system END,
    rating_tolerance = CASE WHEN p_rating_tolerance IS NOT NULL THEN LEAST(GREATEST(p_rating_tolerance, 0), 1.0) ELSE rating_tolerance END,
    rating_max_spread = CASE WHEN p_rating_max_spread IS NOT NULL THEN LEAST(GREATEST(p_rating_max_spread, 0.1), 3.0) ELSE rating_max_spread END,
    updated_at = now()
  WHERE id = p_session_id
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_row.club_id, v_actor_id, 'social_session_updated', 'social_session', v_row.id,
    jsonb_build_object(
      'matching_mode', v_row.matching_mode, 'rotation_rule', v_row.rotation_rule,
      'division_mode', v_row.division_mode, 'rating_system', v_row.rating_system, 'status', v_row.status
    )
  );

  RETURN to_jsonb(v_row);
END;
$function$;

-- 5.7 join_or_add_social_entry
CREATE OR REPLACE FUNCTION public.join_or_add_social_entry(
  p_session_id uuid,
  p_user_id uuid DEFAULT NULL::uuid,
  p_player_id uuid DEFAULT NULL::uuid,
  p_display_name text DEFAULT NULL::text,
  p_gender text DEFAULT NULL::text,
  p_is_guest boolean DEFAULT false,
  p_skill_tier integer DEFAULT NULL::integer,
  p_auto_checkin boolean DEFAULT false,
  p_rating_value numeric DEFAULT NULL::numeric,
  p_rating_source text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_session public.social_sessions%ROWTYPE;
  v_is_host BOOLEAN;
  v_target_user_id UUID;
  v_target_player_id UUID := p_player_id;
  v_name TEXT;
  v_gender TEXT;
  v_is_guest BOOLEAN := COALESCE(p_is_guest, false);
  v_tier INTEGER;
  v_rating_val NUMERIC(4,2) := p_rating_value;
  v_rating_src TEXT := COALESCE(NULLIF(lower(btrim(COALESCE(p_rating_source, ''))), ''), 'unset');
  v_active_count INTEGER;
  v_status TEXT;
  v_fee NUMERIC(12,0);
  v_existing public.social_session_entries%ROWTYPE;
  v_row public.social_session_entries%ROWTYPE;
  v_pl RECORD;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  PERFORM public._assert_club_venue_feature(v_session.club_id);
  IF v_session.status NOT IN ('draft', 'open', 'in_progress') THEN RAISE EXCEPTION 'SESSION_CLOSED'; END IF;

  v_is_host := public.is_club_venue_host(v_session.club_id) OR public.is_platform_admin();

  IF v_is_guest THEN
    IF NOT v_is_host THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
    v_target_user_id := NULL;
  ELSE
    v_target_user_id := COALESCE(p_user_id, v_actor_id);
    IF v_target_user_id <> v_actor_id AND NOT v_is_host THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
    IF NOT v_is_host AND NOT public.is_club_member(v_session.club_id) AND NOT v_session.allow_public_dropin THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
    END IF;
  END IF;

  IF v_target_user_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.social_session_entries WHERE session_id = p_session_id AND user_id = v_target_user_id AND checkin_status <> 'cancelled' LIMIT 1;
    IF FOUND THEN RETURN to_jsonb(v_existing); END IF;
  END IF;

  v_name := NULLIF(btrim(COALESCE(p_display_name, '')), '');
  v_gender := NULLIF(lower(btrim(COALESCE(p_gender, ''))), '');
  IF v_gender NOT IN ('male', 'female', 'other') THEN v_gender := NULL; END IF;

  IF v_target_user_id IS NOT NULL THEN
    SELECT
      COALESCE(v_name, NULLIF(btrim(display_name), ''), NULLIF(btrim(full_name), ''), 'Thành viên'),
      COALESCE(v_gender, CASE WHEN gender::text IN ('male', 'female', 'other') THEN gender::text ELSE NULL END)
    INTO v_name, v_gender
    FROM public.profiles WHERE id = v_target_user_id;

    IF v_target_player_id IS NULL THEN
      SELECT id INTO v_target_player_id FROM public.players WHERE club_id = v_session.club_id AND profile_id = v_target_user_id LIMIT 1;
    END IF;

    IF NOT public.is_club_member(v_session.club_id) THEN v_is_guest := true; END IF;
  END IF;

  v_name := COALESCE(v_name, 'Khách mới');
  IF p_skill_tier IS NOT NULL AND p_skill_tier BETWEEN 1 AND 4 THEN
    v_tier := p_skill_tier;
  ELSE
    v_tier := public._resolve_player_public_tier_order(v_session.club_id, v_target_user_id, v_target_player_id);
  END IF;

  IF v_rating_val IS NOT NULL THEN
    IF v_rating_val < 0 OR v_rating_val > 10 THEN RAISE EXCEPTION 'INVALID_RATING_VALUE'; END IF;
    IF v_rating_src NOT IN ('pvna_verified', 'dupr_profile', 'self_declared', 'zalo_poll', 'host_assigned') THEN
      v_rating_src := CASE WHEN v_is_host THEN 'host_assigned' ELSE 'self_declared' END;
    END IF;
  ELSIF v_session.division_mode = 'rating_scale' AND (v_target_player_id IS NOT NULL OR v_target_user_id IS NOT NULL) THEN
    SELECT pvna_doubles_rating, pvna_rating, pvna_singles_rating, pvna_verified_at, dupr_rating
    INTO v_pl
    FROM public.players
    WHERE (v_target_player_id IS NOT NULL AND id = v_target_player_id)
       OR (v_target_user_id IS NOT NULL AND profile_id = v_target_user_id AND club_id = v_session.club_id)
    ORDER BY (id = v_target_player_id) DESC
    LIMIT 1;
    IF FOUND THEN
      IF v_session.rating_system = 'pvna' THEN
        v_rating_val := COALESCE(v_pl.pvna_doubles_rating, v_pl.pvna_rating, v_pl.pvna_singles_rating);
        IF v_rating_val IS NOT NULL THEN
          v_rating_src := CASE WHEN v_pl.pvna_verified_at IS NOT NULL THEN 'pvna_verified' ELSE 'self_declared' END;
        END IF;
      ELSIF v_session.rating_system = 'dupr' THEN
        v_rating_val := v_pl.dupr_rating;
        IF v_rating_val IS NOT NULL THEN v_rating_src := 'dupr_profile'; END IF;
      END IF;
    END IF;
  ELSE
    v_rating_src := 'unset';
  END IF;

  SELECT count(*)::integer INTO v_active_count
  FROM public.social_session_entries
  WHERE session_id = p_session_id AND checkin_status NOT IN ('cancelled', 'left', 'waitlist');

  IF v_is_host AND p_auto_checkin THEN v_status := 'checked_in';
  ELSIF v_active_count >= v_session.max_players THEN v_status := 'waitlist';
  ELSE v_status := 'registered';
  END IF;

  v_fee := CASE WHEN v_is_guest THEN v_session.guest_fee ELSE v_session.member_fee END;

  INSERT INTO public.social_session_entries (
    session_id, club_id, player_id, user_id, display_name, gender,
    is_guest, skill_tier, rating_value, rating_source,
    checkin_status, payment_status, fee_amount, checked_in_at, queue_joined_at
  )
  VALUES (
    p_session_id, v_session.club_id, v_target_player_id, v_target_user_id, v_name, v_gender,
    v_is_guest, v_tier, v_rating_val, v_rating_src,
    v_status, 'unpaid', v_fee,
    CASE WHEN v_status = 'checked_in' THEN now() ELSE NULL END, now()
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$function$;

-- 5.8 public_dropin_join_social_session
CREATE OR REPLACE FUNCTION public.public_dropin_join_social_session(
  p_public_slug text,
  p_display_name text,
  p_gender text DEFAULT NULL::text,
  p_skill_tier integer DEFAULT 2,
  p_rating_value numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_session public.social_sessions%ROWTYPE;
  v_clean_name TEXT := btrim(COALESCE(p_display_name, ''));
  v_gender TEXT := NULLIF(lower(btrim(COALESCE(p_gender, ''))), '');
  v_tier INTEGER := LEAST(GREATEST(COALESCE(p_skill_tier, 2), 1), 4);
  v_rating_val NUMERIC(4,2) := p_rating_value;
  v_rating_src TEXT := 'unset';
  v_active_count INTEGER;
  v_status TEXT;
  v_row public.social_session_entries%ROWTYPE;
  v_uid UUID := auth.uid();
BEGIN
  IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 80 THEN RAISE EXCEPTION 'INVALID_DISPLAY_NAME'; END IF;
  IF v_gender NOT IN ('male', 'female', 'other') THEN v_gender := NULL; END IF;
  IF v_rating_val IS NOT NULL THEN
    IF v_rating_val < 0 OR v_rating_val > 10 THEN RAISE EXCEPTION 'INVALID_RATING_VALUE'; END IF;
    v_rating_src := 'self_declared';
  END IF;

  SELECT * INTO v_session FROM public.social_sessions WHERE public_slug = p_public_slug FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  PERFORM public._assert_club_venue_feature(v_session.club_id);
  IF NOT v_session.allow_public_dropin OR v_session.status NOT IN ('open', 'in_progress') THEN RAISE EXCEPTION 'PUBLIC_DROPIN_DISABLED'; END IF;

  IF v_uid IS NOT NULL THEN
    SELECT * INTO v_row FROM public.social_session_entries WHERE session_id = v_session.id AND user_id = v_uid AND checkin_status <> 'cancelled' LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('entry_id', v_row.id, 'display_name', v_row.display_name, 'skill_tier', v_row.skill_tier, 'rating_value', v_row.rating_value, 'checkin_status', v_row.checkin_status, 'fee_amount', v_row.fee_amount, 'already_joined', true);
    END IF;
  END IF;

  SELECT count(*)::integer INTO v_active_count FROM public.social_session_entries WHERE session_id = v_session.id AND checkin_status NOT IN ('cancelled', 'left', 'waitlist');
  v_status := CASE WHEN v_active_count >= v_session.max_players THEN 'waitlist' ELSE 'registered' END;

  INSERT INTO public.social_session_entries (
    session_id, club_id, user_id, display_name, gender,
    is_guest, skill_tier, rating_value, rating_source,
    checkin_status, payment_status, fee_amount, queue_joined_at
  )
  VALUES (
    v_session.id, v_session.club_id, v_uid, v_clean_name, v_gender,
    true, v_tier, v_rating_val, v_rating_src,
    v_status, 'unpaid', v_session.guest_fee, now()
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('entry_id', v_row.id, 'display_name', v_row.display_name, 'skill_tier', v_row.skill_tier, 'rating_value', v_row.rating_value, 'checkin_status', v_row.checkin_status, 'fee_amount', v_row.fee_amount, 'already_joined', false);
END;
$function$;

-- 5.9 update_social_entry_status (allow self-cancel on own existing entry when Pro expired)
CREATE OR REPLACE FUNCTION public.update_social_entry_status(
  p_entry_id uuid,
  p_checkin_status text DEFAULT NULL::text,
  p_payment_status text DEFAULT NULL::text,
  p_skill_tier integer DEFAULT NULL::integer,
  p_fee_amount numeric DEFAULT NULL::numeric,
  p_rating_value numeric DEFAULT NULL::numeric,
  p_rating_source text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_entry public.social_session_entries%ROWTYPE;
  v_is_host BOOLEAN;
  v_is_self_cancel BOOLEAN := false;
  v_old_payment TEXT;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ENTRY_NOT_FOUND'; END IF;

  v_is_self_cancel := (
    v_entry.user_id = v_actor_id
    AND p_checkin_status = 'cancelled'
    AND p_payment_status IS NULL
    AND p_skill_tier IS NULL
    AND p_fee_amount IS NULL
    AND p_rating_value IS NULL
    AND p_rating_source IS NULL
  );

  IF NOT v_is_self_cancel THEN
    PERFORM public._assert_club_venue_feature(v_entry.club_id);
  END IF;

  v_is_host := public.is_club_venue_host(v_entry.club_id) OR public.is_platform_admin();
  v_old_payment := v_entry.payment_status;

  IF NOT v_is_host THEN
    IF v_entry.user_id IS DISTINCT FROM v_actor_id THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
    IF p_payment_status IS NOT NULL OR p_skill_tier IS NOT NULL OR p_fee_amount IS NOT NULL
       OR p_rating_value IS NOT NULL OR p_rating_source IS NOT NULL THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
    IF p_checkin_status NOT IN ('cancelled', 'resting', 'checked_in') THEN RAISE EXCEPTION 'FORBIDDEN_STATUS_TRANSITION'; END IF;
  END IF;

  IF p_rating_value IS NOT NULL AND (p_rating_value < 0 OR p_rating_value > 10) THEN RAISE EXCEPTION 'INVALID_RATING_VALUE'; END IF;

  UPDATE public.social_session_entries
  SET
    checkin_status = COALESCE(NULLIF(p_checkin_status, ''), checkin_status),
    payment_status = COALESCE(NULLIF(p_payment_status, ''), payment_status),
    skill_tier = CASE WHEN p_skill_tier BETWEEN 1 AND 4 THEN p_skill_tier ELSE skill_tier END,
    fee_amount = CASE WHEN p_fee_amount IS NOT NULL AND p_fee_amount >= 0 THEN p_fee_amount ELSE fee_amount END,
    rating_value = CASE
      WHEN p_rating_source = 'unset' THEN NULL
      WHEN p_rating_value IS NOT NULL THEN p_rating_value
      ELSE rating_value
    END,
    rating_source = CASE
      WHEN p_rating_source = 'unset' THEN 'unset'
      WHEN p_rating_value IS NOT NULL THEN COALESCE(NULLIF(lower(btrim(p_rating_source)), ''), 'host_assigned')
      ELSE rating_source
    END,
    checked_in_at = CASE WHEN p_checkin_status = 'checked_in' AND checked_in_at IS NULL THEN now() ELSE checked_in_at END,
    queue_joined_at = CASE WHEN p_checkin_status = 'checked_in' AND checkin_status IN ('registered', 'resting', 'waitlist') THEN now() ELSE queue_joined_at END
  WHERE id = p_entry_id
  RETURNING * INTO v_entry;

  IF v_is_host AND p_payment_status = 'paid' AND v_old_payment IS DISTINCT FROM 'paid' THEN
    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      v_entry.club_id, v_actor_id, 'social_entry_payment_confirmed', 'social_session_entry', v_entry.id,
      jsonb_build_object('session_id', v_entry.session_id, 'display_name', v_entry.display_name, 'fee_amount', v_entry.fee_amount, 'is_guest', v_entry.is_guest)
    );
  END IF;

  RETURN to_jsonb(v_entry);
END;
$function$;

-- 5.10 assign_social_court_match
CREATE OR REPLACE FUNCTION public.assign_social_court_match(
  p_session_id uuid,
  p_court_id uuid,
  p_team_a_entry_ids uuid[],
  p_team_b_entry_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_session public.social_sessions%ROWTYPE;
  v_court public.club_courts%ROWTYPE;
  v_all_ids UUID[];
  v_distinct_count INTEGER;
  v_playing_count INTEGER;
  v_active_match_count INTEGER;
  v_round_number INTEGER;
  v_match public.social_court_matches%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF NOT public.is_club_venue_host(v_session.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(v_session.club_id);

  IF array_length(p_team_a_entry_ids, 1) IS DISTINCT FROM 2
     OR array_length(p_team_b_entry_ids, 1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'INVALID_TEAM_SIZE_MUST_BE_2V2';
  END IF;

  v_all_ids := p_team_a_entry_ids || p_team_b_entry_ids;
  SELECT count(DISTINCT x)::integer INTO v_distinct_count FROM unnest(v_all_ids) AS x;
  IF v_distinct_count <> 4 THEN
    RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_MATCH';
  END IF;

  SELECT * INTO v_court
  FROM public.club_courts
  WHERE id = p_court_id AND club_id = v_session.club_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_court.is_active THEN
    RAISE EXCEPTION 'COURT_NOT_AVAILABLE';
  END IF;

  IF v_court.status IN ('maintenance', 'reserved_private', 'occupied') THEN
    RAISE EXCEPTION 'COURT_BUSY_OR_MAINTENANCE';
  END IF;

  SELECT count(*)::integer INTO v_active_match_count
  FROM public.social_court_matches
  WHERE session_id = p_session_id
    AND court_id = p_court_id
    AND status IN ('calling', 'playing');
  IF v_active_match_count > 0 THEN
    RAISE EXCEPTION 'COURT_HAS_ACTIVE_MATCH';
  END IF;

  PERFORM 1
  FROM public.social_session_entries
  WHERE id = ANY(v_all_ids)
    AND session_id = p_session_id
  FOR UPDATE;

  SELECT count(*)::integer INTO v_playing_count
  FROM public.social_session_entries
  WHERE id = ANY(v_all_ids)
    AND session_id = p_session_id
    AND checkin_status = 'playing';
  IF v_playing_count > 0 THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_PLAYING';
  END IF;

  SELECT count(*)::integer INTO v_playing_count
  FROM public.social_session_entries
  WHERE id = ANY(v_all_ids)
    AND session_id = p_session_id;
  IF v_playing_count <> 4 THEN
    RAISE EXCEPTION 'ENTRY_NOT_IN_SESSION';
  END IF;

  SELECT COALESCE(MAX(round_number), 0) + 1 INTO v_round_number
  FROM public.social_court_matches
  WHERE session_id = p_session_id;

  INSERT INTO public.social_court_matches (
    session_id, club_id, court_id, round_number,
    team_a_entry_ids, team_b_entry_ids, status, started_at, created_by
  )
  VALUES (
    p_session_id, v_session.club_id, p_court_id, v_round_number,
    p_team_a_entry_ids, p_team_b_entry_ids, 'playing', now(), v_actor_id
  )
  RETURNING * INTO v_match;

  UPDATE public.social_session_entries
  SET checkin_status = 'playing'
  WHERE id = ANY(v_all_ids) AND session_id = p_session_id;

  UPDATE public.club_courts
  SET status = 'occupied', updated_at = now()
  WHERE id = p_court_id;

  IF v_session.status = 'open' THEN
    UPDATE public.social_sessions
    SET status = 'in_progress', updated_at = now()
    WHERE id = p_session_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_session.club_id,
    v_actor_id,
    'social_court_match_assigned',
    'social_court_match',
    v_match.id,
    jsonb_build_object(
      'session_id', p_session_id,
      'court_id', p_court_id,
      'court_name', v_court.name,
      'round_number', v_round_number
    )
  );

  RETURN to_jsonb(v_match);
END;
$function$;

-- 5.11 complete_social_court_match
CREATE OR REPLACE FUNCTION public.complete_social_court_match(
  p_match_id uuid,
  p_score_a integer DEFAULT NULL::integer,
  p_score_b integer DEFAULT NULL::integer,
  p_winner_side text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_match public.social_court_matches%ROWTYPE;
  v_session public.social_sessions%ROWTYPE;
  v_all_ids UUID[];
  v_winner TEXT := NULLIF(lower(btrim(COALESCE(p_winner_side, ''))), '');
  v_winner_ids UUID[] := '{}';
  v_loser_ids UUID[] := '{}';
  v_stay_ids UUID[] := '{}';
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_match FROM public.social_court_matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND';
  END IF;

  IF NOT public.is_club_venue_host(v_match.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(v_match.club_id);

  IF v_match.status IN ('completed', 'cancelled') THEN
    RETURN to_jsonb(v_match);
  END IF;

  SELECT * INTO v_session FROM public.social_sessions WHERE id = v_match.session_id;

  IF v_winner IS NULL AND p_score_a IS NOT NULL AND p_score_b IS NOT NULL AND p_score_a <> p_score_b THEN
    v_winner := CASE WHEN p_score_a > p_score_b THEN 'a' ELSE 'b' END;
  END IF;

  IF v_winner IS NOT NULL AND v_winner NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'INVALID_WINNER_SIDE';
  END IF;

  v_all_ids := v_match.team_a_entry_ids || v_match.team_b_entry_ids;

  UPDATE public.social_court_matches
  SET
    score_a = p_score_a,
    score_b = p_score_b,
    winner_side = v_winner,
    status = 'completed',
    ended_at = now()
  WHERE id = p_match_id
  RETURNING * INTO v_match;

  IF v_winner = 'a' THEN
    v_winner_ids := v_match.team_a_entry_ids;
    v_loser_ids := v_match.team_b_entry_ids;
  ELSIF v_winner = 'b' THEN
    v_winner_ids := v_match.team_b_entry_ids;
    v_loser_ids := v_match.team_a_entry_ids;
  END IF;

  UPDATE public.social_session_entries
  SET
    checkin_status = 'checked_in',
    games_played = games_played + 1,
    consecutive_wins = CASE
      WHEN v_winner IS NOT NULL AND id = ANY(v_winner_ids) THEN consecutive_wins + 1
      ELSE 0
    END,
    last_match_ended_at = now(),
    queue_joined_at = now()
  WHERE id = ANY(v_all_ids) AND session_id = v_match.session_id;

  UPDATE public.club_courts
  SET status = 'available', updated_at = now()
  WHERE id = v_match.court_id;

  IF v_winner IS NOT NULL AND v_session.rotation_rule IN ('winner_stays_cap2', 'winner_split_cap2') THEN
    SELECT COALESCE(array_agg(id), '{}') INTO v_stay_ids
    FROM public.social_session_entries
    WHERE id = ANY(v_winner_ids)
      AND consecutive_wins < 2;
  END IF;

  RETURN jsonb_build_object(
    'match', to_jsonb(v_match),
    'stay_suggestion_entry_ids', to_jsonb(v_stay_ids),
    'rotation_rule', v_session.rotation_rule
  );
END;
$function$;

-- 5.12 bulk_sync_social_entries_from_zalo
CREATE OR REPLACE FUNCTION public.bulk_sync_social_entries_from_zalo(
  p_session_id uuid,
  p_entries jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.social_sessions%ROWTYPE;
  v_active_count INTEGER := 0;
  v_inserted INTEGER := 0;
  v_updated_existing INTEGER := 0;
  v_waitlist INTEGER := 0;
  v_skipped INTEGER := 0;
  v_elem JSONB;
  v_display_name TEXT;
  v_zalo_name TEXT;
  v_player_id UUID;
  v_user_id UUID;
  v_gender TEXT;
  v_tier INTEGER;
  v_rating_val NUMERIC(4,2);
  v_rating_src TEXT;
  v_voted_labels TEXT[];
  v_flexible BOOLEAN;
  v_is_member BOOLEAN;
  v_fee NUMERIC(12,0);
  v_checkin_status TEXT;
  v_existing public.social_session_entries%ROWTYPE;
  v_latest_entries JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  IF NOT (public.is_club_staff(v_session.club_id) OR public.is_club_venue_host(v_session.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;
  PERFORM public._assert_club_venue_feature(v_session.club_id);
  IF v_session.status IN ('completed', 'cancelled') THEN RAISE EXCEPTION 'SESSION_CLOSED'; END IF;
  IF jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) < 1 OR jsonb_array_length(p_entries) > 120 THEN
    RAISE EXCEPTION 'INVALID_ENTRIES_PAYLOAD';
  END IF;

  SELECT count(*)::integer INTO v_active_count FROM public.social_session_entries WHERE session_id = p_session_id AND checkin_status NOT IN ('cancelled', 'left', 'waitlist');

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_entries)
  LOOP
    v_display_name := btrim(COALESCE(v_elem->>'display_name', ''));
    IF v_display_name = '' THEN v_skipped := v_skipped + 1; CONTINUE; END IF;
    v_zalo_name := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'zalo_display_name', '')), ''), v_display_name);
    v_player_id := CASE WHEN NULLIF(btrim(COALESCE(v_elem->>'player_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (v_elem->>'player_id')::uuid ELSE NULL END;
    v_user_id := CASE WHEN NULLIF(btrim(COALESCE(v_elem->>'user_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (v_elem->>'user_id')::uuid ELSE NULL END;
    v_gender := lower(NULLIF(btrim(COALESCE(v_elem->>'gender', '')), ''));
    IF v_gender NOT IN ('male', 'female', 'other') THEN v_gender := NULL; END IF;
    v_tier := LEAST(GREATEST(COALESCE((v_elem->>'skill_tier')::integer, 2), 1), 4);
    v_rating_val := CASE WHEN NULLIF(btrim(COALESCE(v_elem->>'rating_value', '')), '') ~ '^\d+(\.\d+)?$' THEN LEAST(GREATEST((v_elem->>'rating_value')::numeric(4,2), 0), 10) ELSE NULL END;
    v_rating_src := CASE WHEN v_rating_val IS NULL THEN 'unset' WHEN COALESCE(v_elem->>'rating_source', '') IN ('pvna_verified', 'dupr_profile', 'self_declared', 'zalo_poll', 'host_assigned') THEN v_elem->>'rating_source' ELSE 'zalo_poll' END;

    IF jsonb_typeof(v_elem->'voted_option_labels') = 'array' THEN
      SELECT COALESCE(array_agg(DISTINCT btrim(val)), ARRAY[]::text[]) INTO v_voted_labels FROM jsonb_array_elements_text(v_elem->'voted_option_labels') AS val WHERE btrim(val) <> '';
    ELSE
      v_voted_labels := ARRAY[]::text[];
    END IF;
    v_flexible := COALESCE((v_elem->>'is_flexible_tier')::boolean, false) OR (array_length(v_voted_labels, 1) >= 2);

    SELECT * INTO v_existing FROM public.social_session_entries e
    WHERE e.session_id = p_session_id AND e.checkin_status <> 'cancelled'
      AND (
        (v_user_id IS NOT NULL AND e.user_id = v_user_id)
        OR (v_player_id IS NOT NULL AND e.player_id = v_player_id)
        OR lower(trim(COALESCE(e.zalo_display_name, ''))) = lower(trim(v_zalo_name))
        OR lower(trim(e.display_name)) = lower(trim(v_display_name))
      )
    ORDER BY (e.user_id IS NOT NULL) DESC, e.created_at ASC LIMIT 1;

    IF FOUND THEN
      UPDATE public.social_session_entries
      SET
        voted_option_labels = ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(voted_option_labels, '{}'::text[]) || COALESCE(v_voted_labels, '{}'::text[])) AS x WHERE btrim(x) <> ''),
        is_flexible_tier = (COALESCE(is_flexible_tier, false) OR v_flexible),
        zalo_display_name = COALESCE(zalo_display_name, v_zalo_name),
        rating_value = COALESCE(rating_value, v_rating_val),
        rating_source = CASE WHEN rating_value IS NULL AND v_rating_val IS NOT NULL THEN v_rating_src ELSE rating_source END
      WHERE id = v_existing.id;
      v_updated_existing := v_updated_existing + 1;
    ELSE
      v_is_member := (v_user_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.club_members cm WHERE cm.club_id = v_session.club_id AND cm.user_id = v_user_id AND cm.status = 'active')) OR (COALESCE((v_elem->>'is_guest')::boolean, true) = false);
      v_fee := CASE WHEN v_is_member THEN v_session.member_fee ELSE v_session.guest_fee END;
      v_checkin_status := CASE WHEN v_active_count >= v_session.max_players THEN 'waitlist' ELSE 'registered' END;

      INSERT INTO public.social_session_entries (
        session_id, club_id, player_id, user_id, display_name, zalo_display_name, gender, is_guest,
        skill_tier, rating_value, rating_source, source_channel, voted_option_labels, is_flexible_tier,
        checkin_status, payment_status, fee_amount
      ) VALUES (
        p_session_id, v_session.club_id, v_player_id, v_user_id, v_display_name, v_zalo_name, v_gender, NOT v_is_member,
        v_tier, v_rating_val, v_rating_src, 'zalo_poll', COALESCE(v_voted_labels, '{}'::text[]), v_flexible,
        v_checkin_status, 'unpaid', v_fee
      );

      v_inserted := v_inserted + 1;
      IF v_checkin_status = 'waitlist' THEN v_waitlist := v_waitlist + 1; ELSE v_active_count := v_active_count + 1; END IF;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (v_session.club_id, v_uid, 'sync_social_entries_from_zalo', 'social_session', p_session_id, jsonb_build_object('inserted_count', v_inserted, 'updated_existing_count', v_updated_existing, 'waitlist_count', v_waitlist, 'skipped_count', v_skipped));

  SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.games_played ASC, e.queue_joined_at ASC), '[]'::jsonb) INTO v_latest_entries
  FROM public.social_session_entries e WHERE e.session_id = p_session_id AND e.checkin_status <> 'cancelled';

  RETURN jsonb_build_object('inserted_count', v_inserted, 'updated_existing_count', v_updated_existing, 'waitlist_count', v_waitlist, 'skipped_count', v_skipped, 'entries', v_latest_entries);
END;
$function$;

-- 5.13 claim_social_session_zalo_entry
CREATE OR REPLACE FUNCTION public.claim_social_session_zalo_entry(
  p_entry_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_entry public.social_session_entries%ROWTYPE;
  v_session public.social_sessions%ROWTYPE;
  v_updated public.social_session_entries%ROWTYPE;
  v_profile_name TEXT := NULL;
  v_profile_gender TEXT := NULL;
  v_player_id UUID := NULL;
  v_verified_tier INTEGER := NULL;
  v_is_member BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_entry
  FROM public.social_session_entries
  WHERE id = p_entry_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTRY_NOT_FOUND';
  END IF;

  PERFORM public._assert_club_venue_feature(v_entry.club_id);

  SELECT * INTO v_session
  FROM public.social_sessions
  WHERE id = v_entry.session_id;

  IF NOT FOUND OR v_session.status NOT IN ('open', 'in_progress') THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  IF v_entry.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'ENTRY_ALREADY_CLAIMED: Suất này đã có người xác nhận';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.social_session_entries e
    WHERE e.session_id = v_entry.session_id
      AND e.user_id = v_uid
      AND e.checkin_status <> 'cancelled'
      AND e.id <> p_entry_id
  ) THEN
    RAISE EXCEPTION 'ALREADY_IN_SESSION: Tài khoản của bạn đã có tên trong ca này';
  END IF;

  SELECT
    COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pr.full_name), '')),
    CASE WHEN pr.gender::text IN ('male', 'female', 'other') THEN pr.gender::text ELSE NULL END
  INTO v_profile_name, v_profile_gender
  FROM public.profiles pr
  WHERE pr.id = v_uid;

  SELECT pl.id INTO v_player_id
  FROM public.players pl
  WHERE pl.profile_id = v_uid
    AND pl.club_id = v_entry.club_id
  ORDER BY pl.created_at ASC
  LIMIT 1;

  IF v_player_id IS NULL THEN
    SELECT pl.id INTO v_player_id
    FROM public.players pl
    WHERE pl.profile_id = v_uid
    ORDER BY pl.created_at ASC
    LIMIT 1;
  END IF;

  SELECT b.tier_order INTO v_verified_tier
  FROM public.player_skill_badges b
  WHERE b.club_id = v_entry.club_id
    AND b.profile_id = v_uid
    AND b.tier_order BETWEEN 1 AND 4
  LIMIT 1;

  v_is_member := public.is_club_member(v_entry.club_id);

  UPDATE public.social_session_entries
  SET
    user_id = v_uid,
    player_id = COALESCE(v_player_id, player_id),
    zalo_display_name = COALESCE(zalo_display_name, v_entry.display_name),
    display_name = COALESCE(NULLIF(v_profile_name, ''), display_name),
    gender = COALESCE(v_profile_gender, gender),
    is_guest = NOT v_is_member,
    fee_amount = CASE
      WHEN payment_status = 'unpaid' AND v_is_member THEN v_session.member_fee
      ELSE fee_amount
    END,
    skill_tier = COALESCE(v_verified_tier, skill_tier)
  WHERE id = p_entry_id
  RETURNING * INTO v_updated;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_entry.club_id,
    v_uid,
    'claim_social_zalo_entry',
    'social_session_entry',
    p_entry_id,
    jsonb_build_object(
      'session_id', v_entry.session_id,
      'zalo_display_name', v_updated.zalo_display_name,
      'claimed_display_name', v_updated.display_name,
      'is_member', v_is_member,
      'verified_tier', v_verified_tier
    )
  );

  RETURN to_jsonb(v_updated);
END;
$function$;

-- 5.14 upsert_club_canteen_item
CREATE OR REPLACE FUNCTION public.upsert_club_canteen_item(
  p_club_id uuid,
  p_item_id uuid DEFAULT NULL::uuid,
  p_name text DEFAULT NULL::text,
  p_category text DEFAULT 'drink'::text,
  p_price_vnd numeric DEFAULT 0,
  p_unit_label text DEFAULT 'chai'::text,
  p_image_url text DEFAULT NULL::text,
  p_is_available boolean DEFAULT true,
  p_is_active boolean DEFAULT true,
  p_sort_order integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_row public.club_canteen_items%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_venue_host(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(p_club_id);

  IF p_category NOT IN ('drink', 'electrolyte', 'coffee_tea', 'snack', 'gear') THEN
    RAISE EXCEPTION 'INVALID_CANTEEN_CATEGORY';
  END IF;

  IF COALESCE(p_price_vnd, 0) < 0 THEN
    RAISE EXCEPTION 'INVALID_PRICE';
  END IF;

  IF p_item_id IS NOT NULL THEN
    SELECT * INTO v_row
    FROM public.club_canteen_items
    WHERE id = p_item_id AND club_id = p_club_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'CANTEEN_ITEM_NOT_FOUND';
    END IF;

    UPDATE public.club_canteen_items
    SET
      name = COALESCE(NULLIF(btrim(p_name), ''), name),
      category = COALESCE(NULLIF(p_category, ''), category),
      price_vnd = CASE WHEN p_price_vnd IS NOT NULL THEN p_price_vnd ELSE price_vnd END,
      unit_label = COALESCE(NULLIF(btrim(p_unit_label), ''), unit_label),
      image_url = CASE WHEN p_image_url IS NOT NULL THEN NULLIF(btrim(p_image_url), '') ELSE image_url END,
      is_available = COALESCE(p_is_available, is_available),
      is_active = COALESCE(p_is_active, is_active),
      sort_order = COALESCE(p_sort_order, sort_order),
      updated_at = now()
    WHERE id = p_item_id
    RETURNING * INTO v_row;
  ELSE
    IF btrim(COALESCE(p_name, '')) = '' THEN
      RAISE EXCEPTION 'ITEM_NAME_REQUIRED';
    END IF;

    INSERT INTO public.club_canteen_items (
      club_id, name, category, price_vnd, unit_label, image_url,
      is_available, is_active, sort_order
    )
    VALUES (
      p_club_id,
      btrim(p_name),
      p_category,
      COALESCE(p_price_vnd, 0),
      COALESCE(NULLIF(btrim(p_unit_label), ''), 'chai'),
      NULLIF(btrim(COALESCE(p_image_url, '')), ''),
      COALESCE(p_is_available, true),
      COALESCE(p_is_active, true),
      COALESCE(p_sort_order, 0)
    )
    RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_actor_id,
    'club_canteen_item_upserted',
    'club_canteen_item',
    v_row.id,
    jsonb_build_object(
      'name', v_row.name,
      'category', v_row.category,
      'price_vnd', v_row.price_vnd,
      'is_available', v_row.is_available,
      'is_active', v_row.is_active
    )
  );

  RETURN to_jsonb(v_row);
END;
$function$;

-- 5.15 seed_default_canteen_menu
CREATE OR REPLACE FUNCTION public.seed_default_canteen_menu(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_existing_count INTEGER;
  v_items JSONB;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_venue_host(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(p_club_id);

  SELECT count(*)::integer INTO v_existing_count
  FROM public.club_canteen_items
  WHERE club_id = p_club_id AND is_active = true;

  IF v_existing_count = 0 THEN
    INSERT INTO public.club_canteen_items (club_id, name, category, price_vnd, unit_label, is_available, is_active, sort_order)
    VALUES
      (p_club_id, 'Nước suối lạnh', 'drink', 10000, 'chai', true, true, 1),
      (p_club_id, 'Revive', 'electrolyte', 15000, 'chai', true, true, 2),
      (p_club_id, 'Revive Chanh muối', 'electrolyte', 15000, 'chai', true, true, 3),
      (p_club_id, 'Pocari Sweat', 'electrolyte', 20000, 'chai', true, true, 4),
      (p_club_id, 'Nước dừa tươi', 'drink', 25000, 'trái', true, true, 5),
      (p_club_id, 'Cà phê sữa đá', 'coffee_tea', 20000, 'ly', true, true, 6),
      (p_club_id, 'Ly đá bi', 'drink', 5000, 'ly', true, true, 7),
      (p_club_id, 'Bóng Pickleball lẻ', 'gear', 35000, 'quả', true, true, 8);

    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      p_club_id,
      v_actor_id,
      'club_canteen_menu_seeded',
      'club',
      p_club_id,
      jsonb_build_object('seeded_count', 8)
    );
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.sort_order, i.created_at), '[]'::jsonb)
  INTO v_items
  FROM public.club_canteen_items i
  WHERE i.club_id = p_club_id AND i.is_active = true;

  RETURN jsonb_build_object('items', v_items, 'seeded', (v_existing_count = 0));
END;
$function$;

-- 5.16 create_social_drink_order
CREATE OR REPLACE FUNCTION public.create_social_drink_order(
  p_session_id uuid,
  p_items jsonb,
  p_entry_id uuid DEFAULT NULL::uuid,
  p_customer_name text DEFAULT NULL::text,
  p_court_id uuid DEFAULT NULL::uuid,
  p_delivery_location_label text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text,
  p_payment_mode text DEFAULT 'add_to_tab'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.social_sessions%ROWTYPE;
  v_is_host BOOLEAN := false;
  v_entry public.social_session_entries%ROWTYPE;
  v_entry_id UUID := NULL;
  v_customer_name TEXT;
  v_court_id UUID := p_court_id;
  v_delivery_label TEXT;
  v_payment_mode TEXT := COALESCE(NULLIF(p_payment_mode, ''), 'add_to_tab');
  v_order_count INTEGER := 0;
  v_total_vnd NUMERIC(12,0) := 0;
  v_order public.social_drink_orders%ROWTYPE;
  v_elem JSONB;
  v_item_id UUID;
  v_qty INTEGER;
  v_item_row public.club_canteen_items%ROWTYPE;
  v_line_total NUMERIC(12,0);
  v_items_snapshot JSONB := '[]'::jsonb;
  v_staff_ids JSONB := '[]'::jsonb;
BEGIN
  IF v_payment_mode NOT IN ('add_to_tab', 'transfer_now', 'cash_on_delivery') THEN
    v_payment_mode := 'add_to_tab';
  END IF;

  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  PERFORM public._assert_club_venue_feature(v_session.club_id);

  IF v_session.status NOT IN ('open', 'in_progress') THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED';
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_host := public.is_club_venue_host(v_session.club_id);
  END IF;

  IF p_entry_id IS NOT NULL THEN
    SELECT * INTO v_entry
    FROM public.social_session_entries
    WHERE id = p_entry_id AND session_id = p_session_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ENTRY_NOT_IN_SESSION';
    END IF;
    IF NOT v_is_host AND NOT v_session.allow_public_dropin AND v_entry.user_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'FORBIDDEN_ORDER_ENTRY';
    END IF;
    v_entry_id := v_entry.id;
  ELSIF v_uid IS NOT NULL THEN
    SELECT * INTO v_entry
    FROM public.social_session_entries
    WHERE session_id = p_session_id AND user_id = v_uid AND checkin_status <> 'cancelled'
    LIMIT 1;
    IF FOUND THEN
      v_entry_id := v_entry.id;
    ELSIF NOT v_is_host AND NOT v_session.allow_public_dropin THEN
      RAISE EXCEPTION 'MUST_JOIN_SESSION_FIRST';
    END IF;
  ELSIF NOT v_session.allow_public_dropin THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT v_is_host THEN
    IF v_entry_id IS NOT NULL THEN
      SELECT count(*)::integer INTO v_order_count
      FROM public.social_drink_orders
      WHERE session_id = p_session_id AND entry_id = v_entry_id AND status <> 'cancelled';
    ELSIF v_uid IS NOT NULL THEN
      SELECT count(*)::integer INTO v_order_count
      FROM public.social_drink_orders
      WHERE session_id = p_session_id AND ordered_by_user_id = v_uid AND status <> 'cancelled';
    END IF;

    IF v_order_count >= 20 THEN
      RAISE EXCEPTION 'ORDER_LIMIT_EXCEEDED';
    END IF;
  END IF;

  v_customer_name := NULLIF(btrim(COALESCE(p_customer_name, '')), '');
  IF v_customer_name IS NULL AND v_entry_id IS NOT NULL THEN
    v_customer_name := v_entry.display_name;
  END IF;
  IF v_customer_name IS NULL AND v_uid IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(full_name), ''), 'Khách')
    INTO v_customer_name
    FROM public.profiles
    WHERE id = v_uid;
  END IF;
  v_customer_name := COALESCE(v_customer_name, 'Khách sân');

  IF v_court_id IS NULL AND v_entry_id IS NOT NULL THEN
    SELECT m.court_id, c.name
    INTO v_court_id, v_delivery_label
    FROM public.social_court_matches m
    JOIN public.club_courts c ON c.id = m.court_id
    WHERE m.session_id = p_session_id
      AND m.status IN ('calling', 'playing')
      AND (v_entry_id = ANY(m.team_a_entry_ids) OR v_entry_id = ANY(m.team_b_entry_ids))
    ORDER BY m.started_at DESC
    LIMIT 1;
  ELSIF v_court_id IS NOT NULL THEN
    SELECT name INTO v_delivery_label
    FROM public.club_courts
    WHERE id = v_court_id AND club_id = v_session.club_id;
    IF NOT FOUND THEN
      v_court_id := NULL;
    END IF;
  END IF;

  v_delivery_label := COALESCE(
    NULLIF(btrim(COALESCE(v_delivery_label, '')), ''),
    NULLIF(btrim(COALESCE(p_delivery_location_label, '')), ''),
    'Khu chờ / Quầy'
  );

  INSERT INTO public.social_drink_orders (
    session_id, club_id, entry_id, ordered_by_user_id, customer_name,
    court_id, delivery_location_label, note, total_amount_vnd,
    status, payment_mode, payment_status
  )
  VALUES (
    p_session_id, v_session.club_id, v_entry_id, v_uid, v_customer_name,
    v_court_id, v_delivery_label, NULLIF(btrim(COALESCE(p_note, '')), ''), 0,
    'pending', v_payment_mode, 'unpaid'
  )
  RETURNING * INTO v_order;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_item_id := (v_elem->>'item_id')::uuid;
    v_qty := COALESCE((v_elem->>'quantity')::integer, 0);

    IF v_qty < 1 OR v_qty > 20 THEN
      RAISE EXCEPTION 'INVALID_ITEM_QUANTITY';
    END IF;

    SELECT * INTO v_item_row
    FROM public.club_canteen_items
    WHERE id = v_item_id
      AND club_id = v_session.club_id
      AND is_active = true
      AND is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_UNAVAILABLE';
    END IF;

    v_line_total := v_item_row.price_vnd * v_qty;
    v_total_vnd := v_total_vnd + v_line_total;

    INSERT INTO public.social_drink_order_items (
      order_id, item_id, item_name_snapshot, unit_price_vnd, quantity, line_total_vnd
    )
    VALUES (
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

  SELECT COALESCE(jsonb_agg(DISTINCT cm.user_id), '[]'::jsonb)
  INTO v_staff_ids
  FROM public.club_members cm
  WHERE cm.club_id = v_session.club_id
    AND cm.status = 'active'
    AND (
      cm.role::text = ANY(ARRAY['owner', 'admin', 'coordinator'])
      OR EXISTS (
        SELECT 1 FROM public.club_membership_roles cmr
        WHERE cmr.membership_id = cm.id
          AND cmr.revoked_at IS NULL
          AND cmr.role_key = ANY(ARRAY['owner', 'admin', 'coordinator', 'activity_organizer'])
      )
    )
    AND (v_uid IS NULL OR cm.user_id <> v_uid);

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'session_id', p_session_id,
    'entry_id', v_entry_id,
    'customer_name', v_customer_name,
    'court_id', v_court_id,
    'delivery_location_label', v_delivery_label,
    'total_amount_vnd', v_total_vnd,
    'status', 'pending',
    'payment_mode', v_payment_mode,
    'payment_status', 'unpaid',
    'items', v_items_snapshot,
    'staff_notify_user_ids', v_staff_ids
  );
END;
$function$;

-- 5.17 update_social_drink_order_status (allow customer self-cancel on pending own order)
CREATE OR REPLACE FUNCTION public.update_social_drink_order_status(
  p_order_id uuid,
  p_status text,
  p_payment_status text DEFAULT NULL::text,
  p_cancel_reason text DEFAULT NULL::text,
  p_entry_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_order public.social_drink_orders%ROWTYPE;
  v_is_host BOOLEAN := false;
  v_is_self_cancel BOOLEAN := false;
  v_next_status TEXT := lower(btrim(COALESCE(p_status, '')));
  v_next_payment TEXT;
  v_wm public.water_matches%ROWTYPE;
  v_win_role TEXT;
  v_include_referee BOOLEAN := false;
  v_auto_settled BOOLEAN := false;
  v_participant_user_ids JSONB := '[]'::jsonb;
BEGIN
  IF v_next_status NOT IN ('pending', 'preparing', 'delivering', 'delivered', 'cancelled') THEN
    RAISE EXCEPTION 'INVALID_ORDER_STATUS';
  END IF;

  SELECT * INTO v_order FROM public.social_drink_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  v_is_self_cancel := (
    v_next_status = 'cancelled'
    AND v_order.status = 'pending'
    AND p_payment_status IS NULL
    AND (
      (v_uid IS NOT NULL AND v_order.ordered_by_user_id = v_uid)
      OR (p_entry_id IS NOT NULL AND v_order.entry_id = p_entry_id)
    )
  );

  IF NOT v_is_self_cancel THEN
    PERFORM public._assert_club_venue_feature(v_order.club_id);
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_host := public.is_club_venue_host(v_order.club_id) OR public.is_platform_admin();
  END IF;

  IF NOT v_is_host THEN
    IF NOT v_is_self_cancel THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
  END IF;

  IF v_next_status = 'cancelled' THEN
    v_next_payment := 'waived';
  ELSE
    v_next_payment := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_status, ''))), ''), v_order.payment_status);
    IF v_next_payment NOT IN ('unpaid', 'paid', 'waived') THEN
      RAISE EXCEPTION 'INVALID_PAYMENT_STATUS';
    END IF;
  END IF;

  UPDATE public.social_drink_orders
  SET
    status = v_next_status,
    payment_status = v_next_payment,
    cancel_reason = CASE
      WHEN v_next_status = 'cancelled' THEN COALESCE(NULLIF(btrim(p_cancel_reason), ''), cancel_reason)
      ELSE cancel_reason
    END,
    served_by = CASE WHEN v_is_host THEN v_uid ELSE served_by END,
    delivered_at = CASE WHEN v_next_status = 'delivered' AND delivered_at IS NULL THEN now() ELSE delivered_at END,
    paid_at = CASE WHEN v_next_payment = 'paid' AND paid_at IS NULL THEN now() ELSE paid_at END,
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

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
      'total_amount_vnd', v_order.total_amount_vnd,
      'cancel_reason', v_order.cancel_reason
    )
  );

  IF v_order.water_match_id IS NOT NULL AND v_next_status = 'delivered' THEN
    SELECT * INTO v_wm
    FROM public.water_matches
    WHERE id = v_order.water_match_id
      AND deleted_at IS NULL
      AND status = 'completed'
      AND treat_status = 'pending'
    FOR UPDATE;

    IF FOUND THEN
      UPDATE public.water_matches
      SET
        treat_status = 'settled',
        treat_settled_at = now(),
        treat_settled_by = v_uid,
        version = version + 1,
        updated_at = now()
      WHERE id = v_order.water_match_id;

      v_win_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_a' ELSE 'team_b' END;
      v_include_referee := COALESCE(v_wm.drink_rule->'loser_pays_for', '[]'::jsonb) @> '["referee"]'::jsonb;

      UPDATE public.water_match_participants
      SET
        treat_received_at = COALESCE(treat_received_at, now()),
        treat_received_by = COALESCE(treat_received_by, v_uid)
      WHERE water_match_id = v_order.water_match_id
        AND (
          role = v_win_role
          OR (v_include_referee AND role = 'referee')
        );

      INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
      VALUES (
        v_order.club_id,
        v_uid,
        'water_match_auto_settled_by_canteen',
        'water_match',
        v_order.water_match_id,
        jsonb_build_object(
          'order_id', v_order.id,
          'delivered_by', v_uid,
          'total_amount_vnd', v_order.total_amount_vnd,
          'delivery_location_label', v_order.delivery_location_label
        )
      );

      v_auto_settled := true;
    END IF;

    SELECT COALESCE(jsonb_agg(DISTINCT pl.profile_id), '[]'::jsonb)
    INTO v_participant_user_ids
    FROM public.water_match_participants wmp
    JOIN public.players pl ON pl.id = wmp.player_id
    WHERE wmp.water_match_id = v_order.water_match_id
      AND pl.profile_id IS NOT NULL;
  END IF;

  RETURN to_jsonb(v_order) || jsonb_build_object(
    'water_match_auto_settled', v_auto_settled,
    'participant_user_ids', v_participant_user_ids
  );
END;
$function$;

-- 5.18 settle_social_entry_combined_bill
CREATE OR REPLACE FUNCTION public.settle_social_entry_combined_bill(
  p_entry_id uuid,
  p_mark_entry_paid boolean DEFAULT true,
  p_mark_drinks_paid boolean DEFAULT true
)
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
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTRY_NOT_FOUND';
  END IF;

  IF NOT public.is_club_venue_host(v_entry.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(v_entry.club_id);

  IF COALESCE(p_mark_entry_paid, true) AND v_entry.payment_status = 'unpaid' THEN
    v_fee_settled := v_entry.fee_amount;
    UPDATE public.social_session_entries
    SET payment_status = 'paid'
    WHERE id = p_entry_id;
  END IF;

  IF COALESCE(p_mark_drinks_paid, true) THEN
    SELECT count(*)::integer, COALESCE(SUM(total_amount_vnd), 0)
    INTO v_drinks_count, v_drinks_settled
    FROM public.social_drink_orders
    WHERE entry_id = p_entry_id
      AND status <> 'cancelled'
      AND payment_status = 'unpaid';

    IF v_drinks_count > 0 THEN
      UPDATE public.social_drink_orders
      SET payment_status = 'paid', paid_at = now(), served_by = COALESCE(served_by, v_actor_id), updated_at = now()
      WHERE entry_id = p_entry_id
        AND status <> 'cancelled'
        AND payment_status = 'unpaid';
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
      'total_settled_vnd', v_fee_settled + v_drinks_settled
    )
  );

  RETURN jsonb_build_object(
    'entry_id', p_entry_id,
    'session_fee_settled', v_fee_settled,
    'drinks_orders_settled_count', v_drinks_count,
    'drinks_amount_settled', v_drinks_settled,
    'total_settled_vnd', v_fee_settled + v_drinks_settled
  );
END;
$function$;

-- 5.19 create_water_match_drink_order
CREATE OR REPLACE FUNCTION public.create_water_match_drink_order(
  p_water_match_id uuid,
  p_items jsonb,
  p_court_id uuid DEFAULT NULL::uuid,
  p_delivery_location_label text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text,
  p_payment_mode text DEFAULT 'add_to_tab'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_wm public.water_matches%ROWTYPE;
  v_is_venue_owner BOOLEAN := false;
  v_win_role TEXT;
  v_lose_role TEXT;
  v_include_referee BOOLEAN := false;
  v_winners_text TEXT := '';
  v_losers_text TEXT := '';
  v_referee_name TEXT := NULL;
  v_loser_player_ids UUID[] := ARRAY[]::UUID[];
  v_loser_user_ids UUID[] := ARRAY[]::UUID[];
  v_caller_in_losers BOOLEAN := false;
  v_session_id UUID := NULL;
  v_entry_id UUID := NULL;
  v_payment_mode TEXT := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_mode, ''))), ''), 'add_to_tab');
  v_court_id UUID := p_court_id;
  v_delivery_label TEXT := NULL;
  v_customer_name TEXT := NULL;
  v_final_note TEXT := NULL;
  v_total_vnd NUMERIC(12,0) := 0;
  v_order public.social_drink_orders%ROWTYPE;
  v_elem JSONB;
  v_item_id UUID;
  v_qty INTEGER;
  v_item_row public.club_canteen_items%ROWTYPE;
  v_line_total NUMERIC(12,0);
  v_items_snapshot JSONB := '[]'::jsonb;
  v_staff_ids JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_payment_mode NOT IN ('add_to_tab', 'transfer_now', 'cash_on_delivery') THEN
    v_payment_mode := 'add_to_tab';
  END IF;

  SELECT * INTO v_wm
  FROM public.water_matches
  WHERE id = p_water_match_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_FOUND';
  END IF;

  PERFORM public._assert_club_venue_feature(v_wm.club_id);

  IF v_wm.status <> 'completed' OR v_wm.treat_status <> 'pending' THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_ELIGIBLE';
  END IF;

  SELECT COALESCE(is_venue_owner, false) INTO v_is_venue_owner
  FROM public.clubs
  WHERE id = v_wm.club_id;

  IF NOT v_is_venue_owner THEN
    RAISE EXCEPTION 'CLUB_CANTEEN_NOT_ENABLED';
  END IF;

  IF NOT (public.is_club_member(v_wm.club_id) OR public.is_club_venue_host(v_wm.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.social_drink_orders
    WHERE water_match_id = p_water_match_id
      AND status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'WATER_MATCH_ORDER_ALREADY_EXISTS';
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED';
  END IF;

  v_win_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_a' ELSE 'team_b' END;
  v_lose_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_b' ELSE 'team_a' END;
  v_include_referee := COALESCE(v_wm.drink_rule->'loser_pays_for', '[]'::jsonb) @> '["referee"]'::jsonb;

  SELECT COALESCE(string_agg(
    COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pl.name), ''), 'VĐV CLB'),
    ' – ' ORDER BY wmp.created_at
  ), '')
  INTO v_winners_text
  FROM public.water_match_participants wmp
  LEFT JOIN public.players pl ON pl.id = wmp.player_id
  LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
  WHERE wmp.water_match_id = p_water_match_id
    AND wmp.role = v_win_role;

  SELECT
    COALESCE(string_agg(
      COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pl.name), ''), 'VĐV CLB'),
      ' – ' ORDER BY wmp.created_at
    ), ''),
    COALESCE(array_agg(wmp.player_id), ARRAY[]::UUID[]),
    COALESCE(array_agg(pl.profile_id) FILTER (WHERE pl.profile_id IS NOT NULL), ARRAY[]::UUID[]),
    COALESCE(bool_or(pl.profile_id = v_uid), false)
  INTO v_losers_text, v_loser_player_ids, v_loser_user_ids, v_caller_in_losers
  FROM public.water_match_participants wmp
  LEFT JOIN public.players pl ON pl.id = wmp.player_id
  LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
  WHERE wmp.water_match_id = p_water_match_id
    AND wmp.role = v_lose_role;

  IF v_include_referee THEN
    SELECT COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pl.name), ''), 'Trọng tài')
    INTO v_referee_name
    FROM public.water_match_participants wmp
    LEFT JOIN public.players pl ON pl.id = wmp.player_id
    LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
    WHERE wmp.water_match_id = p_water_match_id
      AND wmp.role = 'referee'
    LIMIT 1;
  END IF;

  SELECT s.id INTO v_session_id
  FROM public.social_sessions s
  WHERE s.club_id = v_wm.club_id
    AND s.status IN ('open', 'in_progress')
  ORDER BY
    (s.session_date = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) DESC,
    s.created_at DESC
  LIMIT 1;

  IF v_session_id IS NOT NULL THEN
    IF v_caller_in_losers THEN
      SELECT e.id INTO v_entry_id
      FROM public.social_session_entries e
      WHERE e.session_id = v_session_id
        AND e.checkin_status <> 'cancelled'
        AND e.user_id = v_uid
      ORDER BY e.created_at ASC
      LIMIT 1;
    END IF;

    IF v_entry_id IS NULL AND (array_length(v_loser_player_ids, 1) > 0 OR array_length(v_loser_user_ids, 1) > 0) THEN
      SELECT e.id INTO v_entry_id
      FROM public.social_session_entries e
      WHERE e.session_id = v_session_id
        AND e.checkin_status <> 'cancelled'
        AND (
          (e.player_id IS NOT NULL AND e.player_id = ANY(v_loser_player_ids))
          OR (e.user_id IS NOT NULL AND e.user_id = ANY(v_loser_user_ids))
        )
      ORDER BY (e.checkin_status IN ('checked_in', 'playing', 'resting')) DESC, e.created_at ASC
      LIMIT 1;
    END IF;

    IF v_entry_id IS NULL THEN
      SELECT e.id INTO v_entry_id
      FROM public.social_session_entries e
      WHERE e.session_id = v_session_id
        AND e.checkin_status <> 'cancelled'
        AND e.user_id = v_uid
      ORDER BY e.created_at ASC
      LIMIT 1;
    END IF;
  END IF;

  IF v_payment_mode = 'add_to_tab' AND (v_session_id IS NULL OR v_entry_id IS NULL) THEN
    v_payment_mode := 'transfer_now';
  END IF;

  IF v_court_id IS NOT NULL THEN
    SELECT c.name INTO v_delivery_label
    FROM public.club_courts c
    WHERE c.id = v_court_id
      AND c.club_id = v_wm.club_id
      AND c.is_active = true;
    IF NOT FOUND THEN
      v_court_id := NULL;
      v_delivery_label := NULL;
    END IF;
  END IF;

  v_delivery_label := COALESCE(
    NULLIF(btrim(COALESCE(p_delivery_location_label, '')), ''),
    NULLIF(btrim(COALESCE(v_delivery_label, '')), ''),
    NULLIF(btrim(COALESCE(v_wm.court_label, '')), ''),
    'Khu chờ / Quầy'
  );

  v_customer_name := NULLIF(btrim(v_losers_text), '');
  IF v_customer_name IS NULL THEN
    SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(name), ''), NULLIF(btrim(full_name), ''), 'Đội Kèo Nước')
    INTO v_customer_name
    FROM public.profiles
    WHERE id = v_uid;
  END IF;
  v_customer_name := COALESCE(v_customer_name, 'Đội Kèo Nước');

  v_final_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_final_note IS NULL THEN
    v_final_note := 'Kèo Nước: ' || COALESCE(NULLIF(v_losers_text, ''), 'Đội thua')
      || ' mời ' || COALESCE(NULLIF(v_winners_text, ''), 'Đội thắng')
      || CASE WHEN v_referee_name IS NOT NULL THEN ' + TT ' || v_referee_name ELSE '' END;
  END IF;

  INSERT INTO public.social_drink_orders (
    session_id, club_id, entry_id, ordered_by_user_id, customer_name,
    court_id, delivery_location_label, note, total_amount_vnd,
    status, payment_mode, payment_status, water_match_id, order_source
  )
  VALUES (
    v_session_id, v_wm.club_id, v_entry_id, v_uid, v_customer_name,
    v_court_id, v_delivery_label, v_final_note, 0,
    'pending', v_payment_mode, 'unpaid', p_water_match_id, 'water_match'
  )
  RETURNING * INTO v_order;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_item_id := (v_elem->>'item_id')::uuid;
    v_qty := COALESCE((v_elem->>'quantity')::integer, 0);

    IF v_qty < 1 OR v_qty > 20 THEN
      RAISE EXCEPTION 'INVALID_ITEM_QUANTITY';
    END IF;

    SELECT * INTO v_item_row
    FROM public.club_canteen_items
    WHERE id = v_item_id
      AND club_id = v_wm.club_id
      AND is_active = true
      AND is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_UNAVAILABLE';
    END IF;

    v_line_total := v_item_row.price_vnd * v_qty;
    v_total_vnd := v_total_vnd + v_line_total;

    INSERT INTO public.social_drink_order_items (
      order_id, item_id, item_name_snapshot, unit_price_vnd, quantity, line_total_vnd
    )
    VALUES (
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

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_wm.club_id,
    v_uid,
    'create_water_match_drink_order',
    'social_drink_order',
    v_order.id,
    jsonb_build_object(
      'water_match_id', p_water_match_id,
      'session_id', v_session_id,
      'entry_id', v_entry_id,
      'total_amount_vnd', v_total_vnd,
      'payment_mode', v_payment_mode,
      'delivery_location_label', v_delivery_label
    )
  );

  SELECT COALESCE(jsonb_agg(DISTINCT cm.user_id), '[]'::jsonb)
  INTO v_staff_ids
  FROM public.club_members cm
  WHERE cm.club_id = v_wm.club_id
    AND cm.status = 'active'
    AND (
      cm.role::text = ANY(ARRAY['owner', 'admin', 'coordinator'])
      OR EXISTS (
        SELECT 1 FROM public.club_membership_roles cmr
        WHERE cmr.membership_id = cm.id
          AND cmr.revoked_at IS NULL
          AND cmr.role_key = ANY(ARRAY['owner', 'admin', 'coordinator', 'activity_organizer'])
      )
    )
    AND cm.user_id <> v_uid;

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'water_match_id', p_water_match_id,
    'session_id', v_session_id,
    'entry_id', v_entry_id,
    'customer_name', v_customer_name,
    'court_id', v_court_id,
    'delivery_location_label', v_delivery_label,
    'note', v_final_note,
    'total_amount_vnd', v_total_vnd,
    'status', 'pending',
    'payment_mode', v_payment_mode,
    'payment_status', 'unpaid',
    'order_source', 'water_match',
    'items', v_items_snapshot,
    'staff_notify_user_ids', v_staff_ids
  );
END;
$function$;

-- 5.20 get_public_social_session_board (expose `venue_feature_enabled` with zero PII)
CREATE OR REPLACE FUNCTION public.get_public_social_session_board(
  p_public_slug text DEFAULT NULL::text,
  p_session_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_session public.social_sessions%ROWTYPE;
  v_club RECORD;
  v_courts JSONB := '[]'::jsonb;
  v_entries JSONB := '[]'::jsonb;
  v_matches JSONB := '[]'::jsonb;
  v_payment_channel JSONB := NULL;
  v_canteen_items JSONB := '[]'::jsonb;
  v_recent_orders JSONB := '[]'::jsonb;
BEGIN
  IF p_session_id IS NOT NULL THEN SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id;
  ELSIF p_public_slug IS NOT NULL THEN SELECT * INTO v_session FROM public.social_sessions WHERE public_slug = p_public_slug;
  END IF;
  IF v_session.id IS NULL THEN RETURN jsonb_build_object('found', false); END IF;
  IF NOT v_session.allow_public_dropin AND NOT (public.is_club_member(v_session.club_id) OR public.is_platform_admin()) THEN
    RETURN jsonb_build_object('found', false, 'reason', 'PRIVATE_SESSION');
  END IF;

  SELECT id, name, slug, logo_url, location_label, home_venue_name, is_venue_owner INTO v_club FROM public.clubs WHERE id = v_session.club_id;
  SELECT jsonb_build_object('channel_type', c.channel_type, 'bank_name', c.label, 'decoded_bank_bin', c.decoded_bank_bin, 'decoded_account_no', c.decoded_account_no, 'account_name', c.account_holder_name, 'qr_image_url', c.original_qr_storage_path)
  INTO v_payment_channel FROM public.club_payment_channels c WHERE c.club_id = v_session.club_id AND c.is_active = true ORDER BY c.is_default DESC, c.created_at ASC LIMIT 1;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', c.id, 'court_number', c.court_number, 'name', c.name, 'surface_type', c.surface_type, 'status', c.status,
      'min_skill_tier', COALESCE((v_session.court_tier_overrides->(c.id::text)->>'min_tier')::int, c.min_skill_tier),
      'max_skill_tier', COALESCE((v_session.court_tier_overrides->(c.id::text)->>'max_tier')::int, c.max_skill_tier),
      'min_rating', CASE WHEN (v_session.court_tier_overrides->(c.id::text)) ? 'min_rating' THEN (v_session.court_tier_overrides->(c.id::text)->>'min_rating')::numeric ELSE c.min_rating END,
      'max_rating', CASE WHEN (v_session.court_tier_overrides->(c.id::text)) ? 'max_rating' THEN (v_session.court_tier_overrides->(c.id::text)->>'max_rating')::numeric ELSE c.max_rating END,
      'rating_band_label', COALESCE(v_session.court_tier_overrides->(c.id::text)->>'label', c.rating_band_label),
      'override_label', v_session.court_tier_overrides->(c.id::text)->>'label',
      'is_active', c.is_active, 'sort_order', c.sort_order
    ) ORDER BY c.sort_order, c.court_number
  ), '[]'::jsonb)
  INTO v_courts FROM public.club_courts c
  WHERE c.club_id = v_session.club_id AND c.is_active = true AND (array_length(v_session.active_court_ids, 1) IS NULL OR c.id = ANY(v_session.active_court_ids));

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', e.id, 'user_id', e.user_id, 'display_name', e.display_name, 'zalo_display_name', e.zalo_display_name,
      'source_channel', e.source_channel, 'voted_option_labels', COALESCE(e.voted_option_labels, '{}'::text[]),
      'is_flexible_tier', COALESCE(e.is_flexible_tier, false), 'gender', e.gender, 'is_guest', e.is_guest,
      'skill_tier', e.skill_tier, 'rating_value', e.rating_value, 'rating_source', e.rating_source,
      'checkin_status', e.checkin_status, 'games_played', e.games_played, 'consecutive_wins', e.consecutive_wins,
      'queue_joined_at', e.queue_joined_at, 'last_match_ended_at', e.last_match_ended_at
    ) ORDER BY e.games_played ASC, e.queue_joined_at ASC
  ), '[]'::jsonb)
  INTO v_entries FROM public.social_session_entries e WHERE e.session_id = v_session.id AND e.checkin_status NOT IN ('cancelled', 'left');

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', m.id, 'court_id', m.court_id, 'round_number', m.round_number, 'team_a_entry_ids', m.team_a_entry_ids, 'team_b_entry_ids', m.team_b_entry_ids, 'score_a', m.score_a, 'score_b', m.score_b, 'winner_side', m.winner_side, 'status', m.status, 'started_at', m.started_at, 'ended_at', m.ended_at)
    ORDER BY m.started_at DESC
  ), '[]'::jsonb)
  INTO v_matches FROM public.social_court_matches m WHERE m.session_id = v_session.id AND m.status IN ('calling', 'playing', 'completed');

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'category', i.category, 'price_vnd', i.price_vnd, 'unit_label', i.unit_label, 'image_url', i.image_url, 'is_available', i.is_available) ORDER BY i.sort_order, i.created_at), '[]'::jsonb)
  INTO v_canteen_items FROM public.club_canteen_items i WHERE i.club_id = v_session.club_id AND i.is_active = true AND i.is_available = true;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', o.id, 'entry_id', o.entry_id, 'ordered_by_user_id', o.ordered_by_user_id, 'customer_name', o.customer_name,
      'delivery_location_label', o.delivery_location_label, 'total_amount_vnd', o.total_amount_vnd, 'status', o.status,
      'payment_status', o.payment_status, 'created_at', o.created_at,
      'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('item_name_snapshot', oi.item_name_snapshot, 'unit_price_vnd', oi.unit_price_vnd, 'quantity', oi.quantity, 'line_total_vnd', oi.line_total_vnd)) FROM public.social_drink_order_items oi WHERE oi.order_id = o.id), '[]'::jsonb)
    ) ORDER BY o.created_at DESC
  ), '[]'::jsonb)
  INTO v_recent_orders FROM public.social_drink_orders o WHERE o.session_id = v_session.id;

  RETURN jsonb_build_object(
    'found', true,
    'venue_feature_enabled', public.has_club_feature(v_club.id, 'venue_court_management'),
    'club', jsonb_build_object('id', v_club.id, 'name', v_club.name, 'slug', v_club.slug, 'logo_url', v_club.logo_url, 'location_label', COALESCE(v_club.home_venue_name, v_club.location_label), 'is_venue_owner', COALESCE(v_club.is_venue_owner, false)),
    'payment_channel', v_payment_channel,
    'session', jsonb_build_object(
      'id', v_session.id, 'club_id', v_session.club_id, 'title', v_session.title, 'session_date', v_session.session_date,
      'start_time', v_session.start_time, 'end_time', v_session.end_time, 'max_players', v_session.max_players,
      'member_fee', v_session.member_fee, 'guest_fee', v_session.guest_fee, 'allow_public_dropin', v_session.allow_public_dropin,
      'public_slug', v_session.public_slug, 'matching_mode', v_session.matching_mode, 'rotation_rule', v_session.rotation_rule,
      'target_score', v_session.target_score, 'division_mode', v_session.division_mode, 'rating_system', v_session.rating_system,
      'rating_tolerance', v_session.rating_tolerance, 'rating_max_spread', v_session.rating_max_spread, 'status', v_session.status
    ),
    'courts', v_courts, 'entries', v_entries, 'matches', v_matches, 'canteen_items', v_canteen_items, 'recent_orders', v_recent_orders
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.has_club_feature(UUID, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
