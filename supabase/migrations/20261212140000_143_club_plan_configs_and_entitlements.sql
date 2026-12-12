-- ============================================================================
-- Migration 143: Super Admin Club Plan Templates & Per-Club Feature Entitlements
-- ============================================================================
-- 100% additive-only:
--   1. Creates `public.club_plan_configs` ('free', 'pro', 'enterprise') with 10
--      standardized feature flags + numeric limits, editable by Super Admin.
--   2. Creates/extends `public.club_entitlements` with `UNIQUE (club_id)`,
--      backfills all existing clubs, and seeds `'free'` on new club creation.
--   3. Adds 5 SECURITY DEFINER functions/RPCs:
--      - `public.get_club_effective_entitlements(p_club_id)`
--      - `public.has_club_feature(p_club_id, p_feature_key)`
--      - `public.admin_update_plan_config(p_plan_code, p_features, p_limits, p_monthly_price_vnd, p_reason)`
--      - `public.admin_set_club_entitlement(p_club_id, p_plan_code, p_status, p_expires_at, p_feature_overrides, p_limit_overrides, p_admin_note)`
--      - `public.admin_list_clubs_entitlements(p_plan_filter, p_search)`
--   4. Hardens RLS & strict UUID audit logging (`audit_logs.entity_id`).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Plan Templates Table: `public.club_plan_configs`
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.club_plan_configs (
  plan_code         TEXT PRIMARY KEY CHECK (plan_code IN ('free', 'pro', 'enterprise')),
  display_name      TEXT NOT NULL,
  monthly_price_vnd NUMERIC(14, 0) NOT NULL DEFAULT 0,
  features          JSONB NOT NULL DEFAULT '{}'::jsonb,
  limits            JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by        UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.club_plan_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_plan_configs_select_authenticated" ON public.club_plan_configs;
CREATE POLICY "club_plan_configs_select_authenticated"
  ON public.club_plan_configs
  FOR SELECT
  TO authenticated
  USING (true);

REVOKE INSERT, UPDATE, DELETE ON public.club_plan_configs FROM PUBLIC, anon, authenticated;

-- Idempotent default plan seed
INSERT INTO public.club_plan_configs (
  plan_code,
  display_name,
  monthly_price_vnd,
  features,
  limits
)
VALUES
  (
    'free',
    'CLB Miễn phí (Free)',
    0,
    jsonb_build_object(
      'social_feed_chat', true,
      'basic_tournaments', true,
      'club_finance_pro', false,
      'board_tasks_advanced_roles', false,
      'tournament_pro_ops', false,
      'club_live_rooms', false,
      'club_leaderboard_balanced_pairs', false,
      'awards_titles_custom', false,
      'dropin_open_play', false,
      'memory_vault_extended', false
    ),
    jsonb_build_object(
      'max_members', 50,
      'max_active_tournaments', 1,
      'max_courts_per_tournament', 4,
      'max_storage_mb', 500
    )
  ),
  (
    'pro',
    'CLB Trả phí (Pro)',
    199000,
    jsonb_build_object(
      'social_feed_chat', true,
      'basic_tournaments', true,
      'club_finance_pro', true,
      'board_tasks_advanced_roles', true,
      'tournament_pro_ops', true,
      'club_live_rooms', true,
      'club_leaderboard_balanced_pairs', true,
      'awards_titles_custom', true,
      'dropin_open_play', true,
      'memory_vault_extended', true
    ),
    jsonb_build_object(
      'max_members', -1,
      'max_active_tournaments', -1,
      'max_courts_per_tournament', -1,
      'max_storage_mb', 10240
    )
  ),
  (
    'enterprise',
    'CLB Doanh nghiệp',
    499000,
    jsonb_build_object(
      'social_feed_chat', true,
      'basic_tournaments', true,
      'club_finance_pro', true,
      'board_tasks_advanced_roles', true,
      'tournament_pro_ops', true,
      'club_live_rooms', true,
      'club_leaderboard_balanced_pairs', true,
      'awards_titles_custom', true,
      'dropin_open_play', true,
      'memory_vault_extended', true
    ),
    jsonb_build_object(
      'max_members', -1,
      'max_active_tournaments', -1,
      'max_courts_per_tournament', -1,
      'max_storage_mb', -1
    )
  )
ON CONFLICT (plan_code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Per-Club Entitlements Table: `public.club_entitlements`
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.club_entitlements (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id           UUID NOT NULL UNIQUE REFERENCES public.clubs(id) ON DELETE CASCADE,
  plan_code         TEXT NOT NULL DEFAULT 'free' REFERENCES public.club_plan_configs(plan_code),
  status            TEXT NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'trial', 'grace', 'expired', 'suspended')),
  starts_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at        TIMESTAMPTZ DEFAULT NULL,
  feature_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  limit_overrides   JSONB NOT NULL DEFAULT '{}'::jsonb,
  admin_note        TEXT DEFAULT NULL,
  updated_by        UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Guard columns if pre-existing partial schema exists
ALTER TABLE public.club_entitlements
  ADD COLUMN IF NOT EXISTS plan_code TEXT NOT NULL DEFAULT 'free' REFERENCES public.club_plan_configs(plan_code),
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS feature_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS limit_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS admin_note TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS uq_club_entitlements_club_id
  ON public.club_entitlements (club_id);

CREATE INDEX IF NOT EXISTS idx_club_entitlements_plan_status
  ON public.club_entitlements (plan_code, status, expires_at);

ALTER TABLE public.club_entitlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_entitlements_select_member_or_admin" ON public.club_entitlements;
CREATE POLICY "club_entitlements_select_member_or_admin"
  ON public.club_entitlements
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.is_club_member(club_id)
  );

