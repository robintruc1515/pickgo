-- ============================================================================
-- Migration 134: Captain Lineup Registration Portal for Club vs Club Battle
-- ============================================================================
-- 100% additive-only:
--   - Adds `captain_lineup_token`, `captain_user_id`, `lineup_submitted_at`,
--     `lineup_locked_at`, `lineup_raw_text` to `public.teams`.
--   - Adds `slot_assignments` JSONB to `public.club_battle_rosters`.
--   - Adds RPCs:
--     1. `ensure_club_battle_teams(p_event_id, p_team_a_name, p_team_b_name)`
--     2. `get_captain_lineup_portal(p_token)`
--     3. `submit_captain_club_battle_lineup(p_token, p_pairs, p_raw_text, p_team_name)`
--     4. `issue_or_rotate_captain_lineup_token(p_team_id)`
--   - Updates `generate_club_battle_schedule` to reconcile captain-submitted
--     pair counts per category and lock both teams (`lineup_locked_at`).
-- ============================================================================

ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS captain_lineup_token TEXT
    DEFAULT replace(gen_random_uuid()::text, '-', ''),
  ADD COLUMN IF NOT EXISTS captain_user_id UUID
    REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS lineup_submitted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS lineup_locked_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS lineup_raw_text TEXT DEFAULT NULL;

UPDATE public.teams
SET captain_lineup_token = replace(gen_random_uuid()::text, '-', '')
WHERE captain_lineup_token IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_captain_lineup_token
  ON public.teams (captain_lineup_token)
  WHERE captain_lineup_token IS NOT NULL;

ALTER TABLE public.club_battle_rosters
  ADD COLUMN IF NOT EXISTS slot_assignments JSONB NOT NULL DEFAULT '[]'::jsonb;

