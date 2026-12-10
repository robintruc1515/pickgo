-- ============================================================================
-- Migration 131: Club vs Club + 75-Point Rally Team Battle (club_vs_club_battle)
-- - Part 1: 31 cross-matches (3 MD, 3 WD, 3 XD, 2 MS => 9+9+9+4 = 31),
--           each to 11 (win by 1) = 1 pt, max 2 categories per player.
-- - Part 2: Team Battle Rally 75 pts (5 pts per rotating turn across
--           MD -> XD1 -> XD2 -> WD -> MS -> WS) = +5 bonus points.
-- - Total: 36 points (31 + 5).
-- 100% Additive-Only — Preserves all existing formats untouched.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Schema Extensions
-- ---------------------------------------------------------------------------
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS club_battle_config JSONB DEFAULT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_categories_team_size'
  ) THEN
    ALTER TABLE public.categories DROP CONSTRAINT chk_categories_team_size;
  END IF;

  ALTER TABLE public.categories
    ADD CONSTRAINT chk_categories_team_size
    CHECK (team_size BETWEEN 1 AND 32);
END $$;

CREATE TABLE IF NOT EXISTS public.club_battle_rosters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  roster_players JSONB NOT NULL DEFAULT '[]'::jsonb,
  lineup_slots JSONB NOT NULL DEFAULT '{}'::jsonb,
  lineup_locked BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, team_id)
);

CREATE INDEX IF NOT EXISTS idx_club_battle_rosters_event
  ON public.club_battle_rosters (event_id, created_at);

GRANT SELECT ON public.club_battle_rosters TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.club_battle_rosters TO authenticated;

ALTER TABLE public.club_battle_rosters ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'club_battle_rosters'
      AND policyname = 'club_battle_rosters_select_public'
  ) THEN
    CREATE POLICY club_battle_rosters_select_public
      ON public.club_battle_rosters
      FOR SELECT
      TO anon, authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.tournaments t
          WHERE t.id = tournament_id
            AND (
              t.is_public = true
              OR (
                auth.uid() IS NOT NULL AND (
                  public.is_tournament_manager(t.id)
                  OR (t.club_id IS NOT NULL AND public.is_club_member(t.club_id))
                  OR public.is_platform_admin()
                )
              )
            )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'club_battle_rosters'
      AND policyname = 'club_battle_rosters_manage_staff'
  ) THEN
    CREATE POLICY club_battle_rosters_manage_staff
      ON public.club_battle_rosters
      FOR ALL
      TO authenticated
      USING (
        public.is_tournament_manager(tournament_id)
        OR public.is_tournament_organizer(tournament_id, ARRAY['director'::text, 'coordinator'::text])
        OR EXISTS (
          SELECT 1 FROM public.tournaments t
          WHERE t.id = tournament_id AND t.club_id IS NOT NULL AND public.is_club_staff(t.club_id)
        )
        OR public.is_platform_admin()
      )
      WITH CHECK (
        public.is_tournament_manager(tournament_id)
        OR public.is_tournament_organizer(tournament_id, ARRAY['director'::text, 'coordinator'::text])
        OR EXISTS (
          SELECT 1 FROM public.tournaments t
          WHERE t.id = tournament_id AND t.club_id IS NOT NULL AND public.is_club_staff(t.club_id)
        )
        OR public.is_platform_admin()
      );
  END IF;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.club_battle_rosters;
