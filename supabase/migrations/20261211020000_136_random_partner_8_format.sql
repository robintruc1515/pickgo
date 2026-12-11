-- ============================================================================
-- Migration 136: Random Partner – 8 Players (`random_partner_8`) Format
-- ============================================================================
-- 100% additive-only:
--   - Adds `'random_partner_8'` to `public.tournament_format` enum.
--   - Adds `rotation_config JSONB DEFAULT NULL` to `public.categories`.
--   - Adds `team_a_player_ids`, `team_b_player_ids`, `team_a_slot_labels`,
--     `team_b_slot_labels`, `court_label` to `public.matches`.
--   - Adds atomic RPCs:
--       1. `add_random_partner_8_player`
--       2. `remove_random_partner_8_player`
--       3. `assign_random_partner_8_slots`
--       4. `generate_random_partner_8_schedule`
--       5. `replace_random_partner_8_player`
-- ============================================================================

ALTER TYPE public.tournament_format ADD VALUE IF NOT EXISTS 'random_partner_8';

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS rotation_config JSONB DEFAULT NULL;

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS team_a_player_ids UUID[] DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS team_b_player_ids UUID[] DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS team_a_slot_labels TEXT[] DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS team_b_slot_labels TEXT[] DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS court_label TEXT DEFAULT NULL;

