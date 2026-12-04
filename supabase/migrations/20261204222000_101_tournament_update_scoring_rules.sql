-- =============================================================================
-- Migration 101: BTC Reconfigure Event Scoring Rules (Additive-Only)
-- =============================================================================
-- Adds:
--   1. public.categories.updated_at (IF NOT EXISTS)
--   2. RPC public.update_event_scoring_rules(p_event_id UUID, p_scoring_rules JSONB)
--      - Strictly gated by public.is_tournament_organizer(v_tournament_id, ARRAY['director','coordinator'])
--      - Validates & normalizes rally_scoring, target_score, win_by_two, best_of_sets, cap_score
--      - Syncs both snake_case and camelCase keys in categories.scoring_rules
--      - Logs audit_logs ('event_scoring_rules_updated', entity_type='event', entity_id=p_event_id)
--      - Does NOT touch confirmed matches/scores
-- =============================================================================

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.update_event_scoring_rules(
  p_event_id UUID,
  p_scoring_rules JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_cat RECORD;
  v_old_rules JSONB;
  v_new_rules JSONB;
  v_rally BOOLEAN;
  v_target_score INT;
  v_win_by_two BOOLEAN;
  v_best_of_sets INT;
  v_cap_raw TEXT;
  v_cap_score INT := NULL;
  v_normalized JSONB;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_scoring_rules IS NULL OR jsonb_typeof(p_scoring_rules) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_SCORING_RULES_PAYLOAD' USING ERRCODE = '22023';
  END IF;

  SELECT
    c.id,
    c.tournament_id,
    COALESCE(c.scoring_rules, '{}'::jsonb) AS scoring_rules,
    t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_tournament_organizer(
    v_cat.tournament_id,
    ARRAY['director'::text, 'coordinator'::text]
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY' USING ERRCODE = '42501';
  END IF;

  v_old_rules := v_cat.scoring_rules;

  -- Normalize rally_scoring
  IF p_scoring_rules ? 'rally_scoring' THEN
    v_rally := COALESCE((p_scoring_rules->>'rally_scoring')::BOOLEAN, false);
  ELSIF p_scoring_rules ? 'scoring_mode' THEN
    v_rally := (p_scoring_rules->>'scoring_mode') = 'rally';
  ELSIF p_scoring_rules ? 'rallyScoring' THEN
    v_rally := COALESCE((p_scoring_rules->>'rallyScoring')::BOOLEAN, false);
  ELSE
    v_rally := COALESCE(
      (v_old_rules->>'rally_scoring')::BOOLEAN,
      (v_old_rules->>'scoring_mode') = 'rally',
      false
    );
  END IF;

  -- Normalize target_score (>= 5 and <= 50)
  IF p_scoring_rules ? 'target_score' AND NULLIF(TRIM(p_scoring_rules->>'target_score'), '') IS NOT NULL THEN
    v_target_score := (p_scoring_rules->>'target_score')::INT;
  ELSIF p_scoring_rules ? 'pointsToWin' AND NULLIF(TRIM(p_scoring_rules->>'pointsToWin'), '') IS NOT NULL THEN
    v_target_score := (p_scoring_rules->>'pointsToWin')::INT;
  ELSIF p_scoring_rules ? 'points_to_win' AND NULLIF(TRIM(p_scoring_rules->>'points_to_win'), '') IS NOT NULL THEN
    v_target_score := (p_scoring_rules->>'points_to_win')::INT;
  ELSE
    v_target_score := COALESCE(
      NULLIF(TRIM(v_old_rules->>'target_score'), '')::INT,
      NULLIF(TRIM(v_old_rules->>'pointsToWin'), '')::INT,
      NULLIF(TRIM(v_old_rules->>'points_to_win'), '')::INT,
      11
    );
  END IF;

  IF v_target_score IS NULL OR v_target_score < 5 OR v_target_score > 50 THEN
    RAISE EXCEPTION 'INVALID_TARGET_SCORE' USING ERRCODE = '22023';
  END IF;

  -- Normalize win_by_two
  IF p_scoring_rules ? 'win_by_two' THEN
    v_win_by_two := COALESCE((p_scoring_rules->>'win_by_two')::BOOLEAN, false);
  ELSIF p_scoring_rules ? 'mustWinByTwo' THEN
    v_win_by_two := COALESCE((p_scoring_rules->>'mustWinByTwo')::BOOLEAN, false);
  ELSIF p_scoring_rules ? 'must_win_by_two' THEN
    v_win_by_two := COALESCE((p_scoring_rules->>'must_win_by_two')::BOOLEAN, false);
  ELSE
    v_win_by_two := COALESCE(
      (v_old_rules->>'win_by_two')::BOOLEAN,
      (v_old_rules->>'mustWinByTwo')::BOOLEAN,
      (v_old_rules->>'must_win_by_two')::BOOLEAN,
      false
    );
  END IF;

  -- Normalize best_of_sets (1 or 3)
  IF p_scoring_rules ? 'best_of_sets' AND NULLIF(TRIM(p_scoring_rules->>'best_of_sets'), '') IS NOT NULL THEN
    v_best_of_sets := (p_scoring_rules->>'best_of_sets')::INT;
  ELSIF p_scoring_rules ? 'gamesPerMatch' AND NULLIF(TRIM(p_scoring_rules->>'gamesPerMatch'), '') IS NOT NULL THEN
    v_best_of_sets := (p_scoring_rules->>'gamesPerMatch')::INT;
  ELSIF p_scoring_rules ? 'games_per_match' AND NULLIF(TRIM(p_scoring_rules->>'games_per_match'), '') IS NOT NULL THEN
    v_best_of_sets := (p_scoring_rules->>'games_per_match')::INT;
  ELSE
    v_best_of_sets := COALESCE(
      NULLIF(TRIM(v_old_rules->>'best_of_sets'), '')::INT,
      NULLIF(TRIM(v_old_rules->>'gamesPerMatch'), '')::INT,
      NULLIF(TRIM(v_old_rules->>'games_per_match'), '')::INT,
      1
    );
  END IF;

  IF v_best_of_sets NOT IN (1, 3) THEN
    RAISE EXCEPTION 'INVALID_BEST_OF_SETS' USING ERRCODE = '22023';
  END IF;

  -- Normalize cap_score (NULL if win_by_two = false)
  IF v_win_by_two THEN
    IF p_scoring_rules ? 'cap_score' THEN
      v_cap_raw := p_scoring_rules->>'cap_score';
    ELSIF p_scoring_rules ? 'maxPoints' THEN
      v_cap_raw := p_scoring_rules->>'maxPoints';
    ELSIF p_scoring_rules ? 'max_points' THEN
      v_cap_raw := p_scoring_rules->>'max_points';
    ELSE
      v_cap_raw := COALESCE(v_old_rules->>'cap_score', v_old_rules->>'maxPoints', v_old_rules->>'max_points');
    END IF;

    IF v_cap_raw IS NOT NULL AND TRIM(v_cap_raw) <> '' AND LOWER(TRIM(v_cap_raw)) <> 'null' THEN
      v_cap_score := TRIM(v_cap_raw)::INT;
      IF v_cap_score <= v_target_score OR v_cap_score > 60 THEN
        RAISE EXCEPTION 'INVALID_CAP_SCORE' USING ERRCODE = '22023';
      END IF;
    ELSE
      v_cap_score := NULL;
    END IF;
  ELSE
    v_cap_score := NULL;
  END IF;

  -- Synchronize both snake_case and camelCase scoring keys
  v_normalized := jsonb_build_object(
    'rally_scoring', v_rally,
    'scoring_mode', CASE WHEN v_rally THEN 'rally' ELSE 'side_out' END,
    'target_score', v_target_score,
    'points_to_win', v_target_score,
    'pointsToWin', v_target_score,
    'win_by_two', v_win_by_two,
    'must_win_by_two', v_win_by_two,
    'mustWinByTwo', v_win_by_two,
    'best_of_sets', v_best_of_sets,
    'games_per_match', v_best_of_sets,
    'gamesPerMatch', v_best_of_sets,
    'cap_score', CASE WHEN v_cap_score IS NULL THEN 'null'::jsonb ELSE to_jsonb(v_cap_score) END,
    'max_points', CASE WHEN v_cap_score IS NULL THEN 'null'::jsonb ELSE to_jsonb(v_cap_score) END,
    'maxPoints', CASE WHEN v_cap_score IS NULL THEN 'null'::jsonb ELSE to_jsonb(v_cap_score) END
  );

  v_new_rules := v_old_rules || v_normalized;

  UPDATE public.categories
  SET
    scoring_rules = v_new_rules,
    updated_at = now()
  WHERE id = p_event_id;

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
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'event_scoring_rules_updated',
    'event',
    p_event_id,
    jsonb_build_object(
      'old_value', v_old_rules,
      'new_value', v_new_rules
    )
  );

  RETURN jsonb_build_object(
    'event_id', p_event_id,
    'scoring_rules', v_new_rules
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_event_scoring_rules(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_event_scoring_rules(UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
