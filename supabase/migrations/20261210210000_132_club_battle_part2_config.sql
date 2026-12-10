-- ============================================================================
-- Migration 132: Flexible Part 2 Team Battle (Rally Relay) Config & Shared Draw
-- ============================================================================
-- 100% additive-only:
--   - Adds RPC `public.update_club_battle_part2_config(p_event_id, p_part2_config)`
--     for editing `turn_rule`, `points_per_turn`, `target_score`, `bonus_points`,
--     and `tiebreak_on_draw` before the Team Battle sub-match starts (0-0).
--   - Updates `public.submit_club_battle_score` to read `tiebreak_on_draw`
--     (including `'shared_draw'`) alongside legacy `tiebreak_18_18`.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. RPC: update_club_battle_part2_config
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_club_battle_part2_config(
  p_event_id     UUID,
  p_part2_config JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid          UUID := (SELECT auth.uid());
  v_cat          RECORD;
  v_cfg          JSONB;
  v_old_p2       JSONB;
  v_in_p2        JSONB := COALESCE(p_part2_config, '{}'::jsonb);
  v_tb           RECORD;
  v_turn_rule    TEXT;
  v_pts_per_turn INTEGER;
  v_target_score INTEGER;
  v_bonus_pts    INTEGER;
  v_tiebreak     TEXT;
  v_rotation     JSONB;
  v_next_p2      JSONB;
  v_next_cfg     JSONB;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('club-battle-cfg-' || p_event_id::text));

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_uid IS NULL OR NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  IF COALESCE(v_cfg ->> 'format_preset', '') <> 'club_vs_club_battle' THEN
    RAISE EXCEPTION 'NOT_CLUB_BATTLE_EVENT';
  END IF;

  -- Lock edits once TEAM_BATTLE_75 has already started (> 0 points or non-scheduled status)
  SELECT * INTO v_tb
  FROM public.team_sub_matches
  WHERE event_id = p_event_id
    AND sub_code = 'TEAM_BATTLE_75'
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF COALESCE(v_tb.score_a, 0) > 0
       OR COALESCE(v_tb.score_b, 0) > 0
       OR v_tb.status NOT IN ('scheduled', 'calling') THEN
      RAISE EXCEPTION 'TEAM_BATTLE_ALREADY_STARTED';
    END IF;
  END IF;

  v_old_p2 := COALESCE(v_cfg -> 'part2_team_battle', '{}'::jsonb);

  v_turn_rule := CASE
    WHEN COALESCE(v_in_p2 ->> 'turn_rule', v_old_p2 ->> 'turn_rule', 'fixed_milestone') = 'delta_per_turn'
      THEN 'delta_per_turn'
    ELSE 'fixed_milestone'
  END;

  v_pts_per_turn := LEAST(25, GREATEST(1, COALESCE(
    NULLIF(v_in_p2 ->> 'points_per_turn', '')::integer,
    NULLIF(v_old_p2 ->> 'points_per_turn', '')::integer,
    5
  )));

  v_target_score := LEAST(100, GREATEST(20, COALESCE(
    NULLIF(v_in_p2 ->> 'target_score', '')::integer,
    NULLIF(v_old_p2 ->> 'target_score', '')::integer,
    75
  )));

  v_bonus_pts := LEAST(20, GREATEST(1, COALESCE(
    NULLIF(v_in_p2 ->> 'bonus_points', '')::integer,
    NULLIF(v_old_p2 ->> 'bonus_points', '')::integer,
    5
  )));

  v_tiebreak := COALESCE(
    NULLIF(v_in_p2 ->> 'tiebreak_on_draw', ''),
    NULLIF(v_old_p2 ->> 'tiebreak_on_draw', ''),
    NULLIF(v_cfg ->> 'tiebreak_18_18', ''),
    'part1_point_diff'
  );
  IF v_tiebreak NOT IN ('part1_point_diff', 'extra_rally_11', 'shared_draw') THEN
    v_tiebreak := 'part1_point_diff';
  END IF;

  v_rotation := CASE
    WHEN jsonb_typeof(v_in_p2 -> 'rotation') = 'array' AND jsonb_array_length(v_in_p2 -> 'rotation') > 0
      THEN v_in_p2 -> 'rotation'
    WHEN jsonb_typeof(v_old_p2 -> 'rotation') = 'array' AND jsonb_array_length(v_old_p2 -> 'rotation') > 0
      THEN v_old_p2 -> 'rotation'
    ELSE '["MD","XD1","XD2","WD","MS","WS"]'::jsonb
  END;

  v_next_p2 := jsonb_build_object(
    'turn_rule', v_turn_rule,
    'points_per_turn', v_pts_per_turn,
    'target_score', v_target_score,
    'bonus_points', v_bonus_pts,
    'scoring_mode', 'rally',
    'rotation', v_rotation,
    'tiebreak_on_draw', v_tiebreak
  );

  v_next_cfg := v_cfg || jsonb_build_object(
    'part2_team_battle', v_next_p2,
    'tiebreak_18_18', v_tiebreak
  );

  UPDATE public.categories
  SET club_battle_config = v_next_cfg
  WHERE id = p_event_id;

  IF v_tb.id IS NOT NULL THEN
    UPDATE public.team_sub_matches
    SET sub_label = format('🔥 Team Battle Rally %s điểm (+%sđ)', v_target_score, v_bonus_pts),
        updated_at = now()
    WHERE id = v_tb.id;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'update_club_battle_part2_config',
    'event',
    p_event_id,
    jsonb_build_object(
      'turn_rule', v_turn_rule,
      'points_per_turn', v_pts_per_turn,
      'target_score', v_target_score,
      'bonus_points', v_bonus_pts,
      'tiebreak_on_draw', v_tiebreak
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'event_id', p_event_id,
    'club_battle_config', v_next_cfg
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_club_battle_part2_config(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_club_battle_part2_config(UUID, JSONB) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Update submit_club_battle_score to support tiebreak_on_draw = 'shared_draw'
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_club_battle_score(
  p_sub_match_id         UUID,
  p_score_a              INTEGER,
  p_score_b              INTEGER,
  p_expected_version     INTEGER DEFAULT NULL,
  p_live_state           JSONB DEFAULT NULL,
  p_is_walkover          BOOLEAN DEFAULT false,
  p_reason               TEXT DEFAULT NULL,
  p_referee_token        TEXT DEFAULT NULL,
  p_referee_pin          TEXT DEFAULT NULL,
  p_walkover_winner_side TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_parent RECORD;
  v_cat RECORD;
  v_cfg JSONB;
  v_ref RECORD;
  v_authorized BOOLEAN := false;
  v_target_score INTEGER := 11;
  v_win_by_two BOOLEAN := false;
  v_bonus_pts INTEGER := 5;
  v_hi INTEGER;
  v_lo INTEGER;
  v_winner_side TEXT;
  v_eff_score_a INTEGER;
  v_eff_score_b INTEGER;
  v_new_version INTEGER;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_was_finalized BOOLEAN := false;
  v_p1_total INTEGER := 0;
  v_p1_done INTEGER := 0;
  v_p1_wins_a INTEGER := 0;
  v_p1_wins_b INTEGER := 0;
  v_p1_diff_a INTEGER := 0;
  v_tb RECORD;
  v_tb_done BOOLEAN := false;
  v_tb_bonus_a INTEGER := 0;
  v_tb_bonus_b INTEGER := 0;
  v_extra RECORD;
  v_has_extra BOOLEAN := false;
  v_total_a INTEGER := 0;
  v_total_b INTEGER := 0;
  v_all_done BOOLEAN := false;
  v_parent_done BOOLEAN := false;
  v_parent_winner_id UUID := NULL;
  v_parent_loser_id UUID := NULL;
  v_resolution_note TEXT := NULL;
  v_tiebreak_mode TEXT := 'part1_point_diff';
BEGIN
  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = v_sub.parent_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_sub.event_id;

  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_platform_admin()
  ) THEN
    v_authorized := true;
  ELSIF p_referee_token IS NOT NULL AND p_referee_pin IS NOT NULL THEN
    SELECT * INTO v_ref
    FROM public.referee_tokens rt
    WHERE rt.tournament_id = v_sub.tournament_id
      AND rt.token = p_referee_token
      AND rt.pin = p_referee_pin
      AND COALESCE(rt.is_active, true) = true
      AND (rt.expires_at IS NULL OR rt.expires_at > now());

    IF FOUND THEN
      IF v_ref.court_id IS NOT NULL AND v_sub.court_id IS NOT NULL AND v_sub.court_id IS DISTINCT FROM v_ref.court_id THEN
        RAISE EXCEPTION 'FORBIDDEN_WRONG_COURT';
      END IF;
      v_authorized := true;
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF p_expected_version IS NOT NULL AND COALESCE(v_sub.version, 1) <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  v_was_finalized := v_sub.status IN ('confirmed', 'walkover');
  IF v_was_finalized AND v_clean_reason IS NULL AND p_expected_version IS NOT NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  v_bonus_pts := COALESCE((v_cfg #>> '{part2_team_battle,bonus_points}')::int, 5);
  v_tiebreak_mode := COALESCE(
    NULLIF(v_cfg #>> '{part2_team_battle,tiebreak_on_draw}', ''),
    NULLIF(v_cfg ->> 'tiebreak_18_18', ''),
    'part1_point_diff'
  );

  IF v_sub.sub_code = 'TEAM_BATTLE_75' THEN
    v_target_score := COALESCE((v_cfg #>> '{part2_team_battle,target_score}')::int, 75);
    v_win_by_two := false;
  ELSIF v_sub.sub_code = 'EXTRA_RALLY_11' THEN
    v_target_score := 11;
    v_win_by_two := false;
  ELSE
    v_target_score := COALESCE((v_cfg ->> 'part1_target_score')::int, 11);
    v_win_by_two := COALESCE((v_cfg ->> 'part1_win_by_two')::boolean, false);
  END IF;

  IF COALESCE(p_is_walkover, false) THEN
    IF p_walkover_winner_side IN ('a', 'b') THEN
      v_winner_side := p_walkover_winner_side;
    ELSIF COALESCE(p_score_a, 0) > COALESCE(p_score_b, 0) THEN
      v_winner_side := 'a';
    ELSIF COALESCE(p_score_b, 0) > COALESCE(p_score_a, 0) THEN
      v_winner_side := 'b';
    ELSE
      RAISE EXCEPTION 'WALKOVER_WINNER_REQUIRED';
    END IF;
    v_eff_score_a := CASE WHEN v_winner_side = 'a' THEN GREATEST(COALESCE(p_score_a, 0), v_target_score) ELSE LEAST(GREATEST(COALESCE(p_score_a, 0), 0), v_target_score - 1) END;
    v_eff_score_b := CASE WHEN v_winner_side = 'b' THEN GREATEST(COALESCE(p_score_b, 0), v_target_score) ELSE LEAST(GREATEST(COALESCE(p_score_b, 0), 0), v_target_score - 1) END;
  ELSE
    v_eff_score_a := COALESCE(p_score_a, -1);
    v_eff_score_b := COALESCE(p_score_b, -1);
    IF v_eff_score_a < 0 OR v_eff_score_b < 0 OR v_eff_score_a = v_eff_score_b THEN
      RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Điểm số không hợp lệ';
    END IF;

    v_hi := GREATEST(v_eff_score_a, v_eff_score_b);
    v_lo := LEAST(v_eff_score_a, v_eff_score_b);

    IF NOT v_win_by_two THEN
      IF v_hi <> v_target_score OR v_lo >= v_target_score THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Luật chạm % yêu cầu điểm thắng đúng bằng %', v_target_score, v_target_score;
      END IF;
    ELSE
      IF v_hi < v_target_score OR (v_hi - v_lo) < 2 THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Cần chạm % và cách 2 điểm', v_target_score;
      END IF;
      IF v_hi > v_target_score AND (v_hi - v_lo) <> 2 THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Điểm kéo dài chỉ được chênh đúng 2 điểm';
      END IF;
    END IF;

    v_winner_side := CASE WHEN v_eff_score_a > v_eff_score_b THEN 'a' ELSE 'b' END;
  END IF;

  v_new_version := COALESCE(v_sub.version, 1) + 1;

  UPDATE public.team_sub_matches
  SET score_a = v_eff_score_a,
      score_b = v_eff_score_b,
      winner_side = v_winner_side,
      status = CASE WHEN COALESCE(p_is_walkover, false) THEN 'walkover' ELSE 'confirmed' END,
      live_state = COALESCE(p_live_state, live_state),
      version = v_new_version,
      confirmed_by = auth.uid(),
      confirmed_at = now(),
      updated_at = now()
  WHERE id = p_sub_match_id;

  -- Aggregate Part 1 + Part 2 (TEAM_BATTLE_75 = +bonus_points)
  SELECT
    COUNT(*) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11'))::int,
    COUNT(*) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') AND status IN ('confirmed', 'walkover'))::int,
    COUNT(*) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') AND status IN ('confirmed', 'walkover') AND winner_side = 'a')::int,
    COUNT(*) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') AND status IN ('confirmed', 'walkover') AND winner_side = 'b')::int,
    COALESCE(SUM(score_a - score_b) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') AND status IN ('confirmed', 'walkover')), 0)::int
  INTO v_p1_total, v_p1_done, v_p1_wins_a, v_p1_wins_b, v_p1_diff_a
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id;

  SELECT * INTO v_tb
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id
    AND sub_code = 'TEAM_BATTLE_75'
  LIMIT 1;

  v_tb_done := FOUND AND v_tb.status IN ('confirmed', 'walkover');
  IF v_tb_done THEN
    v_tb_bonus_a := CASE WHEN v_tb.winner_side = 'a' THEN v_bonus_pts ELSE 0 END;
    v_tb_bonus_b := CASE WHEN v_tb.winner_side = 'b' THEN v_bonus_pts ELSE 0 END;
  END IF;

  SELECT * INTO v_extra
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id
    AND sub_code = 'EXTRA_RALLY_11'
  LIMIT 1;
  v_has_extra := FOUND;

  v_total_a := v_p1_wins_a + v_tb_bonus_a;
  v_total_b := v_p1_wins_b + v_tb_bonus_b;
  v_all_done := (v_p1_total > 0 AND v_p1_done >= v_p1_total AND v_tb_done);

  IF v_all_done THEN
    IF v_total_a > v_total_b THEN
      v_parent_done := true;
      v_parent_winner_id := v_parent.team1_id;
      v_parent_loser_id := v_parent.team2_id;
      v_resolution_note := format('Thắng chung cuộc %s–%s điểm (Đôi/Đơn %s–%s, Team Battle +%sđ)', v_total_a, v_total_b, v_p1_wins_a, v_p1_wins_b, v_tb_bonus_a);
    ELSIF v_total_b > v_total_a THEN
      v_parent_done := true;
      v_parent_winner_id := v_parent.team2_id;
      v_parent_loser_id := v_parent.team1_id;
      v_resolution_note := format('Thắng chung cuộc %s–%s điểm (Đôi/Đơn %s–%s, Team Battle +%sđ)', v_total_b, v_total_a, v_p1_wins_b, v_p1_wins_a, v_tb_bonus_b);
    ELSE
      -- Tie on total points (e.g., 18-18)
      IF v_has_extra AND v_extra.status IN ('confirmed', 'walkover') THEN
        v_parent_done := true;
        v_parent_winner_id := CASE WHEN v_extra.winner_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
        v_parent_loser_id := CASE WHEN v_extra.winner_side = 'a' THEN v_parent.team2_id ELSE v_parent.team1_id END;
        v_resolution_note := format('Hòa %s–%s: Thắng Rally phụ chạm 11 (%s–%s)', v_total_a, v_total_b, v_extra.score_a, v_extra.score_b);
      ELSIF v_tiebreak_mode = 'extra_rally_11' THEN
        IF NOT v_has_extra THEN
          INSERT INTO public.team_sub_matches (
            parent_match_id, event_id, tournament_id, club_id, slot_order,
            sub_code, sub_label, category_type, is_tiebreaker,
            team_a_player_ids, team_b_player_ids, status
          )
          VALUES (
            v_parent.id, v_sub.event_id, v_sub.tournament_id, v_cat.club_id, 33,
            'EXTRA_RALLY_11', '⚡ Rally Phụ Chạm 11 (Phân Định 18–18)', 'team_battle_rally', true,
            '{}'::uuid[], '{}'::uuid[], 'scheduled'
          );
        END IF;
        v_parent_done := false;
        v_resolution_note := format('Hòa %s–%s: Cần đánh trận Rally phụ chạm 11', v_total_a, v_total_b);
      ELSIF v_tiebreak_mode = 'shared_draw' THEN
        v_parent_done := true;
        v_parent_winner_id := NULL;
        v_parent_loser_id := NULL;
        v_resolution_note := format('Hòa chung cuộc %s–%s: Công nhận kết quả hòa 2 CLB.', v_total_a, v_total_b);
      ELSE
        IF v_p1_diff_a > 0 THEN
          v_parent_done := true;
          v_parent_winner_id := v_parent.team1_id;
          v_parent_loser_id := v_parent.team2_id;
          v_resolution_note := format('Hòa %s–%s: Phân định bằng hiệu số điểm Phần 1 (+%s)', v_total_a, v_total_b, v_p1_diff_a);
        ELSIF v_p1_diff_a < 0 THEN
          v_parent_done := true;
          v_parent_winner_id := v_parent.team2_id;
          v_parent_loser_id := v_parent.team1_id;
          v_resolution_note := format('Hòa %s–%s: Phân định bằng hiệu số điểm Phần 1 (%s)', v_total_a, v_total_b, v_p1_diff_a);
        ELSE
          v_parent_done := true;
          v_resolution_note := format('Hòa %s–%s và bằng hiệu số Phần 1', v_total_a, v_total_b);
        END IF;
      END IF;
    END IF;
  END IF;

  UPDATE public.matches
  SET standings_points_a = v_total_a,
      standings_points_b = v_total_b,
      winner_id = v_parent_winner_id,
      loser_id = v_parent_loser_id,
      status = CASE WHEN v_parent_done THEN 'completed'::public.match_status ELSE 'in_progress'::public.match_status END,
      completed_at = CASE WHEN v_parent_done THEN COALESCE(completed_at, now()) ELSE NULL END,
      resolution_note = v_resolution_note,
      lineup_state = COALESCE(lineup_state, '{}'::jsonb) || jsonb_build_object(
        'format', 'club_vs_club_battle',
        'part1_done', v_p1_done,
        'part1_total', v_p1_total,
        'part1_wins_a', v_p1_wins_a,
        'part1_wins_b', v_p1_wins_b,
        'part1_diff_a', v_p1_diff_a,
        'part2_done', v_tb_done,
        'part2_bonus_a', v_tb_bonus_a,
        'part2_bonus_b', v_tb_bonus_b,
        'total_points_a', v_total_a,
        'total_points_b', v_total_b
      )
  WHERE id = v_parent.id;

  IF auth.uid() IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_cat.club_id,
      v_sub.tournament_id,
      auth.uid(),
      'submit_club_battle_score',
      'match',
      v_parent.id,
      jsonb_build_object(
        'sub_match_id', p_sub_match_id,
        'sub_code', v_sub.sub_code,
        'score_a', v_eff_score_a,
        'score_b', v_eff_score_b,
        'total_points_a', v_total_a,
        'total_points_b', v_total_b,
        'reason', v_clean_reason
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'sub_match_id', p_sub_match_id,
    'new_version', v_new_version,
    'winner_side', v_winner_side,
    'team_score_a', v_total_a,
    'team_score_b', v_total_b,
    'part1_wins_a', v_p1_wins_a,
    'part1_wins_b', v_p1_wins_b,
    'part2_bonus_a', v_tb_bonus_a,
    'part2_bonus_b', v_tb_bonus_b,
    'parent_completed', v_parent_done,
    'parent_winner_id', v_parent_winner_id,
    'resolution_note', v_resolution_note
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
