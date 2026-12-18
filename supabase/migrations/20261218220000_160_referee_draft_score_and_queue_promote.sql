-- ============================================================================
-- Migration 160: Referee Quick/Draft Score & Conflict-Safe Court Queue Promotion
-- 100% Additive-Only:
--   1. Add draft_* & queue_priority / promotion_* columns on team_sub_matches and matches
--   2. Add BEFORE UPDATE triggers to auto-clear draft fields on finalize/cancel
--   3. Add court-scoped auth helper _assert_referee_court_access
--   4. Add RPCs: referee_save_draft_score, referee_promote_court_match,
--      referee_set_match_court_status
-- ============================================================================

-- 1. Additive columns & partial indexes
ALTER TABLE public.team_sub_matches
  ADD COLUMN IF NOT EXISTS draft_score_a INTEGER DEFAULT NULL CHECK (draft_score_a IS NULL OR draft_score_a >= 0),
  ADD COLUMN IF NOT EXISTS draft_score_b INTEGER DEFAULT NULL CHECK (draft_score_b IS NULL OR draft_score_b >= 0),
  ADD COLUMN IF NOT EXISTS draft_note TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS draft_updated_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS queue_priority INTEGER DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS promotion_reason TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS promoted_at TIMESTAMPTZ DEFAULT NULL;

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS draft_score_a INTEGER DEFAULT NULL CHECK (draft_score_a IS NULL OR draft_score_a >= 0),
  ADD COLUMN IF NOT EXISTS draft_score_b INTEGER DEFAULT NULL CHECK (draft_score_b IS NULL OR draft_score_b >= 0),
  ADD COLUMN IF NOT EXISTS draft_sets JSONB DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS draft_note TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS draft_updated_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS queue_priority INTEGER DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS promotion_reason TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS promoted_at TIMESTAMPTZ DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_team_sub_matches_court_queue_priority
  ON public.team_sub_matches (court_id, queue_priority)
  WHERE queue_priority IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_matches_court_queue_priority
  ON public.matches (court_id, queue_priority)
  WHERE queue_priority IS NOT NULL;

-- 2. Triggers to clear draft fields automatically when a match is finalized/cancelled
CREATE OR REPLACE FUNCTION public.trg_clear_sub_match_draft_on_finalize()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('confirmed', 'walkover', 'cancelled') THEN
    NEW.draft_score_a := NULL;
    NEW.draft_score_b := NULL;
    NEW.draft_note := NULL;
    NEW.draft_updated_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_team_sub_matches_clear_draft ON public.team_sub_matches;
CREATE TRIGGER trg_team_sub_matches_clear_draft
  BEFORE UPDATE ON public.team_sub_matches
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_clear_sub_match_draft_on_finalize();

CREATE OR REPLACE FUNCTION public.trg_clear_match_draft_on_finalize()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('completed', 'walkover', 'cancelled') OR COALESCE(NEW.is_confirmed, false) = true THEN
    NEW.draft_score_a := NULL;
    NEW.draft_score_b := NULL;
    NEW.draft_sets := NULL;
    NEW.draft_note := NULL;
    NEW.draft_updated_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_matches_clear_draft ON public.matches;
CREATE TRIGGER trg_matches_clear_draft
  BEFORE UPDATE ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_clear_match_draft_on_finalize();

