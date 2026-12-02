-- Migration 078: Sync team_players in publish_live_draw_teams + doubles pairing guard + delete_draft_schedule RPC
-- 100% additive migration (no db reset, no edits to prior migrations).

-- ---------------------------------------------------------------------------
-- 1. Upgrade publish_live_draw_teams: clean single-player teams & sync BOTH team_roster + team_players
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_live_draw_teams(
  p_event_id UUID,
  p_draw_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_draw RECORD;
  v_teams_json JSONB;
  v_pair JSONB;
  v_team_id UUID;
  v_p1 UUID;
  v_p2 UUID;
  v_p1_name TEXT;
  v_p2_name TEXT;
  v_p1_profile UUID;
  v_p2_profile UUID;
  v_p1_gender public.gender_type;
  v_p2_gender public.gender_type;
  v_team_name TEXT;
  v_is_fixed BOOLEAN;
  v_inserted_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT c.id, c.tournament_id, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  SELECT id, version, rng_seed, reveal_status, result_snapshot, locked_entries_snapshot
  INTO v_draw
  FROM public.draws
  WHERE id = p_draw_id
    AND category_id = p_event_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACTIVE_DRAW_NOT_FOUND';
  END IF;

  IF v_draw.reveal_status = 'published' THEN
    SELECT COUNT(*)::integer INTO v_inserted_count
    FROM public.teams
    WHERE category_id = p_event_id;

    IF v_inserted_count > 0 THEN
      RETURN jsonb_build_object(
        'draw_id', p_draw_id,
        'version', v_draw.version,
        'teams_count', v_inserted_count,
        'reveal_status', 'published',
        'idempotent', true
      );
    END IF;
  END IF;

  v_teams_json := CASE
    WHEN jsonb_typeof(v_draw.result_snapshot) = 'array' AND jsonb_array_length(v_draw.result_snapshot) > 0
      THEN v_draw.result_snapshot
    WHEN jsonb_typeof(v_draw.locked_entries_snapshot) = 'object' AND v_draw.locked_entries_snapshot ? 'teams'
      THEN v_draw.locked_entries_snapshot->'teams'
    ELSE '[]'::jsonb
  END;

  IF NOT EXISTS (
    SELECT 1 FROM public.matches
    WHERE category_id = p_event_id
      AND status IN ('completed', 'walkover', 'in_progress')
  ) THEN
    DELETE FROM public.matches WHERE category_id = p_event_id;
    DELETE FROM public.groups WHERE category_id = p_event_id;
    DELETE FROM public.team_players
    WHERE team_id IN (SELECT id FROM public.teams WHERE category_id = p_event_id);
    DELETE FROM public.team_roster
    WHERE team_id IN (SELECT id FROM public.teams WHERE category_id = p_event_id);
    DELETE FROM public.teams WHERE category_id = p_event_id;

    FOR v_pair IN SELECT * FROM jsonb_array_elements(v_teams_json)
    LOOP
      v_p1 := NULLIF(COALESCE(v_pair->'playerA'->>'id', v_pair->>'playerAId', ''), '')::uuid;
      v_p2 := NULLIF(COALESCE(v_pair->'playerB'->>'id', v_pair->>'playerBId', ''), '')::uuid;
      v_p1_name := NULLIF(TRIM(COALESCE(v_pair->'playerA'->>'displayName', v_pair->>'playerAName', '')), '');
      v_p2_name := NULLIF(TRIM(COALESCE(v_pair->'playerB'->>'displayName', v_pair->>'playerBName', '')), '');
      v_is_fixed := COALESCE((v_pair->>'isFixedPair')::boolean, (v_pair->>'isFixed')::boolean, false);

      v_p1_profile := NULL;
      v_p1_gender := NULL;
      IF v_p1 IS NOT NULL THEN
        SELECT COALESCE(v_p1_name, p.name), p.profile_id, p.gender
        INTO v_p1_name, v_p1_profile, v_p1_gender
        FROM public.players p
        WHERE p.id = v_p1;
      END IF;

      v_p2_profile := NULL;
      v_p2_gender := NULL;
      IF v_p2 IS NOT NULL THEN
        SELECT COALESCE(v_p2_name, p.name), p.profile_id, p.gender
        INTO v_p2_name, v_p2_profile, v_p2_gender
        FROM public.players p
        WHERE p.id = v_p2;
      END IF;

      v_team_name := COALESCE(
        NULLIF(TRIM(COALESCE(v_pair->>'teamName', '')), ''),
        CONCAT_WS(' – ', COALESCE(v_p1_name, 'VĐV 1'), COALESCE(v_p2_name, 'VĐV 2'))
      );

      INSERT INTO public.teams (tournament_id, category_id, name, is_fixed_pair)
      VALUES (v_cat.tournament_id, p_event_id, v_team_name, v_is_fixed)
      RETURNING id INTO v_team_id;

      v_inserted_count := v_inserted_count + 1;

      IF v_p1 IS NOT NULL THEN
        INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, is_active)
        VALUES (v_team_id, v_p1, v_p1_profile, COALESCE(v_p1_name, 'VĐV 1'), v_p1_gender, true)
        ON CONFLICT DO NOTHING;
      END IF;

      IF v_p2 IS NOT NULL THEN
        INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, is_active)
        VALUES (v_team_id, v_p2, v_p2_profile, COALESCE(v_p2_name, 'VĐV 2'), v_p2_gender, true)
        ON CONFLICT DO NOTHING;
      END IF;

      IF v_p1_profile IS NOT NULL THEN
        INSERT INTO public.team_players (team_id, player_id)
        VALUES (v_team_id, v_p1_profile)
        ON CONFLICT DO NOTHING;
      END IF;

      IF v_p2_profile IS NOT NULL AND v_p2_profile IS DISTINCT FROM v_p1_profile THEN
        INSERT INTO public.team_players (team_id, player_id)
        VALUES (v_team_id, v_p2_profile)
        ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.draws
  SET reveal_status = 'published'
  WHERE id = p_draw_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    auth.uid(),
    'publish_live_draw_teams',
    'draws',
    p_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'version', v_draw.version,
      'rng_seed', v_draw.rng_seed,
      'teams_count', v_inserted_count
    )
  );

  RETURN jsonb_build_object(
    'draw_id', p_draw_id,
    'version', v_draw.version,
    'teams_count', v_inserted_count,
    'reveal_status', 'published'
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. RPC: delete_draft_schedule (delete unstarted matches so BTC can re-pair/re-draw)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_draft_schedule(p_event_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_deleted_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT c.id, c.tournament_id, c.format::text AS format_text, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.matches m
    WHERE m.category_id = p_event_id
      AND (
        m.status::text IN ('in_progress', 'completed', 'walkover', 'submitted', 'confirmed')
        OR EXISTS (SELECT 1 FROM public.game_scores gs WHERE gs.match_id = m.id)
      )
  ) THEN
    RAISE EXCEPTION 'MATCHES_ALREADY_STARTED';
  END IF;

  DELETE FROM public.matches
  WHERE category_id = p_event_id;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  IF v_cat.format_text = 'round_robin' THEN
    DELETE FROM public.groups WHERE category_id = p_event_id;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    auth.uid(),
    'delete_draft_schedule',
    'category',
    p_event_id,
    jsonb_build_object('deleted_count', v_deleted_count)
  );

  RETURN jsonb_build_object(
    'deleted_count', v_deleted_count,
    'event_id', p_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_draft_schedule(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_draft_schedule(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
