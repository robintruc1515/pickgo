-- ============================================================================
-- Migration 135: Single & Bulk Match Cancellation + Restore (Club vs Club ONLY)
-- ============================================================================
-- 100% additive-only:
--   - Adds `cancelled_reason`, `cancelled_by`, `cancelled_at` to `public.team_sub_matches`.
--   - Enforces `FORBIDDEN_FORMAT` so cancellation/restore RPCs ONLY operate on
--     `club_vs_club_battle` events (never round_robin, knockout, rr_to_ko, team_battle 4, mlb_mlp).
--   - Adds `cancel_club_battle_matches(p_event_id, p_match_ids, p_reason)` (bulk + single).
--   - Adds `restore_club_battle_match(p_event_id, p_match_id)`.
--   - Updates `cancel_club_battle_sub_match(p_sub_match_id, p_reason)` to sync new columns & guard.
-- ============================================================================

ALTER TABLE public.team_sub_matches
  ADD COLUMN IF NOT EXISTS cancelled_reason TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ DEFAULT NULL;

UPDATE public.team_sub_matches
SET
  cancelled_reason = COALESCE(cancelled_reason, NULLIF(BTRIM(live_state ->> 'cancel_reason'), '')),
  cancelled_at = COALESCE(cancelled_at, updated_at)
WHERE status = 'cancelled'
  AND cancelled_reason IS NULL;