-- ---------------------------------------------------------------------------
-- 1. RPC: add_random_partner_8_player (supports Directory Player or Ghost Player)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.add_random_partner_8_player(
  p_event_id    UUID,
  p_player_name TEXT,
  p_player_id   UUID DEFAULT NULL,
  p_gender      TEXT DEFAULT 'male'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid         UUID := (SELECT auth.uid());
  v_cat         RECORD;
  v_clean_name  TEXT := NULLIF(BTRIM(COALESCE(p_player_name, '')), '');
  v_gender_raw  TEXT := LOWER(BTRIM(COALESCE(p_gender, 'male')));
  v_gender      public.gender_type;
  v_player_id   UUID := p_player_id;
  v_reg_id      UUID;
  v_cur_count   INTEGER := 0;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_cat.format::text <> 'random_partner_8' THEN
    RAISE EXCEPTION 'FORBIDDEN_FORMAT';
  END IF;

  IF v_uid IS NULL OR NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COUNT(*)::int
  INTO v_cur_count
  FROM public.registrations r
  WHERE r.category_id = p_event_id
    AND r.status = 'approved';

  IF v_cur_count >= 8 THEN
    RAISE EXCEPTION 'MAX_8_PLAYERS_REACHED';
  END IF;

  v_gender := CASE
    WHEN v_gender_raw = 'female' THEN 'female'::public.gender_type
    WHEN v_gender_raw = 'other' THEN 'other'::public.gender_type
    ELSE 'male'::public.gender_type
  END;

  IF v_player_id IS NOT NULL THEN
    SELECT p.name, COALESCE(p.gender, v_gender)
    INTO v_clean_name, v_gender
    FROM public.players p
    WHERE p.id = v_player_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PLAYER_NOT_FOUND';
    END IF;
  ELSE
    IF v_clean_name IS NULL THEN
      RAISE EXCEPTION 'PLAYER_NAME_REQUIRED';
    END IF;

    IF v_cat.club_id IS NOT NULL THEN
      INSERT INTO public.players (club_id, name, gender)
      VALUES (v_cat.club_id, v_clean_name, v_gender)
      RETURNING id INTO v_player_id;
    END IF;
  END IF;

  IF v_player_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.registrations r
    WHERE r.category_id = p_event_id
      AND r.status = 'approved'
      AND r.player_id = v_player_id
  ) THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_REGISTERED';
  END IF;

  INSERT INTO public.registrations (
    tournament_id,
    category_id,
    player_id,
    player_name,
    gender,
    status
  )
  VALUES (
    v_cat.tournament_id,
    p_event_id,
    v_player_id,
    v_clean_name,
    v_gender,
    'approved'::public.registration_status
  )
  RETURNING id INTO v_reg_id;

  RETURN jsonb_build_object(
    'ok', true,
    'registration_id', v_reg_id,
    'player_id', COALESCE(v_player_id, v_reg_id),
    'player_name', v_clean_name,
    'gender', v_gender::text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.add_random_partner_8_player(UUID, TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_random_partner_8_player(UUID, TEXT, UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. RPC: remove_random_partner_8_player (only before matches have results)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.remove_random_partner_8_player(
  p_event_id        UUID,
  p_registration_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid      UUID := (SELECT auth.uid());
  v_cat      RECORD;
  v_reg      RECORD;
  v_canon_id TEXT;
  v_slots    JSONB;
  v_code     TEXT;
BEGIN
  IF p_event_id IS NULL OR p_registration_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PARAMS';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_cat.format::text <> 'random_partner_8' THEN
    RAISE EXCEPTION 'FORBIDDEN_FORMAT';
  END IF;

  IF v_uid IS NULL OR NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.matches m
    WHERE m.category_id = p_event_id
      AND m.status::text IN ('in_progress', 'submitted', 'completed', 'walkover')
  ) THEN
    RAISE EXCEPTION 'SCHEDULE_ALREADY_HAS_RESULTS';
  END IF;

  SELECT * INTO v_reg
  FROM public.registrations r
  WHERE r.id = p_registration_id
    AND r.category_id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REGISTRATION_NOT_FOUND';
  END IF;

  v_canon_id := COALESCE(v_reg.player_id, v_reg.id)::text;

  DELETE FROM public.registrations WHERE id = p_registration_id;
  DELETE FROM public.matches WHERE category_id = p_event_id;

  IF v_cat.rotation_config IS NOT NULL AND jsonb_typeof(v_cat.rotation_config -> 'slots') = 'object' THEN
    v_slots := v_cat.rotation_config -> 'slots';
    FOREACH v_code IN ARRAY ARRAY['A','B','C','D','E','F','G','H'] LOOP
      IF (v_slots -> v_code ->> 'player_id') = v_canon_id THEN
        v_slots := v_slots || jsonb_build_object(v_code, NULL);
      END IF;
    END LOOP;
    UPDATE public.categories
    SET rotation_config = v_cat.rotation_config || jsonb_build_object('slots', v_slots)
    WHERE id = p_event_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'removed_registration_id', p_registration_id);
END;
$$;

REVOKE ALL ON FUNCTION public.remove_random_partner_8_player(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_random_partner_8_player(UUID, UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. RPC: assign_random_partner_8_slots ('random_draw' | 'manual')
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_random_partner_8_slots(
  p_event_id     UUID,
  p_mode         TEXT,
  p_manual_slots JSONB DEFAULT NULL,
  p_rng_seed     TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid           UUID := (SELECT auth.uid());
  v_cat           RECORD;
  v_mode          TEXT := LOWER(BTRIM(COALESCE(p_mode, 'random_draw')));
  v_seed          TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_rng_seed, '')), ''), 'rp8-' || replace(gen_random_uuid()::text, '-', ''));
  v_slot_codes    TEXT[] := ARRAY['A','B','C','D','E','F','G','H'];
  v_player_count  INTEGER := 0;
  v_slots_obj     JSONB := '{}'::jsonb;
  v_locked_snap   JSONB := '[]'::jsonb;
  v_rec           RECORD;
  v_idx           INTEGER := 0;
  v_code          TEXT;
  v_slot_val      JSONB;
  v_pid_text      TEXT;
  v_seen_ids      TEXT[] := '{}'::text[];
  v_found_name    TEXT;
  v_found_gender  TEXT;
  v_rot_cfg       JSONB;
  v_next_ver      INTEGER := 1;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  IF v_mode NOT IN ('random_draw', 'manual') THEN
    RAISE EXCEPTION 'INVALID_ASSIGNMENT_MODE';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rp8-assign-' || p_event_id::text));

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_cat.format::text <> 'random_partner_8' THEN
    RAISE EXCEPTION 'FORBIDDEN_FORMAT';
  END IF;

  IF v_uid IS NULL OR NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.matches m
    WHERE m.category_id = p_event_id
      AND m.status::text IN ('in_progress', 'submitted', 'completed', 'walkover')
  ) THEN
    RAISE EXCEPTION 'SCHEDULE_ALREADY_HAS_RESULTS';
  END IF;

  WITH approved_players AS (
    SELECT DISTINCT ON (COALESCE(r.player_id, r.id))
      COALESCE(r.player_id, r.id) AS player_id,
      r.player_name AS display_name,
      COALESCE(r.gender::text, 'male') AS gender,
      r.created_at
    FROM public.registrations r
    WHERE r.category_id = p_event_id
      AND r.status = 'approved'
    ORDER BY COALESCE(r.player_id, r.id), r.created_at ASC
  )
  SELECT
    COUNT(*)::int,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'player_id', ap.player_id,
          'display_name', ap.display_name,
          'gender', ap.gender
        )
        ORDER BY ap.created_at ASC, ap.player_id ASC
      ),
      '[]'::jsonb
    )
  INTO v_player_count, v_locked_snap
  FROM approved_players ap;

  IF v_player_count <> 8 THEN
    RAISE EXCEPTION 'EXACTLY_8_PLAYERS_REQUIRED';
  END IF;

  IF v_mode = 'random_draw' THEN
    FOR v_rec IN
      SELECT
        elem ->> 'player_id' AS player_id,
        elem ->> 'display_name' AS display_name,
        elem ->> 'gender' AS gender
      FROM jsonb_array_elements(v_locked_snap) AS elem
      ORDER BY md5(v_seed || ':' || (elem ->> 'player_id'))
    LOOP
      v_idx := v_idx + 1;
      v_code := v_slot_codes[v_idx];
      v_slots_obj := v_slots_obj || jsonb_build_object(
        v_code,
        jsonb_build_object(
          'player_id', v_rec.player_id,
          'display_name', v_rec.display_name,
          'gender', v_rec.gender
        )
      );
    END LOOP;
  ELSE
    IF p_manual_slots IS NULL OR jsonb_typeof(p_manual_slots) <> 'object' THEN
      RAISE EXCEPTION 'MANUAL_SLOTS_REQUIRED';
    END IF;

    FOREACH v_code IN ARRAY v_slot_codes LOOP
      v_slot_val := p_manual_slots -> v_code;
      IF v_slot_val IS NULL OR jsonb_typeof(v_slot_val) <> 'object' THEN
        RAISE EXCEPTION 'MISSING_SLOT_%', v_code;
      END IF;

      v_pid_text := NULLIF(BTRIM(COALESCE(v_slot_val ->> 'player_id', '')), '');
      IF v_pid_text IS NULL THEN
        RAISE EXCEPTION 'MISSING_SLOT_%', v_code;
      END IF;

      IF v_pid_text = ANY(v_seen_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_SLOTS';
      END IF;
      v_seen_ids := array_append(v_seen_ids, v_pid_text);

      SELECT
        elem ->> 'display_name',
        elem ->> 'gender'
      INTO v_found_name, v_found_gender
      FROM jsonb_array_elements(v_locked_snap) AS elem
      WHERE elem ->> 'player_id' = v_pid_text
      LIMIT 1;

      IF v_found_name IS NULL THEN
        RAISE EXCEPTION 'PLAYER_NOT_IN_EVENT_ROSTER:%', v_pid_text;
      END IF;

      v_slots_obj := v_slots_obj || jsonb_build_object(
        v_code,
        jsonb_build_object(
          'player_id', v_pid_text,
          'display_name', v_found_name,
          'gender', COALESCE(v_found_gender, 'male')
        )
      );
    END LOOP;
  END IF;

  v_rot_cfg := jsonb_build_object(
    'player_count', 8,
    'court_count', 2,
    'total_rounds', 7,
    'slots', v_slots_obj,
    'assignment_mode', v_mode,
    'rng_seed', v_seed,
    'tiebreak_note', COALESCE(NULLIF(v_cat.rotation_config ->> 'tiebreak_note', ''), 'Đối đầu trực tiếp / Bốc thăm'),
    'replaced_players', COALESCE(v_cat.rotation_config -> 'replaced_players', '[]'::jsonb)
  );

  UPDATE public.categories
  SET rotation_config = v_rot_cfg
  WHERE id = p_event_id;

  SELECT COALESCE(MAX(d.version_number), 0) + 1
  INTO v_next_ver
  FROM public.draws d
  WHERE d.category_id = p_event_id;

  INSERT INTO public.draws (
    club_id,
    tournament_id,
    category_id,
    version_number,
    rng_seed,
    locked_entries_snapshot,
    result_snapshot,
    reason,
    created_by
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    p_event_id,
    v_next_ver,
    v_seed,
    v_locked_snap,
    v_rot_cfg,
    CASE WHEN v_mode = 'random_draw' THEN 'Random Partner 8 random_draw' ELSE 'Random Partner 8 manual assignment' END,
    v_uid
  );

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'assign_random_partner_8_slots',
    'category',
    p_event_id,
    jsonb_build_object(
      'mode', v_mode,
      'rng_seed', v_seed,
      'draw_version', v_next_ver,
      'slots', v_slots_obj
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'assignment_mode', v_mode,
    'rng_seed', v_seed,
    'rotation_config', v_rot_cfg
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_random_partner_8_slots(UUID, TEXT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_random_partner_8_slots(UUID, TEXT, JSONB, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC: generate_random_partner_8_schedule (7 rounds × 2 courts = 14 matches)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_random_partner_8_schedule(
  p_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid         UUID := (SELECT auth.uid());
  v_cat         RECORD;
  v_slots       JSONB;
  v_slot_codes  TEXT[] := ARRAY['A','B','C','D','E','F','G','H'];
  v_code        TEXT;
  v_court1_id   UUID := NULL;
  v_court2_id   UUID := NULL;
  v_matrix      JSONB := '[
    {"r":1,"idx":0,"c":1,"cl":"Sân 1","a":["A","H"],"b":["B","G"]},
    {"r":1,"idx":1,"c":2,"cl":"Sân 2","a":["C","F"],"b":["D","E"]},
    {"r":2,"idx":0,"c":1,"cl":"Sân 1","a":["B","H"],"b":["A","C"]},
    {"r":2,"idx":1,"c":2,"cl":"Sân 2","a":["D","G"],"b":["E","F"]},
    {"r":3,"idx":0,"c":1,"cl":"Sân 1","a":["C","H"],"b":["F","G"]},
    {"r":3,"idx":1,"c":2,"cl":"Sân 2","a":["B","D"],"b":["A","E"]},
    {"r":4,"idx":0,"c":1,"cl":"Sân 1","a":["D","H"],"b":["B","F"]},
    {"r":4,"idx":1,"c":2,"cl":"Sân 2","a":["C","E"],"b":["A","G"]},
    {"r":5,"idx":0,"c":1,"cl":"Sân 1","a":["E","H"],"b":["D","F"]},
    {"r":5,"idx":1,"c":2,"cl":"Sân 2","a":["C","G"],"b":["A","B"]},
    {"r":6,"idx":0,"c":1,"cl":"Sân 1","a":["F","H"],"b":["A","D"]},
    {"r":6,"idx":1,"c":2,"cl":"Sân 2","a":["E","G"],"b":["B","C"]},
    {"r":7,"idx":0,"c":1,"cl":"Sân 1","a":["G","H"],"b":["C","D"]},
    {"r":7,"idx":1,"c":2,"cl":"Sân 2","a":["A","F"],"b":["B","E"]}
  ]'::jsonb;
  v_item        JSONB;
  v_a1          TEXT;
  v_a2          TEXT;
  v_b1          TEXT;
  v_b2          TEXT;
  v_a_pids      UUID[];
  v_b_pids      UUID[];
  v_inserted    INTEGER := 0;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rp8-gen-' || p_event_id::text));

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_cat.format::text <> 'random_partner_8' THEN
    RAISE EXCEPTION 'FORBIDDEN_FORMAT';
  END IF;

  IF v_uid IS NULL OR NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_slots := COALESCE(v_cat.rotation_config -> 'slots', '{}'::jsonb);
  FOREACH v_code IN ARRAY v_slot_codes LOOP
    IF NULLIF(BTRIM(COALESCE(v_slots -> v_code ->> 'player_id', '')), '') IS NULL THEN
      RAISE EXCEPTION 'SLOTS_A_THROUGH_H_REQUIRED';
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM public.matches m
    WHERE m.category_id = p_event_id
      AND m.status::text IN ('in_progress', 'submitted', 'completed', 'walkover')
  ) THEN
    RAISE EXCEPTION 'SCHEDULE_ALREADY_HAS_RESULTS';
  END IF;

  -- Clean existing unplayed matches when regenerating before play starts
  DELETE FROM public.matches WHERE category_id = p_event_id;

  SELECT id INTO v_court1_id
  FROM public.courts
  WHERE tournament_id = v_cat.tournament_id AND is_active = true
  ORDER BY display_order ASC, created_at ASC
  LIMIT 1 OFFSET 0;

  SELECT id INTO v_court2_id
  FROM public.courts
  WHERE tournament_id = v_cat.tournament_id AND is_active = true
  ORDER BY display_order ASC, created_at ASC
  LIMIT 1 OFFSET 1;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_matrix) LOOP
    v_a1 := v_item #>> '{a,0}';
    v_a2 := v_item #>> '{a,1}';
    v_b1 := v_item #>> '{b,0}';
    v_b2 := v_item #>> '{b,1}';

    v_a_pids := ARRAY[
      (v_slots -> v_a1 ->> 'player_id')::uuid,
      (v_slots -> v_a2 ->> 'player_id')::uuid
    ];
    v_b_pids := ARRAY[
      (v_slots -> v_b1 ->> 'player_id')::uuid,
      (v_slots -> v_b2 ->> 'player_id')::uuid
    ];

    INSERT INTO public.matches (
      tournament_id,
      category_id,
      round,
      match_index,
      team1_id,
      team2_id,
      court_id,
      court_label,
      team_a_player_ids,
      team_b_player_ids,
      team_a_slot_labels,
      team_b_slot_labels,
      status
    )
    VALUES (
      v_cat.tournament_id,
      p_event_id,
      (v_item ->> 'r')::int,
      (v_item ->> 'idx')::int,
      NULL,
      NULL,
      CASE WHEN (v_item ->> 'c')::int = 1 THEN v_court1_id ELSE v_court2_id END,
      v_item ->> 'cl',
      v_a_pids,
      v_b_pids,
      ARRAY[v_a1, v_a2],
      ARRAY[v_b1, v_b2],
      'scheduled'::public.match_status
    );

    v_inserted := v_inserted + 1;
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'generate_random_partner_8_schedule',
    'category',
    p_event_id,
    jsonb_build_object(
      'matches_created', v_inserted,
      'total_rounds', 7,
      'rng_seed', v_cat.rotation_config ->> 'rng_seed'
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'matches_created', v_inserted,
    'total_rounds', 7
  );
END;
$$;

REVOKE ALL ON FUNCTION public.generate_random_partner_8_schedule(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_random_partner_8_schedule(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. RPC: replace_random_partner_8_player (injury/withdrawal swap mid-tournament)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.replace_random_partner_8_player(
  p_event_id          UUID,
  p_slot_code         TEXT,
  p_new_player_id     UUID DEFAULT NULL,
  p_reason            TEXT DEFAULT NULL,
  p_new_player_name   TEXT DEFAULT NULL,
  p_new_player_gender TEXT DEFAULT 'male'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid           UUID := (SELECT auth.uid());
  v_cat           RECORD;
  v_slot_code     TEXT := UPPER(BTRIM(COALESCE(p_slot_code, '')));
  v_clean_reason  TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_slots         JSONB;
  v_old_slot      JSONB;
  v_old_pid       UUID;
  v_old_name      TEXT;
  v_new_pid       UUID := p_new_player_id;
  v_new_name      TEXT := NULLIF(BTRIM(COALESCE(p_new_player_name, '')), '');
  v_gender_raw    TEXT := LOWER(BTRIM(COALESCE(p_new_player_gender, 'male')));
  v_new_gender    TEXT := CASE WHEN v_gender_raw = 'female' THEN 'female' WHEN v_gender_raw = 'other' THEN 'other' ELSE 'male' END;
  v_other_code    TEXT;
  v_replaced_arr  JSONB;
  v_updated_cnt   INTEGER := 0;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  IF v_slot_code NOT IN ('A','B','C','D','E','F','G','H') THEN
    RAISE EXCEPTION 'INVALID_SLOT_CODE';
  END IF;

  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rp8-replace-' || p_event_id::text));

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_cat.format::text <> 'random_partner_8' THEN
    RAISE EXCEPTION 'FORBIDDEN_FORMAT';
  END IF;

  IF v_uid IS NULL OR NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_slots := COALESCE(v_cat.rotation_config -> 'slots', '{}'::jsonb);
  v_old_slot := v_slots -> v_slot_code;
  IF v_old_slot IS NULL OR NULLIF(BTRIM(COALESCE(v_old_slot ->> 'player_id', '')), '') IS NULL THEN
    RAISE EXCEPTION 'SLOT_NOT_ASSIGNED';
  END IF;

  v_old_pid := (v_old_slot ->> 'player_id')::uuid;
  v_old_name := COALESCE(NULLIF(BTRIM(v_old_slot ->> 'display_name'), ''), 'VĐV cũ');

  IF v_new_pid IS NOT NULL THEN
    SELECT p.name, COALESCE(p.gender::text, v_new_gender)
    INTO v_new_name, v_new_gender
    FROM public.players p
    WHERE p.id = v_new_pid;

    IF NOT FOUND THEN
      SELECT r.player_name, COALESCE(r.gender::text, v_new_gender)
      INTO v_new_name, v_new_gender
      FROM public.registrations r
      WHERE r.category_id = p_event_id
        AND (r.player_id = v_new_pid OR r.id = v_new_pid)
      LIMIT 1;
    END IF;

    IF v_new_name IS NULL THEN
      v_new_name := COALESCE(NULLIF(BTRIM(COALESCE(p_new_player_name, '')), ''), 'VĐV thay thế');
    END IF;
  ELSE
    IF v_new_name IS NULL THEN
      RAISE EXCEPTION 'NEW_PLAYER_REQUIRED';
    END IF;
    IF v_cat.club_id IS NOT NULL THEN
      INSERT INTO public.players (club_id, name, gender)
      VALUES (v_cat.club_id, v_new_name, v_new_gender::public.gender_type)
      RETURNING id INTO v_new_pid;
    ELSE
      v_new_pid := gen_random_uuid();
    END IF;
  END IF;

  IF v_new_pid = v_old_pid THEN
    RAISE EXCEPTION 'SAME_PLAYER_REPLACEMENT';
  END IF;

  FOREACH v_other_code IN ARRAY ARRAY['A','B','C','D','E','F','G','H'] LOOP
    IF v_other_code <> v_slot_code AND (v_slots -> v_other_code ->> 'player_id') = v_new_pid::text THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_IN_OTHER_SLOT:%', v_other_code;
    END IF;
  END LOOP;

  -- Update ONLY unplayed matches (`pending` / `scheduled` / `calling`) at this exact slot
  UPDATE public.matches
  SET
    team_a_player_ids = CASE
      WHEN team_a_slot_labels IS NOT NULL AND team_a_player_ids IS NOT NULL THEN
        ARRAY[
          CASE WHEN team_a_slot_labels[1] = v_slot_code THEN v_new_pid ELSE team_a_player_ids[1] END,
          CASE WHEN team_a_slot_labels[2] = v_slot_code THEN v_new_pid ELSE team_a_player_ids[2] END
        ]
      ELSE team_a_player_ids
    END,
    team_b_player_ids = CASE
      WHEN team_b_slot_labels IS NOT NULL AND team_b_player_ids IS NOT NULL THEN
        ARRAY[
          CASE WHEN team_b_slot_labels[1] = v_slot_code THEN v_new_pid ELSE team_b_player_ids[1] END,
          CASE WHEN team_b_slot_labels[2] = v_slot_code THEN v_new_pid ELSE team_b_player_ids[2] END
        ]
      ELSE team_b_player_ids
    END,
    updated_at = now()
  WHERE category_id = p_event_id
    AND status::text IN ('pending', 'scheduled', 'calling')
    AND (
      (team_a_slot_labels IS NOT NULL AND v_slot_code = ANY(team_a_slot_labels))
      OR (team_b_slot_labels IS NOT NULL AND v_slot_code = ANY(team_b_slot_labels))
    );

  GET DIAGNOSTICS v_updated_cnt = ROW_COUNT;

  v_slots := v_slots || jsonb_build_object(
    v_slot_code,
    jsonb_build_object(
      'player_id', v_new_pid::text,
      'display_name', v_new_name,
      'gender', v_new_gender
    )
  );

  v_replaced_arr := COALESCE(v_cat.rotation_config -> 'replaced_players', '[]'::jsonb) || jsonb_build_array(
    jsonb_build_object(
      'slot_code', v_slot_code,
      'old_player_id', v_old_pid::text,
      'old_display_name', v_old_name,
      'new_player_id', v_new_pid::text,
      'new_display_name', v_new_name,
      'reason', v_clean_reason,
      'replaced_at', now()
    )
  );

  UPDATE public.categories
  SET rotation_config = COALESCE(rotation_config, '{}'::jsonb) || jsonb_build_object(
    'slots', v_slots,
    'replaced_players', v_replaced_arr
  )
  WHERE id = p_event_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'replace_random_partner_8_player',
    'category',
    p_event_id,
    jsonb_build_object(
      'slot_code', v_slot_code,
      'old_player_id', v_old_pid,
      'old_display_name', v_old_name,
      'new_player_id', v_new_pid,
      'new_display_name', v_new_name,
      'reason', v_clean_reason,
      'updated_matches_count', v_updated_cnt
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'slot_code', v_slot_code,
    'old_player_id', v_old_pid,
    'new_player_id', v_new_pid,
    'new_display_name', v_new_name,
    'updated_matches_count', v_updated_cnt
  );
END;
$$;

REVOKE ALL ON FUNCTION public.replace_random_partner_8_player(UUID, TEXT, UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.replace_random_partner_8_player(UUID, TEXT, UUID, TEXT, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