REVOKE INSERT, UPDATE, DELETE ON public.club_entitlements FROM PUBLIC, anon, authenticated;

-- Backfill existing clubs into `public.club_entitlements`
INSERT INTO public.club_entitlements (
  club_id,
  plan_code,
  status,
  starts_at,
  expires_at
)
SELECT
  c.id,
  CASE
    WHEN sub.plan = 'club_pro' AND sub.status = 'active' THEN 'pro'
    ELSE 'free'
  END AS plan_code,
  'active' AS status,
  COALESCE(sub.created_at, c.created_at, now()) AS starts_at,
  sub.expires_at
FROM public.clubs c
LEFT JOIN LATERAL (
  SELECT s.plan, s.status, s.expires_at, s.created_at
  FROM public.club_subscriptions s
  WHERE s.club_id = c.id
  ORDER BY s.created_at DESC
  LIMIT 1
) sub ON true
ON CONFLICT (club_id) DO NOTHING;

-- Auto-seed `'free'` entitlement on new club creation
CREATE OR REPLACE FUNCTION public.trg_seed_default_club_entitlement()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.club_entitlements (club_id, plan_code, status)
  VALUES (NEW.id, 'free', 'active')
  ON CONFLICT (club_id) DO NOTHING;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_seed_default_club_entitlement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_clubs_seed_default_entitlement ON public.clubs;
CREATE TRIGGER trg_clubs_seed_default_entitlement
  AFTER INSERT ON public.clubs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_seed_default_club_entitlement();

