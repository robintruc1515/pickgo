-- ============================================================================
-- Migration 126: MLB / MLP Pro Team Format
-- - Roster: Pro 4-6 players (2-3 Male, 2-3 Female) or Standard 4 (2M, 2F)
-- - 4 Doubles Sub-Matches (WD, MD, XD1, XD2) + 2-2 DREAMBREAKER™ (1v1 Rally 21)
-- - 3-2-1-0 Standings System + Tactically Locked Lineups + Dreambreaker Order
-- 100% Additive-Only — Preserves all existing round_robin / knockout / rr_to_ko,
--   team_battle_4 (5H Dawn Cup), water_matches, and scar_matches without change.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Additive Schema Extensions
-- ---------------------------------------------------------------------------
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS team_battle_config JSONB DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS ranking_rules JSONB DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_categories_team_size'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT chk_categories_team_size
      CHECK (team_size BETWEEN 1 AND 8);
  END IF;
END $$;

ALTER TABLE public.team_roster
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_team_roster_role'
  ) THEN
    ALTER TABLE public.team_roster
      ADD CONSTRAINT chk_team_roster_role
      CHECK (role IN ('captain', 'member', 'substitute'));
  END IF;
END $$;

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS lineup_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS standings_points_a SMALLINT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS standings_points_b SMALLINT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS resolved_by_dreambreaker BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS resolution_note TEXT DEFAULT NULL;

