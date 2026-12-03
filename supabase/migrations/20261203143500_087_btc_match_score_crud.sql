-- ============================================================================
-- Migration 087: BTC Match Score CRUD (Add, Edit with Reason, Reset Score)
-- - Grants submit_match_score permission to tournament organizers (director, coordinator, scorer)
-- - Adds atomic reset_match_score(p_match_id, p_expected_version, p_reason)
-- - Protects Knockout DAG downstream matches (NEXT_MATCH_LOCKED)
-- - Records immutable match_score_revisions & audit_logs
-- ============================================================================

-- 1. Update 9-arg submit_match_score to authorize tournament_staff (director/coordinator/scorer)
CREATE OR REPLACE FUNCTION public.submit_match_score(
  p_idempotency_key text,
  p_match_id uuid,
  p_scores jsonb,
  p_winner_id uuid DEFAULT NULL::uuid,
  p_status match_status DEFAULT 'in_progress'::match_status,
  p_expected_version integer DEFAULT NULL::integer,
  p_referee_token text DEFAULT NULL::text,
  p_referee_pin text DEFAULT NULL::text,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_existing      text;
  v_loser_id      uuid;
  v_match         record;
  v_club_id       uuid;
  v_is_staff      boolean := false;
  v_ref_valid     boolean := false;
  v_score         jsonb;
  v_new_version   integer;
  v_prev_scores   jsonb;
  v_was_confirmed boolean := false;
BEGIN
  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match % không tồn tại', p_match_id;
  END IF;

  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = v_match.tournament_id;

  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_scorer_or_manager(v_match.tournament_id)
    OR (v_club_id IS NOT NULL AND (public.is_club_staff(v_club_id) OR public.is_club_admin(v_club_id)))
  ) THEN
    v_is_staff := true;
  ELSIF p_referee_token IS NOT NULL AND p_referee_pin IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.referee_tokens rt
      WHERE rt.tournament_id = v_match.tournament_id
        AND rt.token = p_referee_token
        AND rt.pin = p_referee_pin
        AND rt.is_active = true
        AND (rt.expires_at IS NULL OR rt.expires_at > now())
        AND (rt.court_id IS NULL OR rt.court_id = v_match.court_id)
    ) INTO v_ref_valid;
  END IF;

  IF NOT v_is_staff AND NOT v_ref_valid THEN
    RAISE EXCEPTION 'FORBIDDEN: UNAUTHORIZED_SCORE_SUBMIT';
  END IF;

  SELECT key INTO v_existing FROM public.idempotency_keys WHERE key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'match_id', p_match_id,
      'new_version', v_match.version
    );
  END IF;

  IF p_expected_version IS NULL OR v_match.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  v_was_confirmed := (v_match.is_confirmed = true OR v_match.status = 'completed');

  IF v_was_confirmed AND (p_reason IS NULL OR length(trim(p_reason)) = 0) THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  IF v_was_confirmed THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'game_number', gs.game_number,
      'team1_score', gs.team1_score,
      'team2_score', gs.team2_score
    ) ORDER BY gs.game_number), '[]'::jsonb)
    INTO v_prev_scores
    FROM public.game_scores gs
    WHERE gs.match_id = p_match_id;
  END IF;

  -- Replace game_scores cleanly so edited set count matches p_scores
  DELETE FROM public.game_scores WHERE match_id = p_match_id;
  FOR v_score IN SELECT * FROM jsonb_array_elements(p_scores)
  LOOP
    INSERT INTO public.game_scores (match_id, game_number, team1_score, team2_score)
    VALUES (
      p_match_id,
      (v_score ->> 'game_number')::int,
      (v_score ->> 'team1_score')::int,
      (v_score ->> 'team2_score')::int
    );
  END LOOP;

  IF p_winner_id IS NOT NULL THEN
    IF p_winner_id = v_match.team1_id THEN
      v_loser_id := v_match.team2_id;
    ELSE
      v_loser_id := v_match.team1_id;
    END IF;
  END IF;

  v_new_version := v_match.version + 1;

  UPDATE public.matches SET
    status               = p_status,
    winner_id            = coalesce(p_winner_id, winner_id),
    loser_id             = coalesce(v_loser_id, loser_id),
    started_at           = coalesce(started_at, now()),
    completed_at         = CASE WHEN p_status = 'completed' THEN COALESCE(completed_at, now()) ELSE completed_at END,
    is_confirmed         = CASE WHEN p_status = 'completed' THEN true ELSE is_confirmed END,
    confirmed_at         = CASE WHEN p_status = 'completed' THEN COALESCE(confirmed_at, now()) ELSE confirmed_at END,
    confirmed_by_user_id = CASE WHEN p_status = 'completed' THEN auth.uid() ELSE confirmed_by_user_id END,
    rejection_reason     = NULL,
    version              = v_new_version,
    updated_at           = now()
  WHERE id = p_match_id;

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

    IF v_match.group_id IS NULL THEN
      PERFORM public.advance_knockout_match_progression(p_match_id, COALESCE(p_reason IS NOT NULL, false), p_reason);
    END IF;
  END IF;

  INSERT INTO public.idempotency_keys (key, match_id)
  VALUES (p_idempotency_key, p_match_id);

  IF v_was_confirmed THEN
    INSERT INTO public.match_score_revisions (
      match_id, tournament_id, version, previous_scores, new_scores,
      previous_winner_id, new_winner_id, reason, revised_by
    ) VALUES (
      p_match_id, v_match.tournament_id, v_new_version, v_prev_scores, p_scores,
      v_match.winner_id, coalesce(p_winner_id, v_match.winner_id), trim(p_reason), auth.uid()
    );

    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      v_club_id, v_match.tournament_id, auth.uid(),
      'update_match_score', 'match', p_match_id,
      jsonb_build_object(
        'previous_scores', v_prev_scores,
        'new_scores', p_scores,
        'previous_winner_id', v_match.winner_id,
        'new_winner_id', coalesce(p_winner_id, v_match.winner_id),
        'reason', trim(p_reason),
        'new_version', v_new_version
      )
    );

    INSERT INTO public.rank_event_outbox (
      event_type, aggregate_type, aggregate_id, club_id, tournament_id, payload, idempotency_key
    ) VALUES (
      'match.corrected', 'match', p_match_id, v_club_id, v_match.tournament_id,
      jsonb_build_object(
        'match_id', p_match_id,
        'version', v_new_version,
        'previous_winner_id', v_match.winner_id,
        'winner_id', coalesce(p_winner_id, v_match.winner_id),
        'loser_id', coalesce(v_loser_id, v_match.loser_id)
      ),
      'match:' || p_match_id::text || ':v' || v_new_version::text
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  ELSIF p_status = 'completed' THEN
    INSERT INTO public.rank_event_outbox (
      event_type, aggregate_type, aggregate_id, club_id, tournament_id, payload, idempotency_key
    ) VALUES (
      'match.verified', 'match', p_match_id, v_club_id, v_match.tournament_id,
      jsonb_build_object(
        'match_id', p_match_id,
        'version', v_new_version,
        'winner_id', coalesce(p_winner_id, v_match.winner_id),
        'loser_id', coalesce(v_loser_id, v_match.loser_id)
      ),
      'match:' || p_match_id::text || ':v' || v_new_version::text
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'already_processed', false,
    'match_id', p_match_id,
    'new_version', v_new_version
  );
END;
$function$;

-- 2. Atomic RPC: reset_match_score (Delete scores & reset match to scheduled)
CREATE OR REPLACE FUNCTION public.reset_match_score(
  p_match_id UUID,
  p_expected_version INTEGER,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_club_id UUID;
  v_old_scores JSONB;
  v_new_version INT;
  v_downstream RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: Authentication required';
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND';
  END IF;

  IF p_expected_version IS NULL OR v_match.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = v_match.tournament_id;

  IF NOT (
    public.is_tournament_scorer_or_manager(v_match.tournament_id)
    OR (v_club_id IS NOT NULL AND (public.is_club_staff(v_club_id) OR public.is_club_admin(v_club_id)))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Chỉ thành viên Ban Tổ Chức mới được xóa điểm trận đấu';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Vui lòng nhập lý do xóa điểm';
  END IF;

  -- Check downstream knockout matches (both feeder_* and bracket_meta pointers)
  FOR v_downstream IN
    SELECT id, status, is_confirmed
    FROM public.matches
    WHERE feeder_match1_id = p_match_id
       OR feeder_match2_id = p_match_id
       OR id = NULLIF(v_match.bracket_meta->>'winner_next_match_id', '')::uuid
       OR id = NULLIF(v_match.bracket_meta->>'loser_next_match_id', '')::uuid
  LOOP
    IF v_downstream.status::TEXT IN ('in_progress', 'submitted', 'completed', 'walkover')
       OR COALESCE(v_downstream.is_confirmed, false) = true
       OR EXISTS (SELECT 1 FROM public.game_scores gs WHERE gs.match_id = v_downstream.id) THEN
      RAISE EXCEPTION 'NEXT_MATCH_LOCKED: Trận vòng tiếp theo đã có kết quả, vui lòng xóa điểm trận sau trước';
    END IF;
  END LOOP;

  -- Clear downstream scheduled slots
  UPDATE public.matches
  SET team1_id = NULL, updated_at = now()
  WHERE feeder_match1_id = p_match_id
    AND status::TEXT IN ('pending', 'scheduled', 'calling');

  UPDATE public.matches
  SET team2_id = NULL, updated_at = now()
  WHERE feeder_match2_id = p_match_id
    AND status::TEXT IN ('pending', 'scheduled', 'calling');

  IF NULLIF(v_match.bracket_meta->>'winner_next_match_id', '') IS NOT NULL THEN
    IF (v_match.bracket_meta->>'winner_next_slot')::int = 1 THEN
      UPDATE public.matches SET team1_id = NULL, updated_at = now()
      WHERE id = (v_match.bracket_meta->>'winner_next_match_id')::uuid
        AND status::TEXT IN ('pending', 'scheduled', 'calling');
    ELSIF (v_match.bracket_meta->>'winner_next_slot')::int = 2 THEN
      UPDATE public.matches SET team2_id = NULL, updated_at = now()
      WHERE id = (v_match.bracket_meta->>'winner_next_match_id')::uuid
        AND status::TEXT IN ('pending', 'scheduled', 'calling');
    END IF;
  END IF;

  IF NULLIF(v_match.bracket_meta->>'loser_next_match_id', '') IS NOT NULL THEN
    IF (v_match.bracket_meta->>'loser_next_slot')::int = 1 THEN
      UPDATE public.matches SET team1_id = NULL, updated_at = now()
      WHERE id = (v_match.bracket_meta->>'loser_next_match_id')::uuid
        AND status::TEXT IN ('pending', 'scheduled', 'calling');
    ELSIF (v_match.bracket_meta->>'loser_next_slot')::int = 2 THEN
      UPDATE public.matches SET team2_id = NULL, updated_at = now()
      WHERE id = (v_match.bracket_meta->>'loser_next_match_id')::uuid
        AND status::TEXT IN ('pending', 'scheduled', 'calling');
    END IF;
  END IF;

  -- Snapshot old scores before deleting
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'game_number', gs.game_number,
    'team1_score', gs.team1_score,
    'team2_score', gs.team2_score
  ) ORDER BY gs.game_number), '[]'::jsonb)
  INTO v_old_scores
  FROM public.game_scores gs
  WHERE gs.match_id = p_match_id;

  DELETE FROM public.game_scores WHERE match_id = p_match_id;

  v_new_version := COALESCE(v_match.version, 1) + 1;

  UPDATE public.matches
  SET
    status = 'scheduled'::public.match_status,
    winner_id = NULL,
    loser_id = NULL,
    is_confirmed = false,
    confirmed_at = NULL,
    confirmed_by_user_id = NULL,
    submitted_by_user_id = NULL,
    submitted_by_side = NULL,
    submitted_at = NULL,
    rejection_reason = NULL,
    completed_at = NULL,
    version = v_new_version,
    updated_at = now()
  WHERE id = p_match_id;

  -- Immutable revision + audit log
  INSERT INTO public.match_score_revisions (
    match_id, tournament_id, version, previous_scores, new_scores,
    previous_winner_id, new_winner_id, reason, revised_by
  )
  VALUES (
    p_match_id, v_match.tournament_id, v_new_version, v_old_scores, '[]'::jsonb,
    v_match.winner_id, NULL, 'RESET: ' || trim(p_reason), v_uid
  );

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_club_id, v_match.tournament_id, v_uid,
    'reset_match_score', 'match', p_match_id,
    jsonb_build_object(
      'old_value', jsonb_build_object('scores', v_old_scores, 'winner_id', v_match.winner_id, 'status', v_match.status),
      'new_value', jsonb_build_object('scores', '[]'::jsonb, 'winner_id', NULL, 'status', 'scheduled'),
      'reason', trim(p_reason),
      'new_version', v_new_version
    )
  );

  RETURN jsonb_build_object(
    'match_id', p_match_id,
    'status', 'scheduled',
    'new_version', v_new_version,
    'category_id', v_match.category_id,
    'tournament_id', v_match.tournament_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.reset_match_score(UUID, INTEGER, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
