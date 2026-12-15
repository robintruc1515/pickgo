-- ============================================================================
-- Migration 152: 5 / 10 / 15-Minute Ceremony Duration Presets & Adaptive Spin Profile
-- Additive-only:
--   1. Extends open_group_draw_lobby with optional p_ceremony_duration_seconds (default 600).
--   2. Updates commit_group_draw_snapshot to validate 180..1800s duration for ceremony_10m,
--      persist spin_profile ('dramatic_9_5s' when >= 22s/team, 'fast_5s' when < 22s/team).
-- ============================================================================

-- 1. Drop 5-arg open_group_draw_lobby before creating 6-arg version with DEFAULT 600
DROP FUNCTION IF EXISTS public.open_group_draw_lobby(uuid, text, text, text, jsonb);

CREATE OR REPLACE FUNCTION public.open_group_draw_lobby(
  p_event_id uuid,
  p_draw_scope text,
  p_group_draw_rule text,
  p_reveal_pace text,
  p_config jsonb DEFAULT '{}'::jsonb,
  p_ceremony_duration_seconds integer DEFAULT 600
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_club_id UUID;
  v_existing_lobby UUID;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_pace TEXT := COALESCE(NULLIF(BTRIM(p_reveal_pace), ''), 'dramatic_9_5s');
  v_raw_dur TEXT := NULLIF(BTRIM(COALESCE(p_config->>'ceremonyDurationSeconds', '')), '');
  v_ceremony_duration INTEGER := 600;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_pace = 'ceremony_10m' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_ceremony_duration_seconds IS NOT NULL THEN
    v_ceremony_duration := p_ceremony_duration_seconds;
  ELSIF v_raw_dur IS NOT NULL AND v_raw_dur ~ '^\d+$' THEN
    v_ceremony_duration := v_raw_dur::INTEGER;
  END IF;

  IF v_pace = 'ceremony_10m' AND (v_ceremony_duration < 180 OR v_ceremony_duration > 1800) THEN
    RAISE EXCEPTION 'INVALID_CEREMONY_DURATION';
  END IF;

  v_ceremony_duration := GREATEST(60, LEAST(1800, COALESCE(v_ceremony_duration, 600)));

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  v_club_id := v_cat.club_id;
  IF NOT (
    (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Chỉ Ban Tổ Chức mới có quyền mở phòng quay';
  END IF;

  IF v_cat.format::text NOT IN ('rr_to_ko', 'round_robin_knockout', 'knockout') THEN
    RAISE EXCEPTION 'UNSUPPORTED_FORMAT: Chỉ hỗ trợ Vòng bảng -> Knockout hoặc Loại trực tiếp';
  END IF;

  SELECT id INTO v_existing_lobby
  FROM public.draws
  WHERE category_id = p_event_id
    AND draw_scope = p_draw_scope
    AND is_active = true
    AND reveal_status = 'lobby'
  LIMIT 1;

  IF v_existing_lobby IS NOT NULL THEN
    UPDATE public.draws
    SET group_draw_rule = p_group_draw_rule,
        reveal_pace = v_pace,
        config_snapshot = COALESCE(p_config, '{}'::jsonb),
        ceremony_duration_seconds = v_ceremony_duration,
        ceremony_state = NULL
    WHERE id = v_existing_lobby
    RETURNING id INTO v_draw_id;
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
      config_snapshot, ceremony_duration_seconds, ceremony_state,
      is_active, created_by
    )
    VALUES (
      v_club_id, v_cat.tournament_id, p_event_id, v_next_version, v_next_version,
      'LOBBY-PENDING', p_draw_scope, p_group_draw_rule, 'lobby', v_pace,
      COALESCE(p_config, '{}'::jsonb), v_ceremony_duration, NULL,
      true, v_caller_id
    )
    RETURNING id INTO v_draw_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club_id, v_cat.tournament_id, v_caller_id,
    'open_group_draw_lobby', 'draw', v_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'draw_scope', p_draw_scope,
      'rule', p_group_draw_rule,
      'reveal_pace', v_pace,
      'ceremony_duration_seconds', v_ceremony_duration
    )
  );

  RETURN jsonb_build_object(
    'draw_id', v_draw_id,
    'reveal_status', 'lobby',
    'ceremony_duration_seconds', v_ceremony_duration
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.open_group_draw_lobby(uuid, text, text, text, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_group_draw_lobby(uuid, text, text, text, jsonb, integer) TO authenticated;

-- 2. Update commit_group_draw_snapshot (10-arg signature) with duration validation & adaptive spin_profile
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
    v_sec_per_team := COALESCE(
      NULLIF((p_ceremony_state->>'seconds_per_team')::NUMERIC, 0),
      ROUND(v_duration::NUMERIC / v_total_teams, 1)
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

NOTIFY pgrst, 'reload schema';
