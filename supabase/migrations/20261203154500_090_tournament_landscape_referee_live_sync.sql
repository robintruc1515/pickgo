-- Migration 090: Landscape Referee Court Live Sync
-- 100% additive: adds matches.live_court_state JSONB, sync_match_live_score RPC
-- (supporting both BTC authenticated users and Court Referee QR/PIN with court_id lock),
-- and auto-clears live_court_state when match is confirmed/completed.

-- 1. Add live_court_state column on public.matches
ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS live_court_state JSONB DEFAULT NULL;

-- 2. Auto-clear live_court_state when match is confirmed/completed
CREATE OR REPLACE FUNCTION public.trg_fn_clear_live_court_state_on_confirm()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status::TEXT = 'completed' AND COALESCE(NEW.is_confirmed, false) = true THEN
    NEW.live_court_state := NULL;
    NEW.completed_at := COALESCE(NEW.completed_at, now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clear_live_court_state_on_confirm ON public.matches;
CREATE TRIGGER trg_clear_live_court_state_on_confirm
  BEFORE UPDATE ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_clear_live_court_state_on_confirm();

-- 3. RPC: sync_match_live_score
CREATE OR REPLACE FUNCTION public.sync_match_live_score(
  p_match_id UUID,
  p_sets JSONB,
  p_live_court_state JSONB,
  p_expected_version INTEGER,
  p_referee_token TEXT DEFAULT NULL,
  p_referee_pin TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match RECORD;
  v_ref RECORD;
  v_authorized BOOLEAN := false;
  v_new_version INTEGER;
  v_set JSONB;
  v_idx INTEGER := 0;
  v_game_num INTEGER;
  v_t1 INTEGER;
  v_t2 INTEGER;
  v_max_game INTEGER := 0;
BEGIN
  SELECT * INTO v_match
  FROM public.matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND';
  END IF;

  -- Check authorization: BTC/Scorer OR active Court Referee Token + PIN
  IF auth.uid() IS NOT NULL AND public.is_tournament_scorer_or_manager(v_match.tournament_id) THEN
    v_authorized := true;
  ELSIF p_referee_token IS NOT NULL AND p_referee_pin IS NOT NULL THEN
    SELECT * INTO v_ref
    FROM public.referee_tokens rt
    WHERE rt.token = p_referee_token
      AND rt.tournament_id = v_match.tournament_id
      AND COALESCE(rt.is_active, true) = true
      AND (rt.expires_at IS NULL OR rt.expires_at > now());

    IF FOUND AND v_ref.pin = p_referee_pin THEN
      IF v_ref.court_id IS NOT NULL AND v_match.court_id IS DISTINCT FROM v_ref.court_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Trọng tài sân khác không được phép điều khiển trận này.';
      END IF;
      v_authorized := true;
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF (v_match.status::TEXT = 'completed' AND COALESCE(v_match.is_confirmed, false) = true)
     OR v_match.status::TEXT IN ('walkover', 'cancelled') THEN
    RAISE EXCEPTION 'MATCH_ALREADY_CONFIRMED';
  END IF;

  IF COALESCE(v_match.version, 1) <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  -- Upsert current live scores into game_scores (supports both game_number/team1_score and set_number/score_a shapes)
  FOR v_set IN SELECT * FROM jsonb_array_elements(COALESCE(p_sets, '[]'::jsonb))
  LOOP
    v_idx := v_idx + 1;
    v_game_num := COALESCE(
      NULLIF((v_set->>'game_number')::INT, 0),
      NULLIF((v_set->>'set_number')::INT, 0),
      v_idx
    );
    v_t1 := GREATEST(0, COALESCE((v_set->>'team1_score')::INT, (v_set->>'score_a')::INT, 0));
    v_t2 := GREATEST(0, COALESCE((v_set->>'team2_score')::INT, (v_set->>'score_b')::INT, 0));
    v_max_game := GREATEST(v_max_game, v_game_num);

    INSERT INTO public.game_scores (match_id, game_number, team1_score, team2_score)
    VALUES (p_match_id, v_game_num, v_t1, v_t2)
    ON CONFLICT (match_id, game_number)
    DO UPDATE SET
      team1_score = EXCLUDED.team1_score,
      team2_score = EXCLUDED.team2_score;
  END LOOP;

  IF v_max_game > 0 THEN
    DELETE FROM public.game_scores
    WHERE match_id = p_match_id AND game_number > v_max_game;
  END IF;

  v_new_version := COALESCE(v_match.version, 1) + 1;

  UPDATE public.matches
  SET
    status = 'in_progress'::public.match_status,
    started_at = COALESCE(started_at, now()),
    live_court_state = p_live_court_state,
    version = v_new_version,
    updated_at = now()
  WHERE id = p_match_id;

  RETURN jsonb_build_object(
    'match_id', p_match_id,
    'status', 'in_progress',
    'new_version', v_new_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_match_live_score(UUID, JSONB, JSONB, INTEGER, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_match_live_score(UUID, JSONB, JSONB, INTEGER, TEXT, TEXT) TO authenticated, anon;

NOTIFY pgrst, 'reload schema';
