-- Migration 105: Fix statement timeout (8s) when approving submitted draft scores (single & batch)
-- 100% additive-only:
-- 1. Adds partial/composite indexes for pending draft queries & score revisions
-- 2. Prevents _trg_on_match_score_revision_skill from replaying all historical DB matches
--    when approving a first-time draft (previous_scores = new_scores AND previous_winner_id = new_winner_id)
--    or during batch approval
-- 3. Defers _hidden_skill_refresh_club_top inside batch_approve_submitted_matches so it runs ONCE per batch

-- 1. Indexes for fast submitted match loading & category status filtering
CREATE INDEX IF NOT EXISTS idx_matches_tournament_submitted
  ON public.matches (tournament_id, category_id, round, match_index)
  WHERE status = 'submitted'::public.match_status;

CREATE INDEX IF NOT EXISTS idx_matches_category_status
  ON public.matches (category_id, status);

CREATE INDEX IF NOT EXISTS idx_match_score_revisions_tournament
  ON public.match_score_revisions (tournament_id, created_at DESC);

-- 2. Optimize match_score_revisions trigger: only full-recompute when scores/winner actually changed
CREATE OR REPLACE FUNCTION public._trg_on_match_score_revision_skill()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('pickgo.skip_skill_recompute_trigger', true) = 'true' THEN
    RETURN NEW;
  END IF;

  -- First-time draft approval inserts identical previous & new scores/winner;
  -- _trg_on_match_completed_skill already applied this match incrementally.
  IF NEW.previous_scores IS NOT DISTINCT FROM NEW.new_scores
     AND NEW.previous_winner_id IS NOT DISTINCT FROM NEW.new_winner_id THEN
    RETURN NEW;
  END IF;

  PERFORM public.recompute_hidden_skill_from_verified_matches();
  RETURN NEW;
END;
$$;

-- 3. Optimize match completion trigger: allow batch RPC to defer club top refresh until end of loop
CREATE OR REPLACE FUNCTION public._trg_on_match_completed_skill()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club_id UUID;
  v_defer_club_top BOOLEAN := current_setting('pickgo.defer_club_top_refresh', true) = 'true';
BEGIN
  IF NEW.status::TEXT = 'completed' AND COALESCE(NEW.walkover, false) = false AND NEW.winner_id IS NOT NULL THEN
    -- Avoid double-applying if already logged in ledger
    IF NOT EXISTS (SELECT 1 FROM public.player_hidden_rating_ledger WHERE match_id = NEW.id) THEN
      IF public._hidden_skill_apply_match_internal(NEW.id, 'match_verified', NOT v_defer_club_top) THEN
        IF NOT v_defer_club_top THEN
          SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = NEW.tournament_id;
          PERFORM public._hidden_skill_refresh_club_top(v_club_id, true);
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 4. Update batch_approve_submitted_matches to run incremental rating updates and single club refresh
CREATE OR REPLACE FUNCTION public.batch_approve_submitted_matches(
  p_tournament_id UUID,
  p_event_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_club_id UUID;
  v_match RECORD;
  v_scores JSONB;
  v_new_version INT;
  v_approved_ids UUID[] := ARRAY[]::UUID[];
  v_skipped_ids UUID[] := ARRAY[]::UUID[];
BEGIN
  IF v_uid IS NULL OR NOT public.is_tournament_organizer(
    p_tournament_id,
    ARRAY['director', 'coordinator', 'scorer']
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT club_id
  INTO v_club_id
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  PERFORM set_config('pickgo.defer_club_top_refresh', 'true', true);
  PERFORM set_config('pickgo.skip_skill_recompute_trigger', 'true', true);

  FOR v_match IN
    SELECT *
    FROM public.matches m
    WHERE m.tournament_id = p_tournament_id
      AND (p_event_id IS NULL OR m.category_id = p_event_id)
      AND m.status = 'submitted'::public.match_status
    ORDER BY m.round ASC, m.match_index ASC
    FOR UPDATE
  LOOP
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'game_number', gs.game_number,
          'team1_score', gs.team1_score,
          'team2_score', gs.team2_score
        )
        ORDER BY gs.game_number
      ),
      '[]'::jsonb
    )
    INTO v_scores
    FROM public.game_scores gs
    WHERE gs.match_id = v_match.id;

    IF v_match.winner_id IS NULL
       OR (v_match.winner_id <> v_match.team1_id AND v_match.winner_id <> v_match.team2_id)
       OR jsonb_array_length(v_scores) = 0 THEN
      v_skipped_ids := array_append(v_skipped_ids, v_match.id);
      CONTINUE;
    END IF;

    v_new_version := COALESCE(v_match.version, 1) + 1;

    UPDATE public.matches
    SET
      status = 'completed'::public.match_status,
      is_confirmed = true,
      confirmed_at = now(),
      completed_at = COALESCE(completed_at, now()),
      confirmed_by_user_id = v_uid,
      rejection_reason = NULL,
      version = v_new_version,
      updated_at = now()
    WHERE id = v_match.id;

    INSERT INTO public.match_score_revisions (
      match_id,
      tournament_id,
      version,
      previous_scores,
      new_scores,
      previous_winner_id,
      new_winner_id,
      reason,
      revised_by
    )
    VALUES (
      v_match.id,
      p_tournament_id,
      v_new_version,
      v_scores,
      v_scores,
      v_match.winner_id,
      v_match.winner_id,
      'BTC duyệt hàng loạt để tổng kết BXH',
      v_uid
    );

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
      v_club_id,
      p_tournament_id,
      v_uid,
      'batch_approve_player_draft',
      'match',
      v_match.id,
      jsonb_build_object(
        'category_id', v_match.category_id,
        'version', v_new_version,
        'winner_id', v_match.winner_id,
        'scores', v_scores
      )
    );

    IF v_match.group_id IS NULL THEN
      PERFORM public.advance_knockout_match_progression(v_match.id, false, NULL);
    END IF;

    v_approved_ids := array_append(v_approved_ids, v_match.id);
  END LOOP;

  PERFORM set_config('pickgo.defer_club_top_refresh', 'false', true);
  PERFORM set_config('pickgo.skip_skill_recompute_trigger', 'false', true);

  IF v_club_id IS NOT NULL AND COALESCE(array_length(v_approved_ids, 1), 0) > 0 THEN
    PERFORM public._hidden_skill_refresh_club_top(v_club_id, true);
  END IF;

  RETURN jsonb_build_object(
    'approved_count', COALESCE(array_length(v_approved_ids, 1), 0),
    'approved_match_ids', to_jsonb(v_approved_ids),
    'skipped_match_ids', to_jsonb(v_skipped_ids),
    'tournament_id', p_tournament_id,
    'event_id', p_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.batch_approve_submitted_matches(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.batch_approve_submitted_matches(UUID, UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
