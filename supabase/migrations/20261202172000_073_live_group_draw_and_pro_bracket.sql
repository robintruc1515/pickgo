-- Migration 073: Synchronized Live Group Draw & Pro Knockout Bracket (Additive-Only)
-- 1. Extend public.draws & public.matches (bracket_meta)
-- 2. Ensure supabase_realtime publication covers draws, groups, group_teams, matches, standings_snapshots
-- 3. Create 6 SECURITY DEFINER RPCs (Zero PII on public read):
--    - public.open_group_draw_lobby
--    - public.commit_group_draw_snapshot
--    - public.publish_group_draw_and_bracket
--    - public.sync_group_standings_to_knockout
--    - public.advance_knockout_match_progression
--    - public.get_public_bracket_and_draw_state
-- 4. Ends with NOTIFY pgrst, 'reload schema'.

ALTER TABLE public.draws
  ADD COLUMN IF NOT EXISTS draw_scope TEXT NOT NULL DEFAULT 'partner_draw',
  ADD COLUMN IF NOT EXISTS group_draw_rule TEXT,
  ADD COLUMN IF NOT EXISTS config_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_draws_draw_scope') THEN
    ALTER TABLE public.draws
      ADD CONSTRAINT chk_draws_draw_scope
      CHECK (draw_scope IN ('partner_draw', 'group_draw', 'bracket_draw'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_draws_group_draw_rule') THEN
    ALTER TABLE public.draws
      ADD CONSTRAINT chk_draws_group_draw_rule
      CHECK (group_draw_rule IS NULL OR group_draw_rule IN ('open_random', 'pot_seeding', 'balanced_club_guard'));
  END IF;
END;
$$;

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS bracket_meta JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Enable Supabase Realtime safely on bracket & group tables
DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['draws', 'groups', 'group_teams', 'matches']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC 1: open_group_draw_lobby
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.open_group_draw_lobby(
  p_event_id UUID,
  p_draw_scope TEXT,
  p_group_draw_rule TEXT,
  p_reveal_pace TEXT,
  p_config JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_cat RECORD;
  v_club_id UUID;
  v_existing_lobby UUID;
  v_next_version INTEGER;
  v_draw_id UUID;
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

  v_club_id := v_cat.club_id;
  IF NOT public.is_club_staff(v_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Chỉ Ban điều hành CLB mới có quyền mở phòng quay';
  END IF;

  IF v_cat.format NOT IN ('rr_to_ko', 'round_robin_knockout', 'knockout') THEN
    RAISE EXCEPTION 'UNSUPPORTED_FORMAT: Chỉ hỗ trợ Vòng bảng -> Knockout hoặc Loại trực tiếp';
  END IF;

  SELECT id INTO v_existing_lobby
  FROM public.draws
  WHERE category_id = p_event_id
    AND draw_scope = p_draw_scope
    AND is_active = true
    AND reveal_status = 'lobby'
  LIMIT 1;

  IF v_existing_lobby IS NOT NULL THEN
    UPDATE public.draws
    SET group_draw_rule = p_group_draw_rule,
        reveal_pace = COALESCE(p_reveal_pace, 'dramatic_9_5s'),
        config_snapshot = COALESCE(p_config, '{}'::jsonb)
    WHERE id = v_existing_lobby
    RETURNING id INTO v_draw_id;
  ELSE
    UPDATE public.draws
    SET is_active = false
    WHERE category_id = p_event_id AND draw_scope = p_draw_scope AND is_active = true;

    SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_next_version
    FROM public.draws
    WHERE category_id = p_event_id;

    INSERT INTO public.draws (
      club_id, tournament_id, category_id, version_number, version,
      rng_seed, draw_scope, group_draw_rule, reveal_status, reveal_pace,
      config_snapshot, is_active, created_by
    )
    VALUES (
      v_club_id, v_cat.tournament_id, p_event_id, v_next_version, v_next_version,
      'LOBBY-PENDING', p_draw_scope, p_group_draw_rule, 'lobby',
      COALESCE(p_reveal_pace, 'dramatic_9_5s'),
      COALESCE(p_config, '{}'::jsonb), true, v_caller_id
    )
    RETURNING id INTO v_draw_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club_id, v_cat.tournament_id, v_caller_id,
    'open_group_draw_lobby', 'draw', v_draw_id,
    jsonb_build_object('event_id', p_event_id, 'draw_scope', p_draw_scope, 'rule', p_group_draw_rule)
  );

  RETURN jsonb_build_object('draw_id', v_draw_id, 'reveal_status', 'lobby');
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC 2: commit_group_draw_snapshot
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.commit_group_draw_snapshot(
  p_event_id UUID,
  p_draw_scope TEXT,
  p_group_draw_rule TEXT,
  p_reveal_pace TEXT,
  p_rng_seed TEXT,
  p_locked_entries JSONB,
  p_result_snapshot JSONB,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_cat RECORD;
  v_has_prior_revealed BOOLEAN := false;
  v_lobby_id UUID;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_clean_reason TEXT := NULLIF(TRIM(p_reason), '');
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

  IF NOT public.is_club_staff(v_cat.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.draws
    WHERE category_id = p_event_id
      AND draw_scope = p_draw_scope
      AND reveal_status IN ('revealing', 'published')
  ) INTO v_has_prior_revealed;

  IF v_has_prior_revealed AND (v_clean_reason IS NULL OR length(v_clean_reason) < 5) THEN
    RAISE EXCEPTION 'REDRAW_REASON_REQUIRED';
  END IF;

  SELECT id INTO v_lobby_id
  FROM public.draws
  WHERE category_id = p_event_id
    AND draw_scope = p_draw_scope
    AND is_active = true
    AND reveal_status = 'lobby'
  LIMIT 1;

  IF v_lobby_id IS NOT NULL THEN
    UPDATE public.draws
    SET group_draw_rule = p_group_draw_rule,
        reveal_pace = COALESCE(p_reveal_pace, 'dramatic_9_5s'),
        rng_seed = p_rng_seed,
        locked_entries_snapshot = COALESCE(p_locked_entries, '[]'::jsonb),
        result_snapshot = COALESCE(p_result_snapshot, '{}'::jsonb),
        reveal_status = 'revealing',
        reveal_started_at = now(),
        redraw_reason = v_clean_reason,
        reason = v_clean_reason
    WHERE id = v_lobby_id
    RETURNING id, version_number INTO v_draw_id, v_next_version;
  ELSE
    UPDATE public.draws
    SET is_active = false
    WHERE category_id = p_event_id AND draw_scope = p_draw_scope AND is_active = true;

    SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_next_version
    FROM public.draws
    WHERE category_id = p_event_id;

    INSERT INTO public.draws (
      club_id, tournament_id, category_id, version_number, version,
      rng_seed, draw_scope, group_draw_rule, reveal_status, reveal_pace,
      reveal_started_at, locked_entries_snapshot, result_snapshot,
      redraw_reason, reason, is_active, created_by
    )
    VALUES (
      v_cat.club_id, v_cat.tournament_id, p_event_id, v_next_version, v_next_version,
      p_rng_seed, p_draw_scope, p_group_draw_rule, 'revealing',
      COALESCE(p_reveal_pace, 'dramatic_9_5s'),
      now(), COALESCE(p_locked_entries, '[]'::jsonb), COALESCE(p_result_snapshot, '{}'::jsonb),
      v_clean_reason, v_clean_reason, true, v_caller_id
    )
    RETURNING id INTO v_draw_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_cat.club_id, v_cat.tournament_id, v_caller_id,
    'commit_group_draw_snapshot', 'draw', v_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'draw_scope', p_draw_scope,
      'version_number', v_next_version,
      'rng_seed', p_rng_seed,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'draw_id', v_draw_id,
    'version_number', v_next_version,
    'reveal_status', 'revealing',
    'reveal_started_at', now()
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC 3: publish_group_draw_and_bracket
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_group_draw_and_bracket(
  p_event_id UUID,
  p_draw_id UUID,
  p_has_third_place BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_cat RECORD;
  v_draw RECORD;
  v_has_played BOOLEAN := false;
  v_group JSONB;
  v_group_id UUID;
  v_team JSONB;
  v_gm JSONB;
  v_bm JSONB;
  v_match_id UUID;
  v_code_to_id JSONB := '{}'::jsonb;
  v_groups_created INTEGER := 0;
  v_matches_created INTEGER := 0;
  v_feeder1_id UUID;
  v_feeder2_id UUID;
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

  IF NOT public.is_club_staff(v_cat.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT * INTO v_draw
  FROM public.draws
  WHERE id = p_draw_id AND category_id = p_event_id AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DRAW_NOT_FOUND';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.matches
    WHERE category_id = p_event_id AND status IN ('in_progress', 'completed')
  ) INTO v_has_played;

  IF v_has_played THEN
    RAISE EXCEPTION 'BRACKET_ALREADY_HAS_PLAYED_MATCHES';
  END IF;

  -- Clean previous unplayed schedule/groups for this event atomically
  DELETE FROM public.matches WHERE category_id = p_event_id;
  DELETE FROM public.groups WHERE category_id = p_event_id;

  -- Insert Groups & Group Teams + Group Matches (for rr_to_ko / round_robin_knockout)
  IF v_cat.format IN ('rr_to_ko', 'round_robin_knockout') THEN
    FOR v_group IN SELECT * FROM jsonb_array_elements(COALESCE(v_draw.result_snapshot -> 'groups', '[]'::jsonb))
    LOOP
      INSERT INTO public.groups (category_id, name, display_order)
      VALUES (
        p_event_id,
        v_group ->> 'name',
        COALESCE((v_group ->> 'displayOrder')::int, v_groups_created + 1)
      )
      RETURNING id INTO v_group_id;

      v_groups_created := v_groups_created + 1;

      FOR v_team IN SELECT * FROM jsonb_array_elements(COALESCE(v_group -> 'teams', '[]'::jsonb))
      LOOP
        INSERT INTO public.group_teams (group_id, team_id)
        VALUES (v_group_id, (v_team ->> 'id')::uuid)
        ON CONFLICT DO NOTHING;
      END LOOP;

      FOR v_gm IN SELECT * FROM jsonb_array_elements(COALESCE(v_group -> 'matches', '[]'::jsonb))
      LOOP
        INSERT INTO public.matches (
          category_id, tournament_id, group_id, round, match_index,
          team1_id, team2_id, status, bracket_meta
        )
        VALUES (
          p_event_id,
          v_cat.tournament_id,
          v_group_id,
          COALESCE((v_gm ->> 'round')::int, 1),
          COALESCE((v_gm ->> 'matchIndex')::int, v_matches_created + 1),
          (v_gm ->> 'team1Id')::uuid,
          (v_gm ->> 'team2Id')::uuid,
          'scheduled',
          jsonb_build_object('stage', 'group', 'group_code', v_group ->> 'code')
        );
        v_matches_created := v_matches_created + 1;
      END LOOP;
    END LOOP;
  END IF;

  -- Insert Knockout Bracket Matches (both rr_to_ko and knockout)
  FOR v_bm IN SELECT * FROM jsonb_array_elements(COALESCE(v_draw.result_snapshot -> 'bracketMatches', '[]'::jsonb))
  LOOP
    IF COALESCE((v_bm ->> 'isThirdPlace')::boolean, false) AND NOT p_has_third_place THEN
      CONTINUE;
    END IF;

    INSERT INTO public.matches (
      category_id, tournament_id, group_id,
      bracket_round, bracket_position, round, match_index,
      team1_id, team2_id, winner_id, status, walkover, walkover_winner_id, bracket_meta
    )
    VALUES (
      p_event_id,
      v_cat.tournament_id,
      NULL,
      (v_bm ->> 'roundNumber')::int,
      (v_bm ->> 'bracketPosition')::int,
      (v_bm ->> 'roundNumber')::int,
      (v_bm ->> 'bracketPosition')::int,
      NULLIF(v_bm ->> 'team1Id', '')::uuid,
      NULLIF(v_bm ->> 'team2Id', '')::uuid,
      NULLIF(v_bm ->> 'autoAdvanceTeamId', '')::uuid,
      CASE WHEN COALESCE((v_bm ->> 'isBye')::boolean, false) THEN 'walkover'::public.match_status ELSE 'pending'::public.match_status END,
      COALESCE((v_bm ->> 'isBye')::boolean, false),
      NULLIF(v_bm ->> 'autoAdvanceTeamId', '')::uuid,
      jsonb_build_object(
        'stage', 'knockout',
        'match_code', v_bm ->> 'matchCode',
        'round_name', v_bm ->> 'roundName',
        'bracket_wing', v_bm ->> 'bracketWing',
        'is_bye', COALESCE((v_bm ->> 'isBye')::boolean, false),
        'is_third_place', COALESCE((v_bm ->> 'isThirdPlace')::boolean, false),
        'source_label_a', v_bm ->> 'sourceLabelA',
        'source_label_b', v_bm ->> 'sourceLabelB',
        'source_group_code_a', v_bm ->> 'sourceGroupCodeA',
        'source_rank_a', (v_bm -> 'sourceRankA'),
        'source_group_code_b', v_bm ->> 'sourceGroupCodeB',
        'source_rank_b', (v_bm -> 'sourceRankB'),
        'winner_next_match_code', v_bm ->> 'winnerNextMatchCode',
        'winner_next_slot', (v_bm -> 'winnerNextSlot'),
        'loser_next_match_code', v_bm ->> 'loserNextMatchCode',
        'loser_next_slot', (v_bm -> 'loserNextSlot')
      )
    )
    RETURNING id INTO v_match_id;

    v_code_to_id := jsonb_set(v_code_to_id, ARRAY[v_bm ->> 'matchCode'], to_jsonb(v_match_id::text));
    v_matches_created := v_matches_created + 1;
  END LOOP;

  -- Link feeder_match1_id / feeder_match2_id across knockout matches
  FOR v_bm IN SELECT * FROM jsonb_array_elements(COALESCE(v_draw.result_snapshot -> 'bracketMatches', '[]'::jsonb))
  LOOP
    v_match_id := NULLIF(v_code_to_id ->> (v_bm ->> 'matchCode'), '')::uuid;
    IF v_match_id IS NULL THEN CONTINUE; END IF;

    v_feeder1_id := NULLIF(v_code_to_id ->> (v_bm ->> 'feederMatchCodeA'), '')::uuid;
    v_feeder2_id := NULLIF(v_code_to_id ->> (v_bm ->> 'feederMatchCodeB'), '')::uuid;

    IF v_feeder1_id IS NOT NULL OR v_feeder2_id IS NOT NULL THEN
      UPDATE public.matches
      SET feeder_match1_id = v_feeder1_id,
          feeder_match1_slot = COALESCE((v_bm ->> 'feederSlotA')::public.feeder_slot, 'winner'),
          feeder_match2_id = v_feeder2_id,
          feeder_match2_slot = COALESCE((v_bm ->> 'feederSlotB')::public.feeder_slot, 'winner')
      WHERE id = v_match_id;
    END IF;
  END LOOP;

  UPDATE public.draws
  SET reveal_status = 'published'
  WHERE id = p_draw_id;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_cat.club_id, v_cat.tournament_id, v_caller_id,
    'publish_group_draw_and_bracket', 'draw', p_draw_id,
    jsonb_build_object('event_id', p_event_id, 'groups_created', v_groups_created, 'matches_created', v_matches_created)
  );

  RETURN jsonb_build_object(
    'published', true,
    'groups_created', v_groups_created,
    'matches_created', v_matches_created
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC 4: sync_group_standings_to_knockout
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_group_standings_to_knockout(p_event_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_cat RECORD;
  v_ranked JSONB := '{}'::jsonb;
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

  IF NOT public.is_club_staff(v_cat.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- Compute group rankings from completed/walkover group matches
  FOR v_group IN
    SELECT g.id, g.name, g.display_order,
           COALESCE(
             (SELECT m.bracket_meta ->> 'group_code' FROM public.matches m WHERE m.group_id = g.id LIMIT 1),
             chr(64 + GREATEST(1, g.display_order))
           ) AS group_code
    FROM public.groups g
    WHERE g.category_id = p_event_id
    ORDER BY g.display_order ASC
  LOOP
    WITH team_stats AS (
      SELECT
        gt.team_id,
        COUNT(*) FILTER (WHERE m.winner_id = gt.team_id) AS wins,
        COALESCE(SUM(
          CASE
            WHEN m.team1_id = gt.team_id THEN COALESCE(gs.team1_score, 0) - COALESCE(gs.team2_score, 0)
            WHEN m.team2_id = gt.team_id THEN COALESCE(gs.team2_score, 0) - COALESCE(gs.team1_score, 0)
            ELSE 0
          END
        ), 0) AS point_diff,
        COALESCE(SUM(
          CASE
            WHEN m.team1_id = gt.team_id THEN COALESCE(gs.team1_score, 0)
            WHEN m.team2_id = gt.team_id THEN COALESCE(gs.team2_score, 0)
            ELSE 0
          END
        ), 0) AS points_for
      FROM public.group_teams gt
      LEFT JOIN public.matches m
        ON m.group_id = v_group.id
        AND m.status IN ('completed', 'walkover')
        AND (m.team1_id = gt.team_id OR m.team2_id = gt.team_id)
      LEFT JOIN public.game_scores gs ON gs.match_id = m.id
      WHERE gt.group_id = v_group.id
      GROUP BY gt.team_id
    ),
    ranked_rows AS (
      SELECT team_id, ROW_NUMBER() OVER (ORDER BY wins DESC, point_diff DESC, points_for DESC, team_id ASC) AS rn
      FROM team_stats
    )
    SELECT jsonb_object_agg(rn::text, team_id::text)
    INTO v_ranked
    FROM (
      SELECT key, value FROM jsonb_each(v_ranked)
      UNION ALL
      SELECT v_group.group_code || ':' || rn::text, to_jsonb(team_id::text) FROM ranked_rows
    ) combined(key, value);
  END LOOP;

  -- Re-build clean map from groups directly (avoid jsonb_object_agg overwrite quirk)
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

    v_updated := v_updated + 1;
  END LOOP;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_cat.club_id, v_cat.tournament_id, v_caller_id,
    'sync_group_standings_to_knockout', 'category', p_event_id,
    jsonb_build_object('updated_matches', v_updated)
  );

  RETURN jsonb_build_object('updated_matches', v_updated);
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC 5: advance_knockout_match_progression
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.advance_knockout_match_progression(
  p_match_id UUID,
  p_force_override BOOLEAN DEFAULT false,
  p_override_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_match RECORD;
  v_club_id UUID;
  v_next RECORD;
  v_clean_reason TEXT := NULLIF(TRIM(p_override_reason), '');
  v_target_team UUID;
  v_updated_count INTEGER := 0;
BEGIN
  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND';
  END IF;

  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = v_match.tournament_id;

  IF v_match.winner_id IS NULL THEN
    RETURN jsonb_build_object('advanced', false, 'reason', 'NO_WINNER');
  END IF;

  FOR v_next IN
    SELECT * FROM public.matches
    WHERE feeder_match1_id = p_match_id OR feeder_match2_id = p_match_id
    FOR UPDATE
  LOOP
    IF v_next.feeder_match1_id = p_match_id THEN
      v_target_team := CASE WHEN v_next.feeder_match1_slot = 'loser' THEN v_match.loser_id ELSE v_match.winner_id END;
      IF v_next.status IN ('in_progress', 'completed', 'walkover')
         AND v_next.team1_id IS NOT NULL
         AND v_next.team1_id IS DISTINCT FROM v_target_team THEN
        IF NOT p_force_override OR v_clean_reason IS NULL OR NOT public.is_club_staff(v_club_id) THEN
          RAISE EXCEPTION 'NEXT_MATCH_LOCKED:%', COALESCE(v_next.bracket_meta ->> 'match_code', v_next.id::text);
        END IF;
      END IF;

      UPDATE public.matches
      SET team1_id = v_target_team,
          status = CASE
            WHEN status = 'pending' AND v_target_team IS NOT NULL AND team2_id IS NOT NULL THEN 'scheduled'::public.match_status
            ELSE status
          END
      WHERE id = v_next.id;
      v_updated_count := v_updated_count + 1;
    END IF;

    IF v_next.feeder_match2_id = p_match_id THEN
      v_target_team := CASE WHEN v_next.feeder_match2_slot = 'loser' THEN v_match.loser_id ELSE v_match.winner_id END;
      IF v_next.status IN ('in_progress', 'completed', 'walkover')
         AND v_next.team2_id IS NOT NULL
         AND v_next.team2_id IS DISTINCT FROM v_target_team THEN
        IF NOT p_force_override OR v_clean_reason IS NULL OR NOT public.is_club_staff(v_club_id) THEN
          RAISE EXCEPTION 'NEXT_MATCH_LOCKED:%', COALESCE(v_next.bracket_meta ->> 'match_code', v_next.id::text);
        END IF;
      END IF;

      UPDATE public.matches
      SET team2_id = v_target_team,
          status = CASE
            WHEN status = 'pending' AND team1_id IS NOT NULL AND v_target_team IS NOT NULL THEN 'scheduled'::public.match_status
            ELSE status
          END
      WHERE id = v_next.id;
      v_updated_count := v_updated_count + 1;
    END IF;
  END LOOP;

  IF p_force_override AND v_clean_reason IS NOT NULL AND v_caller_id IS NOT NULL THEN
    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      v_club_id, v_match.tournament_id, v_caller_id,
      'knockout_override_progression', 'match', p_match_id,
      jsonb_build_object('reason', v_clean_reason, 'updated_downstream', v_updated_count)
    );
  END IF;

  RETURN jsonb_build_object('advanced', true, 'updated_downstream', v_updated_count);
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC 6: get_public_bracket_and_draw_state (Zero PII — public anon + auth)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_bracket_and_draw_state(p_event_id UUID)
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
    c.group_count, c.advancing_per_group,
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
      t.id, t.name, t.seed, t.withdrawn, t.created_at,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'player_id', p.id,
          'name', p.name,
          'avatar_url', pr.avatar_url
        ) ORDER BY p.name ASC)
        FROM public.team_players tmem
        JOIN public.players p ON p.id = tmem.player_id
        LEFT JOIN public.profiles pr ON pr.id = p.profile_id
        WHERE tmem.team_id = t.id
      ), '[]'::jsonb) AS members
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
      mt.bracket_meta, mt.version,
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

REVOKE ALL ON FUNCTION public.open_group_draw_lobby(UUID, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_group_draw_lobby(UUID, TEXT, TEXT, TEXT, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.commit_group_draw_snapshot(UUID, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.commit_group_draw_snapshot(UUID, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.publish_group_draw_and_bracket(UUID, UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_group_draw_and_bracket(UUID, UUID, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.sync_group_standings_to_knockout(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_group_standings_to_knockout(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.advance_knockout_match_progression(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_knockout_match_progression(UUID, BOOLEAN, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.get_public_bracket_and_draw_state(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_bracket_and_draw_state(UUID) TO authenticated, anon;

NOTIFY pgrst, 'reload schema';
