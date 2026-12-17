-- ============================================================================
-- Migration 154: Allow Super Admin Redraw Without Mandatory Reason
-- Additive-only:
--   1. Updates commit_group_draw_snapshot so Super Admin (is_platform_admin)
--      can redraw without a >= 5-char reason, defaulting audit/draw reason to
--      'Super Admin bốc thăm lại' while still enforcing >= 5 chars for BTC/Club.
--   2. Updates commit_live_draw_snapshot with the same rule and audit log parity.
-- ============================================================================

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
  v_is_super_admin BOOLEAN := COALESCE(public.is_platform_admin(), false);
  v_cat RECORD;
  v_has_prior_revealed BOOLEAN := false;
  v_lobby_id UUID;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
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

  IF v_pace = 'ceremony_10m' AND NOT v_is_super_admin THEN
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
    OR v_is_super_admin
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.draws
    WHERE category_id = p_event_id
      AND draw_scope = p_draw_scope
      AND reveal_status IN ('revealing', 'published')
  ) INTO v_has_prior_revealed;

  IF v_has_prior_revealed AND NOT v_is_super_admin AND (v_clean_reason IS NULL OR length(v_clean_reason) < 5) THEN
    RAISE EXCEPTION 'REDRAW_REASON_REQUIRED';
  END IF;

  IF v_has_prior_revealed AND v_is_super_admin AND v_clean_reason IS NULL THEN
    v_clean_reason := 'Super Admin bốc thăm lại';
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

-- ---------------------------------------------------------------------------
-- 2. public.commit_live_draw_snapshot (Partner Draw parity)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.commit_live_draw_snapshot(
  p_event_id UUID,
  p_draw_mode TEXT,
  p_reveal_pace TEXT,
  p_rng_seed TEXT,
  p_snapshot JSONB,
  p_redraw_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_is_super_admin BOOLEAN := COALESCE(public.is_platform_admin(), false);
  v_cat RECORD;
  v_has_prior_reveal BOOLEAN;
  v_clean_reason TEXT;
  v_lobby_id UUID;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_started_at TIMESTAMPTZ := now();
  v_teams_json JSONB;
  v_fixed_json JSONB;
  v_reserve_json JSONB;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_draw_mode NOT IN ('mixed_random', 'open_random', 'balanced_tier') THEN
    RAISE EXCEPTION 'INVALID_DRAW_MODE';
  END IF;

  IF p_reveal_pace NOT IN ('dramatic_9_5s', 'fast_5s') THEN
    RAISE EXCEPTION 'INVALID_REVEAL_PACE';
  END IF;

  IF NULLIF(TRIM(COALESCE(p_rng_seed, '')), '') IS NULL THEN
    RAISE EXCEPTION 'RNG_SEED_REQUIRED';
  END IF;

  SELECT c.id, c.tournament_id, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR v_is_super_admin
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.draws
    WHERE category_id = p_event_id
      AND reveal_status IN ('revealing', 'published')
  )
  INTO v_has_prior_reveal;

  v_clean_reason := NULLIF(TRIM(COALESCE(p_redraw_reason, '')), '');

  IF v_has_prior_reveal AND NOT v_is_super_admin AND (v_clean_reason IS NULL OR length(v_clean_reason) < 5) THEN
    RAISE EXCEPTION 'REDRAW_REASON_REQUIRED';
  END IF;

  IF v_has_prior_reveal AND v_is_super_admin AND v_clean_reason IS NULL THEN
    v_clean_reason := 'Super Admin bốc thăm lại';
  END IF;

  v_teams_json := CASE
    WHEN jsonb_typeof(p_snapshot) = 'object' AND p_snapshot ? 'teams' THEN p_snapshot->'teams'
    WHEN jsonb_typeof(p_snapshot) = 'array' THEN p_snapshot
    ELSE '[]'::jsonb
  END;

  v_fixed_json := CASE
    WHEN jsonb_typeof(p_snapshot) = 'object' AND p_snapshot ? 'fixedPairs' THEN p_snapshot->'fixedPairs'
    ELSE '[]'::jsonb
  END;

  v_reserve_json := CASE
    WHEN jsonb_typeof(p_snapshot) = 'object' AND p_snapshot ? 'reservePlayers' THEN p_snapshot->'reservePlayers'
    ELSE '[]'::jsonb
  END;

  SELECT id, version_number
  INTO v_lobby_id, v_next_version
  FROM public.draws
  WHERE category_id = p_event_id
    AND is_active = true
    AND reveal_status = 'lobby'
  ORDER BY version_number DESC
  LIMIT 1;

  IF v_lobby_id IS NOT NULL THEN
    UPDATE public.draws
    SET draw_mode = p_draw_mode,
        reveal_pace = p_reveal_pace,
        rng_seed = TRIM(p_rng_seed),
        reveal_status = 'revealing',
        reveal_started_at = v_started_at,
        redraw_reason = v_clean_reason,
        reason = v_clean_reason,
        result_snapshot = v_teams_json,
        locked_entries_snapshot = COALESCE(p_snapshot, '{}'::jsonb),
        fixed_pairs_snapshot = v_fixed_json,
        reserve_players_snapshot = v_reserve_json,
        created_by = v_caller_id
    WHERE id = v_lobby_id
    RETURNING id, version INTO v_draw_id, v_next_version;
  ELSE
    SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_next_version
    FROM public.draws
    WHERE category_id = p_event_id;

    UPDATE public.draws
    SET is_active = false
    WHERE category_id = p_event_id AND is_active = true;

    INSERT INTO public.draws (
      club_id,
      tournament_id,
      category_id,
      version_number,
      version,
      rng_seed,
      draw_mode,
      reveal_status,
      reveal_pace,
      reveal_started_at,
      redraw_reason,
      reason,
      is_active,
      locked_entries_snapshot,
      result_snapshot,
      fixed_pairs_snapshot,
      reserve_players_snapshot,
      created_by
    )
    VALUES (
      v_cat.club_id,
      v_cat.tournament_id,
      p_event_id,
      v_next_version,
      v_next_version,
      TRIM(p_rng_seed),
      p_draw_mode,
      'revealing',
      p_reveal_pace,
      v_started_at,
      v_clean_reason,
      v_clean_reason,
      true,
      COALESCE(p_snapshot, '{}'::jsonb),
      v_teams_json,
      v_fixed_json,
      v_reserve_json,
      v_caller_id
    )
    RETURNING id INTO v_draw_id;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_caller_id,
    CASE WHEN v_has_prior_reveal THEN 'redraw_live_partner_draw' ELSE 'execute_live_partner_draw' END,
    'draws',
    v_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'version', v_next_version,
      'draw_mode', p_draw_mode,
      'reveal_pace', p_reveal_pace,
      'rng_seed', TRIM(p_rng_seed),
      'redraw_reason', v_clean_reason,
      'team_count', jsonb_array_length(v_teams_json)
    )
  );

  RETURN jsonb_build_object(
    'id', v_draw_id,
    'version', v_next_version,
    'rng_seed', TRIM(p_rng_seed),
    'draw_mode', p_draw_mode,
    'reveal_pace', p_reveal_pace,
    'reveal_status', 'revealing',
    'reveal_started_at', v_started_at,
    'redraw_reason', v_clean_reason,
    'snapshot', COALESCE(p_snapshot, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.commit_live_draw_snapshot(UUID, TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.commit_live_draw_snapshot(UUID, TEXT, TEXT, TEXT, JSONB, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