-- ---------------------------------------------------------------------------
-- 3. Feature Whitelist Helper (10 Standardized Keys)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._is_valid_club_feature_key(p_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_key = ANY (ARRAY[
    'social_feed_chat',
    'basic_tournaments',
    'club_finance_pro',
    'board_tasks_advanced_roles',
    'tournament_pro_ops',
    'club_live_rooms',
    'club_leaderboard_balanced_pairs',
    'awards_titles_custom',
    'dropin_open_play',
    'memory_vault_extended'
  ]);
$$;

-- ---------------------------------------------------------------------------
-- 4. RPC: get_club_effective_entitlements(p_club_id)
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
  v_uid               UUID := (SELECT auth.uid());
  v_ent               RECORD;
  v_plan_code         TEXT := 'free';
  v_status            TEXT := 'active';
  v_starts_at         TIMESTAMPTZ := now();
  v_expires_at        TIMESTAMPTZ := NULL;
  v_is_expired        BOOLEAN := false;
  v_effective_plan    TEXT := 'free';
  v_cfg               RECORD;
  v_base_features     JSONB := '{}'::jsonb;
  v_base_limits       JSONB := '{}'::jsonb;
  v_feature_overrides JSONB := '{}'::jsonb;
  v_limit_overrides   JSONB := '{}'::jsonb;
  v_final_features    JSONB := '{}'::jsonb;
  v_final_limits      JSONB := '{}'::jsonb;
  v_k                 TEXT;
  v_v                 JSONB;
  v_admin_note        TEXT := NULL;
  v_updated_at        TIMESTAMPTZ := now();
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
    limits
  INTO v_cfg
  FROM public.club_plan_configs
  WHERE plan_code = v_effective_plan;

  v_base_features := COALESCE(v_cfg.features, '{}'::jsonb);
  v_base_limits := COALESCE(v_cfg.limits, '{}'::jsonb);
  v_final_features := v_base_features;
  v_final_limits := v_base_limits;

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
  END IF;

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
    'feature_overrides', v_feature_overrides,
    'limit_overrides', v_limit_overrides,
    'admin_note', v_admin_note,
    'updated_at', v_updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_club_effective_entitlements(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_club_effective_entitlements(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. RPC: has_club_feature(p_club_id, p_feature_key)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_club_feature(
  p_club_id     UUID,
  p_feature_key TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ent JSONB;
BEGIN
  IF p_club_id IS NULL OR NULLIF(BTRIM(COALESCE(p_feature_key, '')), '') IS NULL THEN
    RETURN false;
  END IF;

  v_ent := public.get_club_effective_entitlements(p_club_id);
  RETURN COALESCE((v_ent->'features'->>p_feature_key)::boolean, false);
END;
$$;

REVOKE ALL ON FUNCTION public.has_club_feature(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_club_feature(UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. RPC: admin_update_plan_config (Super Admin only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_plan_config(
  p_plan_code         TEXT,
  p_features          JSONB,
  p_limits            JSONB,
  p_monthly_price_vnd NUMERIC DEFAULT NULL,
  p_reason            TEXT DEFAULT NULL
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

  UPDATE public.club_plan_configs
  SET
    features = v_next_features,
    limits = v_next_limits,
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
      'monthly_price_vnd', COALESCE(p_monthly_price_vnd, v_prev.monthly_price_vnd)
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'plan_code', v_clean_plan,
    'features', v_next_features,
    'limits', v_next_limits,
    'monthly_price_vnd', COALESCE(p_monthly_price_vnd, v_prev.monthly_price_vnd),
    'affected_clubs_count', v_affected_count,
    'updated_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_plan_config(TEXT, JSONB, JSONB, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_plan_config(TEXT, JSONB, JSONB, NUMERIC, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. RPC: admin_set_club_entitlement (Super Admin only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_set_club_entitlement(
  p_club_id           UUID,
  p_plan_code         TEXT,
  p_status            TEXT DEFAULT 'active',
  p_expires_at        TIMESTAMPTZ DEFAULT NULL,
  p_feature_overrides JSONB DEFAULT '{}'::jsonb,
  p_limit_overrides   JSONB DEFAULT '{}'::jsonb,
  p_admin_note        TEXT DEFAULT NULL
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

  SELECT plan_code, status, expires_at, feature_overrides, limit_overrides
  INTO v_before
  FROM public.club_entitlements
  WHERE club_id = p_club_id;

  INSERT INTO public.club_entitlements (
    club_id,
    plan_code,
    status,
    starts_at,
    expires_at,
    feature_overrides,
    limit_overrides,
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
      'admin_note', v_clean_note
    )
  );

  RETURN public.get_club_effective_entitlements(p_club_id);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_club_entitlement(UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_club_entitlement(UUID, TEXT, TEXT, TIMESTAMPTZ, JSONB, JSONB, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. RPC: admin_list_clubs_entitlements (Super Admin only)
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
      COALESCE((SELECT COUNT(*)::int FROM jsonb_each(COALESCE(b.eff->'feature_overrides', '{}'::jsonb))), 0) AS overrides_count,
      COALESCE(b.eff->'feature_overrides', '{}'::jsonb) AS feature_overrides,
      COALESCE(b.eff->'limit_overrides', '{}'::jsonb) AS limit_overrides,
      COALESCE(b.eff->'features', '{}'::jsonb) AS effective_features,
      COALESCE(b.eff->'limits', '{}'::jsonb) AS effective_limits,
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
      COALESCE((SELECT COUNT(*)::int FROM jsonb_each(COALESCE(b.eff->'feature_overrides', '{}'::jsonb))), 0) AS overrides_count,
      COALESCE(b.eff->'feature_overrides', '{}'::jsonb) AS feature_overrides,
      COALESCE(b.eff->'limit_overrides', '{}'::jsonb) AS limit_overrides,
      COALESCE(b.eff->'features', '{}'::jsonb) AS effective_features,
      COALESCE(b.eff->'limits', '{}'::jsonb) AS effective_limits,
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
    'effective_features', s.effective_features,
    'effective_limits', s.effective_limits,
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

NOTIFY pgrst, 'reload schema';
