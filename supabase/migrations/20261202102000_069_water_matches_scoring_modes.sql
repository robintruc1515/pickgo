-- ============================================================================
-- Migration 069: Water Matches Scoring Modes (Rally / Side-Out, 11/15, Cap)
-- ============================================================================
-- 100% additive-only, idempotent. Standardizes water_matches.scoring_rules JSONB:
-- {
--   "scoring_mode": "side_out" | "rally",
--   "rally_scoring": boolean,
--   "best_of_sets": 1 | 3,
--   "target_score": 11 | 15 | 21,
--   "win_by_two": boolean,
--   "cap_score": integer | null
-- }
-- ============================================================================

CREATE OR REPLACE FUNCTION public._water_normalize_scoring_rules(
  p_rules JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_raw JSONB := COALESCE(p_rules, '{}'::jsonb);
  v_mode TEXT;
  v_rally BOOLEAN;
  v_best_of INTEGER;
  v_target INTEGER;
  v_win_by_two BOOLEAN;
  v_cap INTEGER := NULL;
  v_cap_json JSONB;
BEGIN
  IF jsonb_typeof(v_raw) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_SCORING_RULES';
  END IF;

  IF v_raw ? 'scoring_mode' AND NULLIF(TRIM(COALESCE(v_raw->>'scoring_mode', '')), '') IS NOT NULL THEN
    v_mode := TRIM(v_raw->>'scoring_mode');
  ELSIF (v_raw ? 'rally_scoring') AND COALESCE((v_raw->>'rally_scoring')::boolean, false) THEN
    v_mode := 'rally';
  ELSE
    v_mode := 'side_out';
  END IF;

  IF v_mode NOT IN ('side_out', 'rally') THEN
    RAISE EXCEPTION 'INVALID_SCORING_MODE';
  END IF;

  v_rally := (v_mode = 'rally');
  v_best_of := COALESCE((v_raw->>'best_of_sets')::integer, 1);
  IF v_best_of NOT IN (1, 3) THEN
    RAISE EXCEPTION 'INVALID_BEST_OF_SETS';
  END IF;

  v_target := COALESCE((v_raw->>'target_score')::integer, 11);
  IF v_target NOT IN (11, 15, 21) THEN
    RAISE EXCEPTION 'INVALID_TARGET_SCORE';
  END IF;

  v_win_by_two := COALESCE((v_raw->>'win_by_two')::boolean, false);

  v_cap_json := v_raw->'cap_score';
  IF v_win_by_two AND v_cap_json IS NOT NULL AND v_cap_json <> 'null'::jsonb THEN
    v_cap := (v_raw->>'cap_score')::integer;
    IF v_cap <= v_target OR v_cap > 50 THEN
      RAISE EXCEPTION 'INVALID_CAP_SCORE';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'scoring_mode', v_mode,
    'rally_scoring', v_rally,
    'best_of_sets', v_best_of,
    'target_score', v_target,
    'win_by_two', v_win_by_two,
    'cap_score', v_cap
  );
END;
$$;

ALTER TABLE public.water_matches
  ALTER COLUMN scoring_rules SET DEFAULT '{
    "scoring_mode": "side_out",
    "rally_scoring": false,
    "best_of_sets": 1,
    "target_score": 11,
    "win_by_two": false,
    "cap_score": null
  }'::jsonb;

UPDATE public.water_matches
SET scoring_rules = public._water_normalize_scoring_rules(scoring_rules)
WHERE scoring_rules IS DISTINCT FROM public._water_normalize_scoring_rules(scoring_rules);

ALTER TABLE public.water_matches
  DROP CONSTRAINT IF EXISTS water_matches_scoring_rules_valid;

ALTER TABLE public.water_matches
  ADD CONSTRAINT water_matches_scoring_rules_valid CHECK (
    jsonb_typeof(scoring_rules) = 'object'
    AND (scoring_rules->>'scoring_mode') IN ('side_out', 'rally')
    AND jsonb_typeof(scoring_rules->'rally_scoring') = 'boolean'
    AND ((scoring_rules->>'rally_scoring')::boolean = ((scoring_rules->>'scoring_mode') = 'rally'))
    AND ((scoring_rules->>'best_of_sets')::integer IN (1, 3))
    AND ((scoring_rules->>'target_score')::integer IN (11, 15, 21))
    AND jsonb_typeof(scoring_rules->'win_by_two') = 'boolean'
    AND (
      (scoring_rules->'cap_score' IS NULL OR scoring_rules->'cap_score' = 'null'::jsonb)
      OR (
        (scoring_rules->>'win_by_two')::boolean = true
        AND (scoring_rules->>'cap_score')::integer > (scoring_rules->>'target_score')::integer
        AND (scoring_rules->>'cap_score')::integer <= 50
      )
    )
  );

