-- Migration 116: Standardize club_live_rooms.scoreboard_state to canonical 3-block Pickleball structure
-- { rules, live, undo_stack } — 100% Additive-Only & backward-compatible.

ALTER TABLE public.club_live_rooms
  ALTER COLUMN scoreboard_state
  SET DEFAULT '{
    "rules": {
      "format": "doubles",
      "scoring_mode": "side_out",
      "rally_scoring": false,
      "target_score": 11,
      "win_by_two": false,
      "cap_score": null,
      "best_of_sets": 1
    },
    "live": {
      "team_a_name": "Đội nhà",
      "team_b_name": "Đối thủ",
      "current_set": 1,
      "score_a": 0,
      "score_b": 0,
      "serving_side": "a",
      "server_number": 2,
      "sets_history": [],
      "winner_side": null,
      "note": ""
    },
    "undo_stack": []
  }'::jsonb;

CREATE OR REPLACE FUNCTION public._normalize_club_live_scoreboard(p_raw JSONB)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_in JSONB := COALESCE(p_raw, '{}'::jsonb);
  v_rules_in JSONB := CASE
    WHEN jsonb_typeof(v_in->'rules') = 'object' THEN v_in->'rules'
    ELSE '{}'::jsonb
  END;
  v_live_in JSONB := CASE
    WHEN jsonb_typeof(v_in->'live') = 'object' THEN v_in->'live'
    ELSE v_in
  END;
  v_undo_in JSONB := CASE
    WHEN jsonb_typeof(v_in->'undo_stack') = 'array' THEN v_in->'undo_stack'
    ELSE '[]'::jsonb
  END;

  v_format TEXT;
  v_scoring_mode TEXT;
  v_rally BOOLEAN;
  v_target INT;
  v_win_by_two BOOLEAN;
  v_cap INT;
  v_best_of INT;

  v_team_a TEXT;
  v_team_b TEXT;
  v_current_set INT;
  v_score_a INT;
  v_score_b INT;
  v_serving_side TEXT;
  v_server_number INT;
  v_sets_history JSONB;
  v_winner_side TEXT;
  v_note TEXT;
  v_undo_capped JSONB;
BEGIN
  -- 1. Rules normalization (mirrors packages/engine/src/water/water-match.ts)
  v_format := CASE
    WHEN v_rules_in->>'format' IN ('singles', 'doubles') THEN v_rules_in->>'format'
    ELSE 'doubles'
  END;

  IF v_rules_in->>'scoring_mode' IN ('side_out', 'rally') THEN
    v_scoring_mode := v_rules_in->>'scoring_mode';
  ELSIF COALESCE((v_rules_in->>'rally_scoring')::boolean, false) = true THEN
    v_scoring_mode := 'rally';
  ELSE
    v_scoring_mode := 'side_out';
  END IF;
  v_rally := (v_scoring_mode = 'rally');

  v_target := CASE
    WHEN (v_rules_in->>'target_score') IN ('11', '15', '21') THEN (v_rules_in->>'target_score')::integer
    ELSE 11
  END;

  v_win_by_two := COALESCE((v_rules_in->>'win_by_two')::boolean, false);

  IF v_win_by_two
     AND (v_rules_in->>'cap_score') ~ '^[0-9]+$'
     AND (v_rules_in->>'cap_score')::integer > v_target
     AND (v_rules_in->>'cap_score')::integer <= 50 THEN
    v_cap := (v_rules_in->>'cap_score')::integer;
  ELSE
    v_cap := NULL;
  END IF;

  v_best_of := CASE
    WHEN (v_rules_in->>'best_of_sets') = '3' THEN 3
    ELSE 1
  END;

  -- 2. Live scoreboard state normalization (supports canonical live & legacy flat fallback)
  v_team_a := COALESCE(NULLIF(LEFT(BTRIM(v_live_in->>'team_a_name'), 80), ''), 'Đội nhà');
  v_team_b := COALESCE(NULLIF(LEFT(BTRIM(v_live_in->>'team_b_name'), 80), ''), 'Đối thủ');

  IF (v_live_in->>'current_set') ~ '^[0-9]+$' THEN
    v_current_set := GREATEST(1, LEAST(5, (v_live_in->>'current_set')::integer));
  ELSIF COALESCE(v_live_in->>'set_label', '') ~ '[0-9]+' THEN
    v_current_set := GREATEST(1, LEAST(5, substring(v_live_in->>'set_label' FROM '([0-9]+)')::integer));
  ELSE
    v_current_set := 1;
  END IF;

  v_score_a := GREATEST(0, COALESCE(
    CASE WHEN (v_live_in->>'score_a') ~ '^-?[0-9]+$' THEN (v_live_in->>'score_a')::integer END,
    0
  ));
  v_score_b := GREATEST(0, COALESCE(
    CASE WHEN (v_live_in->>'score_b') ~ '^-?[0-9]+$' THEN (v_live_in->>'score_b')::integer END,
    0
  ));

  v_serving_side := CASE
    WHEN v_live_in->>'serving_side' IN ('a', 'b') THEN v_live_in->>'serving_side'
    ELSE 'a'
  END;

  v_server_number := CASE
    WHEN v_format = 'singles' OR v_scoring_mode = 'rally' THEN 1
    WHEN (v_live_in->>'server_number') IN ('1', '2') THEN (v_live_in->>'server_number')::integer
    ELSE 2
  END;

  v_sets_history := CASE
    WHEN jsonb_typeof(v_live_in->'sets_history') = 'array' THEN v_live_in->'sets_history'
    ELSE '[]'::jsonb
  END;

  v_winner_side := CASE
    WHEN v_live_in->>'winner_side' IN ('a', 'b') THEN v_live_in->>'winner_side'
    ELSE NULL
  END;

  v_note := COALESCE(LEFT(BTRIM(COALESCE(v_live_in->>'note', '')), 160), '');

  -- 3. Undo stack capped to latest 20 entries
  IF jsonb_array_length(v_undo_in) > 20 THEN
    SELECT COALESCE(jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
    INTO v_undo_capped
    FROM (
      SELECT elem, ord
      FROM jsonb_array_elements(v_undo_in) WITH ORDINALITY AS t(elem, ord)
      WHERE ord > jsonb_array_length(v_undo_in) - 20
    ) sub;
  ELSE
    v_undo_capped := v_undo_in;
  END IF;

  RETURN jsonb_build_object(
    'rules', jsonb_build_object(
      'format', v_format,
      'scoring_mode', v_scoring_mode,
      'rally_scoring', v_rally,
      'target_score', v_target,
      'win_by_two', v_win_by_two,
      'cap_score', v_cap,
      'best_of_sets', v_best_of
    ),
    'live', jsonb_build_object(
      'team_a_name', v_team_a,
      'team_b_name', v_team_b,
      'current_set', v_current_set,
      'score_a', v_score_a,
      'score_b', v_score_b,
      'serving_side', v_serving_side,
      'server_number', v_server_number,
      'sets_history', v_sets_history,
      'winner_side', v_winner_side,
      'note', v_note
    ),
    'undo_stack', COALESCE(v_undo_capped, '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public._normalize_club_live_scoreboard(JSONB) FROM PUBLIC;

NOTIFY pgrst, 'reload schema';
