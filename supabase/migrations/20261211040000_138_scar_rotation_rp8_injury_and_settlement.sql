-- Migration 138: RP8 Backward-Compat RPC, Injury Replacement, Custom Court Names, and Early-Settlement Cleanup
-- 100% ADDITIVE-ONLY, preserves flexible 6–10 player `random_partner_rotation`, `free_pairing`, and all official tournament tables.

-- 1. Extend `assign_and_generate_scar_rotation` with custom court_names, generated_at, replaced_players & status activation
DROP FUNCTION IF EXISTS public.assign_and_generate_scar_rotation(
  UUID,
  TEXT,
  JSONB,
  TEXT,
  BOOLEAN
);

CREATE OR REPLACE FUNCTION public.assign_and_generate_scar_rotation(
  p_session_id UUID,
  p_mode TEXT DEFAULT 'random_draw',
  p_manual_slots JSONB DEFAULT NULL,
  p_rng_seed TEXT DEFAULT NULL,
  p_short_cycle BOOLEAN DEFAULT false,
  p_court_names TEXT[] DEFAULT NULL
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

-- 2. Dedicated 8-player alias RPC required by RP8 spec (`assign_and_generate_scar_random_partner_8`)
CREATE OR REPLACE FUNCTION public.assign_and_generate_scar_random_partner_8(
  p_session_id UUID,
  p_mode TEXT DEFAULT 'random_draw',
  p_manual_slots JSONB DEFAULT NULL,
  p_rng_seed TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_eligible_count INTEGER := 0;
  v_res JSONB;
  v_matches JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, created_by, pairing_mode, status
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

  IF v_session.pairing_mode NOT IN ('random_partner_8', 'random_partner_rotation') THEN
    RAISE EXCEPTION 'INVALID_PAIRING_MODE';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.scar_matches
    WHERE session_id = p_session_id
      AND status IN ('playing', 'pending_confirm', 'completed')
  ) THEN
    RAISE EXCEPTION 'SCHEDULE_ALREADY_IN_PROGRESS';
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_eligible_count
  FROM public.scar_session_participants
  WHERE session_id = p_session_id
    AND rsvp_status <> 'declined';

  IF v_eligible_count <> 8 THEN
    RAISE EXCEPTION 'EXACTLY_8_PLAYERS_REQUIRED';
  END IF;

  v_res := public.assign_and_generate_scar_rotation(
    p_session_id,
    COALESCE(p_mode, 'random_draw'),
    p_manual_slots,
    p_rng_seed,
    false,
    NULL
  );

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sm.id,
        'round_number', sm.round_number,
        'court_number', sm.court_number,
        'team_a_slot_labels', sm.team_a_slot_labels,
        'team_b_slot_labels', sm.team_b_slot_labels,
        'status', sm.status
      )
      ORDER BY sm.round_number ASC, sm.court_number ASC
    ),
    '[]'::jsonb
  )
  INTO v_matches
  FROM public.scar_matches sm
  WHERE sm.session_id = p_session_id
    AND sm.status <> 'cancelled';

  RETURN v_res || jsonb_build_object('matches', v_matches);
END;
$$;

