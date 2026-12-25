-- =============================================================================
-- Migration 188: Automated PVNA Rating Lookup by Phone & BTC Tiering Assistant
-- 100% Additive-Only — Zero PII in cache, strict RLS, atomic BTC override RPC
-- =============================================================================

-- 1. Server-only PVNA lookup cache (stores ONLY hashed lookup key + masked phone)
CREATE TABLE IF NOT EXISTS public.pvna_lookup_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lookup_key_type TEXT NOT NULL CHECK (lookup_key_type IN ('phone_hash', 'pvna_code', 'profile_url')),
  lookup_key_hash TEXT NOT NULL,
  phone_masked TEXT,
  status TEXT NOT NULL CHECK (status IN ('verified', 'not_found', 'ambiguous', 'error')),
  pvna_code TEXT,
  pvna_display_name TEXT,
  pvna_doubles_rating NUMERIC(4,2),
  pvna_singles_rating NUMERIC(4,2),
  pvna_gender TEXT,
  pvna_province TEXT,
  pvna_profile_url TEXT,
  source_provider TEXT NOT NULL DEFAULT 'pvna_web_players',
  raw_candidates_json JSONB,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT uq_pvna_lookup_cache_type_hash UNIQUE (lookup_key_type, lookup_key_hash)
);

CREATE INDEX IF NOT EXISTS idx_pvna_lookup_cache_expires_at
  ON public.pvna_lookup_cache (expires_at);

ALTER TABLE public.pvna_lookup_cache ENABLE ROW LEVEL SECURITY;

-- Strict RLS: No direct anon/authenticated policies. Only service_role (server API routes) accesses cache.
REVOKE ALL ON TABLE public.pvna_lookup_cache FROM anon, authenticated;
GRANT ALL ON TABLE public.pvna_lookup_cache TO service_role;

-- 2. Additive PVNA metadata columns on public.players
ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS pvna_code TEXT,
  ADD COLUMN IF NOT EXISTS pvna_doubles_rating NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS pvna_singles_rating NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS pvna_profile_url TEXT,
  ADD COLUMN IF NOT EXISTS pvna_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pvna_verification_source TEXT;