-- ---------------------------------------------------------------------------
-- 1. RPC: ensure_club_battle_teams (BTC initializes 2 teams + tokens)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_club_battle_teams(
  p_event_id    UUID,
  p_team_a_name TEXT DEFAULT 'CLB Đội Nhà',
  p_team_b_name TEXT DEFAULT 'CLB Đội Khách'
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
  v_count   INTEGER := 0;
  v_team_a  TEXT := COALESCE(NULLIF(BTRIM(p_team_a_name), ''), 'CLB Đội Nhà');
  v_team_b  TEXT := COALESCE(NULLIF(BTRIM(p_team_b_name), ''), 'CLB Đội Khách');
  v_teams   JSONB;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('ensure-cb-teams-' || p_event_id::text));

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
  IF COALESCE(v_cfg ->> 'format_preset', '') <> 'club_vs_club_battle' THEN
    RAISE EXCEPTION 'NOT_CLUB_BATTLE_EVENT';
  END IF;

  UPDATE public.teams
  SET captain_lineup_token = replace(gen_random_uuid()::text, '-', '')
  WHERE category_id = p_event_id
    AND withdrawn = false
    AND captain_lineup_token IS NULL;

  SELECT COUNT(*)::int INTO v_count
  FROM public.teams
  WHERE category_id = p_event_id AND withdrawn = false;

  IF v_count < 1 THEN
    INSERT INTO public.teams (category_id, tournament_id, name, seed, is_fixed_pair, captain_lineup_token)
    VALUES (
      p_event_id,
      v_cat.tournament_id,
      v_team_a,
      1,
      true,
      replace(gen_random_uuid()::text, '-', '')
    );
  END IF;

  IF v_count < 2 THEN
    INSERT INTO public.teams (category_id, tournament_id, name, seed, is_fixed_pair, captain_lineup_token)
    VALUES (
      p_event_id,
      v_cat.tournament_id,
      v_team_b,
      2,
      true,
      replace(gen_random_uuid()::text, '-', '')
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'seed', t.seed,
        'captain_lineup_token', t.captain_lineup_token,
        'lineup_submitted_at', t.lineup_submitted_at,
        'lineup_locked_at', t.lineup_locked_at,
        'lineup_raw_text', t.lineup_raw_text
      )
      ORDER BY COALESCE(t.seed, 999), t.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_teams
  FROM public.teams t
  WHERE t.category_id = p_event_id
    AND t.withdrawn = false;

  RETURN jsonb_build_object('ok', true, 'teams', v_teams);
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_club_battle_teams(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_club_battle_teams(UUID, TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. RPC: issue_or_rotate_captain_lineup_token
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_or_rotate_captain_lineup_token(
  p_team_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid       UUID := (SELECT auth.uid());
  v_team      RECORD;
  v_new_token TEXT := replace(gen_random_uuid()::text, '-', '');
BEGIN
  IF p_team_id IS NULL THEN
    RAISE EXCEPTION 'TEAM_REQUIRED';
  END IF;

  SELECT tm.*, t.club_id
  INTO v_team
  FROM public.teams tm
  JOIN public.tournaments t ON t.id = tm.tournament_id
  WHERE tm.id = p_team_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TEAM_NOT_FOUND';
  END IF;

  IF v_uid IS NULL OR NOT (
    (v_team.club_id IS NOT NULL AND public.is_club_staff(v_team.club_id))
    OR public.is_tournament_manager(v_team.tournament_id)
    OR public.is_tournament_organizer(v_team.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  UPDATE public.teams
  SET captain_lineup_token = v_new_token
  WHERE id = p_team_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_team.club_id,
    v_team.tournament_id,
    v_uid,
    'rotate_captain_lineup_token',
    'team',
    p_team_id,
    jsonb_build_object('category_id', v_team.category_id, 'team_name', v_team.name)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'team_id', p_team_id,
    'captain_lineup_token', v_new_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.issue_or_rotate_captain_lineup_token(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_or_rotate_captain_lineup_token(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. RPC: get_captain_lineup_portal (Public token lookup, zero opponent pair spoilers, zero PII)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_captain_lineup_portal(
  p_token TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid        UUID := (SELECT auth.uid());
  v_token      TEXT := NULLIF(BTRIM(COALESCE(p_token, '')), '');
  v_team       RECORD;
  v_cat        RECORD;
  v_t          RECORD;
  v_is_btc     BOOLEAN := false;
  v_opp        RECORD;
  v_opp_json   JSONB := NULL;
  v_roster_row RECORD;
  v_directory  JSONB := '[]'::jsonb;
  v_pairs      JSONB := '[]'::jsonb;
  v_roster     JSONB := '[]'::jsonb;
  v_slots      JSONB := '{}'::jsonb;
  v_locked     BOOLEAN := false;
BEGIN
  IF v_token IS NULL THEN
    RAISE EXCEPTION 'TOKEN_REQUIRED';
  END IF;

  SELECT * INTO v_team
  FROM public.teams
  WHERE captain_lineup_token = v_token
    AND withdrawn = false
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CAPTAIN_LINEUP_TOKEN_INVALID';
  END IF;

  SELECT * INTO v_cat FROM public.categories WHERE id = v_team.category_id;
  SELECT * INTO v_t FROM public.tournaments WHERE id = v_team.tournament_id;

  v_is_btc := v_uid IS NOT NULL AND (
    (v_t.club_id IS NOT NULL AND public.is_club_staff(v_t.club_id))
    OR public.is_tournament_manager(v_t.id)
    OR public.is_tournament_organizer(v_t.id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  );

  IF v_uid IS NOT NULL AND v_team.captain_user_id IS NULL AND NOT v_is_btc THEN
    UPDATE public.teams
    SET captain_user_id = v_uid
    WHERE id = v_team.id;
  END IF;

  -- Opponent status only (never return opponent pair details)
  SELECT id, name, seed, lineup_submitted_at, lineup_locked_at
  INTO v_opp
  FROM public.teams
  WHERE category_id = v_team.category_id
    AND id <> v_team.id
    AND withdrawn = false
  ORDER BY COALESCE(seed, 999), created_at ASC
  LIMIT 1;

  IF FOUND THEN
    v_opp_json := jsonb_build_object(
      'id', v_opp.id,
      'name', v_opp.name,
      'seed', v_opp.seed,
      'lineup_submitted_at', v_opp.lineup_submitted_at,
      'lineup_locked_at', v_opp.lineup_locked_at
    );
  END IF;

  SELECT * INTO v_roster_row
  FROM public.club_battle_rosters
  WHERE event_id = v_team.category_id
    AND team_id = v_team.id
  LIMIT 1;

  IF FOUND THEN
    v_roster := COALESCE(v_roster_row.roster_players, '[]'::jsonb);
    v_slots := COALESCE(v_roster_row.lineup_slots, '{}'::jsonb);
    v_pairs := COALESCE(v_roster_row.slot_assignments, '[]'::jsonb);
    v_locked := COALESCE(v_roster_row.lineup_locked, false);
  END IF;

  IF v_t.club_id IS NOT NULL THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'gender', p.gender::text
        )
        ORDER BY p.name ASC
      ),
      '[]'::jsonb
    )
    INTO v_directory
    FROM public.players p
    WHERE p.club_id = v_t.club_id
      AND COALESCE(p.is_archived, false) = false;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'is_btc', v_is_btc,
    'tournament', jsonb_build_object(
      'id', v_t.id,
      'name', v_t.name,
      'slug', v_t.slug,
      'start_date', v_t.start_date,
      'start_time', v_t.start_time,
      'venue_name', COALESCE(NULLIF(BTRIM(v_t.venue_name), ''), v_t.location),
      'club_id', v_t.club_id
    ),
    'event', jsonb_build_object(
      'id', v_cat.id,
      'name', v_cat.name,
      'club_battle_config', COALESCE(v_cat.club_battle_config, v_cat.team_battle_config)
    ),
    'team', jsonb_build_object(
      'id', v_team.id,
      'name', v_team.name,
      'seed', v_team.seed,
      'captain_lineup_token', v_team.captain_lineup_token,
      'lineup_submitted_at', v_team.lineup_submitted_at,
      'lineup_locked_at', COALESCE(v_team.lineup_locked_at, CASE WHEN v_locked THEN v_roster_row.updated_at ELSE NULL END),
      'lineup_raw_text', v_team.lineup_raw_text
    ),
    'opponent', v_opp_json,
    'current_lineup', jsonb_build_object(
      'roster_players', v_roster,
      'lineup_slots', v_slots,
      'slot_assignments', v_pairs
    ),
    'club_directory', v_directory
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_captain_lineup_portal(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_captain_lineup_portal(TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC: submit_captain_club_battle_lineup (Atomic Captain Submission + Ghost Player + Master Roster)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_captain_club_battle_lineup(
  p_token     TEXT,
  p_pairs     JSONB,
  p_raw_text  TEXT DEFAULT NULL,
  p_team_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid             UUID := (SELECT auth.uid());
  v_token           TEXT := NULLIF(BTRIM(COALESCE(p_token, '')), '');
  v_team            RECORD;
  v_cat             RECORD;
  v_t               RECORD;
  v_cfg             JSONB;
  v_is_btc          BOOLEAN := false;
  v_clean_team_name TEXT := NULLIF(BTRIM(COALESCE(p_team_name, '')), '');
  v_limit_mode      TEXT;
  v_max_cats        INTEGER;
  v_pair            JSONB;
  v_code            TEXT;
  v_slot_idx        INTEGER;
  v_cat_counters    JSONB := '{}'::jsonb;
  v_p1_in_id        TEXT;
  v_p1_name         TEXT;
  v_p1_gender_raw   TEXT;
  v_p1_gender       public.gender_type;
  v_p1_pid          UUID;
  v_p1_prof         UUID;
  v_p2_in_id        TEXT;
  v_p2_name         TEXT;
  v_p2_gender_raw   TEXT;
  v_p2_gender       public.gender_type;
  v_p2_pid          UUID;
  v_p2_prof         UUID;
  v_name_pid_map    JSONB := '{}'::jsonb;
  v_name_key        TEXT;
  v_roster_map      JSONB := '{}'::jsonb;
  v_roster_arr      JSONB := '[]'::jsonb;
  v_slots_obj       JSONB := '{}'::jsonb;
  v_assignments     JSONB := '[]'::jsonb;
  v_player_cats     JSONB := '{}'::jsonb;
  v_cur_cats        JSONB;
  v_elem            TEXT;
  v_cat_count       INTEGER;
  v_slot_key        TEXT;
  v_is_singles      BOOLEAN;
  v_now             TIMESTAMPTZ := now();
  v_pair_count      INTEGER := 0;
BEGIN
  IF v_token IS NULL THEN
    RAISE EXCEPTION 'TOKEN_REQUIRED';
  END IF;

  IF p_pairs IS NULL OR jsonb_typeof(p_pairs) <> 'array' OR jsonb_array_length(p_pairs) = 0 THEN
    RAISE EXCEPTION 'LINEUP_PAIRS_EMPTY';
  END IF;

  SELECT * INTO v_team
  FROM public.teams
  WHERE captain_lineup_token = v_token
    AND withdrawn = false
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CAPTAIN_LINEUP_TOKEN_INVALID';
  END IF;

  SELECT * INTO v_cat FROM public.categories WHERE id = v_team.category_id;
  SELECT * INTO v_t FROM public.tournaments WHERE id = v_team.tournament_id;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  IF COALESCE(v_cfg ->> 'format_preset', '') <> 'club_vs_club_battle' THEN
    RAISE EXCEPTION 'NOT_CLUB_BATTLE_EVENT';
  END IF;

  v_is_btc := v_uid IS NOT NULL AND (
    (v_t.club_id IS NOT NULL AND public.is_club_staff(v_t.club_id))
    OR public.is_tournament_manager(v_t.id)
    OR public.is_tournament_organizer(v_t.id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  );

  IF v_team.lineup_locked_at IS NOT NULL AND NOT v_is_btc THEN
    RAISE EXCEPTION 'LINEUP_LOCKED_BY_BTC';
  END IF;

  v_limit_mode := CASE
    WHEN COALESCE(v_cfg ->> 'player_limit_mode', 'soft_warning') = 'hard_block' THEN 'hard_block'
    ELSE 'soft_warning'
  END;

  IF (v_cfg ? 'max_categories_per_player') AND (v_cfg ->> 'max_categories_per_player') IS NULL THEN
    v_max_cats := NULL;
  ELSE
    v_max_cats := GREATEST(1, COALESCE((v_cfg ->> 'max_categories_per_player')::int, 2));
  END IF;

  IF v_clean_team_name IS NOT NULL THEN
    UPDATE public.teams SET name = v_clean_team_name WHERE id = v_team.id;
  ELSE
    v_clean_team_name := v_team.name;
  END IF;

  -- Mark existing team_roster inactive cleanly before syncing unique Master Roster
  UPDATE public.team_roster SET is_active = false WHERE team_id = v_team.id;

  FOR v_pair IN SELECT * FROM jsonb_array_elements(p_pairs) LOOP
    v_code := UPPER(BTRIM(COALESCE(v_pair ->> 'category_code', v_pair ->> 'categoryCode', '')));
    IF v_code NOT IN ('MD', 'WD', 'XD', 'MS', 'WS') THEN
      RAISE EXCEPTION 'INVALID_CATEGORY_CODE:%', v_code;
    END IF;

    v_is_singles := v_code IN ('MS', 'WS');
    v_slot_idx := COALESCE((v_cat_counters ->> v_code)::int, 0) + 1;
    v_cat_counters := v_cat_counters || jsonb_build_object(v_code, v_slot_idx);
    v_slot_key := v_code || v_slot_idx::text;

    -- Resolve Player 1
    v_p1_in_id := NULLIF(BTRIM(COALESCE(v_pair ->> 'player_1_id', v_pair ->> 'player1Id', '')), '');
    v_p1_name := NULLIF(BTRIM(COALESCE(v_pair ->> 'player_1_name', v_pair ->> 'player1Name', '')), '');
    v_p1_gender_raw := LOWER(BTRIM(COALESCE(v_pair ->> 'player_1_gender', v_pair ->> 'player1Gender', '')));
    v_p1_gender := CASE
      WHEN v_code IN ('MD', 'MS') THEN 'male'::public.gender_type
      WHEN v_code IN ('WD', 'WS') THEN 'female'::public.gender_type
      WHEN v_p1_gender_raw = 'female' THEN 'female'::public.gender_type
      ELSE 'male'::public.gender_type
    END;

    v_p1_pid := NULL;
    v_p1_prof := NULL;
    IF v_p1_in_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT id, profile_id, name, gender
      INTO v_p1_pid, v_p1_prof, v_p1_name, v_p1_gender
      FROM public.players
      WHERE id = v_p1_in_id::uuid;
    END IF;

    IF v_p1_name IS NULL THEN
      RAISE EXCEPTION 'PLAYER_NAME_REQUIRED:%', v_slot_key;
    END IF;

    v_name_key := LOWER(REGEXP_REPLACE(v_p1_name, '\s+', ' ', 'g'));
    IF v_p1_pid IS NULL AND (v_name_pid_map ? v_name_key) THEN
      v_p1_pid := (v_name_pid_map ->> v_name_key)::uuid;
      SELECT profile_id INTO v_p1_prof FROM public.players WHERE id = v_p1_pid;
    END IF;

    IF v_p1_pid IS NULL THEN
      INSERT INTO public.players (club_id, name, gender)
      VALUES (v_t.club_id, v_p1_name, v_p1_gender)
      RETURNING id, profile_id INTO v_p1_pid, v_p1_prof;
    END IF;

    v_name_pid_map := v_name_pid_map || jsonb_build_object(v_name_key, v_p1_pid::text);

    -- Upsert Player 1 into team_roster
    IF EXISTS (SELECT 1 FROM public.team_roster WHERE team_id = v_team.id AND player_id = v_p1_pid) THEN
      UPDATE public.team_roster
      SET player_name = v_p1_name,
          gender = COALESCE(v_p1_gender, gender),
          profile_id = COALESCE(v_p1_prof, profile_id),
          is_active = true
      WHERE team_id = v_team.id AND player_id = v_p1_pid;
    ELSE
      INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, role, is_active)
      VALUES (v_team.id, v_p1_pid, v_p1_prof, v_p1_name, v_p1_gender, 'member', true);
    END IF;

    v_roster_map := v_roster_map || jsonb_build_object(
      v_p1_pid::text,
      jsonb_build_object('player_id', v_p1_pid, 'name', v_p1_name, 'gender', COALESCE(v_p1_gender::text, 'male'))
    );

    v_cur_cats := COALESCE(v_player_cats -> (v_p1_pid::text), '[]'::jsonb);
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_cur_cats) cv WHERE cv = v_code) THEN
      v_player_cats := v_player_cats || jsonb_build_object(v_p1_pid::text, v_cur_cats || jsonb_build_array(v_code));
    END IF;

    -- Resolve Player 2 for Doubles
    IF NOT v_is_singles THEN
      v_p2_in_id := NULLIF(BTRIM(COALESCE(v_pair ->> 'player_2_id', v_pair ->> 'player2Id', '')), '');
      v_p2_name := NULLIF(BTRIM(COALESCE(v_pair ->> 'player_2_name', v_pair ->> 'player2Name', '')), '');
      v_p2_gender_raw := LOWER(BTRIM(COALESCE(v_pair ->> 'player_2_gender', v_pair ->> 'player2Gender', '')));
      v_p2_gender := CASE
        WHEN v_code = 'MD' THEN 'male'::public.gender_type
        WHEN v_code = 'WD' THEN 'female'::public.gender_type
        WHEN v_p2_gender_raw = 'male' THEN 'male'::public.gender_type
        WHEN v_p2_gender_raw = 'female' THEN 'female'::public.gender_type
        WHEN v_p1_gender = 'male' THEN 'female'::public.gender_type
        ELSE 'male'::public.gender_type
      END;

      v_p2_pid := NULL;
      v_p2_prof := NULL;
      IF v_p2_in_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        SELECT id, profile_id, name, gender
        INTO v_p2_pid, v_p2_prof, v_p2_name, v_p2_gender
        FROM public.players
        WHERE id = v_p2_in_id::uuid;
      END IF;

      IF v_p2_name IS NULL THEN
        RAISE EXCEPTION 'PLAYER_NAME_REQUIRED:%', v_slot_key;
      END IF;

      v_name_key := LOWER(REGEXP_REPLACE(v_p2_name, '\s+', ' ', 'g'));
      IF v_p2_pid IS NULL AND (v_name_pid_map ? v_name_key) THEN
        v_p2_pid := (v_name_pid_map ->> v_name_key)::uuid;
        SELECT profile_id INTO v_p2_prof FROM public.players WHERE id = v_p2_pid;
      END IF;

      IF v_p2_pid IS NULL THEN
        INSERT INTO public.players (club_id, name, gender)
        VALUES (v_t.club_id, v_p2_name, v_p2_gender)
        RETURNING id, profile_id INTO v_p2_pid, v_p2_prof;
      END IF;

      IF v_p1_pid = v_p2_pid THEN
        RAISE EXCEPTION 'SAME_PLAYER_IN_PAIR:%', v_slot_key;
      END IF;

      v_name_pid_map := v_name_pid_map || jsonb_build_object(v_name_key, v_p2_pid::text);

      IF EXISTS (SELECT 1 FROM public.team_roster WHERE team_id = v_team.id AND player_id = v_p2_pid) THEN
        UPDATE public.team_roster
        SET player_name = v_p2_name,
            gender = COALESCE(v_p2_gender, gender),
            profile_id = COALESCE(v_p2_prof, profile_id),
            is_active = true
        WHERE team_id = v_team.id AND player_id = v_p2_pid;
      ELSE
        INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, role, is_active)
        VALUES (v_team.id, v_p2_pid, v_p2_prof, v_p2_name, v_p2_gender, 'member', true);
      END IF;

      v_roster_map := v_roster_map || jsonb_build_object(
        v_p2_pid::text,
        jsonb_build_object('player_id', v_p2_pid, 'name', v_p2_name, 'gender', COALESCE(v_p2_gender::text, 'female'))
      );

      v_cur_cats := COALESCE(v_player_cats -> (v_p2_pid::text), '[]'::jsonb);
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_cur_cats) cv WHERE cv = v_code) THEN
        v_player_cats := v_player_cats || jsonb_build_object(v_p2_pid::text, v_cur_cats || jsonb_build_array(v_code));
      END IF;

      v_slots_obj := v_slots_obj || jsonb_build_object(v_slot_key, jsonb_build_array(v_p1_pid, v_p2_pid));
      v_assignments := v_assignments || jsonb_build_array(
        jsonb_build_object(
          'category_code', v_code,
          'slot_index', v_slot_idx,
          'player_1_id', v_p1_pid,
          'player_1_name', v_p1_name,
          'player_1_gender', COALESCE(v_p1_gender::text, 'male'),
          'player_2_id', v_p2_pid,
          'player_2_name', v_p2_name,
          'player_2_gender', COALESCE(v_p2_gender::text, 'female')
        )
      );
    ELSE
      v_slots_obj := v_slots_obj || jsonb_build_object(v_slot_key, jsonb_build_array(v_p1_pid));
      v_assignments := v_assignments || jsonb_build_array(
        jsonb_build_object(
          'category_code', v_code,
          'slot_index', v_slot_idx,
          'player_1_id', v_p1_pid,
          'player_1_name', v_p1_name,
          'player_1_gender', COALESCE(v_p1_gender::text, 'male'),
          'player_2_id', NULL,
          'player_2_name', NULL,
          'player_2_gender', NULL
        )
      );
    END IF;

    v_pair_count := v_pair_count + 1;
  END LOOP;

  IF v_limit_mode = 'hard_block' AND v_max_cats IS NOT NULL THEN
    FOR v_elem, v_cur_cats IN SELECT key, value FROM jsonb_each(v_player_cats) LOOP
      v_cat_count := jsonb_array_length(v_cur_cats);
      IF v_cat_count > v_max_cats THEN
        RAISE EXCEPTION 'MAX_CATEGORIES_EXCEEDED:%', COALESCE((v_roster_map -> v_elem) ->> 'name', v_elem);
      END IF;
    END LOOP;
  END IF;

  SELECT COALESCE(jsonb_agg(val), '[]'::jsonb)
  INTO v_roster_arr
  FROM jsonb_each(v_roster_map) AS t(k, val);

  UPDATE public.teams
  SET lineup_submitted_at = v_now,
      lineup_raw_text = NULLIF(BTRIM(COALESCE(p_raw_text, '')), '')
  WHERE id = v_team.id;

  INSERT INTO public.club_battle_rosters (
    event_id, tournament_id, team_id, roster_players, lineup_slots, slot_assignments, updated_by, updated_at
  )
  VALUES (
    v_team.category_id, v_team.tournament_id, v_team.id, v_roster_arr, v_slots_obj, v_assignments, v_uid, v_now
  )
  ON CONFLICT (event_id, team_id) DO UPDATE
  SET roster_players = EXCLUDED.roster_players,
      lineup_slots = EXCLUDED.lineup_slots,
      slot_assignments = EXCLUDED.slot_assignments,
      updated_by = EXCLUDED.updated_by,
      updated_at = v_now;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_t.club_id,
    v_team.tournament_id,
    v_uid,
    'submit_captain_club_battle_lineup',
    'team',
    v_team.id,
    jsonb_build_object(
      'event_id', v_team.category_id,
      'team_name', v_clean_team_name,
      'pair_count', v_pair_count,
      'roster_count', jsonb_array_length(v_roster_arr)
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'team_id', v_team.id,
    'team_name', v_clean_team_name,
    'lineup_submitted_at', v_now,
    'pair_count', v_pair_count,
    'roster_count', jsonb_array_length(v_roster_arr),
    'roster_players', v_roster_arr,
    'lineup_slots', v_slots_obj,
    'slot_assignments', v_assignments
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_captain_club_battle_lineup(TEXT, JSONB, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_captain_club_battle_lineup(TEXT, JSONB, TEXT, TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Update generate_club_battle_schedule to reconcile captain slot counts & lock teams
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_club_battle_schedule(
  p_event_id UUID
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
  v_p1_cats       JSONB;
  v_reconciled    JSONB := '[]'::jsonb;
  v_cat_cfg       JSONB;
  v_team_a        RECORD;
  v_team_b        RECORD;
  v_roster_a      RECORD;
  v_roster_b      RECORD;
  v_parent_id     UUID;
  v_has_played    BOOLEAN := false;
  v_allow_adjust  BOOLEAN := true;
  v_cnt_a         INTEGER;
  v_cnt_b         INTEGER;
  v_idx_check     INTEGER;
  v_slot_order    INTEGER := 0;
  v_part1_count   INTEGER := 0;
  v_max_cat_steps INTEGER := 0;
  v_step          INTEGER;
  v_cat_steps     INTEGER;
  v_count         INTEGER;
  v_code          TEXT;
  v_label         TEXT;
  v_mode          TEXT;
  v_pts           INTEGER;
  v_cat_type      TEXT;
  v_a_idx         INTEGER;
  v_b_idx         INTEGER;
  v_a_key         TEXT;
  v_b_key         TEXT;
  v_a_pids        UUID[];
  v_b_pids        UUID[];
  v_tb_enabled    BOOLEAN := true;
  v_tb_target     INTEGER := 75;
  v_tb_bonus      INTEGER := 5;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('gen-club-battle-' || p_event_id::text));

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
  IF COALESCE(v_cfg ->> 'format_preset', '') <> 'club_vs_club_battle' THEN
    RAISE EXCEPTION 'NOT_CLUB_BATTLE_EVENT';
  END IF;

  v_p1_cats := public._resolve_club_battle_part1_categories(v_cfg);
  v_allow_adjust := COALESCE((v_cfg ->> 'allow_captain_adjust_slot_count')::boolean, true);
  v_tb_enabled := COALESCE((v_cfg #>> '{part2_team_battle,enabled}')::boolean, true);
  v_tb_target := LEAST(100, GREATEST(20, COALESCE((v_cfg #>> '{part2_team_battle,target_score}')::int, 75)));
  v_tb_bonus := CASE WHEN v_tb_enabled THEN LEAST(20, GREATEST(1, COALESCE((v_cfg #>> '{part2_team_battle,bonus_points}')::int, 5))) ELSE 0 END;

  SELECT * INTO v_team_a
  FROM public.teams
  WHERE category_id = p_event_id AND withdrawn = false
  ORDER BY COALESCE(seed, 999), created_at ASC
  LIMIT 1 OFFSET 0;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TWO_CLUB_TEAMS_REQUIRED';
  END IF;

  SELECT * INTO v_team_b
  FROM public.teams
  WHERE category_id = p_event_id AND withdrawn = false
  ORDER BY COALESCE(seed, 999), created_at ASC
  LIMIT 1 OFFSET 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TWO_CLUB_TEAMS_REQUIRED';
  END IF;

  SELECT * INTO v_roster_a FROM public.club_battle_rosters
  WHERE event_id = p_event_id AND team_id = v_team_a.id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TWO_CLUB_LINEUPS_REQUIRED';
  END IF;

  SELECT * INTO v_roster_b FROM public.club_battle_rosters
  WHERE event_id = p_event_id AND team_id = v_team_b.id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TWO_CLUB_LINEUPS_REQUIRED';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.team_sub_matches
    WHERE event_id = p_event_id
      AND status IN ('in_progress', 'submitted', 'confirmed', 'walkover')
  ) INTO v_has_played;

  IF v_has_played THEN
    RAISE EXCEPTION 'SCHEDULE_ALREADY_HAS_RESULTS';
  END IF;

  -- Reconcile actual submitted slot counts per category when captains used flexible counts
  IF v_allow_adjust THEN
    FOR v_cat_cfg IN SELECT * FROM jsonb_array_elements(v_p1_cats) LOOP
      v_code := v_cat_cfg ->> 'code';
      v_cnt_a := 0;
      v_cnt_b := 0;
      FOR v_idx_check IN 1..10 LOOP
        IF jsonb_typeof(v_roster_a.lineup_slots -> (v_code || v_idx_check::text)) = 'array'
           AND jsonb_array_length(v_roster_a.lineup_slots -> (v_code || v_idx_check::text)) > 0 THEN
          v_cnt_a := v_idx_check;
        END IF;
        IF jsonb_typeof(v_roster_b.lineup_slots -> (v_code || v_idx_check::text)) = 'array'
           AND jsonb_array_length(v_roster_b.lineup_slots -> (v_code || v_idx_check::text)) > 0 THEN
          v_cnt_b := v_idx_check;
        END IF;
      END LOOP;

      IF v_cnt_a <> v_cnt_b AND (v_cnt_a > 0 OR v_cnt_b > 0) THEN
        RAISE EXCEPTION 'CATEGORY_PAIR_COUNT_MISMATCH:%:%:%', v_code, v_cnt_a, v_cnt_b;
      END IF;

      IF v_cnt_a > 0 THEN
        v_reconciled := v_reconciled || jsonb_build_array(
          v_cat_cfg || jsonb_build_object('enabled', true, 'slots_per_club', v_cnt_a)
        );
      ELSE
        v_reconciled := v_reconciled || jsonb_build_array(
          v_cat_cfg || jsonb_build_object('enabled', false)
        );
      END IF;
    END LOOP;
    v_p1_cats := v_reconciled;
  END IF;

  SELECT id INTO v_parent_id
  FROM public.matches
  WHERE category_id = p_event_id
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_parent_id IS NOT NULL THEN
    DELETE FROM public.team_sub_matches WHERE parent_match_id = v_parent_id;
    UPDATE public.matches
    SET team1_id = v_team_a.id,
        team2_id = v_team_b.id,
        winner_id = NULL,
        loser_id = NULL,
        status = 'scheduled',
        completed_at = NULL,
        standings_points_a = 0,
        standings_points_b = 0,
        resolution_note = NULL,
        lineup_state = jsonb_build_object(
          'format', 'club_vs_club_battle',
          'team_a_name', v_team_a.name,
          'team_b_name', v_team_b.name,
          'part1_wins_a', 0,
          'part1_wins_b', 0,
          'part2_bonus_a', 0,
          'part2_bonus_b', 0
        )
    WHERE id = v_parent_id;
  ELSE
    INSERT INTO public.matches (
      category_id, tournament_id, round, match_index, team1_id, team2_id, status,
      standings_points_a, standings_points_b, lineup_state
    )
    VALUES (
      p_event_id,
      v_cat.tournament_id,
      1,
      1,
      v_team_a.id,
      v_team_b.id,
      'scheduled',
      0,
      0,
      jsonb_build_object(
        'format', 'club_vs_club_battle',
        'team_a_name', v_team_a.name,
        'team_b_name', v_team_b.name,
        'part1_wins_a', 0,
        'part1_wins_b', 0,
        'part2_bonus_a', 0,
        'part2_bonus_b', 0
      )
    )
    RETURNING id INTO v_parent_id;
  END IF;

  FOR v_cat_cfg IN SELECT * FROM jsonb_array_elements(v_p1_cats) LOOP
    IF COALESCE((v_cat_cfg ->> 'enabled')::boolean, false) THEN
      v_count := (v_cat_cfg ->> 'slots_per_club')::int;
      v_mode := v_cat_cfg ->> 'pairing_mode';
      v_cat_steps := CASE WHEN v_mode = 'paired_1v1' THEN v_count ELSE v_count * v_count END;
      IF v_cat_steps > v_max_cat_steps THEN
        v_max_cat_steps := v_cat_steps;
      END IF;
    END IF;
  END LOOP;

  IF v_max_cat_steps = 0 THEN
    RAISE EXCEPTION 'PART1_EMPTY';
  END IF;

  FOR v_step IN 0..(v_max_cat_steps - 1) LOOP
    FOR v_cat_cfg IN SELECT * FROM jsonb_array_elements(v_p1_cats) LOOP
      IF NOT COALESCE((v_cat_cfg ->> 'enabled')::boolean, false) THEN
        CONTINUE;
      END IF;

      v_code := v_cat_cfg ->> 'code';
      v_label := COALESCE(NULLIF(v_cat_cfg ->> 'label', ''), v_code);
      v_count := (v_cat_cfg ->> 'slots_per_club')::int;
      v_mode := v_cat_cfg ->> 'pairing_mode';
      v_pts := GREATEST(1, COALESCE((v_cat_cfg ->> 'points_per_win')::int, 1));
      v_cat_steps := CASE WHEN v_mode = 'paired_1v1' THEN v_count ELSE v_count * v_count END;

      IF v_step >= v_cat_steps THEN
        CONTINUE;
      END IF;

      IF v_mode = 'paired_1v1' THEN
        v_a_idx := v_step + 1;
        v_b_idx := v_step + 1;
      ELSE
        v_a_idx := (v_step / v_count) + 1;
        v_b_idx := ((v_step + (v_step / v_count)) % v_count) + 1;
      END IF;

      v_cat_type := CASE v_code
        WHEN 'MD' THEN 'mens_doubles'
        WHEN 'WD' THEN 'womens_doubles'
        WHEN 'XD' THEN 'mixed_doubles'
        WHEN 'MS' THEN 'mens_singles'
        ELSE 'womens_singles'
      END;

      v_a_key := v_code || v_a_idx::text;
      v_b_key := v_code || v_b_idx::text;
      SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_a_pids
      FROM jsonb_array_elements_text(v_roster_a.lineup_slots -> v_a_key) e;
      SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_b_pids
      FROM jsonb_array_elements_text(v_roster_b.lineup_slots -> v_b_key) e;

      v_slot_order := v_slot_order + 1;
      v_part1_count := v_part1_count + 1;

      INSERT INTO public.team_sub_matches (
        parent_match_id, event_id, tournament_id, club_id, slot_order,
        sub_code, sub_label, category_type, is_tiebreaker,
        team_a_player_ids, team_b_player_ids, status, live_state
      )
      VALUES (
        v_parent_id,
        p_event_id,
        v_cat.tournament_id,
        v_cat.club_id,
        v_slot_order,
        v_code || '_' || v_a_idx::text || 'v' || v_b_idx::text,
        v_label || ' ' || v_a_idx::text || ' vs ' || v_label || ' ' || v_b_idx::text,
        v_cat_type,
        false,
        v_a_pids,
        v_b_pids,
        'scheduled',
        jsonb_build_object('points_per_win', v_pts, 'category_code', v_code)
      );
    END LOOP;
  END LOOP;

  IF v_tb_enabled THEN
    v_slot_order := v_slot_order + 1;
    INSERT INTO public.team_sub_matches (
      parent_match_id, event_id, tournament_id, club_id, slot_order,
      sub_code, sub_label, category_type, is_tiebreaker,
      team_a_player_ids, team_b_player_ids, status
    )
    VALUES (
      v_parent_id,
      p_event_id,
      v_cat.tournament_id,
      v_cat.club_id,
      v_slot_order,
      'TEAM_BATTLE_75',
      format('🔥 Team Battle Rally %s điểm (+%sđ)', v_tb_target, v_tb_bonus),
      'team_battle_rally',
      false,
      '{}'::uuid[],
      '{}'::uuid[],
      'scheduled'
    );
  END IF;

  UPDATE public.club_battle_rosters
  SET lineup_locked = true, updated_at = now()
  WHERE event_id = p_event_id;

  UPDATE public.teams
  SET lineup_locked_at = COALESCE(lineup_locked_at, now())
  WHERE id IN (v_team_a.id, v_team_b.id);

  PERFORM public._recompute_club_battle_parent(v_parent_id);

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'generate_club_battle_schedule',
    'match',
    v_parent_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'team_a_id', v_team_a.id,
      'team_b_id', v_team_b.id,
      'part1_count', v_part1_count,
      'part2_enabled', v_tb_enabled,
      'total_sub_matches', v_slot_order
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'parent_match_id', v_parent_id,
    'team_a_id', v_team_a.id,
    'team_b_id', v_team_b.id,
    'part1_count', v_part1_count,
    'part2_enabled', v_tb_enabled,
    'total_sub_matches', v_slot_order
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