EXCEPTION
  WHEN duplicate_object OR undefined_object THEN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- 2. RPC: save_club_battle_lineup
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_club_battle_lineup(
  p_event_id       UUID,
  p_team_id        UUID DEFAULT NULL,
  p_team_name      TEXT DEFAULT NULL,
  p_roster_players JSONB DEFAULT '[]'::jsonb,
  p_lineup_slots   JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_cfg JSONB;
  v_is_btc BOOLEAN := false;
  v_team_id UUID := p_team_id;
  v_clean_team_name TEXT := NULLIF(BTRIM(COALESCE(p_team_name, '')), '');
  v_active_team_count INTEGER := 0;
  v_max_cats INTEGER := 2;
  v_item JSONB;
  v_in_id_text TEXT;
  v_in_pid UUID;
  v_in_name TEXT;
  v_in_gender public.gender_type;
  v_resolved_pid UUID;
  v_resolved_profile_id UUID;
  v_resolved_roster JSONB := '[]'::jsonb;
  v_id_map JSONB := '{}'::jsonb;
  v_gender_map JSONB := '{}'::jsonb;
  v_name_map JSONB := '{}'::jsonb;
  v_slot_keys TEXT[] := ARRAY['MD1','MD2','MD3','WD1','WD2','WD3','XD1','XD2','XD3','MS1','MS2'];
  v_slot_key TEXT;
  v_cat_code TEXT;
  v_req_size INTEGER;
  v_req_males INTEGER;
  v_req_females INTEGER;
  v_raw_arr JSONB;
  v_elem TEXT;
  v_mapped_pid TEXT;
  v_slot_pids TEXT[];
  v_resolved_slots JSONB := '{}'::jsonb;
  v_males INTEGER;
  v_females INTEGER;
  v_pair_key TEXT;
  v_seen_pairs_md TEXT[] := '{}'::text[];
  v_seen_pairs_wd TEXT[] := '{}'::text[];
  v_seen_pairs_xd TEXT[] := '{}'::text[];
  v_seen_pairs_ms TEXT[] := '{}'::text[];
  v_player_cats JSONB := '{}'::jsonb;
  v_cur_cats JSONB;
  v_cat_count INTEGER;
  v_idx INTEGER := 0;
  v_existing_locked BOOLEAN := false;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_event_id::text));

  SELECT
    c.id,
    c.tournament_id,
    c.team_battle_config,
    c.club_battle_config,
    t.club_id,
    t.status AS tournament_status
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  IF COALESCE(v_cfg ->> 'format_preset', '') <> 'club_vs_club_battle' THEN
    RAISE EXCEPTION 'NOT_CLUB_BATTLE_EVENT';
  END IF;

  v_is_btc := v_uid IS NOT NULL AND (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  );

  IF NOT v_is_btc AND v_cat.tournament_status <> 'registration' THEN
    RAISE EXCEPTION 'TOURNAMENT_REGISTRATION_CLOSED';
  END IF;

  v_max_cats := GREATEST(1, COALESCE((v_cfg ->> 'max_categories_per_player')::int, 2));

  -- Resolve or create team (max 2 active club teams per event)
  IF v_team_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_active_team_count
    FROM public.teams
    WHERE id = v_team_id AND category_id = p_event_id AND withdrawn = false;
    IF v_active_team_count = 0 THEN
      RAISE EXCEPTION 'TEAM_NOT_FOUND';
    END IF;

    SELECT COALESCE(lineup_locked, false) INTO v_existing_locked
    FROM public.club_battle_rosters
    WHERE event_id = p_event_id AND team_id = v_team_id;

    IF COALESCE(v_existing_locked, false) AND NOT v_is_btc THEN
      RAISE EXCEPTION 'LINEUP_LOCKED_BY_BTC';
    END IF;

    IF v_clean_team_name IS NOT NULL THEN
      UPDATE public.teams
      SET name = v_clean_team_name
      WHERE id = v_team_id;
    ELSE
      SELECT name INTO v_clean_team_name FROM public.teams WHERE id = v_team_id;
    END IF;
  ELSE
    SELECT COUNT(*)::int INTO v_active_team_count
    FROM public.teams
    WHERE category_id = p_event_id AND withdrawn = false;

    IF v_active_team_count >= 2 THEN
      RAISE EXCEPTION 'MAX_TWO_CLUB_TEAMS';
    END IF;

    IF v_clean_team_name IS NULL THEN
      v_clean_team_name := CASE WHEN v_active_team_count = 0 THEN 'CLB Đội Nhà' ELSE 'CLB Đội Khách' END;
    END IF;

    INSERT INTO public.teams (category_id, tournament_id, name, seed, is_fixed_pair)
    VALUES (p_event_id, v_cat.tournament_id, v_clean_team_name, v_active_team_count + 1, true)
    RETURNING id INTO v_team_id;
  END IF;

  IF p_roster_players IS NULL OR jsonb_typeof(p_roster_players) <> 'array' OR jsonb_array_length(p_roster_players) = 0 THEN
    RAISE EXCEPTION 'ROSTER_EMPTY';
  END IF;

  -- Synchronize Master Roster players (reusing existing players or creating Ghost players)
  UPDATE public.team_roster SET is_active = false WHERE team_id = v_team_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_roster_players) LOOP
    v_idx := v_idx + 1;
    v_in_id_text := NULLIF(BTRIM(COALESCE(v_item ->> 'player_id', v_item ->> 'playerId', v_item ->> 'temp_id', '')), '');
    v_in_name := NULLIF(BTRIM(COALESCE(v_item ->> 'name', '')), '');
    IF v_in_name IS NULL THEN
      RAISE EXCEPTION 'PLAYER_NAME_REQUIRED';
    END IF;

    v_in_gender := CASE LOWER(COALESCE(v_item ->> 'gender', 'male'))
      WHEN 'female' THEN 'female'::public.gender_type
      WHEN 'other' THEN 'other'::public.gender_type
      ELSE 'male'::public.gender_type
    END;

    v_resolved_pid := NULL;
    v_resolved_profile_id := NULL;

    IF v_in_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_in_pid := v_in_id_text::uuid;
      SELECT id, profile_id INTO v_resolved_pid, v_resolved_profile_id
      FROM public.players
      WHERE id = v_in_pid;
    END IF;

    IF v_resolved_pid IS NULL THEN
      INSERT INTO public.players (club_id, name, gender)
      VALUES (v_cat.club_id, v_in_name, v_in_gender)
      RETURNING id, profile_id INTO v_resolved_pid, v_resolved_profile_id;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.team_roster
      WHERE team_id = v_team_id AND player_id = v_resolved_pid
    ) THEN
      UPDATE public.team_roster
      SET player_name = v_in_name,
          gender = v_in_gender,
          profile_id = v_resolved_profile_id,
          role = CASE WHEN v_idx = 1 THEN 'captain' ELSE 'member' END,
          is_active = true
      WHERE team_id = v_team_id AND player_id = v_resolved_pid;
    ELSE
      INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, role, is_active)
      VALUES (
        v_team_id,
        v_resolved_pid,
        v_resolved_profile_id,
        v_in_name,
        v_in_gender,
        CASE WHEN v_idx = 1 THEN 'captain' ELSE 'member' END,
        true
      );
    END IF;

    IF v_in_id_text IS NOT NULL THEN
      v_id_map := v_id_map || jsonb_build_object(v_in_id_text, v_resolved_pid::text);
    END IF;
    v_id_map := v_id_map || jsonb_build_object(v_resolved_pid::text, v_resolved_pid::text);
    v_gender_map := v_gender_map || jsonb_build_object(v_resolved_pid::text, v_in_gender::text);
    v_name_map := v_name_map || jsonb_build_object(v_resolved_pid::text, v_in_name);

    v_resolved_roster := v_resolved_roster || jsonb_build_array(
      jsonb_build_object(
        'player_id', v_resolved_pid,
        'name', v_in_name,
        'gender', v_in_gender::text
      )
    );
  END LOOP;

  -- Resolve & Validate all 11 Part 1 slots (3 MD, 3 WD, 3 XD, 2 MS)
  FOREACH v_slot_key IN ARRAY v_slot_keys LOOP
    v_cat_code := CASE
      WHEN v_slot_key LIKE 'MD%' THEN 'MD'
      WHEN v_slot_key LIKE 'WD%' THEN 'WD'
      WHEN v_slot_key LIKE 'XD%' THEN 'XD'
      ELSE 'MS'
    END;

    v_req_size := CASE WHEN v_cat_code = 'MS' THEN 1 ELSE 2 END;
    v_req_males := CASE
      WHEN v_cat_code = 'MD' THEN 2
      WHEN v_cat_code = 'WD' THEN 0
      WHEN v_cat_code = 'XD' THEN 1
      ELSE 1
    END;
    v_req_females := CASE
      WHEN v_cat_code = 'WD' THEN 2
      WHEN v_cat_code = 'XD' THEN 1
      ELSE 0
    END;

    v_raw_arr := COALESCE(p_lineup_slots -> v_slot_key, '[]'::jsonb);
    IF jsonb_typeof(v_raw_arr) <> 'array' THEN
      RAISE EXCEPTION 'SLOT_INCOMPLETE:%', v_slot_key;
    END IF;

    v_slot_pids := '{}'::text[];
    v_males := 0;
    v_females := 0;

    FOR v_elem IN SELECT * FROM jsonb_array_elements_text(v_raw_arr) LOOP
      v_mapped_pid := COALESCE(v_id_map ->> v_elem, NULL);
      IF v_mapped_pid IS NULL THEN
        RAISE EXCEPTION 'INVALID_PLAYER:%', v_slot_key;
      END IF;
      v_slot_pids := array_append(v_slot_pids, v_mapped_pid);
      IF (v_gender_map ->> v_mapped_pid) = 'male' THEN
        v_males := v_males + 1;
      ELSIF (v_gender_map ->> v_mapped_pid) = 'female' THEN
        v_females := v_females + 1;
      END IF;

      -- Track distinct Part 1 categories per player
      v_cur_cats := COALESCE(v_player_cats -> v_mapped_pid, '[]'::jsonb);
      IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(v_cur_cats) cval WHERE cval = v_cat_code
      ) THEN
        v_cur_cats := v_cur_cats || jsonb_build_array(v_cat_code);
        v_player_cats := v_player_cats || jsonb_build_object(v_mapped_pid, v_cur_cats);
      END IF;
    END LOOP;

    IF COALESCE(array_length(v_slot_pids, 1), 0) <> v_req_size THEN
      RAISE EXCEPTION 'SLOT_INCOMPLETE:%', v_slot_key;
    END IF;

    IF v_req_size = 2 AND v_slot_pids[1] = v_slot_pids[2] THEN
      RAISE EXCEPTION 'SELF_PAIRING:%', v_slot_key;
    END IF;

    IF v_males <> v_req_males OR v_females <> v_req_females THEN
      RAISE EXCEPTION 'GENDER_MISMATCH:%', v_slot_key;
    END IF;

    IF v_req_size = 2 AND v_slot_pids[1] > v_slot_pids[2] THEN
      v_pair_key := v_slot_pids[2] || ':' || v_slot_pids[1];
    ELSE
      v_pair_key := array_to_string(v_slot_pids, ':');
    END IF;

    IF v_cat_code = 'MD' THEN
      IF v_pair_key = ANY(v_seen_pairs_md) THEN RAISE EXCEPTION 'DUPLICATE_PAIR:%', v_slot_key; END IF;
      v_seen_pairs_md := array_append(v_seen_pairs_md, v_pair_key);
    ELSIF v_cat_code = 'WD' THEN
      IF v_pair_key = ANY(v_seen_pairs_wd) THEN RAISE EXCEPTION 'DUPLICATE_PAIR:%', v_slot_key; END IF;
      v_seen_pairs_wd := array_append(v_seen_pairs_wd, v_pair_key);
    ELSIF v_cat_code = 'XD' THEN
      IF v_pair_key = ANY(v_seen_pairs_xd) THEN RAISE EXCEPTION 'DUPLICATE_PAIR:%', v_slot_key; END IF;
      v_seen_pairs_xd := array_append(v_seen_pairs_xd, v_pair_key);
    ELSE
      IF v_pair_key = ANY(v_seen_pairs_ms) THEN RAISE EXCEPTION 'DUPLICATE_PAIR:%', v_slot_key; END IF;
      v_seen_pairs_ms := array_append(v_seen_pairs_ms, v_pair_key);
    END IF;

    v_resolved_slots := v_resolved_slots || jsonb_build_object(v_slot_key, to_jsonb(v_slot_pids));
  END LOOP;

  -- Hard check: Max N categories per player (default 2)
  FOR v_elem, v_cur_cats IN SELECT key, value FROM jsonb_each(v_player_cats) LOOP
    v_cat_count := jsonb_array_length(v_cur_cats);
    IF v_cat_count > v_max_cats THEN
      RAISE EXCEPTION 'MAX_CATEGORIES_EXCEEDED:%', COALESCE(v_name_map ->> v_elem, v_elem);
    END IF;
  END LOOP;

  INSERT INTO public.club_battle_rosters (
    event_id, tournament_id, team_id, roster_players, lineup_slots, updated_by, updated_at
  )
  VALUES (
    p_event_id, v_cat.tournament_id, v_team_id, v_resolved_roster, v_resolved_slots, v_uid, now()
  )
  ON CONFLICT (event_id, team_id) DO UPDATE
  SET roster_players = EXCLUDED.roster_players,
      lineup_slots = EXCLUDED.lineup_slots,
      updated_by = EXCLUDED.updated_by,
      updated_at = now();

  IF v_uid IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_cat.club_id,
      v_cat.tournament_id,
      v_uid,
      'save_club_battle_lineup',
      'team',
      v_team_id,
      jsonb_build_object(
        'event_id', p_event_id,
        'team_name', v_clean_team_name,
        'roster_count', jsonb_array_length(v_resolved_roster)
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'team_id', v_team_id,
    'team_name', v_clean_team_name,
    'roster_players', v_resolved_roster,
    'lineup_slots', v_resolved_slots
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_club_battle_lineup(UUID, UUID, TEXT, JSONB, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_club_battle_lineup(UUID, UUID, TEXT, JSONB, JSONB) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. RPC: generate_club_battle_schedule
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
  v_uid UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_cfg JSONB;
  v_team_a RECORD;
  v_team_b RECORD;
  v_roster_a RECORD;
  v_roster_b RECORD;
  v_parent_id UUID;
  v_has_played BOOLEAN := false;
  v_cat_specs JSONB;
  v_pair_idx INTEGER := 0;
  v_slot_order INTEGER := 0;
  v_a_key TEXT;
  v_b_key TEXT;
  v_a_pids UUID[];
  v_b_pids UUID[];
  v_sub_code TEXT;
  v_sub_label TEXT;
  v_cat_type TEXT;
  v_md_i INTEGER;
  v_wd_i INTEGER;
  v_xd_i INTEGER;
  v_ms_i INTEGER;
  v_step INTEGER;
  v_a_idx INTEGER;
  v_b_idx INTEGER;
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

  SELECT * INTO v_team_a
  FROM public.teams
  WHERE category_id = p_event_id AND withdrawn = false
  ORDER BY COALESCE(seed, 999), created_at ASC
  LIMIT 1 OFFSET 0;

  SELECT * INTO v_team_b
  FROM public.teams
  WHERE category_id = p_event_id AND withdrawn = false
  ORDER BY COALESCE(seed, 999), created_at ASC
  LIMIT 1 OFFSET 1;

  IF v_team_a.id IS NULL OR v_team_b.id IS NULL THEN
    RAISE EXCEPTION 'TWO_CLUB_TEAMS_REQUIRED';
  END IF;

  SELECT * INTO v_roster_a FROM public.club_battle_rosters
  WHERE event_id = p_event_id AND team_id = v_team_a.id;

  SELECT * INTO v_roster_b FROM public.club_battle_rosters
  WHERE event_id = p_event_id AND team_id = v_team_b.id;

  IF v_roster_a.id IS NULL OR v_roster_b.id IS NULL THEN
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

  -- Reuse existing unplayed parent match or create a clean one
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

  -- Interleave 31 cross-matches (round-shift rotation across MD, WD, XD, MS)
  -- Shifts (a, b) indexes across rounds 0..8 so same pairs rest between matches
  FOR v_step IN 0..8 LOOP
    -- 1) MD cross match
    v_a_idx := (v_step / 3) + 1;
    v_b_idx := ((v_step + (v_step / 3)) % 3) + 1;
    v_a_key := 'MD' || v_a_idx::text;
    v_b_key := 'MD' || v_b_idx::text;
    SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_a_pids
    FROM jsonb_array_elements_text(v_roster_a.lineup_slots -> v_a_key) e;
    SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_b_pids
    FROM jsonb_array_elements_text(v_roster_b.lineup_slots -> v_b_key) e;
    v_slot_order := v_slot_order + 1;
    INSERT INTO public.team_sub_matches (
      parent_match_id, event_id, tournament_id, club_id, slot_order,
      sub_code, sub_label, category_type, is_tiebreaker,
      team_a_player_ids, team_b_player_ids, status
    )
    VALUES (
      v_parent_id, p_event_id, v_cat.tournament_id, v_cat.club_id, v_slot_order,
      'MD_' || v_a_idx::text || 'v' || v_b_idx::text,
      'Đôi nam ' || v_a_idx::text || ' vs Đôi nam ' || v_b_idx::text,
      'mens_doubles', false, v_a_pids, v_b_pids, 'scheduled'
    );

    -- 2) WD cross match
    v_a_key := 'WD' || v_a_idx::text;
    v_b_key := 'WD' || v_b_idx::text;
    SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_a_pids
    FROM jsonb_array_elements_text(v_roster_a.lineup_slots -> v_a_key) e;
    SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_b_pids
    FROM jsonb_array_elements_text(v_roster_b.lineup_slots -> v_b_key) e;
    v_slot_order := v_slot_order + 1;
    INSERT INTO public.team_sub_matches (
      parent_match_id, event_id, tournament_id, club_id, slot_order,
      sub_code, sub_label, category_type, is_tiebreaker,
      team_a_player_ids, team_b_player_ids, status
    )
    VALUES (
      v_parent_id, p_event_id, v_cat.tournament_id, v_cat.club_id, v_slot_order,
      'WD_' || v_a_idx::text || 'v' || v_b_idx::text,
      'Đôi nữ ' || v_a_idx::text || ' vs Đôi nữ ' || v_b_idx::text,
      'womens_doubles', false, v_a_pids, v_b_pids, 'scheduled'
    );

    -- 3) XD cross match
    v_a_key := 'XD' || v_a_idx::text;
    v_b_key := 'XD' || v_b_idx::text;
    SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_a_pids
    FROM jsonb_array_elements_text(v_roster_a.lineup_slots -> v_a_key) e;
    SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_b_pids
    FROM jsonb_array_elements_text(v_roster_b.lineup_slots -> v_b_key) e;
    v_slot_order := v_slot_order + 1;
    INSERT INTO public.team_sub_matches (
      parent_match_id, event_id, tournament_id, club_id, slot_order,
      sub_code, sub_label, category_type, is_tiebreaker,
      team_a_player_ids, team_b_player_ids, status
    )
    VALUES (
      v_parent_id, p_event_id, v_cat.tournament_id, v_cat.club_id, v_slot_order,
      'XD_' || v_a_idx::text || 'v' || v_b_idx::text,
      'Đôi nam nữ ' || v_a_idx::text || ' vs Đôi nam nữ ' || v_b_idx::text,
      'mixed_doubles', false, v_a_pids, v_b_pids, 'scheduled'
    );

    -- 4) MS cross matches (4 matches spread evenly at steps 1, 3, 5, 7)
    IF v_step IN (1, 3, 5, 7) THEN
      v_ms_i := CASE v_step WHEN 1 THEN 0 WHEN 3 THEN 1 WHEN 5 THEN 2 ELSE 3 END;
      v_a_idx := (v_ms_i / 2) + 1;
      v_b_idx := (v_ms_i % 2) + 1;
      v_a_key := 'MS' || v_a_idx::text;
      v_b_key := 'MS' || v_b_idx::text;
      SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_a_pids
      FROM jsonb_array_elements_text(v_roster_a.lineup_slots -> v_a_key) e;
      SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[]) INTO v_b_pids
      FROM jsonb_array_elements_text(v_roster_b.lineup_slots -> v_b_key) e;
      v_slot_order := v_slot_order + 1;
      INSERT INTO public.team_sub_matches (
        parent_match_id, event_id, tournament_id, club_id, slot_order,
        sub_code, sub_label, category_type, is_tiebreaker,
        team_a_player_ids, team_b_player_ids, status
      )
      VALUES (
        v_parent_id, p_event_id, v_cat.tournament_id, v_cat.club_id, v_slot_order,
        'MS_' || v_a_idx::text || 'v' || v_b_idx::text,
        'Đơn nam ' || v_a_idx::text || ' vs Đơn nam ' || v_b_idx::text,
        'mens_singles', false, v_a_pids, v_b_pids, 'scheduled'
      );
    END IF;
  END LOOP;

  -- Slot 32: Part 2 Team Battle (Rally 75 pts, +5 overall points)
  v_slot_order := v_slot_order + 1;
  INSERT INTO public.team_sub_matches (
    parent_match_id, event_id, tournament_id, club_id, slot_order,
    sub_code, sub_label, category_type, is_tiebreaker,
    team_a_player_ids, team_b_player_ids, status
  )
  VALUES (
    v_parent_id, p_event_id, v_cat.tournament_id, v_cat.club_id, v_slot_order,
    'TEAM_BATTLE_75',
    '🔥 Team Battle (Rally 75 điểm)',
    'team_battle_rally', false, '{}'::uuid[], '{}'::uuid[], 'scheduled'
  );

  UPDATE public.club_battle_rosters
  SET lineup_locked = true, updated_at = now()
  WHERE event_id = p_event_id;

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
      'part1_count', 31,
      'total_sub_matches', v_slot_order
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'parent_match_id', v_parent_id,
    'team_a_id', v_team_a.id,
    'team_b_id', v_team_b.id,
    'part1_count', 31,
    'total_sub_matches', v_slot_order
  );