-- 3. Mid-session injury / early-departure replacement RPC (`replace_scar_rotation_player`)
-- Replaces player in unplayed (`status = 'scheduled'`) matches ONLY; preserves completed matches & scars!
CREATE OR REPLACE FUNCTION public.replace_scar_rotation_player(
  p_session_id UUID,
  p_slot_code TEXT,
  p_new_player_id UUID DEFAULT NULL,
  p_reason TEXT DEFAULT NULL,
  p_new_guest_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_slot TEXT := upper(trim(COALESCE(p_slot_code, '')));
  v_rot JSONB;
  v_slots JSONB;
  v_old_player_id UUID;
  v_old_name TEXT;
  v_new_player_id UUID;
  v_new_name TEXT;
  v_is_guest BOOLEAN := false;
  v_reason TEXT := COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Chấn thương / Về sớm');
  v_updated_matches INTEGER := 0;
  v_slot_key TEXT;
  v_round_key TEXT;
  v_round_num INTEGER;
  v_new_byes JSONB := '{}'::jsonb;
  v_bye_list JSONB;
  v_bye_item JSONB;
  v_updated_bye_arr JSONB;
  v_replaced_list JSONB;
  v_rec JSONB;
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
    RAISE EXCEPTION 'ONLY_HOST_CAN_REPLACE_PLAYER';
  END IF;

  IF v_session.pairing_mode NOT IN ('random_partner_8', 'random_partner_rotation') THEN
    RAISE EXCEPTION 'INVALID_PAIRING_MODE';
  END IF;

  IF v_session.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'SCAR_SESSION_CLOSED';
  END IF;

  v_rot := COALESCE(v_session.rotation_config, '{}'::jsonb);
  v_slots := COALESCE(v_rot -> 'slots', '{}'::jsonb);

  IF v_slot = '' OR NOT (v_slots ? v_slot) THEN
    RAISE EXCEPTION 'SLOT_NOT_FOUND';
  END IF;

  v_old_player_id := NULLIF(v_slots -> v_slot ->> 'player_id', '')::uuid;
  v_old_name := COALESCE(NULLIF(v_slots -> v_slot ->> 'display_name', ''), 'VĐV ' || v_slot);

  IF v_old_player_id IS NULL THEN
    RAISE EXCEPTION 'SLOT_PLAYER_MISSING';
  END IF;

  IF p_new_player_id IS NOT NULL THEN
    SELECT id, name INTO v_new_player_id, v_new_name
    FROM public.players
    WHERE id = p_new_player_id;
    IF v_new_player_id IS NULL THEN
      RAISE EXCEPTION 'NEW_PLAYER_NOT_FOUND';
    END IF;
  ELSIF p_new_guest_name IS NOT NULL AND length(trim(p_new_guest_name)) > 0 THEN
    v_is_guest := true;
    v_new_name := trim(p_new_guest_name);
    INSERT INTO public.players (club_id, profile_id, name, notes)
    VALUES (v_session.club_id, NULL, v_new_name, 'Thay chấn thương Kiếm Sẹo')
    RETURNING id INTO v_new_player_id;
  ELSE
    RAISE EXCEPTION 'REPLACEMENT_PLAYER_REQUIRED';
  END IF;

  IF v_new_player_id = v_old_player_id THEN
    RAISE EXCEPTION 'SAME_PLAYER_SELECTED';
  END IF;

  FOR v_slot_key IN SELECT jsonb_object_keys(v_slots) LOOP
    IF NULLIF(v_slots -> v_slot_key ->> 'player_id', '')::uuid = v_new_player_id THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_IN_ACTIVE_SLOT';
    END IF;
  END LOOP;

  INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
  VALUES (
    p_session_id,
    v_new_player_id,
    CASE WHEN v_is_guest THEN 'guest' ELSE 'club' END,
    'checked_in'
  )
  ON CONFLICT (session_id, player_id) DO UPDATE
    SET rsvp_status = 'checked_in';

  -- Swap participant ONLY in unstarted scheduled matches; preserve completed matches & scars of old player
  UPDATE public.scar_match_participants smp
  SET player_id = v_new_player_id
  FROM public.scar_matches sm
  WHERE smp.scar_match_id = sm.id
    AND sm.session_id = p_session_id
    AND sm.status = 'scheduled'
    AND smp.player_id = v_old_player_id;

  GET DIAGNOSTICS v_updated_matches = ROW_COUNT;

  -- Update slot mapping
  v_slots := jsonb_set(
    v_slots,
    ARRAY[v_slot],
    jsonb_build_object(
      'player_id', v_new_player_id,
      'display_name', v_new_name
    ),
    true
  );

  -- Update round_byes for unstarted rounds
  IF jsonb_typeof(v_rot -> 'round_byes') = 'object' THEN
    FOR v_round_key, v_bye_list IN SELECT * FROM jsonb_each(v_rot -> 'round_byes') LOOP
      v_round_num := v_round_key::integer;
      IF NOT EXISTS (
        SELECT 1 FROM public.scar_matches sm
        WHERE sm.session_id = p_session_id
          AND sm.round_number = v_round_num
          AND sm.status IN ('playing', 'pending_confirm', 'completed')
      ) AND jsonb_typeof(v_bye_list) = 'array' THEN
        v_updated_bye_arr := '[]'::jsonb;
        FOR v_bye_item IN SELECT * FROM jsonb_array_elements(v_bye_list) LOOP
          IF upper(COALESCE(v_bye_item ->> 'slot_code', '')) = v_slot THEN
            v_updated_bye_arr := v_updated_bye_arr || jsonb_build_array(
              jsonb_build_object(
                'slot_code', v_slot,
                'player_id', v_new_player_id,
                'display_name', v_new_name
              )
            );
          ELSE
            v_updated_bye_arr := v_updated_bye_arr || jsonb_build_array(v_bye_item);
          END IF;
        END LOOP;
        v_new_byes := v_new_byes || jsonb_build_object(v_round_key, v_updated_bye_arr);
      ELSE
        v_new_byes := v_new_byes || jsonb_build_object(v_round_key, v_bye_list);
      END IF;
    END LOOP;
    v_rot := jsonb_set(v_rot, '{round_byes}', v_new_byes, true);
  END IF;

  v_rec := jsonb_build_object(
    'slot_code', v_slot,
    'old_player_id', v_old_player_id,
    'old_display_name', v_old_name,
    'new_player_id', v_new_player_id,
    'new_display_name', v_new_name,
    'reason', v_reason,
    'replaced_at', now()
  );

  v_replaced_list := CASE
    WHEN jsonb_typeof(v_rot -> 'replaced_players') = 'array' THEN (v_rot -> 'replaced_players') || jsonb_build_array(v_rec)
    ELSE jsonb_build_array(v_rec)
  END;

  v_rot := jsonb_set(v_rot, '{slots}', v_slots, true);
  v_rot := jsonb_set(v_rot, '{replaced_players}', v_replaced_list, true);

  UPDATE public.scar_sessions
  SET rotation_config = v_rot,
      updated_at = now()
  WHERE id = p_session_id;

  PERFORM public.recompute_scar_session_totals(p_session_id);

  RETURN jsonb_build_object(
    'session_id', p_session_id,
    'slot_code', v_slot,
    'old_player_id', v_old_player_id,
    'new_player_id', v_new_player_id,
    'updated_matches_count', v_updated_matches,
    'rotation_config', v_rot
  );
END;
$$;

-- 4. Update `settle_scar_session` so early settlement marks remaining `'scheduled'` matches as `'cancelled'`
CREATE OR REPLACE FUNCTION public.settle_scar_session(
  p_session_id UUID,
  p_expense_items JSONB,
  p_total_cost_vnd INTEGER,
  p_base_fee_vnd INTEGER,
  p_cost_per_scar_vnd INTEGER,
  p_rounding_mode TEXT,
  p_splits JSONB,
  p_host_payment_info JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_item JSONB;
  v_pid UUID;
  v_amount INTEGER;
  v_unpaid_count INTEGER;
  v_next_status TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, created_by INTO v_session
  FROM public.scar_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_SESSION_NOT_FOUND';
  END IF;

  IF v_session.created_by <> v_uid AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'ONLY_HOST_CAN_SETTLE';
  END IF;

  IF p_rounding_mode NOT IN ('host_absorbs', 'max_scar_player', 'club_fund') THEN
    RAISE EXCEPTION 'INVALID_ROUNDING_MODE';
  END IF;

  -- Mark any unplayed rotating-schedule matches as cancelled on early/final settlement
  UPDATE public.scar_matches
  SET status = 'cancelled'
  WHERE session_id = p_session_id
    AND status = 'scheduled';

  -- Recompute totals from COMPLETED matches only
  PERFORM public.recompute_scar_session_totals(p_session_id);

  UPDATE public.scar_sessions
  SET expense_items = COALESCE(p_expense_items, '[]'::jsonb),
      total_cost_vnd = GREATEST(0, COALESCE(p_total_cost_vnd, 0)),
      base_fee_vnd = GREATEST(0, COALESCE(p_base_fee_vnd, 0)),
      cost_per_scar_vnd = GREATEST(0, COALESCE(p_cost_per_scar_vnd, 0)),
      rounding_mode = p_rounding_mode,
      host_payment_info = COALESCE(p_host_payment_info, host_payment_info),
      version = version + 1,
      updated_at = now()
  WHERE id = p_session_id;

  IF p_splits IS NOT NULL AND jsonb_typeof(p_splits) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_splits) LOOP
      v_pid := (v_item ->> 'player_id')::uuid;
      v_amount := GREATEST(0, COALESCE((v_item ->> 'amount_due_vnd')::integer, 0));

      UPDATE public.scar_session_participants
      SET amount_due_vnd = v_amount,
          payment_status = CASE
            WHEN v_amount = 0 THEN 'waived'
            WHEN payment_status = 'paid' THEN 'paid'
            ELSE 'unpaid'
          END,
          paid_at = CASE
            WHEN v_amount = 0 THEN now()
            WHEN payment_status = 'paid' THEN paid_at
            ELSE NULL
          END
      WHERE session_id = p_session_id
        AND player_id = v_pid;
    END LOOP;
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_unpaid_count
  FROM public.scar_session_participants
  WHERE session_id = p_session_id
    AND payment_status = 'unpaid'
    AND amount_due_vnd > 0;

  v_next_status := CASE WHEN v_unpaid_count = 0 THEN 'completed' ELSE 'settling' END;

  UPDATE public.scar_sessions
  SET status = v_next_status,
      updated_at = now()
  WHERE id = p_session_id;

  RETURN jsonb_build_object(
    'session_id', p_session_id,
    'status', v_next_status,
    'unpaid_count', v_unpaid_count
  );
END;
$$;

-- 5. Extend `create_scar_session` with optional trailing `p_court_names`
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
  BOOLEAN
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
  p_short_cycle BOOLEAN DEFAULT false,
  p_court_names TEXT[] DEFAULT NULL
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

  IF v_pairing_mode IN ('random_partner_rotation', 'random_partner_8') THEN
    v_initial_rot := jsonb_build_object(
      'short_cycle_for_10', COALESCE(p_short_cycle, false),
      'court_names', to_jsonb(v_court_names)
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
      v_court_names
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

GRANT EXECUTE ON FUNCTION public.assign_and_generate_scar_rotation(UUID, TEXT, JSONB, TEXT, BOOLEAN, TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_and_generate_scar_random_partner_8(UUID, TEXT, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.replace_scar_rotation_player(UUID, TEXT, UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_scar_session(UUID, JSONB, INTEGER, INTEGER, INTEGER, TEXT, JSONB, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_scar_session(TEXT, UUID, TEXT, TIMESTAMPTZ, INTEGER, JSONB, UUID[], UUID[], JSONB, TEXT[], TEXT, BOOLEAN, TEXT[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