CREATE OR REPLACE FUNCTION public.create_water_match(
  p_club_id UUID,
  p_team_a_player_ids UUID[],
  p_team_b_player_ids UUID[],
  p_referee_player_id UUID DEFAULT NULL,
  p_activity_id UUID DEFAULT NULL,
  p_parent_match_id UUID DEFAULT NULL,
  p_match_format TEXT DEFAULT 'doubles',
  p_court_label TEXT DEFAULT 'Sân 1',
  p_scoring_rules JSONB DEFAULT NULL,
  p_drink_rule JSONB DEFAULT NULL,
  p_initial_sets JSONB DEFAULT NULL,
  p_quick_finish BOOLEAN DEFAULT false,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_expected_team_size INTEGER;
  v_all_player_ids UUID[];
  v_session_id UUID := gen_random_uuid();
  v_game_number INTEGER := 1;
  v_parent RECORD;
  v_rules JSONB;
  v_drink JSONB;
  v_pays_for JSONB;
  v_drink_count INTEGER;
  v_sets JSONB;
  v_winner_side TEXT := NULL;
  v_status TEXT := 'playing';
  v_submitted_by_side TEXT := NULL;
  v_submitted_by_user UUID := NULL;
  v_confirmed_by UUID := NULL;
  v_confirmed_at TIMESTAMPTZ := NULL;
  v_best_of INTEGER := 1;
  v_match_id UUID;
  v_pid UUID;
  v_valid_count INTEGER;
  v_caller_pids UUID[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_member(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF p_match_format NOT IN ('singles', 'doubles') THEN
    RAISE EXCEPTION 'INVALID_MATCH_FORMAT';
  END IF;

  v_expected_team_size := CASE WHEN p_match_format = 'doubles' THEN 2 ELSE 1 END;

  IF COALESCE(array_length(p_team_a_player_ids, 1), 0) <> v_expected_team_size
     OR COALESCE(array_length(p_team_b_player_ids, 1), 0) <> v_expected_team_size THEN
    RAISE EXCEPTION 'INVALID_TEAM_PLAYER_COUNT';
  END IF;

  v_all_player_ids := p_team_a_player_ids || p_team_b_player_ids;
  IF p_referee_player_id IS NOT NULL THEN
    v_all_player_ids := array_append(v_all_player_ids, p_referee_player_id);
  END IF;

  IF (SELECT COUNT(DISTINCT x) FROM unnest(v_all_player_ids) AS x) <> array_length(v_all_player_ids, 1) THEN
    RAISE EXCEPTION 'DUPLICATE_PARTICIPANT_IN_MATCH';
  END IF;

  SELECT COUNT(*)::integer INTO v_valid_count
  FROM public.players p
  WHERE p.club_id = p_club_id
    AND p.id = ANY(v_all_player_ids);

  IF v_valid_count <> array_length(v_all_player_ids, 1) THEN
    RAISE EXCEPTION 'INVALID_CLUB_PLAYER';
  END IF;

  IF p_parent_match_id IS NOT NULL THEN
    SELECT id, club_id, session_id INTO v_parent
    FROM public.water_matches
    WHERE id = p_parent_match_id AND club_id = p_club_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
    END IF;

    v_session_id := v_parent.session_id;
    SELECT COALESCE(MAX(session_game_number), 0) + 1
    INTO v_game_number
    FROM public.water_matches
    WHERE session_id = v_session_id;
  END IF;

  v_rules := public._water_normalize_scoring_rules(p_scoring_rules);
  v_best_of := COALESCE((v_rules->>'best_of_sets')::integer, 1);

  v_pays_for := COALESCE(p_drink_rule->'loser_pays_for', '["winner","referee"]'::jsonb);
  v_drink_count := COALESCE(
    NULLIF((p_drink_rule->>'drink_count')::integer, 0),
    (CASE WHEN v_pays_for ? 'winner' THEN v_expected_team_size ELSE 0 END)
    + (CASE WHEN p_referee_player_id IS NOT NULL AND v_pays_for ? 'referee' THEN 1 ELSE 0 END)
  );

  v_drink := jsonb_build_object(
    'loser_pays_for', v_pays_for,
    'item_label', COALESCE(NULLIF(TRIM(COALESCE(p_drink_rule->>'item_label', '')), ''), 'Nước tự chọn'),
    'drink_count', v_drink_count,
    'estimated_cost_vnd', COALESCE((p_drink_rule->>'estimated_cost_vnd')::numeric, 0)
  );

  v_sets := CASE
    WHEN p_initial_sets IS NOT NULL AND jsonb_typeof(p_initial_sets) = 'array' AND jsonb_array_length(p_initial_sets) > 0
      THEN p_initial_sets
    ELSE '[{"set_number": 1, "score_a": 0, "score_b": 0}]'::jsonb
  END;

  IF p_quick_finish THEN
    v_winner_side := public._water_compute_winner(v_sets, v_best_of);
    IF v_winner_side IS NULL THEN
      RAISE EXCEPTION 'TIED_SCORE_NOT_ALLOWED';
    END IF;

    IF p_referee_player_id IS NOT NULL OR public.is_club_staff(p_club_id) THEN
      v_status := 'completed';
      v_confirmed_by := v_uid;
      v_confirmed_at := now();
      v_submitted_by_side := CASE WHEN p_referee_player_id IS NOT NULL THEN 'referee' ELSE NULL END;
      v_submitted_by_user := v_uid;
    ELSE
      SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_caller_pids
      FROM public.players WHERE club_id = p_club_id AND profile_id = v_uid;

      IF p_team_a_player_ids && v_caller_pids THEN
        v_submitted_by_side := 'a';
      ELSIF p_team_b_player_ids && v_caller_pids THEN
        v_submitted_by_side := 'b';
      ELSE
        v_submitted_by_side := 'a';
      END IF;
      v_submitted_by_user := v_uid;
      v_status := 'pending_confirm';
    END IF;
  END IF;

  INSERT INTO public.water_matches (
    club_id, activity_id, session_id, parent_match_id, session_game_number,
    court_label, match_format, scoring_rules, drink_rule,
    status, sets, winner_side, submitted_by_side, submitted_by_user_id,
    confirmed_by, confirmed_at, note, created_by, played_at
  )
  VALUES (
    p_club_id,
    p_activity_id,
    v_session_id,
    p_parent_match_id,
    v_game_number,
    NULLIF(TRIM(COALESCE(p_court_label, '')), ''),
    p_match_format,
    v_rules,
    v_drink,
    v_status,
    v_sets,
    v_winner_side,
    v_submitted_by_side,
    v_submitted_by_user,
    v_confirmed_by,
    v_confirmed_at,
    NULLIF(TRIM(COALESCE(p_note, '')), ''),
    v_uid,
    now()
  )
  RETURNING id INTO v_match_id;

  FOREACH v_pid IN ARRAY p_team_a_player_ids LOOP
    INSERT INTO public.water_match_participants (water_match_id, player_id, role)
    VALUES (v_match_id, v_pid, 'team_a');
  END LOOP;

  FOREACH v_pid IN ARRAY p_team_b_player_ids LOOP
    INSERT INTO public.water_match_participants (water_match_id, player_id, role)
    VALUES (v_match_id, v_pid, 'team_b');
  END LOOP;

  IF p_referee_player_id IS NOT NULL THEN
    INSERT INTO public.water_match_participants (water_match_id, player_id, role)
    VALUES (v_match_id, p_referee_player_id, 'referee');
  END IF;

  INSERT INTO public.audit_logs (
    club_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    p_club_id,
    v_uid,
    CASE WHEN p_parent_match_id IS NOT NULL THEN 'create_water_rematch' ELSE 'create_water_match' END,
    'water_matches',
    v_match_id,
    jsonb_build_object(
      'session_id', v_session_id,
      'game_number', v_game_number,
      'match_format', p_match_format,
      'scoring_mode', v_rules->>'scoring_mode',
      'target_score', (v_rules->>'target_score')::integer,
      'status', v_status,
      'drink_count', v_drink_count
    )
  );

  RETURN jsonb_build_object(
    'id', v_match_id,
    'club_id', p_club_id,
    'session_id', v_session_id,
    'session_game_number', v_game_number,
    'scoring_rules', v_rules,
    'status', v_status,
    'winner_side', v_winner_side,
    'version', 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_water_match(UUID, UUID[], UUID[], UUID, UUID, UUID, TEXT, TEXT, JSONB, JSONB, JSONB, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_water_match(UUID, UUID[], UUID[], UUID, UUID, UUID, TEXT, TEXT, JSONB, JSONB, JSONB, BOOLEAN, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
