-- Migration 137: Flexible 6–10 Player Rotating Partner Mode (`random_partner_rotation`) for Scar Sessions
-- 100% ADDITIVE-ONLY, preserves `free_pairing`, `water_matches`, and all official tournament tables.

-- 1. Extend `public.scar_sessions`
ALTER TABLE public.scar_sessions
  ADD COLUMN IF NOT EXISTS pairing_mode TEXT NOT NULL DEFAULT 'free_pairing',
  ADD COLUMN IF NOT EXISTS rotation_config JSONB DEFAULT NULL;

DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.scar_sessions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%pairing_mode%'
  LOOP
    EXECUTE format('ALTER TABLE public.scar_sessions DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.scar_sessions
  ADD CONSTRAINT scar_sessions_pairing_mode_check
  CHECK (pairing_mode IN ('free_pairing', 'random_partner_8', 'random_partner_rotation'));

-- 2. Extend `public.scar_matches`
ALTER TABLE public.scar_matches
  ADD COLUMN IF NOT EXISTS round_number INTEGER DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS court_number SMALLINT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS team_a_slot_labels TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  ADD COLUMN IF NOT EXISTS team_b_slot_labels TEXT[] NOT NULL DEFAULT '{}'::TEXT[];

DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.scar_matches'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.scar_matches DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.scar_matches
  ADD CONSTRAINT scar_matches_status_check
  CHECK (status IN ('scheduled', 'playing', 'pending_confirm', 'completed', 'cancelled'));

CREATE INDEX IF NOT EXISTS idx_scar_matches_session_round_court
  ON public.scar_matches(session_id, round_number, court_number)
  WHERE round_number IS NOT NULL;

-- 3. Update `confirm_scar_match_score` to transition `'scheduled'` -> `'playing'` / `'completed'` & activate `'inviting'` sessions
CREATE OR REPLACE FUNCTION public.confirm_scar_match_score(
  p_match_id UUID,
  p_expected_version INTEGER,
  p_sets JSONB,
  p_winner_side TEXT,
  p_action TEXT,
  p_live_state JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_session_creator UUID;
  v_loser_side TEXT;
  v_is_host BOOLEAN := false;
  v_submitter_on_loser_side BOOLEAN := false;
  v_loser_has_account BOOLEAN := false;
  v_final_status TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_action NOT IN ('update_live', 'submit', 'confirm') THEN
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  SELECT sm.*, ss.created_by AS session_created_by, ss.status AS session_status
  INTO v_match
  FROM public.scar_matches sm
  JOIN public.scar_sessions ss ON ss.id = sm.session_id
  WHERE sm.id = p_match_id
  FOR UPDATE OF sm;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_MATCH_NOT_FOUND';
  END IF;

  IF NOT public.can_access_scar_session(v_match.session_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_match.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  v_session_creator := v_match.session_created_by;
  v_is_host := (v_session_creator = v_uid) OR public.is_platform_admin();

  IF p_action = 'update_live' THEN
    UPDATE public.scar_matches
    SET sets = COALESCE(p_sets, sets),
        live_state = COALESCE(p_live_state, live_state),
        status = CASE WHEN status = 'scheduled' THEN 'playing' ELSE status END,
        version = version + 1
    WHERE id = p_match_id;

    IF v_match.session_status = 'inviting' THEN
      UPDATE public.scar_sessions
      SET status = 'in_progress', updated_at = now()
      WHERE id = v_match.session_id AND status = 'inviting';
    END IF;

    RETURN jsonb_build_object(
      'match_id', p_match_id,
      'status', CASE WHEN v_match.status = 'scheduled' THEN 'playing' ELSE v_match.status END,
      'version', v_match.version + 1
    );
  END IF;

  IF p_winner_side NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'INVALID_WINNER_SIDE';
  END IF;

  v_loser_side := CASE WHEN p_winner_side = 'a' THEN 'b' ELSE 'a' END;

  SELECT EXISTS (
    SELECT 1
    FROM public.scar_match_participants smp
    JOIN public.players pl ON pl.id = smp.player_id
    WHERE smp.scar_match_id = p_match_id
      AND smp.side = v_loser_side
      AND pl.profile_id = v_uid
  ) INTO v_submitter_on_loser_side;

  SELECT EXISTS (
    SELECT 1
    FROM public.scar_match_participants smp
    JOIN public.players pl ON pl.id = smp.player_id
    WHERE smp.scar_match_id = p_match_id
      AND smp.side = v_loser_side
      AND pl.profile_id IS NOT NULL
  ) INTO v_loser_has_account;

  IF p_action = 'submit' THEN
    IF v_submitter_on_loser_side OR (v_is_host AND NOT v_loser_has_account) THEN
      v_final_status := 'completed';
    ELSE
      v_final_status := 'pending_confirm';
    END IF;

    UPDATE public.scar_matches
    SET sets = COALESCE(p_sets, '[]'::jsonb),
        winner_side = p_winner_side,
        live_state = COALESCE(p_live_state, live_state),
        submitted_by = v_uid,
        confirmed_by = CASE WHEN v_final_status = 'completed' THEN v_uid ELSE NULL END,
        confirmed_at = CASE WHEN v_final_status = 'completed' THEN now() ELSE NULL END,
        status = v_final_status,
        version = version + 1
    WHERE id = p_match_id;
  ELSE
    IF NOT v_submitter_on_loser_side AND NOT v_is_host THEN
      RAISE EXCEPTION 'ONLY_LOSER_OR_HOST_CAN_CONFIRM';
    END IF;
    v_final_status := 'completed';

    UPDATE public.scar_matches
    SET sets = COALESCE(p_sets, sets),
        winner_side = COALESCE(p_winner_side, winner_side),
        live_state = COALESCE(p_live_state, live_state),
        confirmed_by = v_uid,
        confirmed_at = now(),
        status = 'completed',
        version = version + 1
    WHERE id = p_match_id;
  END IF;

  IF v_match.session_status = 'inviting' THEN
    UPDATE public.scar_sessions
    SET status = 'in_progress', updated_at = now()
    WHERE id = v_match.session_id AND status = 'inviting';
  END IF;

  IF v_final_status = 'completed' THEN
    UPDATE public.scar_match_participants
    SET is_winner = (side = p_winner_side),
        scars_earned = CASE WHEN side = p_winner_side THEN 0 ELSE v_match.scar_value END
    WHERE scar_match_id = p_match_id;

    PERFORM public.recompute_scar_session_totals(v_match.session_id);
  END IF;

  RETURN jsonb_build_object(
    'match_id', p_match_id,
    'status', v_final_status,
    'winner_side', p_winner_side,
    'version', v_match.version + 1
  );
END;
$$;

-- 4. Atomic RPC: assign slots (A..F up to A..J) & generate balanced 6..10 player rotating schedule
CREATE OR REPLACE FUNCTION public.assign_and_generate_scar_rotation(
  p_session_id UUID,
  p_mode TEXT DEFAULT 'random_draw',
  p_manual_slots JSONB DEFAULT NULL,
  p_rng_seed TEXT DEFAULT NULL,
  p_short_cycle BOOLEAN DEFAULT false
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

  SELECT id, club_id, created_by, status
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

  -- Build slots map A..(F..J)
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

  -- Remove existing unstarted scheduled matches cleanly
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

    -- Insert Court 1 match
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

    -- Insert Court 2 match if 2 courts active (N >= 8)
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

    -- Build round_byes array for round v_r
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
    'slots', v_slots_json,
    'round_byes', v_round_byes_json,
    'assignment_mode', v_mode,
    'rng_seed', v_seed
  );

  UPDATE public.scar_sessions
  SET pairing_mode = 'random_partner_rotation',
      rotation_config = v_rot_config,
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

-- 5. Extend `create_scar_session` with optional trailing `p_pairing_mode` & `p_short_cycle`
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
  TEXT[]
);

CREATE OR REPLACE FUNCTION public.create_scar_session(
  p_title TEXT,
  p_club_id UUID DEFAULT NULL,
  p_location TEXT DEFAULT NULL,
  p_scheduled_at TIMESTAMPTZ DEFAULT now(),
  p_min_players INTEGER DEFAULT 6,
  p_scoring_rules JSONB DEFAULT '{"best_of_sets": 1, "target_score": 11, "win_by_two": false, "rally_scoring": false, "scoring_mode": "side_out"}'::jsonb,
  p_invited_player_ids UUID[] DEFAULT '{}'::UUID[],
  p_invited_user_ids UUID[] DEFAULT '{}'::UUID[],
  p_invite_sources JSONB DEFAULT '{}'::jsonb,
  p_guest_names TEXT[] DEFAULT '{}'::TEXT[],
  p_pairing_mode TEXT DEFAULT 'free_pairing',
  p_short_cycle BOOLEAN DEFAULT false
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
  v_pairing_mode TEXT;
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
    WHEN lower(trim(COALESCE(p_pairing_mode, ''))) IN ('random_partner_rotation', 'random_partner_8')
      THEN 'random_partner_rotation'
    ELSE 'free_pairing'
  END;

  IF v_pairing_mode = 'random_partner_rotation' THEN
    v_initial_rot := jsonb_build_object(
      'short_cycle_for_10', COALESCE(p_short_cycle, false)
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
    GREATEST(4, COALESCE(p_min_players, 6)),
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

  IF v_pairing_mode = 'random_partner_rotation' AND v_participant_count BETWEEN 6 AND 10 THEN
    PERFORM public.assign_and_generate_scar_rotation(
      v_session_id,
      'random_draw',
      NULL,
      NULL,
      COALESCE(p_short_cycle, false)
    );
  END IF;

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'invite_code', v_invite_code,
    'host_player_id', v_host_player_id,
    'participant_count', v_participant_count,
    'pairing_mode', v_pairing_mode
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.assign_and_generate_scar_rotation(UUID, TEXT, JSONB, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_scar_session(TEXT, UUID, TEXT, TIMESTAMPTZ, INTEGER, JSONB, UUID[], UUID[], JSONB, TEXT[], TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_scar_match_score(UUID, INTEGER, JSONB, TEXT, TEXT, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
