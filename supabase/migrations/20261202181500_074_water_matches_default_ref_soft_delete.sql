-- Migration 074: Water Matches Default Creator as Referee + Soft Delete + Audit Log
-- 100% additive-only on tables; updates RLS and create_water_match + adds delete_water_match.

-- 1. Soft-delete columns & active index on public.water_matches
ALTER TABLE public.water_matches
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_water_matches_club_active
  ON public.water_matches(club_id, played_at DESC)
  WHERE deleted_at IS NULL;

-- 2. Filter soft-deleted matches out of member SELECT policy
DROP POLICY IF EXISTS water_matches_select_member ON public.water_matches;
CREATE POLICY water_matches_select_member
  ON public.water_matches
  FOR SELECT
  TO authenticated
  USING (deleted_at IS NULL AND public.is_club_member(club_id));

DROP POLICY IF EXISTS water_matches_staff_all ON public.water_matches;
CREATE POLICY water_matches_staff_all
  ON public.water_matches
  FOR ALL
  TO authenticated
  USING (deleted_at IS NULL AND public.is_club_staff(club_id))
  WITH CHECK (public.is_club_staff(club_id));

-- 3. Update create_water_match with p_use_creator_as_referee BOOLEAN DEFAULT true
DROP FUNCTION IF EXISTS public.create_water_match(
  UUID, UUID[], UUID[], UUID, UUID, UUID, TEXT, TEXT, JSONB, JSONB, JSONB, BOOLEAN, TEXT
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
  p_note TEXT DEFAULT NULL,
  p_use_creator_as_referee BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_effective_ref_id UUID := p_referee_player_id;
  v_creator_pid UUID;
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

  -- Default creator as referee if not explicitly provided and not playing in Team A/B
  IF v_effective_ref_id IS NULL AND COALESCE(p_use_creator_as_referee, true) THEN
    SELECT id INTO v_creator_pid
    FROM public.players
    WHERE club_id = p_club_id AND profile_id = v_uid
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_creator_pid IS NOT NULL
       AND NOT (v_creator_pid = ANY(p_team_a_player_ids))
       AND NOT (v_creator_pid = ANY(p_team_b_player_ids)) THEN
      v_effective_ref_id := v_creator_pid;
    END IF;
  END IF;

  v_all_player_ids := p_team_a_player_ids || p_team_b_player_ids;
  IF v_effective_ref_id IS NOT NULL THEN
    v_all_player_ids := array_append(v_all_player_ids, v_effective_ref_id);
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
    WHERE id = p_parent_match_id AND club_id = p_club_id AND deleted_at IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
    END IF;

    v_session_id := v_parent.session_id;
    SELECT COALESCE(MAX(session_game_number), 0) + 1
    INTO v_game_number
    FROM public.water_matches
    WHERE session_id = v_session_id AND deleted_at IS NULL;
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
  v_drink_count := (CASE WHEN v_pays_for ? 'winner' THEN v_expected_team_size ELSE 0 END)
                 + (CASE WHEN v_effective_ref_id IS NOT NULL AND v_pays_for ? 'referee' THEN 1 ELSE 0 END);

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

    IF v_effective_ref_id IS NOT NULL OR public.is_club_staff(p_club_id) THEN
      v_status := 'completed';
      v_confirmed_by := v_uid;
      v_confirmed_at := now();
      v_submitted_by_side := CASE WHEN v_effective_ref_id IS NOT NULL THEN 'referee' ELSE NULL END;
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

  IF v_effective_ref_id IS NOT NULL THEN
    INSERT INTO public.water_match_participants (water_match_id, player_id, role)
    VALUES (v_match_id, v_effective_ref_id, 'referee');
  END IF;

  INSERT INTO public.audit_logs (
    club_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    p_club_id, v_uid, 'create_water_match', 'water_match', v_match_id,
    jsonb_build_object(
      'format', p_match_format,
      'referee_player_id', v_effective_ref_id,
      'drink_count', v_drink_count,
      'status', v_status
    )
  );

  RETURN jsonb_build_object(
    'id', v_match_id,
    'session_id', v_session_id,
    'session_game_number', v_game_number,
    'status', v_status,
    'winner_side', v_winner_side,
    'referee_player_id', v_effective_ref_id,
    'drink_count', v_drink_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_water_match(
  UUID, UUID[], UUID[], UUID, UUID, UUID, TEXT, TEXT, JSONB, JSONB, JSONB, BOOLEAN, TEXT, BOOLEAN
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_water_match(
  UUID, UUID[], UUID[], UUID, UUID, UUID, TEXT, TEXT, JSONB, JSONB, JSONB, BOOLEAN, TEXT, BOOLEAN
) TO authenticated;

-- 4. Soft-delete RPC for Referee, Creator, or Club Staff + Audit Log
CREATE OR REPLACE FUNCTION public.delete_water_match(
  p_match_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_is_ref BOOLEAN := false;
  v_clean_reason TEXT := NULLIF(TRIM(p_reason), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_match
  FROM public.water_matches
  WHERE id = p_match_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_FOUND';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.water_match_participants wmp
    JOIN public.players p ON p.id = wmp.player_id
    WHERE wmp.water_match_id = p_match_id
      AND wmp.role = 'referee'
      AND p.profile_id = v_uid
  ) INTO v_is_ref;

  IF NOT public.is_club_staff(v_match.club_id)
     AND NOT v_is_ref
     AND v_match.created_by IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Chỉ Trọng tài hoặc Ban điều hành CLB mới có quyền xóa kèo này';
  END IF;

  UPDATE public.water_matches
  SET deleted_at = now(),
      deleted_by = v_uid,
      delete_reason = v_clean_reason
  WHERE id = p_match_id;

  INSERT INTO public.audit_logs (
    club_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_match.club_id,
    v_uid,
    'water_match_deleted',
    'water_match',
    p_match_id,
    jsonb_build_object(
      'reason', v_clean_reason,
      'previous_status', v_match.status,
      'is_referee', v_is_ref
    )
  );

  RETURN jsonb_build_object('deleted', true, 'id', p_match_id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_water_match(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_water_match(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