-- 3. Court-scoped auth helper (Organizer/Staff/SuperAdmin OR Active Referee Token+PIN)
CREATE OR REPLACE FUNCTION public._assert_referee_court_access(
  p_tournament_id UUID,
  p_court_id      UUID,
  p_token         TEXT DEFAULT NULL,
  p_pin           TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club_id     UUID;
  v_ref         RECORD;
  v_assigned_ids UUID[] := '{}'::uuid[];
BEGIN
  SELECT club_id INTO v_club_id
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_scorer_or_manager(p_tournament_id)
    OR (v_club_id IS NOT NULL AND (public.is_club_staff(v_club_id) OR public.is_club_admin(v_club_id)))
    OR public.is_platform_admin()
  ) THEN
    RETURN jsonb_build_object(
      'actor_id', auth.uid(),
      'club_id', v_club_id,
      'referee_session_id', NULL,
      'referee_label', NULL,
      'is_staff', true
    );
  END IF;

  IF p_token IS NULL OR p_pin IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT * INTO v_ref
  FROM public.referee_tokens rt
  WHERE rt.tournament_id = p_tournament_id
    AND rt.token = p_token
    AND rt.pin = p_pin
    AND COALESCE(rt.is_active, true) = true
    AND (rt.expires_at IS NULL OR rt.expires_at > now());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT ARRAY(
    SELECT rca.court_id
    FROM public.referee_court_assignments rca
    WHERE rca.referee_session_id = v_ref.id
  ) INTO v_assigned_ids;

  IF COALESCE(array_length(v_assigned_ids, 1), 0) = 0 AND v_ref.court_id IS NOT NULL THEN
    v_assigned_ids := ARRAY[v_ref.court_id];
  END IF;

  IF COALESCE(array_length(v_assigned_ids, 1), 0) > 0 THEN
    IF p_court_id IS NULL OR NOT (p_court_id = ANY(v_assigned_ids)) THEN
      RAISE EXCEPTION 'FORBIDDEN_COURT_MISMATCH';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'actor_id', NULL,
    'club_id', v_club_id,
    'referee_session_id', v_ref.id,
    'referee_label', v_ref.label,
    'is_staff', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public._assert_referee_court_access(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- 4. RPC: referee_save_draft_score
CREATE OR REPLACE FUNCTION public.referee_save_draft_score(
  p_target_type TEXT,
  p_target_id   UUID,
  p_score_a     INTEGER,
  p_score_b     INTEGER,
  p_draft_sets  JSONB DEFAULT NULL,
  p_note        TEXT DEFAULT NULL,
  p_token       TEXT DEFAULT NULL,
  p_pin         TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub         RECORD;
  v_match       RECORD;
  v_auth        JSONB;
  v_clean_note  TEXT := NULLIF(BTRIM(COALESCE(p_note, '')), '');
  v_now         TIMESTAMPTZ := now();
  v_next_status TEXT;
  v_actor_id    UUID;
  v_club_id     UUID;
BEGIN
  IF p_target_type NOT IN ('team_sub_match', 'match') THEN
    RAISE EXCEPTION 'INVALID_TARGET_TYPE';
  END IF;

  IF p_score_a IS NULL OR p_score_b IS NULL OR p_score_a < 0 OR p_score_b < 0 THEN
    RAISE EXCEPTION 'INVALID_DRAFT_SCORE';
  END IF;

  IF p_target_type = 'team_sub_match' THEN
    SELECT * INTO v_sub
    FROM public.team_sub_matches
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
    END IF;

    v_auth := public._assert_referee_court_access(v_sub.tournament_id, v_sub.court_id, p_token, p_pin);

    IF v_sub.status IN ('confirmed', 'walkover', 'cancelled') THEN
      RAISE EXCEPTION 'CANNOT_DRAFT_FINALIZED_MATCH';
    END IF;

    v_next_status := CASE
      WHEN v_sub.status IN ('scheduled', 'calling') THEN 'in_progress'
      ELSE v_sub.status
    END;

    UPDATE public.team_sub_matches
    SET draft_score_a = p_score_a,
        draft_score_b = p_score_b,
        draft_note = v_clean_note,
        draft_updated_at = v_now,
        status = v_next_status,
        updated_at = v_now
    WHERE id = p_target_id;

    UPDATE public.matches
    SET status = CASE
          WHEN status IN ('pending', 'scheduled', 'calling') THEN 'in_progress'::public.match_status
          ELSE status
        END,
        started_at = COALESCE(started_at, v_now),
        updated_at = v_now
    WHERE id = v_sub.parent_match_id;

    v_actor_id := NULLIF(v_auth ->> 'actor_id', '')::uuid;
    v_club_id := COALESCE(NULLIF(v_auth ->> 'club_id', '')::uuid, v_sub.club_id);

    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_club_id,
      v_sub.tournament_id,
      v_actor_id,
      'referee_save_draft_score',
      'team_sub_match',
      p_target_id,
      jsonb_build_object(
        'draft_score_a', p_score_a,
        'draft_score_b', p_score_b,
        'draft_note', v_clean_note,
        'court_id', v_sub.court_id,
        'referee_session_id', v_auth -> 'referee_session_id',
        'referee_label', v_auth -> 'referee_label'
      )
    );

    RETURN jsonb_build_object(
      'target_type', p_target_type,
      'target_id', p_target_id,
      'status', v_next_status,
      'draft_score_a', p_score_a,
      'draft_score_b', p_score_b,
      'draft_note', v_clean_note,
      'draft_updated_at', v_now
    );
  ELSE
    SELECT * INTO v_match
    FROM public.matches
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'MATCH_NOT_FOUND';
    END IF;

    v_auth := public._assert_referee_court_access(v_match.tournament_id, v_match.court_id, p_token, p_pin);

    IF v_match.status IN ('completed', 'walkover', 'cancelled') OR COALESCE(v_match.is_confirmed, false) = true THEN
      RAISE EXCEPTION 'CANNOT_DRAFT_FINALIZED_MATCH';
    END IF;

    v_next_status := CASE
      WHEN v_match.status IN ('pending', 'scheduled', 'calling') THEN 'in_progress'
      ELSE v_match.status::text
    END;

    UPDATE public.matches
    SET draft_score_a = p_score_a,
        draft_score_b = p_score_b,
        draft_sets = COALESCE(
          p_draft_sets,
          jsonb_build_array(jsonb_build_object('game_number', 1, 'team1_score', p_score_a, 'team2_score', p_score_b))
        ),
        draft_note = v_clean_note,
        draft_updated_at = v_now,
        status = v_next_status::public.match_status,
        started_at = COALESCE(started_at, v_now),
        updated_at = v_now
    WHERE id = p_target_id;

    v_actor_id := NULLIF(v_auth ->> 'actor_id', '')::uuid;
    v_club_id := NULLIF(v_auth ->> 'club_id', '')::uuid;

    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_club_id,
      v_match.tournament_id,
      v_actor_id,
      'referee_save_draft_score',
      'match',
      p_target_id,
      jsonb_build_object(
        'draft_score_a', p_score_a,
        'draft_score_b', p_score_b,
        'draft_note', v_clean_note,
        'court_id', v_match.court_id,
        'referee_session_id', v_auth -> 'referee_session_id',
        'referee_label', v_auth -> 'referee_label'
      )
    );

    RETURN jsonb_build_object(
      'target_type', p_target_type,
      'target_id', p_target_id,
      'status', v_next_status,
      'draft_score_a', p_score_a,
      'draft_score_b', p_score_b,
      'draft_note', v_clean_note,
      'draft_updated_at', v_now
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.referee_save_draft_score(TEXT, UUID, INTEGER, INTEGER, JSONB, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.referee_save_draft_score(TEXT, UUID, INTEGER, INTEGER, JSONB, TEXT, TEXT, TEXT) TO anon, authenticated;

-- 5. RPC: referee_promote_court_match
CREATE OR REPLACE FUNCTION public.referee_promote_court_match(
  p_target_type     TEXT,
  p_target_id       UUID,
  p_reason          TEXT DEFAULT NULL,
  p_also_call_court BOOLEAN DEFAULT false,
  p_reset           BOOLEAN DEFAULT false,
  p_token           TEXT DEFAULT NULL,
  p_pin             TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub              RECORD;
  v_parent           RECORD;
  v_match            RECORD;
  v_auth             JSONB;
  v_tournament_id    UUID;
  v_event_id         UUID;
  v_court_id         UUID;
  v_team_a_id        UUID;
  v_team_b_id        UUID;
  v_status           TEXT;
  v_ready            BOOLEAN := false;
  v_clean_reason     TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_reason, '')), ''), 'Đẩy trận lên do sự cố sân');
  v_now              TIMESTAMPTZ := now();
  v_busy_team_id     UUID := NULL;
  v_busy_court_id    UUID := NULL;
  v_busy_team_name   TEXT := NULL;
  v_busy_court_name  TEXT := NULL;
  v_min_prio         INTEGER := 0;
  v_new_prio         INTEGER := -10;
  v_has_live_on_ct   BOOLEAN := false;
  v_final_status     TEXT;
  v_actor_id         UUID;
  v_club_id          UUID;
