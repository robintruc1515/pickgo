-- ============================================================================
-- Migration 059: Strict Club Directory Partner Selection (Additive-Only)
-- ============================================================================
-- 1. Set require_club_directory_partner = true on choose_partner / choose_partner_blacklist
-- 2. Enforce partner_player_id IS NOT NULL (PARTNER_REQUIRED) and
--    partner_player_id belongs to tournament's club_id (PARTNER_NOT_IN_CLUB_DIRECTORY)
-- 3. Remove fuzzy_warning usage (only 'clear' | 'waived')
-- 4. Add zero-PII RPC get_event_partner_directory(p_category_id UUID)
-- ============================================================================

UPDATE public.categories
SET draw_rules = COALESCE(draw_rules, '{}'::jsonb) || '{"require_club_directory_partner": true}'::jsonb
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
  v_require_club_dir BOOLEAN;
  v_variant TEXT;
  v_is_doubles BOOLEAN;
  v_g1 TEXT;
  v_g2 TEXT;
  v_partner_db_name TEXT;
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

  SELECT c.id, c.type, c.format, c.draw_rules, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = NEW.category_id;

  IF NOT FOUND OR v_cat.draw_rules IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_doubles := v_cat.type IN ('mixed_doubles', 'mens_doubles', 'womens_doubles');
  v_raw_variant := v_cat.draw_rules->>'rr_variant';
  v_mode := COALESCE(v_cat.draw_rules->>'team_formation_mode', 'random_draw');
  v_enforce := COALESCE((v_cat.draw_rules->>'enforce_blacklist')::boolean, false);
  v_require_club_dir := COALESCE((v_cat.draw_rules->>'require_club_directory_partner')::boolean, true);

  IF v_raw_variant IN ('random_partner', 'choose_partner', 'choose_partner_blacklist') THEN
    v_variant := v_raw_variant;
  ELSIF v_mode = 'self_register' THEN
    v_variant := CASE WHEN v_enforce THEN 'choose_partner_blacklist' ELSE 'choose_partner' END;
  ELSIF v_mode = 'random_draw' AND v_enforce THEN
    v_variant := 'random_partner';
  ELSE
    v_variant := 'legacy';
  END IF;

  -- Never persist fuzzy_warning
  IF NEW.blacklist_review_flag = 'fuzzy_warning' THEN
    NEW.blacklist_review_flag := 'clear';
  END IF;

  IF NULLIF(TRIM(COALESCE(NEW.gender_override_reason, '')), '') IS NOT NULL
     AND public.is_tournament_manager(NEW.tournament_id) THEN
    v_gender_override := true;
  END IF;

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

  -- Mode 2 & 3 (doubles): STRICT CLUB DIRECTORY PARTNER REQUIRED
  IF v_is_doubles AND v_variant IN ('choose_partner', 'choose_partner_blacklist') THEN
    IF COALESCE(NEW.pair_mode, 'pair') = 'solo_looking' THEN
      RAISE EXCEPTION 'PARTNER_REQUIRED';
    END IF;
    NEW.pair_mode := 'pair';

    IF v_cat.club_id IS NOT NULL AND v_require_club_dir THEN
      IF NEW.partner_player_id IS NULL THEN
        RAISE EXCEPTION 'PARTNER_REQUIRED';
      END IF;

      SELECT p.name INTO v_partner_db_name
      FROM public.players p
      WHERE p.id = NEW.partner_player_id
        AND p.club_id = v_cat.club_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'PARTNER_NOT_IN_CLUB_DIRECTORY';
      END IF;

      NEW.partner_name := v_partner_db_name;
      NEW.partner_phone := NULL;
    ELSIF NEW.partner_player_id IS NULL AND NULLIF(TRIM(COALESCE(NEW.partner_name, '')), '') IS NULL THEN
      RAISE EXCEPTION 'PARTNER_REQUIRED';
    END IF;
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

  -- Gender checks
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

-- Zero-PII Partner Directory RPC for /register/[slug]
CREATE OR REPLACE FUNCTION public.get_event_partner_directory(
  p_category_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club_id UUID;
  v_result JSONB := '[]'::jsonb;
BEGIN
  SELECT t.club_id
  INTO v_club_id
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_category_id;

  IF NOT FOUND OR v_club_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'player_id', p.id,
        'display_name', p.name,
        'gender', p.gender,
        'avatar_url', pr.avatar_url,
        'is_ghost', (p.profile_id IS NULL),
        'already_paired_with_name', (
          SELECT CASE
            WHEN r.player_id = p.id THEN r.partner_name
            ELSE r.player_name
          END
          FROM public.registrations r
          WHERE r.category_id = p_category_id
            AND r.status IN ('pending', 'approved')
            AND r.merged_into_registration_id IS NULL
            AND r.partner_disputed_at IS NULL
            AND (r.player_id = p.id OR r.partner_player_id = p.id)
          LIMIT 1
        )
      )
      ORDER BY p.name ASC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM public.players p
  LEFT JOIN public.profiles pr ON pr.id = p.profile_id
  WHERE p.club_id = v_club_id;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_event_partner_directory(UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
