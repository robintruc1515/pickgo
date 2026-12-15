-- Migration 149: Allow BTC / Club Staff / Super Admin to safely rename typoed Ghost Players (profile_id IS NULL)
-- Syncs players, team_roster, tournament_player_claim_links, registrations, club_leaderboard_entries,
-- auto-generated singles/doubles teams.name (strictly preserves 4+ squad team names), and rotation_config slots.
-- 100% additive-only.

CREATE OR REPLACE FUNCTION public.rename_ghost_player(
  p_player_id UUID,
  p_new_name TEXT,
  p_tournament_id UUID DEFAULT NULL,
  p_club_id UUID DEFAULT NULL,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_clean_name TEXT := regexp_replace(BTRIM(COALESCE(p_new_name, '')), '\s+', ' ', 'g');
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_player RECORD;
  v_old_name TEXT;
  v_tour_club_id UUID := NULL;
  v_effective_club_id UUID := NULL;
  v_is_authorized BOOLEAN := false;
  v_player_in_tournament BOOLEAN := false;
  v_updated_teams_count INTEGER := 0;
  v_duplicate_warning JSONB := NULL;
  v_norm_new TEXT;
  v_team RECORD;
  v_sep TEXT;
  v_new_team_name TEXT;
  v_cat RECORD;
  v_new_slots JSONB;
BEGIN
  IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 80 THEN
    RAISE EXCEPTION 'INVALID_PLAYER_NAME';
  END IF;

  IF p_player_id IS NULL THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;

  SELECT *
  INTO v_player
  FROM public.players p
  WHERE p.id = p_player_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;

  IF v_player.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'CANNOT_RENAME_CLAIMED_PLAYER';
  END IF;

  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_RENAME_GHOST_PLAYER';
  END IF;

  IF p_tournament_id IS NOT NULL THEN
    SELECT t.club_id
    INTO v_tour_club_id
    FROM public.tournaments t
    WHERE t.id = p_tournament_id;
  END IF;

  -- Permission checks:
  -- 1) Platform Super Admin
  IF public.is_platform_admin() THEN
    v_is_authorized := true;
  END IF;

  -- 2) Tournament BTC / Organizer where p_player_id participates in p_tournament_id
  IF NOT v_is_authorized AND p_tournament_id IS NOT NULL THEN
    IF (
      public.is_tournament_manager(p_tournament_id)
      OR public.is_tournament_organizer(p_tournament_id, ARRAY['director'::text, 'coordinator'::text])
      OR (v_tour_club_id IS NOT NULL AND public.is_club_staff(v_tour_club_id))
    ) THEN
      SELECT (
        EXISTS (
          SELECT 1
          FROM public.team_roster tr
          JOIN public.teams tm ON tm.id = tr.team_id
          WHERE tm.tournament_id = p_tournament_id
            AND tr.player_id = p_player_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.registrations r
          WHERE r.tournament_id = p_tournament_id
            AND (r.player_id = p_player_id OR r.partner_player_id = p_player_id)
        )
        OR EXISTS (
          SELECT 1
          FROM public.matches m
          WHERE m.tournament_id = p_tournament_id
            AND (p_player_id = ANY(m.team_a_player_ids) OR p_player_id = ANY(m.team_b_player_ids))
        )
        OR EXISTS (
          SELECT 1
          FROM public.team_sub_matches tsm
          WHERE tsm.tournament_id = p_tournament_id
            AND (p_player_id = ANY(tsm.team_a_player_ids) OR p_player_id = ANY(tsm.team_b_player_ids))
        )
        OR EXISTS (
          SELECT 1
          FROM public.tournament_player_claim_links l
          WHERE l.tournament_id = p_tournament_id
            AND l.player_id = p_player_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.categories c
          WHERE c.tournament_id = p_tournament_id
            AND c.rotation_config IS NOT NULL
            AND c.rotation_config::text LIKE '%' || p_player_id::text || '%'
        )
      )
      INTO v_player_in_tournament;

      IF v_player_in_tournament THEN
        v_is_authorized := true;
      END IF;
    END IF;
  END IF;

  -- 3) Club staff managing Ghost belonging to their club
  IF NOT v_is_authorized AND p_club_id IS NOT NULL THEN
    IF public.is_club_staff(p_club_id) AND v_player.club_id = p_club_id THEN
      v_is_authorized := true;
    END IF;
  END IF;

  IF NOT v_is_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN_RENAME_GHOST_PLAYER';
  END IF;

  v_old_name := COALESCE(v_player.name, '');
  v_effective_club_id := COALESCE(p_club_id, v_player.club_id, v_tour_club_id);
  v_norm_new := public.normalize_vn_name_match(v_clean_name);

  -- Check if an existing linked real member in the same club already shares this normalized name
  IF v_effective_club_id IS NOT NULL AND char_length(v_norm_new) > 0 THEN
    SELECT jsonb_build_object(
      'player_id', cand.player_id,
      'profile_id', cand.profile_id,
      'display_name', cand.display_name
    )
    INTO v_duplicate_warning
    FROM (
      SELECT
        pl.id AS player_id,
        pl.profile_id AS profile_id,
        COALESCE(NULLIF(pr.display_name, ''), NULLIF(pr.full_name, ''), pl.name) AS display_name
      FROM public.players pl
      LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
      WHERE pl.club_id = v_effective_club_id
        AND pl.profile_id IS NOT NULL
        AND COALESCE(pl.is_archived, false) = false
        AND public.normalize_vn_name_match(
          COALESCE(NULLIF(pr.display_name, ''), NULLIF(pr.full_name, ''), pl.name, '')
        ) = v_norm_new
      UNION ALL
      SELECT
        NULL::uuid AS player_id,
        cm.user_id AS profile_id,
        COALESCE(NULLIF(pr.display_name, ''), NULLIF(pr.full_name, ''), pr.name, '') AS display_name
      FROM public.club_members cm
      JOIN public.profiles pr ON pr.id = cm.user_id
      WHERE cm.club_id = v_effective_club_id
        AND cm.status = 'active'
        AND public.normalize_vn_name_match(
          COALESCE(NULLIF(pr.display_name, ''), NULLIF(pr.full_name, ''), pr.name, '')
        ) = v_norm_new
    ) cand
    ORDER BY (cand.player_id IS NOT NULL) DESC
    LIMIT 1;
  END IF;

  IF v_old_name = v_clean_name THEN
    RETURN jsonb_build_object(
      'player_id', p_player_id,
      'old_name', v_old_name,
      'new_name', v_clean_name,
      'updated_teams_count', 0,
      'duplicate_warning', v_duplicate_warning
    );
  END IF;

  -- 1. Update public.players
  UPDATE public.players
  SET name = v_clean_name,
      updated_at = now()
  WHERE id = p_player_id;

  -- 2. Sync denormalized public.team_roster
  UPDATE public.team_roster
  SET player_name = v_clean_name
  WHERE player_id = p_player_id;

  -- 3. Sync active public.tournament_player_claim_links
  UPDATE public.tournament_player_claim_links
  SET player_name = v_clean_name,
      updated_at = now()
  WHERE player_id = p_player_id
    AND status = 'active';

  -- 4. Sync public.registrations (player_name, partner_name, and squad_payload.members)
  UPDATE public.registrations
  SET player_name = v_clean_name
  WHERE player_id = p_player_id;

  UPDATE public.registrations
  SET partner_name = v_clean_name
  WHERE partner_player_id = p_player_id;

  UPDATE public.registrations r
  SET squad_payload = jsonb_set(
    r.squad_payload,
    '{members}',
    COALESCE((
      SELECT jsonb_agg(
        CASE
          WHEN (elem ->> 'player_id') = p_player_id::text
            THEN jsonb_set(elem, '{name}', to_jsonb(v_clean_name))
          ELSE elem
        END
      )
      FROM jsonb_array_elements(r.squad_payload -> 'members') AS elem
    ), '[]'::jsonb)
  )
  WHERE r.squad_payload IS NOT NULL
    AND jsonb_typeof(r.squad_payload -> 'members') = 'array'
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(r.squad_payload -> 'members') AS elem
      WHERE (elem ->> 'player_id') = p_player_id::text
    );

  -- 5. Sync public.club_leaderboard_entries
  UPDATE public.club_leaderboard_entries
  SET display_name = v_clean_name
  WHERE player_id = p_player_id;

  -- 6. Smart sync auto-generated singles/doubles teams.name ONLY (never overwrite 4+ player custom squad names)
  IF char_length(v_old_name) > 0 THEN
    FOR v_team IN
      SELECT DISTINCT t.id, t.name
      FROM public.teams t
      JOIN public.categories c ON c.id = t.category_id
      JOIN public.team_roster tr ON tr.team_id = t.id
      WHERE tr.player_id = p_player_id
        AND COALESCE(c.team_size, 2) <= 2
        AND COALESCE((c.team_battle_config ->> 'enabled')::boolean, false) = false
        AND COALESCE((c.club_battle_config ->> 'enabled')::boolean, false) = false
        AND c.format::text NOT IN ('club_dual_meet', 'team_round_robin', 'club_vs_club_battle', 'random_partner_8')
    LOOP
      v_new_team_name := NULL;
      IF BTRIM(v_team.name) = v_old_name THEN
        v_new_team_name := v_clean_name;
      ELSE
        FOREACH v_sep IN ARRAY ARRAY[' - ', ' + ', ' – ', ' / ', ' & ']
        LOOP
          IF v_team.name LIKE (v_old_name || v_sep || '%') THEN
            v_new_team_name := v_clean_name || substring(v_team.name FROM char_length(v_old_name) + 1);
            EXIT;
          ELSIF v_team.name LIKE ('%' || v_sep || v_old_name) THEN
            v_new_team_name := left(v_team.name, char_length(v_team.name) - char_length(v_old_name)) || v_clean_name;
            EXIT;
          END IF;
        END LOOP;
      END IF;

      IF v_new_team_name IS NOT NULL AND v_new_team_name <> v_team.name THEN
        UPDATE public.teams
        SET name = v_new_team_name
        WHERE id = v_team.id;
        v_updated_teams_count := v_updated_teams_count + 1;
      END IF;
    END LOOP;
  END IF;

  -- 7. Sync JSONB categories.rotation_config->'slots' (supports object map {"A": {...}} and arrays)
  FOR v_cat IN
    SELECT c.id, c.rotation_config
    FROM public.categories c
    WHERE c.rotation_config IS NOT NULL
      AND c.rotation_config ? 'slots'
      AND c.rotation_config::text LIKE '%' || p_player_id::text || '%'
  LOOP
    IF jsonb_typeof(v_cat.rotation_config -> 'slots') = 'object' THEN
      SELECT jsonb_object_agg(
        kv.key,
        CASE
          WHEN (kv.value ->> 'player_id') = p_player_id::text
            THEN jsonb_set(kv.value, '{display_name}', to_jsonb(v_clean_name))
          ELSE kv.value
        END
      )
      INTO v_new_slots
      FROM jsonb_each(v_cat.rotation_config -> 'slots') AS kv;

      IF v_new_slots IS NOT NULL THEN
        UPDATE public.categories
        SET rotation_config = jsonb_set(v_cat.rotation_config, '{slots}', v_new_slots)
        WHERE id = v_cat.id;
      END IF;
    ELSIF jsonb_typeof(v_cat.rotation_config -> 'slots') = 'array' THEN
      SELECT COALESCE(
        jsonb_agg(
          CASE
            WHEN (elem ->> 'player_id') = p_player_id::text
              THEN jsonb_set(elem, '{display_name}', to_jsonb(v_clean_name))
            ELSE elem
          END
        ),
        '[]'::jsonb
      )
      INTO v_new_slots
      FROM jsonb_array_elements(v_cat.rotation_config -> 'slots') AS elem;

      UPDATE public.categories
      SET rotation_config = jsonb_set(v_cat.rotation_config, '{slots}', v_new_slots)
      WHERE id = v_cat.id;
    END IF;
  END LOOP;

  -- 8. Write audit_logs with UUID entity_id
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
    v_effective_club_id,
    p_tournament_id,
    v_caller_id,
    'rename_ghost_player',
    'player',
    p_player_id,
    jsonb_build_object(
      'old_value', jsonb_build_object('display_name', v_old_name),
      'new_value', jsonb_build_object('display_name', v_clean_name),
      'reason', v_clean_reason,
      'updated_teams_count', v_updated_teams_count
    )
  );

  RETURN jsonb_build_object(
    'player_id', p_player_id,
    'old_name', v_old_name,
    'new_name', v_clean_name,
    'updated_teams_count', v_updated_teams_count,
    'duplicate_warning', v_duplicate_warning
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rename_ghost_player(UUID, TEXT, UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rename_ghost_player(UUID, TEXT, UUID, UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
