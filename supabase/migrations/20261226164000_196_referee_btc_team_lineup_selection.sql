-- Migration 196: Referee & BTC Player Lineup Selection for Team Sub-Matches, Dream Breaker & Team Battle
-- Additive-only migration. Safe to run on production without reset.

-- 1. Add lineup metadata & tracking columns to public.team_sub_matches
ALTER TABLE public.team_sub_matches
  ADD COLUMN IF NOT EXISTS lineup_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS lineup_updated_by_role TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS lineup_updated_at TIMESTAMPTZ DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'team_sub_matches_lineup_updated_by_role_chk'
      AND conrelid = 'public.team_sub_matches'::regclass
  ) THEN
    ALTER TABLE public.team_sub_matches
      ADD CONSTRAINT team_sub_matches_lineup_updated_by_role_chk
      CHECK (
        lineup_updated_by_role IS NULL
        OR lineup_updated_by_role IN ('btc', 'referee', 'captain')
      );
  END IF;
END;
$$;

-- 2. RPC: get_team_sub_match_lineup_context
-- Dual-auth (BTC or Referee token+PIN bound to court). Zero PII (no phone/email).
CREATE OR REPLACE FUNCTION public.get_team_sub_match_lineup_context(
  p_sub_match_id UUID,
  p_referee_token TEXT DEFAULT NULL,
  p_referee_pin TEXT DEFAULT NULL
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
  v_is_btc BOOLEAN := false;
  v_caller_role TEXT := 'referee';
  v_caller_label TEXT := 'Trọng tài';
  v_auth_res JSONB;
  v_lineup_mode TEXT := 'team_sub_match';
  v_team_a_name TEXT := 'Đội A';
  v_team_b_name TEXT := 'Đội B';
  v_roster_a JSONB := '[]'::jsonb;
  v_roster_b JSONB := '[]'::jsonb;
  v_other_subs JSONB := '[]'::jsonb;
  v_cat_type_lc TEXT;
  v_sub_code_uc TEXT;
  v_is_mlb BOOLEAN := false;
  v_max_doubles INT := 2;
  v_req_balanced_db BOOLEAN := true;
  v_db_rotate_every INT := 4;
  v_db_switch_at INT := 11;
  v_relay_cfg JSONB := NULL;
BEGIN
  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = v_sub.parent_match_id;

  SELECT c.*, t.club_id INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_sub.event_id;

  v_club_id := COALESCE(v_sub.club_id, v_cat.club_id);

  -- Dual auth check: BTC/Staff/SuperAdmin first, then Referee token+PIN bound to court
  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_organizer(v_sub.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_club_id IS NOT NULL AND (public.is_club_staff(v_club_id) OR public.is_club_admin(v_club_id)))
    OR public.is_platform_admin()
  ) THEN
    v_is_btc := true;
    v_caller_role := 'btc';
    v_caller_label := 'BTC';
  ELSE
    BEGIN
      v_auth_res := public._assert_referee_court_access(
        v_sub.tournament_id,
        v_sub.court_id,
        p_referee_token,
        p_referee_pin
      );
      IF COALESCE((v_auth_res ->> 'is_staff')::boolean, false) THEN
        v_is_btc := true;
        v_caller_role := 'btc';
        v_caller_label := 'BTC';
      ELSE
        v_caller_role := 'referee';
        v_caller_label := COALESCE(NULLIF(BTRIM(v_auth_res ->> 'referee_label'), ''), 'Trọng tài');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'FORBIDDEN_LINEUP_EDIT';
    END;
  END IF;

  v_cat_type_lc := LOWER(COALESCE(v_sub.category_type, ''));
  v_sub_code_uc := UPPER(COALESCE(v_sub.sub_code, ''));

  IF v_cat_type_lc = 'dreambreaker' OR v_sub_code_uc LIKE '%DREAM%' THEN
    v_lineup_mode := 'dreambreaker';
  ELSIF v_cat_type_lc = 'team_battle_rally'
     OR v_sub_code_uc LIKE 'TEAM_BATTLE%'
     OR v_sub_code_uc = 'FINAL_BATTLE' THEN
    v_lineup_mode := 'team_battle';
  ELSE
    v_lineup_mode := 'team_sub_match';
  END IF;

  IF v_parent.team1_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(BTRIM(name), ''), 'Đội A')
      INTO v_team_a_name
    FROM public.teams
    WHERE id = v_parent.team1_id;

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'player_id', tr.player_id,
          'roster_id', tr.id,
          'name', COALESCE(NULLIF(BTRIM(tr.player_name), ''), p.name, pr.display_name, pr.full_name, 'VĐV'),
          'gender', COALESCE(tr.gender::text, p.gender::text),
          'avatar_url', pr.avatar_url,
          'role', tr.role
        )
        ORDER BY
          CASE WHEN tr.role = 'captain' THEN 0 ELSE 1 END,
          COALESCE(NULLIF(BTRIM(tr.player_name), ''), p.name, 'VĐV')
      ),
      '[]'::jsonb
    )
    INTO v_roster_a
    FROM public.team_roster tr
    LEFT JOIN public.players p ON p.id = tr.player_id
    LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr.profile_id, p.profile_id)
    WHERE tr.team_id = v_parent.team1_id
      AND tr.is_active = true
      AND tr.player_id IS NOT NULL;
  END IF;

  IF v_parent.team2_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(BTRIM(name), ''), 'Đội B')
      INTO v_team_b_name
    FROM public.teams
    WHERE id = v_parent.team2_id;

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'player_id', tr.player_id,
          'roster_id', tr.id,
          'name', COALESCE(NULLIF(BTRIM(tr.player_name), ''), p.name, pr.display_name, pr.full_name, 'VĐV'),
          'gender', COALESCE(tr.gender::text, p.gender::text),
          'avatar_url', pr.avatar_url,
          'role', tr.role
        )
        ORDER BY
          CASE WHEN tr.role = 'captain' THEN 0 ELSE 1 END,
          COALESCE(NULLIF(BTRIM(tr.player_name), ''), p.name, 'VĐV')
      ),
      '[]'::jsonb
    )
    INTO v_roster_b
    FROM public.team_roster tr
    LEFT JOIN public.players p ON p.id = tr.player_id
    LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr.profile_id, p.profile_id)
    WHERE tr.team_id = v_parent.team2_id
      AND tr.is_active = true
      AND tr.player_id IS NOT NULL;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sm.id,
        'sub_code', sm.sub_code,
        'sub_label', sm.sub_label,
        'category_type', sm.category_type,
        'is_tiebreaker', sm.is_tiebreaker,
        'status', sm.status,
        'team_a_player_ids', COALESCE(sm.team_a_player_ids, '{}'::uuid[]),
        'team_b_player_ids', COALESCE(sm.team_b_player_ids, '{}'::uuid[])
      )
      ORDER BY sm.slot_order, sm.created_at
    ),
    '[]'::jsonb
  )
  INTO v_other_subs
  FROM public.team_sub_matches sm
  WHERE sm.parent_match_id = v_sub.parent_match_id
    AND sm.id <> v_sub.id
    AND sm.status <> 'cancelled';

  v_is_mlb := COALESCE(v_cat.team_battle_config ->> 'format_preset', '') = 'mlb_mlp';
  v_max_doubles := GREATEST(1, COALESCE((v_cat.team_battle_config ->> 'max_doubles_per_player')::int, 2));
  v_req_balanced_db := COALESCE((v_cat.team_battle_config #>> '{tiebreaker_2_2,require_balanced_gender}')::boolean, true);
  v_db_rotate_every := GREATEST(1, COALESCE((v_cat.team_battle_config #>> '{tiebreaker_2_2,rotate_every_points}')::int, 4));
  v_db_switch_at := GREATEST(1, COALESCE((v_cat.team_battle_config #>> '{tiebreaker_2_2,switch_ends_at}')::int, 11));
  v_relay_cfg := COALESCE(
    v_cat.club_battle_config -> 'final_battle',
    v_cat.team_battle_config -> 'team_battle_relay',
    NULL
  );

  RETURN jsonb_build_object(
    'sub_match', jsonb_build_object(
      'id', v_sub.id,
      'parent_match_id', v_sub.parent_match_id,
      'event_id', v_sub.event_id,
      'tournament_id', v_sub.tournament_id,
      'sub_code', v_sub.sub_code,
      'sub_label', v_sub.sub_label,
      'category_type', v_sub.category_type,
      'is_tiebreaker', v_sub.is_tiebreaker,
      'lineup_mode', v_lineup_mode,
      'status', v_sub.status,
      'score_a', v_sub.score_a,
      'score_b', v_sub.score_b,
      'version', v_sub.version,
      'court_id', v_sub.court_id,
      'team_a_player_ids', COALESCE(v_sub.team_a_player_ids, '{}'::uuid[]),
      'team_b_player_ids', COALESCE(v_sub.team_b_player_ids, '{}'::uuid[]),
      'lineup_metadata', COALESCE(v_sub.lineup_metadata, '{}'::jsonb),
      'lineup_updated_by_role', v_sub.lineup_updated_by_role,
      'lineup_updated_at', v_sub.lineup_updated_at,
      'substitution_logs', COALESCE(v_sub.substitution_logs, '[]'::jsonb)
    ),
    'team_a', jsonb_build_object(
      'id', v_parent.team1_id,
      'name', v_team_a_name,
      'roster', v_roster_a
    ),
    'team_b', jsonb_build_object(
      'id', v_parent.team2_id,
      'name', v_team_b_name,
      'roster', v_roster_b
    ),
    'other_sub_matches', v_other_subs,
    'rules', jsonb_build_object(
      'format_preset', COALESCE(v_cat.team_battle_config ->> 'format_preset', ''),
      'is_mlb', v_is_mlb,
      'max_doubles_per_player', v_max_doubles,
      'require_balanced_gender', v_req_balanced_db,
      'dreambreaker_rotate_every', v_db_rotate_every,
      'dreambreaker_switch_ends_at', v_db_switch_at,
      'team_battle_relay', v_relay_cfg
    ),
    'caller', jsonb_build_object(
      'role', v_caller_role,
      'label', v_caller_label,
      'is_btc', v_is_btc
    )
  );
END;
$$;

-- 3. RPC: set_team_sub_match_lineup
-- Validates active roster membership (hard error), computes soft warnings
-- (gender, max doubles, incomplete), respects confirmed match locking, writes audit_logs.
CREATE OR REPLACE FUNCTION public.set_team_sub_match_lineup(
  p_sub_match_id UUID,
  p_team_a_player_ids UUID[],
  p_team_b_player_ids UUID[],
  p_lineup_metadata JSONB DEFAULT NULL,
  p_referee_token TEXT DEFAULT NULL,
  p_referee_pin TEXT DEFAULT NULL,
  p_override_warnings BOOLEAN DEFAULT false,
  p_reason TEXT DEFAULT NULL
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
  v_is_btc BOOLEAN := false;
  v_caller_role TEXT := 'referee';
  v_caller_label TEXT := 'Trọng tài';
  v_auth_res JSONB;
  v_cat_type_lc TEXT;
  v_sub_code_uc TEXT;
  v_lineup_mode TEXT := 'team_sub_match';
  v_is_mlb BOOLEAN := false;
  v_max_doubles INT := 2;
  v_req_balanced_db BOOLEAN := true;
  v_a_ids UUID[] := '{}'::uuid[];
  v_b_ids UUID[] := '{}'::uuid[];
  v_pid UUID;
  v_pid_text TEXT;
  v_meta JSONB;
  v_seg JSONB;
  v_seg_a_first UUID[] := '{}'::uuid[];
  v_seg_b_first UUID[] := '{}'::uuid[];
  v_gender TEXT;
  v_name TEXT;
  v_a_males INT := 0;
  v_a_females INT := 0;
  v_b_males INT := 0;
  v_b_females INT := 0;
  v_other_count INT := 0;
  v_warnings JSONB := '[]'::jsonb;
  v_live JSONB;
  v_new_version INT;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_before_a UUID[];
  v_before_b UUID[];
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
  WHERE id = v_sub.parent_match_id;

  SELECT c.*, t.club_id INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_sub.event_id;

  v_club_id := COALESCE(v_sub.club_id, v_cat.club_id);

  -- Dual auth check
  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_organizer(v_sub.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_club_id IS NOT NULL AND (public.is_club_staff(v_club_id) OR public.is_club_admin(v_club_id)))
    OR public.is_platform_admin()
  ) THEN
    v_is_btc := true;
    v_caller_role := 'btc';
    v_caller_label := 'BTC';
  ELSE
    BEGIN
      v_auth_res := public._assert_referee_court_access(
        v_sub.tournament_id,
        v_sub.court_id,
        p_referee_token,
        p_referee_pin
      );
      IF COALESCE((v_auth_res ->> 'is_staff')::boolean, false) THEN
        v_is_btc := true;
        v_caller_role := 'btc';
        v_caller_label := 'BTC';
      ELSE
        v_caller_role := 'referee';
        v_caller_label := COALESCE(NULLIF(BTRIM(v_auth_res ->> 'referee_label'), ''), 'Trọng tài');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'FORBIDDEN_LINEUP_EDIT';
    END;
  END IF;

  -- Status locking rules
  IF v_sub.status = 'cancelled' THEN
    RAISE EXCEPTION 'LINEUP_MATCH_CANCELLED';
  END IF;

  IF v_sub.status IN ('confirmed', 'walkover') THEN
    IF NOT v_is_btc THEN
      RAISE EXCEPTION 'LINEUP_LOCKED_AFTER_CONFIRM';
    END IF;
    IF v_clean_reason IS NULL OR LENGTH(v_clean_reason) < 3 THEN
      RAISE EXCEPTION 'REASON_REQUIRED_FOR_CONFIRMED_EDIT';
    END IF;
  END IF;

  v_cat_type_lc := LOWER(COALESCE(v_sub.category_type, ''));
  v_sub_code_uc := UPPER(COALESCE(v_sub.sub_code, ''));
  IF v_cat_type_lc = 'dreambreaker' OR v_sub_code_uc LIKE '%DREAM%' THEN
    v_lineup_mode := 'dreambreaker';
  ELSIF v_cat_type_lc = 'team_battle_rally'
     OR v_sub_code_uc LIKE 'TEAM_BATTLE%'
     OR v_sub_code_uc = 'FINAL_BATTLE' THEN
    v_lineup_mode := 'team_battle';
  ELSE
    v_lineup_mode := 'team_sub_match';
  END IF;

  v_is_mlb := COALESCE(v_cat.team_battle_config ->> 'format_preset', '') = 'mlb_mlp';
  v_max_doubles := GREATEST(1, COALESCE((v_cat.team_battle_config ->> 'max_doubles_per_player')::int, 2));
  v_req_balanced_db := COALESCE((v_cat.team_battle_config #>> '{tiebreaker_2_2,require_balanced_gender}')::boolean, true);

  -- Deduplicate incoming arrays while preserving order
  IF p_team_a_player_ids IS NOT NULL THEN
    FOREACH v_pid IN ARRAY p_team_a_player_ids LOOP
      IF v_pid IS NOT NULL AND NOT (v_pid = ANY(v_a_ids)) THEN
        v_a_ids := array_append(v_a_ids, v_pid);
      END IF;
    END LOOP;
  END IF;

  IF p_team_b_player_ids IS NOT NULL THEN
    FOREACH v_pid IN ARRAY p_team_b_player_ids LOOP
      IF v_pid IS NOT NULL AND NOT (v_pid = ANY(v_b_ids)) THEN
        v_b_ids := array_append(v_b_ids, v_pid);
      END IF;
    END LOOP;
  END IF;

  -- Merge metadata
  v_meta := COALESCE(v_sub.lineup_metadata, '{}'::jsonb);
  IF p_lineup_metadata IS NOT NULL AND jsonb_typeof(p_lineup_metadata) = 'object' THEN
    v_meta := v_meta || p_lineup_metadata;
  END IF;

  -- Hard validation: validate roster membership for team_a_player_ids & team_b_player_ids
  FOREACH v_pid IN ARRAY v_a_ids LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.team_roster tr
      WHERE tr.team_id = v_parent.team1_id
        AND tr.player_id = v_pid
        AND tr.is_active = true
    ) THEN
      RAISE EXCEPTION 'PLAYER_NOT_IN_TEAM_ROSTER:%', v_pid;
    END IF;
  END LOOP;

  FOREACH v_pid IN ARRAY v_b_ids LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.team_roster tr
      WHERE tr.team_id = v_parent.team2_id
        AND tr.player_id = v_pid
        AND tr.is_active = true
    ) THEN
      RAISE EXCEPTION 'PLAYER_NOT_IN_TEAM_ROSTER:%', v_pid;
    END IF;
  END LOOP;

  -- Hard validation: validate lineup_metadata.order_a / order_b if present
  IF v_meta ? 'order_a' AND jsonb_typeof(v_meta -> 'order_a') = 'array' THEN
    FOR v_pid_text IN SELECT jsonb_array_elements_text(v_meta -> 'order_a') LOOP
      IF v_pid_text IS NOT NULL AND BTRIM(v_pid_text) <> '' THEN
        BEGIN
          v_pid := v_pid_text::uuid;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'INVALID_PLAYER_ID:%', v_pid_text;
        END;
        IF NOT EXISTS (
          SELECT 1 FROM public.team_roster tr
          WHERE tr.team_id = v_parent.team1_id
            AND tr.player_id = v_pid
            AND tr.is_active = true
        ) THEN
          RAISE EXCEPTION 'PLAYER_NOT_IN_TEAM_ROSTER:%', v_pid;
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF v_meta ? 'order_b' AND jsonb_typeof(v_meta -> 'order_b') = 'array' THEN
    FOR v_pid_text IN SELECT jsonb_array_elements_text(v_meta -> 'order_b') LOOP
      IF v_pid_text IS NOT NULL AND BTRIM(v_pid_text) <> '' THEN
        BEGIN
          v_pid := v_pid_text::uuid;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'INVALID_PLAYER_ID:%', v_pid_text;
        END;
        IF NOT EXISTS (
          SELECT 1 FROM public.team_roster tr
          WHERE tr.team_id = v_parent.team2_id
            AND tr.player_id = v_pid
            AND tr.is_active = true
        ) THEN
          RAISE EXCEPTION 'PLAYER_NOT_IN_TEAM_ROSTER:%', v_pid;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Hard validation: validate lineup_metadata.segments if present
  IF v_meta ? 'segments' AND jsonb_typeof(v_meta -> 'segments') = 'array' THEN
    FOR v_seg IN SELECT jsonb_array_elements(v_meta -> 'segments') LOOP
      IF v_seg ? 'team_a_player_ids' AND jsonb_typeof(v_seg -> 'team_a_player_ids') = 'array' THEN
        FOR v_pid_text IN SELECT jsonb_array_elements_text(v_seg -> 'team_a_player_ids') LOOP
          IF v_pid_text IS NOT NULL AND BTRIM(v_pid_text) <> '' THEN
            BEGIN
              v_pid := v_pid_text::uuid;
            EXCEPTION WHEN OTHERS THEN
              RAISE EXCEPTION 'INVALID_PLAYER_ID:%', v_pid_text;
            END;
            IF NOT EXISTS (
              SELECT 1 FROM public.team_roster tr
              WHERE tr.team_id = v_parent.team1_id
                AND tr.player_id = v_pid
                AND tr.is_active = true
            ) THEN
              RAISE EXCEPTION 'PLAYER_NOT_IN_TEAM_ROSTER:%', v_pid;
            END IF;
            IF COALESCE(array_length(v_seg_a_first, 1), 0) < 2 AND NOT (v_pid = ANY(v_seg_a_first)) THEN
              v_seg_a_first := array_append(v_seg_a_first, v_pid);
            END IF;
          END IF;
        END LOOP;
      END IF;

      IF v_seg ? 'team_b_player_ids' AND jsonb_typeof(v_seg -> 'team_b_player_ids') = 'array' THEN
        FOR v_pid_text IN SELECT jsonb_array_elements_text(v_seg -> 'team_b_player_ids') LOOP
          IF v_pid_text IS NOT NULL AND BTRIM(v_pid_text) <> '' THEN
            BEGIN
              v_pid := v_pid_text::uuid;
            EXCEPTION WHEN OTHERS THEN
              RAISE EXCEPTION 'INVALID_PLAYER_ID:%', v_pid_text;
            END;
            IF NOT EXISTS (
              SELECT 1 FROM public.team_roster tr
              WHERE tr.team_id = v_parent.team2_id
                AND tr.player_id = v_pid
                AND tr.is_active = true
            ) THEN
              RAISE EXCEPTION 'PLAYER_NOT_IN_TEAM_ROSTER:%', v_pid;
            END IF;
            IF COALESCE(array_length(v_seg_b_first, 1), 0) < 2 AND NOT (v_pid = ANY(v_seg_b_first)) THEN
              v_seg_b_first := array_append(v_seg_b_first, v_pid);
            END IF;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END IF;

  -- For team_battle, keep top-level player arrays populated from first segment if left empty
  IF v_lineup_mode = 'team_battle' THEN
    IF COALESCE(array_length(v_a_ids, 1), 0) = 0 AND COALESCE(array_length(v_seg_a_first, 1), 0) > 0 THEN
      v_a_ids := v_seg_a_first;
    END IF;
    IF COALESCE(array_length(v_b_ids, 1), 0) = 0 AND COALESCE(array_length(v_seg_b_first, 1), 0) > 0 THEN
      v_b_ids := v_seg_b_first;
    END IF;
  END IF;

  -- For dreambreaker, mirror order_a / order_b if not explicitly passed
  IF v_lineup_mode = 'dreambreaker' THEN
    IF NOT (v_meta ? 'order_a') OR jsonb_typeof(v_meta -> 'order_a') <> 'array' THEN
      v_meta := jsonb_set(v_meta, '{order_a}', COALESCE(to_jsonb(v_a_ids), '[]'::jsonb), true);
    END IF;
    IF NOT (v_meta ? 'order_b') OR jsonb_typeof(v_meta -> 'order_b') <> 'array' THEN
      v_meta := jsonb_set(v_meta, '{order_b}', COALESCE(to_jsonb(v_b_ids), '[]'::jsonb), true);
    END IF;
  END IF;

  -- Compute soft warnings (gender balance, max doubles, partial selection)
  IF v_lineup_mode = 'team_sub_match' THEN
    -- Gender counts for team A
    FOREACH v_pid IN ARRAY v_a_ids LOOP
      SELECT COALESCE(NULLIF(BTRIM(tr.player_name), ''), p.name, 'VĐV'),
             LOWER(COALESCE(tr.gender::text, p.gender::text, ''))
      INTO v_name, v_gender
      FROM public.team_roster tr
      LEFT JOIN public.players p ON p.id = tr.player_id
      WHERE tr.team_id = v_parent.team1_id AND tr.player_id = v_pid AND tr.is_active = true
      LIMIT 1;

      IF v_gender = 'male' THEN v_a_males := v_a_males + 1; END IF;
      IF v_gender = 'female' THEN v_a_females := v_a_females + 1; END IF;

      IF v_cat_type_lc IN ('mens_doubles', 'mens_singles') AND v_gender = 'female' THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'GENDER_MISMATCH',
          'side', 'a',
          'player_id', v_pid,
          'message', v_name || ' (Nữ) được xếp vào nội dung Nam.'
        ));
      ELSIF v_cat_type_lc IN ('womens_doubles', 'womens_singles') AND v_gender = 'male' THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'GENDER_MISMATCH',
          'side', 'a',
          'player_id', v_pid,
          'message', v_name || ' (Nam) được xếp vào nội dung Nữ.'
        ));
      END IF;

      IF v_is_mlb AND NOT v_sub.is_tiebreaker AND v_cat_type_lc IN ('mens_doubles', 'womens_doubles', 'mixed_doubles') THEN
        SELECT COUNT(*)::int INTO v_other_count
        FROM public.team_sub_matches sm
        WHERE sm.parent_match_id = v_sub.parent_match_id
          AND sm.id <> v_sub.id
          AND sm.is_tiebreaker = false
          AND sm.status <> 'cancelled'
          AND sm.category_type IN ('mens_doubles', 'womens_doubles', 'mixed_doubles')
          AND v_pid = ANY(sm.team_a_player_ids);

        IF v_other_count >= v_max_doubles THEN
          v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
            'code', 'MAX_DOUBLES_EXCEEDED',
            'side', 'a',
            'player_id', v_pid,
            'message', v_name || ' đã đánh ' || v_other_count || ' trận đôi (giới hạn ' || v_max_doubles || ').'
          ));
        END IF;
      END IF;
    END LOOP;

    -- Gender counts for team B
    FOREACH v_pid IN ARRAY v_b_ids LOOP
      SELECT COALESCE(NULLIF(BTRIM(tr.player_name), ''), p.name, 'VĐV'),
             LOWER(COALESCE(tr.gender::text, p.gender::text, ''))
      INTO v_name, v_gender
      FROM public.team_roster tr
      LEFT JOIN public.players p ON p.id = tr.player_id
      WHERE tr.team_id = v_parent.team2_id AND tr.player_id = v_pid AND tr.is_active = true
      LIMIT 1;

      IF v_gender = 'male' THEN v_b_males := v_b_males + 1; END IF;
      IF v_gender = 'female' THEN v_b_females := v_b_females + 1; END IF;

      IF v_cat_type_lc IN ('mens_doubles', 'mens_singles') AND v_gender = 'female' THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'GENDER_MISMATCH',
          'side', 'b',
          'player_id', v_pid,
          'message', v_name || ' (Nữ) được xếp vào nội dung Nam.'
        ));
      ELSIF v_cat_type_lc IN ('womens_doubles', 'womens_singles') AND v_gender = 'male' THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'GENDER_MISMATCH',
          'side', 'b',
          'player_id', v_pid,
          'message', v_name || ' (Nam) được xếp vào nội dung Nữ.'
        ));
      END IF;

      IF v_is_mlb AND NOT v_sub.is_tiebreaker AND v_cat_type_lc IN ('mens_doubles', 'womens_doubles', 'mixed_doubles') THEN
        SELECT COUNT(*)::int INTO v_other_count
        FROM public.team_sub_matches sm
        WHERE sm.parent_match_id = v_sub.parent_match_id
          AND sm.id <> v_sub.id
          AND sm.is_tiebreaker = false
          AND sm.status <> 'cancelled'
          AND sm.category_type IN ('mens_doubles', 'womens_doubles', 'mixed_doubles')
          AND v_pid = ANY(sm.team_b_player_ids);

        IF v_other_count >= v_max_doubles THEN
          v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
            'code', 'MAX_DOUBLES_EXCEEDED',
            'side', 'b',
            'player_id', v_pid,
            'message', v_name || ' đã đánh ' || v_other_count || ' trận đôi (giới hạn ' || v_max_doubles || ').'
          ));
        END IF;
      END IF;
    END LOOP;

    IF v_cat_type_lc = 'mixed_doubles' THEN
      IF COALESCE(array_length(v_a_ids, 1), 0) = 2 AND (v_a_males = 2 OR v_a_females = 2) THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'GENDER_MISMATCH',
          'side', 'a',
          'message', 'Cặp Đội A chưa phải 1 Nam – 1 Nữ cho nội dung Đôi Nam Nữ.'
        ));
      END IF;
      IF COALESCE(array_length(v_b_ids, 1), 0) = 2 AND (v_b_males = 2 OR v_b_females = 2) THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'GENDER_MISMATCH',
          'side', 'b',
          'message', 'Cặp Đội B chưa phải 1 Nam – 1 Nữ cho nội dung Đôi Nam Nữ.'
        ));
      END IF;
    END IF;

    IF v_cat_type_lc IN ('mens_doubles', 'womens_doubles', 'mixed_doubles') THEN
      IF COALESCE(array_length(v_a_ids, 1), 0) = 1 THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'INCOMPLETE_LINEUP',
          'side', 'a',
          'message', 'Đội A mới chọn 1/2 VĐV cho nội dung đôi.'
        ));
      END IF;
      IF COALESCE(array_length(v_b_ids, 1), 0) = 1 THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'INCOMPLETE_LINEUP',
          'side', 'b',
          'message', 'Đội B mới chọn 1/2 VĐV cho nội dung đôi.'
        ));
      END IF;
    END IF;
  ELSIF v_lineup_mode = 'dreambreaker' THEN
    FOREACH v_pid IN ARRAY v_a_ids LOOP
      SELECT LOWER(COALESCE(tr.gender::text, p.gender::text, ''))
      INTO v_gender
      FROM public.team_roster tr
      LEFT JOIN public.players p ON p.id = tr.player_id
      WHERE tr.team_id = v_parent.team1_id AND tr.player_id = v_pid AND tr.is_active = true
      LIMIT 1;
      IF v_gender = 'male' THEN v_a_males := v_a_males + 1; END IF;
      IF v_gender = 'female' THEN v_a_females := v_a_females + 1; END IF;
    END LOOP;

    FOREACH v_pid IN ARRAY v_b_ids LOOP
      SELECT LOWER(COALESCE(tr.gender::text, p.gender::text, ''))
      INTO v_gender
      FROM public.team_roster tr
      LEFT JOIN public.players p ON p.id = tr.player_id
      WHERE tr.team_id = v_parent.team2_id AND tr.player_id = v_pid AND tr.is_active = true
      LIMIT 1;
      IF v_gender = 'male' THEN v_b_males := v_b_males + 1; END IF;
      IF v_gender = 'female' THEN v_b_females := v_b_females + 1; END IF;
    END LOOP;

    IF v_req_balanced_db THEN
      IF COALESCE(array_length(v_a_ids, 1), 0) = 4 AND (v_a_males + v_a_females) = 4 AND (v_a_males <> 2 OR v_a_females <> 2) THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'GENDER_MISMATCH',
          'side', 'a',
          'message', 'Đội A Dream Breaker chưa cân bằng 2 Nam – 2 Nữ (' || v_a_males || ' Nam, ' || v_a_females || ' Nữ).'
        ));
      END IF;
      IF COALESCE(array_length(v_b_ids, 1), 0) = 4 AND (v_b_males + v_b_females) = 4 AND (v_b_males <> 2 OR v_b_females <> 2) THEN
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', 'GENDER_MISMATCH',
          'side', 'b',
          'message', 'Đội B Dream Breaker chưa cân bằng 2 Nam – 2 Nữ (' || v_b_males || ' Nam, ' || v_b_females || ' Nữ).'
        ));
      END IF;
    END IF;

    IF COALESCE(array_length(v_a_ids, 1), 0) BETWEEN 1 AND 3 THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
        'code', 'INCOMPLETE_LINEUP',
        'side', 'a',
        'message', 'Đội A mới xếp ' || array_length(v_a_ids, 1) || '/4 VĐV Dream Breaker.'
      ));
    END IF;
    IF COALESCE(array_length(v_b_ids, 1), 0) BETWEEN 1 AND 3 THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
        'code', 'INCOMPLETE_LINEUP',
        'side', 'b',
        'message', 'Đội B mới xếp ' || array_length(v_b_ids, 1) || '/4 VĐV Dream Breaker.'
      ));
    END IF;
  END IF;

  -- Soft warning gate: return warnings for confirmation without mutating DB
  IF jsonb_array_length(v_warnings) > 0 AND NOT COALESCE(p_override_warnings, false) THEN
    RETURN jsonb_build_object(
      'saved', false,
      'requires_override', true,
      'warnings', v_warnings
    );
  END IF;

  v_before_a := COALESCE(v_sub.team_a_player_ids, '{}'::uuid[]);
  v_before_b := COALESCE(v_sub.team_b_player_ids, '{}'::uuid[]);

  -- Safely sync live_state.positions without touching scores
  v_live := v_sub.live_state;
  IF v_live IS NOT NULL AND jsonb_typeof(v_live) = 'object' THEN
    IF v_live ? 'positions' AND jsonb_typeof(v_live -> 'positions') = 'object' THEN
      IF COALESCE(array_length(v_a_ids, 1), 0) >= 1 THEN
        v_live := jsonb_set(v_live, '{positions,a,right_player_id}', to_jsonb(v_a_ids[1]::text), true);
        IF COALESCE(array_length(v_a_ids, 1), 0) >= 2 THEN
          v_live := jsonb_set(v_live, '{positions,a,left_player_id}', to_jsonb(v_a_ids[2]::text), true);
        END IF;
      END IF;
      IF COALESCE(array_length(v_b_ids, 1), 0) >= 1 THEN
        v_live := jsonb_set(v_live, '{positions,b,right_player_id}', to_jsonb(v_b_ids[1]::text), true);
        IF COALESCE(array_length(v_b_ids, 1), 0) >= 2 THEN
          v_live := jsonb_set(v_live, '{positions,b,left_player_id}', to_jsonb(v_b_ids[2]::text), true);
        END IF;
      END IF;
    END IF;
    IF v_lineup_mode = 'dreambreaker' THEN
      IF COALESCE(array_length(v_a_ids, 1), 0) > 0 THEN
        v_live := jsonb_set(v_live, '{dreambreaker_order_a}', to_jsonb(v_a_ids), true);
      END IF;
      IF COALESCE(array_length(v_b_ids, 1), 0) > 0 THEN
        v_live := jsonb_set(v_live, '{dreambreaker_order_b}', to_jsonb(v_b_ids), true);
      END IF;
    END IF;
  END IF;

  v_new_version := COALESCE(v_sub.version, 1) + 1;

  UPDATE public.team_sub_matches
  SET team_a_player_ids = v_a_ids,
      team_b_player_ids = v_b_ids,
      lineup_metadata = v_meta,
      lineup_updated_by_role = v_caller_role,
      lineup_updated_at = now(),
      live_state = v_live,
      version = v_new_version,
      updated_at = now()
  WHERE id = p_sub_match_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_club_id,
    v_sub.tournament_id,
    auth.uid(),
    'team_sub_match_lineup_updated',
    'team_sub_match',
    p_sub_match_id,
    jsonb_build_object(
      'parent_match_id', v_sub.parent_match_id,
      'sub_code', v_sub.sub_code,
      'lineup_mode', v_lineup_mode,
      'role', v_caller_role,
      'actor_label', v_caller_label,
      'before_team_a_player_ids', to_jsonb(v_before_a),
      'before_team_b_player_ids', to_jsonb(v_before_b),
      'after_team_a_player_ids', to_jsonb(v_a_ids),
      'after_team_b_player_ids', to_jsonb(v_b_ids),
      'override_warnings', COALESCE(p_override_warnings, false),
      'warnings', v_warnings,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'saved', true,
    'requires_override', false,
    'warnings', v_warnings,
    'sub_match_id', p_sub_match_id,
    'new_version', v_new_version,
    'team_a_player_ids', to_jsonb(v_a_ids),
    'team_b_player_ids', to_jsonb(v_b_ids),
    'lineup_metadata', v_meta,
    'lineup_updated_by_role', v_caller_role,
    'lineup_updated_at', now()
  );