-- ---------------------------------------------------------------------------
-- 2. Internal Helper: Balanced 2M + 2F Fallback Order for Dreambreaker
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._build_default_mlb_dreambreaker_order(
  p_team_id UUID
)
RETURNS UUID[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_males UUID[];
  v_females UUID[];
  v_out UUID[] := '{}'::uuid[];
BEGIN
  IF p_team_id IS NULL THEN
    RETURN v_out;
  END IF;

  SELECT
    COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'male' AND tr.player_id IS NOT NULL), '{}'::uuid[]),
    COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'female' AND tr.player_id IS NOT NULL), '{}'::uuid[])
  INTO v_males, v_females
  FROM public.team_roster tr
  WHERE tr.team_id = p_team_id
    AND tr.is_active = true;

  IF COALESCE(array_length(v_males, 1), 0) >= 1 THEN
    v_out := array_append(v_out, v_males[1]);
  END IF;
  IF COALESCE(array_length(v_females, 1), 0) >= 1 THEN
    v_out := array_append(v_out, v_females[1]);
  END IF;
  IF COALESCE(array_length(v_males, 1), 0) >= 2 THEN
    v_out := array_append(v_out, v_males[2]);
  END IF;
  IF COALESCE(array_length(v_females, 1), 0) >= 2 THEN
    v_out := array_append(v_out, v_females[2]);
  END IF;

  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public._build_default_mlb_dreambreaker_order(UUID) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Upgrade register_team_battle_squad & Add register_mlb_team_squad Wrapper
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_team_battle_squad(
  p_event_id           UUID,
  p_team_name          TEXT,
  p_dress_code_note    TEXT DEFAULT NULL,
  p_captain_player_id  UUID DEFAULT NULL,
  p_members            JSONB DEFAULT '[]'::jsonb,
  p_payment_proof_path TEXT DEFAULT NULL,
  p_captain_phone      TEXT DEFAULT NULL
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
  v_is_mlb BOOLEAN := false;
  v_min_roster INTEGER;
  v_max_roster INTEGER;
  v_min_male INTEGER;
  v_max_male INTEGER;
  v_min_female INTEGER;
  v_max_female INTEGER;
  v_roster_len INTEGER;
  v_max_teams INTEGER;
  v_fee_per_team INTEGER;
  v_active_team_count INTEGER;
  v_clean_team_name TEXT := BTRIM(COALESCE(p_team_name, ''));
  v_norm_team_name TEXT;
  v_clean_dress_note TEXT := NULLIF(BTRIM(COALESCE(p_dress_code_note, '')), '');
  v_clean_phone TEXT := NULLIF(BTRIM(COALESCE(p_captain_phone, '')), '');
  v_is_btc BOOLEAN := false;
  v_reg_status public.registration_status;
  v_member JSONB;
  v_idx INTEGER := 0;
  v_m_name TEXT;
  v_m_gender TEXT;
  v_m_player_id UUID;
  v_m_profile_id UUID;
  v_m_role TEXT;
  v_male_count INTEGER := 0;
  v_female_count INTEGER := 0;
  v_seen_player_ids UUID[] := '{}'::uuid[];
  v_seen_profile_ids UUID[] := '{}'::uuid[];
  v_seen_norm_names TEXT[] := '{}'::text[];
  v_resolved_members JSONB := '[]'::jsonb;
  v_captain_assigned BOOLEAN := false;
  v_captain_resolved_pid UUID := NULL;
  v_captain_resolved_uid UUID := NULL;
  v_captain_name TEXT := NULL;
  v_captain_gender public.gender_type := NULL;
  v_team_id UUID;
  v_roster_id UUID;
  v_reg_id UUID;
  v_token TEXT;
  v_link_id UUID;
  v_claim_links JSONB := '[]'::jsonb;
  v_link_creator UUID;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_event_id::text));

  SELECT
    c.id,
    c.tournament_id,
    c.team_size,
    c.team_battle_config,
    t.club_id,
    t.status AS tournament_status,
    t.created_by AS tournament_creator,
    t.payment_fee_amount
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT COALESCE((v_cat.team_battle_config ->> 'enabled')::boolean, false) THEN
    RAISE EXCEPTION 'NOT_TEAM_BATTLE_EVENT';
  END IF;

  v_is_btc := v_uid IS NOT NULL AND (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  );

  IF v_cat.tournament_status <> 'registration' AND NOT v_is_btc THEN
    RAISE EXCEPTION 'TOURNAMENT_REGISTRATION_CLOSED';
  END IF;

  v_cfg := COALESCE(v_cat.team_battle_config, '{}'::jsonb);
  v_is_mlb := COALESCE(v_cfg ->> 'format_preset', '') = 'mlb_mlp';
  v_max_teams := GREATEST(2, COALESCE((v_cfg ->> 'max_teams')::int, CASE WHEN v_is_mlb THEN 16 ELSE 12 END));

  IF v_is_mlb THEN
    v_min_roster := GREATEST(4, COALESCE((v_cfg ->> 'min_roster_size')::int, 4));
    v_max_roster := GREATEST(
      v_min_roster,
      COALESCE(
        (v_cfg ->> 'max_roster_size')::int,
        CASE WHEN (v_cfg ->> 'roster_mode') = 'standard_4' THEN 4 ELSE 6 END
      )
    );
    v_min_male := COALESCE((v_cfg ->> 'min_male')::int, 2);
    v_max_male := GREATEST(
      v_min_male,
      COALESCE((v_cfg ->> 'max_male')::int, CASE WHEN v_max_roster <= 4 THEN 2 ELSE 3 END)
    );
    v_min_female := COALESCE((v_cfg ->> 'min_female')::int, 2);
    v_max_female := GREATEST(
      v_min_female,
      COALESCE((v_cfg ->> 'max_female')::int, CASE WHEN v_max_roster <= 4 THEN 2 ELSE 3 END)
    );
    v_fee_per_team := COALESCE(
      (v_cfg ->> 'fee_per_team')::int,
      COALESCE((v_cfg ->> 'fee_per_player')::int, v_cat.payment_fee_amount, 250000) * v_min_roster
    );
  ELSE
    v_min_roster := GREATEST(2, COALESCE((v_cfg ->> 'roster_size')::int, v_cat.team_size, 4));
    v_max_roster := v_min_roster;
    v_min_male := COALESCE((v_cfg ->> 'required_male')::int, 2);
    v_max_male := v_min_male;
    v_min_female := COALESCE((v_cfg ->> 'required_female')::int, 2);
    v_max_female := v_min_female;
    v_fee_per_team := COALESCE(
      (v_cfg ->> 'fee_per_team')::int,
      v_cat.payment_fee_amount,
      COALESCE((v_cfg ->> 'fee_per_player')::int, 200000) * v_min_roster
    );
  END IF;

  IF char_length(v_clean_team_name) < 2 THEN
    RAISE EXCEPTION 'TEAM_NAME_REQUIRED';
  END IF;
  v_norm_team_name := LOWER(REGEXP_REPLACE(v_clean_team_name, '\s+', ' ', 'g'));

  SELECT COUNT(*)::int
  INTO v_active_team_count
  FROM public.teams t
  WHERE t.category_id = p_event_id
    AND t.withdrawn = false;

  IF v_active_team_count >= v_max_teams THEN
    RAISE EXCEPTION 'MAX_TEAMS_REACHED:%', v_max_teams;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.teams t
    WHERE t.category_id = p_event_id
      AND t.withdrawn = false
      AND LOWER(REGEXP_REPLACE(BTRIM(t.name), '\s+', ' ', 'g')) = v_norm_team_name
  ) THEN
    RAISE EXCEPTION 'TEAM_NAME_TAKEN:%', v_clean_team_name;
  END IF;

  IF jsonb_typeof(p_members) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_ROSTER_SIZE:%', v_min_roster;
  END IF;

  v_roster_len := jsonb_array_length(p_members);
  IF v_roster_len < v_min_roster OR v_roster_len > v_max_roster THEN
    RAISE EXCEPTION 'INVALID_ROSTER_SIZE:%_%', v_min_roster, v_max_roster;
  END IF;

  FOR v_member IN SELECT * FROM jsonb_array_elements(p_members)
  LOOP
    v_idx := v_idx + 1;
    v_m_player_id := NULLIF(BTRIM(COALESCE(v_member ->> 'player_id', '')), '')::uuid;
    v_m_profile_id := NULLIF(BTRIM(COALESCE(v_member ->> 'profile_id', '')), '')::uuid;
    v_m_name := BTRIM(COALESCE(v_member ->> 'name', v_member ->> 'display_name', ''));
    v_m_gender := LOWER(BTRIM(COALESCE(v_member ->> 'gender', '')));
    v_m_role := LOWER(BTRIM(COALESCE(v_member ->> 'role', '')));

    IF v_m_player_id IS NOT NULL THEN
      SELECT
        p.id,
        p.profile_id,
        COALESCE(NULLIF(v_m_name, ''), p.name),
        COALESCE(NULLIF(v_m_gender, ''), p.gender::text)
      INTO v_m_player_id, v_m_profile_id, v_m_name, v_m_gender
      FROM public.players p
      WHERE p.id = v_m_player_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'PLAYER_NOT_FOUND';
      END IF;
    ELSIF v_m_profile_id IS NOT NULL THEN
      IF v_cat.club_id IS NOT NULL THEN
        SELECT p.id, COALESCE(NULLIF(v_m_gender, ''), p.gender::text)
        INTO v_m_player_id, v_m_gender
        FROM public.players p
        WHERE p.club_id = v_cat.club_id
          AND p.profile_id = v_m_profile_id
        ORDER BY p.created_at ASC
        LIMIT 1;
      END IF;
    ELSIF v_idx = 1
      AND v_uid IS NOT NULL
      AND NOT v_is_btc
      AND EXISTS (
        SELECT 1
        FROM public.profiles pr
        WHERE pr.id = v_uid
          AND public.normalize_vn_name_match(
            COALESCE(NULLIF(pr.display_name, ''), NULLIF(pr.full_name, ''), pr.name, '')
          ) = public.normalize_vn_name_match(v_m_name)
      )
    THEN
      v_m_profile_id := v_uid;
      IF v_cat.club_id IS NOT NULL THEN
        SELECT p.id, COALESCE(NULLIF(v_m_gender, ''), p.gender::text)
        INTO v_m_player_id, v_m_gender
        FROM public.players p
        WHERE p.club_id = v_cat.club_id
          AND p.profile_id = v_uid
        ORDER BY p.created_at ASC
        LIMIT 1;
      END IF;
    END IF;

    IF char_length(COALESCE(v_m_name, '')) < 2 THEN
      RAISE EXCEPTION 'MEMBER_NAME_REQUIRED:%', v_idx;
    END IF;

    IF v_m_gender NOT IN ('male', 'female') THEN
      RAISE EXCEPTION 'INVALID_MEMBER_GENDER:%', v_m_name;
    END IF;

    IF v_m_gender = 'male' THEN
      v_male_count := v_male_count + 1;
    ELSE
      v_female_count := v_female_count + 1;
    END IF;

    IF v_m_player_id IS NOT NULL THEN
      UPDATE public.players
      SET gender = v_m_gender::public.gender_type, updated_at = now()
      WHERE id = v_m_player_id AND gender IS NULL;
    END IF;
    IF v_idx = 1 AND v_uid IS NOT NULL THEN
      UPDATE public.profiles
      SET gender = v_m_gender::public.gender_type
      WHERE id = v_uid AND gender IS NULL;
    END IF;

    IF v_m_player_id IS NOT NULL THEN
      IF v_m_player_id = ANY(v_seen_player_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_SQUAD:%', v_m_name;
      END IF;
      v_seen_player_ids := array_append(v_seen_player_ids, v_m_player_id);
    END IF;

    IF v_m_profile_id IS NOT NULL THEN
      IF v_m_profile_id = ANY(v_seen_profile_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_SQUAD:%', v_m_name;
      END IF;
      v_seen_profile_ids := array_append(v_seen_profile_ids, v_m_profile_id);
    END IF;

    IF v_m_player_id IS NULL AND v_m_profile_id IS NULL THEN
      IF public.normalize_vn_name_match(v_m_name) = ANY(v_seen_norm_names) THEN
        RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_SQUAD:%', v_m_name;
      END IF;
      v_seen_norm_names := array_append(v_seen_norm_names, public.normalize_vn_name_match(v_m_name));
    END IF;

    IF v_m_player_id IS NOT NULL AND EXISTS (
      SELECT 1
      FROM public.team_roster tr
      JOIN public.teams t ON t.id = tr.team_id
      WHERE t.category_id = p_event_id
        AND t.withdrawn = false
        AND tr.is_active = true
        AND tr.player_id = v_m_player_id
    ) THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_IN_EVENT:%', v_m_name;
    END IF;

    IF v_m_profile_id IS NOT NULL AND EXISTS (
      SELECT 1
      FROM public.team_roster tr
      JOIN public.teams t ON t.id = tr.team_id
      WHERE t.category_id = p_event_id
        AND t.withdrawn = false
        AND tr.is_active = true
        AND tr.profile_id = v_m_profile_id
    ) THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_IN_EVENT:%', v_m_name;
    END IF;

    IF NOT v_captain_assigned AND (
      (p_captain_player_id IS NOT NULL AND v_m_player_id = p_captain_player_id)
      OR v_m_role = 'captain'
      OR v_idx = 1
    ) THEN
      v_m_role := 'captain';
      v_captain_assigned := true;
    ELSIF v_m_role = 'substitute' THEN
      v_m_role := 'substitute';
    ELSE
      v_m_role := 'member';
    END IF;

    v_resolved_members := v_resolved_members || jsonb_build_array(
      jsonb_build_object(
        'slot', v_idx,
        'player_id', v_m_player_id,
        'profile_id', v_m_profile_id,
        'name', v_m_name,
        'gender', v_m_gender,
        'role', v_m_role
      )
    );
  END LOOP;

  IF v_male_count < v_min_male OR v_male_count > v_max_male
     OR v_female_count < v_min_female OR v_female_count > v_max_female THEN
    RAISE EXCEPTION 'INVALID_GENDER_COMPOSITION:%M_%F_EXPECTED_%_TO_%M_%_TO_%F',
      v_male_count, v_female_count, v_min_male, v_max_male, v_min_female, v_max_female;
  END IF;

  INSERT INTO public.teams (
    tournament_id,
    category_id,
    name,
    dress_code_note,
    is_fixed_pair
  )
  VALUES (
    v_cat.tournament_id,
    p_event_id,
    v_clean_team_name,
    v_clean_dress_note,
    true
  )
  RETURNING id INTO v_team_id;

  v_link_creator := COALESCE(v_uid, v_cat.tournament_creator);

  FOR v_member IN SELECT * FROM jsonb_array_elements(v_resolved_members)
  LOOP
    v_idx := (v_member ->> 'slot')::int;
    v_m_player_id := NULLIF(v_member ->> 'player_id', '')::uuid;
    v_m_profile_id := NULLIF(v_member ->> 'profile_id', '')::uuid;
    v_m_name := v_member ->> 'name';
    v_m_gender := v_member ->> 'gender';
    v_m_role := COALESCE(v_member ->> 'role', 'member');

    IF v_m_role NOT IN ('captain', 'member', 'substitute') THEN
      v_m_role := 'member';
    END IF;

    IF v_m_player_id IS NULL THEN
      INSERT INTO public.players (
        club_id,
        profile_id,
        name,
        gender
      )
      VALUES (
        v_cat.club_id,
        v_m_profile_id,
        v_m_name,
        v_m_gender::public.gender_type
      )
      RETURNING id INTO v_m_player_id;
    END IF;

    IF v_m_role = 'captain' THEN
      v_captain_resolved_pid := v_m_player_id;
      v_captain_resolved_uid := v_m_profile_id;
      v_captain_name := v_m_name;
      v_captain_gender := v_m_gender::public.gender_type;
    END IF;

    INSERT INTO public.team_roster (
      team_id,
      player_id,
      profile_id,
      player_name,
      gender,
      role,
      is_active
    )
    VALUES (
      v_team_id,
      v_m_player_id,
      v_m_profile_id,
      v_m_name,
      v_m_gender::public.gender_type,
      v_m_role,
      true
    )
    RETURNING id INTO v_roster_id;

    IF v_m_profile_id IS NOT NULL THEN
      INSERT INTO public.team_players (team_id, player_id)
      VALUES (v_team_id, v_m_profile_id)
      ON CONFLICT DO NOTHING;
    ELSE
      v_token := encode(gen_random_bytes(18), 'hex');
      INSERT INTO public.tournament_player_claim_links (
        tournament_id,
        category_id,
        team_id,
        roster_id,
        player_id,
        player_name,
        token,
        created_by,
        expires_at
      )
      VALUES (
        v_cat.tournament_id,
        p_event_id,
        v_team_id,
        v_roster_id,
        v_m_player_id,
        v_m_name,
        v_token,
        v_link_creator,
        now() + interval '14 days'
      )
      RETURNING id INTO v_link_id;

      v_claim_links := v_claim_links || jsonb_build_array(
        jsonb_build_object(
          'link_id', v_link_id,
          'roster_id', v_roster_id,
          'player_id', v_m_player_id,
          'player_name', v_m_name,
          'gender', v_m_gender,
          'role', v_m_role,
          'token', v_token
        )
      );
    END IF;
  END LOOP;

  UPDATE public.teams
  SET captain_player_id = v_captain_resolved_pid
  WHERE id = v_team_id;

  v_reg_status := CASE WHEN v_is_btc THEN 'approved'::public.registration_status ELSE 'pending'::public.registration_status END;

  INSERT INTO public.registrations (
    tournament_id,
    category_id,
    user_id,
    player_id,
    player_name,
    phone,
    gender,
    pair_mode,
    fee_payment_scope,
    team_id,
    bill_image_url,
    notes,
    squad_payload,
    status
  )
  VALUES (
    v_cat.tournament_id,
    p_event_id,
    COALESCE(v_captain_resolved_uid, v_uid),
    v_captain_resolved_pid,
    COALESCE(v_captain_name, v_clean_team_name),
    v_clean_phone,
    v_captain_gender,
    'pair',
    'team_combined',
    v_team_id,
    NULLIF(BTRIM(COALESCE(p_payment_proof_path, '')), ''),
    v_clean_dress_note,
    jsonb_build_object(
      'format_preset', CASE WHEN v_is_mlb THEN 'mlb_mlp' ELSE 'team_battle_4' END,
      'team_name', v_clean_team_name,
      'dress_code_note', v_clean_dress_note,
      'fee_amount', v_fee_per_team,
      'roster_size', v_roster_len,
      'members', v_resolved_members
    ),
    v_reg_status
  )
  RETURNING id INTO v_reg_id;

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
    CASE WHEN v_is_mlb THEN 'register_mlb_team_squad' ELSE 'register_team_battle_squad' END,
    'team',
    v_team_id,
    jsonb_build_object(
      'registration_id', v_reg_id,
      'event_id', p_event_id,
      'team_name', v_clean_team_name,
      'roster_size', v_roster_len,
      'fee_amount', v_fee_per_team,
      'claim_links_count', jsonb_array_length(v_claim_links)
    )
  );

  RETURN jsonb_build_object(
    'registration_id', v_reg_id,
    'team_id', v_team_id,
    'team_name', v_clean_team_name,
    'status', v_reg_status::text,
    'fee_amount', v_fee_per_team,
    'claim_links', v_claim_links
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.register_mlb_team_squad(
  p_event_id           UUID,
  p_team_name          TEXT,
  p_dress_code_note    TEXT DEFAULT NULL,
  p_captain_player_id  UUID DEFAULT NULL,
  p_members            JSONB DEFAULT '[]'::jsonb,
  p_payment_proof_path TEXT DEFAULT NULL,
  p_captain_phone      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  RETURN public.register_team_battle_squad(
    p_event_id,
    p_team_name,
    p_dress_code_note,
    p_captain_player_id,
    p_members,
    p_payment_proof_path,
    p_captain_phone
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_mlb_team_squad(UUID, TEXT, TEXT, UUID, JSONB, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_mlb_team_squad(UUID, TEXT, TEXT, UUID, JSONB, TEXT, TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Upgrade _spawn_team_battle_sub_matches_internal & Add spawn_mlb_sub_matches
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._spawn_team_battle_sub_matches_internal(
  p_parent_match_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent RECORD;
  v_cat RECORD;
  v_cfg JSONB;
  v_is_mlb BOOLEAN := false;
  v_is_group BOOLEAN;
  v_slots JSONB;
  v_slot JSONB;
  v_slot_order SMALLINT;
  v_sub_code TEXT;
  v_sub_label TEXT;
  v_cat_type TEXT;
  v_team_a_males UUID[] := '{}'::uuid[];
  v_team_a_females UUID[] := '{}'::uuid[];
  v_team_b_males UUID[] := '{}'::uuid[];
  v_team_b_females UUID[] := '{}'::uuid[];
  v_a_ids UUID[];
  v_b_ids UUID[];
  v_lineup_a JSONB;
  v_lineup_b JSONB;
  v_spawned INTEGER := 0;
BEGIN
  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = p_parent_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_parent.category_id;

  IF NOT FOUND OR NOT COALESCE((v_cat.team_battle_config ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('spawned', 0, 'reason', 'NOT_TEAM_BATTLE');
  END IF;

  IF COALESCE((v_parent.bracket_meta ->> 'is_bye')::boolean, false) = true THEN
    RETURN jsonb_build_object('spawned', 0, 'reason', 'BYE_MATCH');
  END IF;

  IF COALESCE((v_parent.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = true THEN
    INSERT INTO public.team_sub_matches (
      parent_match_id, event_id, tournament_id, club_id,
      slot_order, sub_code, sub_label, category_type, is_tiebreaker,
      court_id, status
    )
    VALUES (
      v_parent.id, v_cat.id, v_parent.tournament_id, v_cat.club_id,
      1, 'FINAL_BATTLE', '💥 FINAL BATTLE PHÂN HẠNG BẢNG (Chạm 11)', 'dreambreaker', true,
      v_parent.court_id, 'scheduled'
    )
    ON CONFLICT (parent_match_id, slot_order) DO NOTHING;

    RETURN jsonb_build_object('spawned', 1, 'stage_type', 'group_tiebreaker');
  END IF;

  v_cfg := COALESCE(v_cat.team_battle_config, '{}'::jsonb);
  v_is_mlb := COALESCE(v_cfg ->> 'format_preset', '') = 'mlb_mlp';
  v_is_group := (v_parent.group_id IS NOT NULL);

  IF v_is_mlb THEN
    v_slots := COALESCE(
      v_cfg -> 'sub_matches',
      '[
        {"slot": 1, "code": "WD", "label": "Đôi nữ", "category": "womens_doubles"},
        {"slot": 2, "code": "MD", "label": "Đôi nam", "category": "mens_doubles"},
        {"slot": 3, "code": "XD1", "label": "Đôi nam nữ 1", "category": "mixed_doubles"},
        {"slot": 4, "code": "XD2", "label": "Đôi nam nữ 2", "category": "mixed_doubles"}
      ]'::jsonb
    );
  ELSIF v_is_group THEN
    v_slots := COALESCE(
      v_cfg -> 'group_sub_matches',
      '[
        {"slot": 1, "code": "MD", "label": "Đôi nam", "category": "mens_doubles", "points": 1},
        {"slot": 2, "code": "WD", "label": "Đôi nữ", "category": "womens_doubles", "points": 1},
        {"slot": 3, "code": "XD", "label": "Đôi nam nữ", "category": "mixed_doubles", "points": 1}
      ]'::jsonb
    );
  ELSE
    v_slots := COALESCE(
      v_cfg -> 'knockout_sub_matches',
      '[
        {"slot": 1, "code": "MD", "label": "Đôi nam", "category": "mens_doubles", "points": 1},
        {"slot": 2, "code": "WD", "label": "Đôi nữ", "category": "womens_doubles", "points": 1},
        {"slot": 3, "code": "XD1", "label": "Đôi nam nữ 1", "category": "mixed_doubles", "points": 1},
        {"slot": 4, "code": "XD2", "label": "Đôi nam nữ 2", "category": "mixed_doubles", "points": 1}
      ]'::jsonb
    );
  END IF;

  IF v_parent.team1_id IS NOT NULL THEN
    SELECT
      COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'male' AND tr.player_id IS NOT NULL), '{}'::uuid[]),
      COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'female' AND tr.player_id IS NOT NULL), '{}'::uuid[])
    INTO v_team_a_males, v_team_a_females
    FROM public.team_roster tr
    WHERE tr.team_id = v_parent.team1_id
      AND tr.is_active = true;
  END IF;

  IF v_parent.team2_id IS NOT NULL THEN
    SELECT
      COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'male' AND tr.player_id IS NOT NULL), '{}'::uuid[]),
      COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'female' AND tr.player_id IS NOT NULL), '{}'::uuid[])
    INTO v_team_b_males, v_team_b_females
    FROM public.team_roster tr
    WHERE tr.team_id = v_parent.team2_id
      AND tr.is_active = true;
  END IF;

  v_lineup_a := COALESCE(v_parent.lineup_state -> 'side_a', '{}'::jsonb);
  v_lineup_b := COALESCE(v_parent.lineup_state -> 'side_b', '{}'::jsonb);

  FOR v_slot IN SELECT * FROM jsonb_array_elements(v_slots)
  LOOP
    v_slot_order := COALESCE((v_slot ->> 'slot')::smallint, (v_spawned + 1)::smallint);
    v_sub_code := COALESCE(v_slot ->> 'code', 'SUB' || v_slot_order::text);
    v_sub_label := COALESCE(v_slot ->> 'label', v_sub_code);
    v_cat_type := COALESCE(v_slot ->> 'category', 'mixed_doubles');

    IF v_is_mlb THEN
      v_a_ids := '{}'::uuid[];
      v_b_ids := '{}'::uuid[];

      IF v_sub_code = 'WD' THEN
        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_a_ids
        FROM jsonb_array_elements_text(COALESCE(v_lineup_a -> 'wd_player_ids', '[]'::jsonb)) elem;
        IF COALESCE(array_length(v_a_ids, 1), 0) <> 2 AND COALESCE(array_length(v_team_a_females, 1), 0) = 2 THEN
          v_a_ids := v_team_a_females[1:2];
        ELSIF COALESCE(array_length(v_a_ids, 1), 0) <> 2 THEN
          v_a_ids := '{}'::uuid[];
        END IF;

        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_b_ids
        FROM jsonb_array_elements_text(COALESCE(v_lineup_b -> 'wd_player_ids', '[]'::jsonb)) elem;
        IF COALESCE(array_length(v_b_ids, 1), 0) <> 2 AND COALESCE(array_length(v_team_b_females, 1), 0) = 2 THEN
          v_b_ids := v_team_b_females[1:2];
        ELSIF COALESCE(array_length(v_b_ids, 1), 0) <> 2 THEN
          v_b_ids := '{}'::uuid[];
        END IF;

      ELSIF v_sub_code = 'MD' THEN
        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_a_ids
        FROM jsonb_array_elements_text(COALESCE(v_lineup_a -> 'md_player_ids', '[]'::jsonb)) elem;
        IF COALESCE(array_length(v_a_ids, 1), 0) <> 2 AND COALESCE(array_length(v_team_a_males, 1), 0) = 2 THEN
          v_a_ids := v_team_a_males[1:2];
        ELSIF COALESCE(array_length(v_a_ids, 1), 0) <> 2 THEN
          v_a_ids := '{}'::uuid[];
        END IF;

        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_b_ids
        FROM jsonb_array_elements_text(COALESCE(v_lineup_b -> 'md_player_ids', '[]'::jsonb)) elem;
        IF COALESCE(array_length(v_b_ids, 1), 0) <> 2 AND COALESCE(array_length(v_team_b_males, 1), 0) = 2 THEN
          v_b_ids := v_team_b_males[1:2];
        ELSIF COALESCE(array_length(v_b_ids, 1), 0) <> 2 THEN
          v_b_ids := '{}'::uuid[];
        END IF;

      ELSIF v_sub_code = 'XD1' THEN
        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_a_ids
        FROM jsonb_array_elements_text(COALESCE(v_lineup_a -> 'xd1_player_ids', '[]'::jsonb)) elem;
        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_b_ids
        FROM jsonb_array_elements_text(COALESCE(v_lineup_b -> 'xd1_player_ids', '[]'::jsonb)) elem;

      ELSIF v_sub_code = 'XD2' THEN
        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_a_ids
        FROM jsonb_array_elements_text(COALESCE(v_lineup_a -> 'xd2_player_ids', '[]'::jsonb)) elem;
        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_b_ids
        FROM jsonb_array_elements_text(COALESCE(v_lineup_b -> 'xd2_player_ids', '[]'::jsonb)) elem;
      END IF;
    ELSE
      IF v_cat_type = 'mens_doubles' THEN
        v_a_ids := v_team_a_males[1:2];
        v_b_ids := v_team_b_males[1:2];
      ELSIF v_cat_type = 'womens_doubles' THEN
        v_a_ids := v_team_a_females[1:2];
        v_b_ids := v_team_b_females[1:2];
      ELSE
        v_a_ids := '{}'::uuid[];
        v_b_ids := '{}'::uuid[];
      END IF;
    END IF;

    INSERT INTO public.team_sub_matches (
      parent_match_id,
      event_id,
      tournament_id,
      club_id,
      slot_order,
      sub_code,
      sub_label,
      category_type,
      is_tiebreaker,
      team_a_player_ids,
      team_b_player_ids
    )
    VALUES (
      v_parent.id,
      v_cat.id,
      v_parent.tournament_id,
      v_cat.club_id,
      v_slot_order,
      v_sub_code,
      v_sub_label,
      v_cat_type,
      false,
      COALESCE(v_a_ids, '{}'::uuid[]),
      COALESCE(v_b_ids, '{}'::uuid[])
    )
    ON CONFLICT (parent_match_id, slot_order)
    DO UPDATE SET
      team_a_player_ids = CASE
        WHEN COALESCE(array_length(team_sub_matches.team_a_player_ids, 1), 0) = 0
             AND COALESCE(array_length(EXCLUDED.team_a_player_ids, 1), 0) > 0
          THEN EXCLUDED.team_a_player_ids
        ELSE team_sub_matches.team_a_player_ids
      END,
      team_b_player_ids = CASE
        WHEN COALESCE(array_length(team_sub_matches.team_b_player_ids, 1), 0) = 0
             AND COALESCE(array_length(EXCLUDED.team_b_player_ids, 1), 0) > 0
          THEN EXCLUDED.team_b_player_ids
        ELSE team_sub_matches.team_b_player_ids
      END;

    v_spawned := v_spawned + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'parent_match_id', v_parent.id,
    'stage_type', CASE WHEN v_is_group THEN 'group' ELSE 'knockout' END,
    'format_preset', CASE WHEN v_is_mlb THEN 'mlb_mlp' ELSE 'team_battle_4' END,
    'spawned', v_spawned
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.spawn_mlb_sub_matches(
  p_parent_match_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.spawn_team_battle_sub_matches(p_parent_match_id);
END;
$$;

REVOKE ALL ON FUNCTION public.spawn_mlb_sub_matches(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.spawn_mlb_sub_matches(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. RPC: set_mlb_match_lineup (Atomic Lineup Validation + Sync to Sub-Matches)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_mlb_match_lineup(
  p_parent_match_id    UUID,
  p_side               TEXT,
  p_wd_ids             UUID[],
  p_md_ids             UUID[],
  p_xd1_ids            UUID[],
  p_xd2_ids            UUID[],
  p_dreambreaker_order UUID[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_parent RECORD;
  v_cat RECORD;
  v_cfg JSONB;
  v_team_id UUID;
  v_is_staff BOOLEAN := false;
  v_is_captain BOOLEAN := false;
  v_max_doubles INTEGER := 2;
  v_req_balanced_db BOOLEAN := true;
  v_side_key TEXT;
  v_side_json JSONB;
  v_pid UUID;
  v_cnt INTEGER;
  v_m_cnt INTEGER;
  v_f_cnt INTEGER;
  v_db_m INTEGER;
  v_db_f INTEGER;
  v_db_cnt INTEGER;
  v_all_doubles UUID[];
  v_overload_count INTEGER;
  v_sub RECORD;
  v_target_ids UUID[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_side NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'INVALID_SIDE';
  END IF;

  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = p_parent_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_parent.category_id;

  IF NOT FOUND OR COALESCE(v_cat.team_battle_config ->> 'format_preset', '') <> 'mlb_mlp' THEN
    RAISE EXCEPTION 'NOT_MLB_EVENT';
  END IF;

  v_team_id := CASE WHEN p_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
  IF v_team_id IS NULL THEN
    RAISE EXCEPTION 'TEAM_NOT_ASSIGNED';
  END IF;

  v_is_staff := (
    public.is_tournament_scorer_or_manager(v_parent.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_platform_admin()
  );

  IF NOT v_is_staff THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.team_roster tr
      WHERE tr.team_id = v_team_id
        AND tr.is_active = true
        AND tr.role = 'captain'
        AND tr.profile_id = v_uid
    ) INTO v_is_captain;

    IF NOT v_is_captain THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  END IF;

  v_cfg := COALESCE(v_cat.team_battle_config, '{}'::jsonb);
  v_max_doubles := GREATEST(1, COALESCE((v_cfg ->> 'max_doubles_per_player')::int, 2));
  v_req_balanced_db := COALESCE((v_cfg #>> '{tiebreaker_2_2,require_balanced_gender}')::boolean, true);

  -- Validate WD (2 Females)
  IF COALESCE(array_length(p_wd_ids, 1), 0) <> 2 OR p_wd_ids[1] = p_wd_ids[2] THEN
    RAISE EXCEPTION 'INVALID_WD_PAIR';
  END IF;
  SELECT COUNT(*)::int, COUNT(*) FILTER (WHERE tr.gender = 'female')::int
  INTO v_cnt, v_f_cnt
  FROM public.team_roster tr
  WHERE tr.team_id = v_team_id AND tr.is_active = true AND tr.player_id = ANY(p_wd_ids);
  IF v_cnt <> 2 OR v_f_cnt <> 2 THEN
    RAISE EXCEPTION 'GENDER_MISMATCH_WOMENS';
  END IF;

  -- Validate MD (2 Males)
  IF COALESCE(array_length(p_md_ids, 1), 0) <> 2 OR p_md_ids[1] = p_md_ids[2] THEN
    RAISE EXCEPTION 'INVALID_MD_PAIR';
  END IF;
  SELECT COUNT(*)::int, COUNT(*) FILTER (WHERE tr.gender = 'male')::int
  INTO v_cnt, v_m_cnt
  FROM public.team_roster tr
  WHERE tr.team_id = v_team_id AND tr.is_active = true AND tr.player_id = ANY(p_md_ids);
  IF v_cnt <> 2 OR v_m_cnt <> 2 THEN
    RAISE EXCEPTION 'GENDER_MISMATCH_MENS';
  END IF;

  -- Validate XD1 (1M + 1F)
  IF COALESCE(array_length(p_xd1_ids, 1), 0) <> 2 OR p_xd1_ids[1] = p_xd1_ids[2] THEN
    RAISE EXCEPTION 'INVALID_XD1_PAIR';
  END IF;
  SELECT COUNT(*)::int,
         COUNT(*) FILTER (WHERE tr.gender = 'male')::int,
         COUNT(*) FILTER (WHERE tr.gender = 'female')::int
  INTO v_cnt, v_m_cnt, v_f_cnt
  FROM public.team_roster tr
  WHERE tr.team_id = v_team_id AND tr.is_active = true AND tr.player_id = ANY(p_xd1_ids);
  IF v_cnt <> 2 OR v_m_cnt <> 1 OR v_f_cnt <> 1 THEN
    RAISE EXCEPTION 'GENDER_MISMATCH_MIXED_XD1';
  END IF;

  -- Validate XD2 (1M + 1F)
  IF COALESCE(array_length(p_xd2_ids, 1), 0) <> 2 OR p_xd2_ids[1] = p_xd2_ids[2] THEN
    RAISE EXCEPTION 'INVALID_XD2_PAIR';
  END IF;
  SELECT COUNT(*)::int,
         COUNT(*) FILTER (WHERE tr.gender = 'male')::int,
         COUNT(*) FILTER (WHERE tr.gender = 'female')::int
  INTO v_cnt, v_m_cnt, v_f_cnt
  FROM public.team_roster tr
  WHERE tr.team_id = v_team_id AND tr.is_active = true AND tr.player_id = ANY(p_xd2_ids);
  IF v_cnt <> 2 OR v_m_cnt <> 1 OR v_f_cnt <> 1 THEN
    RAISE EXCEPTION 'GENDER_MISMATCH_MIXED_XD2';
  END IF;

  -- Validate no overlap between XD1 and XD2
  IF p_xd1_ids && p_xd2_ids THEN
    RAISE EXCEPTION 'MIXED_OVERLAP_NOT_ALLOWED';
  END IF;

  -- Validate max doubles load per player (default 2)
  v_all_doubles := p_wd_ids || p_md_ids || p_xd1_ids || p_xd2_ids;
  SELECT COALESCE(MAX(freq), 0)::int INTO v_overload_count
  FROM (
    SELECT u_id, COUNT(*)::int AS freq
    FROM unnest(v_all_doubles) AS u_id
    GROUP BY u_id
  ) q;

  IF v_overload_count > v_max_doubles THEN
    RAISE EXCEPTION 'MAX_DOUBLES_EXCEEDED:%', v_max_doubles;
  END IF;

  -- Validate Dreambreaker 4-player order if provided
  IF p_dreambreaker_order IS NOT NULL THEN
    IF COALESCE(array_length(p_dreambreaker_order, 1), 0) <> 4 THEN
      RAISE EXCEPTION 'DREAMBREAKER_4_PLAYERS_REQUIRED';
    END IF;
    SELECT COUNT(DISTINCT x)::int INTO v_cnt FROM unnest(p_dreambreaker_order) AS x;
    IF v_cnt <> 4 THEN
      RAISE EXCEPTION 'DREAMBREAKER_DUPLICATE_PLAYER';
    END IF;

    SELECT COUNT(*)::int,
           COUNT(*) FILTER (WHERE tr.gender = 'male')::int,
           COUNT(*) FILTER (WHERE tr.gender = 'female')::int
    INTO v_db_cnt, v_db_m, v_db_f
    FROM public.team_roster tr
    WHERE tr.team_id = v_team_id
      AND tr.is_active = true
      AND tr.player_id = ANY(p_dreambreaker_order);

    IF v_db_cnt <> 4 THEN
      RAISE EXCEPTION 'DREAMBREAKER_PLAYER_NOT_IN_ROSTER';
    END IF;

    IF v_req_balanced_db AND (v_db_m <> 2 OR v_db_f <> 2) THEN
      RAISE EXCEPTION 'DREAMBREAKER_GENDER_IMBALANCE';
    END IF;
  END IF;

  PERFORM public._spawn_team_battle_sub_matches_internal(p_parent_match_id);

  v_side_key := CASE WHEN p_side = 'a' THEN 'side_a' ELSE 'side_b' END;
  v_side_json := jsonb_build_object(
    'wd_player_ids', to_jsonb(p_wd_ids),
    'md_player_ids', to_jsonb(p_md_ids),
    'xd1_player_ids', to_jsonb(p_xd1_ids),
    'xd2_player_ids', to_jsonb(p_xd2_ids),
    'dreambreaker_order', COALESCE(
      CASE WHEN p_dreambreaker_order IS NOT NULL THEN to_jsonb(p_dreambreaker_order) ELSE NULL END,
      v_parent.lineup_state -> v_side_key -> 'dreambreaker_order',
      to_jsonb(public._build_default_mlb_dreambreaker_order(v_team_id))
    ),
    'doubles_locked_at', now(),
    'dreambreaker_updated_at', now()
  );

  UPDATE public.matches
  SET lineup_state = COALESCE(lineup_state, '{}'::jsonb) || jsonb_build_object(v_side_key, v_side_json)
  WHERE id = p_parent_match_id;

  -- Sync to any sub-matches not yet started/confirmed
  FOR v_sub IN
    SELECT id, sub_code, status
    FROM public.team_sub_matches
    WHERE parent_match_id = p_parent_match_id
  LOOP
    IF v_sub.status NOT IN ('scheduled', 'calling') THEN
      CONTINUE;
    END IF;

    v_target_ids := CASE v_sub.sub_code
      WHEN 'WD' THEN p_wd_ids
      WHEN 'MD' THEN p_md_ids
      WHEN 'XD1' THEN p_xd1_ids
      WHEN 'XD2' THEN p_xd2_ids
      WHEN 'DREAMBREAKER' THEN p_dreambreaker_order
      ELSE NULL
    END;

    IF v_target_ids IS NOT NULL THEN
      IF p_side = 'a' THEN
        UPDATE public.team_sub_matches SET team_a_player_ids = v_target_ids WHERE id = v_sub.id;
      ELSE
        UPDATE public.team_sub_matches SET team_b_player_ids = v_target_ids WHERE id = v_sub.id;
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_parent.tournament_id,
    v_uid,
    'set_mlb_match_lineup',
    'match',
    p_parent_match_id,
    jsonb_build_object('side', p_side, 'team_id', v_team_id, 'lineup', v_side_json)
  );

  RETURN jsonb_build_object(
    'updated', true,
    'parent_match_id', p_parent_match_id,
    'side', p_side,
    'lineup', v_side_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_mlb_match_lineup(UUID, TEXT, UUID[], UUID[], UUID[], UUID[], UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_mlb_match_lineup(UUID, TEXT, UUID[], UUID[], UUID[], UUID[], UUID[]) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. RPC: update_mlb_dreambreaker_order (Tactical 4-Player Order Update)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_mlb_dreambreaker_order(
  p_parent_match_id    UUID,
  p_side               TEXT,
  p_dreambreaker_order UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_parent RECORD;
  v_cat RECORD;
  v_team_id UUID;
  v_is_staff BOOLEAN := false;
  v_is_captain BOOLEAN := false;
  v_req_balanced_db BOOLEAN := true;
  v_db_cnt INTEGER;
  v_db_m INTEGER;
  v_db_f INTEGER;
  v_distinct_cnt INTEGER;
  v_db_sub RECORD;
  v_side_key TEXT;
  v_existing_side JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_side NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'INVALID_SIDE';
  END IF;

  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = p_parent_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_parent.category_id;

  IF NOT FOUND OR COALESCE(v_cat.team_battle_config ->> 'format_preset', '') <> 'mlb_mlp' THEN
    RAISE EXCEPTION 'NOT_MLB_EVENT';
  END IF;

  v_team_id := CASE WHEN p_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
  IF v_team_id IS NULL THEN
    RAISE EXCEPTION 'TEAM_NOT_ASSIGNED';
  END IF;

  v_is_staff := (
    public.is_tournament_scorer_or_manager(v_parent.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_platform_admin()
  );

  IF NOT v_is_staff THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.team_roster tr
      WHERE tr.team_id = v_team_id
        AND tr.is_active = true
        AND tr.role = 'captain'
        AND tr.profile_id = v_uid
    ) INTO v_is_captain;

    IF NOT v_is_captain THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  END IF;

  SELECT * INTO v_db_sub
  FROM public.team_sub_matches
  WHERE parent_match_id = p_parent_match_id
    AND (sub_code = 'DREAMBREAKER' OR is_tiebreaker = true)
  ORDER BY slot_order DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND AND v_db_sub.status NOT IN ('scheduled', 'calling') THEN
    RAISE EXCEPTION 'DREAMBREAKER_ALREADY_STARTED';
  END IF;

  IF COALESCE(array_length(p_dreambreaker_order, 1), 0) <> 4 THEN
    RAISE EXCEPTION 'DREAMBREAKER_4_PLAYERS_REQUIRED';
  END IF;

  SELECT COUNT(DISTINCT x)::int INTO v_distinct_cnt FROM unnest(p_dreambreaker_order) AS x;
  IF v_distinct_cnt <> 4 THEN
    RAISE EXCEPTION 'DREAMBREAKER_DUPLICATE_PLAYER';
  END IF;

  SELECT COUNT(*)::int,
         COUNT(*) FILTER (WHERE tr.gender = 'male')::int,
         COUNT(*) FILTER (WHERE tr.gender = 'female')::int
  INTO v_db_cnt, v_db_m, v_db_f
  FROM public.team_roster tr
  WHERE tr.team_id = v_team_id
    AND tr.is_active = true
    AND tr.player_id = ANY(p_dreambreaker_order);

  IF v_db_cnt <> 4 THEN
    RAISE EXCEPTION 'DREAMBREAKER_PLAYER_NOT_IN_ROSTER';
  END IF;

  v_req_balanced_db := COALESCE((v_cat.team_battle_config #>> '{tiebreaker_2_2,require_balanced_gender}')::boolean, true);
  IF v_req_balanced_db AND (v_db_m <> 2 OR v_db_f <> 2) THEN
    RAISE EXCEPTION 'DREAMBREAKER_GENDER_IMBALANCE';
  END IF;

  v_side_key := CASE WHEN p_side = 'a' THEN 'side_a' ELSE 'side_b' END;
  v_existing_side := COALESCE(v_parent.lineup_state -> v_side_key, '{}'::jsonb);
  v_existing_side := v_existing_side || jsonb_build_object(
    'dreambreaker_order', to_jsonb(p_dreambreaker_order),
    'dreambreaker_updated_at', now()
  );

  UPDATE public.matches
  SET lineup_state = COALESCE(lineup_state, '{}'::jsonb) || jsonb_build_object(v_side_key, v_existing_side)
  WHERE id = p_parent_match_id;

  IF v_db_sub.id IS NOT NULL THEN
    IF p_side = 'a' THEN
      UPDATE public.team_sub_matches
      SET team_a_player_ids = p_dreambreaker_order
      WHERE id = v_db_sub.id;
    ELSE
      UPDATE public.team_sub_matches
      SET team_b_player_ids = p_dreambreaker_order
      WHERE id = v_db_sub.id;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_parent.tournament_id,
    v_uid,
    'update_mlb_dreambreaker_order',
    'match',
    p_parent_match_id,
    jsonb_build_object('side', p_side, 'team_id', v_team_id, 'dreambreaker_order', p_dreambreaker_order)
  );

  RETURN jsonb_build_object(
    'updated', true,
    'parent_match_id', p_parent_match_id,
    'side', p_side,
    'dreambreaker_order', p_dreambreaker_order
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_mlb_dreambreaker_order(UUID, TEXT, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_mlb_dreambreaker_order(UUID, TEXT, UUID[]) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. Upgrade submit_team_sub_match_score for MLB/MLP (4 Doubles + Dreambreaker 21 + 3-2-1-0)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_team_sub_match_score(
  p_sub_match_id         UUID,
  p_score_a              INTEGER,
  p_score_b              INTEGER,
  p_expected_version     INTEGER,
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
  v_is_mlb BOOLEAN := false;
  v_ref RECORD;
  v_authorized BOOLEAN := false;
  v_target_score INTEGER := 11;
  v_win_by_two BOOLEAN := false;
  v_cap_score INTEGER := NULL;
  v_slot_cfg JSONB;
  v_hi INTEGER;
  v_lo INTEGER;
  v_winner_side TEXT;
  v_eff_score_a INTEGER;
  v_eff_score_b INTEGER;
  v_new_version INTEGER;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_was_finalized BOOLEAN := false;
  v_is_group BOOLEAN;
  v_is_group_tiebreaker BOOLEAN;
  v_reg_total INTEGER := 0;
  v_reg_done INTEGER := 0;
  v_team_score_a INTEGER := 0;
  v_team_score_b INTEGER := 0;
  v_total_diff_a INTEGER := 0;
  v_fb RECORD;
  v_has_fb BOOLEAN := false;
  v_parent_done BOOLEAN := false;
  v_parent_winner_id UUID := NULL;
  v_parent_loser_id UUID := NULL;
  v_resolution_method TEXT := 'in_progress';
  v_resolution_note TEXT := NULL;
  v_resolved_by_db BOOLEAN := false;
  v_pts_a SMALLINT := NULL;
  v_pts_b SMALLINT := NULL;
  v_pts_reg_win SMALLINT := 3;
  v_pts_db_win SMALLINT := 2;
  v_pts_db_loss SMALLINT := 1;
  v_pts_reg_loss SMALLINT := 0;
  v_final_battle_spawned BOOLEAN := false;
  v_db_order_a UUID[] := '{}'::uuid[];
  v_db_order_b UUID[] := '{}'::uuid[];
  v_downstream RECORD;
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

  IF COALESCE(v_sub.version, 1) <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  v_was_finalized := v_sub.status IN ('confirmed', 'walkover');
  IF v_was_finalized AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  v_cfg := COALESCE(v_cat.team_battle_config, '{}'::jsonb);
  v_is_mlb := COALESCE(v_cfg ->> 'format_preset', '') = 'mlb_mlp';

  -- Resolve scoring rules cleanly by format preset
  IF v_is_mlb THEN
    IF v_sub.is_tiebreaker THEN
      v_target_score := COALESCE((v_cfg #>> '{tiebreaker_2_2,target_score}')::int, 21);
      v_win_by_two := COALESCE((v_cfg #>> '{tiebreaker_2_2,win_by_two}')::boolean, true);
      v_cap_score := NULLIF(COALESCE(v_cfg #>> '{tiebreaker_2_2,cap_score}', ''), '')::int;
    ELSE
      SELECT s INTO v_slot_cfg
      FROM jsonb_array_elements(COALESCE(v_cfg -> 'sub_matches', '[]'::jsonb)) s
      WHERE (s ->> 'code') = v_sub.sub_code OR (s ->> 'slot')::int = v_sub.slot_order
      LIMIT 1;

      v_target_score := COALESCE(
        (v_slot_cfg ->> 'target_score')::int,
        (v_cat.scoring_rules ->> 'pointsToWin')::int,
        (v_cat.scoring_rules ->> 'target_score')::int,
        11
      );
      v_win_by_two := COALESCE(
        (v_slot_cfg ->> 'win_by_two')::boolean,
        (v_cat.scoring_rules ->> 'mustWinByTwo')::boolean,
        (v_cat.scoring_rules ->> 'win_by_two')::boolean,
        true
      );
      v_cap_score := NULLIF(
        COALESCE(
          v_slot_cfg ->> 'cap_score',
          v_cat.scoring_rules ->> 'maxPoints',
          v_cat.scoring_rules ->> 'cap_score',
          ''
        ),
        ''
      )::int;
    END IF;
  ELSE
    IF v_sub.is_tiebreaker THEN
      v_target_score := COALESCE(
        (v_cfg #>> '{knockout_tiebreak_policy,final_battle_rules,target_score}')::int,
        11
      );
      v_win_by_two := COALESCE(
        (v_cfg #>> '{knockout_tiebreak_policy,final_battle_rules,win_by_two}')::boolean,
        false
      );
    ELSE
      v_target_score := COALESCE(
        (v_cat.scoring_rules ->> 'pointsToWin')::int,
        (v_cat.scoring_rules ->> 'target_score')::int,
        11
      );
      v_win_by_two := COALESCE(
        (v_cat.scoring_rules ->> 'mustWinByTwo')::boolean,
        (v_cat.scoring_rules ->> 'win_by_two')::boolean,
        false
      );
      v_cap_score := NULLIF(
        COALESCE(v_cat.scoring_rules ->> 'maxPoints', v_cat.scoring_rules ->> 'cap_score', ''),
        ''
      )::int;
    END IF;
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
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Luật chạm % không cách 2 yêu cầu điểm thắng đúng bằng %', v_target_score, v_target_score;
      END IF;
    ELSE
      IF v_cap_score IS NOT NULL AND v_hi > v_cap_score THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Vượt quá trần điểm %', v_cap_score;
      END IF;
      IF v_cap_score IS NOT NULL AND v_hi = v_cap_score THEN
        IF v_hi - v_lo < 1 THEN
          RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE';
        END IF;
      ELSE
        IF v_hi < v_target_score OR (v_hi - v_lo) < 2 THEN
          RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Cần chạm % và cách 2 điểm', v_target_score;
        END IF;
        IF v_hi > v_target_score AND (v_hi - v_lo) <> 2 THEN
          RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Điểm kéo dài chỉ được chênh đúng 2 điểm';
        END IF;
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
      confirmed_at = now()
  WHERE id = p_sub_match_id;

  IF v_was_finalized OR COALESCE(p_is_walkover, false) THEN
    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_cat.club_id,
      v_sub.tournament_id,
      auth.uid(),
      CASE WHEN COALESCE(p_is_walkover, false) THEN 'team_sub_match_walkover' ELSE 'team_sub_match_score_edited' END,
      'match',
      v_sub.parent_match_id,
      jsonb_build_object(
        'sub_match_id', p_sub_match_id,
        'sub_code', v_sub.sub_code,
        'prev_score_a', v_sub.score_a,
        'prev_score_b', v_sub.score_b,
        'new_score_a', v_eff_score_a,
        'new_score_b', v_eff_score_b,
        'reason', v_clean_reason
      )
    );
  END IF;

  v_is_group_tiebreaker := COALESCE((v_parent.bracket_meta ->> 'is_group_tiebreaker')::boolean, false);
  v_is_group := (v_parent.group_id IS NOT NULL) AND NOT v_is_group_tiebreaker;

  SELECT
    COUNT(*) FILTER (WHERE is_tiebreaker = false)::int,
    COUNT(*) FILTER (WHERE is_tiebreaker = false AND status IN ('confirmed', 'walkover'))::int,
    COUNT(*) FILTER (WHERE is_tiebreaker = false AND status IN ('confirmed', 'walkover') AND winner_side = 'a')::int,
    COUNT(*) FILTER (WHERE is_tiebreaker = false AND status IN ('confirmed', 'walkover') AND winner_side = 'b')::int,
    COALESCE(SUM(score_a - score_b) FILTER (WHERE is_tiebreaker = false AND status IN ('confirmed', 'walkover')), 0)::int
  INTO v_reg_total, v_reg_done, v_team_score_a, v_team_score_b, v_total_diff_a
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id;

  SELECT * INTO v_fb
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id
    AND is_tiebreaker = true
  ORDER BY slot_order DESC
  LIMIT 1;
  v_has_fb := FOUND;

  IF v_is_mlb THEN
    v_pts_reg_win := COALESCE((v_cfg #>> '{standings_points,regulation_win}')::smallint, 3);
    v_pts_db_win := COALESCE((v_cfg #>> '{standings_points,dreambreaker_win}')::smallint, 2);
    v_pts_db_loss := COALESCE((v_cfg #>> '{standings_points,dreambreaker_loss}')::smallint, 1);
    v_pts_reg_loss := COALESCE((v_cfg #>> '{standings_points,regulation_loss}')::smallint, 0);

    IF v_is_group_tiebreaker THEN
      IF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
        v_team_score_a := CASE WHEN v_fb.winner_side = 'a' THEN 1 ELSE 0 END;
        v_team_score_b := CASE WHEN v_fb.winner_side = 'b' THEN 1 ELSE 0 END;
        v_parent_done := true;
        v_parent_winner_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
        v_parent_loser_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team2_id ELSE v_parent.team1_id END;
        v_resolution_method := 'dreambreaker';
        v_resolved_by_db := true;
        v_resolution_note := format('Thắng Dreambreaker phân hạng (%s–%s)', v_fb.score_a, v_fb.score_b);
      END IF;
    ELSIF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
      IF v_fb.winner_side = 'a' THEN
        v_team_score_a := v_team_score_a + 1;
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
        v_pts_a := v_pts_db_win;
        v_pts_b := v_pts_db_loss;
      ELSE
        v_team_score_b := v_team_score_b + 1;
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
        v_pts_a := v_pts_db_loss;
        v_pts_b := v_pts_db_win;
      END IF;
      v_parent_done := true;
      v_resolved_by_db := true;
      v_resolution_method := 'dreambreaker';
      v_resolution_note := format('Thắng Dreambreaker (%s–%s)', v_fb.score_a, v_fb.score_b);

    ELSIF v_reg_total > 0 AND (
      v_team_score_a >= 3
      OR v_team_score_b >= 3
      OR (v_reg_done = v_reg_total AND v_team_score_a <> v_team_score_b)
    ) THEN
      DELETE FROM public.team_sub_matches
      WHERE parent_match_id = v_parent.id
        AND is_tiebreaker = true
        AND status NOT IN ('confirmed', 'walkover');

      v_parent_done := true;
      v_resolved_by_db := false;
      IF v_team_score_a > v_team_score_b THEN
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
        v_pts_a := v_pts_reg_win;
        v_pts_b := v_pts_reg_loss;
      ELSE
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
        v_pts_a := v_pts_reg_loss;
        v_pts_b := v_pts_reg_win;
      END IF;
      v_resolution_method := 'sub_match_score';
      v_resolution_note := format('Thắng đồng đội %s–%s', v_team_score_a, v_team_score_b);

    ELSIF v_reg_total > 0 AND v_reg_done = v_reg_total AND v_team_score_a = v_team_score_b THEN
      -- MLB/MLP 2-2 tie -> ALWAYS spawn slot 5 DREAMBREAKER (1v1 Rally 21)
      v_parent_done := false;
      v_resolved_by_db := false;
      v_resolution_method := 'dreambreaker_required';
      v_resolution_note := '🔥 HÒA 2–2 — Kích hoạt DREAMBREAKER™ (Đơn luân phiên 21)!';

      IF NOT v_has_fb THEN
        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_db_order_a
        FROM jsonb_array_elements_text(COALESCE(v_parent.lineup_state -> 'side_a' -> 'dreambreaker_order', '[]'::jsonb)) elem;
        IF COALESCE(array_length(v_db_order_a, 1), 0) <> 4 THEN
          v_db_order_a := public._build_default_mlb_dreambreaker_order(v_parent.team1_id);
        END IF;

        SELECT COALESCE(array_agg(elem::uuid), '{}'::uuid[]) INTO v_db_order_b
        FROM jsonb_array_elements_text(COALESCE(v_parent.lineup_state -> 'side_b' -> 'dreambreaker_order', '[]'::jsonb)) elem;
        IF COALESCE(array_length(v_db_order_b, 1), 0) <> 4 THEN
          v_db_order_b := public._build_default_mlb_dreambreaker_order(v_parent.team2_id);
        END IF;

        INSERT INTO public.team_sub_matches (
          parent_match_id,
          event_id,
          tournament_id,
          club_id,
          slot_order,
          sub_code,
          sub_label,
          category_type,
          is_tiebreaker,
          team_a_player_ids,
          team_b_player_ids,
          court_id,
          status
        )
        VALUES (
          v_parent.id,
          v_cat.id,
          v_parent.tournament_id,
          v_cat.club_id,
          (v_reg_total + 1)::smallint,
          'DREAMBREAKER',
          '🔥 DREAMBREAKER™ (Đơn luân phiên 21)',
          'dreambreaker',
          true,
          COALESCE(v_db_order_a, '{}'::uuid[]),
          COALESCE(v_db_order_b, '{}'::uuid[]),
          v_sub.court_id,
          'scheduled'
        )
        ON CONFLICT (parent_match_id, slot_order) DO NOTHING;

        v_final_battle_spawned := true;
      END IF;
    END IF;

  ELSIF v_is_group_tiebreaker THEN
    IF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
      v_team_score_a := CASE WHEN v_fb.winner_side = 'a' THEN 1 ELSE 0 END;
      v_team_score_b := CASE WHEN v_fb.winner_side = 'b' THEN 1 ELSE 0 END;
      v_parent_done := true;
      v_parent_winner_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
      v_parent_loser_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team2_id ELSE v_parent.team1_id END;
      v_resolution_method := 'final_battle';
      v_resolution_note := format('Thắng Final Battle phân hạng bảng (%s–%s)', v_fb.score_a, v_fb.score_b);
    END IF;

  ELSIF v_is_group THEN
    IF v_reg_total > 0 AND v_reg_done = v_reg_total THEN
      v_parent_done := true;
      IF v_team_score_a > v_team_score_b THEN
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
      ELSIF v_team_score_b > v_team_score_a THEN
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
      END IF;
      v_resolution_method := 'sub_match_score';
      v_resolution_note := format(
        'Vòng bảng: %s–%s (HS điểm %s)',
        v_team_score_a,
        v_team_score_b,
        CASE WHEN v_total_diff_a >= 0 THEN '+' || v_total_diff_a::text ELSE v_total_diff_a::text END
      );
    END IF;

  ELSE
    -- Legacy Team Battle 4 Knockout Stage
    IF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
      IF v_fb.winner_side = 'a' THEN
        v_team_score_a := v_team_score_a + 1;
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
      ELSE
        v_team_score_b := v_team_score_b + 1;
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
      END IF;
      v_parent_done := true;
      v_resolution_method := 'final_battle';
      v_resolution_note := format('Thắng Final Battle (%s–%s)', v_fb.score_a, v_fb.score_b);

    ELSIF v_reg_total > 0 AND (
      v_team_score_a > (v_reg_total / 2)
      OR v_team_score_b > (v_reg_total / 2)
      OR (v_reg_done = v_reg_total AND v_team_score_a <> v_team_score_b)
    ) THEN
      DELETE FROM public.team_sub_matches
      WHERE parent_match_id = v_parent.id
        AND is_tiebreaker = true
        AND status NOT IN ('confirmed', 'walkover');

      v_parent_done := true;
      IF v_team_score_a > v_team_score_b THEN
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
      ELSE
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
      END IF;
      v_resolution_method := 'sub_match_score';
      v_resolution_note := format('Thắng đồng đội %s–%s', v_team_score_a, v_team_score_b);

    ELSIF v_reg_total > 0 AND v_reg_done = v_reg_total AND v_team_score_a = v_team_score_b THEN
      IF v_total_diff_a > 0 THEN
        DELETE FROM public.team_sub_matches
        WHERE parent_match_id = v_parent.id
          AND is_tiebreaker = true
          AND status NOT IN ('confirmed', 'walkover');

        v_parent_done := true;
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
        v_resolution_method := 'total_point_diff';
        v_resolution_note := format('Hòa %s–%s, thắng hiệu số điểm (+%s)', v_team_score_a, v_team_score_b, v_total_diff_a);
      ELSIF v_total_diff_a < 0 THEN
        DELETE FROM public.team_sub_matches
        WHERE parent_match_id = v_parent.id
          AND is_tiebreaker = true
          AND status NOT IN ('confirmed', 'walkover');

        v_parent_done := true;
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
        v_resolution_method := 'total_point_diff';
        v_resolution_note := format('Hòa %s–%s, thắng hiệu số điểm (+%s)', v_team_score_a, v_team_score_b, ABS(v_total_diff_a));
      ELSE
        v_parent_done := false;
        v_resolution_method := 'final_battle_required';
        v_resolution_note := '💥 Hòa tuyệt đối 2–2 (HS 0) — Kích hoạt FINAL BATTLE chạm 11!';

        IF NOT v_has_fb THEN
          INSERT INTO public.team_sub_matches (
            parent_match_id, event_id, tournament_id, club_id,
            slot_order, sub_code, sub_label, category_type, is_tiebreaker,
            court_id, status
          )
          VALUES (
            v_parent.id, v_cat.id, v_parent.tournament_id, v_cat.club_id,
            (v_reg_total + 1)::smallint, 'FINAL_BATTLE', '💥 FINAL BATTLE (Chạm 11)', 'dreambreaker', true,
            v_sub.court_id, 'scheduled'
          )
          ON CONFLICT (parent_match_id, slot_order) DO NOTHING;

          v_final_battle_spawned := true;
        END IF;
      END IF;
    END IF;
  END IF;

  DELETE FROM public.game_scores WHERE match_id = v_parent.id;
  INSERT INTO public.game_scores (match_id, game_number, team1_score, team2_score)
  VALUES (v_parent.id, 1, v_team_score_a, v_team_score_b);

  IF v_parent_done THEN
    UPDATE public.matches
    SET status = 'completed'::public.match_status,
        winner_id = v_parent_winner_id,
        loser_id = v_parent_loser_id,
        is_confirmed = true,
        confirmed_at = COALESCE(confirmed_at, now()),
        confirmed_by_user_id = COALESCE(auth.uid(), confirmed_by_user_id),
        completed_at = COALESCE(completed_at, now()),
        started_at = COALESCE(started_at, now()),
        standings_points_a = v_pts_a,
        standings_points_b = v_pts_b,
        resolved_by_dreambreaker = v_resolved_by_db,
        resolution_note = v_resolution_note,
        bracket_meta = COALESCE(bracket_meta, '{}'::jsonb) || jsonb_build_object(
          'team_score_a', v_team_score_a,
          'team_score_b', v_team_score_b,
          'total_point_diff_a', v_total_diff_a,
          'resolution_method', v_resolution_method,
          'resolution_note', v_resolution_note,
          'resolved_by_dreambreaker', v_resolved_by_db,
          'standings_points_a', v_pts_a,
          'standings_points_b', v_pts_b
        ),
        version = COALESCE(version, 1) + 1
    WHERE id = v_parent.id;

    IF v_parent.group_id IS NULL AND v_parent_winner_id IS NOT NULL THEN
      FOR v_downstream IN
        SELECT * FROM public.matches
        WHERE feeder_match1_id = v_parent.id OR feeder_match2_id = v_parent.id
        FOR UPDATE
      LOOP
        IF v_downstream.feeder_match1_id = v_parent.id THEN
          UPDATE public.matches
          SET team1_id = CASE WHEN v_downstream.feeder_match1_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END,
              status = CASE
                WHEN status = 'pending'
                     AND (CASE WHEN v_downstream.feeder_match1_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END) IS NOT NULL
                     AND team2_id IS NOT NULL
                  THEN 'scheduled'::public.match_status
                ELSE status
              END
          WHERE id = v_downstream.id;
        END IF;

        IF v_downstream.feeder_match2_id = v_parent.id THEN
          UPDATE public.matches
          SET team2_id = CASE WHEN v_downstream.feeder_match2_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END,
              status = CASE
                WHEN status = 'pending'
                     AND team1_id IS NOT NULL
                     AND (CASE WHEN v_downstream.feeder_match2_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END) IS NOT NULL
                  THEN 'scheduled'::public.match_status
                ELSE status
              END
          WHERE id = v_downstream.id;
        END IF;

        PERFORM public._spawn_team_battle_sub_matches_internal(v_downstream.id);
      END LOOP;
    END IF;
  ELSE
    UPDATE public.matches
    SET status = 'in_progress'::public.match_status,
        winner_id = NULL,
        loser_id = NULL,
        is_confirmed = false,
        started_at = COALESCE(started_at, now()),
        standings_points_a = NULL,
        standings_points_b = NULL,
        resolved_by_dreambreaker = false,
        resolution_note = v_resolution_note,
        bracket_meta = COALESCE(bracket_meta, '{}'::jsonb) || jsonb_build_object(
          'team_score_a', v_team_score_a,
          'team_score_b', v_team_score_b,
          'total_point_diff_a', v_total_diff_a,
          'resolution_method', v_resolution_method,
          'resolution_note', v_resolution_note
        ),
        version = COALESCE(version, 1) + 1
    WHERE id = v_parent.id;
  END IF;

  RETURN jsonb_build_object(
    'sub_match_id', p_sub_match_id,
    'parent_match_id', v_parent.id,
    'new_version', v_new_version,
    'sub_winner_side', v_winner_side,
    'team_score_a', v_team_score_a,
    'team_score_b', v_team_score_b,
    'total_point_diff_a', v_total_diff_a,
    'standings_points_a', v_pts_a,
    'standings_points_b', v_pts_b,
    'resolved_by_dreambreaker', v_resolved_by_db,
    'parent_completed', v_parent_done,
    'parent_winner_id', v_parent_winner_id,
    'resolution_method', v_resolution_method,
    'resolution_note', v_resolution_note,
    'final_battle_spawned', v_final_battle_spawned,
    'dreambreaker_spawned', (v_is_mlb AND v_final_battle_spawned)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Upgrade log_sub_match_substitution (Gender Balance + MLB Overload Check)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_sub_match_substitution(
  p_sub_match_id  UUID,
  p_side          TEXT,
  p_player_out_id UUID,
  p_player_in_id  UUID,
  p_note          TEXT DEFAULT NULL,
  p_referee_token TEXT DEFAULT NULL,
  p_referee_pin   TEXT DEFAULT NULL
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
  v_club_id UUID;
  v_ref RECORD;
  v_authorized BOOLEAN := false;
  v_confirmed_by_label TEXT := 'BTC';
  v_team_id UUID;
  v_current_ids UUID[];
  v_next_ids UUID[] := '{}'::uuid[];
  v_pid UUID;
  v_out_name TEXT;
  v_in_name TEXT;
  v_in_gender TEXT;
  v_out_gender TEXT;
  v_is_mlb BOOLEAN := false;
  v_max_doubles INTEGER := 2;
  v_req_balanced_db BOOLEAN := true;
  v_other_doubles_count INTEGER := 0;
  v_live JSONB;
  v_pos_key TEXT;
  v_log_entry JSONB;
  v_new_version INTEGER;
BEGIN
  IF p_side NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'INVALID_SIDE';
  END IF;
  IF p_player_out_id IS NULL OR p_player_in_id IS NULL OR p_player_out_id = p_player_in_id THEN
    RAISE EXCEPTION 'INVALID_SUBSTITUTION_PLAYERS';
  END IF;

  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT * INTO v_parent FROM public.matches WHERE id = v_sub.parent_match_id;
  SELECT c.*, t.club_id INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_sub.event_id;

  v_club_id := v_cat.club_id;
  v_is_mlb := COALESCE(v_cat.team_battle_config ->> 'format_preset', '') = 'mlb_mlp';
  v_max_doubles := GREATEST(1, COALESCE((v_cat.team_battle_config ->> 'max_doubles_per_player')::int, 2));
  v_req_balanced_db := COALESCE((v_cat.team_battle_config #>> '{tiebreaker_2_2,require_balanced_gender}')::boolean, true);

  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_platform_admin()
  ) THEN
    v_authorized := true;
    v_confirmed_by_label := COALESCE(auth.uid()::text, 'BTC');
  ELSIF p_referee_token IS NOT NULL AND p_referee_pin IS NOT NULL THEN
    SELECT * INTO v_ref
    FROM public.referee_tokens rt
    WHERE rt.tournament_id = v_sub.tournament_id
      AND rt.token = p_referee_token
      AND rt.pin = p_referee_pin
      AND COALESCE(rt.is_active, true) = true
      AND (rt.expires_at IS NULL OR rt.expires_at > now());

    IF FOUND THEN
      v_authorized := true;
      v_confirmed_by_label := COALESCE(v_ref.label, 'Trọng tài');
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_sub.status IN ('confirmed', 'walkover', 'cancelled') THEN
    RAISE EXCEPTION 'SUB_MATCH_ALREADY_FINALIZED';
  END IF;

  v_team_id := CASE WHEN p_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
  v_current_ids := CASE WHEN p_side = 'a' THEN v_sub.team_a_player_ids ELSE v_sub.team_b_player_ids END;

  IF NOT (p_player_out_id = ANY(v_current_ids)) THEN
    RAISE EXCEPTION 'PLAYER_OUT_NOT_ON_COURT';
  END IF;

  IF p_player_in_id = ANY(v_current_ids) THEN
    RAISE EXCEPTION 'PLAYER_IN_ALREADY_ON_COURT';
  END IF;

  SELECT tr.player_name, tr.gender::text
  INTO v_out_name, v_out_gender
  FROM public.team_roster tr
  WHERE tr.team_id = v_team_id
    AND tr.is_active = true
    AND tr.player_id = p_player_out_id
  LIMIT 1;

  SELECT tr.player_name, tr.gender::text
  INTO v_in_name, v_in_gender
  FROM public.team_roster tr
  WHERE tr.team_id = v_team_id
    AND tr.is_active = true
    AND tr.player_id = p_player_in_id
  LIMIT 1;

  IF v_in_name IS NULL THEN
    RAISE EXCEPTION 'PLAYER_IN_NOT_IN_TEAM_ROSTER';
  END IF;

  IF (
    v_sub.category_type IN ('mens_doubles', 'womens_doubles', 'mixed_doubles')
    OR (v_sub.category_type = 'dreambreaker' AND v_req_balanced_db)
  )
  AND v_out_gender IS NOT NULL
  AND v_in_gender IS NOT NULL
  AND v_out_gender <> v_in_gender THEN
    RAISE EXCEPTION 'SUBSTITUTION_GENDER_MISMATCH';
  END IF;

  IF v_is_mlb AND NOT v_sub.is_tiebreaker AND v_sub.status IN ('scheduled', 'calling') THEN
    SELECT COUNT(*)::int INTO v_other_doubles_count
    FROM public.team_sub_matches sm
    WHERE sm.parent_match_id = v_sub.parent_match_id
      AND sm.id <> v_sub.id
      AND sm.is_tiebreaker = false
      AND (
        (p_side = 'a' AND p_player_in_id = ANY(sm.team_a_player_ids))
        OR (p_side = 'b' AND p_player_in_id = ANY(sm.team_b_player_ids))
      );

    IF v_other_doubles_count >= v_max_doubles THEN
      RAISE EXCEPTION 'MAX_DOUBLES_EXCEEDED:%', v_max_doubles;
    END IF;
  END IF;

  FOREACH v_pid IN ARRAY v_current_ids
  LOOP
    IF v_pid = p_player_out_id THEN
      v_next_ids := array_append(v_next_ids, p_player_in_id);
    ELSE
      v_next_ids := array_append(v_next_ids, v_pid);
    END IF;
  END LOOP;

  v_live := v_sub.live_state;
  IF v_live IS NOT NULL AND jsonb_typeof(v_live) = 'object' THEN
    v_pos_key := p_side;
    IF (v_live #>> ARRAY['positions', v_pos_key, 'right_player_id']) = p_player_out_id::text THEN
      v_live := jsonb_set(v_live, ARRAY['positions', v_pos_key, 'right_player_id'], to_jsonb(p_player_in_id::text));
    END IF;
    IF (v_live #>> ARRAY['positions', v_pos_key, 'left_player_id']) = p_player_out_id::text THEN
      v_live := jsonb_set(v_live, ARRAY['positions', v_pos_key, 'left_player_id'], to_jsonb(p_player_in_id::text));
    END IF;
    IF (v_live ->> 'active_server_player_id') = p_player_out_id::text THEN
      v_live := jsonb_set(v_live, ARRAY['active_server_player_id'], to_jsonb(p_player_in_id::text));
    END IF;
  END IF;

  v_log_entry := jsonb_build_object(
    'timestamp', now(),
    'side', p_side,
    'player_out_id', p_player_out_id,
    'player_out_name', COALESCE(v_out_name, 'VĐV'),
    'player_in_id', p_player_in_id,
    'player_in_name', v_in_name,
    'confirmed_by', v_confirmed_by_label,
    'note', NULLIF(BTRIM(COALESCE(p_note, '')), '')
  );

  v_new_version := COALESCE(v_sub.version, 1) + 1;

  UPDATE public.team_sub_matches
  SET team_a_player_ids = CASE WHEN p_side = 'a' THEN v_next_ids ELSE team_a_player_ids END,
      team_b_player_ids = CASE WHEN p_side = 'b' THEN v_next_ids ELSE team_b_player_ids END,
      live_state = v_live,
      substitution_logs = COALESCE(substitution_logs, '[]'::jsonb) || jsonb_build_array(v_log_entry),
      version = v_new_version
  WHERE id = p_sub_match_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_club_id,
    v_sub.tournament_id,
    auth.uid(),
    'team_sub_match_substitution',
    'match',
    v_sub.parent_match_id,
    v_log_entry || jsonb_build_object('sub_match_id', p_sub_match_id, 'sub_code', v_sub.sub_code)
  );

  RETURN jsonb_build_object(
    'substituted', true,
    'sub_match_id', p_sub_match_id,
    'new_version', v_new_version,
    'team_a_player_ids', CASE WHEN p_side = 'a' THEN v_next_ids ELSE v_sub.team_a_player_ids END,
    'team_b_player_ids', CASE WHEN p_side = 'b' THEN v_next_ids ELSE v_sub.team_b_player_ids END,
    'log_entry', v_log_entry
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Upgrade sync_group_standings_to_knockout & get_public_bracket_and_draw_state
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_group_standings_to_knockout(
  p_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_is_team_battle BOOLEAN := false;
  v_is_mlb BOOLEAN := false;
  v_ranked JSONB := '{}'::jsonb;
  v_deadlocked_groups TEXT[] := '{}'::text[];
  v_group RECORD;
  v_match RECORD;
  v_team1 UUID;
  v_team2 UUID;
  v_code_a TEXT;
  v_rank_a INTEGER;
  v_code_b TEXT;
  v_rank_b INTEGER;
  v_updated INTEGER := 0;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_is_team_battle := COALESCE((v_cat.team_battle_config ->> 'enabled')::boolean, false);
  v_is_mlb := v_is_team_battle AND COALESCE(v_cat.team_battle_config ->> 'format_preset', '') = 'mlb_mlp';

  IF v_is_mlb THEN
    FOR v_group IN
      SELECT
        g.id,
        g.name,
        g.display_order,
        COALESCE(
          (SELECT m.bracket_meta ->> 'group_code' FROM public.matches m WHERE m.group_id = g.id AND COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false LIMIT 1),
          chr(64 + GREATEST(1, g.display_order))
        ) AS group_code
      FROM public.groups g
      WHERE g.category_id = p_event_id
      ORDER BY g.display_order ASC
    LOOP
      WITH match_agg AS (
        SELECT
          gt.team_id,
          COALESCE(SUM(
            CASE
              WHEN m.status NOT IN ('completed', 'walkover') THEN 0
              WHEN m.team1_id = gt.team_id THEN COALESCE(
                m.standings_points_a,
                CASE
                  WHEN m.winner_id = gt.team_id AND COALESCE(m.resolved_by_dreambreaker, false) THEN COALESCE((v_cat.team_battle_config #>> '{standings_points,dreambreaker_win}')::int, 2)
                  WHEN m.winner_id = gt.team_id THEN COALESCE((v_cat.team_battle_config #>> '{standings_points,regulation_win}')::int, 3)
                  WHEN COALESCE(m.resolved_by_dreambreaker, false) THEN COALESCE((v_cat.team_battle_config #>> '{standings_points,dreambreaker_loss}')::int, 1)
                  ELSE COALESCE((v_cat.team_battle_config #>> '{standings_points,regulation_loss}')::int, 0)
                END
              )
              WHEN m.team2_id = gt.team_id THEN COALESCE(
                m.standings_points_b,
                CASE
                  WHEN m.winner_id = gt.team_id AND COALESCE(m.resolved_by_dreambreaker, false) THEN COALESCE((v_cat.team_battle_config #>> '{standings_points,dreambreaker_win}')::int, 2)
                  WHEN m.winner_id = gt.team_id THEN COALESCE((v_cat.team_battle_config #>> '{standings_points,regulation_win}')::int, 3)
                  WHEN COALESCE(m.resolved_by_dreambreaker, false) THEN COALESCE((v_cat.team_battle_config #>> '{standings_points,dreambreaker_loss}')::int, 1)
                  ELSE COALESCE((v_cat.team_battle_config #>> '{standings_points,regulation_loss}')::int, 0)
                END
              )
              ELSE 0
            END
          ), 0)::int AS standings_points,
          COUNT(*) FILTER (
            WHERE m.status IN ('completed', 'walkover') AND m.winner_id = gt.team_id
          )::int AS matches_won
        FROM public.group_teams gt
        LEFT JOIN public.matches m
          ON m.group_id = v_group.id
          AND COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
          AND (m.team1_id = gt.team_id OR m.team2_id = gt.team_id)
        WHERE gt.group_id = v_group.id
        GROUP BY gt.team_id
      ),
      sub_agg AS (
        SELECT
          gt.team_id,
          COALESCE(SUM(
            CASE
              WHEN m.team1_id = gt.team_id AND sm.winner_side = 'a' THEN 1
              WHEN m.team1_id = gt.team_id AND sm.winner_side = 'b' THEN -1
              WHEN m.team2_id = gt.team_id AND sm.winner_side = 'b' THEN 1
              WHEN m.team2_id = gt.team_id AND sm.winner_side = 'a' THEN -1
              ELSE 0
            END
          ), 0)::int AS game_diff,
          COALESCE(SUM(
            CASE
              WHEN m.team1_id = gt.team_id THEN sm.score_a - sm.score_b
              WHEN m.team2_id = gt.team_id THEN sm.score_b - sm.score_a
              ELSE 0
            END
          ), 0)::int AS point_diff
        FROM public.group_teams gt
        LEFT JOIN public.matches m
          ON m.group_id = v_group.id
          AND COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
          AND (m.team1_id = gt.team_id OR m.team2_id = gt.team_id)
        LEFT JOIN public.team_sub_matches sm
          ON sm.parent_match_id = m.id
          AND sm.status IN ('confirmed', 'walkover')
        WHERE gt.group_id = v_group.id
        GROUP BY gt.team_id
      ),
      base_stats AS (
        SELECT
          ma.team_id,
          ma.standings_points,
          ma.matches_won,
          sa.game_diff,
          sa.point_diff
        FROM match_agg ma
        JOIN sub_agg sa ON sa.team_id = ma.team_id
      ),
      with_ties AS (
        SELECT
          bs.*,
          (
            SELECT COUNT(*)::int
            FROM public.matches hm
            JOIN base_stats opp
              ON opp.team_id = CASE WHEN hm.team1_id = bs.team_id THEN hm.team2_id ELSE hm.team1_id END
            WHERE hm.group_id = v_group.id
              AND COALESCE((hm.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
              AND hm.status IN ('completed', 'walkover')
              AND hm.winner_id = bs.team_id
              AND opp.standings_points = bs.standings_points
              AND opp.matches_won = bs.matches_won
              AND opp.game_diff = bs.game_diff
              AND opp.point_diff = bs.point_diff
          ) AS h2h_wins_in_bucket
        FROM base_stats bs
      ),
      ordered AS (
        SELECT
          wt.*,
          ROW_NUMBER() OVER (
            ORDER BY
              wt.standings_points DESC,
              wt.matches_won DESC,
              wt.game_diff DESC,
              wt.point_diff DESC,
              wt.h2h_wins_in_bucket DESC,
              wt.team_id ASC
          ) AS rn
        FROM with_ties wt
      )
      SELECT
        v_ranked || COALESCE(jsonb_object_agg(v_group.group_code || ':' || o.rn::text, o.team_id::text), '{}'::jsonb)
      INTO v_ranked
      FROM ordered o;
    END LOOP;

  ELSIF v_is_team_battle THEN
    FOR v_group IN
      SELECT
        g.id,
        g.name,
        g.display_order,
        COALESCE(
          (SELECT m.bracket_meta ->> 'group_code' FROM public.matches m WHERE m.group_id = g.id AND COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false LIMIT 1),
          chr(64 + GREATEST(1, g.display_order))
        ) AS group_code
      FROM public.groups g
      WHERE g.category_id = p_event_id
      ORDER BY g.display_order ASC
    LOOP
      WITH base_stats AS (
        SELECT
          gt.team_id,
          COALESCE(SUM(
            CASE
              WHEN m.team1_id = gt.team_id AND sm.winner_side = 'a' THEN 1
              WHEN m.team2_id = gt.team_id AND sm.winner_side = 'b' THEN 1
              ELSE 0
            END
          ) FILTER (
            WHERE COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
              AND sm.is_tiebreaker = false
              AND sm.status IN ('confirmed', 'walkover')
          ), 0)::int AS team_points,
          COALESCE(SUM(
            CASE
              WHEN m.team1_id = gt.team_id AND sm.winner_side = 'a' THEN 1
              WHEN m.team1_id = gt.team_id AND sm.winner_side = 'b' THEN -1
              WHEN m.team2_id = gt.team_id AND sm.winner_side = 'b' THEN 1
              WHEN m.team2_id = gt.team_id AND sm.winner_side = 'a' THEN -1
              ELSE 0
            END
          ) FILTER (
            WHERE COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
              AND sm.is_tiebreaker = false
              AND sm.status IN ('confirmed', 'walkover')
          ), 0)::int AS sub_match_diff,
          COUNT(DISTINCT m.id) FILTER (
            WHERE COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
              AND m.status IN ('completed', 'walkover')
              AND m.winner_id = gt.team_id
          )::int AS team_wins,
          COUNT(DISTINCT m.id) FILTER (
            WHERE COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = true
              AND m.status IN ('completed', 'walkover')
              AND m.winner_id = gt.team_id
          )::int AS playoff_wins
        FROM public.group_teams gt
        LEFT JOIN public.matches m
          ON m.group_id = v_group.id
          AND (m.team1_id = gt.team_id OR m.team2_id = gt.team_id)
        LEFT JOIN public.team_sub_matches sm
          ON sm.parent_match_id = m.id
        WHERE gt.group_id = v_group.id
        GROUP BY gt.team_id
      ),
      with_ties AS (
        SELECT
          bs.*,
          (
            SELECT COUNT(*)::int
            FROM public.matches hm
            JOIN base_stats opp
              ON opp.team_id = CASE WHEN hm.team1_id = bs.team_id THEN hm.team2_id ELSE hm.team1_id END
            WHERE hm.group_id = v_group.id
              AND COALESCE((hm.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
              AND hm.status IN ('completed', 'walkover')
              AND hm.winner_id = bs.team_id
              AND opp.team_points = bs.team_points
              AND opp.sub_match_diff = bs.sub_match_diff
              AND opp.team_wins = bs.team_wins
          ) AS h2h_wins_in_bucket
        FROM base_stats bs
      ),
      ordered AS (
        SELECT
          wt.*,
          ROW_NUMBER() OVER (
            ORDER BY
              wt.team_points DESC,
              wt.sub_match_diff DESC,
              wt.team_wins DESC,
              wt.h2h_wins_in_bucket DESC,
              wt.playoff_wins DESC,
              wt.team_id ASC
          ) AS rn,
          COUNT(*) OVER (
            PARTITION BY wt.team_points, wt.sub_match_diff, wt.team_wins, wt.h2h_wins_in_bucket, wt.playoff_wins
          ) AS unresolved_tie_size
        FROM with_ties wt
      )
      SELECT
        v_ranked || COALESCE(jsonb_object_agg(v_group.group_code || ':' || o.rn::text, o.team_id::text), '{}'::jsonb),
        CASE
          WHEN EXISTS (SELECT 1 FROM ordered o2 WHERE o2.rn <= COALESCE(v_cat.advancing_per_group, 2) AND o2.unresolved_tie_size > 1)
            THEN array_append(v_deadlocked_groups, v_group.name)
          ELSE v_deadlocked_groups
        END
      INTO v_ranked, v_deadlocked_groups
      FROM ordered o;
    END LOOP;

    IF COALESCE(array_length(v_deadlocked_groups, 1), 0) > 0 THEN
      RAISE EXCEPTION 'GROUP_TIEBREAK_FINAL_BATTLE_REQUIRED:%', array_to_string(v_deadlocked_groups, ', ');
    END IF;
  ELSE
    SELECT COALESCE(jsonb_object_agg(grp_rank_key, team_id::text), '{}'::jsonb)
    INTO v_ranked
    FROM (
      SELECT
        COALESCE(
          (SELECT m2.bracket_meta ->> 'group_code' FROM public.matches m2 WHERE m2.group_id = g.id LIMIT 1),
          chr(64 + GREATEST(1, g.display_order))
        ) || ':' || ROW_NUMBER() OVER (
          PARTITION BY g.id
          ORDER BY
            COUNT(DISTINCT m.id) FILTER (WHERE m.winner_id = gt.team_id) DESC,
            COALESCE(SUM(
              CASE
                WHEN m.team1_id = gt.team_id THEN COALESCE(gs.team1_score, 0) - COALESCE(gs.team2_score, 0)
                WHEN m.team2_id = gt.team_id THEN COALESCE(gs.team2_score, 0) - COALESCE(gs.team1_score, 0)
                ELSE 0
              END
            ), 0) DESC,
            gt.team_id ASC
        )::text AS grp_rank_key,
        gt.team_id
      FROM public.groups g
      JOIN public.group_teams gt ON gt.group_id = g.id
      LEFT JOIN public.matches m
        ON m.group_id = g.id
        AND m.status IN ('completed', 'walkover')
        AND (m.team1_id = gt.team_id OR m.team2_id = gt.team_id)
      LEFT JOIN public.game_scores gs ON gs.match_id = m.id
      WHERE g.category_id = p_event_id
      GROUP BY g.id, g.display_order, gt.team_id
    ) sub;
  END IF;

  FOR v_match IN
    SELECT * FROM public.matches
    WHERE category_id = p_event_id
      AND group_id IS NULL
      AND COALESCE((bracket_meta ->> 'is_third_place')::boolean, false) = false
      AND (bracket_meta ->> 'source_group_code_a' IS NOT NULL OR bracket_meta ->> 'source_group_code_b' IS NOT NULL)
  LOOP
    v_code_a := v_match.bracket_meta ->> 'source_group_code_a';
    v_rank_a := NULLIF(v_match.bracket_meta ->> 'source_rank_a', '')::int;
    v_code_b := v_match.bracket_meta ->> 'source_group_code_b';
    v_rank_b := NULLIF(v_match.bracket_meta ->> 'source_rank_b', '')::int;

    v_team1 := COALESCE(
      CASE WHEN v_code_a IS NOT NULL AND v_rank_a IS NOT NULL THEN NULLIF(v_ranked ->> (v_code_a || ':' || v_rank_a::text), '')::uuid END,
      v_match.team1_id
    );
    v_team2 := COALESCE(
      CASE WHEN v_code_b IS NOT NULL AND v_rank_b IS NOT NULL THEN NULLIF(v_ranked ->> (v_code_b || ':' || v_rank_b::text), '')::uuid END,
      v_match.team2_id
    );

    UPDATE public.matches
    SET team1_id = v_team1,
        team2_id = v_team2,
        status = CASE
          WHEN status = 'pending' AND v_team1 IS NOT NULL AND v_team2 IS NOT NULL THEN 'scheduled'::public.match_status
          ELSE status
        END
    WHERE id = v_match.id;

    IF v_is_team_battle THEN
      PERFORM public._spawn_team_battle_sub_matches_internal(v_match.id);
    END IF;

    v_updated := v_updated + 1;
  END LOOP;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_cat.club_id, v_cat.tournament_id, v_caller_id,
    'sync_group_standings_to_knockout', 'category', p_event_id,
    jsonb_build_object('updated_matches', v_updated, 'is_team_battle', v_is_team_battle, 'is_mlb', v_is_mlb)
  );

  RETURN jsonb_build_object('updated_matches', v_updated);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_public_bracket_and_draw_state(
  p_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event RECORD;
  v_draw JSONB := NULL;
  v_teams JSONB := '[]'::jsonb;
  v_groups JSONB := '[]'::jsonb;
  v_standings JSONB := '[]'::jsonb;
  v_matches JSONB := '[]'::jsonb;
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

  SELECT row_to_json(d)::jsonb INTO v_draw
  FROM (
    SELECT
      id, category_id AS event_id, draw_scope, group_draw_rule,
      reveal_status, reveal_pace, reveal_started_at, rng_seed,
      version_number, redraw_reason, reason, config_snapshot, result_snapshot, created_at
    FROM public.draws
    WHERE category_id = p_event_id
      AND is_active = true
      AND draw_scope IN ('group_draw', 'bracket_draw')
    ORDER BY version_number DESC, created_at DESC
    LIMIT 1
  ) d;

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
$$;

NOTIFY pgrst, 'reload schema';
