-- Migration 127: Dynamic Court Management, Maintenance Toggle, Renaming & Atomic Match/Sub-Match Reassignment
-- 100% Additive-Only, preserves match history & scores, strict BTC authorization, UUID audit_logs.

-- 1. Extend public.courts cleanly
ALTER TABLE public.courts
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS show_on_live_when_maintenance BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS maintenance_note TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'courts_status_check'
      AND conrelid = 'public.courts'::regclass
  ) THEN
    ALTER TABLE public.courts
      ADD CONSTRAINT courts_status_check
      CHECK (status IN ('available', 'active', 'maintenance', 'disabled'));
  END IF;
END $$;

ALTER TABLE public.courts REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'courts'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.courts;
  END IF;
END $$;

-- 2. RPC: add_tournament_court
CREATE OR REPLACE FUNCTION public.add_tournament_court(
  p_tournament_id UUID,
  p_name          TEXT DEFAULT NULL,
  p_count         INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_tour RECORD;
  v_allowed BOOLEAN := false;
  v_count INTEGER := GREATEST(1, LEAST(20, COALESCE(p_count, 1)));
  v_max_order INTEGER := 0;
  v_candidate_num INTEGER := 1;
  v_clean_name TEXT := NULLIF(LEFT(TRIM(COALESCE(p_name, '')), 60), '');
  v_final_name TEXT;
  v_added JSONB := '[]'::jsonb;
  v_row RECORD;
  v_active_count INTEGER := 0;
  v_total_count INTEGER := 0;
  i INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, club_id INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  v_allowed := (
    public.is_tournament_manager(p_tournament_id)
    OR public.is_tournament_scorer_or_manager(p_tournament_id)
    OR (v_tour.club_id IS NOT NULL AND public.is_club_staff(v_tour.club_id))
    OR public.is_platform_admin()
  );
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(MAX(display_order), 0)
  INTO v_max_order
  FROM public.courts
  WHERE tournament_id = p_tournament_id;

  SELECT COALESCE(MAX(
    CASE
      WHEN name ~ '^Sân\s+[0-9]+$' THEN substring(name FROM '[0-9]+$')::int
      ELSE NULL
    END
  ), 0) + 1
  INTO v_candidate_num
  FROM public.courts
  WHERE tournament_id = p_tournament_id;

  v_candidate_num := GREATEST(v_candidate_num, v_max_order + 1, 1);

  FOR i IN 1..v_count LOOP
    v_max_order := v_max_order + 1;

    IF i = 1 AND v_clean_name IS NOT NULL THEN
      v_final_name := v_clean_name;
    ELSE
      LOOP
        v_final_name := 'Sân ' || v_candidate_num::text;
        EXIT WHEN NOT EXISTS (
          SELECT 1
          FROM public.courts
          WHERE tournament_id = p_tournament_id
            AND lower(trim(name)) = lower(trim(v_final_name))
        );
        v_candidate_num := v_candidate_num + 1;
      END LOOP;
      v_candidate_num := v_candidate_num + 1;
    END IF;

    INSERT INTO public.courts (
      tournament_id,
      name,
      display_order,
      is_active,
      status,
      show_on_live_when_maintenance
    ) VALUES (
      p_tournament_id,
      v_final_name,
      v_max_order,
      true,
      'active',
      false
    )
    RETURNING id, name, display_order, is_active, status
    INTO v_row;

    v_added := v_added || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'name', v_row.name,
      'display_order', v_row.display_order,
      'is_active', v_row.is_active,
      'status', v_row.status
    ));
  END LOOP;

  SELECT
    COUNT(*) FILTER (WHERE is_active = true AND status IN ('active', 'available'))::int,
    COUNT(*)::int
  INTO v_active_count, v_total_count
  FROM public.courts
  WHERE tournament_id = p_tournament_id;

  UPDATE public.tournaments
  SET court_count = GREATEST(1, v_active_count),
      updated_at = now()
  WHERE id = p_tournament_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_tour.club_id,
    p_tournament_id,
    v_uid,
    'add_tournament_court',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'count', v_count,
      'added_courts', v_added,
      'active_count', v_active_count,
      'total_count', v_total_count
    )
  );

  RETURN jsonb_build_object(
    'added_courts', v_added,
    'active_count', v_active_count,
    'total_count', v_total_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.add_tournament_court(UUID, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_tournament_court(UUID, TEXT, INTEGER) TO authenticated;

-- 3. RPC: rename_tournament_court
CREATE OR REPLACE FUNCTION public.rename_tournament_court(
  p_court_id UUID,
  p_name     TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_court RECORD;
  v_tour RECORD;
  v_allowed BOOLEAN := false;
  v_clean_name TEXT := LEFT(TRIM(COALESCE(p_name, '')), 60);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_clean_name = '' THEN
    RAISE EXCEPTION 'INVALID_COURT_NAME';
  END IF;

  SELECT * INTO v_court
  FROM public.courts
  WHERE id = p_court_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'COURT_NOT_FOUND';
  END IF;

  SELECT id, club_id INTO v_tour
  FROM public.tournaments
  WHERE id = v_court.tournament_id;

  v_allowed := (
    public.is_tournament_manager(v_court.tournament_id)
    OR public.is_tournament_scorer_or_manager(v_court.tournament_id)
    OR (v_tour.club_id IS NOT NULL AND public.is_club_staff(v_tour.club_id))
    OR public.is_platform_admin()
  );
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  UPDATE public.courts
  SET name = v_clean_name,
      updated_at = now()
  WHERE id = p_court_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_tour.club_id,
    v_court.tournament_id,
    v_uid,
    'rename_tournament_court',
    'court',
    p_court_id,
    jsonb_build_object(
      'old_name', v_court.name,
      'new_name', v_clean_name
    )
  );

  RETURN jsonb_build_object(
    'id', p_court_id,
    'old_name', v_court.name,
    'name', v_clean_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rename_tournament_court(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rename_tournament_court(UUID, TEXT) TO authenticated;

-- 4. RPC: set_tournament_court_status
CREATE OR REPLACE FUNCTION public.set_tournament_court_status(
  p_court_id      UUID,
  p_action        TEXT,
  p_reassign_mode TEXT DEFAULT 'queue',
  p_show_on_live  BOOLEAN DEFAULT false,
  p_note          TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_court RECORD;
  v_tour RECORD;
  v_allowed BOOLEAN := false;
  v_action TEXT := LOWER(TRIM(COALESCE(p_action, '')));
  v_mode TEXT := LOWER(TRIM(COALESCE(p_reassign_mode, 'queue')));
  v_has_live BOOLEAN := false;
  v_has_history BOOLEAN := false;
  v_moved_count INTEGER := 0;
  v_deleted BOOLEAN := false;
  v_soft_disabled BOOLEAN := false;
  v_active_courts UUID[] := '{}'::uuid[];
  v_active_len INTEGER := 0;
  v_idx INTEGER := 0;
  v_target_court UUID;
  v_m RECORD;
  v_sm RECORD;
  v_active_count INTEGER := 0;
  v_total_count INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_action NOT IN ('activate', 'maintenance', 'disable', 'delete') THEN
    RAISE EXCEPTION 'INVALID_COURT_ACTION';
  END IF;

  IF v_mode NOT IN ('queue', 'redistribute') THEN
    RAISE EXCEPTION 'INVALID_REASSIGN_MODE';
  END IF;

  SELECT * INTO v_court
  FROM public.courts
  WHERE id = p_court_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'COURT_NOT_FOUND';
  END IF;

  SELECT id, club_id INTO v_tour
  FROM public.tournaments
  WHERE id = v_court.tournament_id;

  v_allowed := (
    public.is_tournament_manager(v_court.tournament_id)
    OR public.is_tournament_scorer_or_manager(v_court.tournament_id)
    OR (v_tour.club_id IS NOT NULL AND public.is_club_staff(v_tour.club_id))
    OR public.is_platform_admin()
  );
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_action = 'activate' THEN
    UPDATE public.courts
    SET is_active = true,
        status = 'active',
        show_on_live_when_maintenance = false,
        maintenance_note = NULL,
        updated_at = now()
    WHERE id = p_court_id;
  ELSE
    -- Block deactivation if an in_progress match or sub-match is currently running on this court
    SELECT (
      EXISTS (
        SELECT 1 FROM public.matches
        WHERE court_id = p_court_id AND status = 'in_progress'
      )
      OR EXISTS (
        SELECT 1 FROM public.team_sub_matches
        WHERE court_id = p_court_id AND status = 'in_progress'
      )
    ) INTO v_has_live;

    IF v_has_live THEN
      RAISE EXCEPTION 'COURT_HAS_IN_PROGRESS_MATCH';
    END IF;

    -- Build candidate active courts ordered by current load ascending
    IF v_mode = 'redistribute' THEN
      SELECT ARRAY(
        SELECT c.id
        FROM public.courts c
        WHERE c.tournament_id = v_court.tournament_id
          AND c.id <> p_court_id
          AND c.is_active = true
          AND c.status IN ('active', 'available')
        ORDER BY (
          (SELECT COUNT(*) FROM public.matches m WHERE m.court_id = c.id AND m.status IN ('scheduled', 'calling', 'in_progress'))
          + (SELECT COUNT(*) FROM public.team_sub_matches sm WHERE sm.court_id = c.id AND sm.status IN ('scheduled', 'calling', 'in_progress'))
        ) ASC, c.display_order ASC
      ) INTO v_active_courts;
      v_active_len := COALESCE(array_length(v_active_courts, 1), 0);
    END IF;

    -- Move non-started matches off this court
    FOR v_m IN
      SELECT id, status
      FROM public.matches
      WHERE court_id = p_court_id
        AND status IN ('pending', 'scheduled', 'calling')
      ORDER BY scheduled_time ASC NULLS LAST, round ASC, match_index ASC
      FOR UPDATE
    LOOP
      IF v_mode = 'redistribute' AND v_active_len > 0 THEN
        v_idx := v_idx + 1;
        v_target_court := v_active_courts[((v_idx - 1) % v_active_len) + 1];
        UPDATE public.matches
        SET court_id = v_target_court,
            status = CASE WHEN status = 'calling' THEN 'scheduled'::public.match_status ELSE status END,
            version = COALESCE(version, 1) + 1
        WHERE id = v_m.id;
      ELSE
        UPDATE public.matches
        SET court_id = NULL,
            status = CASE
              WHEN status IN ('scheduled', 'calling') THEN 'pending'::public.match_status
              ELSE status
            END,
            version = COALESCE(version, 1) + 1
        WHERE id = v_m.id;
      END IF;
      v_moved_count := v_moved_count + 1;
    END LOOP;

    -- Move non-started Team Battle sub-matches off this court
    FOR v_sm IN
      SELECT id, status
      FROM public.team_sub_matches
      WHERE court_id = p_court_id
        AND status IN ('scheduled', 'calling')
      ORDER BY scheduled_at ASC NULLS LAST, slot_order ASC
      FOR UPDATE
    LOOP
      IF v_mode = 'redistribute' AND v_active_len > 0 THEN
        v_idx := v_idx + 1;
        v_target_court := v_active_courts[((v_idx - 1) % v_active_len) + 1];
        UPDATE public.team_sub_matches
        SET court_id = v_target_court,
            status = CASE WHEN status = 'calling' THEN 'scheduled' ELSE status END,
            calling_started_at = CASE WHEN status = 'calling' THEN NULL ELSE calling_started_at END,
            version = COALESCE(version, 1) + 1,
            updated_at = now()
        WHERE id = v_sm.id;
      ELSE
        UPDATE public.team_sub_matches
        SET court_id = NULL,
            status = CASE WHEN status = 'calling' THEN 'scheduled' ELSE status END,
            calling_started_at = NULL,
            version = COALESCE(version, 1) + 1,
            updated_at = now()
        WHERE id = v_sm.id;
      END IF;
      v_moved_count := v_moved_count + 1;
    END LOOP;

    -- Check whether any match history still references this court
    SELECT (
      EXISTS (SELECT 1 FROM public.matches WHERE court_id = p_court_id)
      OR EXISTS (SELECT 1 FROM public.team_sub_matches WHERE court_id = p_court_id)
    ) INTO v_has_history;

    IF v_action = 'delete' AND NOT v_has_history THEN
      DELETE FROM public.courts WHERE id = p_court_id;
      v_deleted := true;
    ELSIF v_action = 'delete' AND v_has_history THEN
      UPDATE public.courts
      SET is_active = false,
          status = 'disabled',
          show_on_live_when_maintenance = false,
          updated_at = now()
      WHERE id = p_court_id;
      v_soft_disabled := true;
    ELSIF v_action = 'maintenance' THEN
      UPDATE public.courts
      SET is_active = false,
          status = 'maintenance',
          show_on_live_when_maintenance = COALESCE(p_show_on_live, false),
          maintenance_note = NULLIF(LEFT(TRIM(COALESCE(p_note, '')), 120), ''),
          updated_at = now()
      WHERE id = p_court_id;
    ELSE
      UPDATE public.courts
      SET is_active = false,
          status = 'disabled',
          show_on_live_when_maintenance = false,
          maintenance_note = NULLIF(LEFT(TRIM(COALESCE(p_note, '')), 120), ''),
          updated_at = now()
      WHERE id = p_court_id;
    END IF;
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE is_active = true AND status IN ('active', 'available'))::int,
    COUNT(*)::int
  INTO v_active_count, v_total_count
  FROM public.courts
  WHERE tournament_id = v_court.tournament_id;

  UPDATE public.tournaments
  SET court_count = GREATEST(1, v_active_count),
      updated_at = now()
  WHERE id = v_court.tournament_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_tour.club_id,
    v_court.tournament_id,
    v_uid,
    'set_tournament_court_status',
    'court',
    p_court_id,
    jsonb_build_object(
      'court_name', v_court.name,
      'requested_action', v_action,
      'reassign_mode', v_mode,
      'moved_matches_count', v_moved_count,
      'deleted', v_deleted,
      'soft_disabled', v_soft_disabled,
      'show_on_live_when_maintenance', COALESCE(p_show_on_live, false),
      'active_count', v_active_count,
      'total_count', v_total_count
    )
  );

  RETURN jsonb_build_object(
    'court_id', p_court_id,
    'action', v_action,
    'deleted', v_deleted,
    'soft_disabled', v_soft_disabled,
    'moved_matches_count', v_moved_count,
    'active_count', v_active_count,
    'total_count', v_total_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_tournament_court_status(UUID, TEXT, TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_tournament_court_status(UUID, TEXT, TEXT, BOOLEAN, TEXT) TO authenticated;

-- 5. RPC: reassign_match_court (Supports both public.matches and public.team_sub_matches + atomic 2-court swap)
CREATE OR REPLACE FUNCTION public.reassign_match_court(
  p_target_type      TEXT,
  p_target_id        UUID,
  p_new_court_id     UUID DEFAULT NULL,
  p_swap_if_occupied BOOLEAN DEFAULT false,
  p_reason           TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_type TEXT := LOWER(TRIM(COALESCE(p_target_type, '')));
  v_tournament_id UUID;
  v_club_id UUID;
  v_allowed BOOLEAN := false;
  v_old_court_id UUID;
  v_old_court_name TEXT;
  v_new_court_name TEXT;
  v_target_status TEXT;
  v_team1_id UUID;
  v_team2_id UUID;
  v_new_court RECORD;
  v_conflict_type TEXT := NULL;
  v_conflict_id UUID := NULL;
  v_conflict_status TEXT := NULL;
  v_conflict_label TEXT := NULL;
  v_conflict_t1 UUID := NULL;
  v_conflict_t2 UUID := NULL;
  v_swapped BOOLEAN := false;
  v_notify_ids UUID[] := '{}'::uuid[];
  v_clean_reason TEXT := NULLIF(LEFT(TRIM(COALESCE(p_reason, '')), 200), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_type NOT IN ('match', 'sub_match') THEN
    RAISE EXCEPTION 'INVALID_TARGET_TYPE';
  END IF;

  IF v_type = 'match' THEN
    SELECT m.tournament_id, m.court_id, m.status::text, m.team1_id, m.team2_id
    INTO v_tournament_id, v_old_court_id, v_target_status, v_team1_id, v_team2_id
    FROM public.matches m
    WHERE m.id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'MATCH_NOT_FOUND';
    END IF;

    IF v_target_status IN ('completed', 'walkover', 'cancelled') THEN
      RAISE EXCEPTION 'MATCH_ALREADY_FINISHED';
    END IF;
  ELSE
    SELECT sm.tournament_id, sm.court_id, sm.status, pm.team1_id, pm.team2_id
    INTO v_tournament_id, v_old_court_id, v_target_status, v_team1_id, v_team2_id
    FROM public.team_sub_matches sm
    JOIN public.matches pm ON pm.id = sm.parent_match_id
    WHERE sm.id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
    END IF;

    IF v_target_status IN ('confirmed', 'walkover', 'cancelled') THEN
      RAISE EXCEPTION 'MATCH_ALREADY_FINISHED';
    END IF;
  END IF;

  SELECT club_id INTO v_club_id
  FROM public.tournaments
  WHERE id = v_tournament_id;

  v_allowed := (
    public.is_tournament_manager(v_tournament_id)
    OR public.is_tournament_scorer_or_manager(v_tournament_id)
    OR (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_platform_admin()
  );
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_old_court_id IS NOT NULL THEN
    SELECT name INTO v_old_court_name FROM public.courts WHERE id = v_old_court_id;
  END IF;

  IF v_old_court_id IS NOT DISTINCT FROM p_new_court_id THEN
    RETURN jsonb_build_object(
      'reassigned', true,
      'conflict', false,
      'swapped', false,
      'old_court_id', v_old_court_id,
      'old_court_name', v_old_court_name,
      'new_court_id', p_new_court_id,
      'new_court_name', v_old_court_name,
      'target_status', v_target_status,
      'notify_user_ids', '[]'::jsonb
    );
  END IF;

  IF p_new_court_id IS NOT NULL THEN
    SELECT id, tournament_id, name, is_active, status
    INTO v_new_court
    FROM public.courts
    WHERE id = p_new_court_id
    FOR UPDATE;

    IF NOT FOUND OR v_new_court.tournament_id <> v_tournament_id THEN
      RAISE EXCEPTION 'COURT_NOT_FOUND';
    END IF;

    IF NOT v_new_court.is_active OR v_new_court.status NOT IN ('active', 'available') THEN
      RAISE EXCEPTION 'COURT_INACTIVE_OR_MAINTENANCE';
    END IF;

    v_new_court_name := v_new_court.name;

    -- Check live/calling occupancy on target court across regular matches & sub-matches
    SELECT
      'match',
      m.id,
      m.status::text,
      COALESCE(t1.name, 'TBD') || ' vs ' || COALESCE(t2.name, 'TBD'),
      m.team1_id,
      m.team2_id
    INTO v_conflict_type, v_conflict_id, v_conflict_status, v_conflict_label, v_conflict_t1, v_conflict_t2
    FROM public.matches m
    LEFT JOIN public.teams t1 ON t1.id = m.team1_id
    LEFT JOIN public.teams t2 ON t2.id = m.team2_id
    WHERE m.court_id = p_new_court_id
      AND m.status IN ('calling', 'in_progress')
      AND NOT (v_type = 'match' AND m.id = p_target_id)
    ORDER BY CASE WHEN m.status = 'in_progress' THEN 0 ELSE 1 END, m.started_at DESC NULLS LAST, m.round ASC, m.match_index ASC
    LIMIT 1
    FOR UPDATE OF m;

    IF v_conflict_id IS NULL THEN
      SELECT
        'sub_match',
        sm.id,
        sm.status,
        sm.sub_label || ': ' || COALESCE(t1.name, 'TBD') || ' vs ' || COALESCE(t2.name, 'TBD'),
        pm.team1_id,
        pm.team2_id
      INTO v_conflict_type, v_conflict_id, v_conflict_status, v_conflict_label, v_conflict_t1, v_conflict_t2
      FROM public.team_sub_matches sm
      JOIN public.matches pm ON pm.id = sm.parent_match_id
      LEFT JOIN public.teams t1 ON t1.id = pm.team1_id
      LEFT JOIN public.teams t2 ON t2.id = pm.team2_id
      WHERE sm.court_id = p_new_court_id
        AND sm.status IN ('calling', 'in_progress')
        AND NOT (v_type = 'sub_match' AND sm.id = p_target_id)
      ORDER BY CASE WHEN sm.status = 'in_progress' THEN 0 ELSE 1 END, sm.updated_at DESC
      LIMIT 1
      FOR UPDATE OF sm;
    END IF;

    IF v_conflict_id IS NOT NULL AND NOT COALESCE(p_swap_if_occupied, false) THEN
      RETURN jsonb_build_object(
        'reassigned', false,
        'conflict', true,
        'conflict_type', v_conflict_type,
        'conflict_id', v_conflict_id,
        'conflict_status', v_conflict_status,
        'conflict_label', v_conflict_label,
        'new_court_id', p_new_court_id,
        'new_court_name', v_new_court_name,
        'can_swap', true
      );
    END IF;

    IF v_conflict_id IS NOT NULL AND COALESCE(p_swap_if_occupied, false) THEN
      v_swapped := true;
      IF v_conflict_type = 'match' THEN
        UPDATE public.matches
        SET court_id = v_old_court_id,
            status = CASE
              WHEN v_old_court_id IS NULL AND status = 'scheduled' THEN 'pending'::public.match_status
              ELSE status
            END,
            version = COALESCE(version, 1) + 1
        WHERE id = v_conflict_id;
      ELSE
        UPDATE public.team_sub_matches
        SET court_id = v_old_court_id,
            version = COALESCE(version, 1) + 1,
            updated_at = now()
        WHERE id = v_conflict_id;
      END IF;
    END IF;
  END IF;

  -- Move target match/sub-match preserving all scores and live state
  IF v_type = 'match' THEN
    UPDATE public.matches
    SET court_id = p_new_court_id,
        status = CASE
          WHEN p_new_court_id IS NOT NULL AND status = 'pending' THEN 'scheduled'::public.match_status
          WHEN p_new_court_id IS NULL AND status = 'scheduled' THEN 'pending'::public.match_status
          ELSE status
        END,
        version = COALESCE(version, 1) + 1
    WHERE id = p_target_id;
  ELSE
    UPDATE public.team_sub_matches
    SET court_id = p_new_court_id,
        calling_started_at = CASE WHEN p_new_court_id IS NULL AND status = 'calling' THEN NULL ELSE calling_started_at END,
        status = CASE WHEN p_new_court_id IS NULL AND status = 'calling' THEN 'scheduled' ELSE status END,
        version = COALESCE(version, 1) + 1,
        updated_at = now()
    WHERE id = p_target_id;
  END IF;

  -- Collect profile IDs for Web Push notification when live/calling match moves to another court
  IF p_new_court_id IS NOT NULL AND v_target_status IN ('calling', 'in_progress') THEN
    SELECT ARRAY(
      SELECT DISTINCT uid FROM (
        SELECT tr.profile_id AS uid
        FROM public.team_roster tr
        WHERE tr.is_active = true
          AND tr.profile_id IS NOT NULL
          AND tr.team_id IN (v_team1_id, v_team2_id, v_conflict_t1, v_conflict_t2)
        UNION
        SELECT p.profile_id AS uid
        FROM public.team_players tp
        JOIN public.players p ON p.id = tp.player_id
        WHERE p.profile_id IS NOT NULL
          AND tp.team_id IN (v_team1_id, v_team2_id, v_conflict_t1, v_conflict_t2)
      ) sub
      WHERE uid IS NOT NULL
    ) INTO v_notify_ids;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_club_id,
    v_tournament_id,
    v_uid,
    'reassign_match_court',
    v_type,
    p_target_id,
    jsonb_build_object(
      'old_court_id', v_old_court_id,
      'old_court_name', v_old_court_name,
      'new_court_id', p_new_court_id,
      'new_court_name', v_new_court_name,
      'swapped', v_swapped,
      'swap_partner_type', v_conflict_type,
      'swap_partner_id', v_conflict_id,
      'target_status', v_target_status,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'reassigned', true,
    'conflict', false,
    'swapped', v_swapped,
    'swap_partner_label', v_conflict_label,
    'old_court_id', v_old_court_id,
    'old_court_name', v_old_court_name,
    'new_court_id', p_new_court_id,
    'new_court_name', v_new_court_name,
    'target_status', v_target_status,
    'notify_user_ids', to_jsonb(COALESCE(v_notify_ids, '{}'::uuid[]))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reassign_match_court(TEXT, UUID, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reassign_match_court(TEXT, UUID, UUID, BOOLEAN, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
