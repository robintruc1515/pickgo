-- ============================================================================
-- Migration 058: Require Full Pair (No Solo Registration) in Choose-Partner Modes
-- ============================================================================
-- 1. Drop solo_looking auto-merge trigger (no solo registration in Mode 2 & 3)
-- 2. Enforce PARTNER_REQUIRED when doubles + rr_variant IN ('choose_partner', 'choose_partner_blacklist')
-- 3. Keep all 4 guards: self-pick, 2-way uniqueness, gender mismatch, Blacklist Top 3
-- 4. Update partner_dispute_registration message & audit log
-- ============================================================================

DROP TRIGGER IF EXISTS trg_registrations_merge_solo ON public.registrations;
DROP FUNCTION IF EXISTS public.merge_solo_partner_registration();

-- Set allow_solo_looking = false on choose_partner & choose_partner_blacklist categories
UPDATE public.categories
SET draw_rules = COALESCE(draw_rules, '{}'::jsonb) || '{"allow_solo_looking": false}'::jsonb
WHERE COALESCE(draw_rules->>'rr_variant', '') IN ('choose_partner', 'choose_partner_blacklist');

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
  v_is_doubles BOOLEAN;
  v_g1 TEXT;
  v_g2 TEXT;
  v_gender_override BOOLEAN := false;
  v_check JSONB;
  v_conflict RECORD;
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

  v_is_doubles := v_cat.type IN ('mixed_doubles', 'mens_doubles', 'womens_doubles');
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

  -- Resolve self gender
  IF NEW.player_id IS NOT NULL THEN
    SELECT gender::text INTO v_g1 FROM public.players WHERE id = NEW.player_id;
  END IF;
  v_g1 := COALESCE(NULLIF(v_g1, ''), NEW.gender::text);

  -- Mode 1: random_partner -> personal registration only
  IF v_variant = 'random_partner' THEN
    NEW.pair_mode := 'pair';
    NEW.partner_player_id := NULL;
    NEW.partner_name := NULL;
    NEW.partner_phone := NULL;
    NEW.preferred_partner_gender := NULL;
    NEW.blacklist_review_flag := 'clear';
    RETURN NEW;
  END IF;

  -- Mode 2 & 3 (doubles): HARD REQUIRE FULL PAIR (no solo_looking)
  IF v_is_doubles AND v_variant IN ('choose_partner', 'choose_partner_blacklist') THEN
    IF COALESCE(NEW.pair_mode, 'pair') = 'solo_looking'
       OR (NEW.partner_player_id IS NULL AND NULLIF(TRIM(COALESCE(NEW.partner_name, '')), '') IS NULL) THEN
      RAISE EXCEPTION 'PARTNER_REQUIRED';
    END IF;
    NEW.pair_mode := 'pair';
  END IF;

  -- 2-way uniqueness for player_id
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

  -- Partner checks: self-pick, Blacklist Top 3, 2-way uniqueness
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
  END IF;

  RETURN NEW;
END;
$$;

-- Update partner_dispute_registration with clear split/cancel wording + audit log
CREATE OR REPLACE FUNCTION public.partner_dispute_registration(
  p_registration_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reg RECORD;
  v_tour RECORD;
  v_uid UUID := auth.uid();
  v_is_allowed BOOLEAN := false;
  v_reason TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
  END IF;

  SELECT * INTO v_reg
  FROM public.registrations
  WHERE id = p_registration_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REGISTRATION_NOT_FOUND';
  END IF;

  SELECT id, club_id, status INTO v_tour
  FROM public.tournaments
  WHERE id = v_reg.tournament_id;

  IF v_tour.status NOT IN ('registration', 'draft') THEN
    RAISE EXCEPTION 'REGISTRATION_CLOSED';
  END IF;

  IF v_reg.user_id = v_uid OR public.is_tournament_manager(v_reg.tournament_id) THEN
    v_is_allowed := true;
  ELSIF v_reg.player_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.players WHERE id = v_reg.player_id AND profile_id = v_uid
  ) THEN
    v_is_allowed := true;
  ELSIF v_reg.partner_player_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.players WHERE id = v_reg.partner_player_id AND profile_id = v_uid
  ) THEN
    v_is_allowed := true;
  END IF;

  IF NOT v_is_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_PAIR_MEMBER';
  END IF;

  v_reason := COALESCE(
    NULLIF(TRIM(COALESCE(p_reason, '')), ''),
    COALESCE(v_reg.partner_name, 'Đồng đội') || ' đã từ chối ghép cặp — vui lòng chọn đồng đội khác và gửi lại đơn'
  );

  UPDATE public.registrations
  SET
    status = 'rejected',
    partner_disputed_at = now(),
    partner_dispute_reason = v_reason
  WHERE id = p_registration_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_tour.club_id,
    v_reg.tournament_id,
    v_uid,
    'partner_dispute_registration',
    'registrations',
    p_registration_id,
    jsonb_build_object(
      'category_id', v_reg.category_id,
      'player_id', v_reg.player_id,
      'player_name', v_reg.player_name,
      'partner_player_id', v_reg.partner_player_id,
      'partner_name', v_reg.partner_name,
      'reason', v_reason
    )
  );

  RETURN jsonb_build_object(
    'registration_id', p_registration_id,
    'unlocked', true,
    'reason', v_reason
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