-- 3. Additive PVNA verification & tiering columns on public.registrations
ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS pvna_check_status TEXT NOT NULL DEFAULT 'unchecked',
  ADD COLUMN IF NOT EXISTS pvna_player_rating NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS pvna_partner_rating NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS pvna_combined_rating NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS pvna_code TEXT,
  ADD COLUMN IF NOT EXISTS pvna_partner_code TEXT,
  ADD COLUMN IF NOT EXISTS pvna_profile_url TEXT,
  ADD COLUMN IF NOT EXISTS pvna_partner_profile_url TEXT,
  ADD COLUMN IF NOT EXISTS pvna_display_name TEXT,
  ADD COLUMN IF NOT EXISTS pvna_partner_display_name TEXT,
  ADD COLUMN IF NOT EXISTS pvna_tier_flag TEXT NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS pvna_flag_note TEXT,
  ADD COLUMN IF NOT EXISTS pvna_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS assigned_skill_tier TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_registrations_pvna_check_status'
  ) THEN
    ALTER TABLE public.registrations
      ADD CONSTRAINT chk_registrations_pvna_check_status
      CHECK (pvna_check_status IN ('unchecked', 'verified', 'not_found', 'ambiguous', 'manual_override', 'error'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_registrations_pvna_tier_flag'
  ) THEN
    ALTER TABLE public.registrations
      ADD CONSTRAINT chk_registrations_pvna_tier_flag
      CHECK (pvna_tier_flag IN ('ok', 'warn_near_cap', 'over_cap', 'mismatch_name', 'unverified', 'approved_exception'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_registrations_category_pvna_flag
  ON public.registrations (category_id, pvna_tier_flag, status);

-- 4. Additive PVNA rules configuration column on public.categories
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS pvna_rules JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 5. RPC: Update category PVNA rules (BTC / Super Admin only)
CREATE OR REPLACE FUNCTION public.update_category_pvna_rules(
  p_category_id UUID,
  p_pvna_rules JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_cat RECORD;
  v_clean JSONB;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, tournament_id, name
  INTO v_cat
  FROM public.categories
  WHERE id = p_category_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORY_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  v_clean := COALESCE(p_pvna_rules, '{}'::jsonb);

  UPDATE public.categories
  SET pvna_rules = v_clean,
      updated_at = now()
  WHERE id = p_category_id;

  INSERT INTO public.audit_logs (
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_cat.tournament_id,
    v_actor_id,
    'category_pvna_rules_updated',
    'category',
    p_category_id,
    jsonb_build_object(
      'category_name', v_cat.name,
      'pvna_rules', v_clean
    )
  );

  RETURN jsonb_build_object(
    'category_id', p_category_id,
    'pvna_rules', v_clean
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_category_pvna_rules(UUID, JSONB) TO authenticated;

-- 6. RPC: Atomic BTC manual override / exception approval for registration PVNA
CREATE OR REPLACE FUNCTION public.btc_override_registration_pvna(
  p_registration_id UUID,
  p_player_rating NUMERIC DEFAULT NULL,
  p_partner_rating NUMERIC DEFAULT NULL,
  p_pvna_code TEXT DEFAULT NULL,
  p_partner_pvna_code TEXT DEFAULT NULL,
  p_pvna_profile_url TEXT DEFAULT NULL,
  p_partner_pvna_profile_url TEXT DEFAULT NULL,
  p_pvna_display_name TEXT DEFAULT NULL,
  p_partner_pvna_display_name TEXT DEFAULT NULL,
  p_assigned_skill_tier TEXT DEFAULT NULL,
  p_approve_exception BOOLEAN DEFAULT FALSE,
  p_note TEXT DEFAULT NULL,
  p_sync_to_player BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_reg RECORD;
  v_cat RECORD;
  v_rules JSONB;
  v_is_doubles BOOLEAN;
  v_player_rating NUMERIC(4,2);
  v_partner_rating NUMERIC(4,2);
  v_combined NUMERIC(4,2);
  v_max_ind NUMERIC(4,2);
  v_max_pair NUMERIC(4,2);
  v_tol NUMERIC(4,2);
  v_enabled BOOLEAN;
  v_rating_mode TEXT;
  v_flag TEXT;
  v_note TEXT;
  v_trimmed_note TEXT := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_trimmed_tier TEXT := NULLIF(btrim(COALESCE(p_assigned_skill_tier, '')), '');
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT r.*
  INTO v_reg
  FROM public.registrations r
  WHERE r.id = p_registration_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REGISTRATION_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_organizer(v_reg.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  SELECT id, name, type::text AS category_type, pvna_rules
  INTO v_cat
  FROM public.categories
  WHERE id = v_reg.category_id;

  v_rules := COALESCE(v_cat.pvna_rules, '{}'::jsonb);
  v_enabled := COALESCE((v_rules->>'enabled')::boolean, false);
  v_rating_mode := COALESCE(NULLIF(v_rules->>'rating_mode', ''), CASE WHEN v_cat.category_type = 'singles' THEN 'singles' ELSE 'doubles' END);
  v_is_doubles := (v_cat.category_type IS DISTINCT FROM 'singles') OR (v_reg.partner_name IS NOT NULL AND btrim(v_reg.partner_name) <> '');

  v_player_rating := CASE WHEN p_player_rating IS NOT NULL THEN round(p_player_rating::numeric, 2) ELSE v_reg.pvna_player_rating END;
  v_partner_rating := CASE WHEN p_partner_rating IS NOT NULL THEN round(p_partner_rating::numeric, 2) ELSE v_reg.pvna_partner_rating END;

  IF v_is_doubles THEN
    IF v_player_rating IS NOT NULL AND v_partner_rating IS NOT NULL THEN
      v_combined := round((v_player_rating + v_partner_rating)::numeric, 2);
    ELSE
      v_combined := NULL;
    END IF;
  ELSE
    v_combined := v_player_rating;
  END IF;

  v_max_ind := NULLIF(v_rules->>'max_individual_rating', '')::numeric;
  v_max_pair := NULLIF(v_rules->>'max_pair_rating', '')::numeric;
  v_tol := COALESCE(NULLIF(v_rules->>'tolerance', '')::numeric, 0);

  IF COALESCE(p_approve_exception, false) THEN
    IF v_trimmed_note IS NULL OR length(v_trimmed_note) < 3 THEN
      RAISE EXCEPTION 'EXCEPTION_REASON_REQUIRED';
    END IF;
    v_flag := 'approved_exception';
    v_note := 'BTC đặc cách: ' || v_trimmed_note;
  ELSIF v_player_rating IS NULL OR (v_is_doubles AND v_partner_rating IS NULL) THEN
    v_flag := 'unverified';
    v_note := COALESCE(v_trimmed_note, 'Thiếu điểm PVNA của ít nhất 1 VĐV');
  ELSIF v_enabled THEN
    IF (v_max_ind IS NOT NULL AND (v_player_rating > v_max_ind + v_tol OR (v_partner_rating IS NOT NULL AND v_partner_rating > v_max_ind + v_tol)))
       OR (v_is_doubles AND v_max_pair IS NOT NULL AND v_combined IS NOT NULL AND v_combined > v_max_pair + v_tol)
    THEN
      v_flag := 'over_cap';
      v_note := COALESCE(v_trimmed_note, 'Vượt trần điểm PVNA cho phép');
    ELSIF (v_max_ind IS NOT NULL AND ((v_player_rating > v_max_ind AND v_player_rating <= v_max_ind + v_tol) OR (v_partner_rating IS NOT NULL AND v_partner_rating > v_max_ind AND v_partner_rating <= v_max_ind + v_tol)))
       OR (v_is_doubles AND v_max_pair IS NOT NULL AND v_combined IS NOT NULL AND v_combined > v_max_pair AND v_combined <= v_max_pair + v_tol)
    THEN
      v_flag := 'warn_near_cap';
      v_note := COALESCE(v_trimmed_note, 'Sát trần / nằm trong biên độ dung sai PVNA');
    ELSE
      v_flag := 'ok';
      v_note := COALESCE(v_trimmed_note, 'Đạt chuẩn điểm PVNA');
    END IF;
  ELSE
    v_flag := 'ok';
    v_note := COALESCE(v_trimmed_note, 'BTC đã xác nhận điểm PVNA');
  END IF;

  UPDATE public.registrations
  SET
    pvna_check_status = 'manual_override',
    pvna_player_rating = v_player_rating,
    pvna_partner_rating = v_partner_rating,
    pvna_combined_rating = v_combined,
    pvna_code = COALESCE(NULLIF(btrim(p_pvna_code), ''), pvna_code),
    pvna_partner_code = COALESCE(NULLIF(btrim(p_partner_pvna_code), ''), pvna_partner_code),
    pvna_profile_url = COALESCE(NULLIF(btrim(p_pvna_profile_url), ''), pvna_profile_url),
    pvna_partner_profile_url = COALESCE(NULLIF(btrim(p_partner_pvna_profile_url), ''), pvna_partner_profile_url),
    pvna_display_name = COALESCE(NULLIF(btrim(p_pvna_display_name), ''), pvna_display_name),
    pvna_partner_display_name = COALESCE(NULLIF(btrim(p_partner_pvna_display_name), ''), pvna_partner_display_name),
    pvna_tier_flag = v_flag,
    pvna_flag_note = v_note,
    pvna_checked_at = now(),
    assigned_skill_tier = COALESCE(v_trimmed_tier, assigned_skill_tier)
  WHERE id = p_registration_id;

  IF COALESCE(p_sync_to_player, true) THEN
    IF v_reg.player_id IS NOT NULL AND v_player_rating IS NOT NULL THEN
      UPDATE public.players
      SET
        pvna_rating = v_player_rating,
        pvna_doubles_rating = CASE WHEN v_rating_mode = 'singles' THEN pvna_doubles_rating ELSE v_player_rating END,
        pvna_singles_rating = CASE WHEN v_rating_mode = 'singles' THEN v_player_rating ELSE pvna_singles_rating END,
        pvna_code = COALESCE(NULLIF(btrim(p_pvna_code), ''), pvna_code),
        pvna_profile_url = COALESCE(NULLIF(btrim(p_pvna_profile_url), ''), pvna_profile_url),
        pvna_verified_at = now(),
        pvna_verification_source = 'btc_manual'
      WHERE id = v_reg.player_id;
    END IF;

    IF v_reg.partner_player_id IS NOT NULL AND v_partner_rating IS NOT NULL THEN
      UPDATE public.players
      SET
        pvna_rating = v_partner_rating,
        pvna_doubles_rating = CASE WHEN v_rating_mode = 'singles' THEN pvna_doubles_rating ELSE v_partner_rating END,
        pvna_singles_rating = CASE WHEN v_rating_mode = 'singles' THEN v_partner_rating ELSE pvna_singles_rating END,
        pvna_code = COALESCE(NULLIF(btrim(p_partner_pvna_code), ''), pvna_code),
        pvna_profile_url = COALESCE(NULLIF(btrim(p_partner_pvna_profile_url), ''), pvna_profile_url),
        pvna_verified_at = now(),
        pvna_verification_source = 'btc_manual'
      WHERE id = v_reg.partner_player_id;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_reg.tournament_id,
    v_actor_id,
    CASE WHEN COALESCE(p_approve_exception, false) THEN 'registration_pvna_exception_approved' ELSE 'registration_pvna_manual_override' END,
    'registration',
    p_registration_id,
    jsonb_build_object(
      'category_id', v_reg.category_id,
      'pvna_player_rating', v_player_rating,
      'pvna_partner_rating', v_partner_rating,
      'pvna_combined_rating', v_combined,
      'pvna_tier_flag', v_flag,
      'assigned_skill_tier', COALESCE(v_trimmed_tier, v_reg.assigned_skill_tier),
      'note', v_note,
      'approve_exception', COALESCE(p_approve_exception, false),
      'sync_to_player', COALESCE(p_sync_to_player, true)
    )
  );

  RETURN jsonb_build_object(
    'registration_id', p_registration_id,
    'pvna_check_status', 'manual_override',
    'pvna_player_rating', v_player_rating,
    'pvna_partner_rating', v_partner_rating,
    'pvna_combined_rating', v_combined,
    'pvna_tier_flag', v_flag,
    'pvna_flag_note', v_note,
    'assigned_skill_tier', COALESCE(v_trimmed_tier, v_reg.assigned_skill_tier)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.btc_override_registration_pvna(
  UUID, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, BOOLEAN
) TO authenticated;

NOTIFY pgrst, 'reload schema';
