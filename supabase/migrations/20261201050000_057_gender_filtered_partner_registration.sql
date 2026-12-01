-- ============================================================================
-- Migration 057: Gender-Filtered Partner Picker & Server Gender Validation
-- ============================================================================
-- 1. Additive columns on public.registrations: preferred_partner_gender, gender_override_reason
-- 2. Strict gender validation in enforce_registration_blacklist_guard:
--    GENDER_REQUIRED_SELF, GENDER_MISMATCH_MIXED, GENDER_MISMATCH_MENS, GENDER_MISMATCH_WOMENS
-- 3. register_event_entry_with_blacklist_check RPC with atomic self-gender sync & BTC override
-- ============================================================================

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS preferred_partner_gender TEXT;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS gender_override_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_registrations_preferred_partner_gender') THEN
    ALTER TABLE public.registrations
      ADD CONSTRAINT chk_registrations_preferred_partner_gender
      CHECK (preferred_partner_gender IS NULL OR preferred_partner_gender IN ('male', 'female'));
  END IF;
END $$;

-- 2. Upgrade trigger guard with full gender validation (mixed/mens/womens)
CREATE OR REPLACE FUNCTION public.enforce_registration_blacklist_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_raw_variant TEXT;
  v_mode TEXT;
  v_enforce BOOLEAN;
  v_variant TEXT;
  v_g1 TEXT;
  v_g2 TEXT;
  v_gender_override BOOLEAN := false;
  v_check JSONB;
  v_conflict RECORD;
  v_solo_partner RECORD;
