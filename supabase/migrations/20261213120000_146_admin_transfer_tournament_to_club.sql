-- Migration 146: Super Admin Transfer Independent Tournament into Active Club (Additive-Only)
-- Provides:
--   1. public.admin_list_tournaments(...)
--   2. public.admin_inspect_tournament_transfer(p_tournament_id UUID)
--   3. public.admin_transfer_tournament_to_club(p_tournament_id UUID, p_target_club_id UUID, p_sync_club_players BOOLEAN, p_reason TEXT)

CREATE OR REPLACE FUNCTION public.admin_list_tournaments(
  p_scope TEXT DEFAULT 'all',
  p_search TEXT DEFAULT NULL,
  p_status TEXT DEFAULT 'all',
  p_limit INTEGER DEFAULT 25,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_scope TEXT := LOWER(COALESCE(NULLIF(TRIM(p_scope), ''), 'all'));
  v_status TEXT := LOWER(COALESCE(NULLIF(TRIM(p_status), ''), 'all'));
  v_search TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 25), 100));
  v_offset INTEGER := GREATEST(0, COALESCE(p_offset, 0));
  v_items JSONB := '[]'::jsonb;
  v_total INTEGER := 0;
  v_cnt_all INTEGER := 0;
  v_cnt_independent INTEGER := 0;
  v_cnt_club INTEGER := 0;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE t.club_id IS NULL)::int,
    COUNT(*) FILTER (WHERE t.club_id IS NOT NULL)::int
  INTO v_cnt_all, v_cnt_independent, v_cnt_club
  FROM public.tournaments t;

  WITH base AS (
    SELECT
      t.id,
      t.name,
      t.slug,
      t.status::text AS status,
      t.start_date,
      t.end_date,
      t.start_time,
      t.location,
      t.venue_name,
      t.court_count,
      t.club_id,
      c.name AS club_name,
      c.slug AS club_slug,
      c.logo_url AS club_logo_url,
      t.organizer_type,
      t.organizer_name,
      t.logo_url,
      t.created_at,
      COALESCE((SELECT COUNT(*)::int FROM public.categories cat WHERE cat.tournament_id = t.id), 0) AS categories_count,
      COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id), 0) AS matches_count
    FROM public.tournaments t
    LEFT JOIN public.clubs c ON c.id = t.club_id
    WHERE
      (
        v_scope = 'all'
        OR (v_scope = 'independent' AND t.club_id IS NULL)
        OR (v_scope = 'club' AND t.club_id IS NOT NULL)
      )
      AND (v_status = 'all' OR LOWER(t.status::text) = v_status)
      AND (
        v_search IS NULL
        OR t.name ILIKE '%' || v_search || '%'
        OR t.slug ILIKE '%' || v_search || '%'
        OR COALESCE(t.organizer_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(t.location, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.slug, '') ILIKE '%' || v_search || '%'
      )
  )
  SELECT COUNT(*)::int INTO v_total FROM base;

  WITH base AS (
    SELECT
      t.id,
      t.name,
      t.slug,
      t.status::text AS status,
      t.start_date,
      t.end_date,
      t.start_time,
      t.location,
      t.venue_name,
      t.court_count,
      t.club_id,
      c.name AS club_name,
      c.slug AS club_slug,
      c.logo_url AS club_logo_url,
      t.organizer_type,
      t.organizer_name,
      t.logo_url,
      t.created_at,
      COALESCE((SELECT COUNT(*)::int FROM public.categories cat WHERE cat.tournament_id = t.id), 0) AS categories_count,
      COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id), 0) AS matches_count
    FROM public.tournaments t
    LEFT JOIN public.clubs c ON c.id = t.club_id
    WHERE
      (
        v_scope = 'all'
        OR (v_scope = 'independent' AND t.club_id IS NULL)
        OR (v_scope = 'club' AND t.club_id IS NOT NULL)
      )
      AND (v_status = 'all' OR LOWER(t.status::text) = v_status)
      AND (
        v_search IS NULL
        OR t.name ILIKE '%' || v_search || '%'
        OR t.slug ILIKE '%' || v_search || '%'
        OR COALESCE(t.organizer_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(t.location, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.slug, '') ILIKE '%' || v_search || '%'
      )
    ORDER BY
      (t.club_id IS NULL) DESC,
      t.start_date DESC NULLS LAST,
      t.created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(base)), '[]'::jsonb)
  INTO v_items
  FROM base;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'counts', jsonb_build_object(
      'all', v_cnt_all,
      'independent', v_cnt_independent,
      'club', v_cnt_club
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_tournaments(TEXT, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_tournaments(TEXT, TEXT, TEXT, INTEGER, INTEGER) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_inspect_tournament_transfer(
  p_tournament_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour RECORD;
  v_events_count INTEGER := 0;
  v_matches_count INTEGER := 0;
  v_confirmed_matches_count INTEGER := 0;
  v_unique_players_count INTEGER := 0;
  v_ghost_players_count INTEGER := 0;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT
    t.id,
    t.name,
    t.slug,
    t.status::text AS status,
    t.start_date,
    t.start_time,
    t.club_id,
    c.name AS current_club_name,
    c.slug AS current_club_slug,
    t.organizer_type,
    t.organizer_name
  INTO v_tour
  FROM public.tournaments t
  LEFT JOIN public.clubs c ON c.id = t.club_id
  WHERE t.id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  SELECT COUNT(*)::int INTO v_events_count
  FROM public.categories
  WHERE tournament_id = p_tournament_id;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE status::text IN ('completed', 'walkover'))::int
  INTO v_matches_count, v_confirmed_matches_count
  FROM public.matches
  WHERE tournament_id = p_tournament_id;

  WITH tour_player_ids AS (
    SELECT r.player_id AS pid
    FROM public.registrations r
    WHERE r.tournament_id = p_tournament_id AND r.player_id IS NOT NULL
    UNION
    SELECT r.partner_player_id AS pid
    FROM public.registrations r
    WHERE r.tournament_id = p_tournament_id AND r.partner_player_id IS NOT NULL
    UNION
    SELECT tr.player_id AS pid
    FROM public.team_roster tr
    JOIN public.teams tm ON tm.id = tr.team_id
    WHERE tm.tournament_id = p_tournament_id AND tr.player_id IS NOT NULL
    UNION
    SELECT tp.player_id AS pid
    FROM public.team_players tp
    JOIN public.teams tm ON tm.id = tp.team_id
    WHERE tm.tournament_id = p_tournament_id AND tp.player_id IS NOT NULL
    UNION
    SELECT unnest(m.team_a_player_ids) AS pid
    FROM public.matches m
    WHERE m.tournament_id = p_tournament_id
    UNION
    SELECT unnest(m.team_b_player_ids) AS pid
    FROM public.matches m
    WHERE m.tournament_id = p_tournament_id
    UNION
    SELECT unnest(sm.team_a_player_ids) AS pid
    FROM public.team_sub_matches sm
    WHERE sm.tournament_id = p_tournament_id
    UNION
    SELECT unnest(sm.team_b_player_ids) AS pid
    FROM public.team_sub_matches sm
    WHERE sm.tournament_id = p_tournament_id
    UNION
    SELECT (elem->>'player_id')::uuid AS pid
    FROM public.club_battle_rosters cbr,
      LATERAL jsonb_array_elements(COALESCE(cbr.roster_players, '[]'::jsonb)) elem
    WHERE cbr.tournament_id = p_tournament_id
      AND COALESCE(elem->>'player_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  matched_players AS (
    SELECT DISTINCT p.id, p.profile_id
    FROM tour_player_ids tpi
    JOIN public.players p ON p.id = tpi.pid
  )
  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE profile_id IS NULL)::int
  INTO v_unique_players_count, v_ghost_players_count
  FROM matched_players;

  RETURN jsonb_build_object(
    'tournament_id', v_tour.id,
    'name', v_tour.name,
    'slug', v_tour.slug,
    'status', v_tour.status,
    'start_date', v_tour.start_date,
    'start_at', CASE
      WHEN v_tour.start_date IS NULL THEN NULL
      WHEN NULLIF(TRIM(COALESCE(v_tour.start_time, '')), '') IS NOT NULL
        THEN to_char(v_tour.start_date, 'YYYY-MM-DD') || ' ' || TRIM(v_tour.start_time)
      ELSE to_char(v_tour.start_date, 'YYYY-MM-DD')
    END,
    'current_club_id', v_tour.club_id,
    'current_club_name', v_tour.current_club_name,
    'current_club_slug', v_tour.current_club_slug,
    'organizer_type', v_tour.organizer_type,
    'organizer_name', v_tour.organizer_name,
    'events_count', v_events_count,
    'matches_count', v_matches_count,
    'confirmed_matches_count', v_confirmed_matches_count,
    'unique_players_count', v_unique_players_count,
    'ghost_players_count', v_ghost_players_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_inspect_tournament_transfer(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_inspect_tournament_transfer(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_transfer_tournament_to_club(
  p_tournament_id UUID,
  p_target_club_id UUID,
  p_sync_club_players BOOLEAN DEFAULT true,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour RECORD;
  v_target_club RECORD;
  v_old_club_id UUID;
  v_old_club_name TEXT;
  v_old_organizer_type TEXT;
  v_old_organizer_name TEXT;
  v_clean_reason TEXT := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_synced_players_count INTEGER := 0;
  v_synced_child_tables TEXT[] := ARRAY[]::TEXT[];
  v_child_table TEXT;
  v_has_club_id BOOLEAN;
  v_has_tournament_id BOOLEAN;
  v_row_count INTEGER := 0;
  v_pl RECORD;
  v_dup_exists BOOLEAN;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_tournament_id IS NULL OR p_target_club_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_TRANSFER_ARGUMENTS';
  END IF;

  -- Lock tournament row atomically
  SELECT *
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  -- Verify active (non-archived) target club
  SELECT id, name, slug
  INTO v_target_club
  FROM public.clubs
  WHERE id = p_target_club_id
    AND deleted_at IS NULL
    AND COALESCE(status, 'active') <> 'archived';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TARGET_CLUB_NOT_FOUND_OR_ARCHIVED';
  END IF;

  IF v_tour.club_id = p_target_club_id THEN
    RAISE EXCEPTION 'TOURNAMENT_ALREADY_IN_TARGET_CLUB';
  END IF;

  -- Protect uq_tournaments_club_slug
  IF EXISTS (
    SELECT 1
    FROM public.tournaments t2
    WHERE t2.club_id = p_target_club_id
      AND t2.slug = v_tour.slug
      AND t2.id <> p_tournament_id
  ) THEN
    RAISE EXCEPTION 'TARGET_CLUB_SLUG_CONFLICT';
  END IF;

  v_old_club_id := v_tour.club_id;
  v_old_organizer_type := v_tour.organizer_type;
  v_old_organizer_name := v_tour.organizer_name;

  IF v_old_club_id IS NOT NULL THEN
    SELECT name INTO v_old_club_name
    FROM public.clubs
    WHERE id = v_old_club_id;
  END IF;

  -- 1. Update tournaments (BEFORE INSERT plan trigger is not triggered by UPDATE,
  --    allowing Super Admin to migrate historical tournaments cleanly)
  UPDATE public.tournaments
  SET
    club_id = p_target_club_id,
    organizer_type = 'club',
    organizer_name = CASE
      WHEN NULLIF(TRIM(COALESCE(organizer_name, '')), '') IS NULL
        OR (v_old_club_name IS NOT NULL AND organizer_name = v_old_club_name)
        THEN v_target_club.name
      ELSE organizer_name
    END,
    updated_at = now()
  WHERE id = p_tournament_id;

  -- 2. Maintain club_tournament_links organizer link cleanly
  IF v_old_club_id IS NOT NULL THEN
    DELETE FROM public.club_tournament_links
    WHERE club_id = v_old_club_id
      AND tournament_id = p_tournament_id
      AND relation_type = 'organizer';
  END IF;

  INSERT INTO public.club_tournament_links (
    club_id,
    tournament_id,
    relation_type,
    linked_by
  ) VALUES (
    p_target_club_id,
    p_tournament_id,
    'organizer',
    auth.uid()
  )
  ON CONFLICT (club_id, tournament_id)
  DO UPDATE SET
    relation_type = 'organizer',
    linked_by = COALESCE(public.club_tournament_links.linked_by, EXCLUDED.linked_by);

  -- 3. Sync club_id on child tables scoped by tournament_id (preserving created_by, staff, matches, sets, standings, finance)
  FOREACH v_child_table IN ARRAY ARRAY[
    'team_sub_matches',
    'tournament_passes',
    'draws',
    'club_trophies',
    'trophy_awards',
    'hall_records',
    'player_badges',
    'club_attribution_events',
    'club_chat_channels',
    'tournament_invitations',
    'memory_albums'
  ]
  LOOP
    IF to_regclass('public.' || v_child_table) IS NOT NULL THEN
      SELECT
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = v_child_table AND column_name = 'club_id'
        ),
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = v_child_table AND column_name = 'tournament_id'
        )
      INTO v_has_club_id, v_has_tournament_id;

      IF v_has_club_id AND v_has_tournament_id THEN
        IF v_child_table = 'hall_records' THEN
          UPDATE public.hall_records hr
          SET club_id = p_target_club_id
          WHERE hr.tournament_id = p_tournament_id
            AND (hr.club_id IS NULL OR (v_old_club_id IS NOT NULL AND hr.club_id = v_old_club_id))
            AND NOT EXISTS (
              SELECT 1 FROM public.hall_records hr2
              WHERE hr2.club_id = p_target_club_id
                AND hr2.record_key = hr.record_key
                AND hr2.id <> hr.id
            );
          GET DIAGNOSTICS v_row_count = ROW_COUNT;
        ELSE
          EXECUTE format(
            'UPDATE public.%I SET club_id = $1 WHERE tournament_id = $2 AND (club_id IS NULL OR ($3 IS NOT NULL AND club_id = $3))',
            v_child_table
          )
          USING p_target_club_id, p_tournament_id, v_old_club_id;
          GET DIAGNOSTICS v_row_count = ROW_COUNT;
        END IF;

        IF v_row_count > 0 THEN
          v_synced_child_tables := array_append(v_synced_child_tables, v_child_table);
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- 4. Optional: sync tournament players & ghosts into target club directory (`public.players`)
  --    STRICT RULE: NEVER insert into `public.club_members`.
  IF COALESCE(p_sync_club_players, true) THEN
    FOR v_pl IN
      WITH tour_player_ids AS (
        SELECT r.player_id AS pid
        FROM public.registrations r
        WHERE r.tournament_id = p_tournament_id AND r.player_id IS NOT NULL
        UNION
        SELECT r.partner_player_id AS pid
        FROM public.registrations r
        WHERE r.tournament_id = p_tournament_id AND r.partner_player_id IS NOT NULL
        UNION
        SELECT tr.player_id AS pid
        FROM public.team_roster tr
        JOIN public.teams tm ON tm.id = tr.team_id
        WHERE tm.tournament_id = p_tournament_id AND tr.player_id IS NOT NULL
        UNION
        SELECT tp.player_id AS pid
        FROM public.team_players tp
        JOIN public.teams tm ON tm.id = tp.team_id
        WHERE tm.tournament_id = p_tournament_id AND tp.player_id IS NOT NULL
        UNION
        SELECT unnest(m.team_a_player_ids) AS pid
        FROM public.matches m
        WHERE m.tournament_id = p_tournament_id
        UNION
        SELECT unnest(m.team_b_player_ids) AS pid
        FROM public.matches m
        WHERE m.tournament_id = p_tournament_id
        UNION
        SELECT unnest(sm.team_a_player_ids) AS pid
        FROM public.team_sub_matches sm
        WHERE sm.tournament_id = p_tournament_id
        UNION
        SELECT unnest(sm.team_b_player_ids) AS pid
        FROM public.team_sub_matches sm
        WHERE sm.tournament_id = p_tournament_id
        UNION
        SELECT (elem->>'player_id')::uuid AS pid
        FROM public.club_battle_rosters cbr,
          LATERAL jsonb_array_elements(COALESCE(cbr.roster_players, '[]'::jsonb)) elem
        WHERE cbr.tournament_id = p_tournament_id
          AND COALESCE(elem->>'player_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
      SELECT DISTINCT p.*
      FROM tour_player_ids tpi
      JOIN public.players p ON p.id = tpi.pid
    LOOP
      IF v_pl.club_id = p_target_club_id THEN
        CONTINUE;
      END IF;

      -- Check if target club already has a corresponding directory record
      SELECT EXISTS (
        SELECT 1
        FROM public.players ep
        WHERE ep.club_id = p_target_club_id
          AND COALESCE(ep.is_archived, false) = false
          AND (
            (v_pl.profile_id IS NOT NULL AND ep.profile_id = v_pl.profile_id)
            OR (
              v_pl.profile_id IS NULL
              AND ep.profile_id IS NULL
              AND (
                (NULLIF(TRIM(COALESCE(v_pl.phone, '')), '') IS NOT NULL AND ep.phone = v_pl.phone)
                OR (LOWER(TRIM(ep.name)) = LOWER(TRIM(v_pl.name)))
              )
            )
          )
      ) INTO v_dup_exists;

      IF v_pl.club_id IS NULL THEN
        IF NOT v_dup_exists THEN
          UPDATE public.players
          SET
            club_id = p_target_club_id,
            updated_at = now()
          WHERE id = v_pl.id;
          v_synced_players_count := v_synced_players_count + 1;
        END IF;
      ELSE
        -- Player belongs to another club (re-transfer scenario): clone directory entry if missing without mutating original club row
        IF NOT v_dup_exists THEN
          INSERT INTO public.players (
            club_id,
            profile_id,
            name,
            gender,
            phone,
            dupr_rating,
            pvna_rating,
            skill_tier,
            notes
          ) VALUES (
            p_target_club_id,
            v_pl.profile_id,
            v_pl.name,
            v_pl.gender,
            v_pl.phone,
            v_pl.dupr_rating,
            v_pl.pvna_rating,
            v_pl.skill_tier,
            COALESCE(NULLIF(TRIM(v_pl.notes), ''), 'Đồng bộ từ giải "' || v_tour.name || '"')
          );
          v_synced_players_count := v_synced_players_count + 1;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- 5. Audit log with entity_id strictly UUID
  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  ) VALUES (
    p_target_club_id,
    p_tournament_id,
    auth.uid(),
    'super_admin_transfer_tournament_to_club',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'actor_role', 'platform_admin',
      'old_value', jsonb_build_object(
        'club_id', v_old_club_id,
        'club_name', v_old_club_name,
        'organizer_type', v_old_organizer_type,
        'organizer_name', v_old_organizer_name
      ),
      'new_value', jsonb_build_object(
        'club_id', p_target_club_id,
        'club_name', v_target_club.name,
        'organizer_type', 'club',
        'synced_players_count', v_synced_players_count,
        'synced_child_tables', to_jsonb(v_synced_child_tables)
      ),
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'tournament_name', v_tour.name,
    'old_club_id', v_old_club_id,
    'new_club_id', p_target_club_id,
    'new_club_name', v_target_club.name,
    'new_club_slug', v_target_club.slug,
    'synced_players_count', v_synced_players_count,
    'synced_child_tables', to_jsonb(v_synced_child_tables)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_transfer_tournament_to_club(UUID, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_transfer_tournament_to_club(UUID, UUID, BOOLEAN, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
