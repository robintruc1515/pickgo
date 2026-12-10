-- ============================================================================
-- Migration 133: Fully Dynamic Club vs Club Configuration, Extra Matches & Safe Cancellation
-- ============================================================================
-- 100% additive-only:
--   - Dynamic `part1_categories` (`MD`, `WD`, `XD`, `MS`, `WS`), pairing modes
--     (`full_cross` vs `paired_1v1`), points per win, nullable `max_categories_per_player`.
--   - Optional `part2_team_battle.enabled` and dynamic `rotation`.
--   - RPC `update_club_battle_config(p_event_id, p_club_battle_config)`
--   - RPC `add_club_battle_extra_match(...)`
--   - RPC `cancel_club_battle_sub_match(p_sub_match_id, p_reason)`
--   - Dynamic aggregation excluding `status = 'cancelled'` matches.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Internal helper: normalize part1_categories from JSONB config
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._resolve_club_battle_part1_categories(p_cfg JSONB)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_codes       TEXT[] := ARRAY['MD', 'WD', 'XD', 'MS', 'WS'];
  v_labels      JSONB := '{"MD":"Đôi nam","WD":"Đôi nữ","XD":"Đôi nam nữ","MS":"Đơn nam","WS":"Đơn nữ"}'::jsonb;
  v_def_slots   JSONB := '{"MD":3,"WD":3,"XD":3,"MS":2,"WS":2}'::jsonb;
  v_def_enabled JSONB := '{"MD":true,"WD":true,"XD":true,"MS":true,"WS":false}'::jsonb;
  v_code        TEXT;
  v_item        JSONB;
  v_found       JSONB;
  v_legacy      JSONB := p_cfg -> 'part1_slots';
  v_has_arr     BOOLEAN := (jsonb_typeof(p_cfg -> 'part1_categories') = 'array' AND jsonb_array_length(p_cfg -> 'part1_categories') > 0);
  v_slots       INTEGER;
  v_enabled     BOOLEAN;
  v_mode        TEXT;
  v_pts         INTEGER;
  v_label       TEXT;
  v_out         JSONB := '[]'::jsonb;
