-- ============================================================================
-- Migration 155: Super Admin Safe Draw History Deletion (Single & Clear All)
-- Additive-only:
--   1. admin_list_tournament_draw_events(p_tournament_id)
--   2. admin_inspect_draw_history_delete(p_event_id)
--   3. admin_delete_draw_history(p_event_id, p_mode, p_draw_id, p_reset_unplayed_schedule, p_reason)
-- Hard guarantees:
--   - FORBIDDEN_PLATFORM_ADMIN_ONLY for non-platform-admins
--   - Blocks deleting active draw or clearing all draws when any match is played/confirmed
--   - Preserves teams, team_roster, registrations, players, and append-only audit_logs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_list_tournament_draw_events(
  p_tournament_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cats JSONB := '[]'::jsonb;
BEGIN
  IF v_caller_id IS NULL OR NOT COALESCE(public.is_platform_admin(), false) THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'event_id', c.id,
        'event_name', c.name,
        'format', c.format::text,
        'category_type', c.type::text,
        'draws_count', (
          SELECT COUNT(*)::INTEGER
          FROM public.draws d
          WHERE d.category_id = c.id
        )
      )
      ORDER BY c.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_cats
  FROM public.categories c
  WHERE c.tournament_id = p_tournament_id;

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'categories', v_cats
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_tournament_draw_events(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_tournament_draw_events(UUID) TO authenticated;

-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_inspect_draw_history_delete(
  p_event_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_draws JSONB := '[]'::jsonb;
  v_active_matches_count INTEGER := 0;
  v_active_sub_matches_count INTEGER := 0;
  v_unplayed_matches_count INTEGER := 0;
  v_unplayed_sub_matches_count INTEGER := 0;
  v_groups_count INTEGER := 0;
  v_total_active INTEGER := 0;
  v_total_unplayed INTEGER := 0;
BEGIN
  IF v_caller_id IS NULL OR NOT COALESCE(public.is_platform_admin(), false) THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT
    c.id AS event_id,
    c.name AS event_name,
    c.format::text AS format,
    c.tournament_id,
    t.name AS tournament_name,
    t.status::text AS event_status
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'version', COALESCE(d.version, d.version_number, 1),
        'version_number', COALESCE(d.version_number, d.version, 1),
        'draw_scope', COALESCE(d.draw_scope, 'partner_draw'),
        'draw_mode', d.draw_mode,
        'reveal_pace', d.reveal_pace,
        'reveal_status', d.reveal_status,
        'is_active', COALESCE(d.is_active, false),
        'rng_seed', d.rng_seed,
        'redraw_reason', COALESCE(NULLIF(BTRIM(COALESCE(d.redraw_reason, '')), ''), NULLIF(BTRIM(COALESCE(d.reason, '')), '')),
        'created_at', d.created_at
      )
      ORDER BY COALESCE(d.version_number, d.version, 0) DESC, d.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_draws
  FROM public.draws d
  WHERE d.category_id = p_event_id;

  SELECT COUNT(*)::INTEGER
  INTO v_active_matches_count
  FROM public.matches m
  WHERE m.category_id = p_event_id
    AND (
      m.status::text IN ('in_progress', 'submitted', 'completed', 'walkover')
      OR COALESCE(m.is_confirmed, false) = true
    );

  SELECT COUNT(*)::INTEGER
  INTO v_active_sub_matches_count
  FROM public.team_sub_matches sm
  WHERE sm.event_id = p_event_id
    AND sm.status IN ('in_progress', 'submitted', 'confirmed', 'walkover');

  SELECT COUNT(*)::INTEGER
  INTO v_unplayed_matches_count
  FROM public.matches m
  WHERE m.category_id = p_event_id
    AND m.status::text IN ('pending', 'scheduled', 'calling')
    AND COALESCE(m.is_confirmed, false) = false;

  SELECT COUNT(*)::INTEGER
  INTO v_unplayed_sub_matches_count
  FROM public.team_sub_matches sm
  WHERE sm.event_id = p_event_id
    AND sm.status IN ('scheduled', 'calling');

  SELECT COUNT(*)::INTEGER
  INTO v_groups_count
  FROM public.groups g
  WHERE g.category_id = p_event_id;

  v_total_active := v_active_matches_count + v_active_sub_matches_count;
  v_total_unplayed := v_unplayed_matches_count + v_unplayed_sub_matches_count;

  RETURN jsonb_build_object(
    'event_id', v_cat.event_id,
    'event_name', v_cat.event_name,
    'format', v_cat.format,
    'tournament_id', v_cat.tournament_id,
    'tournament_name', v_cat.tournament_name,
    'event_status', v_cat.event_status,
    'draws', v_draws,
    'active_or_confirmed_matches_count', v_total_active,
    'unplayed_matches_count', v_total_unplayed,
    'groups_count', v_groups_count,
    'can_clear_all', (v_total_active = 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_inspect_draw_history_delete(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_inspect_draw_history_delete(UUID) TO authenticated;

-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_delete_draw_history(
  p_event_id UUID,
  p_mode TEXT,
  p_draw_id UUID DEFAULT NULL,
  p_reset_unplayed_schedule BOOLEAN DEFAULT false,
  p_reason TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_mode TEXT := LOWER(BTRIM(COALESCE(p_mode, '')));
  v_clean_reason TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_reason, '')), ''), 'Super Admin dọn lịch sử bốc thăm');
  v_cat RECORD;
  v_target RECORD;
  v_active_matches_count INTEGER := 0;
  v_active_sub_matches_count INTEGER := 0;
  v_total_active_count INTEGER := 0;
  v_deleted_summary JSONB := '[]'::jsonb;
  v_deleted_count INTEGER := 0;
  v_remaining_draws_count INTEGER := 0;
  v_remaining_matches_count INTEGER := 0;
  v_should_reset_schedule BOOLEAN := false;
BEGIN
  IF v_caller_id IS NULL OR NOT COALESCE(public.is_platform_admin(), false) THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF v_mode NOT IN ('single', 'clear_all') THEN
    RAISE EXCEPTION 'INVALID_DELETE_MODE';
  END IF;

  SELECT
    c.id,
    c.name AS event_name,
    c.tournament_id,
    t.club_id,
    t.status::text AS event_status
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id
  FOR UPDATE OF c;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  SELECT COUNT(*)::INTEGER
  INTO v_active_matches_count
  FROM public.matches m
  WHERE m.category_id = p_event_id
    AND (
      m.status::text IN ('in_progress', 'submitted', 'completed', 'walkover')
      OR COALESCE(m.is_confirmed, false) = true
    );

  SELECT COUNT(*)::INTEGER
  INTO v_active_sub_matches_count
  FROM public.team_sub_matches sm
  WHERE sm.event_id = p_event_id
    AND sm.status IN ('in_progress', 'submitted', 'confirmed', 'walkover');

  v_total_active_count := v_active_matches_count + v_active_sub_matches_count;

  IF v_mode = 'single' THEN
    IF p_draw_id IS NULL THEN
      RAISE EXCEPTION 'DRAW_NOT_FOUND';
    END IF;

    SELECT
      d.id,
      COALESCE(d.version, d.version_number, 1) AS version_num,
      d.rng_seed,
      COALESCE(d.is_active, false) AS is_active,
      d.reveal_status,
      d.draw_scope
    INTO v_target
    FROM public.draws d
    WHERE d.id = p_draw_id
      AND d.category_id = p_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'DRAW_NOT_FOUND';
    END IF;

    IF v_target.is_active AND v_total_active_count > 0 THEN
      RAISE EXCEPTION 'CANNOT_DELETE_ACTIVE_DRAW_WITH_PLAYED_MATCHES';
    END IF;

    v_deleted_summary := jsonb_build_array(
      jsonb_build_object(
        'id', v_target.id,
        'version', v_target.version_num,
        'rng_seed', v_target.rng_seed,
        'is_active', v_target.is_active,
        'reveal_status', v_target.reveal_status,
        'draw_scope', v_target.draw_scope
      )
    );
    v_deleted_count := 1;

    UPDATE public.admin_draw_presets
    SET consumed_draw_id = NULL,
        consumed_at = NULL
    WHERE consumed_draw_id = p_draw_id;

    DELETE FROM public.draws
    WHERE id = p_draw_id
      AND category_id = p_event_id;

    IF v_target.is_active AND v_total_active_count = 0 AND COALESCE(p_reset_unplayed_schedule, false) THEN
      v_should_reset_schedule := true;
    END IF;
  ELSE
    -- p_mode = 'clear_all'
    IF v_total_active_count > 0 THEN
      RAISE EXCEPTION 'CANNOT_CLEAR_DRAWS_WITH_PLAYED_MATCHES';
    END IF;

    SELECT
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', d.id,
            'version', COALESCE(d.version, d.version_number, 1),
            'rng_seed', d.rng_seed,
            'is_active', COALESCE(d.is_active, false),
            'reveal_status', d.reveal_status,
            'draw_scope', d.draw_scope
          )
          ORDER BY COALESCE(d.version_number, d.version, 0) DESC
        ),
        '[]'::jsonb
      ),
      COUNT(*)::INTEGER
    INTO v_deleted_summary, v_deleted_count
    FROM public.draws d
    WHERE d.category_id = p_event_id;

    UPDATE public.admin_draw_presets
    SET consumed_draw_id = NULL,
        consumed_at = NULL
    WHERE event_id = p_event_id
       OR consumed_draw_id IN (
         SELECT id FROM public.draws WHERE category_id = p_event_id
       );

    DELETE FROM public.draws
    WHERE category_id = p_event_id;

    IF COALESCE(p_reset_unplayed_schedule, false) THEN
      v_should_reset_schedule := true;
    END IF;
  END IF;

  IF v_should_reset_schedule THEN
    -- Remove unplayed sub-matches and matches while strictly preserving teams, rosters, registrations, players
    DELETE FROM public.team_sub_matches sm
    WHERE sm.event_id = p_event_id
      AND sm.status IN ('scheduled', 'calling', 'cancelled');

    DELETE FROM public.matches m
    WHERE m.category_id = p_event_id
      AND m.status::text IN ('pending', 'scheduled', 'calling', 'cancelled')
      AND COALESCE(m.is_confirmed, false) = false;

    DELETE FROM public.group_teams gt
    USING public.groups g
    WHERE gt.group_id = g.id
      AND g.category_id = p_event_id
      AND NOT EXISTS (
        SELECT 1
        FROM public.matches m
        WHERE m.group_id = g.id
      );

    DELETE FROM public.groups g
    WHERE g.category_id = p_event_id
      AND NOT EXISTS (
        SELECT 1
        FROM public.matches m
        WHERE m.group_id = g.id
      );

    SELECT COUNT(*)::INTEGER
    INTO v_remaining_matches_count
    FROM public.matches m
    WHERE m.category_id = p_event_id;

    IF v_remaining_matches_count = 0 THEN
      DELETE FROM public.standings_snapshots ss
      WHERE ss.category_id = p_event_id;
    END IF;
  END IF;

  SELECT COUNT(*)::INTEGER
  INTO v_remaining_draws_count
  FROM public.draws d
  WHERE d.category_id = p_event_id;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_caller_id,
    'super_admin_delete_draw_history',
    'event',
    p_event_id,
    jsonb_build_object(
      'actor_role', 'platform_admin',
      'mode', v_mode,
      'deleted_count', v_deleted_count,
      'remaining_draws_count', v_remaining_draws_count,
      'reset_unplayed_schedule', v_should_reset_schedule,
      'reason', v_clean_reason,
      'old_value', v_deleted_summary,
      'new_value', jsonb_build_object(
        'mode', v_mode,
        'deleted_count', v_deleted_count,
        'remaining_draws_count', v_remaining_draws_count,
        'reset_unplayed_schedule', v_should_reset_schedule
      )
    )
  );

  RETURN jsonb_build_object(
    'event_id', p_event_id,
    'mode', v_mode,
    'deleted_count', v_deleted_count,
    'remaining_draws_count', v_remaining_draws_count,
    'reset_unplayed_schedule', v_should_reset_schedule,
    'event_status', v_cat.event_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_draw_history(UUID, TEXT, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_draw_history(UUID, TEXT, UUID, BOOLEAN, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
