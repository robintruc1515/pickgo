-- ============================================================================
-- Migration: Security Hardening (AUD-01, REF-01, SCORE-02 Optimistic Locking)
-- Safe additive migration: no DROP TABLE, no TRUNCATE, preserves all data.
-- ============================================================================

-- 1. AUD-01: Lock audit_logs as strictly APPEND-ONLY at table grant level
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM anon, authenticated;

-- 2. SCORE-02: Add Optimistic Locking version column to matches
ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- Optional court scoping on referee_tokens (NULL = all courts in tournament)
ALTER TABLE public.referee_tokens
  ADD COLUMN IF NOT EXISTS court_id UUID REFERENCES public.courts(id) ON DELETE SET NULL;

-- 3. Revoke execute on legacy 5-arg submit_match_score overload so anon cannot bypass auth/version
REVOKE EXECUTE ON FUNCTION public.submit_match_score(text, uuid, jsonb, uuid, public.match_status)
  FROM PUBLIC, anon, authenticated;

-- 4. Upgrade submit_match_score with SQL-level Referee/Admin Auth, FOR UPDATE,
--    Optimistic Locking (p_expected_version), Reason check & Idempotency
CREATE OR REPLACE FUNCTION public.submit_match_score(
  p_idempotency_key  text,
  p_match_id         uuid,
  p_scores           jsonb,
  p_winner_id        uuid DEFAULT NULL,
  p_status           public.match_status DEFAULT 'in_progress',
  p_expected_version integer DEFAULT NULL,
  p_referee_token    text DEFAULT NULL,
  p_referee_pin      text DEFAULT NULL,
  p_reason           text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing    text;
  v_loser_id    uuid;
  v_match       record;
  v_club_id     uuid;
  v_is_admin    boolean := false;
  v_ref_valid   boolean := false;
  v_score       jsonb;
  v_new_version integer;
BEGIN
  -- 1. Lock match row first to prevent concurrent overwrites
  SELECT * INTO v_match
  FROM public.matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match % không tồn tại', p_match_id;
  END IF;

  -- 2. Hard SQL Authorization check (Club Admin/Staff OR valid Referee Token+PIN+Court)
  SELECT club_id INTO v_club_id
  FROM public.tournaments
  WHERE id = v_match.tournament_id;

  IF auth.uid() IS NOT NULL AND public.is_club_admin(v_club_id) THEN
    v_is_admin := true;
  END IF;

  IF NOT v_is_admin THEN
    IF p_referee_token IS NULL OR p_referee_pin IS NULL THEN
      RAISE EXCEPTION 'FORBIDDEN_REFEREE_AUTH';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.referee_tokens rt
      WHERE rt.token = p_referee_token
        AND rt.pin = p_referee_pin
        AND rt.is_active = true
        AND (rt.expires_at IS NULL OR rt.expires_at > now())
        AND rt.tournament_id = v_match.tournament_id
        AND (rt.court_id IS NULL OR rt.court_id = v_match.court_id)
    ) INTO v_ref_valid;

    IF NOT v_ref_valid THEN
      RAISE EXCEPTION 'FORBIDDEN_REFEREE_AUTH';
    END IF;
  END IF;

  -- 3. Check idempotency key (after auth)
  SELECT key INTO v_existing
  FROM public.idempotency_keys
  WHERE key = p_idempotency_key;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'match_id', p_match_id,
      'new_version', v_match.version
    );
  END IF;

  -- 4. Optimistic Locking check
  IF p_expected_version IS NULL OR v_match.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  -- 5. Require reason when modifying an already confirmed/completed match
  IF (v_match.is_confirmed = true OR v_match.status = 'completed')
     AND (p_reason IS NULL OR length(trim(p_reason)) = 0) THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  -- 6. Upsert game scores
  FOR v_score IN SELECT * FROM jsonb_array_elements(p_scores)
  LOOP
    INSERT INTO public.game_scores (match_id, game_number, team1_score, team2_score)
    VALUES (
      p_match_id,
      (v_score ->> 'game_number')::int,
      (v_score ->> 'team1_score')::int,
      (v_score ->> 'team2_score')::int
    )
    ON CONFLICT (match_id, game_number)
    DO UPDATE SET
      team1_score = excluded.team1_score,
      team2_score = excluded.team2_score;
  END LOOP;

  -- 7. Determine loser
  IF p_winner_id IS NOT NULL THEN
    IF p_winner_id = v_match.team1_id THEN
      v_loser_id := v_match.team2_id;
    ELSE
      v_loser_id := v_match.team1_id;
    END IF;
  END IF;

  v_new_version := v_match.version + 1;

  -- 8. Update match & increment version
  UPDATE public.matches SET
    status       = p_status,
    winner_id    = coalesce(p_winner_id, winner_id),
    loser_id     = coalesce(v_loser_id, loser_id),
    started_at   = coalesce(started_at, now()),
    completed_at = CASE WHEN p_status = 'completed' THEN now() ELSE completed_at END,
    is_confirmed = CASE WHEN p_status = 'completed' THEN true ELSE is_confirmed END,
    confirmed_at = CASE WHEN p_status = 'completed' THEN now() ELSE confirmed_at END,
    version      = v_new_version
  WHERE id = p_match_id;

  -- 9. Advance winner/loser in knockout bracket
  IF p_winner_id IS NOT NULL AND p_status = 'completed' THEN
    UPDATE public.matches SET team1_id = p_winner_id
    WHERE feeder_match1_id = p_match_id AND feeder_match1_slot = 'winner';

    UPDATE public.matches SET team2_id = p_winner_id
    WHERE feeder_match2_id = p_match_id AND feeder_match2_slot = 'winner';

    IF v_loser_id IS NOT NULL THEN
      UPDATE public.matches SET team1_id = v_loser_id
      WHERE feeder_match1_id = p_match_id AND feeder_match1_slot = 'loser';

      UPDATE public.matches SET team2_id = v_loser_id
      WHERE feeder_match2_id = p_match_id AND feeder_match2_slot = 'loser';
    END IF;
  END IF;

  -- 10. Record idempotency key
  INSERT INTO public.idempotency_keys (key, match_id)
  VALUES (p_idempotency_key, p_match_id);

  -- 11. Log reason to audit_logs if modifying a confirmed match
  IF (v_match.is_confirmed = true OR v_match.status = 'completed') AND p_reason IS NOT NULL THEN
    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      v_club_id, v_match.tournament_id, auth.uid(),
      'edit_confirmed_score', 'match', p_match_id,
      jsonb_build_object('reason', trim(p_reason), 'new_version', v_new_version)
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'already_processed', false,
    'match_id', p_match_id,
    'new_version', v_new_version
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_match_score(text, uuid, jsonb, uuid, public.match_status, integer, text, text, text)
  TO authenticated, anon;
