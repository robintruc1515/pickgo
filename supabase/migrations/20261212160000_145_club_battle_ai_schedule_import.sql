-- ============================================================================
-- Migration 145: AI Schedule Importer RPC (`sync_club_battle_imported_schedule`)
-- ============================================================================
-- 100% additive-only:
--   - Adds `public.sync_club_battle_imported_schedule(...)` (SECURITY DEFINER)
--     exclusively for `club_vs_club_battle` events.
--   - Preserves all `in_progress`, `submitted`, `confirmed`, `walkover` matches.
--   - Soft-cancels unplayed Part 1 sub-matches in `replace_unplayed` mode.
--   - Optionally creates missing courts in `public.courts`.
--   - Keeps/restores or soft-cancels unplayed Part 2 Team Battle (`TEAM_BATTLE_75`).
--   - Recomputes parent summary via `public._recompute_club_battle_parent(...)`
--     and writes a strict-UUID `public.audit_logs` record.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.sync_club_battle_imported_schedule(
  p_tournament_id          UUID,
  p_mode                   TEXT DEFAULT 'replace_unplayed',
  p_matches                JSONB DEFAULT '[]'::jsonb,
  p_keep_part2_team_battle BOOLEAN DEFAULT true,
  p_create_missing_courts  JSONB DEFAULT '[]'::jsonb,
  p_source_note            TEXT DEFAULT 'AI Import (Image/Excel)',
  p_event_id               UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid              UUID := (SELECT auth.uid());
  v_now              TIMESTAMPTZ := now();
  v_mode             TEXT := LOWER(BTRIM(COALESCE(p_mode, 'replace_unplayed')));
  v_clean_note       TEXT := COALESCE(NULLIF(LEFT(BTRIM(COALESCE(p_source_note, '')), 200), ''), 'AI Import (Image/Excel)');
  v_cat              RECORD;
  v_cfg              JSONB;
  v_parent_id        UUID;
  v_team_a           RECORD;
  v_team_b           RECORD;
  v_court_name_in    TEXT;
  v_max_court_order  INT := 0;
  v_created_courts   INT := 0;
  v_sub              RECORD;
  v_cancelled_count  INT := 0;
  v_preserved_count  INT := 0;
  v_inserted_count   INT := 0;
  v_seq              INT := 0;
  v_m                JSONB;
  v_cat_code         TEXT;
  v_cat_type         TEXT;
  v_pts              INT;
  v_a_pids           UUID[];
  v_b_pids           UUID[];
  v_court_id         UUID;
  v_court_name_match TEXT;
  v_sched_at         TIMESTAMPTZ;
  v_label            TEXT;
  v_tb               RECORD;
  v_tb_started       BOOLEAN := false;
  v_tb_target        INT := 75;
  v_tb_bonus         INT := 5;
  v_summary          JSONB;
  v_cancel_seq       INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_tournament_id IS NULL THEN
    RAISE EXCEPTION 'TOURNAMENT_REQUIRED';
  END IF;

  IF v_mode NOT IN ('replace_unplayed', 'append_only') THEN
    RAISE EXCEPTION 'INVALID_IMPORT_MODE: %', v_mode;
  END IF;

  IF p_matches IS NULL OR jsonb_typeof(p_matches) <> 'array' OR jsonb_array_length(p_matches) = 0 THEN
    RAISE EXCEPTION 'IMPORT_MATCHES_EMPTY';
  END IF;

  IF p_event_id IS NOT NULL THEN
    SELECT c.*, t.club_id, t.court_count
    INTO v_cat
    FROM public.categories c
    JOIN public.tournaments t ON t.id = c.tournament_id
    WHERE c.id = p_event_id
      AND c.tournament_id = p_tournament_id
    FOR UPDATE OF t, c;
  ELSE
    SELECT c.*, t.club_id, t.court_count
    INTO v_cat
    FROM public.categories c
    JOIN public.tournaments t ON t.id = c.tournament_id
    WHERE c.tournament_id = p_tournament_id
      AND (
        c.format::text = 'club_dual_meet'
        OR COALESCE((c.club_battle_config ->> 'enabled')::boolean, false) = true
        OR (
          COALESCE((c.team_battle_config ->> 'enabled')::boolean, false) = true
          AND COALESCE(c.team_battle_config ->> 'format_preset', '') = 'club_vs_club_battle'
        )
      )
    ORDER BY c.created_at ASC
    LIMIT 1
    FOR UPDATE OF t, c;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_platform_admin()
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_cfg := COALESCE(v_cat.club_battle_config, v_cat.team_battle_config, '{}'::jsonb);
  IF NOT (
    v_cat.format::text = 'club_dual_meet'
    OR COALESCE((v_cfg ->> 'enabled')::boolean, false)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_FORMAT';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('club-battle-import-' || v_cat.id::text));

  -- 1. Create missing courts if requested
  IF p_create_missing_courts IS NOT NULL
     AND jsonb_typeof(p_create_missing_courts) = 'array'
     AND jsonb_array_length(p_create_missing_courts) > 0 THEN
    SELECT COALESCE(MAX(display_order), -1)
    INTO v_max_court_order
    FROM public.courts
    WHERE tournament_id = p_tournament_id;

    FOR v_court_name_in IN
      SELECT DISTINCT NULLIF(LEFT(BTRIM(val), 60), '')
      FROM jsonb_array_elements_text(p_create_missing_courts) AS val
    LOOP
      CONTINUE WHEN v_court_name_in IS NULL;
      IF NOT EXISTS (
        SELECT 1
        FROM public.courts c
        WHERE c.tournament_id = p_tournament_id
          AND lower(trim(c.name)) = lower(trim(v_court_name_in))
      ) THEN
        v_max_court_order := v_max_court_order + 1;
        INSERT INTO public.courts (
          tournament_id,
          name,
          display_order,
          is_active,
          status
        )
        VALUES (
          p_tournament_id,
          v_court_name_in,
          v_max_court_order,
          true,
          'active'
        );
        v_created_courts := v_created_courts + 1;
      END IF;
    END LOOP;

    IF v_created_courts > 0 THEN
      UPDATE public.tournaments
      SET court_count = GREATEST(
        COALESCE(court_count, 1),
        (SELECT COUNT(*)::int FROM public.courts WHERE tournament_id = p_tournament_id AND COALESCE(is_active, true) = true)
      )
      WHERE id = p_tournament_id;
    END IF;
  END IF;

  -- 2. Find or create parent Team Match
  SELECT id INTO v_parent_id
  FROM public.matches
  WHERE category_id = v_cat.id
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF v_parent_id IS NULL THEN
    SELECT id, name INTO v_team_a
    FROM public.teams
    WHERE category_id = v_cat.id AND withdrawn = false
    ORDER BY seed ASC NULLS LAST, created_at ASC
    LIMIT 1;

    SELECT id, name INTO v_team_b
    FROM public.teams
    WHERE category_id = v_cat.id AND withdrawn = false AND id <> v_team_a.id
    ORDER BY seed ASC NULLS LAST, created_at ASC
    LIMIT 1;

    IF v_team_a.id IS NULL OR v_team_b.id IS NULL THEN
      RAISE EXCEPTION 'CLUB_BATTLE_REQUIRES_TWO_TEAMS';
    END IF;

    INSERT INTO public.matches (
      category_id, tournament_id, round, match_index, team1_id, team2_id, status,
      standings_points_a, standings_points_b, lineup_state
    )
    VALUES (
      v_cat.id,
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

  -- 3. Shift existing slot_order temporarily to avoid UNIQUE(parent_match_id, slot_order) collisions
  UPDATE public.team_sub_matches
  SET slot_order = slot_order + 10000
  WHERE parent_match_id = v_parent_id;

  -- 4. Handle existing Part 1 sub-matches: soft-cancel unplayed in `replace_unplayed`, preserve active/done
  FOR v_sub IN
    SELECT *
    FROM public.team_sub_matches
    WHERE parent_match_id = v_parent_id
      AND sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11')
    ORDER BY slot_order ASC
    FOR UPDATE
  LOOP
    IF v_sub.status IN ('in_progress', 'submitted', 'confirmed', 'walkover') THEN
      v_seq := v_seq + 1;
      v_preserved_count := v_preserved_count + 1;
      UPDATE public.team_sub_matches
      SET slot_order = v_seq,
          updated_at = v_now
      WHERE id = v_sub.id;
    ELSIF v_sub.status = 'cancelled' THEN
      NULL; -- renumbered cleanly at the tail below
    ELSIF v_mode = 'replace_unplayed' THEN
      v_cancelled_count := v_cancelled_count + 1;
      UPDATE public.team_sub_matches
      SET status = 'cancelled',
          court_id = NULL,
          scheduled_at = NULL,
          calling_started_at = NULL,
          cancelled_reason = v_clean_note,
          cancelled_by = v_uid,
          cancelled_at = v_now,
          live_state = COALESCE(live_state, '{}'::jsonb) || jsonb_build_object(
            'cancel_reason', v_clean_note,
            'cancelled_at', v_now,
            'cancelled_by', v_uid
          ),
          version = COALESCE(version, 1) + 1,
          updated_at = v_now
      WHERE id = v_sub.id;
    ELSE
      -- append_only keeps existing scheduled/pending Part 1 matches
      v_seq := v_seq + 1;
      v_preserved_count := v_preserved_count + 1;
      UPDATE public.team_sub_matches
      SET slot_order = v_seq,
          updated_at = v_now
      WHERE id = v_sub.id;
    END IF;
  END LOOP;

  -- 5. Insert imported Part 1 matches
  FOR v_m IN
    SELECT value
    FROM jsonb_array_elements(p_matches) AS value
    ORDER BY COALESCE(NULLIF(value ->> 'match_order', '')::int, 999999) ASC
  LOOP
    v_seq := v_seq + 1;
    v_inserted_count := v_inserted_count + 1;

    v_cat_code := UPPER(BTRIM(COALESCE(v_m ->> 'category', 'MD')));
    IF v_cat_code NOT IN ('MD', 'WD', 'XD', 'MS', 'WS') THEN
      v_cat_code := 'MD';
    END IF;

    v_cat_type := CASE v_cat_code
      WHEN 'MD' THEN 'mens_doubles'
      WHEN 'WD' THEN 'womens_doubles'
      WHEN 'XD' THEN 'mixed_doubles'
      WHEN 'MS' THEN 'mens_singles'
      ELSE 'womens_singles'
    END;

    v_pts := GREATEST(1, COALESCE((
      SELECT (cat_el ->> 'points_per_win')::int
      FROM jsonb_array_elements(public._resolve_club_battle_part1_categories(v_cfg)) AS cat_el
      WHERE cat_el ->> 'code' = v_cat_code
      LIMIT 1
    ), 1));

    SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[])
    INTO v_a_pids
    FROM jsonb_array_elements_text(COALESCE(v_m -> 'team_a_player_ids', '[]'::jsonb)) AS e
    WHERE NULLIF(BTRIM(e), '') IS NOT NULL;

    SELECT COALESCE(array_agg(e::uuid), '{}'::uuid[])
    INTO v_b_pids
    FROM jsonb_array_elements_text(COALESCE(v_m -> 'team_b_player_ids', '[]'::jsonb)) AS e
    WHERE NULLIF(BTRIM(e), '') IS NOT NULL;

    v_court_id := NULL;
    IF NULLIF(BTRIM(COALESCE(v_m ->> 'court_id', '')), '') IS NOT NULL THEN
      SELECT id INTO v_court_id
      FROM public.courts
      WHERE id = (v_m ->> 'court_id')::uuid
        AND tournament_id = p_tournament_id
      LIMIT 1;
    END IF;

    IF v_court_id IS NULL THEN
      v_court_name_match := NULLIF(BTRIM(COALESCE(v_m ->> 'court_name', '')), '');
      IF v_court_name_match IS NOT NULL THEN
        SELECT id INTO v_court_id
        FROM public.courts
        WHERE tournament_id = p_tournament_id
          AND lower(trim(name)) = lower(trim(v_court_name_match))
        ORDER BY display_order ASC
        LIMIT 1;
      END IF;
    END IF;

    v_sched_at := NULLIF(BTRIM(COALESCE(v_m ->> 'scheduled_at', '')), '')::timestamptz;
    v_label := COALESCE(
      NULLIF(BTRIM(COALESCE(v_m ->> 'label', '')), ''),
      CASE v_cat_code
        WHEN 'MD' THEN 'Đôi nam'
        WHEN 'WD' THEN 'Đôi nữ'
        WHEN 'XD' THEN 'Đôi nam nữ'
        WHEN 'MS' THEN 'Đơn nam'
        ELSE 'Đơn nữ'
      END
    );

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
      scheduled_at,
      status,
      live_state
    )
    VALUES (
      v_parent_id,
      v_cat.id,
      v_cat.tournament_id,
      v_cat.club_id,
      v_seq,
      format('%s_IMP_%s', v_cat_code, lpad(v_seq::text, 2, '0')),
      v_label,
      v_cat_type,
      false,
      v_a_pids,
      v_b_pids,
      v_court_id,
      v_sched_at,
      'scheduled',
      jsonb_build_object(
        'points_per_win', v_pts,
        'category_code', v_cat_code,
        'imported', true
      )
    );
  END LOOP;

  -- 6. Handle Part 2 Team Battle (`TEAM_BATTLE_75`)
  v_tb_target := LEAST(100, GREATEST(20, COALESCE(NULLIF(v_cfg #>> '{part2_team_battle,target_score}', '')::int, 75)));
  v_tb_bonus := LEAST(20, GREATEST(1, COALESCE(NULLIF(v_cfg #>> '{part2_team_battle,bonus_points}', '')::int, 5)));

  SELECT * INTO v_tb
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent_id
    AND sub_code = 'TEAM_BATTLE_75'
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    v_tb_started := COALESCE(v_tb.score_a, 0) > 0
      OR COALESCE(v_tb.score_b, 0) > 0
      OR v_tb.status IN ('in_progress', 'submitted', 'confirmed', 'walkover');

    v_seq := v_seq + 1;

    IF p_keep_part2_team_battle THEN
      UPDATE public.team_sub_matches
      SET slot_order = v_seq,
          status = CASE WHEN v_tb.status = 'cancelled' THEN 'scheduled' ELSE v_tb.status END,
          cancelled_reason = NULL,
          cancelled_by = NULL,
          cancelled_at = NULL,
          updated_at = v_now
      WHERE id = v_tb.id;
    ELSIF NOT v_tb_started THEN
      UPDATE public.team_sub_matches
      SET slot_order = v_seq,
          status = 'cancelled',
          court_id = NULL,
          scheduled_at = NULL,
          cancelled_reason = v_clean_note,
          cancelled_by = v_uid,
          cancelled_at = v_now,
          updated_at = v_now
      WHERE id = v_tb.id;
    ELSE
      -- Keep started Team Battle intact
      UPDATE public.team_sub_matches
      SET slot_order = v_seq,
          updated_at = v_now
      WHERE id = v_tb.id;
    END IF;
  ELSIF p_keep_part2_team_battle THEN
    v_seq := v_seq + 1;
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
      status
    )
    VALUES (
      v_parent_id,
      v_cat.id,
      v_cat.tournament_id,
      v_cat.club_id,
      v_seq,
      'TEAM_BATTLE_75',
      format('🔥 Team Battle Rally %s điểm (+%sđ)', v_tb_target, v_tb_bonus),
      'team_battle_rally',
      false,
      '{}'::uuid[],
      '{}'::uuid[],
      'scheduled'
    );
  END IF;

  -- Sync `club_battle_config.part2_team_battle.enabled` safely
  IF NOT v_tb_started THEN
    UPDATE public.categories
    SET club_battle_config = jsonb_set(
      COALESCE(club_battle_config, v_cfg),
      '{part2_team_battle,enabled}',
      to_jsonb(p_keep_part2_team_battle),
      true
    )
    WHERE id = v_cat.id;
  END IF;

  -- Keep any EXTRA_RALLY_11 tiebreaker intact after TEAM_BATTLE_75
  UPDATE public.team_sub_matches
  SET slot_order = v_seq + 1
  WHERE parent_match_id = v_parent_id
    AND sub_code = 'EXTRA_RALLY_11';

  -- Renumber cancelled Part 1 rows cleanly at tail to preserve UNIQUE (parent_match_id, slot_order)
  FOR v_sub IN
    SELECT id
    FROM public.team_sub_matches
    WHERE parent_match_id = v_parent_id
      AND sub_code NOT IN ('TEAM_BATTLE_75', 'EXTRA_RALLY_11')
      AND status = 'cancelled'
    ORDER BY slot_order ASC
  LOOP
    v_cancel_seq := v_cancel_seq + 1;
    UPDATE public.team_sub_matches
    SET slot_order = v_seq + 100 + v_cancel_seq
    WHERE id = v_sub.id;
  END LOOP;

  -- 7. Recompute parent summary dynamically
  v_summary := public._recompute_club_battle_parent(v_parent_id);

  -- 8. Write audit_logs with strict UUID entity_id = p_tournament_id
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
    'import_club_battle_schedule',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'event_id', v_cat.id,
      'parent_match_id', v_parent_id,
      'mode', v_mode,
      'inserted_count', v_inserted_count,
      'cancelled_unplayed_count', v_cancelled_count,
      'preserved_count', v_preserved_count,
      'created_courts_count', v_created_courts,
      'keep_part2_team_battle', p_keep_part2_team_battle,
      'source_note', v_clean_note,
      'summary', v_summary
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'tournament_id', p_tournament_id,
    'event_id', v_cat.id,
    'parent_match_id', v_parent_id,
    'inserted_count', v_inserted_count,
    'cancelled_count', v_cancelled_count,
    'preserved_count', v_preserved_count,
    'created_courts_count', v_created_courts,
    'summary', v_summary
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_club_battle_imported_schedule(UUID, TEXT, JSONB, BOOLEAN, JSONB, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_club_battle_imported_schedule(UUID, TEXT, JSONB, BOOLEAN, JSONB, TEXT, UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
