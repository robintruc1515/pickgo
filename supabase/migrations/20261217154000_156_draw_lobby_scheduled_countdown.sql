-- ============================================================================
-- Migration 156: Server-Synced BTC Scheduled Draw Countdown in Draw Lobby
-- Additive-only:
--   1. ALTER TABLE public.draws ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ DEFAULT NULL
--   2. Update open_group_draw_lobby & open_event_draw_lobby with optional p_scheduled_start_at
--   3. Create update_draw_lobby_schedule RPC (director/coordinator/club_staff/platform_admin)
--   4. Update get_public_bracket_and_draw_state & get_public_draw_room_state to expose
--      scheduled_start_at and top-level server_now for clockOffsetMs sync
-- ============================================================================

ALTER TABLE public.draws
  ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ DEFAULT NULL;

-- ----------------------------------------------------------------------------
-- 1. open_group_draw_lobby (7 args with trailing p_scheduled_start_at DEFAULT NULL)
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.open_group_draw_lobby(uuid, text, text, text, jsonb, integer);

CREATE OR REPLACE FUNCTION public.open_group_draw_lobby(
  p_event_id uuid,
  p_draw_scope text,
  p_group_draw_rule text,
  p_reveal_pace text,
  p_config jsonb DEFAULT '{}'::jsonb,
  p_ceremony_duration_seconds integer DEFAULT 600,
  p_scheduled_start_at timestamptz DEFAULT NULL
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
  v_now TIMESTAMPTZ := now();
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_pace = 'ceremony_10m' AND NOT COALESCE(public.is_platform_admin(), false) THEN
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
    public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR COALESCE(public.is_platform_admin(), false)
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
        ceremony_state = NULL,
        scheduled_start_at = p_scheduled_start_at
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
      scheduled_start_at, is_active, created_by
    )
    VALUES (
      v_club_id, v_cat.tournament_id, p_event_id, v_next_version, v_next_version,
      'LOBBY-PENDING', p_draw_scope, p_group_draw_rule, 'lobby', v_pace,
      COALESCE(p_config, '{}'::jsonb), v_ceremony_duration, NULL,
      p_scheduled_start_at, true, v_caller_id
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
      'ceremony_duration_seconds', v_ceremony_duration,
      'scheduled_start_at', p_scheduled_start_at
    )
  );

  RETURN jsonb_build_object(
    'draw_id', v_draw_id,
    'reveal_status', 'lobby',
    'ceremony_duration_seconds', v_ceremony_duration,
    'scheduled_start_at', p_scheduled_start_at,
    'server_now', v_now
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.open_group_draw_lobby(uuid, text, text, text, jsonb, integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_group_draw_lobby(uuid, text, text, text, jsonb, integer, timestamptz) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. open_event_draw_lobby (5 args with trailing p_scheduled_start_at DEFAULT NULL)
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.open_event_draw_lobby(uuid, text, text, jsonb);

CREATE OR REPLACE FUNCTION public.open_event_draw_lobby(
  p_event_id UUID,
  p_draw_mode TEXT,
  p_reveal_pace TEXT,
  p_fixed_pairs JSONB DEFAULT '[]'::jsonb,
  p_scheduled_start_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_cat RECORD;
  v_existing RECORD;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_now TIMESTAMPTZ := now();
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

  SELECT c.id, c.tournament_id, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR COALESCE(public.is_platform_admin(), false)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  SELECT id, version, version_number
  INTO v_existing
  FROM public.draws
  WHERE category_id = p_event_id
    AND is_active = true
    AND reveal_status IN ('idle', 'lobby')
  ORDER BY version_number DESC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.draws
    SET draw_mode = p_draw_mode,
        reveal_pace = p_reveal_pace,
        reveal_status = 'lobby',
        reveal_started_at = NULL,
        fixed_pairs_snapshot = COALESCE(p_fixed_pairs, '[]'::jsonb),
        scheduled_start_at = p_scheduled_start_at
    WHERE id = v_existing.id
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
      scheduled_start_at,
      is_active,
      fixed_pairs_snapshot,
      locked_entries_snapshot,
      result_snapshot,
      created_by
    )
    VALUES (
      v_cat.club_id,
      v_cat.tournament_id,
      p_event_id,
      v_next_version,
      v_next_version,
      'LOBBY-PENDING',
      p_draw_mode,
      'lobby',
      p_reveal_pace,
      NULL,
      p_scheduled_start_at,
      true,
      COALESCE(p_fixed_pairs, '[]'::jsonb),
      '[]'::jsonb,
      '[]'::jsonb,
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
    'open_live_draw_lobby',
    'draws',
    v_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'version', v_next_version,
      'draw_mode', p_draw_mode,
      'reveal_pace', p_reveal_pace,
      'fixed_pair_count', jsonb_array_length(COALESCE(p_fixed_pairs, '[]'::jsonb)),
      'scheduled_start_at', p_scheduled_start_at
    )
  );

  RETURN jsonb_build_object(
    'id', v_draw_id,
    'event_id', p_event_id,
    'version', v_next_version,
    'draw_mode', p_draw_mode,
    'reveal_pace', p_reveal_pace,
    'reveal_status', 'lobby',
    'scheduled_start_at', p_scheduled_start_at,
    'server_now', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.open_event_draw_lobby(UUID, TEXT, TEXT, JSONB, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_event_draw_lobby(UUID, TEXT, TEXT, JSONB, TIMESTAMPTZ) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. update_draw_lobby_schedule (BTC/Club/Super Admin hot-update while in lobby)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_draw_lobby_schedule(
  p_event_id UUID,
  p_scheduled_start_at TIMESTAMPTZ DEFAULT NULL,
  p_draw_scope TEXT DEFAULT 'group_draw'
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_draw RECORD;
  v_now TIMESTAMPTZ := now();
  v_scope TEXT := NULLIF(BTRIM(COALESCE(p_draw_scope, '')), '');
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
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
    public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR COALESCE(public.is_platform_admin(), false)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  SELECT d.id, COALESCE(d.draw_scope, 'partner_draw') AS draw_scope, d.scheduled_start_at
  INTO v_draw
  FROM public.draws d
  WHERE d.category_id = p_event_id
    AND d.is_active = true
    AND d.reveal_status = 'lobby'
    AND (
      v_scope IS NULL
      OR (v_scope = 'partner_draw' AND COALESCE(d.draw_scope, 'partner_draw') = 'partner_draw')
      OR (v_scope <> 'partner_draw' AND d.draw_scope = v_scope)
    )
  ORDER BY COALESCE(d.version_number, d.version, 0) DESC, d.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DRAW_LOBBY_NOT_OPEN';
  END IF;

  UPDATE public.draws
  SET scheduled_start_at = p_scheduled_start_at
  WHERE id = v_draw.id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_caller_id,
    'draw_lobby_schedule_updated',
    'draw',
    v_draw.id,
    jsonb_build_object(
      'event_id', p_event_id,
      'draw_scope', v_draw.draw_scope,
      'old_value', v_draw.scheduled_start_at,
      'new_value', p_scheduled_start_at
    )
  );

  RETURN jsonb_build_object(
    'draw_id', v_draw.id,
    'event_id', p_event_id,
    'scheduled_start_at', p_scheduled_start_at,
    'server_now', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_draw_lobby_schedule(UUID, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_draw_lobby_schedule(UUID, TIMESTAMPTZ, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Update get_public_bracket_and_draw_state to expose scheduled_start_at
-- ----------------------------------------------------------------------------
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
    reveal_status, reveal_pace, reveal_started_at, scheduled_start_at, rng_seed,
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
      'scheduled_start_at', v_draw_row.scheduled_start_at,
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

-- ----------------------------------------------------------------------------
-- 5. Update get_public_draw_room_state to expose scheduled_start_at & server_now
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_draw_room_state(
  p_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_event RECORD;
  v_draw RECORD;
  v_players JSONB;
  v_has_approved_regs BOOLEAN;
BEGIN
  SELECT
    c.id AS event_id,
    c.name AS event_name,
    c.type::text AS event_type,
    c.format::text AS event_format,
    c.draw_rules,
    t.id AS tournament_id,
    t.name AS tournament_name,
    t.slug AS tournament_slug,
    t.status::text AS tournament_status,
    t.club_id,
    cl.name AS club_name,
    cl.slug AS club_slug
  INTO v_event
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  LEFT JOIN public.clubs cl ON cl.id = t.club_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    d.id,
    d.version,
    d.draw_mode,
    d.reveal_status,
    d.reveal_pace,
    d.reveal_started_at,
    d.scheduled_start_at,
    d.rng_seed,
    d.redraw_reason,
    d.fixed_pairs_snapshot,
    d.reserve_players_snapshot,
    d.result_snapshot,
    d.locked_entries_snapshot
  INTO v_draw
  FROM public.draws d
  WHERE d.category_id = p_event_id
    AND d.is_active = true
  ORDER BY d.version_number DESC, d.created_at DESC
  LIMIT 1;

  SELECT EXISTS (
    SELECT 1
    FROM public.registrations r
    WHERE r.category_id = p_event_id
      AND r.status = 'approved'
      AND (r.player_id IS NOT NULL OR r.partner_player_id IS NOT NULL)
  )
  INTO v_has_approved_regs;

  IF v_has_approved_regs THEN
    WITH reg_player_ids AS (
      SELECT DISTINCT pid AS player_id
      FROM (
        SELECT r.player_id AS pid FROM public.registrations r
        WHERE r.category_id = p_event_id AND r.status = 'approved' AND r.player_id IS NOT NULL
        UNION
        SELECT r.partner_player_id AS pid FROM public.registrations r
        WHERE r.category_id = p_event_id AND r.status = 'approved' AND r.partner_player_id IS NOT NULL
      ) u
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'player_id', p.id,
          'user_id', p.profile_id,
          'display_name', COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name),
          'gender', p.gender::text,
          'avatar_url', pr.avatar_url,
          'skill_tier', COALESCE(p.skill_tier, 'intermediate'),
          'pvna_rating', p.pvna_rating,
          'active_frame_key', paf.asset_key
        )
        ORDER BY COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name) ASC
      ),
      '[]'::jsonb
    )
    INTO v_players
    FROM reg_player_ids rp
    JOIN public.players p ON p.id = rp.player_id
    LEFT JOIN public.profiles pr ON pr.id = p.profile_id
    LEFT JOIN public.player_active_frame paf ON paf.user_id = p.profile_id;
  ELSIF v_event.club_id IS NOT NULL THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'player_id', p.id,
          'user_id', p.profile_id,
          'display_name', COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name),
          'gender', p.gender::text,
          'avatar_url', pr.avatar_url,
          'skill_tier', COALESCE(p.skill_tier, 'intermediate'),
          'pvna_rating', p.pvna_rating,
          'active_frame_key', paf.asset_key
        )
        ORDER BY COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name) ASC
      ),
      '[]'::jsonb
    )
    INTO v_players
    FROM public.players p
    LEFT JOIN public.profiles pr ON pr.id = p.profile_id
    LEFT JOIN public.player_active_frame paf ON paf.user_id = p.profile_id
    WHERE p.club_id = v_event.club_id;
  ELSE
    WITH roster_player_ids AS (
      SELECT DISTINCT tr.player_id
      FROM public.teams tm
      JOIN public.team_roster tr ON tr.team_id = tm.id
      WHERE tm.category_id = p_event_id
        AND tr.player_id IS NOT NULL
        AND tr.is_active = true
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'player_id', p.id,
          'user_id', p.profile_id,
          'display_name', COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name),
          'gender', p.gender::text,
          'avatar_url', pr.avatar_url,
          'skill_tier', COALESCE(p.skill_tier, 'intermediate'),
          'pvna_rating', p.pvna_rating,
          'active_frame_key', paf.asset_key
        )
        ORDER BY COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name) ASC
      ),
      '[]'::jsonb
    )
    INTO v_players
    FROM roster_player_ids rp
    JOIN public.players p ON p.id = rp.player_id
    LEFT JOIN public.profiles pr ON pr.id = p.profile_id
    LEFT JOIN public.player_active_frame paf ON paf.user_id = p.profile_id;
  END IF;

  RETURN jsonb_build_object(
    'server_now', v_now,
    'event', jsonb_build_object(
      'event_id', v_event.event_id,
      'event_name', v_event.event_name,
      'event_type', v_event.event_type,
      'event_format', v_event.event_format,
      'tournament_id', v_event.tournament_id,
      'tournament_name', v_event.tournament_name,
      'tournament_slug', v_event.tournament_slug,
      'tournament_status', v_event.tournament_status,
      'club_id', v_event.club_id,
      'club_name', v_event.club_name,
      'club_slug', v_event.club_slug,
      'draw_rules', v_event.draw_rules
    ),
    'draw', CASE
      WHEN v_draw.id IS NULL THEN NULL
      ELSE jsonb_build_object(
        'id', v_draw.id,
        'version', v_draw.version,
        'draw_mode', v_draw.draw_mode,
        'reveal_status', v_draw.reveal_status,
        'reveal_pace', v_draw.reveal_pace,
        'reveal_started_at', v_draw.reveal_started_at,
        'scheduled_start_at', v_draw.scheduled_start_at,
        'rng_seed', v_draw.rng_seed,
        'redraw_reason', v_draw.redraw_reason,
        'fixed_pairs', COALESCE(v_draw.fixed_pairs_snapshot, '[]'::jsonb),
        'reserve_players', COALESCE(v_draw.reserve_players_snapshot, '[]'::jsonb),
        'snapshot', CASE
          WHEN jsonb_typeof(v_draw.locked_entries_snapshot) = 'object'
               AND v_draw.locked_entries_snapshot ? 'teams'
            THEN v_draw.locked_entries_snapshot
          ELSE jsonb_build_object('teams', COALESCE(v_draw.result_snapshot, '[]'::jsonb))
        END
      )
    END,
    'players', COALESCE(v_players, '[]'::jsonb),
    'fixed_pairs', COALESCE(v_draw.fixed_pairs_snapshot, '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_draw_room_state(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_draw_room_state(UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