BEGIN
  IF NEW.category_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'rejected'
     OR NEW.merged_into_registration_id IS NOT NULL
     OR NEW.partner_disputed_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(NEW.category_id::text));

  SELECT id, type, format, draw_rules
  INTO v_cat
  FROM public.categories
  WHERE id = NEW.category_id;

  IF NOT FOUND OR v_cat.draw_rules IS NULL THEN
    RETURN NEW;
  END IF;

  v_raw_variant := v_cat.draw_rules->>'rr_variant';
  v_mode := COALESCE(v_cat.draw_rules->>'team_formation_mode', 'random_draw');
  v_enforce := COALESCE((v_cat.draw_rules->>'enforce_blacklist')::boolean, false);

  IF v_raw_variant IN ('random_partner', 'choose_partner', 'choose_partner_blacklist') THEN
    v_variant := v_raw_variant;
  ELSIF v_mode = 'self_register' THEN
    v_variant := CASE WHEN v_enforce THEN 'choose_partner_blacklist' ELSE 'choose_partner' END;
  ELSIF v_mode = 'random_draw' AND v_enforce THEN
    v_variant := 'random_partner';
  ELSE
    v_variant := 'legacy';
  END IF;

  -- Check BTC gender override permission
  IF NULLIF(TRIM(COALESCE(NEW.gender_override_reason, '')), '') IS NOT NULL
     AND public.is_tournament_manager(NEW.tournament_id) THEN
    v_gender_override := true;
  END IF;

  -- Resolve self gender from players table first, fallback to NEW.gender
  IF NEW.player_id IS NOT NULL THEN
    SELECT gender::text INTO v_g1 FROM public.players WHERE id = NEW.player_id;
  END IF;
  v_g1 := COALESCE(NULLIF(v_g1, ''), NEW.gender::text);

  -- Mode 1: random_partner -> always clear partner fields
  IF v_variant = 'random_partner' THEN
    NEW.partner_player_id := NULL;
    NEW.partner_name := NULL;
    NEW.partner_phone := NULL;
    NEW.preferred_partner_gender := NULL;
    NEW.blacklist_review_flag := 'clear';
    RETURN NEW;
  END IF;

  -- Solo looking mode
  IF COALESCE(NEW.pair_mode, 'pair') = 'solo_looking' THEN
    NEW.partner_player_id := NULL;
    NEW.partner_name := NULL;
    NEW.partner_phone := NULL;
    NEW.blacklist_review_flag := 'clear';

    IF NOT v_gender_override THEN
      IF v_cat.type = 'mixed_doubles' AND (v_g1 IS NULL OR v_g1 NOT IN ('male', 'female')) THEN
        RAISE EXCEPTION 'GENDER_REQUIRED_SELF';
      ELSIF v_cat.type = 'mens_doubles' AND v_g1 IS DISTINCT FROM 'male' THEN
        RAISE EXCEPTION 'GENDER_MISMATCH_MENS';
      ELSIF v_cat.type = 'womens_doubles' AND v_g1 IS DISTINCT FROM 'female' THEN
        RAISE EXCEPTION 'GENDER_MISMATCH_WOMENS';
      END IF;
    END IF;

    IF NEW.player_id IS NOT NULL THEN
      SELECT id INTO v_conflict
      FROM public.registrations
      WHERE category_id = NEW.category_id
        AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
        AND status IN ('pending', 'approved')
        AND merged_into_registration_id IS NULL
        AND partner_disputed_at IS NULL
        AND (player_id = NEW.player_id OR partner_player_id = NEW.player_id)
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'PLAYER_ALREADY_REGISTERED:%', COALESCE(NEW.player_name, 'VĐV');
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- Mode 2 & 3 (pair_mode = 'pair'): enforce 2-way uniqueness for player_id
  IF NEW.player_id IS NOT NULL THEN
    SELECT id INTO v_conflict
    FROM public.registrations
    WHERE category_id = NEW.category_id
      AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND status IN ('pending', 'approved')
      AND merged_into_registration_id IS NULL
      AND partner_disputed_at IS NULL
      AND (player_id = NEW.player_id OR partner_player_id = NEW.player_id)
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_REGISTERED:%', COALESCE(NEW.player_name, 'VĐV');
    END IF;
  END IF;

  -- Gender checks for doubles categories (unless BTC override)
  IF NOT v_gender_override AND v_variant IN ('choose_partner', 'choose_partner_blacklist') THEN
    IF v_cat.type = 'mixed_doubles' THEN
      IF v_g1 IS NULL OR v_g1 NOT IN ('male', 'female') THEN
        RAISE EXCEPTION 'GENDER_REQUIRED_SELF';
      END IF;
      IF NEW.partner_player_id IS NOT NULL THEN
        SELECT gender::text INTO v_g2 FROM public.players WHERE id = NEW.partner_player_id;
        IF v_g2 IS NULL OR v_g2 NOT IN ('male', 'female') OR v_g1 = v_g2 THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_MIXED';
        END IF;
      ELSIF NULLIF(TRIM(COALESCE(NEW.partner_name, '')), '') IS NOT NULL THEN
        NEW.preferred_partner_gender := CASE WHEN v_g1 = 'male' THEN 'female' ELSE 'male' END;
      END IF;
    ELSIF v_cat.type = 'mens_doubles' THEN
      IF v_g1 IS DISTINCT FROM 'male' THEN
        RAISE EXCEPTION 'GENDER_MISMATCH_MENS';
      END IF;
      IF NEW.partner_player_id IS NOT NULL THEN
        SELECT gender::text INTO v_g2 FROM public.players WHERE id = NEW.partner_player_id;
        IF v_g2 IS DISTINCT FROM 'male' THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_MENS';
        END IF;
      END IF;
    ELSIF v_cat.type = 'womens_doubles' THEN
      IF v_g1 IS DISTINCT FROM 'female' THEN
        RAISE EXCEPTION 'GENDER_MISMATCH_WOMENS';
      END IF;
      IF NEW.partner_player_id IS NOT NULL THEN
        SELECT gender::text INTO v_g2 FROM public.players WHERE id = NEW.partner_player_id;
        IF v_g2 IS DISTINCT FROM 'female' THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_WOMENS';
        END IF;
      END IF;
    END IF;
  END IF;

  -- Partner checks (self-pick, blacklist, 2-way uniqueness, solo merge)
  IF NEW.partner_player_id IS NOT NULL THEN
    IF NEW.player_id IS NOT NULL AND NEW.player_id = NEW.partner_player_id THEN
      RAISE EXCEPTION 'SELF_PARTNER_NOT_ALLOWED';
    END IF;

    IF (v_variant = 'choose_partner_blacklist' OR v_enforce) AND NEW.player_id IS NOT NULL THEN
      v_check := public.check_pair_blacklist_for_event(
        NEW.category_id,
        NEW.player_id,
        NEW.partner_player_id
      );

      IF COALESCE((v_check->>'blocked')::boolean, false) THEN
        RAISE EXCEPTION 'PAIR_BLACKLISTED:%:%',
          COALESCE(v_check->>'source_season_label', 'Mùa trước'),
          COALESCE(v_check->>'source_rank', '3');
      END IF;

      IF (v_check->>'status') = 'waived' THEN
        NEW.blacklist_review_flag := 'waived';
      END IF;
    END IF;

    SELECT
      r.id,
      r.player_id,
      r.player_name,
      r.partner_player_id,
      r.partner_name
    INTO v_conflict
    FROM public.registrations r
    WHERE r.category_id = NEW.category_id
      AND r.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND r.status IN ('pending', 'approved')
      AND r.merged_into_registration_id IS NULL
      AND r.partner_disputed_at IS NULL
      AND (r.player_id = NEW.partner_player_id OR r.partner_player_id = NEW.partner_player_id)
      AND COALESCE(r.pair_mode, 'pair') <> 'solo_looking'
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'PARTNER_ALREADY_TAKEN:%:%',
        COALESCE(
          NEW.partner_name,
          CASE WHEN v_conflict.player_id = NEW.partner_player_id THEN v_conflict.player_name ELSE v_conflict.partner_name END,
          'VĐV'
        ),
        COALESCE(
          CASE WHEN v_conflict.player_id = NEW.partner_player_id THEN v_conflict.partner_name ELSE v_conflict.player_name END,
          'người chơi khác'
        );
    END IF;

    SELECT id, bill_image_url
    INTO v_solo_partner
    FROM public.registrations
    WHERE category_id = NEW.category_id
      AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND status IN ('pending', 'approved')
      AND merged_into_registration_id IS NULL
      AND partner_disputed_at IS NULL
      AND player_id = NEW.partner_player_id
      AND pair_mode = 'solo_looking'
    LIMIT 1;

    IF FOUND AND NEW.bill_image_url IS NULL AND v_solo_partner.bill_image_url IS NOT NULL THEN
      NEW.bill_image_url := v_solo_partner.bill_image_url;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 3. RPC: register_event_entry_with_blacklist_check (with atomic self-gender sync & BTC override)
