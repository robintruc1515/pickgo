-- ============================================================================
-- Migration 021: Canonical Outbox Hooks & Rank Worker RPC (Phase 2)
-- ============================================================================
-- Hooks submit_match_score, finalize_tournament_honors, and club_activity_rsvps
-- atomically into rank_event_outbox + match_score_revisions.
-- ============================================================================

-- 1. Helper: resolve rank level (1..50) from rank_definitions
CREATE OR REPLACE FUNCTION public.resolve_rank_level(p_branch TEXT, p_total_xp INT)
RETURNS INT
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    (
      SELECT MAX(level_number)
      FROM public.rank_definitions
      WHERE config_version = 1
        AND branch = p_branch
        AND min_xp <= GREATEST(0, p_total_xp)
    ),
    1
  );
$$;

-- 2. Helper: award Rank XP idempotently to both Career & Active Season
CREATE OR REPLACE FUNCTION public.apply_rank_xp_delta(
  p_profile_id      UUID,
  p_club_id         UUID,
  p_branch          TEXT,
  p_xp_delta        INT,
  p_event_id        UUID,
  p_idempotency_key TEXT,
  p_metadata        JSONB DEFAULT '{}'::jsonb
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_season_id UUID;
  v_inserted  UUID;
  v_total     INT;
BEGIN
  IF p_profile_id IS NULL OR p_xp_delta = 0 THEN
    RETURN;
  END IF;

  SELECT id INTO v_season_id
  FROM public.rank_seasons
  WHERE status = 'active'
  ORDER BY start_at DESC
  LIMIT 1;

  INSERT INTO public.rank_xp_ledger (
    profile_id, club_id, season_id, branch, xp_delta, event_id, idempotency_key, metadata
  )
  VALUES (
    p_profile_id, p_club_id, v_season_id, p_branch, p_xp_delta, p_event_id, p_idempotency_key, COALESCE(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (profile_id, branch, idempotency_key) DO NOTHING
  RETURNING id INTO v_inserted;

  IF v_inserted IS NULL THEN
    RETURN;
  END IF;

  -- Career Rank (club_id NULL, season_id NULL)
  INSERT INTO public.member_ranks (profile_id, club_id, season_id, scope, branch, total_xp, current_level, updated_at)
  VALUES (
    p_profile_id, NULL, NULL, 'career', p_branch,
    GREATEST(0, p_xp_delta),
    public.resolve_rank_level(p_branch, GREATEST(0, p_xp_delta)),
    now()
  )
  ON CONFLICT (
    profile_id,
    COALESCE(club_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(season_id, '00000000-0000-0000-0000-000000000000'::uuid),
    scope,
    branch
  ) DO UPDATE SET
    total_xp = GREATEST(0, public.member_ranks.total_xp + p_xp_delta),
    current_level = public.resolve_rank_level(p_branch, GREATEST(0, public.member_ranks.total_xp + p_xp_delta)),
    updated_at = now();

  -- Active Season Rank (if active season exists)
  IF v_season_id IS NOT NULL THEN
    INSERT INTO public.member_ranks (profile_id, club_id, season_id, scope, branch, total_xp, current_level, updated_at)
    VALUES (
      p_profile_id, p_club_id, v_season_id, 'season', p_branch,
      GREATEST(0, p_xp_delta),
      public.resolve_rank_level(p_branch, GREATEST(0, p_xp_delta)),
      now()
    )
    ON CONFLICT (
      profile_id,
      COALESCE(club_id, '00000000-0000-0000-0000-000000000000'::uuid),
      COALESCE(season_id, '00000000-0000-0000-0000-000000000000'::uuid),
      scope,
      branch
    ) DO UPDATE SET
      total_xp = GREATEST(0, public.member_ranks.total_xp + p_xp_delta),
      current_level = public.resolve_rank_level(p_branch, GREATEST(0, public.member_ranks.total_xp + p_xp_delta)),
      updated_at = now();
  END IF;
END;
$$;

-- 3. Update submit_match_score: record match_score_revisions & emit match.verified / match.corrected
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

  IF auth.uid() IS NOT NULL AND (public.is_club_staff(v_club_id) OR public.is_club_admin(v_club_id)) THEN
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
    RAISE EXCEPTION 'UNAUTHORIZED_SCORE_SUBMIT';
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

  IF p_winner_id IS NOT NULL THEN
    IF p_winner_id = v_match.team1_id THEN
      v_loser_id := v_match.team2_id;
    ELSE
      v_loser_id := v_match.team1_id;
    END IF;
  END IF;

  v_new_version := v_match.version + 1;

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
      'edit_confirmed_score', 'match', p_match_id,
      jsonb_build_object('reason', trim(p_reason), 'new_version', v_new_version)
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
$$;

-- 4. Attendance Verified Outbox Trigger (club_activity_rsvps -> rank_event_outbox)
CREATE OR REPLACE FUNCTION public.trg_fn_outbox_attendance_verified()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club_id UUID;
BEGIN
  IF NEW.status = 'going' AND NEW.user_id IS NOT NULL THEN
    SELECT club_id INTO v_club_id FROM public.club_activities WHERE id = NEW.activity_id;
    IF v_club_id IS NOT NULL THEN
      INSERT INTO public.rank_event_outbox (
        event_type, aggregate_type, aggregate_id, club_id, payload, idempotency_key
      ) VALUES (
        'attendance.verified',
        'club_activity',
        NEW.activity_id,
        v_club_id,
        jsonb_build_object('activity_id', NEW.activity_id, 'user_id', NEW.user_id, 'player_id', NEW.player_id),
        'rsvp:' || NEW.activity_id::text || ':' || NEW.player_id::text
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_outbox_attendance_verified ON public.club_activity_rsvps;
CREATE TRIGGER trg_outbox_attendance_verified
  AFTER INSERT OR UPDATE ON public.club_activity_rsvps
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_outbox_attendance_verified();

-- 5. Outbox Batch Worker RPC (idempotent per subscriber)
CREATE OR REPLACE FUNCTION public.process_rank_outbox_batch(p_limit INT DEFAULT 25)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_evt       RECORD;
  v_processed INT := 0;
  v_pid       UUID;
  v_winner_id UUID;
  v_loser_id  UUID;
BEGIN
  FOR v_evt IN
    SELECT *
    FROM public.rank_event_outbox
    WHERE status IN ('pending', 'failed')
    ORDER BY created_at ASC
    LIMIT GREATEST(1, LEAST(p_limit, 100))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.rank_event_outbox SET status = 'processing' WHERE id = v_evt.id;

    BEGIN
      IF v_evt.event_type = 'attendance.verified' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.rank_processed_events
          WHERE event_id = v_evt.id AND subscriber_name = 'rank_xp_updater'
        ) THEN
          PERFORM public.apply_rank_xp_delta(
            (v_evt.payload ->> 'user_id')::uuid,
            v_evt.club_id,
            'activity',
            15,
            v_evt.id,
            v_evt.idempotency_key,
            v_evt.payload
          );
          INSERT INTO public.rank_processed_events (event_id, subscriber_name)
          VALUES (v_evt.id, 'rank_xp_updater') ON CONFLICT DO NOTHING;
        END IF;

      ELSIF v_evt.event_type = 'match.verified' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.rank_processed_events
          WHERE event_id = v_evt.id AND subscriber_name = 'rank_xp_updater'
        ) THEN
          v_winner_id := NULLIF(v_evt.payload ->> 'winner_id', '')::uuid;
          v_loser_id := NULLIF(v_evt.payload ->> 'loser_id', '')::uuid;

          IF v_winner_id IS NOT NULL THEN
            FOR v_pid IN
              SELECT DISTINCT p.profile_id
              FROM public.team_roster tr
              JOIN public.players p ON p.id = tr.player_id
              WHERE tr.team_id = v_winner_id AND tr.is_active = true AND p.profile_id IS NOT NULL
            LOOP
              PERFORM public.apply_rank_xp_delta(
                v_pid, v_evt.club_id, 'competitive', 20, v_evt.id,
                v_evt.idempotency_key || ':win:' || v_pid::text, v_evt.payload
              );
            END LOOP;
          END IF;

          IF v_loser_id IS NOT NULL THEN
            FOR v_pid IN
              SELECT DISTINCT p.profile_id
              FROM public.team_roster tr
              JOIN public.players p ON p.id = tr.player_id
              WHERE tr.team_id = v_loser_id AND tr.is_active = true AND p.profile_id IS NOT NULL
            LOOP
              PERFORM public.apply_rank_xp_delta(
                v_pid, v_evt.club_id, 'competitive', 10, v_evt.id,
                v_evt.idempotency_key || ':play:' || v_pid::text, v_evt.payload
              );
            END LOOP;
          END IF;

          INSERT INTO public.rank_processed_events (event_id, subscriber_name)
          VALUES (v_evt.id, 'rank_xp_updater') ON CONFLICT DO NOTHING;
        END IF;
      END IF;

      UPDATE public.rank_event_outbox
      SET status = 'processed', processed_at = now(), last_error = NULL
      WHERE id = v_evt.id;
      v_processed := v_processed + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.rank_event_outbox
      SET status = 'failed', retry_count = retry_count + 1, last_error = SQLERRM
      WHERE id = v_evt.id;
    END;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'processed_count', v_processed);
END;
$$;

GRANT EXECUTE ON FUNCTION public.process_rank_outbox_batch(INT) TO authenticated;
