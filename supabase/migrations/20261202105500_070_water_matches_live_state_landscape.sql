-- ============================================================================
-- Migration 070: Water Matches Live State & Landscape Serve Tracking
-- ============================================================================
-- 100% additive-only, idempotent.
-- Adds `live_state` JSONB to public.water_matches to persist & sync Realtime:
--   serving_side, server_number, active_server_player_id,
--   positions { a: { right_player_id, left_player_id }, b: { ... } },
--   court_swapped, court_theme
-- ============================================================================

ALTER TABLE public.water_matches
  ADD COLUMN IF NOT EXISTS live_state JSONB NOT NULL DEFAULT '{
    "serving_side": "a",
    "server_number": 2,
    "active_server_player_id": null,
    "positions": {
      "a": { "right_player_id": null, "left_player_id": null },
      "b": { "right_player_id": null, "left_player_id": null }
    },
    "court_swapped": false,
    "court_theme": "us_open_blue"
  }'::jsonb;

CREATE OR REPLACE FUNCTION public._water_default_live_state(
  p_match_format TEXT,
  p_scoring_rules JSONB,
  p_team_a UUID[],
  p_team_b UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_mode TEXT := COALESCE(p_scoring_rules->>'scoring_mode', 'side_out');
  v_srv_num INTEGER := CASE WHEN p_match_format = 'doubles' AND v_mode = 'side_out' THEN 2 ELSE 1 END;
  v_a_right UUID := CASE WHEN COALESCE(array_length(p_team_a, 1), 0) >= 1 THEN p_team_a[1] ELSE NULL END;
  v_a_left  UUID := CASE WHEN p_match_format = 'doubles' AND COALESCE(array_length(p_team_a, 1), 0) >= 2 THEN p_team_a[2] ELSE NULL END;
  v_b_right UUID := CASE WHEN COALESCE(array_length(p_team_b, 1), 0) >= 1 THEN p_team_b[1] ELSE NULL END;
  v_b_left  UUID := CASE WHEN p_match_format = 'doubles' AND COALESCE(array_length(p_team_b, 1), 0) >= 2 THEN p_team_b[2] ELSE NULL END;
BEGIN
  RETURN jsonb_build_object(
    'serving_side', 'a',
    'server_number', v_srv_num,
    'active_server_player_id', v_a_right,
    'positions', jsonb_build_object(
      'a', jsonb_build_object('right_player_id', v_a_right, 'left_player_id', v_a_left),
      'b', jsonb_build_object('right_player_id', v_b_right, 'left_player_id', v_b_left)
    ),
    'court_swapped', false,
    'court_theme', 'us_open_blue'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public._water_normalize_live_state(
  p_live_state JSONB,
  p_fallback JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_base JSONB := COALESCE(p_fallback, '{
    "serving_side": "a",
    "server_number": 2,
    "active_server_player_id": null,
    "positions": {
      "a": { "right_player_id": null, "left_player_id": null },
      "b": { "right_player_id": null, "left_player_id": null }
    },
    "court_swapped": false,
    "court_theme": "us_open_blue"
  }'::jsonb);
  v_raw JSONB := COALESCE(p_live_state, v_base);
  v_side TEXT := COALESCE(NULLIF(v_raw->>'serving_side', ''), v_base->>'serving_side', 'a');
  v_num INTEGER := COALESCE((v_raw->>'server_number')::integer, (v_base->>'server_number')::integer, 2);
  v_theme TEXT := COALESCE(NULLIF(v_raw->>'court_theme', ''), v_base->>'court_theme', 'us_open_blue');
  v_pos JSONB := COALESCE(v_raw->'positions', v_base->'positions');
BEGIN
  IF v_side NOT IN ('a', 'b') THEN
    v_side := 'a';
  END IF;
  IF v_num NOT IN (1, 2) THEN
    v_num := 1;
  END IF;
  IF v_theme NOT IN ('us_open_blue', 'nordic_pickgo') THEN
    v_theme := 'us_open_blue';
  END IF;

  RETURN jsonb_build_object(
    'serving_side', v_side,
    'server_number', v_num,
    'active_server_player_id', COALESCE(v_raw->'active_server_player_id', v_base->'active_server_player_id', 'null'::jsonb),
    'positions', jsonb_build_object(
      'a', jsonb_build_object(
        'right_player_id', COALESCE(v_pos->'a'->'right_player_id', v_base->'positions'->'a'->'right_player_id', 'null'::jsonb),
        'left_player_id', COALESCE(v_pos->'a'->'left_player_id', v_base->'positions'->'a'->'left_player_id', 'null'::jsonb)
      ),
      'b', jsonb_build_object(
        'right_player_id', COALESCE(v_pos->'b'->'right_player_id', v_base->'positions'->'b'->'right_player_id', 'null'::jsonb),
        'left_player_id', COALESCE(v_pos->'b'->'left_player_id', v_base->'positions'->'b'->'left_player_id', 'null'::jsonb)
      )
    ),
    'court_swapped', COALESCE((v_raw->>'court_swapped')::boolean, false),
    'court_theme', v_theme
  );
END;
$$;

-- Backfill live_state on existing water_matches rows using their participants
WITH roster AS (
  SELECT
    wm.id,
    wm.match_format,
    wm.scoring_rules,
    COALESCE(array_agg(wmp.player_id ORDER BY wmp.created_at, wmp.id) FILTER (WHERE wmp.role = 'team_a'), '{}'::uuid[]) AS team_a,
    COALESCE(array_agg(wmp.player_id ORDER BY wmp.created_at, wmp.id) FILTER (WHERE wmp.role = 'team_b'), '{}'::uuid[]) AS team_b
  FROM public.water_matches wm
  LEFT JOIN public.water_match_participants wmp ON wmp.water_match_id = wm.id
  GROUP BY wm.id, wm.match_format, wm.scoring_rules
)
UPDATE public.water_matches wm
SET live_state = public._water_default_live_state(r.match_format, r.scoring_rules, r.team_a, r.team_b)
FROM roster r
WHERE wm.id = r.id
  AND (wm.live_state->'positions'->'a'->>'right_player_id') IS NULL
  AND COALESCE(array_length(r.team_a, 1), 0) > 0;

-- Update create_water_match to persist initialized live_state with participant boxes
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
  v_live_state JSONB;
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
  v_live_state := public._water_default_live_state(
    p_match_format,
    v_rules,
    p_team_a_player_ids,
    p_team_b_player_ids
  );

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
    court_label, match_format, scoring_rules, live_state, drink_rule,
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
    v_live_state,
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
    'live_state', v_live_state,
    'status', v_status,
    'winner_side', v_winner_side,
    'version', 1
  );
END;
$$;

-- Upgrade update_water_match_score to accept optional p_live_state & p_scoring_rules (for in-court quick setting switch if 0-0)
-- Drop old 3-arg signature cleanly or replace? Drop 3-arg and grant 5-arg with defaults so both 3-arg and 4/5-arg RPC callers work!
DROP FUNCTION IF EXISTS public.update_water_match_score(UUID, JSONB, INTEGER);

CREATE OR REPLACE FUNCTION public.update_water_match_score(
  p_match_id UUID,
  p_sets JSONB,
  p_expected_version INTEGER DEFAULT NULL,
  p_live_state JSONB DEFAULT NULL,
  p_scoring_rules JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_next_version INTEGER;
  v_next_live JSONB;
  v_next_rules JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_match
  FROM public.water_matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_FOUND';
  END IF;

  IF NOT public.is_club_member(v_match.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF v_match.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'WATER_MATCH_ALREADY_FINALIZED';
  END IF;

  IF p_expected_version IS NOT NULL AND v_match.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT:%', v_match.version;
  END IF;

  IF p_sets IS NULL OR jsonb_typeof(p_sets) <> 'array' OR jsonb_array_length(p_sets) = 0 THEN
    RAISE EXCEPTION 'INVALID_SETS_PAYLOAD';
  END IF;

  v_next_live := CASE
    WHEN p_live_state IS NOT NULL THEN public._water_normalize_live_state(p_live_state, v_match.live_state)
    ELSE v_match.live_state
  END;

  v_next_rules := CASE
    WHEN p_scoring_rules IS NOT NULL THEN public._water_normalize_scoring_rules(p_scoring_rules)
    ELSE v_match.scoring_rules
  END;

  UPDATE public.water_matches
  SET sets = p_sets,
      live_state = v_next_live,
      scoring_rules = v_next_rules,
      status = CASE WHEN status = 'open' THEN 'playing' ELSE status END,
      version = version + 1,
      updated_at = now()
  WHERE id = p_match_id
  RETURNING version INTO v_next_version;

  RETURN jsonb_build_object(
    'id', p_match_id,
    'sets', p_sets,
    'live_state', v_next_live,
    'scoring_rules', v_next_rules,
    'version', v_next_version,
    'status', v_match.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_water_match_score(UUID, JSONB, INTEGER, JSONB, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_water_match_score(UUID, JSONB, INTEGER, JSONB, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