CREATE OR REPLACE FUNCTION public.register_event_entry_with_blacklist_check(
  p_tournament_id          UUID,
  p_category_id            UUID,
  p_player_name            TEXT,
  p_player_id              UUID DEFAULT NULL,
  p_self_gender            TEXT DEFAULT NULL,
  p_phone                  TEXT DEFAULT NULL,
  p_partner_player_id      UUID DEFAULT NULL,
  p_partner_name           TEXT DEFAULT NULL,
  p_partner_phone          TEXT DEFAULT NULL,
  p_pair_mode              TEXT DEFAULT 'pair',
  p_fee_payment_scope      TEXT DEFAULT 'pair_combined',
  p_blacklist_review_flag  TEXT DEFAULT 'clear',
  p_bill_image_url         TEXT DEFAULT NULL,
  p_notes                  TEXT DEFAULT NULL,
  p_allow_gender_override  BOOLEAN DEFAULT false,
  p_gender_override_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_club_id UUID;
  v_reg_id UUID;
  v_pref_gender TEXT;
  v_override_reason TEXT := NULL;
BEGIN
  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = p_tournament_id;

  -- Sync self gender into profiles & players if missing and user is authenticated
  IF v_uid IS NOT NULL AND p_self_gender IN ('male', 'female') THEN
    UPDATE public.profiles
    SET gender = p_self_gender::public.gender_type
    WHERE id = v_uid
      AND gender IS NULL;

    IF p_player_id IS NOT NULL THEN
      UPDATE public.players
      SET gender = p_self_gender::public.gender_type
      WHERE id = p_player_id
        AND profile_id = v_uid
        AND gender IS NULL;
    END IF;
  END IF;

  IF p_allow_gender_override THEN
    IF NOT public.is_tournament_manager(p_tournament_id) THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
    END IF;
    v_override_reason := NULLIF(TRIM(COALESCE(p_gender_override_reason, '')), '');
    IF v_override_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED';
    END IF;
  END IF;

  INSERT INTO public.registrations (
    tournament_id,
    category_id,
    user_id,
    player_id,
    player_name,
    phone,
    gender,
    pair_mode,
    fee_payment_scope,
    partner_player_id,
    partner_name,
    partner_phone,
    blacklist_review_flag,
    bill_image_url,
    notes,
    gender_override_reason,
    status
  )
  VALUES (
    p_tournament_id,
    p_category_id,
    v_uid,
    p_player_id,
    TRIM(p_player_name),
    NULLIF(TRIM(COALESCE(p_phone, '')), ''),
    CASE WHEN p_self_gender IN ('male', 'female', 'other') THEN p_self_gender::public.gender_type ELSE NULL END,
    COALESCE(p_pair_mode, 'pair'),
    COALESCE(p_fee_payment_scope, 'pair_combined'),
    p_partner_player_id,
    NULLIF(TRIM(COALESCE(p_partner_name, '')), ''),
    NULLIF(TRIM(COALESCE(p_partner_phone, '')), ''),
    COALESCE(p_blacklist_review_flag, 'clear'),
    p_bill_image_url,
    NULLIF(TRIM(COALESCE(p_notes, '')), ''),
    v_override_reason,
    'pending'
  )
  RETURNING id, preferred_partner_gender INTO v_reg_id, v_pref_gender;

  IF v_override_reason IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_club_id,
      p_tournament_id,
      v_uid,
      'registration_gender_override',
      'registrations',
      v_reg_id,
      jsonb_build_object(
        'category_id', p_category_id,
        'player_id', p_player_id,
        'partner_player_id', p_partner_player_id,
        'reason', v_override_reason
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'registration_id', v_reg_id,
    'preferred_partner_gender', v_pref_gender
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.register_event_entry_with_blacklist_check(
  UUID, UUID, TEXT, UUID, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT
) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
