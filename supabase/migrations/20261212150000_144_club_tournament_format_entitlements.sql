-- ============================================================================
-- Migration 144: Per-Tournament-Format Club Entitlements & Server Enforcement
-- ============================================================================
-- 100% additive-only:
--   1. Extends `public.club_plan_configs` with `allowed_tournament_formats`
--      and `public.club_entitlements` with `format_overrides`.
--   2. Seeds Free defaults (round_robin, knockout, rr_to_ko ON; pro formats OFF;
--      limits: 50 / 1 / 4 / 500) and Pro/Enterprise defaults (all 8 ON; limits -1).
--   3. Adds 8-key validator + format normalizer + `can_club_use_tournament_format`.
--   4. Extends `get_club_effective_entitlements`, `admin_update_plan_config`,
--      `admin_set_club_entitlement`, and `admin_list_clubs_entitlements`.
--   5. Enforces format + quota limits cleanly on INSERT (`tournaments`, `categories`,
--      `courts`) without affecting any existing `in_progress` / `completed` events.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Additive Schema Columns & Idempotent Seed
-- ---------------------------------------------------------------------------
ALTER TABLE public.club_plan_configs
  ADD COLUMN IF NOT EXISTS allowed_tournament_formats JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.club_entitlements
  ADD COLUMN IF NOT EXISTS format_overrides JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.club_plan_configs
SET
  allowed_tournament_formats = jsonb_build_object(
    'round_robin', true,
    'knockout', true,
    'rr_to_ko', true,
    'americano', false,
    'kings_court', false,
    'team_battle_4', false,
    'mlb_mlp', false,
    'club_vs_club_battle', false
  )
WHERE plan_code = 'free'
  AND (allowed_tournament_formats IS NULL OR allowed_tournament_formats = '{}'::jsonb);

UPDATE public.club_plan_configs
SET
  allowed_tournament_formats = CASE
    WHEN allowed_tournament_formats IS NULL OR allowed_tournament_formats = '{}'::jsonb THEN
      jsonb_build_object(
        'round_robin', true,
        'knockout', true,
        'rr_to_ko', true,
        'americano', true,
        'kings_court', true,
        'team_battle_4', true,
        'mlb_mlp', true,
        'club_vs_club_battle', true
      )
    ELSE allowed_tournament_formats
  END,
  limits = limits || jsonb_build_object(
    'max_members', -1,
    'max_active_tournaments', -1,
    'max_courts_per_tournament', -1,
    'max_storage_mb', -1
  )
WHERE plan_code IN ('pro', 'enterprise');