-- ---------------------------------------------------------------------------
-- 1. RPC: cancel_club_battle_matches (bulk & single atomic cancellation)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_club_battle_matches(
  p_event_id  UUID,
  p_match_ids UUID[],
  p_reason    TEXT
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
  v_clean_reason  TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_unique_ids    UUID[];
  v_sub           RECORD;
  v_found_count   INTEGER := 0;
  v_cancel_ids    UUID[] := '{}'::uuid[];
  v_parent_id     UUID := NULL;
  v_now           TIMESTAMPTZ := now();
  v_summary       JSONB;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  SELECT COALESCE(ARRAY_AGG(DISTINCT x ORDER BY x), '{}'::uuid[])
  INTO v_unique_ids
  FROM unnest(COALESCE(p_match_ids, '{}'::uuid[])) AS x
  WHERE x IS NOT NULL;

  IF COALESCE(array_length(v_unique_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'MATCH_IDS_REQUIRED';
  END IF;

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
  IF NOT (
    COALESCE((v_cfg ->> 'enabled')::boolean, true)
    AND COALESCE(v_cfg ->> 'format_preset', '') = 'club_vs_club_battle'
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_FORMAT';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('club-battle-cancel-' || p_event_id::text));

  FOR v_sub IN
    SELECT *
    FROM public.team_sub_matches
    WHERE event_id = p_event_id
      AND id = ANY(v_unique_ids)
    ORDER BY id
    FOR UPDATE
  LOOP
    v_found_count := v_found_count + 1;
    v_parent_id := COALESCE(v_parent_id, v_sub.parent_match_id);

    IF v_sub.sub_code IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') THEN
      RAISE EXCEPTION 'USE_CONFIG_TO_TOGGLE_TEAM_BATTLE';
    END IF;

    IF v_sub.status IN ('confirmed', 'walkover', 'in_progress', 'submitted') THEN
      RAISE EXCEPTION 'CANNOT_CANCEL_ACTIVE_OR_CONFIRMED_MATCH';
    END IF;

    IF v_sub.status IN ('scheduled', 'pending', 'calling') THEN
      v_cancel_ids := array_append(v_cancel_ids, v_sub.id);
    END IF;
  END LOOP;

  IF v_found_count <> array_length(v_unique_ids, 1) THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  IF COALESCE(array_length(v_cancel_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'NO_CANCELLABLE_MATCHES';
  END IF;

  UPDATE public.team_sub_matches
  SET status = 'cancelled',
      court_id = NULL,
      calling_started_at = NULL,
      cancelled_reason = v_clean_reason,
      cancelled_by = v_uid,
      cancelled_at = v_now,
      live_state = COALESCE(live_state, '{}'::jsonb) || jsonb_build_object(
        'cancel_reason', v_clean_reason,
        'cancelled_at', v_now,
        'cancelled_by', v_uid
      ),
      version = COALESCE(version, 1) + 1,
      updated_at = v_now
  WHERE id = ANY(v_cancel_ids);

  v_summary := public._recompute_club_battle_parent(v_parent_id);

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'cancel_club_battle_matches',
    'match',
    v_parent_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'match_ids', to_jsonb(v_cancel_ids),
      'cancelled_count', array_length(v_cancel_ids, 1),
      'reason', v_clean_reason,
      'active_part1_count', COALESCE((v_summary ->> 'part1_total')::int, 0),
      'new_total_possible_points', COALESCE((v_summary ->> 'max_total_points')::int, 0)
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'cancelled_count', array_length(v_cancel_ids, 1),
    'cancelled_match_ids', to_jsonb(v_cancel_ids),
    'reason', v_clean_reason,
    'active_part1_count', COALESCE((v_summary ->> 'part1_total')::int, 0),
    'new_total_possible_points', COALESCE((v_summary ->> 'max_total_points')::int, 0)
  ) || v_summary;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_club_battle_matches(UUID, UUID[], TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_club_battle_matches(UUID, UUID[], TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. RPC: restore_club_battle_match (re-enable a cancelled Part 1 match)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restore_club_battle_match(
  p_event_id UUID,
  p_match_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     UUID := (SELECT auth.uid());
  v_cat     RECORD;
  v_cfg     JSONB;
  v_sub     RECORD;
  v_summary JSONB;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  IF p_match_id IS NULL THEN
    RAISE EXCEPTION 'MATCH_ID_REQUIRED';
  END IF;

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
  IF NOT (
    COALESCE((v_cfg ->> 'enabled')::boolean, true)
    AND COALESCE(v_cfg ->> 'format_preset', '') = 'club_vs_club_battle'
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_FORMAT';
  END IF;

  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_match_id
    AND event_id = p_event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  IF v_sub.status <> 'cancelled' THEN
    RAISE EXCEPTION 'MATCH_NOT_CANCELLED';
  END IF;

  UPDATE public.team_sub_matches
  SET status = 'scheduled',
      cancelled_reason = NULL,
      cancelled_by = NULL,
      cancelled_at = NULL,
      live_state = COALESCE(live_state, '{}'::jsonb) - 'cancel_reason' - 'cancelled_at' - 'cancelled_by',
      version = COALESCE(version, 1) + 1,
      updated_at = now()
  WHERE id = p_match_id;

  v_summary := public._recompute_club_battle_parent(v_sub.parent_match_id);

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'restore_club_battle_match',
    'sub_match',
    p_match_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'sub_code', v_sub.sub_code,
      'sub_label', v_sub.sub_label,
      'previous_reason', v_sub.cancelled_reason,
      'active_part1_count', COALESCE((v_summary ->> 'part1_total')::int, 0),
      'new_total_possible_points', COALESCE((v_summary ->> 'max_total_points')::int, 0)
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'match_id', p_match_id,
    'status', 'scheduled',
    'active_part1_count', COALESCE((v_summary ->> 'part1_total')::int, 0),
    'new_total_possible_points', COALESCE((v_summary ->> 'max_total_points')::int, 0)
  ) || v_summary;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_club_battle_match(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.restore_club_battle_match(UUID, UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Sync cancel_club_battle_sub_match with new columns, court clear & FORBIDDEN_FORMAT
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
  v_cfg          JSONB;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_now          TIMESTAMPTZ := now();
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

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  IF NOT (
    COALESCE((v_cfg ->> 'enabled')::boolean, true)
    AND COALESCE(v_cfg ->> 'format_preset', '') = 'club_vs_club_battle'
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_FORMAT';
  END IF;

  IF v_sub.sub_code IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') THEN
    RAISE EXCEPTION 'USE_CONFIG_TO_TOGGLE_TEAM_BATTLE';
  END IF;

  IF v_sub.status NOT IN ('scheduled', 'pending', 'calling') THEN
    RAISE EXCEPTION 'CANNOT_CANCEL_ACTIVE_OR_CONFIRMED_MATCH';
  END IF;

  UPDATE public.team_sub_matches
  SET status = 'cancelled',
      court_id = NULL,
      calling_started_at = NULL,
      cancelled_reason = v_clean_reason,
      cancelled_by = v_uid,
      cancelled_at = v_now,
      live_state = COALESCE(live_state, '{}'::jsonb) || jsonb_build_object(
        'cancel_reason', v_clean_reason,
        'cancelled_at', v_now,
        'cancelled_by', v_uid
      ),
      version = COALESCE(version, 1) + 1,
      updated_at = v_now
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
      'reason', v_clean_reason,
      'active_part1_count', COALESCE((v_summary ->> 'part1_total')::int, 0),
      'new_total_possible_points', COALESCE((v_summary ->> 'max_total_points')::int, 0)
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'sub_match_id', p_sub_match_id,
    'status', 'cancelled',
    'reason', v_clean_reason,
    'active_part1_count', COALESCE((v_summary ->> 'part1_total')::int, 0),
    'new_total_possible_points', COALESCE((v_summary ->> 'max_total_points')::int, 0)
  ) || v_summary;
END;
$$;

NOTIFY pgrst, 'reload schema';