END;
$$;

-- 4. RPC: referee_or_btc_substitute_player
-- Hot Time-out substitution for team_sub_match, Dream Breaker, and Team Battle segments.
-- Updates player arrays, lineup_metadata (order_a/b & segments), live_state positions & server
-- WITHOUT resetting scores, appends substitution_logs, writes audit_logs.
CREATE OR REPLACE FUNCTION public.referee_or_btc_substitute_player(
  p_sub_match_id UUID,
  p_side TEXT,
  p_player_out_id UUID,
  p_player_in_id UUID,
  p_segment_order INT DEFAULT NULL,
  p_referee_token TEXT DEFAULT NULL,
  p_referee_pin TEXT DEFAULT NULL,
  p_note TEXT DEFAULT NULL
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
  v_is_btc BOOLEAN := false;
  v_caller_role TEXT := 'referee';
  v_caller_label TEXT := 'Trọng tài';
  v_auth_res JSONB;
  v_team_id UUID;
  v_current_ids UUID[];
  v_next_ids UUID[] := '{}'::uuid[];
  v_pid UUID;
  v_replaced BOOLEAN := false;
  v_out_name TEXT;
  v_in_name TEXT;
  v_meta JSONB;
  v_order_key TEXT;
  v_order_arr JSONB;
  v_next_order JSONB := '[]'::jsonb;
  v_elem TEXT;
  v_segments JSONB;
  v_next_segments JSONB := '[]'::jsonb;
  v_seg JSONB;
  v_seg_key TEXT;
  v_seg_arr JSONB;
  v_next_seg_arr JSONB;
  v_seg_order_val INT;
  v_live JSONB;
  v_clean_note TEXT := NULLIF(BTRIM(COALESCE(p_note, '')), '');
  v_log_entry JSONB;
  v_new_version INT;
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

  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = v_sub.parent_match_id;

  SELECT c.*, t.club_id INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_sub.event_id;

  v_club_id := COALESCE(v_sub.club_id, v_cat.club_id);

  -- Dual auth check
  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_organizer(v_sub.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_club_id IS NOT NULL AND (public.is_club_staff(v_club_id) OR public.is_club_admin(v_club_id)))
    OR public.is_platform_admin()
  ) THEN
    v_is_btc := true;
    v_caller_role := 'btc';
    v_caller_label := 'BTC';
  ELSE
    BEGIN
      v_auth_res := public._assert_referee_court_access(
        v_sub.tournament_id,
        v_sub.court_id,
        p_referee_token,
        p_referee_pin
      );
      IF COALESCE((v_auth_res ->> 'is_staff')::boolean, false) THEN
        v_is_btc := true;
        v_caller_role := 'btc';
        v_caller_label := 'BTC';
      ELSE
        v_caller_role := 'referee';
        v_caller_label := COALESCE(NULLIF(BTRIM(v_auth_res ->> 'referee_label'), ''), 'Trọng tài');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'FORBIDDEN_LINEUP_EDIT';
    END;
  END IF;

  IF v_sub.status = 'cancelled' THEN
    RAISE EXCEPTION 'LINEUP_MATCH_CANCELLED';
  END IF;

  IF v_sub.status IN ('confirmed', 'walkover') THEN
    IF NOT v_is_btc THEN
      RAISE EXCEPTION 'LINEUP_LOCKED_AFTER_CONFIRM';
    END IF;
    IF v_clean_note IS NULL OR LENGTH(v_clean_note) < 3 THEN
      RAISE EXCEPTION 'REASON_REQUIRED_FOR_CONFIRMED_EDIT';
    END IF;
  END IF;

  v_team_id := CASE WHEN p_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
  v_current_ids := CASE WHEN p_side = 'a' THEN COALESCE(v_sub.team_a_player_ids, '{}'::uuid[]) ELSE COALESCE(v_sub.team_b_player_ids, '{}'::uuid[]) END;

  SELECT COALESCE(NULLIF(BTRIM(tr.player_name), ''), p.name, 'VĐV')
  INTO v_out_name
  FROM public.team_roster tr
  LEFT JOIN public.players p ON p.id = tr.player_id
  WHERE tr.team_id = v_team_id
    AND tr.player_id = p_player_out_id
  LIMIT 1;

  SELECT COALESCE(NULLIF(BTRIM(tr.player_name), ''), p.name, 'VĐV')
  INTO v_in_name
  FROM public.team_roster tr
  LEFT JOIN public.players p ON p.id = tr.player_id
  WHERE tr.team_id = v_team_id
    AND tr.player_id = p_player_in_id
    AND tr.is_active = true
  LIMIT 1;

  IF v_in_name IS NULL THEN
    RAISE EXCEPTION 'PLAYER_IN_NOT_IN_TEAM_ROSTER';
  END IF;

  -- Replace in top-level array
  FOREACH v_pid IN ARRAY v_current_ids LOOP
    IF v_pid = p_player_out_id THEN
      IF NOT (p_player_in_id = ANY(v_next_ids)) THEN
        v_next_ids := array_append(v_next_ids, p_player_in_id);
      END IF;
      v_replaced := true;
    ELSE
      v_next_ids := array_append(v_next_ids, v_pid);
    END IF;
  END LOOP;

  -- Replace in lineup_metadata (Dream Breaker order_a / order_b & Team Battle segments)
  v_meta := COALESCE(v_sub.lineup_metadata, '{}'::jsonb);
  v_order_key := CASE WHEN p_side = 'a' THEN 'order_a' ELSE 'order_b' END;
  IF v_meta ? v_order_key AND jsonb_typeof(v_meta -> v_order_key) = 'array' THEN
    v_order_arr := v_meta -> v_order_key;
    v_next_order := '[]'::jsonb;
    FOR v_elem IN SELECT jsonb_array_elements_text(v_order_arr) LOOP
      IF v_elem = p_player_out_id::text THEN
        v_next_order := v_next_order || jsonb_build_array(p_player_in_id::text);
        v_replaced := true;
      ELSE
        v_next_order := v_next_order || jsonb_build_array(v_elem);
      END IF;
    END LOOP;
    v_meta := jsonb_set(v_meta, ARRAY[v_order_key], v_next_order, true);
  END IF;

  v_seg_key := CASE WHEN p_side = 'a' THEN 'team_a_player_ids' ELSE 'team_b_player_ids' END;
  IF v_meta ? 'segments' AND jsonb_typeof(v_meta -> 'segments') = 'array' THEN
    v_segments := v_meta -> 'segments';
    v_next_segments := '[]'::jsonb;
    FOR v_seg IN SELECT jsonb_array_elements(v_segments) LOOP
      v_seg_order_val := NULL;
      IF v_seg ? 'segment_order' THEN
        BEGIN
          v_seg_order_val := (v_seg ->> 'segment_order')::int;
        EXCEPTION WHEN OTHERS THEN
          v_seg_order_val := NULL;
        END;
      END IF;

      IF (p_segment_order IS NULL OR v_seg_order_val = p_segment_order)
         AND v_seg ? v_seg_key
         AND jsonb_typeof(v_seg -> v_seg_key) = 'array' THEN
        v_seg_arr := v_seg -> v_seg_key;
        v_next_seg_arr := '[]'::jsonb;
        FOR v_elem IN SELECT jsonb_array_elements_text(v_seg_arr) LOOP
          IF v_elem = p_player_out_id::text THEN
            v_next_seg_arr := v_next_seg_arr || jsonb_build_array(p_player_in_id::text);
            v_replaced := true;
          ELSE
            v_next_seg_arr := v_next_seg_arr || jsonb_build_array(v_elem);
          END IF;
        END LOOP;
        v_seg := jsonb_set(v_seg, ARRAY[v_seg_key], v_next_seg_arr, true);
      END IF;

      v_next_segments := v_next_segments || jsonb_build_array(v_seg);
    END LOOP;
    v_meta := jsonb_set(v_meta, '{segments}', v_next_segments, true);
  END IF;

  IF NOT v_replaced THEN
    RAISE EXCEPTION 'PLAYER_OUT_NOT_ON_COURT';
  END IF;

  -- Safely sync live_state without resetting score
  v_live := v_sub.live_state;
  IF v_live IS NOT NULL AND jsonb_typeof(v_live) = 'object' THEN
    IF (v_live #>> ARRAY['positions', p_side, 'right_player_id']) = p_player_out_id::text THEN
      v_live := jsonb_set(v_live, ARRAY['positions', p_side, 'right_player_id'], to_jsonb(p_player_in_id::text), true);
    END IF;
    IF (v_live #>> ARRAY['positions', p_side, 'left_player_id']) = p_player_out_id::text THEN
      v_live := jsonb_set(v_live, ARRAY['positions', p_side, 'left_player_id'], to_jsonb(p_player_in_id::text), true);
    END IF;
    IF (v_live ->> 'active_server_player_id') = p_player_out_id::text THEN
      v_live := jsonb_set(v_live, '{active_server_player_id}', to_jsonb(p_player_in_id::text), true);
    END IF;
    IF v_live ? v_order_key AND jsonb_typeof(v_live -> v_order_key) = 'array' THEN
      v_live := jsonb_set(v_live, ARRAY[v_order_key], v_meta -> v_order_key, true);
    END IF;
    IF v_live ? ('dreambreaker_' || v_order_key) AND jsonb_typeof(v_live -> ('dreambreaker_' || v_order_key)) = 'array' AND v_meta ? v_order_key THEN
      v_live := jsonb_set(v_live, ARRAY['dreambreaker_' || v_order_key], v_meta -> v_order_key, true);
    END IF;
  END IF;

  v_log_entry := jsonb_build_object(
    'timestamp', now(),
    'side', p_side,
    'player_out_id', p_player_out_id,
    'player_out_name', COALESCE(v_out_name, 'VĐV'),
    'player_in_id', p_player_in_id,
    'player_in_name', v_in_name,
    'segment_order', p_segment_order,
    'confirmed_by', v_caller_label,
    'role', v_caller_role,
    'note', v_clean_note
  );

  v_new_version := COALESCE(v_sub.version, 1) + 1;

  UPDATE public.team_sub_matches
  SET team_a_player_ids = CASE WHEN p_side = 'a' THEN v_next_ids ELSE team_a_player_ids END,
      team_b_player_ids = CASE WHEN p_side = 'b' THEN v_next_ids ELSE team_b_player_ids END,
      lineup_metadata = v_meta,
      lineup_updated_by_role = v_caller_role,
      lineup_updated_at = now(),
      live_state = v_live,
      substitution_logs = COALESCE(substitution_logs, '[]'::jsonb) || jsonb_build_array(v_log_entry),
      version = v_new_version,
      updated_at = now()
  WHERE id = p_sub_match_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_club_id,
    v_sub.tournament_id,
    auth.uid(),
    'team_sub_match_substitution',
    'team_sub_match',
    p_sub_match_id,
    v_log_entry || jsonb_build_object(
      'parent_match_id', v_sub.parent_match_id,
      'sub_code', v_sub.sub_code
    )
  );

  RETURN jsonb_build_object(
    'substituted', true,
    'sub_match_id', p_sub_match_id,
    'new_version', v_new_version,
    'team_a_player_ids', CASE WHEN p_side = 'a' THEN to_jsonb(v_next_ids) ELSE to_jsonb(COALESCE(v_sub.team_a_player_ids, '{}'::uuid[])) END,
    'team_b_player_ids', CASE WHEN p_side = 'b' THEN to_jsonb(v_next_ids) ELSE to_jsonb(COALESCE(v_sub.team_b_player_ids, '{}'::uuid[])) END,
    'lineup_metadata', v_meta,
    'log_entry', v_log_entry
  );
END;
$$;

-- Grants
GRANT EXECUTE ON FUNCTION public.get_team_sub_match_lineup_context(UUID, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_team_sub_match_lineup(UUID, UUID[], UUID[], JSONB, TEXT, TEXT, BOOLEAN, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.referee_or_btc_substitute_player(UUID, TEXT, UUID, UUID, INT, TEXT, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
