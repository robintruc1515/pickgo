-- ============================================================================
-- Migration 153: Auto-Lock Final Team Without Spin (Single Remaining Group)
-- Additive-only:
--   1. Updates _eval_ceremony_progress to support heterogeneous auto_lock turns (4s).
--   2. Updates commit_group_draw_snapshot to reserve 4s for finale auto_lock and persist auto_lock_indices.
--   3. Updates get_public_bracket_and_draw_state so single-group / auto_lock turns immediately
--      reveal group_code & slot_code with skip_spin=true and zero decoyGroupCode.
--   4. Updates admin_control_ceremony_draw so trigger_spin_now never spins an auto_lock turn.
-- ============================================================================

CREATE OR REPLACE FUNCTION public._eval_ceremony_progress(
  p_state JSONB,
  p_now TIMESTAMPTZ DEFAULT now()
) RETURNS TABLE (
  total_teams INTEGER,
  seconds_per_team NUMERIC,
  intro_seconds NUMERIC,
  spin_seconds NUMERIC,
  settle_seconds NUMERIC,
  effective_index INTEGER,
  phase TEXT,
  elapsed_in_turn_sec NUMERIC,
  is_paused BOOLEAN,
  paused_at TIMESTAMPTZ,
  turn_started_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
DECLARE
  v_total INTEGER;
  v_sec_per_team NUMERIC;
  v_intro NUMERIC;
  v_spin NUMERIC;
  v_settle NUMERIC;
  v_auto_lock_sec NUMERIC;
  v_auto_lock_indices INTEGER[] := ARRAY[]::INTEGER[];
  v_stored_idx INTEGER;
  v_is_paused BOOLEAN;
  v_paused_at TIMESTAMPTZ;
  v_turn_started_at TIMESTAMPTZ;
  v_completed_at TEXT;
  v_ref_ts TIMESTAMPTZ;
  v_normal_turn_len NUMERIC;
  v_cur_turn_len NUMERIC;
  v_remaining_elapsed NUMERIC;
  v_eff_idx INTEGER;
  v_in_turn NUMERIC := 0.0;
  v_phase TEXT;
BEGIN
  v_total := GREATEST(1, COALESCE((p_state->>'total_teams')::INTEGER, jsonb_array_length(COALESCE(p_state->'reveal_order_team_ids', '[]'::jsonb)), 1));
  v_sec_per_team := GREATEST(1.0, COALESCE((p_state->>'seconds_per_team')::NUMERIC, 50.0));
  v_intro := GREATEST(0.0, COALESCE((p_state->>'intro_seconds')::NUMERIC, 28.0));
  v_spin := GREATEST(1.0, COALESCE((p_state->>'spin_seconds')::NUMERIC, 9.5));
  v_settle := GREATEST(0.0, COALESCE((p_state->>'settle_seconds')::NUMERIC, 12.5));
  v_auto_lock_sec := CASE
    WHEN v_total >= 2 THEN GREATEST(1.0, COALESCE((p_state->>'auto_lock_seconds')::NUMERIC, 4.0))
    ELSE 0.0
  END;

  IF p_state ? 'auto_lock_indices' AND jsonb_typeof(p_state->'auto_lock_indices') = 'array' THEN
    SELECT COALESCE(array_agg((elem#>>'{}')::INTEGER), ARRAY[]::INTEGER[])
    INTO v_auto_lock_indices
    FROM jsonb_array_elements(p_state->'auto_lock_indices') elem;
  ELSIF v_total >= 2 THEN
    v_auto_lock_indices := ARRAY[v_total - 1];
  END IF;

  v_stored_idx := GREATEST(0, COALESCE((p_state->>'current_index')::INTEGER, 0));
  v_is_paused := COALESCE((p_state->>'is_paused')::BOOLEAN, false);
  v_paused_at := CASE
    WHEN NULLIF(BTRIM(COALESCE(p_state->>'paused_at', '')), '') IS NOT NULL
      THEN (p_state->>'paused_at')::TIMESTAMPTZ
    ELSE NULL
  END;
  v_turn_started_at := CASE
    WHEN NULLIF(BTRIM(COALESCE(p_state->>'current_turn_started_at', '')), '') IS NOT NULL
      THEN (p_state->>'current_turn_started_at')::TIMESTAMPTZ
    ELSE p_now
  END;
  v_completed_at := NULLIF(BTRIM(COALESCE(p_state->>'completed_at', '')), '');

  IF v_completed_at IS NOT NULL OR v_stored_idx >= v_total THEN
    RETURN QUERY SELECT
      v_total, v_sec_per_team, v_intro, v_spin, v_settle,
      v_total, 'finished'::TEXT, 0.0::NUMERIC, false, NULL::TIMESTAMPTZ, v_turn_started_at;
    RETURN;
  END IF;

  v_ref_ts := CASE WHEN v_is_paused AND v_paused_at IS NOT NULL THEN v_paused_at ELSE p_now END;
  v_normal_turn_len := GREATEST(1.0, v_intro + v_spin + v_settle);
  v_remaining_elapsed := GREATEST(0.0, EXTRACT(EPOCH FROM (v_ref_ts - v_turn_started_at)));
  v_eff_idx := v_stored_idx;

  IF v_is_paused THEN
    v_cur_turn_len := CASE
      WHEN v_eff_idx = ANY(v_auto_lock_indices) THEN GREATEST(1.0, v_auto_lock_sec)
      ELSE v_normal_turn_len
    END;
    v_in_turn := LEAST(v_cur_turn_len - 0.001, v_remaining_elapsed);
  ELSE
    WHILE v_eff_idx < v_total LOOP
      v_cur_turn_len := CASE
        WHEN v_eff_idx = ANY(v_auto_lock_indices) THEN GREATEST(1.0, v_auto_lock_sec)
        ELSE v_normal_turn_len
      END;
      IF v_remaining_elapsed < v_cur_turn_len THEN
        v_in_turn := v_remaining_elapsed;
        EXIT;
      END IF;
      v_remaining_elapsed := v_remaining_elapsed - v_cur_turn_len;
      v_eff_idx := v_eff_idx + 1;
      v_in_turn := 0.0;
    END LOOP;
  END IF;

  IF v_eff_idx >= v_total THEN
    RETURN QUERY SELECT
      v_total, v_sec_per_team, v_intro, v_spin, v_settle,
      v_total, 'finished'::TEXT, 0.0::NUMERIC, false, NULL::TIMESTAMPTZ, v_turn_started_at;
    RETURN;
  END IF;

  IF v_eff_idx = ANY(v_auto_lock_indices) THEN
    v_phase := 'auto_lock';
  ELSIF v_in_turn < v_intro THEN
    v_phase := 'intro';
  ELSIF v_in_turn < (v_intro + v_spin) THEN
    v_phase := 'spinning';
  ELSE
    v_phase := 'settled';
  END IF;

  RETURN QUERY SELECT
    v_total, v_sec_per_team, v_intro, v_spin, v_settle,
    v_eff_idx, v_phase, v_in_turn, v_is_paused, v_paused_at, v_turn_started_at;
END;
$$;

REVOKE ALL ON FUNCTION public._eval_ceremony_progress(JSONB, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- Update commit_group_draw_snapshot to store auto_lock_seconds & auto_lock_indices
CREATE OR REPLACE FUNCTION public.commit_group_draw_snapshot(
  p_event_id uuid,
  p_draw_scope text,
  p_group_draw_rule text,
  p_reveal_pace text,
  p_rng_seed text,
  p_locked_entries jsonb,
  p_result_snapshot jsonb,
  p_reason text DEFAULT NULL::text,
  p_ceremony_duration_seconds integer DEFAULT 600,
  p_ceremony_state jsonb DEFAULT NULL::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_has_prior_revealed BOOLEAN := false;
  v_lobby_id UUID;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_clean_reason TEXT := NULLIF(BTRIM(p_reason), '');
  v_pace TEXT := COALESCE(NULLIF(BTRIM(p_reveal_pace), ''), 'dramatic_9_5s');
  v_now TIMESTAMPTZ := now();
  v_duration INTEGER := COALESCE(p_ceremony_duration_seconds, 600);
  v_ceremony_state JSONB := NULL;
  v_order JSONB;
  v_total_teams INTEGER;
  v_spin_turns INTEGER;
  v_auto_lock_sec NUMERIC;
  v_auto_lock_indices JSONB;
  v_sec_per_team NUMERIC;
  v_spin_profile TEXT;
  v_spin_sec NUMERIC;
  v_settle_sec NUMERIC;
  v_intro_sec NUMERIC;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_pace = 'ceremony_10m' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF v_pace = 'ceremony_10m' AND (v_duration < 180 OR v_duration > 1800) THEN
    RAISE EXCEPTION 'INVALID_CEREMONY_DURATION';
  END IF;

  v_duration := GREATEST(60, LEAST(1800, v_duration));

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.draws
    WHERE category_id = p_event_id
      AND draw_scope = p_draw_scope
      AND reveal_status IN ('revealing', 'published')
  ) INTO v_has_prior_revealed;

  IF v_has_prior_revealed AND (v_clean_reason IS NULL OR length(v_clean_reason) < 5) THEN
    RAISE EXCEPTION 'REDRAW_REASON_REQUIRED';
  END IF;

  IF v_pace = 'ceremony_10m' THEN
    IF p_ceremony_state IS NOT NULL
       AND jsonb_typeof(p_ceremony_state->'reveal_order_team_ids') = 'array'
       AND jsonb_array_length(p_ceremony_state->'reveal_order_team_ids') > 0 THEN
      v_order := p_ceremony_state->'reveal_order_team_ids';
    ELSE
      SELECT COALESCE(jsonb_agg(elem->'id'), '[]'::jsonb)
      INTO v_order
      FROM jsonb_array_elements(COALESCE(p_locked_entries, '[]'::jsonb)) elem
      WHERE elem ? 'id';
    END IF;

    v_total_teams := GREATEST(1, COALESCE((p_ceremony_state->>'total_teams')::INTEGER, jsonb_array_length(v_order), 1));
    v_auto_lock_sec := CASE
      WHEN v_total_teams >= 2 THEN COALESCE((p_ceremony_state->>'auto_lock_seconds')::NUMERIC, 4.0)
      ELSE 0.0
    END;
    v_spin_turns := GREATEST(1, CASE WHEN v_total_teams >= 2 THEN v_total_teams - 1 ELSE 1 END);
    v_auto_lock_indices := CASE
      WHEN p_ceremony_state IS NOT NULL AND jsonb_typeof(p_ceremony_state->'auto_lock_indices') = 'array'
        THEN p_ceremony_state->'auto_lock_indices'
      WHEN v_total_teams >= 2 THEN jsonb_build_array(v_total_teams - 1)
      ELSE '[]'::jsonb
    END;

    v_sec_per_team := COALESCE(
      NULLIF((p_ceremony_state->>'seconds_per_team')::NUMERIC, 0),
      ROUND(GREATEST(30.0, v_duration - v_auto_lock_sec) / v_spin_turns, 1)
    );

    IF v_sec_per_team >= 22 THEN
      v_spin_profile := 'dramatic_9_5s';
      v_spin_sec := 9.5;
      v_settle_sec := LEAST(12.5, GREATEST(6.0, ROUND(v_sec_per_team * 0.25, 1)));
      v_intro_sec := GREATEST(3.0, ROUND(v_sec_per_team - v_spin_sec - v_settle_sec, 1));
    ELSE
      v_spin_profile := 'fast_5s';
      v_spin_sec := 5.0;
      v_settle_sec := GREATEST(4.0, ROUND(v_sec_per_team * 0.3, 1));
      v_intro_sec := GREATEST(3.0, ROUND(v_sec_per_team - v_spin_sec - v_settle_sec, 1));
    END IF;

    IF (p_ceremony_state->>'spin_profile') IN ('dramatic_9_5s', 'fast_5s') THEN
      v_spin_profile := p_ceremony_state->>'spin_profile';
    END IF;
    v_spin_sec := COALESCE((p_ceremony_state->>'spin_seconds')::NUMERIC, v_spin_sec);
    v_settle_sec := COALESCE((p_ceremony_state->>'settle_seconds')::NUMERIC, v_settle_sec);
    v_intro_sec := COALESCE((p_ceremony_state->>'intro_seconds')::NUMERIC, v_intro_sec);

    v_ceremony_state := jsonb_build_object(
      'total_teams', v_total_teams,
      'seconds_per_team', v_sec_per_team,
      'intro_seconds', v_intro_sec,
      'spin_seconds', v_spin_sec,
      'settle_seconds', v_settle_sec,
      'auto_lock_seconds', v_auto_lock_sec,
      'auto_lock_indices', v_auto_lock_indices,
      'spin_profile', v_spin_profile,
      'reveal_order_team_ids', v_order,
      'order_mode', COALESCE(p_ceremony_state->>'order_mode', 'random_pot'),
      'current_index', 0,
      'current_turn_started_at', v_now,
      'is_paused', false,
      'paused_at', NULL,
      'total_paused_ms', 0,
      'completed_at', NULL
    );
  END IF;

  SELECT id INTO v_lobby_id
  FROM public.draws
  WHERE category_id = p_event_id
    AND draw_scope = p_draw_scope
    AND is_active = true
    AND reveal_status = 'lobby'
  LIMIT 1;

  IF v_lobby_id IS NOT NULL THEN
    UPDATE public.draws
    SET group_draw_rule = p_group_draw_rule,
        reveal_pace = v_pace,
        rng_seed = p_rng_seed,
        locked_entries_snapshot = COALESCE(p_locked_entries, '[]'::jsonb),
        result_snapshot = COALESCE(p_result_snapshot, '{}'::jsonb),
        ceremony_duration_seconds = v_duration,
        ceremony_state = v_ceremony_state,
        reveal_status = 'revealing',
        reveal_started_at = v_now,
        redraw_reason = v_clean_reason,
        reason = v_clean_reason
    WHERE id = v_lobby_id
    RETURNING id, version_number INTO v_draw_id, v_next_version;
  ELSE
    UPDATE public.draws
    SET is_active = false
    WHERE category_id = p_event_id AND draw_scope = p_draw_scope AND is_active = true;

    SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_next_version
    FROM public.draws
    WHERE category_id = p_event_id;

    INSERT INTO public.draws (
      club_id, tournament_id, category_id, version_number, version,
      rng_seed, draw_scope, group_draw_rule, reveal_status, reveal_pace,
      reveal_started_at, locked_entries_snapshot, result_snapshot,
      ceremony_duration_seconds, ceremony_state,
      redraw_reason, reason, is_active, created_by
    )
    VALUES (
      v_cat.club_id, v_cat.tournament_id, p_event_id, v_next_version, v_next_version,
      p_rng_seed, p_draw_scope, p_group_draw_rule, 'revealing', v_pace,
      v_now, COALESCE(p_locked_entries, '[]'::jsonb), COALESCE(p_result_snapshot, '{}'::jsonb),
      v_duration, v_ceremony_state,
      v_clean_reason, v_clean_reason, true, v_caller_id
    )
    RETURNING id INTO v_draw_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_cat.club_id, v_cat.tournament_id, v_caller_id,
    'commit_group_draw_snapshot', 'draw', v_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'draw_scope', p_draw_scope,
      'version_number', v_next_version,
      'rng_seed', p_rng_seed,
      'reveal_pace', v_pace,
      'ceremony_duration_seconds', v_duration,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'draw_id', v_draw_id,
    'version_number', v_next_version,
    'reveal_status', 'revealing',
    'reveal_started_at', v_now,
    'ceremony_state', v_ceremony_state,
    'server_now', v_now
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.commit_group_draw_snapshot(uuid, text, text, text, text, jsonb, jsonb, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.commit_group_draw_snapshot(uuid, text, text, text, text, jsonb, jsonb, text, integer, jsonb) TO authenticated;

-- Upgrade get_public_bracket_and_draw_state for auto_lock & skip_spin without decoy
CREATE OR REPLACE FUNCTION public.get_public_bracket_and_draw_state(p_event_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_event RECORD;
  v_draw_row RECORD;
  v_draw JSONB := NULL;
  v_teams JSONB := '[]'::jsonb;
  v_groups JSONB := '[]'::jsonb;
  v_standings JSONB := '[]'::jsonb;
  v_matches JSONB := '[]'::jsonb;
  v_is_super_admin BOOLEAN := COALESCE(public.is_platform_admin(), false);
  v_prog RECORD;
  v_revealed_before_ids TEXT[] := ARRAY[]::TEXT[];
  v_allowed_team_ids TEXT[] := ARRAY[]::TEXT[];
  v_auto_lock_team_ids TEXT[] := ARRAY[]::TEXT[];
  v_order JSONB;
  v_order_len INTEGER := 0;
  v_idx INTEGER;
  v_tid TEXT;
  v_snapshot JSONB;
  v_open_groups_before INTEGER := 0;
  v_eff_phase TEXT;
  v_redacted_groups JSONB := '[]'::jsonb;
  v_redacted_decoys JSONB := '{}'::jsonb;
  v_redacted_slots JSONB := '[]'::jsonb;
  v_eligible_codes JSONB := '[]'::jsonb;
  v_queue JSONB := '[]'::jsonb;
  v_assignment_by_team JSONB := '{}'::jsonb;
  v_grp JSONB;
  v_tm JSONB;
  v_slot JSONB;
  v_decoy_val TEXT;
  v_grp_capacity INTEGER;
  v_grp_before_count INTEGER;
  v_is_skip_spin BOOLEAN;
  v_revealed_count INTEGER := 0;
  v_ceremony_public_view JSONB := NULL;
BEGIN
  SELECT
    c.id, c.name AS event_name, c.format, c.type AS category_type,
    c.group_count, c.advancing_per_group, c.team_size, c.team_battle_config,
    t.id AS tournament_id, t.name AS tournament_name, t.slug AS tournament_slug,
    t.start_date, cl.id AS club_id, cl.name AS club_name, cl.logo_url AS club_logo_url
  INTO v_event
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  LEFT JOIN public.clubs cl ON cl.id = t.club_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    id, category_id AS event_id, draw_scope, group_draw_rule,
    reveal_status, reveal_pace, reveal_started_at, rng_seed,
    version_number, redraw_reason, reason, config_snapshot, result_snapshot,
    ceremony_duration_seconds, ceremony_state, created_at
  INTO v_draw_row
  FROM public.draws
  WHERE category_id = p_event_id
    AND is_active = true
    AND draw_scope IN ('group_draw', 'bracket_draw')
  ORDER BY version_number DESC, created_at DESC
  LIMIT 1;

  IF FOUND THEN
    v_draw := jsonb_build_object(
      'id', v_draw_row.id,
      'event_id', v_draw_row.event_id,
      'draw_scope', v_draw_row.draw_scope,
      'group_draw_rule', v_draw_row.group_draw_rule,
      'reveal_status', v_draw_row.reveal_status,
      'reveal_pace', v_draw_row.reveal_pace,
      'reveal_started_at', v_draw_row.reveal_started_at,
      'rng_seed', v_draw_row.rng_seed,
      'version_number', v_draw_row.version_number,
      'redraw_reason', v_draw_row.redraw_reason,
      'reason', v_draw_row.reason,
      'config_snapshot', v_draw_row.config_snapshot,
      'result_snapshot', v_draw_row.result_snapshot,
      'ceremony_duration_seconds', v_draw_row.ceremony_duration_seconds,
      'ceremony_state', v_draw_row.ceremony_state,
      'created_at', v_draw_row.created_at
    );

    IF v_draw_row.reveal_pace = 'ceremony_10m'
       AND v_draw_row.reveal_status = 'revealing'
       AND v_draw_row.ceremony_state IS NOT NULL THEN
      SELECT * INTO v_prog FROM public._eval_ceremony_progress(v_draw_row.ceremony_state, v_now);

      v_order := COALESCE(v_draw_row.ceremony_state->'reveal_order_team_ids', '[]'::jsonb);
      v_order_len := jsonb_array_length(v_order);
      v_snapshot := COALESCE(v_draw_row.result_snapshot, '{}'::jsonb);

      -- Collect teams already revealed strictly before effective_index
      IF v_prog.phase = 'finished' THEN
        FOR v_idx IN 0..(GREATEST(0, v_order_len - 1)) LOOP
          IF v_idx < v_order_len THEN
            v_tid := v_order->>v_idx;
            IF v_tid IS NOT NULL THEN
              v_revealed_before_ids := array_append(v_revealed_before_ids, v_tid);
            END IF;
          END IF;
        END LOOP;
      ELSIF v_prog.effective_index > 0 THEN
        FOR v_idx IN 0..(v_prog.effective_index - 1) LOOP
          IF v_idx < v_order_len THEN
            v_tid := v_order->>v_idx;
            IF v_tid IS NOT NULL THEN
              v_revealed_before_ids := array_append(v_revealed_before_ids, v_tid);
            END IF;
          END IF;
        END LOOP;
      END IF;

      -- Collect configured auto_lock team IDs
      IF v_draw_row.ceremony_state ? 'auto_lock_indices'
         AND jsonb_typeof(v_draw_row.ceremony_state->'auto_lock_indices') = 'array' THEN
        FOR v_idx IN
          SELECT (elem#>>'{}')::INTEGER
          FROM jsonb_array_elements(v_draw_row.ceremony_state->'auto_lock_indices') elem
        LOOP
          IF v_idx >= 0 AND v_idx < v_order_len THEN
            v_tid := v_order->>v_idx;
            IF v_tid IS NOT NULL THEN
              v_auto_lock_team_ids := array_append(v_auto_lock_team_ids, v_tid);
            END IF;
          END IF;
        END LOOP;
      ELSIF v_order_len >= 2 THEN
        v_tid := v_order->>(v_order_len - 1);
        IF v_tid IS NOT NULL THEN
          v_auto_lock_team_ids := array_append(v_auto_lock_team_ids, v_tid);
        END IF;
      END IF;

      -- Check how many groups still have open capacity before current team
      IF COALESCE(v_snapshot->>'format', '') <> 'knockout' THEN
        FOR v_grp IN SELECT elem FROM jsonb_array_elements(COALESCE(v_snapshot->'groups', '[]'::jsonb)) elem LOOP
          v_grp_capacity := jsonb_array_length(COALESCE(v_grp->'teams', '[]'::jsonb));
          v_grp_before_count := 0;
          FOR v_tm IN SELECT elem FROM jsonb_array_elements(COALESCE(v_grp->'teams', '[]'::jsonb)) elem LOOP
            IF (v_tm->>'id') = ANY(v_revealed_before_ids) THEN
              v_grp_before_count := v_grp_before_count + 1;
            END IF;
          END LOOP;
          IF v_grp_before_count < v_grp_capacity THEN
            v_open_groups_before := v_open_groups_before + 1;
            v_eligible_codes := v_eligible_codes || to_jsonb(v_grp->>'code');
          END IF;
        END LOOP;
      ELSE
        v_eligible_codes := jsonb_build_array('NHÁNH TRÊN', 'NHÁNH DƯỚI');
      END IF;

      -- Force auto_lock when only 1 valid group remains before current turn
      IF v_prog.phase <> 'finished' AND v_open_groups_before = 1 THEN
        v_eff_phase := 'auto_lock';
      ELSE
        v_eff_phase := v_prog.phase;
      END IF;

      v_allowed_team_ids := v_revealed_before_ids;
      IF v_eff_phase IN ('spinning', 'settled', 'auto_lock') AND v_prog.effective_index < v_order_len THEN
        v_tid := v_order->>v_prog.effective_index;
        IF v_tid IS NOT NULL THEN
          IF NOT (v_tid = ANY(v_allowed_team_ids)) THEN
            v_allowed_team_ids := array_append(v_allowed_team_ids, v_tid);
          END IF;
          IF v_eff_phase = 'auto_lock' AND NOT (v_tid = ANY(v_auto_lock_team_ids)) THEN
            v_auto_lock_team_ids := array_append(v_auto_lock_team_ids, v_tid);
          END IF;
        END IF;
      END IF;

      v_revealed_count := CASE
        WHEN v_eff_phase = 'finished' THEN v_order_len
        WHEN v_eff_phase IN ('settled', 'auto_lock') THEN LEAST(v_order_len, v_prog.effective_index + 1)
        ELSE LEAST(v_order_len, v_prog.effective_index)
      END;

      -- Build lookup ONLY for allowed teams; skip decoy for auto_lock teams
      FOR v_grp IN SELECT elem FROM jsonb_array_elements(COALESCE(v_snapshot->'groups', '[]'::jsonb)) elem LOOP
        FOR v_tm IN SELECT elem FROM jsonb_array_elements(COALESCE(v_grp->'teams', '[]'::jsonb)) elem LOOP
          v_tid := v_tm->>'id';
          IF v_tid = ANY(v_allowed_team_ids) THEN
            v_is_skip_spin := v_tid = ANY(v_auto_lock_team_ids);
            v_decoy_val := CASE WHEN v_is_skip_spin THEN NULL ELSE v_snapshot->'decoyGroupCodes'->>v_tid END;
            v_assignment_by_team := v_assignment_by_team || jsonb_build_object(
              v_tid,
              jsonb_build_object(
                'group_code', v_grp->>'code',
                'slot_code', v_tm->>'slotCode',
                'decoy_group_code', v_decoy_val
              )
            );
          END IF;
        END LOOP;
      END LOOP;

      IF COALESCE(v_snapshot->>'format', '') = 'knockout' THEN
        FOR v_slot IN SELECT elem FROM jsonb_array_elements(COALESCE(v_snapshot->'bracketSlots', '[]'::jsonb)) elem LOOP
          v_tid := v_slot->'team'->>'id';
          IF v_tid IS NOT NULL AND v_tid = ANY(v_allowed_team_ids) THEN
            v_is_skip_spin := v_tid = ANY(v_auto_lock_team_ids);
            v_decoy_val := CASE WHEN v_is_skip_spin THEN NULL ELSE v_snapshot->'decoyGroupCodes'->>v_tid END;
            v_assignment_by_team := v_assignment_by_team || jsonb_build_object(
              v_tid,
              jsonb_build_object(
                'group_code', CASE WHEN v_slot->>'wing' = 'left' THEN 'NHÁNH TRÊN' ELSE 'NHÁNH DƯỚI' END,
                'slot_code', v_slot->>'slotCode',
                'decoy_group_code', v_decoy_val
              )
            );
          END IF;
        END LOOP;
      END IF;

      -- Build public queue strictly omitting future teams AND omitting decoy on skip_spin teams
      FOR v_idx IN 0..(GREATEST(0, v_order_len - 1)) LOOP
        IF v_idx < v_order_len THEN
          v_tid := v_order->>v_idx;
          v_is_skip_spin := v_tid = ANY(v_auto_lock_team_ids);
          v_queue := v_queue || jsonb_build_object(
            'index', v_idx,
            'team_id', v_tid,
            'status', CASE
              WHEN v_eff_phase = 'finished' OR v_idx < v_prog.effective_index THEN 'revealed'
              WHEN v_idx = v_prog.effective_index THEN 'current'
              ELSE 'waiting'
            END,
            'phase', CASE
              WHEN v_eff_phase = 'finished' OR v_idx < v_prog.effective_index THEN 'settled'
              WHEN v_idx = v_prog.effective_index THEN v_eff_phase
              ELSE 'waiting'
            END,
            'skip_spin', v_is_skip_spin,
            'group_code', CASE WHEN v_tid = ANY(v_allowed_team_ids) THEN v_assignment_by_team->v_tid->>'group_code' ELSE NULL END,
            'slot_code', CASE WHEN v_tid = ANY(v_allowed_team_ids) THEN v_assignment_by_team->v_tid->>'slot_code' ELSE NULL END,
            'decoy_group_code', CASE WHEN (v_tid = ANY(v_allowed_team_ids) AND NOT v_is_skip_spin) THEN v_assignment_by_team->v_tid->>'decoy_group_code' ELSE NULL END
          );
        END IF;
      END LOOP;

      v_ceremony_public_view := jsonb_build_object(
        'effective_index', v_prog.effective_index,
        'phase', v_eff_phase,
        'total_teams', v_prog.total_teams,
        'revealed_count', v_revealed_count,
        'eligible_group_codes', v_eligible_codes,
        'queue', v_queue
      );

      IF NOT v_is_super_admin AND v_eff_phase <> 'finished' THEN
        FOR v_grp IN SELECT elem FROM jsonb_array_elements(COALESCE(v_snapshot->'groups', '[]'::jsonb)) elem LOOP
          v_grp_capacity := jsonb_array_length(COALESCE(v_grp->'teams', '[]'::jsonb));
          v_redacted_groups := v_redacted_groups || jsonb_build_object(
            'code', v_grp->'code',
            'name', v_grp->'name',
            'displayOrder', v_grp->'displayOrder',
            'capacity', v_grp_capacity,
            'matches', '[]'::jsonb,
            'teams', COALESCE((
              SELECT jsonb_agg(tm_elem)
              FROM jsonb_array_elements(COALESCE(v_grp->'teams', '[]'::jsonb)) tm_elem
              WHERE (tm_elem->>'id') = ANY(v_allowed_team_ids)
            ), '[]'::jsonb)
          );
        END LOOP;

        SELECT COALESCE(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb)
        INTO v_redacted_decoys
        FROM jsonb_each(COALESCE(v_snapshot->'decoyGroupCodes', '{}'::jsonb)) kv
        WHERE kv.key = ANY(v_allowed_team_ids)
          AND NOT (kv.key = ANY(v_auto_lock_team_ids));

        FOR v_slot IN SELECT elem FROM jsonb_array_elements(COALESCE(v_snapshot->'bracketSlots', '[]'::jsonb)) elem LOOP
          v_tid := v_slot->'team'->>'id';
          IF v_tid IS NULL OR v_tid = ANY(v_allowed_team_ids) THEN
            v_redacted_slots := v_redacted_slots || v_slot;
          ELSE
            v_redacted_slots := v_redacted_slots || jsonb_set(v_slot, '{team}', 'null'::jsonb);
          END IF;
        END LOOP;

        v_snapshot := jsonb_build_object(
          'format', v_snapshot->'format',
          'ruleUsed', v_snapshot->'ruleUsed',
          'rngSeed', v_snapshot->'rngSeed',
          'groupCount', v_snapshot->'groupCount',
          'advancePerGroup', v_snapshot->'advancePerGroup',
          'hasThirdPlace', v_snapshot->'hasThirdPlace',
          'groups', v_redacted_groups,
          'bracketSlots', v_redacted_slots,
          'potBreakdown', COALESCE(v_snapshot->'potBreakdown', '[]'::jsonb),
          'decoyGroupCodes', v_redacted_decoys,
          'bracketMatches', '[]'::jsonb
        );

        v_draw := jsonb_set(v_draw, '{result_snapshot}', v_snapshot);
      END IF;

      v_draw := jsonb_set(v_draw, '{ceremony_public_view}', v_ceremony_public_view);
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(tm) ORDER BY tm.seed NULLS LAST, tm.created_at ASC), '[]'::jsonb)
  INTO v_teams
  FROM (
    SELECT
      t.id, t.name, t.seed, t.withdrawn, t.dress_code_note, t.created_at,
      COALESCE(
        NULLIF((
          SELECT jsonb_agg(jsonb_build_object(
            'player_id', COALESCE(tr.player_id, tr.profile_id, tr.id),
            'name', tr.player_name,
            'gender', tr.gender,
            'role', tr.role,
            'avatar_url', pr.avatar_url
          ) ORDER BY CASE WHEN tr.role = 'captain' THEN 0 ELSE 1 END, tr.created_at ASC)
          FROM public.team_roster tr
          LEFT JOIN public.profiles pr ON pr.id = tr.profile_id
          WHERE tr.team_id = t.id AND tr.is_active = true
        ), '[]'::jsonb),
        (
          SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'player_id', tp.player_id,
            'name', COALESCE(pr.display_name, pr.full_name, pr.name, t.name),
            'avatar_url', pr.avatar_url
          )), '[]'::jsonb)
          FROM public.team_players tp
          LEFT JOIN public.profiles pr ON pr.id = tp.player_id
          WHERE tp.team_id = t.id
        ),
        '[]'::jsonb
      ) AS members
    FROM public.teams t
    WHERE t.category_id = p_event_id AND t.withdrawn = false
  ) tm;

  SELECT COALESCE(jsonb_agg(row_to_json(g) ORDER BY g.display_order ASC), '[]'::jsonb)
  INTO v_groups
  FROM (
    SELECT
      gr.id, gr.name, gr.display_order,
      COALESCE((
        SELECT jsonb_agg(gt.team_id)
        FROM public.group_teams gt
        WHERE gt.group_id = gr.id
      ), '[]'::jsonb) AS team_ids
    FROM public.groups gr
    WHERE gr.category_id = p_event_id
  ) g;

  v_standings := '[]'::jsonb;

  SELECT COALESCE(jsonb_agg(row_to_json(m) ORDER BY m.round ASC, m.match_index ASC), '[]'::jsonb)
  INTO v_matches
  FROM (
    SELECT
      mt.id, mt.group_id, mt.bracket_round, mt.bracket_position,
      mt.round, mt.match_index, mt.team1_id, mt.team2_id,
      mt.winner_id, mt.loser_id, mt.status, mt.walkover, mt.court_id,
      c.name AS court_name,
      mt.feeder_match1_id, mt.feeder_match2_id,
      mt.feeder_match1_slot, mt.feeder_match2_slot,
      mt.bracket_meta, mt.lineup_state, mt.standings_points_a, mt.standings_points_b,
      mt.resolved_by_dreambreaker, mt.resolution_note, mt.version,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'game_number', gs.game_number,
          'team1_score', gs.team1_score,
          'team2_score', gs.team2_score
        ) ORDER BY gs.game_number ASC)
        FROM public.game_scores gs
        WHERE gs.match_id = mt.id
      ), '[]'::jsonb) AS game_scores
    FROM public.matches mt
    LEFT JOIN public.courts c ON c.id = mt.court_id
    WHERE mt.category_id = p_event_id
  ) m;

  RETURN jsonb_build_object(
    'server_now', v_now,
    'event', jsonb_build_object(
      'id', v_event.id,
      'name', v_event.event_name,
      'format', v_event.format,
      'category_type', v_event.category_type,
      'group_count', v_event.group_count,
      'advancing_per_group', v_event.advancing_per_group,
      'team_size', v_event.team_size,
      'team_battle_config', v_event.team_battle_config,
      'tournament_id', v_event.tournament_id,
      'tournament_name', v_event.tournament_name,
      'tournament_slug', v_event.tournament_slug,
      'start_date', v_event.start_date,
      'club_id', v_event.club_id,
      'club_name', v_event.club_name,
      'club_logo_url', v_event.club_logo_url
    ),
    'active_draw', v_draw,
    'teams', v_teams,
    'groups', v_groups,
    'standings_snapshots', v_standings,
    'matches', v_matches
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_public_bracket_and_draw_state(uuid) TO anon, authenticated;

-- Update admin_control_ceremony_draw so trigger_spin_now never spins an auto_lock turn
CREATE OR REPLACE FUNCTION public.admin_control_ceremony_draw(
  p_draw_id UUID,
  p_action TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_action TEXT := LOWER(BTRIM(COALESCE(p_action, '')));
  v_now TIMESTAMPTZ := now();
  v_draw RECORD;
  v_state JSONB;
  v_prog RECORD;
  v_total_paused_ms BIGINT;
  v_pause_delta_ms BIGINT;
  v_next_state JSONB;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF v_action NOT IN ('pause', 'resume', 'trigger_spin_now', 'next_team_now', 'reveal_all_now') THEN
    RAISE EXCEPTION 'INVALID_CEREMONY_ACTION';
  END IF;

  SELECT *
  INTO v_draw
  FROM public.draws
  WHERE id = p_draw_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DRAW_NOT_FOUND';
  END IF;

  IF v_draw.reveal_pace <> 'ceremony_10m' OR v_draw.reveal_status <> 'revealing' THEN
    RAISE EXCEPTION 'CEREMONY_NOT_ACTIVE';
  END IF;

  v_state := COALESCE(v_draw.ceremony_state, '{}'::jsonb);
  SELECT * INTO v_prog FROM public._eval_ceremony_progress(v_state, v_now);
  v_total_paused_ms := COALESCE((v_state->>'total_paused_ms')::BIGINT, 0);

  IF v_action = 'pause' THEN
    IF v_prog.phase = 'finished' OR v_prog.is_paused THEN
      v_next_state := v_state;
    ELSE
      v_next_state := v_state || jsonb_build_object(
        'current_index', v_prog.effective_index,
        'current_turn_started_at', v_now - (v_prog.elapsed_in_turn_sec * INTERVAL '1 second'),
        'is_paused', true,
        'paused_at', v_now
      );
    END IF;
  ELSIF v_action = 'resume' THEN
    IF v_prog.phase = 'finished' OR NOT v_prog.is_paused THEN
      v_next_state := v_state;
    ELSE
      v_pause_delta_ms := CASE
        WHEN v_prog.paused_at IS NOT NULL
          THEN GREATEST(0, ROUND(EXTRACT(EPOCH FROM (v_now - v_prog.paused_at)) * 1000)::BIGINT)
        ELSE 0
      END;
      v_next_state := v_state || jsonb_build_object(
        'current_turn_started_at',
          CASE
            WHEN v_prog.paused_at IS NOT NULL THEN v_prog.turn_started_at + (v_now - v_prog.paused_at)
            ELSE v_now
          END,
        'is_paused', false,
        'paused_at', NULL,
        'total_paused_ms', v_total_paused_ms + v_pause_delta_ms
      );
    END IF;
  ELSIF v_action = 'trigger_spin_now' THEN
    IF v_prog.phase = 'finished' THEN
      v_next_state := v_state;
    ELSIF v_prog.phase = 'auto_lock' THEN
      -- Safe transition: auto_lock turns never spin, advance/complete cleanly
      IF v_prog.effective_index + 1 >= v_prog.total_teams THEN
        v_next_state := v_state || jsonb_build_object(
          'current_index', v_prog.total_teams,
          'completed_at', v_now,
          'is_paused', false,
          'paused_at', NULL
        );
      ELSE
        v_next_state := v_state || jsonb_build_object(
          'current_index', v_prog.effective_index + 1,
          'current_turn_started_at', v_now,
          'is_paused', false,
          'paused_at', NULL
        );
      END IF;
    ELSE
      v_next_state := v_state || jsonb_build_object(
        'current_index', v_prog.effective_index,
        'current_turn_started_at',
          v_now - (GREATEST(v_prog.elapsed_in_turn_sec, v_prog.intro_seconds) * INTERVAL '1 second'),
        'is_paused', false,
        'paused_at', NULL
      );
    END IF;
  ELSIF v_action = 'next_team_now' THEN
    IF v_prog.effective_index + 1 >= v_prog.total_teams THEN
      v_next_state := v_state || jsonb_build_object(
        'current_index', v_prog.total_teams,
        'completed_at', v_now,
        'is_paused', false,
        'paused_at', NULL
      );
    ELSE
      v_next_state := v_state || jsonb_build_object(
        'current_index', v_prog.effective_index + 1,
        'current_turn_started_at', v_now,
        'is_paused', false,
        'paused_at', NULL
      );
    END IF;
  ELSIF v_action = 'reveal_all_now' THEN
    v_next_state := v_state || jsonb_build_object(
      'current_index', v_prog.total_teams,
      'completed_at', v_now,
      'is_paused', false,
      'paused_at', NULL
    );
  END IF;

  UPDATE public.draws
  SET ceremony_state = v_next_state
  WHERE id = p_draw_id;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  ) VALUES (
    v_draw.club_id,
    v_draw.tournament_id,
    v_actor_id,
    'super_admin_ceremony_' || v_action,
    'draw',
    p_draw_id,
    jsonb_build_object(
      'event_id', v_draw.category_id,
      'ceremony_action', v_action,
      'prev_effective_index', v_prog.effective_index,
      'prev_phase', v_prog.phase,
      'next_state', v_next_state
    )
  );

  RETURN jsonb_build_object(
    'draw_id', p_draw_id,
    'action', v_action,
    'ceremony_state', v_next_state,
    'server_now', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_control_ceremony_draw(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_control_ceremony_draw(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