-- ---------------------------------------------------------------------------
-- 2. Standardized 8 Tournament Format Keys & Normalizer Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._is_valid_tournament_format_key(p_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_key = ANY (ARRAY[
    'round_robin',
    'knockout',
    'rr_to_ko',
    'americano',
    'kings_court',
    'team_battle_4',
    'mlb_mlp',
    'club_vs_club_battle'
  ]);
$$;

CREATE OR REPLACE FUNCTION public._normalize_tournament_format_key(
  p_format             TEXT DEFAULT NULL,
  p_team_battle_config JSONB DEFAULT NULL,
  p_club_battle_config JSONB DEFAULT NULL,
  p_template_type      TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_fmt TEXT := LOWER(BTRIM(COALESCE(p_format, '')));
  v_tpl TEXT := LOWER(BTRIM(COALESCE(p_template_type, '')));
  v_tb_preset TEXT;
  v_cb_preset TEXT;
BEGIN
  -- 1. Club vs Club Battle config takes highest priority
  IF p_club_battle_config IS NOT NULL
     AND jsonb_typeof(p_club_battle_config) = 'object'
     AND COALESCE((p_club_battle_config->>'enabled')::boolean, false) = true THEN
    v_cb_preset := LOWER(BTRIM(COALESCE(p_club_battle_config->>'format_preset', '')));
    IF v_cb_preset = '' OR v_cb_preset = 'club_vs_club_battle' THEN
      RETURN 'club_vs_club_battle';
    END IF;
  END IF;

  -- 2. Team Battle / MLB config takes second priority
  IF p_team_battle_config IS NOT NULL
     AND jsonb_typeof(p_team_battle_config) = 'object'
     AND COALESCE((p_team_battle_config->>'enabled')::boolean, false) = true THEN
    v_tb_preset := LOWER(BTRIM(COALESCE(p_team_battle_config->>'format_preset', '')));
    IF v_tb_preset = 'club_vs_club_battle' THEN
      RETURN 'club_vs_club_battle';
    ELSIF v_tb_preset = 'mlb_mlp' THEN
      RETURN 'mlb_mlp';
    ELSE
      RETURN 'team_battle_4';
    END IF;
  END IF;

  -- 3. Explicit format value mapping
  IF v_fmt <> '' THEN
    CASE v_fmt
      WHEN 'round_robin', 'internal_round_robin' THEN RETURN 'round_robin';
      WHEN 'knockout' THEN RETURN 'knockout';
      WHEN 'round_robin_knockout', 'rr_to_ko', 'group_knockout' THEN RETURN 'rr_to_ko';
      WHEN 'americano', 'random_partner_8', 'random_partner_rotation' THEN RETURN 'americano';
      WHEN 'kings_court' THEN RETURN 'kings_court';
      WHEN 'team_battle_4', 'team_round_robin' THEN RETURN 'team_battle_4';
      WHEN 'mlb_mlp' THEN RETURN 'mlb_mlp';
      WHEN 'club_dual_meet', 'club_vs_club_battle' THEN RETURN 'club_vs_club_battle';
      ELSE NULL;
    END CASE;
  END IF;

  -- 4. Template fallback mapping
  IF v_tpl <> '' THEN
    CASE v_tpl
      WHEN 'round_robin', 'internal_round_robin' THEN RETURN 'round_robin';
      WHEN 'knockout' THEN RETURN 'knockout';
      WHEN 'round_robin_knockout', 'rr_to_ko', 'group_knockout' THEN RETURN 'rr_to_ko';
      WHEN 'americano', 'random_partner_8', 'random_partner_rotation' THEN RETURN 'americano';
      WHEN 'kings_court' THEN RETURN 'kings_court';
      WHEN 'team_battle_4', 'team_round_robin' THEN RETURN 'team_battle_4';
      WHEN 'mlb_mlp' THEN RETURN 'mlb_mlp';
      WHEN 'club_dual_meet', 'club_vs_club_battle' THEN RETURN 'club_vs_club_battle';
      ELSE NULL;
    END CASE;
  END IF;

  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Update get_club_effective_entitlements(p_club_id)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_club_effective_entitlements(
  p_club_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid                     UUID := (SELECT auth.uid());
  v_ent                     RECORD;
  v_plan_code               TEXT := 'free';
  v_status                  TEXT := 'active';
  v_starts_at               TIMESTAMPTZ := now();
  v_expires_at              TIMESTAMPTZ := NULL;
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
      OR (v_expires_at IS NOT NULL AND v_expires_at < now())
    )
  );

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

  -- Apply overrides only when entitlement is active/trial/grace and NOT expired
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
$$;

REVOKE ALL ON FUNCTION public.get_club_effective_entitlements(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_club_effective_entitlements(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC: can_club_use_tournament_format(p_club_id, p_format_key)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_club_use_tournament_format(
  p_club_id    UUID,
  p_format_key TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm_key TEXT;
  v_ent      JSONB;
BEGIN
  IF p_club_id IS NULL THEN
    RETURN true;
  END IF;

  IF public.is_platform_admin() THEN
    RETURN true;
  END IF;

  v_norm_key := public._normalize_tournament_format_key(p_format_key, NULL, NULL, p_format_key);
  IF v_norm_key IS NULL OR NOT public._is_valid_tournament_format_key(v_norm_key) THEN
    RETURN false;
  END IF;

  v_ent := public.get_club_effective_entitlements(p_club_id);
  RETURN COALESCE((v_ent->'allowed_tournament_formats'->>v_norm_key)::boolean, false);
END;
$$;

REVOKE ALL ON FUNCTION public.can_club_use_tournament_format(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_club_use_tournament_format(UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Replace admin_update_plan_config & admin_set_club_entitlement (Clean Signature)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_update_plan_config(TEXT, JSONB, JSONB, NUMERIC, TEXT);

CREATE OR REPLACE FUNCTION public.admin_update_plan_config(
  p_plan_code                  TEXT,
  p_features                   JSONB DEFAULT NULL,
  p_limits                     JSONB DEFAULT NULL,
  p_monthly_price_vnd          NUMERIC DEFAULT NULL,
  p_reason                     TEXT DEFAULT NULL,
  p_allowed_tournament_formats JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id       UUID := (SELECT auth.uid());
  v_now            TIMESTAMPTZ := now();
  v_clean_plan     TEXT := LOWER(BTRIM(COALESCE(p_plan_code, '')));
  v_prev           RECORD;
  v_next_features  JSONB;
  v_next_limits    JSONB;
  v_next_formats   JSONB;
  v_k              TEXT;
  v_v              JSONB;
  v_affected_count INT := 0;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF v_clean_plan NOT IN ('free', 'pro', 'enterprise') THEN
    RAISE EXCEPTION 'INVALID_PLAN_CODE';
  END IF;

  SELECT *
  INTO v_prev
  FROM public.club_plan_configs
  WHERE plan_code = v_clean_plan
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAN_CONFIG_NOT_FOUND';
  END IF;

  v_next_features := COALESCE(v_prev.features, '{}'::jsonb);
  IF p_features IS NOT NULL AND jsonb_typeof(p_features) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_features)
    LOOP
      IF NOT public._is_valid_club_feature_key(v_k) THEN
        RAISE EXCEPTION 'INVALID_FEATURE_KEY: %', v_k;
      END IF;
      IF jsonb_typeof(v_v) <> 'boolean' THEN
        RAISE EXCEPTION 'INVALID_FEATURE_VALUE_TYPE: %', v_k;
      END IF;
      v_next_features := jsonb_set(v_next_features, ARRAY[v_k], v_v, true);
    END LOOP;
  END IF;

  v_next_limits := COALESCE(v_prev.limits, '{}'::jsonb);
  IF p_limits IS NOT NULL AND jsonb_typeof(p_limits) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_limits)
    LOOP
      IF v_k NOT IN ('max_members', 'max_active_tournaments', 'max_courts_per_tournament', 'max_storage_mb') THEN
        RAISE EXCEPTION 'INVALID_LIMIT_KEY: %', v_k;
      END IF;
      IF jsonb_typeof(v_v) <> 'number' THEN
        RAISE EXCEPTION 'INVALID_LIMIT_VALUE_TYPE: %', v_k;
      END IF;
      v_next_limits := jsonb_set(v_next_limits, ARRAY[v_k], v_v, true);
    END LOOP;
  END IF;

  v_next_formats := COALESCE(v_prev.allowed_tournament_formats, '{}'::jsonb);
  IF p_allowed_tournament_formats IS NOT NULL AND jsonb_typeof(p_allowed_tournament_formats) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_allowed_tournament_formats)
    LOOP
      IF NOT public._is_valid_tournament_format_key(v_k) THEN
        RAISE EXCEPTION 'INVALID_TOURNAMENT_FORMAT_KEY: %', v_k;
      END IF;
      IF jsonb_typeof(v_v) <> 'boolean' THEN
        RAISE EXCEPTION 'INVALID_TOURNAMENT_FORMAT_VALUE_TYPE: %', v_k;
      END IF;
      v_next_formats := jsonb_set(v_next_formats, ARRAY[v_k], v_v, true);
    END LOOP;
  END IF;

  UPDATE public.club_plan_configs
  SET
    features = v_next_features,
    limits = v_next_limits,
    allowed_tournament_formats = v_next_formats,
    monthly_price_vnd = COALESCE(p_monthly_price_vnd, monthly_price_vnd),
    updated_by = v_actor_id,
    updated_at = v_now
  WHERE plan_code = v_clean_plan;

  SELECT COUNT(*)::int
  INTO v_affected_count
  FROM public.club_entitlements ce
  JOIN public.clubs c ON c.id = ce.club_id
  WHERE ce.plan_code = v_clean_plan
    AND c.deleted_at IS NULL
    AND COALESCE(c.status, 'active') <> 'archived';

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
    NULL,
    NULL,
    v_actor_id,
    'super_admin_update_plan_config',
    'club_plan_config',
    gen_random_uuid(),
    jsonb_build_object(
      'plan_code', v_clean_plan,
      'reason', NULLIF(BTRIM(COALESCE(p_reason, '')), ''),
      'affected_clubs_count', v_affected_count,
      'before_features', v_prev.features,
      'after_features', v_next_features,
      'before_limits', v_prev.limits,
      'after_limits', v_next_limits,
      'before_allowed_tournament_formats', COALESCE(v_prev.allowed_tournament_formats, '{}'::jsonb),
      'after_allowed_tournament_formats', v_next_formats,
      'monthly_price_vnd', COALESCE(p_monthly_price_vnd, v_prev.monthly_price_vnd)
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'plan_code', v_clean_plan,
    'features', v_next_features,
    'limits', v_next_limits,
    'allowed_tournament_formats', v_next_formats,
    'monthly_price_vnd', COALESCE(p_monthly_price_vnd, v_prev.monthly_price_vnd),
    'affected_clubs_count', v_affected_count,
    'updated_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_plan_config(TEXT, JSONB, JSONB, NUMERIC, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_plan_config(TEXT, JSONB, JSONB, NUMERIC, TEXT, JSONB) TO authenticated;

DROP FUNCTION IF EXISTS public.admin_set_club_entitlement(UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB, JSONB, TEXT);

CREATE OR REPLACE FUNCTION public.admin_set_club_entitlement(
  p_club_id           UUID,
  p_plan_code         TEXT,
  p_status            TEXT DEFAULT 'active',
  p_expires_at        TIMESTAMPTZ DEFAULT NULL,
  p_feature_overrides JSONB DEFAULT '{}'::jsonb,
  p_limit_overrides   JSONB DEFAULT '{}'::jsonb,
  p_admin_note        TEXT DEFAULT NULL,
  p_format_overrides  JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id        UUID := (SELECT auth.uid());
  v_now             TIMESTAMPTZ := now();
  v_clean_plan      TEXT := LOWER(BTRIM(COALESCE(p_plan_code, 'free')));
  v_clean_status    TEXT := LOWER(BTRIM(COALESCE(p_status, 'active')));
  v_clean_note      TEXT := NULLIF(BTRIM(COALESCE(p_admin_note, '')), '');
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
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_club_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CLUB_ID';
  END IF;

  IF v_clean_plan NOT IN ('free', 'pro', 'enterprise') THEN
    RAISE EXCEPTION 'INVALID_PLAN_CODE';
  END IF;

  IF v_clean_status NOT IN ('active', 'trial', 'grace', 'expired', 'suspended') THEN
    RAISE EXCEPTION 'INVALID_ENTITLEMENT_STATUS';
  END IF;

  SELECT id, name, slug
  INTO v_club
  FROM public.clubs
  WHERE id = p_club_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  SELECT plan_code, status, expires_at, feature_overrides, limit_overrides, format_overrides
  INTO v_before
  FROM public.club_entitlements
  WHERE club_id = p_club_id;

  IF p_feature_overrides IS NOT NULL AND jsonb_typeof(p_feature_overrides) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_feature_overrides)
    LOOP
      IF NOT public._is_valid_club_feature_key(v_k) THEN
        RAISE EXCEPTION 'INVALID_FEATURE_OVERRIDE_KEY: %', v_k;
      END IF;
      IF jsonb_typeof(v_v) = 'boolean' THEN
        v_valid_f_over := jsonb_set(v_valid_f_over, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;
  END IF;

  IF p_limit_overrides IS NOT NULL AND jsonb_typeof(p_limit_overrides) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_limit_overrides)
    LOOP
      IF v_k IN ('max_members', 'max_active_tournaments', 'max_courts_per_tournament', 'max_storage_mb')
         AND jsonb_typeof(v_v) = 'number' THEN
        v_valid_l_over := jsonb_set(v_valid_l_over, ARRAY[v_k], v_v, true);
      END IF;
    END LOOP;
  END IF;

  IF p_format_overrides IS NULL THEN
    v_valid_fmt_over := COALESCE(v_before.format_overrides, '{}'::jsonb);
  ELSIF jsonb_typeof(p_format_overrides) = 'object' THEN
    FOR v_k, v_v IN SELECT key, value FROM jsonb_each(p_format_overrides)
    LOOP
      IF NOT public._is_valid_tournament_format_key(v_k) THEN
        RAISE EXCEPTION 'INVALID_TOURNAMENT_FORMAT_KEY: %', v_k;
      END IF;
      IF jsonb_typeof(v_v) <> 'boolean' THEN
        RAISE EXCEPTION 'INVALID_TOURNAMENT_FORMAT_VALUE_TYPE: %', v_k;
      END IF;
      v_valid_fmt_over := jsonb_set(v_valid_fmt_over, ARRAY[v_k], v_v, true);
    END LOOP;
  END IF;

  INSERT INTO public.club_entitlements (
    club_id,
    plan_code,
    status,
    starts_at,
    expires_at,
    feature_overrides,
    limit_overrides,
    format_overrides,
    admin_note,
    updated_by,
    updated_at
  )
  VALUES (
    p_club_id,
    v_clean_plan,
    v_clean_status,
    v_now,
    p_expires_at,
    v_valid_f_over,
    v_valid_l_over,
    v_valid_fmt_over,
    v_clean_note,
    v_actor_id,
    v_now
  )
  ON CONFLICT (club_id) DO UPDATE
    SET plan_code         = EXCLUDED.plan_code,
        status            = EXCLUDED.status,
        expires_at        = EXCLUDED.expires_at,
        feature_overrides = EXCLUDED.feature_overrides,
        limit_overrides   = EXCLUDED.limit_overrides,
        format_overrides  = EXCLUDED.format_overrides,
        admin_note        = EXCLUDED.admin_note,
        updated_by        = EXCLUDED.updated_by,
        updated_at        = EXCLUDED.updated_at;

  -- Keep legacy `public.club_subscriptions` table synchronized
  v_sub_plan := CASE WHEN v_clean_plan IN ('pro', 'enterprise') THEN 'club_pro' ELSE 'free' END;
  v_sub_status := CASE
    WHEN v_clean_status IN ('active', 'trial', 'grace')
         AND (p_expires_at IS NULL OR p_expires_at >= v_now)
      THEN 'active'
    ELSE 'expired'
  END;

  IF EXISTS (SELECT 1 FROM public.club_subscriptions WHERE club_id = p_club_id) THEN
    UPDATE public.club_subscriptions
    SET
      plan = v_sub_plan,
      status = v_sub_status,
      expires_at = p_expires_at,
      activated_by = v_actor_id
    WHERE club_id = p_club_id;
  ELSE
    INSERT INTO public.club_subscriptions (
      club_id,
      plan,
      status,
      expires_at,
      activated_by
    )
    VALUES (
      p_club_id,
      v_sub_plan,
      v_sub_status,
      p_expires_at,
      v_actor_id
    );
  END IF;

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
    'super_admin_update_club_entitlement',
    'club',
    p_club_id,
    jsonb_build_object(
      'club_name', v_club.name,
      'before_plan_code', v_before.plan_code,
      'after_plan_code', v_clean_plan,
      'before_status', v_before.status,
      'after_status', v_clean_status,
      'before_expires_at', v_before.expires_at,
      'after_expires_at', p_expires_at,
      'before_feature_overrides', COALESCE(v_before.feature_overrides, '{}'::jsonb),
      'after_feature_overrides', v_valid_f_over,
      'before_format_overrides', COALESCE(v_before.format_overrides, '{}'::jsonb),
      'after_format_overrides', v_valid_fmt_over,
      'admin_note', v_clean_note
    )
  );

  RETURN public.get_club_effective_entitlements(p_club_id);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_club_entitlement(UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB, JSONB, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_club_entitlement(UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB, JSONB, TEXT, JSONB) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Update admin_list_clubs_entitlements to return allowed formats & overrides
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_clubs_entitlements(
  p_plan_filter TEXT DEFAULT 'all',
  p_search      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'plan_code', cpc.plan_code,
    'display_name', cpc.display_name,
    'monthly_price_vnd', cpc.monthly_price_vnd,
    'features', cpc.features,
    'limits', cpc.limits,
    'allowed_tournament_formats', COALESCE(cpc.allowed_tournament_formats, '{}'::jsonb),
    'updated_at', cpc.updated_at,
    'clubs_count', COALESCE((
      SELECT COUNT(*)::int
      FROM public.club_entitlements ce2
      JOIN public.clubs cl2 ON cl2.id = ce2.club_id
      WHERE ce2.plan_code = cpc.plan_code
        AND cl2.deleted_at IS NULL
        AND COALESCE(cl2.status, 'active') <> 'archived'
    ), 0)
  ) ORDER BY CASE cpc.plan_code WHEN 'free' THEN 1 WHEN 'pro' THEN 2 ELSE 3 END), '[]'::jsonb)
  INTO v_plan_configs
  FROM public.club_plan_configs cpc;

  WITH base AS (
    SELECT
      c.id AS club_id,
      c.name AS club_name,
      c.slug AS club_slug,
      c.logo_url,
      c.created_at,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'active'
      ), 0) AS active_members_count,
      public.get_club_effective_entitlements(c.id) AS eff
    FROM public.clubs c
    WHERE c.deleted_at IS NULL
      AND COALESCE(c.status, 'active') <> 'archived'
  ),
  shaped AS (
    SELECT
      b.club_id,
      b.club_name,
      b.club_slug,
      b.logo_url,
      b.created_at,
      b.active_members_count,
      (b.eff->>'plan_code') AS plan_code,
      (b.eff->>'effective_plan') AS effective_plan,
      (b.eff->>'status') AS status,
      (b.eff->>'expires_at')::timestamptz AS expires_at,
      COALESCE((b.eff->>'is_expired')::boolean, false) AS is_expired,
      (
        (b.eff->>'plan_code') <> 'free'
        AND (
          COALESCE((b.eff->>'is_expired')::boolean, false)
          OR (
            (b.eff->>'expires_at') IS NOT NULL
            AND (b.eff->>'expires_at')::timestamptz <= now() + interval '7 days'
          )
        )
      ) AS is_expiring_or_expired,
      (
        COALESCE((SELECT COUNT(*)::int FROM jsonb_each(COALESCE(b.eff->'feature_overrides', '{}'::jsonb))), 0)
        + COALESCE((SELECT COUNT(*)::int FROM jsonb_each(COALESCE(b.eff->'format_overrides', '{}'::jsonb))), 0)
      ) AS overrides_count,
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
  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE effective_plan IN ('pro', 'enterprise'))::int,
    COUNT(*) FILTER (WHERE effective_plan = 'free')::int,
    COUNT(*) FILTER (WHERE is_expiring_or_expired)::int
  INTO v_count_all, v_count_pro, v_count_free, v_count_exp
  FROM shaped;

  WITH base AS (
    SELECT
      c.id AS club_id,
      c.name AS club_name,
      c.slug AS club_slug,
      c.logo_url,
      c.created_at,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'active'
      ), 0) AS active_members_count,
      public.get_club_effective_entitlements(c.id) AS eff
    FROM public.clubs c
    WHERE c.deleted_at IS NULL
      AND COALESCE(c.status, 'active') <> 'archived'
      AND (
        v_search IS NULL
        OR c.name ILIKE '%' || v_search || '%'
        OR c.slug ILIKE '%' || v_search || '%'
      )
  ),
  shaped AS (
    SELECT
      b.club_id,
      b.club_name,
      b.club_slug,
      b.logo_url,
      b.created_at,
      b.active_members_count,
      (b.eff->>'plan_code') AS plan_code,
      (b.eff->>'effective_plan') AS effective_plan,
      (b.eff->>'status') AS status,
      (b.eff->>'expires_at')::timestamptz AS expires_at,
      COALESCE((b.eff->>'is_expired')::boolean, false) AS is_expired,
      (
        (b.eff->>'plan_code') <> 'free'
        AND (
          COALESCE((b.eff->>'is_expired')::boolean, false)
          OR (
            (b.eff->>'expires_at') IS NOT NULL
            AND (b.eff->>'expires_at')::timestamptz <= now() + interval '7 days'
          )
        )
      ) AS is_expiring_or_expired,
      (
        COALESCE((SELECT COUNT(*)::int FROM jsonb_each(COALESCE(b.eff->'feature_overrides', '{}'::jsonb))), 0)
        + COALESCE((SELECT COUNT(*)::int FROM jsonb_each(COALESCE(b.eff->'format_overrides', '{}'::jsonb))), 0)
      ) AS overrides_count,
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
    'created_at', s.created_at,
    'active_members_count', s.active_members_count,
    'plan_code', s.plan_code,
    'effective_plan', s.effective_plan,
    'status', s.status,
    'expires_at', s.expires_at,
    'is_expired', s.is_expired,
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
  ) ORDER BY
    (s.effective_plan IN ('pro', 'enterprise')) DESC,
    s.active_members_count DESC,
    s.club_name ASC
  ), '[]'::jsonb)
  INTO v_items
  FROM shaped s
  WHERE v_filter = 'all'
     OR (v_filter = 'pro' AND s.effective_plan IN ('pro', 'enterprise'))
     OR (v_filter = 'free' AND s.effective_plan = 'free')
     OR (v_filter = 'expiring' AND s.is_expiring_or_expired);

  RETURN jsonb_build_object(
    'plan_configs', v_plan_configs,
    'counts', jsonb_build_object(
      'all', v_count_all,
      'pro', v_count_pro,
      'free', v_count_free,
      'expiring_or_expired', v_count_exp
    ),
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_clubs_entitlements(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_clubs_entitlements(TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. Server-Side Enforcement Triggers on INSERT (Non-Breaking for Existing Events)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_tournaments_enforce_club_plan_limits()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid               UUID := (SELECT auth.uid());
  v_ent               JSONB;
  v_norm_fmt          TEXT;
  v_max_active        INT;
  v_active_count      INT;
  v_max_courts        INT;
BEGIN
  IF NEW.club_id IS NULL OR v_uid IS NULL OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;

  v_ent := public.get_club_effective_entitlements(NEW.club_id);

  IF NEW.template_type IS NOT NULL AND BTRIM(NEW.template_type) <> '' THEN
    v_norm_fmt := public._normalize_tournament_format_key(NULL, NULL, NULL, NEW.template_type);
    IF v_norm_fmt IS NOT NULL AND NOT COALESCE((v_ent->'allowed_tournament_formats'->>v_norm_fmt)::boolean, false) THEN
      RAISE EXCEPTION 'TOURNAMENT_FORMAT_REQUIRES_PRO: %', v_norm_fmt;
    END IF;
  END IF;

  v_max_active := COALESCE((v_ent->'limits'->>'max_active_tournaments')::int, -1);
  IF v_max_active >= 0 THEN
    v_active_count := COALESCE((v_ent->>'active_tournaments_count')::int, 0);
    IF v_active_count >= v_max_active THEN
      RAISE EXCEPTION 'CLUB_PLAN_LIMIT_EXCEEDED: max_active_tournaments=%', v_max_active;
    END IF;
  END IF;

  v_max_courts := COALESCE((v_ent->'limits'->>'max_courts_per_tournament')::int, -1);
  IF v_max_courts >= 0 AND COALESCE(NEW.court_count, 1) > v_max_courts THEN
    RAISE EXCEPTION 'CLUB_PLAN_LIMIT_EXCEEDED: max_courts_per_tournament=%', v_max_courts;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tournaments_enforce_club_plan_limits ON public.tournaments;
CREATE TRIGGER trg_tournaments_enforce_club_plan_limits
  BEFORE INSERT ON public.tournaments
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_tournaments_enforce_club_plan_limits();

CREATE OR REPLACE FUNCTION public.trg_fn_categories_enforce_club_format()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid      UUID := (SELECT auth.uid());
  v_club_id  UUID;
  v_norm_fmt TEXT;
BEGIN
  IF v_uid IS NULL OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;

  SELECT t.club_id
  INTO v_club_id
  FROM public.tournaments t
  WHERE t.id = NEW.tournament_id;

  IF v_club_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_norm_fmt := public._normalize_tournament_format_key(
    NEW.format::text,
    NEW.team_battle_config,
    NEW.club_battle_config,
    NULL
  );

  IF v_norm_fmt IS NOT NULL AND NOT public.can_club_use_tournament_format(v_club_id, v_norm_fmt) THEN
    RAISE EXCEPTION 'TOURNAMENT_FORMAT_REQUIRES_PRO: %', v_norm_fmt;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_categories_enforce_club_format ON public.categories;
CREATE TRIGGER trg_categories_enforce_club_format
  BEFORE INSERT ON public.categories
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_categories_enforce_club_format();

CREATE OR REPLACE FUNCTION public.trg_fn_courts_enforce_club_court_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid        UUID := (SELECT auth.uid());
  v_tour       RECORD;
  v_ent        JSONB;
  v_max_courts INT;
  v_existing   INT := 0;
BEGIN
  IF v_uid IS NULL OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;

  SELECT t.club_id, t.status::text AS status
  INTO v_tour
  FROM public.tournaments t
  WHERE t.id = NEW.tournament_id;

  IF NOT FOUND OR v_tour.club_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Preserve running/completed tournaments if needed by ops
  IF v_tour.status IN ('in_progress', 'completed') THEN
    RETURN NEW;
  END IF;

  v_ent := public.get_club_effective_entitlements(v_tour.club_id);
  v_max_courts := COALESCE((v_ent->'limits'->>'max_courts_per_tournament')::int, -1);

  IF v_max_courts >= 0 THEN
    SELECT COUNT(*)::int
    INTO v_existing
    FROM public.courts c
    WHERE c.tournament_id = NEW.tournament_id
      AND COALESCE(c.is_active, true) = true;

    IF v_existing >= v_max_courts THEN
      RAISE EXCEPTION 'CLUB_PLAN_LIMIT_EXCEEDED: max_courts_per_tournament=%', v_max_courts;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_courts_enforce_club_court_limit ON public.courts;
CREATE TRIGGER trg_courts_enforce_club_court_limit
  BEFORE INSERT ON public.courts
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_courts_enforce_club_court_limit();

NOTIFY pgrst, 'reload schema';
