-- ============================================================================
-- Migration 159: Knockout 2-2 Point-Differential Tiebreak (No Dreambreaker)
-- Additive-only:
--   1. Update submit_team_sub_match_score:
--      - Track total_points_a / total_points_b across completed regular games
--      - Support early knockout (3-0 -> mark remaining game 4 cancelled, note "Knock Out 3–0")
--      - When ko_dreambreaker_enabled = false and 4 KO games end 2-2 with 0 diff:
--        do NOT spawn slot 5 FINAL_BATTLE; set needs_playoff_or_draw = true for BTC decision
--   2. Add resolve_team_battle_zero_diff_ko RPC for BTC/Admin to confirm Golden Point winner
-- ============================================================================

CREATE OR REPLACE FUNCTION public.submit_team_sub_match_score(
  p_sub_match_id uuid,
  p_score_a integer,
  p_score_b integer,
  p_expected_version integer,
  p_live_state jsonb DEFAULT NULL::jsonb,
  p_is_walkover boolean DEFAULT false,
  p_reason text DEFAULT NULL::text,
  p_referee_token text DEFAULT NULL::text,
  p_referee_pin text DEFAULT NULL::text,
  p_walkover_winner_side text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sub RECORD;
  v_parent RECORD;
  v_cat RECORD;
  v_cfg JSONB;
  v_is_mlb BOOLEAN := false;
  v_ko_dreambreaker_enabled BOOLEAN := true;
  v_ko_early_ko_at INTEGER := 3;
  v_ref RECORD;
  v_authorized BOOLEAN := false;
  v_target_score INTEGER := 11;
  v_win_by_two BOOLEAN := false;
  v_cap_score INTEGER := NULL;
  v_slot_cfg JSONB;
  v_hi INTEGER;
  v_lo INTEGER;
  v_winner_side TEXT;
  v_eff_score_a INTEGER;
  v_eff_score_b INTEGER;
  v_new_version INTEGER;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_was_finalized BOOLEAN := false;
  v_is_group BOOLEAN;
  v_is_group_tiebreaker BOOLEAN;
  v_reg_total INTEGER := 0;
  v_reg_done INTEGER := 0;
  v_team_score_a INTEGER := 0;
  v_team_score_b INTEGER := 0;
  v_total_points_a INTEGER := 0;
  v_total_points_b INTEGER := 0;
  v_total_diff_a INTEGER := 0;
  v_fb RECORD;
  v_has_fb BOOLEAN := false;
  v_parent_done BOOLEAN := false;
  v_parent_winner_id UUID := NULL;
  v_parent_loser_id UUID := NULL;
  v_resolution_method TEXT := 'in_progress';
  v_resolution_note TEXT := NULL;
  v_resolved_by_db BOOLEAN := false;
  v_needs_playoff_or_draw BOOLEAN := false;
  v_pts_a SMALLINT := NULL;
  v_pts_b SMALLINT := NULL;
  v_pts_reg_win SMALLINT := 3;
  v_pts_db_win SMALLINT := 2;
  v_pts_db_loss SMALLINT := 1;
  v_pts_reg_loss SMALLINT := 0;
  v_final_battle_spawned BOOLEAN := false;
  v_db_order_a UUID[] := '{}'::uuid[];
  v_db_order_b UUID[] := '{}'::uuid[];
  v_downstream RECORD;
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

  IF COALESCE(v_sub.version, 1) <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  v_was_finalized := v_sub.status IN ('confirmed', 'walkover');
  IF v_was_finalized AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  IF COALESCE(v_cfg ->> 'format_preset', '') = 'club_vs_club_battle' THEN
    RETURN public.submit_club_battle_score(
      p_sub_match_id,
      p_score_a,
      p_score_b,
      p_expected_version,
      p_live_state,
      p_is_walkover,
      p_reason,
      p_referee_token,
      p_referee_pin,
      p_walkover_winner_side
    );
  END IF;
  v_is_mlb := COALESCE(v_cfg ->> 'format_preset', '') = 'mlb_mlp';
  v_ko_dreambreaker_enabled := COALESCE((v_cfg ->> 'ko_dreambreaker_enabled')::boolean, true);

  -- Resolve scoring rules cleanly by format preset
  IF v_is_mlb THEN
    IF v_sub.is_tiebreaker THEN
      v_target_score := COALESCE((v_cfg #>> '{tiebreaker_2_2,target_score}')::int, 21);
      v_win_by_two := COALESCE((v_cfg #>> '{tiebreaker_2_2,win_by_two}')::boolean, true);
      v_cap_score := NULLIF(COALESCE(v_cfg #>> '{tiebreaker_2_2,cap_score}', ''), '')::int;
    ELSE
      SELECT s INTO v_slot_cfg
      FROM jsonb_array_elements(COALESCE(v_cfg -> 'sub_matches', '[]'::jsonb)) s
      WHERE (s ->> 'code') = v_sub.sub_code OR (s ->> 'slot')::int = v_sub.slot_order
      LIMIT 1;

      v_target_score := COALESCE(
        (v_slot_cfg ->> 'target_score')::int,
        (v_cat.scoring_rules ->> 'pointsToWin')::int,
        (v_cat.scoring_rules ->> 'target_score')::int,
        11
      );
      v_win_by_two := COALESCE(
        (v_slot_cfg ->> 'win_by_two')::boolean,
        (v_cat.scoring_rules ->> 'mustWinByTwo')::boolean,
        (v_cat.scoring_rules ->> 'win_by_two')::boolean,
        true
      );
      v_cap_score := NULLIF(
        COALESCE(
          v_slot_cfg ->> 'cap_score',
          v_cat.scoring_rules ->> 'maxPoints',
          v_cat.scoring_rules ->> 'cap_score',
          ''
        ),
        ''
      )::int;
    END IF;
  ELSE
    IF v_sub.is_tiebreaker THEN
      v_target_score := COALESCE(
        (v_cfg #>> '{knockout_tiebreak_policy,final_battle_rules,target_score}')::int,
        11
      );
      v_win_by_two := COALESCE(
        (v_cfg #>> '{knockout_tiebreak_policy,final_battle_rules,win_by_two}')::boolean,
        false
      );
    ELSE
      v_target_score := COALESCE(
        (v_cat.scoring_rules ->> 'pointsToWin')::int,
        (v_cat.scoring_rules ->> 'target_score')::int,
        11
      );
      v_win_by_two := COALESCE(
        (v_cat.scoring_rules ->> 'mustWinByTwo')::boolean,
        (v_cat.scoring_rules ->> 'win_by_two')::boolean,
        false
      );
      v_cap_score := NULLIF(
        COALESCE(v_cat.scoring_rules ->> 'maxPoints', v_cat.scoring_rules ->> 'cap_score', ''),
        ''
      )::int;
    END IF;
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
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Luật chạm % không cách 2 yêu cầu điểm thắng đúng bằng %', v_target_score, v_target_score;
      END IF;
    ELSE
      IF v_cap_score IS NOT NULL AND v_hi > v_cap_score THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Vượt quá trần điểm %', v_cap_score;
      END IF;
      IF v_cap_score IS NOT NULL AND v_hi = v_cap_score THEN
        IF v_hi - v_lo < 1 THEN
          RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE';
        END IF;
      ELSE
        IF v_hi < v_target_score OR (v_hi - v_lo) < 2 THEN
          RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Cần chạm % và cách 2 điểm', v_target_score;
        END IF;
        IF v_hi > v_target_score AND (v_hi - v_lo) <> 2 THEN
          RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Điểm kéo dài chỉ được chênh đúng 2 điểm';
        END IF;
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
      confirmed_at = now()
  WHERE id = p_sub_match_id;

  IF v_was_finalized OR COALESCE(p_is_walkover, false) THEN
    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_cat.club_id,
      v_sub.tournament_id,
      auth.uid(),
      CASE WHEN COALESCE(p_is_walkover, false) THEN 'team_sub_match_walkover' ELSE 'team_sub_match_score_edited' END,
      'match',
      v_sub.parent_match_id,
      jsonb_build_object(
        'sub_match_id', p_sub_match_id,
        'sub_code', v_sub.sub_code,
        'prev_score_a', v_sub.score_a,
        'prev_score_b', v_sub.score_b,
        'new_score_a', v_eff_score_a,
        'new_score_b', v_eff_score_b,
        'reason', v_clean_reason
      )
    );
  END IF;

  v_is_group_tiebreaker := COALESCE((v_parent.bracket_meta ->> 'is_group_tiebreaker')::boolean, false);
  v_is_group := (v_parent.group_id IS NOT NULL) AND NOT v_is_group_tiebreaker;

  SELECT
    COUNT(*) FILTER (WHERE sm.is_tiebreaker = false)::int,
    COUNT(*) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover'))::int,
    COALESCE(SUM(
      CASE
        WHEN v_is_mlb THEN 1
        ELSE COALESCE((
          SELECT (s ->> 'points')::int
          FROM jsonb_array_elements(COALESCE(
            CASE WHEN v_is_group THEN v_cfg -> 'group_sub_matches' ELSE v_cfg -> 'knockout_sub_matches' END,
            '[]'::jsonb
          )) s
          WHERE (s ->> 'code') = sm.sub_code OR (s ->> 'slot')::int = sm.slot_order
          LIMIT 1
        ), 1)
      END
    ) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover') AND sm.winner_side = 'a'), 0)::int,
    COALESCE(SUM(
      CASE
        WHEN v_is_mlb THEN 1
        ELSE COALESCE((
          SELECT (s ->> 'points')::int
          FROM jsonb_array_elements(COALESCE(
            CASE WHEN v_is_group THEN v_cfg -> 'group_sub_matches' ELSE v_cfg -> 'knockout_sub_matches' END,
            '[]'::jsonb
          )) s
          WHERE (s ->> 'code') = sm.sub_code OR (s ->> 'slot')::int = sm.slot_order
          LIMIT 1
        ), 1)
      END
    ) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover') AND sm.winner_side = 'b'), 0)::int,
    COALESCE(SUM(sm.score_a) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover')), 0)::int,
    COALESCE(SUM(sm.score_b) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover')), 0)::int,
    COALESCE(SUM(sm.score_a - sm.score_b) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover')), 0)::int
  INTO v_reg_total, v_reg_done, v_team_score_a, v_team_score_b, v_total_points_a, v_total_points_b, v_total_diff_a
  FROM public.team_sub_matches sm
  WHERE sm.parent_match_id = v_parent.id;

  v_ko_early_ko_at := COALESCE((v_cfg ->> 'ko_early_knockout_at')::int, (v_reg_total / 2) + 1);

  SELECT * INTO v_fb
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id
    AND is_tiebreaker = true
  ORDER BY slot_order DESC
  LIMIT 1;
  v_has_fb := FOUND;

  IF v_is_mlb THEN
    v_pts_reg_win := COALESCE((v_cfg #>> '{standings_points,regulation_win}')::smallint, 3);
    v_pts_db_win := COALESCE((v_cfg #>> '{standings_points,dreambreaker_win}')::smallint, 2);
    v_pts_db_loss := COALESCE((v_cfg #>> '{standings_points,dreambreaker_loss}')::smallint, 1);
    v_pts_reg_loss := COALESCE((v_cfg #>> '{standings_points,regulation_loss}')::smallint, 0);

    IF v_is_group_tiebreaker THEN
      IF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
        v_team_score_a := CASE WHEN v_fb.winner_side = 'a' THEN 1 ELSE 0 END;
        v_team_score_b := CASE WHEN v_fb.winner_side = 'b' THEN 1 ELSE 0 END;
        v_parent_done := true;
        v_parent_winner_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
        v_parent_loser_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team2_id ELSE v_parent.team1_id END;
        v_resolution_method := 'dreambreaker';
        v_resolved_by_db := true;
        v_resolution_note := format('Thắng Dreambreaker phân hạng (%s–%s)', v_fb.score_a, v_fb.score_b);
      END IF;
    ELSIF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
      IF v_fb.winner_side = 'a' THEN
        v_team_score_a := v_team_score_a + 1;
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
        v_pts_a := v_pts_db_win;
        v_pts_b := v_pts_db_loss;
      ELSE
        v_team_score_b := v_team_score_b + 1;
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
        v_pts_a := v_pts_db_loss;
        v_pts_b := v_pts_db_win;
      END IF;
      v_parent_done := true;
      v_resolved_by_db := true;
      v_resolution_method := 'dreambreaker';
      v_resolution_note := format('Thắng Dreambreaker (%s–%s)', v_fb.score_a, v_fb.score_b);

    ELSIF v_reg_total > 0 AND (
      v_team_score_a >= 3
      OR v_team_score_b >= 3
      OR (v_reg_done = v_reg_total AND v_team_score_a <> v_team_score_b)
    ) THEN
      DELETE FROM public.team_sub_matches
      WHERE parent_match_id = v_parent.id
        AND is_tiebreaker = true
        AND status NOT IN ('confirmed', 'walkover');

      v_parent_done := true;
      v_resolved_by_db := false;
      IF v_team_score_a > v_team_score_b THEN
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
        v_pts_a := v_pts_reg_win;
        v_pts_b := v_pts_reg_loss;
      ELSE
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
        v_pts_a := v_pts_reg_loss;
        v_pts_b := v_pts_reg_win;
      END IF;
      v_resolution_method := 'sub_match_score';
      v_resolution_note := format('Thắng đồng đội %s–%s', v_team_score_a, v_team_score_b);

    ELSIF v_reg_total > 0 AND v_reg_done = v_reg_total AND v_team_score_a = v_team_score_b THEN
      v_parent_done := false;
      v_resolved_by_db := false;
      v_resolution_method := 'dreambreaker_required';
      v_resolution_note := '🔥 HÒA 2–2 — Kích hoạt DREAMBREAKER™ (Đơn luân phiên 21)!';

      IF NOT v_has_fb THEN
        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_db_order_a
        FROM jsonb_array_elements_text(COALESCE(v_parent.lineup_state -> 'side_a' -> 'dreambreaker_order', '[]'::jsonb)) elem;
        IF COALESCE(array_length(v_db_order_a, 1), 0) <> 4 THEN
          v_db_order_a := public._build_default_mlb_dreambreaker_order(v_parent.team1_id);
        END IF;

        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_db_order_b
        FROM jsonb_array_elements_text(COALESCE(v_parent.lineup_state -> 'side_b' -> 'dreambreaker_order', '[]'::jsonb)) elem;
        IF COALESCE(array_length(v_db_order_b, 1), 0) <> 4 THEN
          v_db_order_b := public._build_default_mlb_dreambreaker_order(v_parent.team2_id);
        END IF;

        INSERT INTO public.team_sub_matches (
          parent_match_id,
          event_id,
          tournament_id,
          club_id,
          slot_order,
          sub_code,
          sub_label,
          category_type,
          is_tiebreaker,
          team_a_player_ids,
          team_b_player_ids,
          court_id,
          status
        )
        VALUES (
          v_parent.id,
          v_cat.id,
          v_parent.tournament_id,
          v_cat.club_id,
          (v_reg_total + 1)::smallint,
          'DREAMBREAKER',
          '🔥 DREAMBREAKER™ (Đơn luân phiên 21)',
          'dreambreaker',
          true,
          COALESCE(v_db_order_a, '{}'::uuid[]),
          COALESCE(v_db_order_b, '{}'::uuid[]),
          v_sub.court_id,
          'scheduled'
        )
        ON CONFLICT (parent_match_id, slot_order) DO NOTHING;

        v_final_battle_spawned := true;
      END IF;
    END IF;

  ELSIF v_is_group_tiebreaker THEN
    IF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
      v_team_score_a := CASE WHEN v_fb.winner_side = 'a' THEN 1 ELSE 0 END;
      v_team_score_b := CASE WHEN v_fb.winner_side = 'b' THEN 1 ELSE 0 END;
      v_parent_done := true;
      v_parent_winner_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
      v_parent_loser_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team2_id ELSE v_parent.team1_id END;
      v_resolution_method := 'final_battle';
      v_resolution_note := format('Thắng Final Battle phân hạng bảng (%s–%s)', v_fb.score_a, v_fb.score_b);
    END IF;

  ELSIF v_is_group THEN
    IF v_reg_total > 0 AND v_reg_done = v_reg_total THEN
      v_parent_done := true;
      IF v_team_score_a > v_team_score_b THEN
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
      ELSIF v_team_score_b > v_team_score_a THEN
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
      END IF;
      v_resolution_method := 'sub_match_score';
      v_resolution_note := format(
        'Vòng bảng: %s–%s (HS điểm %s)',
        v_team_score_a,
        v_team_score_b,
        CASE WHEN v_total_diff_a >= 0 THEN '+' || v_total_diff_a::text ELSE v_total_diff_a::text END
      );
    END IF;

  ELSE
    -- Team Battle 4 Knockout Stage (3-0 Early KO | 2-2 Point Diff | 0 Diff Golden Point)
    IF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
      IF v_fb.winner_side = 'a' THEN
        v_team_score_a := v_team_score_a + 1;
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
      ELSE
        v_team_score_b := v_team_score_b + 1;
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
      END IF;
      v_parent_done := true;
      v_resolution_method := 'final_battle';
      v_resolution_note := format('Thắng Final Battle (%s–%s)', v_fb.score_a, v_fb.score_b);

    ELSIF v_reg_total > 0 AND (
      v_team_score_a >= v_ko_early_ko_at
      OR v_team_score_b >= v_ko_early_ko_at
      OR (v_reg_done = v_reg_total AND v_team_score_a <> v_team_score_b)
    ) THEN
      DELETE FROM public.team_sub_matches
      WHERE parent_match_id = v_parent.id
        AND is_tiebreaker = true
        AND status NOT IN ('confirmed', 'walkover');

      UPDATE public.team_sub_matches
      SET status = 'cancelled'
      WHERE parent_match_id = v_parent.id
        AND is_tiebreaker = false
        AND status NOT IN ('confirmed', 'walkover', 'cancelled');

      v_parent_done := true;
      IF v_team_score_a > v_team_score_b THEN
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
      ELSE
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
      END IF;
      v_resolution_method := 'sub_match_score';
      IF v_reg_done < v_reg_total AND (
        (v_team_score_a = 3 AND v_team_score_b = 0)
        OR (v_team_score_b = 3 AND v_team_score_a = 0)
      ) THEN
        v_resolution_note := 'Knock Out 3–0';
      ELSE
        v_resolution_note := format('Thắng đồng đội %s–%s', v_team_score_a, v_team_score_b);
      END IF;

    ELSIF v_reg_total > 0 AND v_reg_done = v_reg_total AND v_team_score_a = v_team_score_b THEN
      DELETE FROM public.team_sub_matches
      WHERE parent_match_id = v_parent.id
        AND is_tiebreaker = true
        AND status NOT IN ('confirmed', 'walkover');

      IF v_total_diff_a > 0 THEN
        v_parent_done := true;
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
        v_resolution_method := 'total_point_diff';
        v_resolution_note := format(
          'Hòa %s–%s • Thắng hiệu số (+%s, %s–%s)',
          v_team_score_a,
          v_team_score_b,
          v_total_diff_a,
          v_total_points_a,
          v_total_points_b
        );
      ELSIF v_total_diff_a < 0 THEN
        v_parent_done := true;
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
        v_resolution_method := 'total_point_diff';
        v_resolution_note := format(
          'Hòa %s–%s • Thắng hiệu số (+%s, %s–%s)',
          v_team_score_a,
          v_team_score_b,
          ABS(v_total_diff_a),
          v_total_points_a,
          v_total_points_b
        );
      ELSIF NOT v_ko_dreambreaker_enabled THEN
        v_parent_done := false;
        v_needs_playoff_or_draw := true;
        v_resolution_method := 'btc_golden_point_required';
        v_resolution_note := format(
          'Hòa tuyệt đối %s–%s (HS 0, %s–%s) — Chờ BTC xác nhận Điểm Vàng',
          v_team_score_a,
          v_team_score_b,
          v_total_points_a,
          v_total_points_b
        );
      ELSE
        v_parent_done := false;
        v_resolution_method := 'final_battle_required';
        v_resolution_note := '💥 Hòa tuyệt đối 2–2 (HS 0) — Kích hoạt FINAL BATTLE chạm 11!';

        IF NOT v_has_fb THEN
          INSERT INTO public.team_sub_matches (
            parent_match_id, event_id, tournament_id, club_id,
            slot_order, sub_code, sub_label, category_type, is_tiebreaker,
            court_id, status
          )
          VALUES (
            v_parent.id, v_cat.id, v_parent.tournament_id, v_cat.club_id,
            (v_reg_total + 1)::smallint, 'FINAL_BATTLE', '💥 FINAL BATTLE (Chạm 11)', 'dreambreaker', true,
            v_sub.court_id, 'scheduled'
          )
          ON CONFLICT (parent_match_id, slot_order) DO NOTHING;

          v_final_battle_spawned := true;
        END IF;
      END IF;
    END IF;

    IF NOT v_parent_done THEN
      UPDATE public.team_sub_matches
      SET status = 'scheduled'
      WHERE parent_match_id = v_parent.id
        AND is_tiebreaker = false
        AND status = 'cancelled';
    END IF;
  END IF;

  DELETE FROM public.game_scores WHERE match_id = v_parent.id;
  INSERT INTO public.game_scores (match_id, game_number, team1_score, team2_score)
  VALUES (v_parent.id, 1, v_team_score_a, v_team_score_b);

  IF v_parent_done THEN
    UPDATE public.matches
    SET status = 'completed'::public.match_status,
        winner_id = v_parent_winner_id,
        loser_id = v_parent_loser_id,
        is_confirmed = true,
        confirmed_at = COALESCE(confirmed_at, now()),
        confirmed_by_user_id = COALESCE(auth.uid(), confirmed_by_user_id),
        completed_at = COALESCE(completed_at, now()),
        started_at = COALESCE(started_at, now()),
        standings_points_a = v_pts_a,
        standings_points_b = v_pts_b,
        resolved_by_dreambreaker = v_resolved_by_db,
        resolution_note = v_resolution_note,
        bracket_meta = COALESCE(bracket_meta, '{}'::jsonb) || jsonb_build_object(
          'team_score_a', v_team_score_a,
          'team_score_b', v_team_score_b,
          'total_points_a', v_total_points_a,
          'total_points_b', v_total_points_b,
          'total_point_diff_a', v_total_diff_a,
          'needs_playoff_or_draw', false,
          'resolution_method', v_resolution_method,
          'resolution_note', v_resolution_note,
          'resolved_by_dreambreaker', v_resolved_by_db,
          'standings_points_a', v_pts_a,
          'standings_points_b', v_pts_b
        ),
        version = COALESCE(version, 1) + 1
    WHERE id = v_parent.id;

    IF v_parent.group_id IS NULL AND v_parent_winner_id IS NOT NULL THEN
      FOR v_downstream IN
        SELECT * FROM public.matches
        WHERE feeder_match1_id = v_parent.id OR feeder_match2_id = v_parent.id
        FOR UPDATE
      LOOP
        IF v_downstream.feeder_match1_id = v_parent.id THEN
          UPDATE public.matches
          SET team1_id = CASE WHEN v_downstream.feeder_match1_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END,
              status = CASE
                WHEN status = 'pending'
                     AND (CASE WHEN v_downstream.feeder_match1_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END) IS NOT NULL
                     AND team2_id IS NOT NULL
                  THEN 'scheduled'::public.match_status
                ELSE status
              END
          WHERE id = v_downstream.id;
        END IF;

        IF v_downstream.feeder_match2_id = v_parent.id THEN
          UPDATE public.matches
          SET team2_id = CASE WHEN v_downstream.feeder_match2_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END,
              status = CASE
                WHEN status = 'pending'
                     AND team1_id IS NOT NULL
                     AND (CASE WHEN v_downstream.feeder_match2_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END) IS NOT NULL
                  THEN 'scheduled'::public.match_status
                ELSE status
              END
          WHERE id = v_downstream.id;
        END IF;

        PERFORM public._spawn_team_battle_sub_matches_internal(v_downstream.id);
      END LOOP;
    END IF;
  ELSE
    UPDATE public.matches
    SET status = 'in_progress'::public.match_status,
        winner_id = NULL,
        loser_id = NULL,
        is_confirmed = false,
        started_at = COALESCE(started_at, now()),
        standings_points_a = NULL,
        standings_points_b = NULL,
        resolved_by_dreambreaker = false,
        resolution_note = v_resolution_note,
        bracket_meta = COALESCE(bracket_meta, '{}'::jsonb) || jsonb_build_object(
          'team_score_a', v_team_score_a,
          'team_score_b', v_team_score_b,
          'total_points_a', v_total_points_a,
          'total_points_b', v_total_points_b,
          'total_point_diff_a', v_total_diff_a,
          'needs_playoff_or_draw', v_needs_playoff_or_draw,
          'resolution_method', v_resolution_method,
          'resolution_note', v_resolution_note
        ),
        version = COALESCE(version, 1) + 1
    WHERE id = v_parent.id;
  END IF;

  RETURN jsonb_build_object(
    'sub_match_id', p_sub_match_id,
    'parent_match_id', v_parent.id,
    'new_version', v_new_version,
    'sub_winner_side', v_winner_side,
    'team_score_a', v_team_score_a,
    'team_score_b', v_team_score_b,
    'total_points_a', v_total_points_a,
    'total_points_b', v_total_points_b,
    'total_point_diff_a', v_total_diff_a,
    'needs_playoff_or_draw', v_needs_playoff_or_draw,
    'standings_points_a', v_pts_a,
    'standings_points_b', v_pts_b,
    'resolved_by_dreambreaker', v_resolved_by_db,
    'parent_completed', v_parent_done,
    'parent_winner_id', v_parent_winner_id,
    'resolution_method', v_resolution_method,
    'resolution_note', v_resolution_note,
    'final_battle_spawned', v_final_battle_spawned,
    'dreambreaker_spawned', (v_is_mlb AND v_final_battle_spawned)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_team_battle_zero_diff_ko(
  p_match_id uuid,
  p_winner_side text,
  p_note text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_parent RECORD;
  v_cat RECORD;
  v_cfg JSONB;
  v_reg_total INTEGER := 0;
  v_reg_done INTEGER := 0;
  v_team_score_a INTEGER := 0;
  v_team_score_b INTEGER := 0;
  v_total_points_a INTEGER := 0;
  v_total_points_b INTEGER := 0;
  v_total_diff_a INTEGER := 0;
  v_winner_id UUID;
  v_loser_id UUID;
  v_note TEXT;
  v_downstream RECORD;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_winner_side NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'INVALID_WINNER_SIDE';
  END IF;

  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND';
  END IF;

  IF v_parent.group_id IS NOT NULL THEN
    RAISE EXCEPTION 'ONLY_KNOCKOUT_MATCH_SUPPORTED';
  END IF;

  IF v_parent.team1_id IS NULL OR v_parent.team2_id IS NULL THEN
    RAISE EXCEPTION 'TEAMS_NOT_ASSIGNED';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_parent.category_id;

  IF NOT (
    public.is_tournament_scorer_or_manager(v_parent.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_cfg := COALESCE(v_cat.team_battle_config, '{}'::jsonb);

  SELECT
    COUNT(*) FILTER (WHERE sm.is_tiebreaker = false)::int,
    COUNT(*) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover'))::int,
    COALESCE(SUM(COALESCE((
      SELECT (s ->> 'points')::int
      FROM jsonb_array_elements(COALESCE(v_cfg -> 'knockout_sub_matches', '[]'::jsonb)) s
      WHERE (s ->> 'code') = sm.sub_code OR (s ->> 'slot')::int = sm.slot_order
      LIMIT 1
    ), 1)) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover') AND sm.winner_side = 'a'), 0)::int,
    COALESCE(SUM(COALESCE((
      SELECT (s ->> 'points')::int
      FROM jsonb_array_elements(COALESCE(v_cfg -> 'knockout_sub_matches', '[]'::jsonb)) s
      WHERE (s ->> 'code') = sm.sub_code OR (s ->> 'slot')::int = sm.slot_order
      LIMIT 1
    ), 1)) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover') AND sm.winner_side = 'b'), 0)::int,
    COALESCE(SUM(sm.score_a) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover')), 0)::int,
    COALESCE(SUM(sm.score_b) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover')), 0)::int,
    COALESCE(SUM(sm.score_a - sm.score_b) FILTER (WHERE sm.is_tiebreaker = false AND sm.status IN ('confirmed', 'walkover')), 0)::int
  INTO v_reg_total, v_reg_done, v_team_score_a, v_team_score_b, v_total_points_a, v_total_points_b, v_total_diff_a
  FROM public.team_sub_matches sm
  WHERE sm.parent_match_id = v_parent.id;

  IF v_reg_total = 0 OR v_reg_done <> v_reg_total OR v_team_score_a <> v_team_score_b OR v_total_diff_a <> 0 THEN
    RAISE EXCEPTION 'MATCH_NOT_ZERO_DIFF_TIE';
  END IF;

  IF p_winner_side = 'a' THEN
    v_winner_id := v_parent.team1_id;
    v_loser_id := v_parent.team2_id;
  ELSE
    v_winner_id := v_parent.team2_id;
    v_loser_id := v_parent.team1_id;
  END IF;

  v_note := COALESCE(
    NULLIF(BTRIM(COALESCE(p_note, '')), ''),
    format(
      'Hòa %s–%s (HS 0, %s–%s) • BTC xác nhận thắng Điểm Vàng',
      v_team_score_a,
      v_team_score_b,
      v_total_points_a,
      v_total_points_b
    )
  );

  UPDATE public.matches
  SET status = 'completed'::public.match_status,
      winner_id = v_winner_id,
      loser_id = v_loser_id,
      is_confirmed = true,
      confirmed_at = now(),
      confirmed_by_user_id = v_caller_id,
      completed_at = COALESCE(completed_at, now()),
      started_at = COALESCE(started_at, now()),
      resolution_note = v_note,
      bracket_meta = COALESCE(bracket_meta, '{}'::jsonb) || jsonb_build_object(
        'team_score_a', v_team_score_a,
        'team_score_b', v_team_score_b,
        'total_points_a', v_total_points_a,
        'total_points_b', v_total_points_b,
        'total_point_diff_a', 0,
        'needs_playoff_or_draw', false,
        'resolution_method', 'golden_point_btc',
        'resolution_note', v_note
      ),
      version = COALESCE(version, 1) + 1
  WHERE id = v_parent.id;

  FOR v_downstream IN
    SELECT * FROM public.matches
    WHERE feeder_match1_id = v_parent.id OR feeder_match2_id = v_parent.id
    FOR UPDATE
  LOOP
    IF v_downstream.feeder_match1_id = v_parent.id THEN
      UPDATE public.matches
      SET team1_id = CASE WHEN v_downstream.feeder_match1_slot = 'loser' THEN v_loser_id ELSE v_winner_id END,
          status = CASE
            WHEN status = 'pending'
                 AND (CASE WHEN v_downstream.feeder_match1_slot = 'loser' THEN v_loser_id ELSE v_winner_id END) IS NOT NULL
                 AND team2_id IS NOT NULL
              THEN 'scheduled'::public.match_status
            ELSE status
          END
      WHERE id = v_downstream.id;
    END IF;

    IF v_downstream.feeder_match2_id = v_parent.id THEN
      UPDATE public.matches
      SET team2_id = CASE WHEN v_downstream.feeder_match2_slot = 'loser' THEN v_loser_id ELSE v_winner_id END,
          status = CASE
            WHEN status = 'pending'
                 AND team1_id IS NOT NULL
                 AND (CASE WHEN v_downstream.feeder_match2_slot = 'loser' THEN v_loser_id ELSE v_winner_id END) IS NOT NULL
              THEN 'scheduled'::public.match_status
            ELSE status
          END
      WHERE id = v_downstream.id;
    END IF;

    PERFORM public._spawn_team_battle_sub_matches_internal(v_downstream.id);
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_parent.tournament_id,
    v_caller_id,
    'team_battle_ko_zero_diff_resolved',
    'match',
    v_parent.id,
    jsonb_build_object(
      'winner_side', p_winner_side,
      'winner_id', v_winner_id,
      'total_points_a', v_total_points_a,
      'total_points_b', v_total_points_b,
      'note', v_note
    )
  );

  RETURN jsonb_build_object(
    'match_id', v_parent.id,
    'winner_id', v_winner_id,
    'loser_id', v_loser_id,
    'resolution_method', 'golden_point_btc',
    'resolution_note', v_note
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.resolve_team_battle_zero_diff_ko(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