BEGIN
  FOREACH v_code IN ARRAY v_codes LOOP
    IF v_has_arr THEN
      v_found := NULL;
      FOR v_item IN SELECT * FROM jsonb_array_elements(p_cfg -> 'part1_categories') LOOP
        IF UPPER(COALESCE(v_item ->> 'code', '')) = v_code THEN
          v_found := v_item;
          EXIT;
        END IF;
      END LOOP;

      IF v_found IS NOT NULL THEN
        v_enabled := COALESCE((v_found ->> 'enabled')::boolean, true);
        v_slots := LEAST(10, GREATEST(1, COALESCE(NULLIF(v_found ->> 'slots_per_club', '')::integer, (v_def_slots ->> v_code)::integer)));
        v_mode := CASE WHEN COALESCE(v_found ->> 'pairing_mode', 'full_cross') = 'paired_1v1' THEN 'paired_1v1' ELSE 'full_cross' END;
        v_pts := LEAST(5, GREATEST(1, COALESCE(NULLIF(v_found ->> 'points_per_win', '')::integer, 1)));
        v_label := COALESCE(NULLIF(BTRIM(v_found ->> 'label'), ''), v_labels ->> v_code);
      ELSE
        v_enabled := false;
        v_slots := (v_def_slots ->> v_code)::integer;
        v_mode := 'full_cross';
        v_pts := 1;
        v_label := v_labels ->> v_code;
      END IF;
    ELSIF jsonb_typeof(v_legacy) = 'object' THEN
      v_slots := COALESCE(NULLIF(v_legacy ->> v_code, '')::integer, CASE WHEN v_code = 'WS' THEN 0 ELSE (v_def_slots ->> v_code)::integer END);
      v_enabled := v_slots > 0;
      v_slots := LEAST(10, GREATEST(1, CASE WHEN v_enabled THEN v_slots ELSE (v_def_slots ->> v_code)::integer END));
      v_mode := 'full_cross';
      v_pts := 1;
      v_label := v_labels ->> v_code;
    ELSE
      v_enabled := (v_def_enabled ->> v_code)::boolean;
      v_slots := (v_def_slots ->> v_code)::integer;
      v_mode := 'full_cross';
      v_pts := 1;
      v_label := v_labels ->> v_code;
    END IF;

    v_out := v_out || jsonb_build_array(
      jsonb_build_object(
        'code', v_code,
        'label', v_label,
        'enabled', v_enabled,
        'slots_per_club', v_slots,
        'pairing_mode', v_mode,
        'points_per_win', v_pts
      )
    );
  END LOOP;

  RETURN v_out;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Internal helper: recompute parent match summary dynamically
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._recompute_club_battle_parent(p_parent_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent           RECORD;
  v_cat              RECORD;
  v_cfg              JSONB;
  v_p1_cats          JSONB;
  v_cat_item         JSONB;
  v_pts_map          JSONB := '{}'::jsonb;
  v_sub              RECORD;
  v_code_prefix      TEXT;
  v_weight           INTEGER;
  v_p1_total         INTEGER := 0;
  v_p1_done          INTEGER := 0;
  v_p1_cancelled     INTEGER := 0;
  v_p1_max_pts       INTEGER := 0;
  v_p1_wins_a        INTEGER := 0;
  v_p1_wins_b        INTEGER := 0;
  v_p1_diff_a        INTEGER := 0;
  v_tb_enabled       BOOLEAN := true;
  v_bonus_pts        INTEGER := 5;
  v_tb               RECORD;
  v_tb_status        TEXT := 'scheduled';
  v_tb_done          BOOLEAN := false;
  v_tb_bonus_a       INTEGER := 0;
  v_tb_bonus_b       INTEGER := 0;
  v_extra            RECORD;
  v_has_extra        BOOLEAN := false;
  v_total_a          INTEGER := 0;
  v_total_b          INTEGER := 0;
  v_all_done         BOOLEAN := false;
  v_parent_done      BOOLEAN := false;
  v_parent_winner_id UUID := NULL;
  v_parent_loser_id  UUID := NULL;
  v_resolution_note  TEXT := NULL;
  v_tiebreak_mode    TEXT := 'part1_point_diff';
BEGIN
  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = p_parent_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
  END IF;

  SELECT * INTO v_cat
  FROM public.categories
  WHERE id = v_parent.category_id;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  v_p1_cats := public._resolve_club_battle_part1_categories(v_cfg);

  FOR v_cat_item IN SELECT * FROM jsonb_array_elements(v_p1_cats) LOOP
    v_pts_map := v_pts_map || jsonb_build_object(
      v_cat_item ->> 'code',
      COALESCE((v_cat_item ->> 'points_per_win')::integer, 1)
    );
  END LOOP;

  FOR v_sub IN
    SELECT *
    FROM public.team_sub_matches
    WHERE parent_match_id = v_parent.id
      AND sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11')
    ORDER BY slot_order ASC
  LOOP
    IF v_sub.status = 'cancelled' THEN
      v_p1_cancelled := v_p1_cancelled + 1;
      CONTINUE;
    END IF;

    v_p1_total := v_p1_total + 1;

    v_code_prefix := CASE
      WHEN v_sub.sub_code LIKE 'MD%' THEN 'MD'
      WHEN v_sub.sub_code LIKE 'WD%' THEN 'WD'
      WHEN v_sub.sub_code LIKE 'XD%' THEN 'XD'
      WHEN v_sub.sub_code LIKE 'MS%' THEN 'MS'
      WHEN v_sub.sub_code LIKE 'WS%' THEN 'WS'
      ELSE 'MD'
    END;

    v_weight := GREATEST(1, COALESCE(
      NULLIF(v_sub.live_state ->> 'points_per_win', '')::integer,
      NULLIF(v_pts_map ->> v_code_prefix, '')::integer,
      1
    ));

    v_p1_max_pts := v_p1_max_pts + v_weight;

    IF v_sub.status IN ('confirmed', 'walkover') THEN
      v_p1_done := v_p1_done + 1;
      IF v_sub.winner_side = 'a' THEN
        v_p1_wins_a := v_p1_wins_a + v_weight;
      ELSIF v_sub.winner_side = 'b' THEN
        v_p1_wins_b := v_p1_wins_b + v_weight;
      END IF;
      v_p1_diff_a := v_p1_diff_a + (COALESCE(v_sub.score_a, 0) - COALESCE(v_sub.score_b, 0));
    END IF;
  END LOOP;

  v_tb_enabled := COALESCE((v_cfg #>> '{part2_team_battle,enabled}')::boolean, true);
  v_bonus_pts := CASE WHEN v_tb_enabled THEN COALESCE((v_cfg #>> '{part2_team_battle,bonus_points}')::int, 5) ELSE 0 END;
  v_tiebreak_mode := COALESCE(
    NULLIF(v_cfg #>> '{part2_team_battle,tiebreak_on_draw}', ''),
    NULLIF(v_cfg ->> 'tiebreak_18_18', ''),
    'part1_point_diff'
  );

  IF v_tb_enabled THEN
    SELECT * INTO v_tb
    FROM public.team_sub_matches
    WHERE parent_match_id = v_parent.id
      AND sub_code = 'TEAM_BATTLE_75'
    LIMIT 1;

    IF FOUND THEN
      v_tb_status := COALESCE(v_tb.status, 'scheduled');
      v_tb_done := v_tb.status IN ('confirmed', 'walkover');
    END IF;
    IF v_tb_done THEN
      v_tb_bonus_a := CASE WHEN v_tb.winner_side = 'a' THEN v_bonus_pts ELSE 0 END;
      v_tb_bonus_b := CASE WHEN v_tb.winner_side = 'b' THEN v_bonus_pts ELSE 0 END;
    END IF;
  ELSE
    v_tb_status := 'scheduled';
    v_tb_done := true;
    v_tb_bonus_a := 0;
    v_tb_bonus_b := 0;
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
      v_resolution_note := CASE
        WHEN v_tb_enabled THEN format('Thắng chung cuộc %s–%s điểm (Phần 1: %s–%s, Team Battle +%sđ)', v_total_a, v_total_b, v_p1_wins_a, v_p1_wins_b, v_tb_bonus_a)
        ELSE format('Thắng chung cuộc %s–%s điểm (Phần 1)', v_total_a, v_total_b)
      END;
    ELSIF v_total_b > v_total_a THEN
      v_parent_done := true;
      v_parent_winner_id := v_parent.team2_id;
      v_parent_loser_id := v_parent.team1_id;
      v_resolution_note := CASE
        WHEN v_tb_enabled THEN format('Thắng chung cuộc %s–%s điểm (Phần 1: %s–%s, Team Battle +%sđ)', v_total_b, v_total_a, v_p1_wins_b, v_p1_wins_a, v_tb_bonus_b)
        ELSE format('Thắng chung cuộc %s–%s điểm (Phần 1)', v_total_b, v_total_a)
      END;
    ELSE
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
            v_parent.id, v_parent.category_id, v_parent.tournament_id, v_cat.club_id, 99,
            'EXTRA_RALLY_11', '⚡ Rally Phụ Chạm 11 (Phân Định Hòa)', 'team_battle_rally', true,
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
      status = CASE
        WHEN v_parent_done THEN 'completed'::public.match_status
        WHEN v_p1_done > 0 OR (v_tb_enabled AND v_tb_status IN ('in_progress', 'confirmed', 'walkover')) THEN 'in_progress'::public.match_status
        ELSE 'scheduled'::public.match_status
      END,
      completed_at = CASE WHEN v_parent_done THEN COALESCE(completed_at, now()) ELSE NULL END,
      resolution_note = v_resolution_note,
      lineup_state = COALESCE(lineup_state, '{}'::jsonb) || jsonb_build_object(
        'format', 'club_vs_club_battle',
        'part1_done', v_p1_done,
        'part1_total', v_p1_total,
        'part1_cancelled', v_p1_cancelled,
        'part1_max_points', v_p1_max_pts,
        'part1_wins_a', v_p1_wins_a,
        'part1_wins_b', v_p1_wins_b,
        'part1_diff_a', v_p1_diff_a,
        'part2_enabled', v_tb_enabled,
        'part2_done', v_tb_done,
        'part2_bonus_a', v_tb_bonus_a,
        'part2_bonus_b', v_tb_bonus_b,
        'max_total_points', v_p1_max_pts + v_bonus_pts,
        'total_points_a', v_total_a,
        'total_points_b', v_total_b
      )
  WHERE id = v_parent.id;

  RETURN jsonb_build_object(
    'team_score_a', v_total_a,
    'team_score_b', v_total_b,
    'part1_wins_a', v_p1_wins_a,
    'part1_wins_b', v_p1_wins_b,
    'part1_total', v_p1_total,
    'part1_cancelled', v_p1_cancelled,
    'part2_bonus_a', v_tb_bonus_a,
    'part2_bonus_b', v_tb_bonus_b,
    'max_total_points', v_p1_max_pts + v_bonus_pts,
    'parent_completed', v_parent_done,
    'parent_winner_id', v_parent_winner_id,
    'resolution_note', v_resolution_note
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. RPC: update_club_battle_config (full dynamic BTC settings before lock)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_club_battle_config(
  p_event_id           UUID,
  p_club_battle_config JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid           UUID := (SELECT auth.uid());
  v_cat           RECORD;
  v_old_cfg       JSONB;
  v_in            JSONB := COALESCE(p_club_battle_config, '{}'::jsonb);
  v_old_p1        JSONB;
  v_next_p1       JSONB;
  v_p1_locked     BOOLEAN := false;
  v_old_max_cats  TEXT;
  v_in_max_cats   TEXT;
  v_next_max_cats JSONB;
  v_old_p2        JSONB;
  v_in_p2         JSONB;
  v_next_p2       JSONB;
  v_tb            RECORD;
  v_tb_id         UUID := NULL;
  v_tb_started    BOOLEAN := false;
  v_parent_id     UUID := NULL;
  v_tb_enabled    BOOLEAN;
  v_turn_rule     TEXT;
  v_pts_per_turn  INTEGER;
  v_target_score  INTEGER;
  v_bonus_pts     INTEGER;
  v_tiebreak      TEXT;
  v_rotation      JSONB := '[]'::jsonb;
  v_rot_elem      TEXT;
  v_legacy_slots  JSONB := '{}'::jsonb;
  v_item          JSONB;
  v_next_cfg      JSONB;
  v_max_slot_ord  INTEGER := 0;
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

  v_old_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  IF COALESCE(v_old_cfg ->> 'format_preset', '') <> 'club_vs_club_battle' THEN
    RAISE EXCEPTION 'NOT_CLUB_BATTLE_EVENT';
  END IF;

  v_old_p1 := public._resolve_club_battle_part1_categories(v_old_cfg);
  v_next_p1 := CASE
    WHEN v_in ? 'part1_categories' OR v_in ? 'part1_slots'
      THEN public._resolve_club_battle_part1_categories(v_in)
    ELSE v_old_p1
  END;

  v_old_max_cats := CASE
    WHEN (v_old_cfg ? 'max_categories_per_player') AND (v_old_cfg ->> 'max_categories_per_player') IS NULL THEN 'NULL'
    ELSE GREATEST(1, COALESCE((v_old_cfg ->> 'max_categories_per_player')::int, 2))::text
  END;

  IF v_in ? 'max_categories_per_player' THEN
    IF (v_in ->> 'max_categories_per_player') IS NULL THEN
      v_next_max_cats := 'null'::jsonb;
      v_in_max_cats := 'NULL';
    ELSE
      v_next_max_cats := to_jsonb(LEAST(5, GREATEST(1, COALESCE((v_in ->> 'max_categories_per_player')::int, 2))));
      v_in_max_cats := (v_next_max_cats #>> '{}');
    END IF;
  ELSE
    v_next_max_cats := CASE WHEN v_old_max_cats = 'NULL' THEN 'null'::jsonb ELSE to_jsonb(v_old_max_cats::int) END;
    v_in_max_cats := v_old_max_cats;
  END IF;

  -- Check Part 1 lock if schedule already has results / matches in progress
  SELECT EXISTS (
    SELECT 1 FROM public.team_sub_matches
    WHERE event_id = p_event_id
      AND sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11')
      AND status IN ('in_progress', 'submitted', 'confirmed', 'walkover')
  ) INTO v_p1_locked;

  IF v_p1_locked AND (v_next_p1 IS DISTINCT FROM v_old_p1 OR v_in_max_cats IS DISTINCT FROM v_old_max_cats) THEN
    RAISE EXCEPTION 'PART1_SCHEDULE_LOCKED';
  END IF;

  -- Resolve Part 2 settings
  v_old_p2 := COALESCE(v_old_cfg -> 'part2_team_battle', '{}'::jsonb);
  v_in_p2 := COALESCE(v_in -> 'part2_team_battle', v_old_p2);

  v_tb_enabled := COALESCE((v_in_p2 ->> 'enabled')::boolean, (v_old_p2 ->> 'enabled')::boolean, true);
  v_turn_rule := CASE
    WHEN COALESCE(v_in_p2 ->> 'turn_rule', v_old_p2 ->> 'turn_rule', 'fixed_milestone') = 'delta_per_turn' THEN 'delta_per_turn'
    ELSE 'fixed_milestone'
  END;
  v_pts_per_turn := LEAST(25, GREATEST(1, COALESCE(NULLIF(v_in_p2 ->> 'points_per_turn', '')::int, NULLIF(v_old_p2 ->> 'points_per_turn', '')::int, 5)));
  v_target_score := LEAST(100, GREATEST(20, COALESCE(NULLIF(v_in_p2 ->> 'target_score', '')::int, NULLIF(v_old_p2 ->> 'target_score', '')::int, 75)));
  v_bonus_pts := LEAST(20, GREATEST(1, COALESCE(NULLIF(v_in_p2 ->> 'bonus_points', '')::int, NULLIF(v_old_p2 ->> 'bonus_points', '')::int, 5)));

  v_tiebreak := COALESCE(
    NULLIF(v_in_p2 ->> 'tiebreak_on_draw', ''),
    NULLIF(v_in ->> 'tiebreak_18_18', ''),
    NULLIF(v_old_p2 ->> 'tiebreak_on_draw', ''),
    NULLIF(v_old_cfg ->> 'tiebreak_18_18', ''),
    'part1_point_diff'
  );
  IF v_tiebreak NOT IN ('part1_point_diff', 'extra_rally_11', 'shared_draw') THEN
    v_tiebreak := 'part1_point_diff';
  END IF;

  IF jsonb_typeof(v_in_p2 -> 'rotation') = 'array' AND jsonb_array_length(v_in_p2 -> 'rotation') > 0 THEN
    FOR v_rot_elem IN SELECT * FROM jsonb_array_elements_text(v_in_p2 -> 'rotation') LOOP
      IF v_rot_elem IN ('MD', 'XD1', 'XD2', 'WD', 'MS', 'WS') THEN
        v_rotation := v_rotation || jsonb_build_array(v_rot_elem);
      END IF;
    END LOOP;
  ELSIF jsonb_typeof(v_old_p2 -> 'rotation') = 'array' AND jsonb_array_length(v_old_p2 -> 'rotation') > 0 THEN
    v_rotation := v_old_p2 -> 'rotation';
  END IF;
  IF jsonb_array_length(v_rotation) = 0 THEN
    v_rotation := '["MD","XD1","XD2","WD","MS","WS"]'::jsonb;
  END IF;

  v_next_p2 := jsonb_build_object(
    'enabled', v_tb_enabled,
    'turn_rule', v_turn_rule,
    'points_per_turn', v_pts_per_turn,
    'target_score', v_target_score,
    'bonus_points', v_bonus_pts,
    'scoring_mode', 'rally',
    'rotation', v_rotation,
    'tiebreak_on_draw', v_tiebreak
  );

  SELECT * INTO v_tb
  FROM public.team_sub_matches
  WHERE event_id = p_event_id AND sub_code = 'TEAM_BATTLE_75'
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    v_tb_id := v_tb.id;
    v_tb_started := COALESCE(v_tb.score_a, 0) > 0
      OR COALESCE(v_tb.score_b, 0) > 0
      OR v_tb.status NOT IN ('scheduled', 'calling');
  END IF;

  IF v_tb_started THEN
    IF v_next_p2 IS DISTINCT FROM jsonb_build_object(
      'enabled', COALESCE((v_old_p2 ->> 'enabled')::boolean, true),
      'turn_rule', CASE WHEN COALESCE(v_old_p2 ->> 'turn_rule', 'fixed_milestone') = 'delta_per_turn' THEN 'delta_per_turn' ELSE 'fixed_milestone' END,
      'points_per_turn', LEAST(25, GREATEST(1, COALESCE(NULLIF(v_old_p2 ->> 'points_per_turn', '')::int, 5))),
      'target_score', LEAST(100, GREATEST(20, COALESCE(NULLIF(v_old_p2 ->> 'target_score', '')::int, 75))),
      'bonus_points', LEAST(20, GREATEST(1, COALESCE(NULLIF(v_old_p2 ->> 'bonus_points', '')::int, 5))),
      'scoring_mode', 'rally',
      'rotation', CASE WHEN jsonb_typeof(v_old_p2 -> 'rotation') = 'array' AND jsonb_array_length(v_old_p2 -> 'rotation') > 0 THEN v_old_p2 -> 'rotation' ELSE '["MD","XD1","XD2","WD","MS","WS"]'::jsonb END,
      'tiebreak_on_draw', COALESCE(NULLIF(v_old_p2 ->> 'tiebreak_on_draw', ''), NULLIF(v_old_cfg ->> 'tiebreak_18_18', ''), 'part1_point_diff')
    ) THEN
      RAISE EXCEPTION 'TEAM_BATTLE_ALREADY_STARTED';
    END IF;
  END IF;

  -- Build legacy part1_slots mirror
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_next_p1) LOOP
    IF (v_item ->> 'code') <> 'WS' OR (v_item ->> 'enabled')::boolean THEN
      v_legacy_slots := v_legacy_slots || jsonb_build_object(
        v_item ->> 'code',
        CASE WHEN (v_item ->> 'enabled')::boolean THEN (v_item ->> 'slots_per_club')::int ELSE 0 END
      );
    END IF;
  END LOOP;

  v_next_cfg := jsonb_build_object(
    'enabled', true,
    'format_preset', 'club_vs_club_battle',
    'part1_categories', v_next_p1,
    'part1_slots', v_legacy_slots,
    'max_categories_per_player', v_next_max_cats,
    'part1_target_score', LEAST(21, GREATEST(7, COALESCE(NULLIF(v_in ->> 'part1_target_score', '')::int, NULLIF(v_old_cfg ->> 'part1_target_score', '')::int, 11))),
    'part1_win_by_two', COALESCE((v_in ->> 'part1_win_by_two')::boolean, (v_old_cfg ->> 'part1_win_by_two')::boolean, false),
    'part2_team_battle', v_next_p2,
    'tiebreak_18_18', v_tiebreak
  );

  UPDATE public.categories
  SET club_battle_config = v_next_cfg
  WHERE id = p_event_id;

  -- Keep TEAM_BATTLE_75 row synchronized when schedule already exists
  SELECT id INTO v_parent_id
  FROM public.matches
  WHERE category_id = p_event_id
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_parent_id IS NOT NULL THEN
    IF NOT v_tb_enabled AND v_tb_id IS NOT NULL AND NOT v_tb_started THEN
      DELETE FROM public.team_sub_matches WHERE id = v_tb_id;
    ELSIF v_tb_enabled AND v_tb_id IS NOT NULL THEN
      UPDATE public.team_sub_matches
      SET sub_label = format('🔥 Team Battle Rally %s điểm (+%sđ)', v_target_score, v_bonus_pts),
          updated_at = now()
      WHERE id = v_tb_id;
    ELSIF v_tb_enabled AND v_tb_id IS NULL THEN
      SELECT COALESCE(MAX(slot_order), 0) INTO v_max_slot_ord
      FROM public.team_sub_matches
      WHERE parent_match_id = v_parent_id AND sub_code <> 'EXTRA_RALLY_11';

      INSERT INTO public.team_sub_matches (
        parent_match_id, event_id, tournament_id, club_id, slot_order,
        sub_code, sub_label, category_type, is_tiebreaker,
        team_a_player_ids, team_b_player_ids, status
      )
      VALUES (
        v_parent_id, p_event_id, v_cat.tournament_id, v_cat.club_id, v_max_slot_ord + 1,
        'TEAM_BATTLE_75', format('🔥 Team Battle Rally %s điểm (+%sđ)', v_target_score, v_bonus_pts),
        'team_battle_rally', false, '{}'::uuid[], '{}'::uuid[], 'scheduled'
      );
    END IF;

    PERFORM public._recompute_club_battle_parent(v_parent_id);
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'update_club_battle_config',
    'event',
    p_event_id,
    v_next_cfg
  );

  RETURN jsonb_build_object(
    'ok', true,
    'event_id', p_event_id,
    'club_battle_config', v_next_cfg
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_club_battle_config(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_club_battle_config(UUID, JSONB) TO authenticated;

-- Keep update_club_battle_part2_config aligned (delegates cleanly via existing club_battle_config merge)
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
  v_cat     RECORD;
  v_old_cfg JSONB;
  v_old_p2  JSONB;
  v_merged  JSONB;
BEGIN
  SELECT club_battle_config, team_battle_config
  INTO v_cat
  FROM public.categories
  WHERE id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  v_old_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  v_old_p2 := COALESCE(v_old_cfg -> 'part2_team_battle', '{}'::jsonb);
  v_merged := v_old_cfg || jsonb_build_object(
    'part2_team_battle', v_old_p2 || COALESCE(p_part2_config, '{}'::jsonb),
    'tiebreak_18_18', COALESCE(
      NULLIF(COALESCE(p_part2_config, '{}'::jsonb) ->> 'tiebreak_on_draw', ''),
      NULLIF(v_old_p2 ->> 'tiebreak_on_draw', ''),
      NULLIF(v_old_cfg ->> 'tiebreak_18_18', ''),
      'part1_point_diff'
    )
  );

  RETURN public.update_club_battle_config(p_event_id, v_merged);
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Update save_club_battle_lineup for dynamic part1_categories & nullable cap
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_club_battle_lineup(
  p_event_id       UUID,
  p_team_id        UUID DEFAULT NULL,
  p_team_name      TEXT DEFAULT NULL,
  p_roster_players JSONB DEFAULT '[]'::jsonb,
  p_lineup_slots   JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid                 UUID := (SELECT auth.uid());
  v_cat                 RECORD;
  v_cfg                 JSONB;
  v_p1_cats             JSONB;
  v_cat_cfg             JSONB;
  v_is_btc              BOOLEAN := false;
  v_team_id             UUID := p_team_id;
  v_clean_team_name     TEXT := NULLIF(BTRIM(COALESCE(p_team_name, '')), '');
  v_active_team_count   INTEGER := 0;
  v_max_cats            INTEGER := 2;
  v_item                JSONB;
  v_in_id_text          TEXT;
  v_in_pid              UUID;
  v_in_name             TEXT;
  v_in_gender           public.gender_type;
  v_resolved_pid        UUID;
  v_resolved_profile_id UUID;
  v_resolved_roster     JSONB := '[]'::jsonb;
  v_id_map              JSONB := '{}'::jsonb;
  v_gender_map          JSONB := '{}'::jsonb;
  v_name_map            JSONB := '{}'::jsonb;
  v_slot_key            TEXT;
  v_cat_code            TEXT;
  v_slots_count         INTEGER;
  v_slot_i              INTEGER;
  v_req_size            INTEGER;
  v_req_males           INTEGER;
  v_req_females         INTEGER;
  v_raw_arr             JSONB;
  v_elem                TEXT;
  v_mapped_pid          TEXT;
  v_slot_pids           TEXT[];
  v_resolved_slots      JSONB := '{}'::jsonb;
  v_males               INTEGER;
  v_females             INTEGER;
  v_pair_key            TEXT;
  v_seen_pairs          JSONB := '{}'::jsonb;
  v_seen_arr            JSONB;
  v_player_cats         JSONB := '{}'::jsonb;
  v_cur_cats            JSONB;
  v_cat_count           INTEGER;
  v_idx                 INTEGER := 0;
  v_existing_locked     BOOLEAN := false;
  v_any_slot            BOOLEAN := false;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_event_id::text));

  SELECT
    c.id,
    c.tournament_id,
    c.team_battle_config,
    c.club_battle_config,
    t.club_id,
    t.status AS tournament_status
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  IF COALESCE(v_cfg ->> 'format_preset', '') <> 'club_vs_club_battle' THEN
    RAISE EXCEPTION 'NOT_CLUB_BATTLE_EVENT';
  END IF;

  v_is_btc := v_uid IS NOT NULL AND (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  );

  IF NOT v_is_btc AND v_cat.tournament_status <> 'registration' THEN
    RAISE EXCEPTION 'TOURNAMENT_REGISTRATION_CLOSED';
  END IF;

  IF (v_cfg ? 'max_categories_per_player') AND (v_cfg ->> 'max_categories_per_player') IS NULL THEN
    v_max_cats := NULL;
  ELSE
    v_max_cats := GREATEST(1, COALESCE((v_cfg ->> 'max_categories_per_player')::int, 2));
  END IF;

  v_p1_cats := public._resolve_club_battle_part1_categories(v_cfg);

  IF v_team_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_active_team_count
    FROM public.teams
    WHERE id = v_team_id AND category_id = p_event_id AND withdrawn = false;
    IF v_active_team_count = 0 THEN
      RAISE EXCEPTION 'TEAM_NOT_FOUND';
    END IF;

    SELECT COALESCE(lineup_locked, false) INTO v_existing_locked
    FROM public.club_battle_rosters
    WHERE event_id = p_event_id AND team_id = v_team_id;

    IF COALESCE(v_existing_locked, false) AND NOT v_is_btc THEN
      RAISE EXCEPTION 'LINEUP_LOCKED_BY_BTC';
    END IF;

    IF v_clean_team_name IS NOT NULL THEN
      UPDATE public.teams
      SET name = v_clean_team_name
      WHERE id = v_team_id;
    ELSE
      SELECT name INTO v_clean_team_name FROM public.teams WHERE id = v_team_id;
    END IF;
  ELSE
    SELECT COUNT(*)::int INTO v_active_team_count
    FROM public.teams
    WHERE category_id = p_event_id AND withdrawn = false;

    IF v_active_team_count >= 2 THEN
      RAISE EXCEPTION 'MAX_TWO_CLUB_TEAMS';
    END IF;

    IF v_clean_team_name IS NULL THEN
      v_clean_team_name := CASE WHEN v_active_team_count = 0 THEN 'CLB Đội Nhà' ELSE 'CLB Đội Khách' END;
    END IF;

    INSERT INTO public.teams (category_id, tournament_id, name, seed, is_fixed_pair)
    VALUES (p_event_id, v_cat.tournament_id, v_clean_team_name, v_active_team_count + 1, true)
    RETURNING id INTO v_team_id;
  END IF;

  IF p_roster_players IS NULL OR jsonb_typeof(p_roster_players) <> 'array' OR jsonb_array_length(p_roster_players) = 0 THEN
    RAISE EXCEPTION 'ROSTER_EMPTY';
  END IF;

  UPDATE public.team_roster SET is_active = false WHERE team_id = v_team_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_roster_players) LOOP
    v_idx := v_idx + 1;
    v_in_id_text := NULLIF(BTRIM(COALESCE(v_item ->> 'player_id', v_item ->> 'playerId', v_item ->> 'temp_id', '')), '');
    v_in_name := NULLIF(BTRIM(COALESCE(v_item ->> 'name', '')), '');
    IF v_in_name IS NULL THEN
      RAISE EXCEPTION 'PLAYER_NAME_REQUIRED';
    END IF;

    v_in_gender := CASE LOWER(COALESCE(v_item ->> 'gender', 'male'))
      WHEN 'female' THEN 'female'::public.gender_type
      WHEN 'other' THEN 'other'::public.gender_type
      ELSE 'male'::public.gender_type
    END;

    v_resolved_pid := NULL;
    v_resolved_profile_id := NULL;

    IF v_in_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_in_pid := v_in_id_text::uuid;
      SELECT id, profile_id INTO v_resolved_pid, v_resolved_profile_id
      FROM public.players
      WHERE id = v_in_pid;
    END IF;

    IF v_resolved_pid IS NULL THEN
      INSERT INTO public.players (club_id, name, gender)
      VALUES (v_cat.club_id, v_in_name, v_in_gender)
      RETURNING id, profile_id INTO v_resolved_pid, v_resolved_profile_id;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.team_roster
      WHERE team_id = v_team_id AND player_id = v_resolved_pid
    ) THEN
      UPDATE public.team_roster
      SET player_name = v_in_name,
          gender = v_in_gender,
          profile_id = v_resolved_profile_id,
          role = CASE WHEN v_idx = 1 THEN 'captain' ELSE 'member' END,
          is_active = true
      WHERE team_id = v_team_id AND player_id = v_resolved_pid;
    ELSE
      INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, role, is_active)
      VALUES (
        v_team_id,
        v_resolved_pid,
        v_resolved_profile_id,
        v_in_name,
        v_in_gender,
        CASE WHEN v_idx = 1 THEN 'captain' ELSE 'member' END,
        true
      );
    END IF;

    IF v_in_id_text IS NOT NULL THEN
      v_id_map := v_id_map || jsonb_build_object(v_in_id_text, v_resolved_pid::text);
    END IF;
    v_id_map := v_id_map || jsonb_build_object(v_resolved_pid::text, v_resolved_pid::text);
    v_gender_map := v_gender_map || jsonb_build_object(v_resolved_pid::text, v_in_gender::text);
    v_name_map := v_name_map || jsonb_build_object(v_resolved_pid::text, v_in_name);

    v_resolved_roster := v_resolved_roster || jsonb_build_array(
      jsonb_build_object(
        'player_id', v_resolved_pid,
        'name', v_in_name,
        'gender', v_in_gender::text
      )
    );
  END LOOP;

  -- Dynamically validate all enabled Part 1 category slots
  FOR v_cat_cfg IN SELECT * FROM jsonb_array_elements(v_p1_cats) LOOP
    IF NOT COALESCE((v_cat_cfg ->> 'enabled')::boolean, false) THEN
      CONTINUE;
    END IF;

    v_cat_code := v_cat_cfg ->> 'code';
    v_slots_count := LEAST(10, GREATEST(1, COALESCE((v_cat_cfg ->> 'slots_per_club')::int, 1)));
    v_req_size := CASE WHEN v_cat_code IN ('MS', 'WS') THEN 1 ELSE 2 END;
    v_req_males := CASE
      WHEN v_cat_code = 'MD' THEN 2
      WHEN v_cat_code = 'XD' THEN 1
      WHEN v_cat_code = 'MS' THEN 1
      ELSE 0
    END;
    v_req_females := CASE
      WHEN v_cat_code = 'WD' THEN 2
      WHEN v_cat_code = 'XD' THEN 1
      WHEN v_cat_code = 'WS' THEN 1
      ELSE 0
    END;

    FOR v_slot_i IN 1..v_slots_count LOOP
      v_any_slot := true;
      v_slot_key := v_cat_code || v_slot_i::text;

      v_raw_arr := COALESCE(p_lineup_slots -> v_slot_key, '[]'::jsonb);
      IF jsonb_typeof(v_raw_arr) <> 'array' THEN
        RAISE EXCEPTION 'SLOT_INCOMPLETE:%', v_slot_key;
      END IF;

      v_slot_pids := '{}'::text[];
      v_males := 0;
      v_females := 0;

      FOR v_elem IN SELECT * FROM jsonb_array_elements_text(v_raw_arr) LOOP
        v_mapped_pid := COALESCE(v_id_map ->> v_elem, NULL);
        IF v_mapped_pid IS NULL THEN
          RAISE EXCEPTION 'INVALID_PLAYER:%', v_slot_key;
        END IF;
        v_slot_pids := array_append(v_slot_pids, v_mapped_pid);
        IF (v_gender_map ->> v_mapped_pid) = 'male' THEN
          v_males := v_males + 1;
        ELSIF (v_gender_map ->> v_mapped_pid) = 'female' THEN
          v_females := v_females + 1;
        END IF;

        v_cur_cats := COALESCE(v_player_cats -> v_mapped_pid, '[]'::jsonb);
        IF NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(v_cur_cats) cval WHERE cval = v_cat_code
        ) THEN
          v_cur_cats := v_cur_cats || jsonb_build_array(v_cat_code);
          v_player_cats := v_player_cats || jsonb_build_object(v_mapped_pid, v_cur_cats);
        END IF;
      END LOOP;

      IF COALESCE(array_length(v_slot_pids, 1), 0) <> v_req_size THEN
        RAISE EXCEPTION 'SLOT_INCOMPLETE:%', v_slot_key;
      END IF;

      IF v_req_size = 2 AND v_slot_pids[1] = v_slot_pids[2] THEN
        RAISE EXCEPTION 'SELF_PAIRING:%', v_slot_key;
      END IF;

      IF v_males <> v_req_males OR v_females <> v_req_females THEN
        RAISE EXCEPTION 'GENDER_MISMATCH:%', v_slot_key;
      END IF;

      IF v_req_size = 2 AND v_slot_pids[1] > v_slot_pids[2] THEN
        v_pair_key := v_slot_pids[2] || ':' || v_slot_pids[1];
      ELSE
        v_pair_key := array_to_string(v_slot_pids, ':');
      END IF;

      v_seen_arr := COALESCE(v_seen_pairs -> v_cat_code, '[]'::jsonb);
      IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_seen_arr) pv WHERE pv = v_pair_key) THEN
        RAISE EXCEPTION 'DUPLICATE_PAIR:%', v_slot_key;
      END IF;
      v_seen_pairs := v_seen_pairs || jsonb_build_object(v_cat_code, v_seen_arr || jsonb_build_array(v_pair_key));

      v_resolved_slots := v_resolved_slots || jsonb_build_object(v_slot_key, to_jsonb(v_slot_pids));
    END LOOP;
  END LOOP;

  IF NOT v_any_slot THEN
    RAISE EXCEPTION 'PART1_EMPTY';
  END IF;

  IF v_max_cats IS NOT NULL THEN
    FOR v_elem, v_cur_cats IN SELECT key, value FROM jsonb_each(v_player_cats) LOOP
      v_cat_count := jsonb_array_length(v_cur_cats);
      IF v_cat_count > v_max_cats THEN
        RAISE EXCEPTION 'MAX_CATEGORIES_EXCEEDED:%', COALESCE(v_name_map ->> v_elem, v_elem);
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.club_battle_rosters (
    event_id, tournament_id, team_id, roster_players, lineup_slots, updated_by, updated_at
  )
  VALUES (
    p_event_id, v_cat.tournament_id, v_team_id, v_resolved_roster, v_resolved_slots, v_uid, now()
  )
  ON CONFLICT (event_id, team_id) DO UPDATE
  SET roster_players = EXCLUDED.roster_players,
      lineup_slots = EXCLUDED.lineup_slots,
      updated_by = EXCLUDED.updated_by,
      updated_at = now();

  IF v_uid IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_cat.club_id,
      v_cat.tournament_id,
      v_uid,
      'save_club_battle_lineup',
      'team',
      v_team_id,
      jsonb_build_object(
        'event_id', p_event_id,
        'team_name', v_clean_team_name,
        'roster_count', jsonb_array_length(v_resolved_roster)
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'team_id', v_team_id,
    'team_name', v_clean_team_name,
    'roster_players', v_resolved_roster,
    'lineup_slots', v_resolved_slots
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Update generate_club_battle_schedule dynamically (`full_cross` & `paired_1v1`, optional Part 2)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_club_battle_schedule(
  p_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid           UUID := (SELECT auth.uid());
  v_cat           RECORD;
  v_cfg           JSONB;
  v_p1_cats       JSONB;
  v_cat_cfg       JSONB;
  v_team_a        RECORD;
  v_team_b        RECORD;
  v_roster_a      RECORD;
  v_roster_b      RECORD;
  v_parent_id     UUID;
  v_has_played    BOOLEAN := false;
  v_slot_order    INTEGER := 0;
  v_part1_count   INTEGER := 0;
  v_max_cat_steps INTEGER := 0;
  v_step          INTEGER;
  v_cat_steps     INTEGER;
  v_count         INTEGER;
  v_code          TEXT;
  v_label         TEXT;
  v_mode          TEXT;
  v_pts           INTEGER;
  v_cat_type      TEXT;
  v_a_idx         INTEGER;
  v_b_idx         INTEGER;
  v_a_key         TEXT;
  v_b_key         TEXT;
  v_a_pids        UUID[];
  v_b_pids        UUID[];
  v_tb_enabled    BOOLEAN := true;
  v_tb_target     INTEGER := 75;
  v_tb_bonus      INTEGER := 5;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('gen-club-battle-' || p_event_id::text));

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

  v_p1_cats := public._resolve_club_battle_part1_categories(v_cfg);
  v_tb_enabled := COALESCE((v_cfg #>> '{part2_team_battle,enabled}')::boolean, true);
  v_tb_target := LEAST(100, GREATEST(20, COALESCE((v_cfg #>> '{part2_team_battle,target_score}')::int, 75)));
  v_tb_bonus := CASE WHEN v_tb_enabled THEN LEAST(20, GREATEST(1, COALESCE((v_cfg #>> '{part2_team_battle,bonus_points}')::int, 5))) ELSE 0 END;

  SELECT * INTO v_team_a
  FROM public.teams
  WHERE category_id = p_event_id AND withdrawn = false
  ORDER BY COALESCE(seed, 999), created_at ASC
  LIMIT 1 OFFSET 0;

  SELECT * INTO v_team_b
  FROM public.teams
  WHERE category_id = p_event_id AND withdrawn = false
  ORDER BY COALESCE(seed, 999), created_at ASC
  LIMIT 1 OFFSET 1;

  IF v_team_a.id IS NULL OR v_team_b.id IS NULL THEN
    RAISE EXCEPTION 'TWO_CLUB_TEAMS_REQUIRED';
  END IF;

  SELECT * INTO v_roster_a FROM public.club_battle_rosters
  WHERE event_id = p_event_id AND team_id = v_team_a.id;

  SELECT * INTO v_roster_b FROM public.club_battle_rosters
  WHERE event_id = p_event_id AND team_id = v_team_b.id;

  IF v_roster_a.id IS NULL OR v_roster_b.id IS NULL THEN
    RAISE EXCEPTION 'TWO_CLUB_LINEUPS_REQUIRED';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.team_sub_matches
    WHERE event_id = p_event_id
      AND status IN ('in_progress', 'submitted', 'confirmed', 'walkover')
  ) INTO v_has_played;

  IF v_has_played THEN
    RAISE EXCEPTION 'SCHEDULE_ALREADY_HAS_RESULTS';
  END IF;

  SELECT id INTO v_parent_id
  FROM public.matches
  WHERE category_id = p_event_id
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_parent_id IS NOT NULL THEN
    DELETE FROM public.team_sub_matches WHERE parent_match_id = v_parent_id;
    UPDATE public.matches
    SET team1_id = v_team_a.id,
        team2_id = v_team_b.id,
        winner_id = NULL,
        loser_id = NULL,
        status = 'scheduled',
        completed_at = NULL,
        standings_points_a = 0,
        standings_points_b = 0,
        resolution_note = NULL,
        lineup_state = jsonb_build_object(
          'format', 'club_vs_club_battle',
          'team_a_name', v_team_a.name,
          'team_b_name', v_team_b.name,
          'part1_wins_a', 0,
          'part1_wins_b', 0,
          'part2_bonus_a', 0,
          'part2_bonus_b', 0
        )
    WHERE id = v_parent_id;
  ELSE
    INSERT INTO public.matches (
      category_id, tournament_id, round, match_index, team1_id, team2_id, status,
      standings_points_a, standings_points_b, lineup_state
    )
    VALUES (
      p_event_id,
      v_cat.tournament_id,
      1,
      1,
      v_team_a.id,
      v_team_b.id,
      'scheduled',
      0,
      0,
      jsonb_build_object(
        'format', 'club_vs_club_battle',
        'team_a_name', v_team_a.name,
        'team_b_name', v_team_b.name,
        'part1_wins_a', 0,
        'part1_wins_b', 0,
        'part2_bonus_a', 0,
        'part2_bonus_b', 0
      )
    )
    RETURNING id INTO v_parent_id;
  END IF;

  -- Determine max matches in any single enabled category to interleave across categories cleanly
  FOR v_cat_cfg IN SELECT * FROM jsonb_array_elements(v_p1_cats) LOOP
    IF COALESCE((v_cat_cfg ->> 'enabled')::boolean, false) THEN
      v_count := (v_cat_cfg ->> 'slots_per_club')::int;
      v_mode := v_cat_cfg ->> 'pairing_mode';
      v_cat_steps := CASE WHEN v_mode = 'paired_1v1' THEN v_count ELSE v_count * v_count END;
      IF v_cat_steps > v_max_cat_steps THEN
        v_max_cat_steps := v_cat_steps;
      END IF;
    END IF;
  END LOOP;

  IF v_max_cat_steps = 0 THEN
    RAISE EXCEPTION 'PART1_EMPTY';
  END IF;

  FOR v_step IN 0..(v_max_cat_steps - 1) LOOP
    FOR v_cat_cfg IN SELECT * FROM jsonb_array_elements(v_p1_cats) LOOP
      IF NOT COALESCE((v_cat_cfg ->> 'enabled')::boolean, false) THEN
        CONTINUE;
      END IF;

      v_code := v_cat_cfg ->> 'code';
      v_label := COALESCE(NULLIF(v_cat_cfg ->> 'label', ''), v_code);
      v_count := (v_cat_cfg ->> 'slots_per_club')::int;
      v_mode := v_cat_cfg ->> 'pairing_mode';
      v_pts := GREATEST(1, COALESCE((v_cat_cfg ->> 'points_per_win')::int, 1));
      v_cat_steps := CASE WHEN v_mode = 'paired_1v1' THEN v_count ELSE v_count * v_count END;

      IF v_step >= v_cat_steps THEN
        CONTINUE;
      END IF;

      IF v_mode = 'paired_1v1' THEN
        v_a_idx := v_step + 1;
        v_b_idx := v_step + 1;
      ELSE
        v_a_idx := (v_step / v_count) + 1;
        v_b_idx := ((v_step + (v_step / v_count)) % v_count) + 1;
      END IF;

      v_cat_type := CASE v_code
        WHEN 'MD' THEN 'mens_doubles'
        WHEN 'WD' THEN 'womens_doubles'
        WHEN 'XD' THEN 'mixed_doubles'
        WHEN 'MS' THEN 'mens_singles'
        ELSE 'womens_singles'
      END;

      v_a_key := v_code || v_a_idx::text;
      v_b_key := v_code || v_b_idx::text;
      SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_a_pids
      FROM jsonb_array_elements_text(v_roster_a.lineup_slots -> v_a_key) e;
      SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_b_pids
      FROM jsonb_array_elements_text(v_roster_b.lineup_slots -> v_b_key) e;

      v_slot_order := v_slot_order + 1;
      v_part1_count := v_part1_count + 1;

      INSERT INTO public.team_sub_matches (
        parent_match_id, event_id, tournament_id, club_id, slot_order,
        sub_code, sub_label, category_type, is_tiebreaker,
        team_a_player_ids, team_b_player_ids, status, live_state
      )
      VALUES (
        v_parent_id,
        p_event_id,
        v_cat.tournament_id,
        v_cat.club_id,
        v_slot_order,
        v_code || '_' || v_a_idx::text || 'v' || v_b_idx::text,
        v_label || ' ' || v_a_idx::text || ' vs ' || v_label || ' ' || v_b_idx::text,
        v_cat_type,
        false,
        v_a_pids,
        v_b_pids,
        'scheduled',
        jsonb_build_object('points_per_win', v_pts, 'category_code', v_code)
      );
    END LOOP;
  END LOOP;

  IF v_tb_enabled THEN
    v_slot_order := v_slot_order + 1;
    INSERT INTO public.team_sub_matches (
      parent_match_id, event_id, tournament_id, club_id, slot_order,
      sub_code, sub_label, category_type, is_tiebreaker,
      team_a_player_ids, team_b_player_ids, status
    )
    VALUES (
      v_parent_id,
      p_event_id,
      v_cat.tournament_id,
      v_cat.club_id,
      v_slot_order,
      'TEAM_BATTLE_75',
      format('🔥 Team Battle Rally %s điểm (+%sđ)', v_tb_target, v_tb_bonus),
      'team_battle_rally',
      false,
      '{}'::uuid[],
      '{}'::uuid[],
      'scheduled'
    );
  END IF;

  UPDATE public.club_battle_rosters
  SET lineup_locked = true, updated_at = now()
  WHERE event_id = p_event_id;

  PERFORM public._recompute_club_battle_parent(v_parent_id);

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'generate_club_battle_schedule',
    'match',
    v_parent_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'team_a_id', v_team_a.id,
      'team_b_id', v_team_b.id,
      'part1_count', v_part1_count,
      'part2_enabled', v_tb_enabled,
      'total_sub_matches', v_slot_order
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'parent_match_id', v_parent_id,
    'team_a_id', v_team_a.id,
    'team_b_id', v_team_b.id,
    'part1_count', v_part1_count,
    'part2_enabled', v_tb_enabled,
    'total_sub_matches', v_slot_order
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. RPC: add_club_battle_extra_match (BTC adds ad-hoc Part 1 match live)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.add_club_battle_extra_match(
  p_event_id           UUID,
  p_category_code      TEXT,
  p_team_a_player_ids  UUID[],
  p_team_b_player_ids  UUID[],
  p_label              TEXT DEFAULT NULL,
  p_reason             TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid           UUID := (SELECT auth.uid());
  v_cat           RECORD;
  v_cfg           JSONB;
  v_p1_cats       JSONB;
  v_cat_item      JSONB;
  v_parent        RECORD;
  v_code          TEXT := UPPER(BTRIM(COALESCE(p_category_code, '')));
  v_req_size      INTEGER;
  v_cat_type      TEXT;
  v_def_label     TEXT;
  v_pts           INTEGER := 1;
  v_extra_num     INTEGER := 1;
  v_max_slot_ord  INTEGER := 0;
  v_sub_id        UUID;
  v_sub_code      TEXT;
  v_sub_label     TEXT;
  v_clean_reason  TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_summary       JSONB;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  IF v_code NOT IN ('MD', 'WD', 'XD', 'MS', 'WS') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_CODE';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('club-battle-extra-' || p_event_id::text));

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

  SELECT * INTO v_parent
  FROM public.matches
  WHERE category_id = p_event_id
  ORDER BY created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCHEDULE_NOT_GENERATED';
  END IF;

  v_req_size := CASE WHEN v_code IN ('MS', 'WS') THEN 1 ELSE 2 END;
  IF COALESCE(array_length(p_team_a_player_ids, 1), 0) <> v_req_size
     OR COALESCE(array_length(p_team_b_player_ids, 1), 0) <> v_req_size THEN
    RAISE EXCEPTION 'INVALID_PLAYER_COUNT';
  END IF;

  IF v_req_size = 2 AND (
    p_team_a_player_ids[1] = p_team_a_player_ids[2]
    OR p_team_b_player_ids[1] = p_team_b_player_ids[2]
  ) THEN
    RAISE EXCEPTION 'SELF_PAIRING';
  END IF;

  v_p1_cats := public._resolve_club_battle_part1_categories(v_cfg);
  FOR v_cat_item IN SELECT * FROM jsonb_array_elements(v_p1_cats) LOOP
    IF (v_cat_item ->> 'code') = v_code THEN
      v_pts := GREATEST(1, COALESCE((v_cat_item ->> 'points_per_win')::int, 1));
      v_def_label := NULLIF(BTRIM(v_cat_item ->> 'label'), '');
      EXIT;
    END IF;
  END LOOP;

  v_cat_type := CASE v_code
    WHEN 'MD' THEN 'mens_doubles'
    WHEN 'WD' THEN 'womens_doubles'
    WHEN 'XD' THEN 'mixed_doubles'
    WHEN 'MS' THEN 'mens_singles'
    ELSE 'womens_singles'
  END;

  v_def_label := COALESCE(v_def_label, CASE v_code
    WHEN 'MD' THEN 'Đôi nam'
    WHEN 'WD' THEN 'Đôi nữ'
    WHEN 'XD' THEN 'Đôi nam nữ'
    WHEN 'MS' THEN 'Đơn nam'
    ELSE 'Đơn nữ'
  END);

  SELECT COALESCE(COUNT(*), 0) + 1
  INTO v_extra_num
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id
    AND sub_code LIKE (v_code || '_EXTRA_%');

  SELECT COALESCE(MAX(slot_order), 0)
  INTO v_max_slot_ord
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id
    AND sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11');

  -- Shift TEAM_BATTLE_75 / EXTRA_RALLY_11 slot_order forward if needed so slot_order stays unique
  UPDATE public.team_sub_matches
  SET slot_order = slot_order + 1
  WHERE parent_match_id = v_parent.id
    AND slot_order > v_max_slot_ord;

  v_sub_code := v_code || '_EXTRA_' || v_extra_num::text;
  v_sub_label := COALESCE(
    NULLIF(BTRIM(COALESCE(p_label, '')), ''),
    format('%s (Bổ sung #%s)', v_def_label, v_extra_num)
  );

  INSERT INTO public.team_sub_matches (
    parent_match_id, event_id, tournament_id, club_id, slot_order,
    sub_code, sub_label, category_type, is_tiebreaker,
    team_a_player_ids, team_b_player_ids, status, live_state
  )
  VALUES (
    v_parent.id,
    p_event_id,
    v_cat.tournament_id,
    v_cat.club_id,
    v_max_slot_ord + 1,
    v_sub_code,
    v_sub_label,
    v_cat_type,
    false,
    p_team_a_player_ids,
    p_team_b_player_ids,
    'scheduled',
    jsonb_build_object(
      'points_per_win', v_pts,
      'category_code', v_code,
      'is_extra', true,
      'reason', v_clean_reason
    )
  )
  RETURNING id INTO v_sub_id;

  v_summary := public._recompute_club_battle_parent(v_parent.id);

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'add_club_battle_extra_match',
    'sub_match',
    v_sub_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'sub_code', v_sub_code,
      'sub_label', v_sub_label,
      'points_per_win', v_pts,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'sub_match_id', v_sub_id,
    'sub_code', v_sub_code,
    'sub_label', v_sub_label
  ) || v_summary;
END;
$$;

REVOKE ALL ON FUNCTION public.add_club_battle_extra_match(UUID, TEXT, UUID[], UUID[], TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_club_battle_extra_match(UUID, TEXT, UUID[], UUID[], TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. RPC: cancel_club_battle_sub_match (only scheduled/calling matches + reason)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_club_battle_sub_match(
  p_sub_match_id UUID,
  p_reason       TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid          UUID := (SELECT auth.uid());
  v_sub          RECORD;
  v_cat          RECORD;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_summary      JSONB;
BEGIN
  IF p_sub_match_id IS NULL THEN
    RAISE EXCEPTION 'SUB_MATCH_REQUIRED';
  END IF;

  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_sub.event_id;

  IF v_uid IS NULL OR NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_sub.sub_code IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') THEN
    RAISE EXCEPTION 'USE_CONFIG_TO_TOGGLE_TEAM_BATTLE';
  END IF;

  IF v_sub.status NOT IN ('scheduled', 'calling') THEN
    RAISE EXCEPTION 'CANNOT_CANCEL_ACTIVE_OR_FINALIZED_MATCH';
  END IF;

  UPDATE public.team_sub_matches
  SET status = 'cancelled',
      live_state = COALESCE(live_state, '{}'::jsonb) || jsonb_build_object(
        'cancel_reason', v_clean_reason,
        'cancelled_at', now(),
        'cancelled_by', v_uid
      ),
      version = COALESCE(version, 1) + 1,
      updated_at = now()
  WHERE id = p_sub_match_id;

  v_summary := public._recompute_club_battle_parent(v_sub.parent_match_id);

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'cancel_club_battle_sub_match',
    'sub_match',
    p_sub_match_id,
    jsonb_build_object(
      'event_id', v_sub.event_id,
      'sub_code', v_sub.sub_code,
      'sub_label', v_sub.sub_label,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'sub_match_id', p_sub_match_id,
    'status', 'cancelled',
    'reason', v_clean_reason
  ) || v_summary;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_club_battle_sub_match(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_club_battle_sub_match(UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. Update submit_club_battle_score to guard cancelled matches & reuse _recompute_club_battle_parent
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
  v_sub          RECORD;
  v_parent       RECORD;
  v_cat          RECORD;
  v_cfg          JSONB;
  v_ref          RECORD;
  v_authorized   BOOLEAN := false;
  v_target_score INTEGER := 11;
  v_win_by_two   BOOLEAN := false;
  v_hi           INTEGER;
  v_lo           INTEGER;
  v_winner_side  TEXT;
  v_eff_score_a  INTEGER;
  v_eff_score_b  INTEGER;
  v_new_version  INTEGER;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_summary      JSONB;
BEGIN
  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  IF v_sub.status = 'cancelled' THEN
    RAISE EXCEPTION 'CANNOT_SCORE_CANCELLED_MATCH';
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

  IF (v_sub.status IN ('confirmed', 'walkover')) AND v_clean_reason IS NULL AND p_expected_version IS NOT NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);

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
      live_state = CASE
        WHEN p_live_state IS NOT NULL THEN COALESCE(live_state, '{}'::jsonb) || p_live_state
        ELSE live_state
      END,
      version = v_new_version,
      confirmed_by = auth.uid(),
      confirmed_at = now(),
      updated_at = now()
  WHERE id = p_sub_match_id;

  v_summary := public._recompute_club_battle_parent(v_parent.id);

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
        'total_points_a', v_summary ->> 'team_score_a',
        'total_points_b', v_summary ->> 'team_score_b',
        'reason', v_clean_reason
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'sub_match_id', p_sub_match_id,
    'new_version', v_new_version,
    'winner_side', v_winner_side
  ) || v_summary;
END;
$$;

NOTIFY pgrst, 'reload schema';
