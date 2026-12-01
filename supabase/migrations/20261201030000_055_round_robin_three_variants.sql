-- ============================================================================
-- Migration 055: 3 Round Robin Variants (Additive-Only, Idempotent)
-- ============================================================================
-- Supports rr_variant in categories.draw_rules:
--   1. 'random_partner'           (personal registration + live partner draw)
--   2. 'choose_partner'           (open partner selection, no blacklist)
--   3. 'choose_partner_blacklist' (partner selection + Top-3 blacklist guard)
-- ============================================================================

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
  v_check JSONB;
BEGIN
  IF NEW.category_id IS NULL THEN
    RETURN NEW;
  END IF;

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
    -- Legacy categories without rr_variant & without enforce_blacklist: preserve backward compat
    v_variant := 'legacy';
  END IF;

  -- Mode 1: random_partner -> always clear partner fields
  IF v_variant = 'random_partner' THEN
    NEW.partner_player_id := NULL;
    NEW.partner_name := NULL;
    NEW.partner_phone := NULL;
    NEW.blacklist_review_flag := 'clear';
    RETURN NEW;
  END IF;

  -- Mode 2 & 3: choose_partner / choose_partner_blacklist (or hybrid with partner_player_id)
  IF NEW.partner_player_id IS NOT NULL THEN
    IF NEW.player_id IS NOT NULL AND NEW.player_id = NEW.partner_player_id THEN
      RAISE EXCEPTION 'SELF_PARTNER_NOT_ALLOWED';
    END IF;

    -- Mixed doubles gender check when both players have known male/female gender
    IF v_cat.type = 'mixed_doubles' AND NEW.player_id IS NOT NULL THEN
      SELECT gender::text INTO v_g1 FROM public.players WHERE id = NEW.player_id;
      SELECT gender::text INTO v_g2 FROM public.players WHERE id = NEW.partner_player_id;
      IF v_g1 IN ('male', 'female') AND v_g2 IN ('male', 'female') AND v_g1 = v_g2 THEN
        RAISE EXCEPTION 'MIXED_DOUBLES_GENDER_MISMATCH';
      END IF;
    END IF;

    -- Mode 3: enforce Top-3 blacklist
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
  END IF;

  RETURN NEW;
END;
$$;

-- Helper RPC: list available blacklist series for a club (for Wizard picker)
CREATE OR REPLACE FUNCTION public.get_club_blacklist_series_summary(
  p_club_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF p_club_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'series_key', s.series_key,
        'active_count', s.active_count,
        'min_season_order', s.min_season_order,
        'max_season_order', s.max_season_order
      )
      ORDER BY s.active_count DESC, s.series_key ASC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM (
    SELECT
      series_key,
      COUNT(*) FILTER (WHERE status = 'active') AS active_count,
      MIN(source_season_order) AS min_season_order,
      MAX(source_season_order) AS max_season_order
    FROM public.club_pair_blacklists
    WHERE club_id = p_club_id
    GROUP BY series_key
  ) s;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_club_blacklist_series_summary(UUID) TO authenticated;

-- Sync rr_variant on historical Gáy Sớm seasons
UPDATE public.categories c
SET draw_rules = COALESCE(c.draw_rules, '{}'::jsonb) || '{"rr_variant": "random_partner"}'::jsonb
FROM public.tournaments t
WHERE c.tournament_id = t.id
  AND t.slug IN (
    'gay-som-round-robin-season-1',
    'gay-som-round-robin-season-2',
    'gay-som-round-robin-season-3',
    'gay-som-round-robin-season-4',
    'gay-som-round-robin-season-5',
    'gay-som-round-robin-season-6'
  );

NOTIFY pgrst, 'reload schema';