BEGIN
  IF p_target_type NOT IN ('team_sub_match', 'match') THEN
    RAISE EXCEPTION 'INVALID_TARGET_TYPE';
  END IF;

  IF p_target_type = 'team_sub_match' THEN
    SELECT * INTO v_sub
    FROM public.team_sub_matches
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
    END IF;

    SELECT * INTO v_parent
    FROM public.matches
    WHERE id = v_sub.parent_match_id;

    v_tournament_id := v_sub.tournament_id;
    v_event_id := v_sub.event_id;
    v_court_id := COALESCE(v_sub.court_id, v_parent.court_id);
    v_team_a_id := v_parent.team1_id;
    v_team_b_id := v_parent.team2_id;
    v_status := v_sub.status;
    v_ready := (v_team_a_id IS NOT NULL AND v_team_b_id IS NOT NULL);
  ELSE
    SELECT * INTO v_match
    FROM public.matches
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'MATCH_NOT_FOUND';
    END IF;

    v_tournament_id := v_match.tournament_id;
    v_event_id := v_match.category_id;
    v_court_id := v_match.court_id;
    v_team_a_id := v_match.team1_id;
    v_team_b_id := v_match.team2_id;
    v_status := v_match.status::text;
    v_ready := (
      (v_team_a_id IS NOT NULL AND v_team_b_id IS NOT NULL)
      OR (
        COALESCE(array_length(v_match.team_a_player_ids, 1), 0) > 0
        AND COALESCE(array_length(v_match.team_b_player_ids, 1), 0) > 0
      )
    );
  END IF;

  v_auth := public._assert_referee_court_access(v_tournament_id, v_court_id, p_token, p_pin);
  v_actor_id := NULLIF(v_auth ->> 'actor_id', '')::uuid;
  v_club_id := NULLIF(v_auth ->> 'club_id', '')::uuid;

  IF v_status IN ('confirmed', 'completed', 'walkover', 'cancelled', 'in_progress') THEN
    RAISE EXCEPTION 'MATCH_NOT_ELIGIBLE_FOR_PROMOTION';
  END IF;

  IF NOT v_ready THEN
    RAISE EXCEPTION 'MATCH_TEAMS_NOT_READY';
  END IF;

  IF COALESCE(p_reset, false) THEN
    IF p_target_type = 'team_sub_match' THEN
      v_final_status := CASE WHEN v_status = 'calling' THEN 'scheduled' ELSE v_status END;
      UPDATE public.team_sub_matches
      SET queue_priority = NULL,
          promotion_reason = NULL,
          promoted_at = NULL,
          status = v_final_status,
          calling_started_at = CASE WHEN v_status = 'calling' THEN NULL ELSE calling_started_at END,
          updated_at = v_now
      WHERE id = p_target_id;
    ELSE
      v_final_status := CASE WHEN v_status = 'calling' THEN 'scheduled' ELSE v_status END;
      UPDATE public.matches
      SET queue_priority = NULL,
          promotion_reason = NULL,
          promoted_at = NULL,
          status = v_final_status::public.match_status,
          updated_at = v_now
      WHERE id = p_target_id;
    END IF;

    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_club_id,
      v_tournament_id,
      v_actor_id,
      'referee_reset_match_queue',
      p_target_type,
      p_target_id,
      jsonb_build_object(
        'reason', NULLIF(BTRIM(COALESCE(p_reason, '')), ''),
        'court_id', v_court_id,
        'referee_session_id', v_auth -> 'referee_session_id',
        'referee_label', v_auth -> 'referee_label'
      )
    );

    RETURN jsonb_build_object(
      'target_type', p_target_type,
      'target_id', p_target_id,
      'reset', true,
      'status', v_final_status,
      'queue_priority', NULL
    );
  END IF;

  -- Cross-court conflict check (TEAM_BUSY_ON_ANOTHER_COURT)
  IF v_team_a_id IS NOT NULL OR v_team_b_id IS NOT NULL THEN
    -- Check team_sub_matches in the same event on another court
    SELECT
      CASE
        WHEN pm.team1_id IN (v_team_a_id, v_team_b_id) THEN pm.team1_id
        ELSE pm.team2_id
      END,
      COALESCE(sm.court_id, pm.court_id)
    INTO v_busy_team_id, v_busy_court_id
    FROM public.team_sub_matches sm
    JOIN public.matches pm ON pm.id = sm.parent_match_id
    WHERE sm.event_id = v_event_id
      AND sm.id <> p_target_id
      AND sm.status IN ('in_progress', 'calling')
      AND COALESCE(sm.court_id, pm.court_id) IS NOT NULL
      AND COALESCE(sm.court_id, pm.court_id) IS DISTINCT FROM v_court_id
      AND (
        pm.team1_id IN (v_team_a_id, v_team_b_id)
        OR pm.team2_id IN (v_team_a_id, v_team_b_id)
      )
    LIMIT 1;

    -- Also check regular matches (non-parent or direct matches) in the same category on another court
    IF v_busy_team_id IS NULL THEN
      SELECT
        CASE
          WHEN m.team1_id IN (v_team_a_id, v_team_b_id) THEN m.team1_id
          ELSE m.team2_id
        END,
        m.court_id
      INTO v_busy_team_id, v_busy_court_id
      FROM public.matches m
      WHERE m.category_id = v_event_id
        AND m.id <> p_target_id
        AND (p_target_type <> 'team_sub_match' OR m.id <> v_sub.parent_match_id)
        AND m.status IN ('in_progress', 'calling')
        AND m.court_id IS NOT NULL
        AND m.court_id IS DISTINCT FROM v_court_id
        AND NOT EXISTS (SELECT 1 FROM public.team_sub_matches child WHERE child.parent_match_id = m.id)
        AND (
          m.team1_id IN (v_team_a_id, v_team_b_id)
          OR m.team2_id IN (v_team_a_id, v_team_b_id)
        )
      LIMIT 1;
    END IF;

    IF v_busy_team_id IS NOT NULL THEN
      SELECT COALESCE(name, 'Đội thi đấu') INTO v_busy_team_name
      FROM public.teams WHERE id = v_busy_team_id;
      SELECT COALESCE(name, 'Sân khác') INTO v_busy_court_name
      FROM public.courts WHERE id = v_busy_court_id;

      RAISE EXCEPTION 'TEAM_BUSY_ON_ANOTHER_COURT:%:%',
        COALESCE(v_busy_team_name, 'Đội thi đấu'),
        COALESCE(v_busy_court_name, 'Sân khác');
    END IF;
  END IF;

  -- Compute priority so promoted match surfaces at the very top of upcoming queue on this court
  IF p_target_type = 'team_sub_match' THEN
    SELECT COALESCE(MIN(sm.queue_priority), 0)
    INTO v_min_prio
    FROM public.team_sub_matches sm
    WHERE sm.tournament_id = v_tournament_id
      AND sm.court_id = v_court_id
      AND sm.status NOT IN ('confirmed', 'walkover', 'cancelled');
  ELSE
    SELECT COALESCE(MIN(m.queue_priority), 0)
    INTO v_min_prio
    FROM public.matches m
    WHERE m.tournament_id = v_tournament_id
      AND m.court_id = v_court_id
      AND m.status NOT IN ('completed', 'walkover', 'cancelled');
  END IF;

  v_new_prio := LEAST(COALESCE(v_min_prio, 0), 0) - 10;

  SELECT (
    EXISTS (
      SELECT 1 FROM public.team_sub_matches sm
      WHERE sm.tournament_id = v_tournament_id
        AND sm.court_id = v_court_id
        AND sm.status = 'in_progress'
    )
    OR EXISTS (
      SELECT 1 FROM public.matches m
      WHERE m.tournament_id = v_tournament_id
        AND m.court_id = v_court_id
        AND m.status = 'in_progress'
        AND NOT EXISTS (SELECT 1 FROM public.team_sub_matches child WHERE child.parent_match_id = m.id)
    )
  ) INTO v_has_live_on_ct;

  v_final_status := v_status;
  IF COALESCE(p_also_call_court, false) AND NOT v_has_live_on_ct THEN
    v_final_status := 'calling';
  END IF;

  IF p_target_type = 'team_sub_match' THEN
    IF v_final_status = 'calling' THEN
      UPDATE public.team_sub_matches
      SET status = 'scheduled',
          calling_started_at = NULL,
          updated_at = v_now
      WHERE tournament_id = v_tournament_id
        AND court_id = v_court_id
        AND id <> p_target_id
        AND status = 'calling';
    END IF;

    UPDATE public.team_sub_matches
    SET queue_priority = v_new_prio,
        promotion_reason = v_clean_reason,
        promoted_at = v_now,
        status = v_final_status,
        calling_started_at = CASE WHEN v_final_status = 'calling' THEN v_now ELSE calling_started_at END,
        updated_at = v_now
    WHERE id = p_target_id;
  ELSE
    IF v_final_status = 'calling' THEN
      UPDATE public.matches
      SET status = 'scheduled'::public.match_status,
          updated_at = v_now
      WHERE tournament_id = v_tournament_id
        AND court_id = v_court_id
        AND id <> p_target_id
        AND status = 'calling';
    END IF;

    UPDATE public.matches
    SET queue_priority = v_new_prio,
        promotion_reason = v_clean_reason,
        promoted_at = v_now,
        status = v_final_status::public.match_status,
        updated_at = v_now
    WHERE id = p_target_id;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_club_id,
    v_tournament_id,
    v_actor_id,
    'referee_promote_match',
    p_target_type,
    p_target_id,
    jsonb_build_object(
      'reason', v_clean_reason,
      'queue_priority', v_new_prio,
      'also_call_court', COALESCE(p_also_call_court, false),
      'status', v_final_status,
      'court_id', v_court_id,
      'referee_session_id', v_auth -> 'referee_session_id',
      'referee_label', v_auth -> 'referee_label'
    )
  );

  RETURN jsonb_build_object(
    'target_type', p_target_type,
    'target_id', p_target_id,
    'queue_priority', v_new_prio,
    'promotion_reason', v_clean_reason,
    'promoted_at', v_now,
    'status', v_final_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.referee_promote_court_match(TEXT, UUID, TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.referee_promote_court_match(TEXT, UUID, TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT) TO anon, authenticated;

-- 6. RPC: referee_set_match_court_status (for Call Court / Start Match buttons)
CREATE OR REPLACE FUNCTION public.referee_set_match_court_status(
  p_target_type TEXT,
  p_target_id   UUID,
  p_next_status TEXT,
  p_token       TEXT DEFAULT NULL,
  p_pin         TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub   RECORD;
  v_match RECORD;
  v_auth  JSONB;
  v_now   TIMESTAMPTZ := now();
BEGIN
  IF p_target_type NOT IN ('team_sub_match', 'match') THEN
    RAISE EXCEPTION 'INVALID_TARGET_TYPE';
  END IF;

  IF p_next_status NOT IN ('calling', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_COURT_STATUS';
  END IF;

  IF p_target_type = 'team_sub_match' THEN
    SELECT * INTO v_sub
    FROM public.team_sub_matches
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
    END IF;

    v_auth := public._assert_referee_court_access(v_sub.tournament_id, v_sub.court_id, p_token, p_pin);

    IF v_sub.status IN ('confirmed', 'walkover', 'cancelled') THEN
      RAISE EXCEPTION 'SUB_MATCH_ALREADY_FINALIZED';
    END IF;

    UPDATE public.team_sub_matches
    SET status = p_next_status,
        calling_started_at = CASE WHEN p_next_status = 'calling' THEN v_now ELSE calling_started_at END,
        updated_at = v_now
    WHERE id = p_target_id;

    UPDATE public.matches
    SET status = CASE
          WHEN status IN ('pending', 'scheduled', 'calling') THEN 'in_progress'::public.match_status
          ELSE status
        END,
        started_at = COALESCE(started_at, v_now),
        updated_at = v_now
    WHERE id = v_sub.parent_match_id;
  ELSE
    SELECT * INTO v_match
    FROM public.matches
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'MATCH_NOT_FOUND';
    END IF;

    v_auth := public._assert_referee_court_access(v_match.tournament_id, v_match.court_id, p_token, p_pin);

    IF v_match.status IN ('completed', 'walkover', 'cancelled') OR COALESCE(v_match.is_confirmed, false) = true THEN
      RAISE EXCEPTION 'MATCH_ALREADY_FINALIZED';
    END IF;

    UPDATE public.matches
    SET status = p_next_status::public.match_status,
        started_at = CASE WHEN p_next_status = 'in_progress' THEN COALESCE(started_at, v_now) ELSE started_at END,
        updated_at = v_now
    WHERE id = p_target_id;
  END IF;

  RETURN jsonb_build_object(
    'target_type', p_target_type,
    'target_id', p_target_id,
    'status', p_next_status,
    'updated_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.referee_set_match_court_status(TEXT, UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.referee_set_match_court_status(TEXT, UUID, TEXT, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
