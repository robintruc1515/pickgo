-- ============================================================================
-- Migration 139: Rotating Partner Ranking Modes (Hybrid Mixer / Mixer / Americano)
-- ============================================================================
-- 100% additive-only:
--   1. Adds atomic RPC `public.update_rotating_ranking_mode` supporting both
--      `'event'` (`public.categories` where `format = 'random_partner_8'`) and
--      `'scar_session'` (`public.scar_sessions` where `pairing_mode` is rotating).
--      Requires non-empty `p_reason` once at least 1 match has been completed,
--      invalidates stale `standings_snapshots`, and writes an `audit_logs` record
--      with strict `UUID` `entity_id`.
--   2. Updates `assign_and_generate_scar_rotation` to preserve/store
--      `individual_ranking_mode` & `custom_tiebreak_note` inside `rotation_config`.
--   3. Updates `create_scar_session` to accept optional `p_ranking_mode` and
--      `p_custom_tiebreak_note` (default `'hybrid_mixer'`).
-- ============================================================================

-- 1. RPC: update_rotating_ranking_mode
CREATE OR REPLACE FUNCTION public.update_rotating_ranking_mode(
  p_target_type          TEXT,
  p_target_id            UUID,
  p_ranking_mode         TEXT,
  p_reason               TEXT DEFAULT NULL,
  p_custom_tiebreak_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid           UUID := (SELECT auth.uid());
  v_target_type   TEXT := LOWER(BTRIM(COALESCE(p_target_type, '')));
  v_mode          TEXT := LOWER(BTRIM(COALESCE(p_ranking_mode, '')));
  v_clean_reason  TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_tiebreak_note TEXT := COALESCE(
    NULLIF(BTRIM(COALESCE(p_custom_tiebreak_note, '')), ''),
    'Đối đầu trực tiếp / Bốc thăm BTC quyết định'
  );
  v_cat           RECORD;
  v_session       RECORD;
  v_has_completed BOOLEAN := false;
  v_old_mode      TEXT := 'hybrid_mixer';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_target_id IS NULL OR v_target_type NOT IN ('event', 'scar_session') THEN
    RAISE EXCEPTION 'INVALID_TARGET_TYPE';
  END IF;

  IF v_mode NOT IN ('hybrid_mixer', 'mixer', 'americano') THEN
    RAISE EXCEPTION 'INVALID_RANKING_MODE';
  END IF;

  IF v_target_type = 'event' THEN
    SELECT c.*, t.club_id
    INTO v_cat
    FROM public.categories c
    JOIN public.tournaments t ON t.id = c.tournament_id
    WHERE c.id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'EVENT_NOT_FOUND';
    END IF;

    IF v_cat.format::text <> 'random_partner_8' THEN
      RAISE EXCEPTION 'FORBIDDEN_FORMAT';
    END IF;

    IF NOT (
      (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
      OR public.is_tournament_manager(v_cat.tournament_id)
      OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
      OR public.is_platform_admin()
    ) THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.matches m
      WHERE m.category_id = p_target_id
        AND (m.status::text IN ('completed', 'walkover') OR m.is_confirmed = true)
    )
    INTO v_has_completed;

    IF v_has_completed AND v_clean_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED_AFTER_MATCHES_STARTED';
    END IF;

    v_old_mode := LOWER(COALESCE(
      NULLIF(BTRIM(v_cat.ranking_rules ->> 'individual_ranking_mode'), ''),
      NULLIF(BTRIM(v_cat.rotation_config ->> 'individual_ranking_mode'), ''),
      'hybrid_mixer'
    ));
    IF v_old_mode NOT IN ('hybrid_mixer', 'mixer', 'americano') THEN
      v_old_mode := 'hybrid_mixer';
    END IF;

    IF NULLIF(BTRIM(COALESCE(p_custom_tiebreak_note, '')), '') IS NULL THEN
      v_tiebreak_note := COALESCE(
        NULLIF(BTRIM(v_cat.ranking_rules ->> 'custom_tiebreak_note'), ''),
        NULLIF(BTRIM(v_cat.rotation_config ->> 'custom_tiebreak_note'), ''),
        NULLIF(BTRIM(v_cat.rotation_config ->> 'tiebreak_note'), ''),
        'Đối đầu trực tiếp / Bốc thăm BTC quyết định'
      );
    END IF;

    UPDATE public.categories
    SET
      ranking_rules = COALESCE(ranking_rules, '{}'::jsonb) || jsonb_build_object(
        'individual_ranking_mode', v_mode,
        'custom_tiebreak_note', v_tiebreak_note,
        'updated_at', now()
      ),
      rotation_config = COALESCE(rotation_config, '{}'::jsonb) || jsonb_build_object(
        'individual_ranking_mode', v_mode,
        'tiebreak_note', v_tiebreak_note,
        'custom_tiebreak_note', v_tiebreak_note
      )
    WHERE id = p_target_id;

    DELETE FROM public.standings_snapshots
    WHERE category_id = p_target_id;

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
      v_uid,
      'update_rotating_ranking_mode',
      'category',
      p_target_id,
      jsonb_build_object(
        'target_type', 'event',
        'old_mode', v_old_mode,
        'new_mode', v_mode,
        'custom_tiebreak_note', v_tiebreak_note,
        'reason', v_clean_reason,
        'had_completed_matches', v_has_completed
      )
    );
  ELSE
    SELECT id, club_id, created_by, status, pairing_mode, rotation_config
    INTO v_session
    FROM public.scar_sessions
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SCAR_SESSION_NOT_FOUND';
    END IF;

    IF v_session.pairing_mode NOT IN ('random_partner_rotation', 'random_partner_8') THEN
      RAISE EXCEPTION 'FORBIDDEN_FORMAT';
    END IF;

    IF v_session.created_by <> v_uid AND NOT public.is_platform_admin() THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.scar_matches sm
      WHERE sm.session_id = p_target_id
        AND sm.status = 'completed'
    )
    INTO v_has_completed;

    IF v_has_completed AND v_clean_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED_AFTER_MATCHES_STARTED';
    END IF;

    v_old_mode := LOWER(COALESCE(
      NULLIF(BTRIM(v_session.rotation_config ->> 'individual_ranking_mode'), ''),
      'hybrid_mixer'
    ));
    IF v_old_mode NOT IN ('hybrid_mixer', 'mixer', 'americano') THEN
      v_old_mode := 'hybrid_mixer';
    END IF;

    IF NULLIF(BTRIM(COALESCE(p_custom_tiebreak_note, '')), '') IS NULL THEN
      v_tiebreak_note := COALESCE(
        NULLIF(BTRIM(v_session.rotation_config ->> 'custom_tiebreak_note'), ''),
        'Đối đầu trực tiếp / Bốc thăm BTC quyết định'
      );
    END IF;

    UPDATE public.scar_sessions
    SET
      rotation_config = COALESCE(rotation_config, '{}'::jsonb) || jsonb_build_object(
        'individual_ranking_mode', v_mode,
        'custom_tiebreak_note', v_tiebreak_note
      ),
      version = version + 1,
      updated_at = now()
    WHERE id = p_target_id;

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
      v_session.club_id,
      NULL,
      v_uid,
      'update_rotating_ranking_mode',
      'scar_session',
      p_target_id,
      jsonb_build_object(
        'target_type', 'scar_session',
        'old_mode', v_old_mode,
        'new_mode', v_mode,
        'custom_tiebreak_note', v_tiebreak_note,
        'reason', v_clean_reason,
        'had_completed_matches', v_has_completed
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'target_type', v_target_type,
    'target_id', p_target_id,
    'old_mode', v_old_mode,
    'ranking_mode', v_mode,
    'custom_tiebreak_note', v_tiebreak_note,
    'had_completed_matches', v_has_completed
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_rotating_ranking_mode(TEXT, UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_rotating_ranking_mode(TEXT, UUID, TEXT, TEXT, TEXT) TO authenticated;

-- 2. Extend `assign_and_generate_scar_rotation` to preserve/store ranking mode & tie-break note
DROP FUNCTION IF EXISTS public.assign_and_generate_scar_rotation(
  UUID,
  TEXT,
  JSONB,
  TEXT,
  BOOLEAN,
  TEXT[]
);

CREATE OR REPLACE FUNCTION public.assign_and_generate_scar_rotation(
  p_session_id           UUID,
  p_mode                 TEXT DEFAULT 'random_draw',
  p_manual_slots         JSONB DEFAULT NULL,
  p_rng_seed             TEXT DEFAULT NULL,
  p_short_cycle          BOOLEAN DEFAULT false,
  p_court_names          TEXT[] DEFAULT NULL,
  p_ranking_mode         TEXT DEFAULT NULL,
  p_custom_tiebreak_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_mode TEXT := CASE WHEN p_mode = 'manual' THEN 'manual' ELSE 'random_draw' END;
  v_seed TEXT;
  v_n INTEGER;
  v_court_count INTEGER;
  v_total_rounds INTEGER;
  v_short_cycle BOOLEAN := COALESCE(p_short_cycle, false);
  v_court_names TEXT[];
  v_ranking_mode TEXT;
  v_tiebreak_note TEXT;
  v_ordered_ids UUID[] := ARRAY[]::UUID[];
  v_ordered_names TEXT[] := ARRAY[]::TEXT[];
  v_eligible_ids UUID[] := ARRAY[]::UUID[];
  v_slots_json JSONB := '{}'::jsonb;
  v_round_byes_json JSONB := '{}'::jsonb;
  v_rot_config JSONB;
  v_code TEXT;
  v_raw_slot JSONB;
  v_pid UUID;
  v_pname TEXT;
  v_base_match_num INTEGER := 0;
  v_matches_created INTEGER := 0;
  v_match_id UUID;
  v_r INTEGER;
  v_r0 INTEGER;
  v_k INTEGER;
  v_k7 INTEGER[] := ARRAY[0, 3, 6, 2, 5, 1, 4];
  v_c1_a1 INTEGER;
  v_c1_a2 INTEGER;
  v_c1_b1 INTEGER;
  v_c1_b2 INTEGER;
  v_c2_a1 INTEGER;
  v_c2_a2 INTEGER;
  v_c2_b1 INTEGER;
  v_c2_b2 INTEGER;
  v_bye_idxs INTEGER[];
  v_bidx INTEGER;
  v_bye_arr JSONB;
  v_i INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, club_id, created_by, status, pairing_mode, rotation_config
  INTO v_session
  FROM public.scar_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_SESSION_NOT_FOUND';
  END IF;

  IF v_session.created_by <> v_uid AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'ONLY_HOST_CAN_MANAGE_ROTATION';
  END IF;

  IF v_session.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'SCAR_SESSION_CLOSED';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.scar_matches
    WHERE session_id = p_session_id
      AND status IN ('playing', 'pending_confirm', 'completed')
  ) THEN
    RAISE EXCEPTION 'ROTATION_LOCKED_MATCHES_STARTED';
  END IF;

  SELECT ARRAY_AGG(ssp.player_id ORDER BY ssp.created_at ASC, ssp.player_id ASC)
  INTO v_eligible_ids
  FROM public.scar_session_participants ssp
  WHERE ssp.session_id = p_session_id
    AND ssp.rsvp_status <> 'declined';

  v_n := COALESCE(array_length(v_eligible_ids, 1), 0);
  IF v_n < 6 OR v_n > 10 THEN
    RAISE EXCEPTION 'PLAYER_COUNT_MUST_BE_6_TO_10';
  END IF;

  v_court_names := ARRAY[
    COALESCE(
      NULLIF(trim(p_court_names[1]), ''),
      NULLIF(trim(v_session.rotation_config -> 'court_names' ->> 0), ''),
      'Sân 1'
    ),
    COALESCE(
      NULLIF(trim(p_court_names[2]), ''),
      NULLIF(trim(v_session.rotation_config -> 'court_names' ->> 1), ''),
      'Sân 2'
    )
  ];

  v_ranking_mode := LOWER(COALESCE(
    NULLIF(BTRIM(COALESCE(p_ranking_mode, '')), ''),
    NULLIF(BTRIM(v_session.rotation_config ->> 'individual_ranking_mode'), ''),
    'hybrid_mixer'
  ));
  IF v_ranking_mode NOT IN ('hybrid_mixer', 'mixer', 'americano') THEN
    v_ranking_mode := 'hybrid_mixer';
  END IF;

  v_tiebreak_note := COALESCE(
    NULLIF(BTRIM(COALESCE(p_custom_tiebreak_note, '')), ''),
    NULLIF(BTRIM(v_session.rotation_config ->> 'custom_tiebreak_note'), ''),
    'Đối đầu trực tiếp / Bốc thăm BTC quyết định'
  );

  v_short_cycle := (v_n = 10 AND COALESCE(p_short_cycle, false));
  v_seed := COALESCE(
    NULLIF(trim(p_rng_seed), ''),
    'scar-rot-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)
  );

  IF v_mode = 'manual' AND p_manual_slots IS NOT NULL THEN
    FOR v_i IN 0..(v_n - 1) LOOP
      v_code := chr(65 + v_i);
      v_raw_slot := p_manual_slots -> v_code;
      IF v_raw_slot IS NULL THEN
        RAISE EXCEPTION 'INVALID_MANUAL_SLOTS';
      END IF;

      IF jsonb_typeof(v_raw_slot) = 'string' THEN
        v_pid := (v_raw_slot #>> '{}')::uuid;
      ELSIF jsonb_typeof(v_raw_slot) = 'object' THEN
        v_pid := NULLIF(v_raw_slot ->> 'player_id', '')::uuid;
      ELSE
        RAISE EXCEPTION 'INVALID_MANUAL_SLOTS';
      END IF;

      IF v_pid IS NULL OR NOT (v_pid = ANY(v_eligible_ids)) OR (v_pid = ANY(v_ordered_ids)) THEN
        RAISE EXCEPTION 'INVALID_MANUAL_SLOTS';
      END IF;

      SELECT name INTO v_pname FROM public.players WHERE id = v_pid;
      v_ordered_ids := array_append(v_ordered_ids, v_pid);
      v_ordered_names := array_append(v_ordered_names, COALESCE(v_pname, 'VĐV ' || v_code));
    END LOOP;
  ELSE
    v_mode := 'random_draw';
    SELECT
      ARRAY_AGG(sub.player_id ORDER BY sub.ord),
      ARRAY_AGG(sub.pname ORDER BY sub.ord)
    INTO v_ordered_ids, v_ordered_names
    FROM (
      SELECT
        ssp.player_id,
        COALESCE(pl.name, 'VĐV') AS pname,
        md5(v_seed || ':' || ssp.player_id::text) || ':' || ssp.player_id::text AS ord
      FROM public.scar_session_participants ssp
      JOIN public.players pl ON pl.id = ssp.player_id
      WHERE ssp.session_id = p_session_id
        AND ssp.rsvp_status <> 'declined'
      ORDER BY md5(v_seed || ':' || ssp.player_id::text), ssp.player_id
    ) sub;
  END IF;

  FOR v_i IN 1..v_n LOOP
    v_code := chr(64 + v_i);
    v_slots_json := v_slots_json || jsonb_build_object(
      v_code,
      jsonb_build_object(
        'player_id', v_ordered_ids[v_i],
        'display_name', v_ordered_names[v_i]
      )
    );
  END LOOP;

  DELETE FROM public.scar_matches
  WHERE session_id = p_session_id
    AND status = 'scheduled';

  SELECT COALESCE(MAX(match_number), 0)
  INTO v_base_match_num
  FROM public.scar_matches
  WHERE session_id = p_session_id;

  v_court_count := CASE WHEN v_n >= 8 THEN 2 ELSE 1 END;
  v_total_rounds := CASE
    WHEN v_n = 6 THEN 6
    WHEN v_n = 7 THEN 7
    WHEN v_n = 8 THEN 7
    WHEN v_n = 9 THEN 9
    WHEN v_n = 10 AND v_short_cycle THEN 5
    ELSE 10
  END;

  FOR v_r IN 1..v_total_rounds LOOP
    v_c2_a1 := NULL;
    v_bye_idxs := ARRAY[]::INTEGER[];

    IF v_n = 6 THEN
      IF v_r = 1 THEN
        v_c1_a1 := 1; v_c1_a2 := 3; v_c1_b1 := 2; v_c1_b2 := 4; v_bye_idxs := ARRAY[5, 6];
      ELSIF v_r = 2 THEN
        v_c1_a1 := 1; v_c1_a2 := 5; v_c1_b1 := 2; v_c1_b2 := 6; v_bye_idxs := ARRAY[3, 4];
      ELSIF v_r = 3 THEN
        v_c1_a1 := 3; v_c1_a2 := 5; v_c1_b1 := 4; v_c1_b2 := 6; v_bye_idxs := ARRAY[1, 2];
      ELSIF v_r = 4 THEN
        v_c1_a1 := 1; v_c1_a2 := 2; v_c1_b1 := 4; v_c1_b2 := 5; v_bye_idxs := ARRAY[3, 6];
      ELSIF v_r = 5 THEN
        v_c1_a1 := 1; v_c1_a2 := 6; v_c1_b1 := 3; v_c1_b2 := 4; v_bye_idxs := ARRAY[2, 5];
      ELSE
        v_c1_a1 := 2; v_c1_a2 := 3; v_c1_b1 := 5; v_c1_b2 := 6; v_bye_idxs := ARRAY[1, 4];
      END IF;
    ELSIF v_n = 7 THEN
      v_k := v_k7[v_r];
      v_c1_a1 := ((0 + v_k) % 7) + 1;
      v_c1_a2 := ((1 + v_k) % 7) + 1;
      v_c1_b1 := ((2 + v_k) % 7) + 1;
      v_c1_b2 := ((4 + v_k) % 7) + 1;
      v_bye_idxs := ARRAY[
        ((3 + v_k) % 7) + 1,
        ((5 + v_k) % 7) + 1,
        ((6 + v_k) % 7) + 1
      ];
    ELSIF v_n = 8 THEN
      IF v_r = 1 THEN
        v_c1_a1 := 1; v_c1_a2 := 8; v_c1_b1 := 2; v_c1_b2 := 7;
        v_c2_a1 := 3; v_c2_a2 := 6; v_c2_b1 := 4; v_c2_b2 := 5;
      ELSIF v_r = 2 THEN
        v_c1_a1 := 2; v_c1_a2 := 8; v_c1_b1 := 1; v_c1_b2 := 3;
        v_c2_a1 := 4; v_c2_a2 := 7; v_c2_b1 := 5; v_c2_b2 := 6;
      ELSIF v_r = 3 THEN
        v_c1_a1 := 3; v_c1_a2 := 8; v_c1_b1 := 6; v_c1_b2 := 7;
        v_c2_a1 := 2; v_c2_a2 := 4; v_c2_b1 := 1; v_c2_b2 := 5;
      ELSIF v_r = 4 THEN
        v_c1_a1 := 4; v_c1_a2 := 8; v_c1_b1 := 2; v_c1_b2 := 6;
        v_c2_a1 := 3; v_c2_a2 := 5; v_c2_b1 := 1; v_c2_b2 := 7;
      ELSIF v_r = 5 THEN
        v_c1_a1 := 5; v_c1_a2 := 8; v_c1_b1 := 4; v_c1_b2 := 6;
        v_c2_a1 := 3; v_c2_a2 := 7; v_c2_b1 := 1; v_c2_b2 := 2;
      ELSIF v_r = 6 THEN
        v_c1_a1 := 6; v_c1_a2 := 8; v_c1_b1 := 1; v_c1_b2 := 4;
        v_c2_a1 := 5; v_c2_a2 := 7; v_c2_b1 := 2; v_c2_b2 := 3;
      ELSE
        v_c1_a1 := 7; v_c1_a2 := 8; v_c1_b1 := 3; v_c1_b2 := 4;
        v_c2_a1 := 1; v_c2_a2 := 6; v_c2_b1 := 2; v_c2_b2 := 5;
      END IF;
    ELSIF v_n = 9 THEN
      v_r0 := v_r - 1;
      v_c1_a1 := ((v_r0 + 1) % 9) + 1;
      v_c1_a2 := ((v_r0 + 5) % 9) + 1;
      v_c1_b1 := ((v_r0 + 7) % 9) + 1;
      v_c1_b2 := ((v_r0 + 8) % 9) + 1;
      v_c2_a1 := ((v_r0 + 2) % 9) + 1;
      v_c2_a2 := ((v_r0 + 4) % 9) + 1;
      v_c2_b1 := ((v_r0 + 3) % 9) + 1;
      v_c2_b2 := ((v_r0 + 6) % 9) + 1;
      v_bye_idxs := ARRAY[v_r0 + 1];
    ELSE
      v_r0 := v_r - 1;
      v_c1_a1 := ((v_r0 + 2) % 10) + 1;
      v_c1_a2 := ((v_r0 + 6) % 10) + 1;
      v_c1_b1 := ((v_r0 + 1) % 10) + 1;
      v_c1_b2 := ((v_r0 + 3) % 10) + 1;
      v_c2_a1 := ((v_r0 + 4) % 10) + 1;
      v_c2_a2 := ((v_r0 + 7) % 10) + 1;
      v_c2_b1 := ((v_r0 + 8) % 10) + 1;
      v_c2_b2 := ((v_r0 + 9) % 10) + 1;
      v_bye_idxs := ARRAY[v_r0 + 1, ((v_r0 + 5) % 10) + 1];
    END IF;

    v_matches_created := v_matches_created + 1;
    INSERT INTO public.scar_matches (
      session_id,
      match_number,
      match_format,
      sets,
      scar_value,
      status,
      round_number,
      court_number,
      team_a_slot_labels,
      team_b_slot_labels
    ) VALUES (
      p_session_id,
      v_base_match_num + v_matches_created,
      'doubles',
      '[]'::jsonb,
      1,
      'scheduled',
      v_r,
      1,
      ARRAY[chr(64 + v_c1_a1), chr(64 + v_c1_a2)],
      ARRAY[chr(64 + v_c1_b1), chr(64 + v_c1_b2)]
    )
    RETURNING id INTO v_match_id;

    INSERT INTO public.scar_match_participants (scar_match_id, player_id, side)
    VALUES
      (v_match_id, v_ordered_ids[v_c1_a1], 'a'),
      (v_match_id, v_ordered_ids[v_c1_a2], 'a'),
      (v_match_id, v_ordered_ids[v_c1_b1], 'b'),
      (v_match_id, v_ordered_ids[v_c1_b2], 'b');

    IF v_c2_a1 IS NOT NULL THEN
      v_matches_created := v_matches_created + 1;
      INSERT INTO public.scar_matches (
        session_id,
        match_number,
        match_format,
        sets,
        scar_value,
        status,
        round_number,
        court_number,
        team_a_slot_labels,
        team_b_slot_labels
      ) VALUES (
        p_session_id,
        v_base_match_num + v_matches_created,
        'doubles',
        '[]'::jsonb,
        1,
        'scheduled',
        v_r,
        2,
        ARRAY[chr(64 + v_c2_a1), chr(64 + v_c2_a2)],
        ARRAY[chr(64 + v_c2_b1), chr(64 + v_c2_b2)]
      )
      RETURNING id INTO v_match_id;

      INSERT INTO public.scar_match_participants (scar_match_id, player_id, side)
      VALUES
        (v_match_id, v_ordered_ids[v_c2_a1], 'a'),
        (v_match_id, v_ordered_ids[v_c2_a2], 'a'),
        (v_match_id, v_ordered_ids[v_c2_b1], 'b'),
        (v_match_id, v_ordered_ids[v_c2_b2], 'b');
    END IF;

    v_bye_arr := '[]'::jsonb;
    FOREACH v_bidx IN ARRAY v_bye_idxs LOOP
      v_bye_arr := v_bye_arr || jsonb_build_array(
        jsonb_build_object(
          'slot_code', chr(64 + v_bidx),
          'player_id', v_ordered_ids[v_bidx],
          'display_name', v_ordered_names[v_bidx]
        )
      );
    END LOOP;
    v_round_byes_json := v_round_byes_json || jsonb_build_object(v_r::text, v_bye_arr);
  END LOOP;

  v_rot_config := jsonb_build_object(
    'player_count', v_n,
    'court_count', v_court_count,
    'total_rounds', v_total_rounds,
    'short_cycle_for_10', v_short_cycle,
    'court_names', to_jsonb(v_court_names),
    'individual_ranking_mode', v_ranking_mode,
    'custom_tiebreak_note', v_tiebreak_note,
    'generated_at', now(),
    'slots', v_slots_json,
    'round_byes', v_round_byes_json,
    'replaced_players', '[]'::jsonb,
    'assignment_mode', v_mode,
    'rng_seed', v_seed
  );

  UPDATE public.scar_sessions
  SET pairing_mode = CASE
        WHEN v_session.pairing_mode = 'random_partner_8' THEN 'random_partner_8'
        ELSE 'random_partner_rotation'
      END,
      rotation_config = v_rot_config,
      status = CASE WHEN status = 'inviting' THEN 'in_progress' ELSE status END,
      updated_at = now()
  WHERE id = p_session_id;

  RETURN jsonb_build_object(
    'session_id', p_session_id,
    'player_count', v_n,
    'court_count', v_court_count,
    'total_rounds', v_total_rounds,
    'matches_created', v_matches_created,
    'rng_seed', v_seed,
    'rotation_config', v_rot_config
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_and_generate_scar_rotation(UUID, TEXT, JSONB, TEXT, BOOLEAN, TEXT[], TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_and_generate_scar_rotation(UUID, TEXT, JSONB, TEXT, BOOLEAN, TEXT[], TEXT, TEXT) TO authenticated;

-- 3. Extend `create_scar_session` with optional trailing `p_ranking_mode` and `p_custom_tiebreak_note`
DROP FUNCTION IF EXISTS public.create_scar_session(
  TEXT,
  UUID,
  TEXT,
  TIMESTAMPTZ,
  INTEGER,
  JSONB,
  UUID[],
  UUID[],
  JSONB,
  TEXT[],
  TEXT,
  BOOLEAN,
  TEXT[]
);

CREATE OR REPLACE FUNCTION public.create_scar_session(
  p_title                TEXT,
  p_club_id              UUID DEFAULT NULL,
  p_location             TEXT DEFAULT NULL,
  p_scheduled_at         TIMESTAMPTZ DEFAULT now(),
  p_min_players          INTEGER DEFAULT 6,
  p_scoring_rules        JSONB DEFAULT '{"best_of_sets": 1, "target_score": 11, "win_by_two": false, "rally_scoring": false, "scoring_mode": "side_out"}'::jsonb,
  p_invited_player_ids   UUID[] DEFAULT '{}'::UUID[],
  p_invited_user_ids     UUID[] DEFAULT '{}'::UUID[],
  p_invite_sources       JSONB DEFAULT '{}'::jsonb,
  p_guest_names          TEXT[] DEFAULT '{}'::TEXT[],
  p_pairing_mode         TEXT DEFAULT 'free_pairing',
  p_short_cycle          BOOLEAN DEFAULT false,
  p_court_names          TEXT[] DEFAULT NULL,
  p_ranking_mode         TEXT DEFAULT 'hybrid_mixer',
  p_custom_tiebreak_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session_id UUID;
  v_invite_code TEXT;
  v_host_player_id UUID;
  v_pid UUID;
  v_target_uid UUID;
  v_guest_name TEXT;
  v_source TEXT;
  v_participant_count INTEGER := 0;
  v_raw_mode TEXT := lower(trim(COALESCE(p_pairing_mode, '')));
  v_pairing_mode TEXT;
  v_min_players INTEGER;
  v_court_names TEXT[];
  v_ranking_mode TEXT;
  v_tiebreak_note TEXT;
  v_initial_rot JSONB := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_title IS NULL OR length(trim(p_title)) = 0 THEN
    RAISE EXCEPTION 'TITLE_REQUIRED';
  END IF;

  IF p_club_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.club_members
    WHERE club_id = p_club_id AND user_id = v_uid AND status = 'active'
  ) AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_CLUB_MEMBER';
  END IF;

  v_pairing_mode := CASE
    WHEN v_raw_mode = 'random_partner_8' THEN 'random_partner_8'
    WHEN v_raw_mode = 'random_partner_rotation' THEN 'random_partner_rotation'
    ELSE 'free_pairing'
  END;

  v_min_players := CASE
    WHEN v_pairing_mode = 'random_partner_8' THEN GREATEST(8, COALESCE(p_min_players, 8))
    ELSE GREATEST(4, COALESCE(p_min_players, 6))
  END;

  v_court_names := ARRAY[
    COALESCE(NULLIF(trim(p_court_names[1]), ''), 'Sân 1'),
    COALESCE(NULLIF(trim(p_court_names[2]), ''), 'Sân 2')
  ];

  v_ranking_mode := lower(trim(COALESCE(p_ranking_mode, 'hybrid_mixer')));
  IF v_ranking_mode NOT IN ('hybrid_mixer', 'mixer', 'americano') THEN
    v_ranking_mode := 'hybrid_mixer';
  END IF;

  v_tiebreak_note := COALESCE(
    NULLIF(trim(COALESCE(p_custom_tiebreak_note, '')), ''),
    'Đối đầu trực tiếp / Bốc thăm BTC quyết định'
  );

  IF v_pairing_mode IN ('random_partner_rotation', 'random_partner_8') THEN
    v_initial_rot := jsonb_build_object(
      'short_cycle_for_10', COALESCE(p_short_cycle, false),
      'court_names', to_jsonb(v_court_names),
      'individual_ranking_mode', v_ranking_mode,
      'custom_tiebreak_note', v_tiebreak_note
    );
  END IF;

  LOOP
    v_invite_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.scar_sessions WHERE invite_code = v_invite_code);
  END LOOP;

  INSERT INTO public.scar_sessions (
    club_id,
    invite_code,
    title,
    location,
    scheduled_at,
    min_players,
    scoring_rules,
    pairing_mode,
    rotation_config,
    status,
    created_by
  ) VALUES (
    p_club_id,
    v_invite_code,
    trim(p_title),
    NULLIF(trim(COALESCE(p_location, '')), ''),
    COALESCE(p_scheduled_at, now()),
    v_min_players,
    COALESCE(p_scoring_rules, '{"best_of_sets": 1, "target_score": 11, "win_by_two": false, "rally_scoring": false, "scoring_mode": "side_out"}'::jsonb),
    v_pairing_mode,
    v_initial_rot,
    'inviting',
    v_uid
  )
  RETURNING id INTO v_session_id;

  v_host_player_id := public.ensure_scar_player_for_user(v_uid, p_club_id);

  INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
  VALUES (v_session_id, v_host_player_id, 'host', 'checked_in')
  ON CONFLICT (session_id, player_id) DO NOTHING;

  IF p_invited_player_ids IS NOT NULL THEN
    FOREACH v_pid IN ARRAY p_invited_player_ids LOOP
      IF v_pid IS NULL OR v_pid = v_host_player_id THEN
        CONTINUE;
      END IF;
      v_source := COALESCE(NULLIF(p_invite_sources ->> v_pid::text, ''), 'club');
      IF v_source NOT IN ('host', 'friend', 'club', 'link', 'guest') THEN
        v_source := 'club';
      END IF;
      INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
      VALUES (v_session_id, v_pid, v_source, 'invited')
      ON CONFLICT (session_id, player_id) DO NOTHING;
    END LOOP;
  END IF;

  IF p_invited_user_ids IS NOT NULL THEN
    FOREACH v_target_uid IN ARRAY p_invited_user_ids LOOP
      IF v_target_uid IS NULL OR v_target_uid = v_uid THEN
        CONTINUE;
      END IF;
      v_pid := public.ensure_scar_player_for_user(v_target_uid, p_club_id);
      v_source := COALESCE(NULLIF(p_invite_sources ->> v_target_uid::text, ''), 'friend');
      IF v_source NOT IN ('host', 'friend', 'club', 'link', 'guest') THEN
        v_source := 'friend';
      END IF;
      INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
      VALUES (v_session_id, v_pid, v_source, 'invited')
      ON CONFLICT (session_id, player_id) DO NOTHING;
    END LOOP;
  END IF;

  IF p_guest_names IS NOT NULL THEN
    FOREACH v_guest_name IN ARRAY p_guest_names LOOP
      IF v_guest_name IS NULL OR length(trim(v_guest_name)) = 0 THEN
        CONTINUE;
      END IF;
      INSERT INTO public.players (club_id, profile_id, name, notes)
      VALUES (p_club_id, NULL, trim(v_guest_name), 'Khách giao lưu Kiếm Sẹo')
      RETURNING id INTO v_pid;

      INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
      VALUES (v_session_id, v_pid, 'guest', 'checked_in')
      ON CONFLICT (session_id, player_id) DO NOTHING;
    END LOOP;
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_participant_count
  FROM public.scar_session_participants
  WHERE session_id = v_session_id;

  IF v_pairing_mode IN ('random_partner_rotation', 'random_partner_8')
     AND v_participant_count BETWEEN 6 AND 10
     AND (v_pairing_mode <> 'random_partner_8' OR v_participant_count = 8) THEN
    PERFORM public.assign_and_generate_scar_rotation(
      v_session_id,
      'random_draw',
      NULL,
      NULL,
      COALESCE(p_short_cycle, false),
      v_court_names,
      v_ranking_mode,
      v_tiebreak_note
    );
  END IF;

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'invite_code', v_invite_code,
    'host_player_id', v_host_player_id,
    'participant_count', v_participant_count,
    'pairing_mode', v_pairing_mode,
    'individual_ranking_mode', v_ranking_mode
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_scar_session(TEXT, UUID, TEXT, TIMESTAMPTZ, INTEGER, JSONB, UUID[], UUID[], JSONB, TEXT[], TEXT, BOOLEAN, TEXT[], TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_scar_session(TEXT, UUID, TEXT, TIMESTAMPTZ, INTEGER, JSONB, UUID[], UUID[], JSONB, TEXT[], TEXT, BOOLEAN, TEXT[], TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