END;
$$;

REVOKE ALL ON FUNCTION public.generate_club_battle_schedule(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_club_battle_schedule(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC: submit_club_battle_score (31 Part-1 + Team Battle 75 = 36 Points)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_club_battle_score(
  p_sub_match_id         UUID,
  p_score_a              INTEGER,
  p_score_b              INTEGER,
  p_expected_version     INTEGER DEFAULT NULL,
  p_live_state           JSONB DEFAULT NULL,
  p_is_walkover          BOOLEAN DEFAULT false,
  p_reason               TEXT DEFAULT NULL,
  p_referee_token        TEXT DEFAULT NULL,
  p_referee_pin          TEXT DEFAULT NULL,
  p_walkover_winner_side TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_parent RECORD;
  v_cat RECORD;
  v_cfg JSONB;
  v_ref RECORD;
  v_authorized BOOLEAN := false;
  v_target_score INTEGER := 11;
  v_win_by_two BOOLEAN := false;
  v_bonus_pts INTEGER := 5;
  v_hi INTEGER;
  v_lo INTEGER;
  v_winner_side TEXT;
  v_eff_score_a INTEGER;
  v_eff_score_b INTEGER;
  v_new_version INTEGER;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_was_finalized BOOLEAN := false;
  v_p1_total INTEGER := 0;
  v_p1_done INTEGER := 0;
  v_p1_wins_a INTEGER := 0;
  v_p1_wins_b INTEGER := 0;
  v_p1_diff_a INTEGER := 0;
  v_tb RECORD;
  v_tb_done BOOLEAN := false;
  v_tb_bonus_a INTEGER := 0;
  v_tb_bonus_b INTEGER := 0;
  v_extra RECORD;
  v_has_extra BOOLEAN := false;
  v_total_a INTEGER := 0;
  v_total_b INTEGER := 0;
  v_all_done BOOLEAN := false;
  v_parent_done BOOLEAN := false;
  v_parent_winner_id UUID := NULL;
  v_parent_loser_id UUID := NULL;
  v_resolution_note TEXT := NULL;
  v_tiebreak_mode TEXT := 'part1_point_diff';
BEGIN
  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = v_sub.parent_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_sub.event_id;

  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_platform_admin()
  ) THEN
    v_authorized := true;
  ELSIF p_referee_token IS NOT NULL AND p_referee_pin IS NOT NULL THEN
    SELECT * INTO v_ref
    FROM public.referee_tokens rt
    WHERE rt.tournament_id = v_sub.tournament_id
      AND rt.token = p_referee_token
      AND rt.pin = p_referee_pin
      AND COALESCE(rt.is_active, true) = true
      AND (rt.expires_at IS NULL OR rt.expires_at > now());

    IF FOUND THEN
      IF v_ref.court_id IS NOT NULL AND v_sub.court_id IS NOT NULL AND v_sub.court_id IS DISTINCT FROM v_ref.court_id THEN
        RAISE EXCEPTION 'FORBIDDEN_WRONG_COURT';
      END IF;
      v_authorized := true;
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF p_expected_version IS NOT NULL AND COALESCE(v_sub.version, 1) <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  v_was_finalized := v_sub.status IN ('confirmed', 'walkover');
  IF v_was_finalized AND v_clean_reason IS NULL AND p_expected_version IS NOT NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  v_bonus_pts := COALESCE((v_cfg #>> '{part2_team_battle,bonus_points}')::int, 5);
  v_tiebreak_mode := COALESCE(v_cfg ->> 'tiebreak_18_18', 'part1_point_diff');

  IF v_sub.sub_code = 'TEAM_BATTLE_75' THEN
    v_target_score := COALESCE((v_cfg #>> '{part2_team_battle,target_score}')::int, 75);
    v_win_by_two := false;
  ELSIF v_sub.sub_code = 'EXTRA_RALLY_11' THEN
    v_target_score := 11;
    v_win_by_two := false;
  ELSE
    v_target_score := COALESCE((v_cfg ->> 'part1_target_score')::int, 11);
    v_win_by_two := COALESCE((v_cfg ->> 'part1_win_by_two')::boolean, false);
  END IF;

  IF COALESCE(p_is_walkover, false) THEN
    IF p_walkover_winner_side IN ('a', 'b') THEN
      v_winner_side := p_walkover_winner_side;
    ELSIF COALESCE(p_score_a, 0) > COALESCE(p_score_b, 0) THEN
      v_winner_side := 'a';
    ELSIF COALESCE(p_score_b, 0) > COALESCE(p_score_a, 0) THEN
      v_winner_side := 'b';
    ELSE
      RAISE EXCEPTION 'WALKOVER_WINNER_REQUIRED';
    END IF;
    v_eff_score_a := CASE WHEN v_winner_side = 'a' THEN GREATEST(COALESCE(p_score_a, 0), v_target_score) ELSE LEAST(GREATEST(COALESCE(p_score_a, 0), 0), v_target_score - 1) END;
    v_eff_score_b := CASE WHEN v_winner_side = 'b' THEN GREATEST(COALESCE(p_score_b, 0), v_target_score) ELSE LEAST(GREATEST(COALESCE(p_score_b, 0), 0), v_target_score - 1) END;
  ELSE
    v_eff_score_a := COALESCE(p_score_a, -1);
    v_eff_score_b := COALESCE(p_score_b, -1);
    IF v_eff_score_a < 0 OR v_eff_score_b < 0 OR v_eff_score_a = v_eff_score_b THEN
      RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Điểm số không hợp lệ';
    END IF;

    v_hi := GREATEST(v_eff_score_a, v_eff_score_b);
    v_lo := LEAST(v_eff_score_a, v_eff_score_b);

    IF NOT v_win_by_two THEN
      IF v_hi <> v_target_score OR v_lo >= v_target_score THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Luật chạm % yêu cầu điểm thắng đúng bằng %', v_target_score, v_target_score;
      END IF;
    ELSE
      IF v_hi < v_target_score OR (v_hi - v_lo) < 2 THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Cần chạm % và cách 2 điểm', v_target_score;
      END IF;
      IF v_hi > v_target_score AND (v_hi - v_lo) <> 2 THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Điểm kéo dài chỉ được chênh đúng 2 điểm';
      END IF;
    END IF;

    v_winner_side := CASE WHEN v_eff_score_a > v_eff_score_b THEN 'a' ELSE 'b' END;
  END IF;

  v_new_version := COALESCE(v_sub.version, 1) + 1;

  UPDATE public.team_sub_matches
  SET score_a = v_eff_score_a,
      score_b = v_eff_score_b,
      winner_side = v_winner_side,
      status = CASE WHEN COALESCE(p_is_walkover, false) THEN 'walkover' ELSE 'confirmed' END,
      live_state = COALESCE(p_live_state, live_state),
      version = v_new_version,
      confirmed_by = auth.uid(),
      confirmed_at = now(),
      updated_at = now()
  WHERE id = p_sub_match_id;

  -- Aggregate Part 1 (31 matches) + Part 2 (TEAM_BATTLE_75 = +5 bonus points)
  SELECT
    COUNT(*) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11'))::int,
    COUNT(*) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') AND status IN ('confirmed', 'walkover'))::int,
    COUNT(*) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') AND status IN ('confirmed', 'walkover') AND winner_side = 'a')::int,
    COUNT(*) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') AND status IN ('confirmed', 'walkover') AND winner_side = 'b')::int,
    COALESCE(SUM(score_a - score_b) FILTER (WHERE sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11') AND status IN ('confirmed', 'walkover')), 0)::int
  INTO v_p1_total, v_p1_done, v_p1_wins_a, v_p1_wins_b, v_p1_diff_a
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id;

  SELECT * INTO v_tb
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id
    AND sub_code = 'TEAM_BATTLE_75'
  LIMIT 1;

  v_tb_done := FOUND AND v_tb.status IN ('confirmed', 'walkover');
  IF v_tb_done THEN
    v_tb_bonus_a := CASE WHEN v_tb.winner_side = 'a' THEN v_bonus_pts ELSE 0 END;
    v_tb_bonus_b := CASE WHEN v_tb.winner_side = 'b' THEN v_bonus_pts ELSE 0 END;
  END IF;

  SELECT * INTO v_extra
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id
    AND sub_code = 'EXTRA_RALLY_11'
  LIMIT 1;
  v_has_extra := FOUND;

  v_total_a := v_p1_wins_a + v_tb_bonus_a;
  v_total_b := v_p1_wins_b + v_tb_bonus_b;
  v_all_done := (v_p1_total > 0 AND v_p1_done >= v_p1_total AND v_tb_done);

  IF v_all_done THEN
    IF v_total_a > v_total_b THEN
      v_parent_done := true;
      v_parent_winner_id := v_parent.team1_id;
      v_parent_loser_id := v_parent.team2_id;
      v_resolution_note := format('Thắng chung cuộc %s–%s điểm (Đôi/Đơn %s–%s, Team Battle +%sđ)', v_total_a, v_total_b, v_p1_wins_a, v_p1_wins_b, v_tb_bonus_a);
    ELSIF v_total_b > v_total_a THEN
      v_parent_done := true;
      v_parent_winner_id := v_parent.team2_id;
      v_parent_loser_id := v_parent.team1_id;
      v_resolution_note := format('Thắng chung cuộc %s–%s điểm (Đôi/Đơn %s–%s, Team Battle +%sđ)', v_total_b, v_total_a, v_p1_wins_b, v_p1_wins_a, v_tb_bonus_b);
    ELSE
      -- 18–18 tiebreak
      IF v_has_extra AND v_extra.status IN ('confirmed', 'walkover') THEN
        v_parent_done := true;
        v_parent_winner_id := CASE WHEN v_extra.winner_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
        v_parent_loser_id := CASE WHEN v_extra.winner_side = 'a' THEN v_parent.team2_id ELSE v_parent.team1_id END;
        v_resolution_note := format('Hòa %s–%s: Thắng Rally phụ chạm 11 (%s–%s)', v_total_a, v_total_b, v_extra.score_a, v_extra.score_b);
      ELSIF v_tiebreak_mode = 'extra_rally_11' THEN
        IF NOT v_has_extra THEN
          INSERT INTO public.team_sub_matches (
            parent_match_id, event_id, tournament_id, club_id, slot_order,
            sub_code, sub_label, category_type, is_tiebreaker,
            team_a_player_ids, team_b_player_ids, status
          )
          VALUES (
            v_parent.id, v_sub.event_id, v_sub.tournament_id, v_cat.club_id, 33,
            'EXTRA_RALLY_11', '⚡ Rally Phụ Chạm 11 (Phân Định 18–18)', 'team_battle_rally', true,
            '{}'::uuid[], '{}'::uuid[], 'scheduled'
          );
        END IF;
        v_parent_done := false;
        v_resolution_note := format('Hòa %s–%s: Cần đánh trận Rally phụ chạm 11', v_total_a, v_total_b);
      ELSE
        IF v_p1_diff_a > 0 THEN
          v_parent_done := true;
          v_parent_winner_id := v_parent.team1_id;
          v_parent_loser_id := v_parent.team2_id;
          v_resolution_note := format('Hòa %s–%s: Phân định bằng hiệu số điểm Phần 1 (+%s)', v_total_a, v_total_b, v_p1_diff_a);
        ELSIF v_p1_diff_a < 0 THEN
          v_parent_done := true;
          v_parent_winner_id := v_parent.team2_id;
          v_parent_loser_id := v_parent.team1_id;
          v_resolution_note := format('Hòa %s–%s: Phân định bằng hiệu số điểm Phần 1 (%s)', v_total_a, v_total_b, v_p1_diff_a);
        ELSE
          v_parent_done := true;
          v_resolution_note := format('Hòa %s–%s và bằng hiệu số Phần 1', v_total_a, v_total_b);
        END IF;
      END IF;
    END IF;
  END IF;

  UPDATE public.matches
  SET standings_points_a = v_total_a,
      standings_points_b = v_total_b,
      winner_id = v_parent_winner_id,
      loser_id = v_parent_loser_id,
      status = CASE WHEN v_parent_done THEN 'completed'::public.match_status ELSE 'in_progress'::public.match_status END,
      completed_at = CASE WHEN v_parent_done THEN COALESCE(completed_at, now()) ELSE NULL END,
      resolution_note = v_resolution_note,
      lineup_state = COALESCE(lineup_state, '{}'::jsonb) || jsonb_build_object(
        'format', 'club_vs_club_battle',
        'part1_done', v_p1_done,
        'part1_total', v_p1_total,
        'part1_wins_a', v_p1_wins_a,
        'part1_wins_b', v_p1_wins_b,
        'part1_diff_a', v_p1_diff_a,
        'part2_done', v_tb_done,
        'part2_bonus_a', v_tb_bonus_a,
        'part2_bonus_b', v_tb_bonus_b,
        'total_points_a', v_total_a,
        'total_points_b', v_total_b
      )
  WHERE id = v_parent.id;

  IF auth.uid() IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_cat.club_id,
      v_sub.tournament_id,
      auth.uid(),
      'submit_club_battle_score',
      'match',
      v_parent.id,
      jsonb_build_object(
        'sub_match_id', p_sub_match_id,
        'sub_code', v_sub.sub_code,
        'score_a', v_eff_score_a,
        'score_b', v_eff_score_b,
        'total_points_a', v_total_a,
        'total_points_b', v_total_b,
        'reason', v_clean_reason
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'sub_match_id', p_sub_match_id,
    'new_version', v_new_version,
    'winner_side', v_winner_side,
    'team_score_a', v_total_a,
    'team_score_b', v_total_b,
    'part1_wins_a', v_p1_wins_a,
    'part1_wins_b', v_p1_wins_b,
    'part2_bonus_a', v_tb_bonus_a,
    'part2_bonus_b', v_tb_bonus_b,
    'parent_completed', v_parent_done,
    'parent_winner_id', v_parent_winner_id,
    'resolution_note', v_resolution_note
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_club_battle_score(UUID, INTEGER, INTEGER, INTEGER, JSONB, BOOLEAN, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_club_battle_score(UUID, INTEGER, INTEGER, INTEGER, JSONB, BOOLEAN, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Delegate submit_team_sub_match_score automatically for club_vs_club_battle
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_src TEXT;
  v_needle TEXT := 'v_cfg := COALESCE(v_cat.team_battle_config, ''{}''::jsonb);';
  v_injection TEXT := $inj$v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  IF COALESCE(v_cfg ->> 'format_preset', '') = 'club_vs_club_battle' THEN
    RETURN public.submit_club_battle_score(
      p_sub_match_id,
      p_score_a,
      p_score_b,
      p_expected_version,
      p_live_state,
      p_is_walkover,
      p_reason,
      p_referee_token,
      p_referee_pin,
      p_walkover_winner_side
    );
  END IF;$inj$;
BEGIN
  SELECT pg_get_functiondef('public.submit_team_sub_match_score(uuid,integer,integer,integer,jsonb,boolean,text,text,text,text)'::regprocedure)
  INTO v_src;

  IF v_src IS NOT NULL AND position('submit_club_battle_score' IN v_src) = 0 THEN
    v_src := replace(v_src, v_needle, v_injection);
    EXECUTE v_src;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
