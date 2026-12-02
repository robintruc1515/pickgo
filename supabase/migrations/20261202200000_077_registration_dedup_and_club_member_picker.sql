-- Migration 077: Anti-duplicate registration approval + remove_event_team + club member event picker RPCs
-- 100% additive migration (no db reset, no edits to prior migrations).

-- ---------------------------------------------------------------------------
-- 1. Link registrations -> teams cleanly & guard team_players against duplicates
-- ---------------------------------------------------------------------------
ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_registrations_team_id
  ON public.registrations (team_id)
  WHERE team_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.trg_fn_prevent_duplicate_team_player()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_category_id UUID;
BEGIN
  SELECT category_id INTO v_category_id
  FROM public.teams
  WHERE id = NEW.team_id;

  IF v_category_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.team_players tp
    JOIN public.teams t ON t.id = tp.team_id
    WHERE t.category_id = v_category_id
      AND t.withdrawn = false
      AND tp.team_id <> NEW.team_id
      AND tp.player_id = NEW.player_id
  ) THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_IN_EVENT';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_duplicate_team_player ON public.team_players;
CREATE TRIGGER trg_prevent_duplicate_team_player
  BEFORE INSERT ON public.team_players
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_prevent_duplicate_team_player();

-- ---------------------------------------------------------------------------
-- 2. RPC: approve_registration (row-locked, idempotent, anti-duplicate)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_registration(p_registration_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_reg RECORD;
  v_club_id UUID;
  v_team_name TEXT;
  v_team_id UUID;
  v_p1_profile_id UUID;
  v_p2_profile_id UUID;
  v_is_fixed_pair BOOLEAN := false;
  v_norm_name TEXT;
BEGIN
  SELECT *
  INTO v_reg
  FROM public.registrations
  WHERE id = p_registration_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'code', 'REGISTRATION_NOT_FOUND');
  END IF;

  SELECT club_id INTO v_club_id
  FROM public.tournaments
  WHERE id = v_reg.tournament_id;

  IF auth.uid() IS NULL OR NOT (
    (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_tournament_manager(v_reg.tournament_id)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- Idempotent guard: already approved or already linked to a team
  IF v_reg.status = 'approved' OR v_reg.team_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'status', 'already_approved',
      'team_id', v_reg.team_id,
      'idempotent', true
    );
  END IF;

  IF v_reg.category_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'code', 'CATEGORY_REQUIRED');
  END IF;

  -- Resolve profile IDs for team_players (which references profiles(id))
  IF v_reg.player_id IS NOT NULL THEN
    SELECT profile_id INTO v_p1_profile_id
    FROM public.players
    WHERE id = v_reg.player_id;
  END IF;
  v_p1_profile_id := COALESCE(v_p1_profile_id, v_reg.user_id);

  IF v_reg.partner_player_id IS NOT NULL THEN
    SELECT profile_id INTO v_p2_profile_id
    FROM public.players
    WHERE id = v_reg.partner_player_id;
    v_is_fixed_pair := true;
  ELSIF NULLIF(TRIM(COALESCE(v_reg.partner_name, '')), '') IS NOT NULL THEN
    v_is_fixed_pair := true;
  END IF;

  v_team_name := CASE
    WHEN NULLIF(TRIM(COALESCE(v_reg.partner_name, '')), '') IS NOT NULL
      THEN TRIM(v_reg.player_name) || ' - ' || TRIM(v_reg.partner_name)
    ELSE TRIM(v_reg.player_name)
  END;
  v_norm_name := LOWER(REGEXP_REPLACE(v_team_name, '\s+', ' ', 'g'));

  -- Check if player(s) or exact team name already exist in this event
  IF (v_p1_profile_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.team_players tp
        JOIN public.teams t ON t.id = tp.team_id
        WHERE t.category_id = v_reg.category_id
          AND t.withdrawn = false
          AND tp.player_id = v_p1_profile_id
      ))
     OR (v_p2_profile_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.team_players tp
        JOIN public.teams t ON t.id = tp.team_id
        WHERE t.category_id = v_reg.category_id
          AND t.withdrawn = false
          AND tp.player_id = v_p2_profile_id
      ))
     OR EXISTS (
        SELECT 1
        FROM public.teams t
        WHERE t.category_id = v_reg.category_id
          AND t.withdrawn = false
          AND LOWER(REGEXP_REPLACE(TRIM(t.name), '\s+', ' ', 'g')) = v_norm_name
      )
  THEN
    RETURN jsonb_build_object(
      'status', 'duplicate',
      'code', 'PLAYER_ALREADY_IN_EVENT',
      'message', 'VĐV này đã có trong danh sách thi đấu'
    );
  END IF;

  INSERT INTO public.teams (tournament_id, category_id, name, is_fixed_pair)
  VALUES (v_reg.tournament_id, v_reg.category_id, v_team_name, v_is_fixed_pair)
  RETURNING id INTO v_team_id;

  IF v_p1_profile_id IS NOT NULL THEN
    INSERT INTO public.team_players (team_id, player_id)
    VALUES (v_team_id, v_p1_profile_id)
    ON CONFLICT DO NOTHING;
  END IF;

  IF v_p2_profile_id IS NOT NULL AND v_p2_profile_id IS DISTINCT FROM v_p1_profile_id THEN
    INSERT INTO public.team_players (team_id, player_id)
    VALUES (v_team_id, v_p2_profile_id)
    ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.registrations
  SET status = 'approved',
      team_id = v_team_id
  WHERE id = v_reg.id;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club_id,
    v_reg.tournament_id,
    auth.uid(),
    'approve_registration',
    'registration',
    v_reg.id,
    jsonb_build_object('team_id', v_team_id, 'team_name', v_team_name, 'category_id', v_reg.category_id)
  );

  RETURN jsonb_build_object(
    'status', 'approved',
    'team_id', v_team_id,
    'team_name', v_team_name
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. RPC: remove_event_team (staff only, blocks if played matches exist)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.remove_event_team(
  p_event_id UUID,
  p_team_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tournament_id UUID;
  v_club_id UUID;
  v_team_name TEXT;
BEGIN
  SELECT t.id, t.club_id
  INTO v_tournament_id, v_club_id
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF v_tournament_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF auth.uid() IS NULL OR NOT (
    (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_tournament_manager(v_tournament_id)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.matches m
    WHERE m.category_id = p_event_id
      AND (m.team1_id = p_team_id OR m.team2_id = p_team_id)
      AND m.status::text IN ('in_progress', 'completed', 'confirmed')
  ) THEN
    RAISE EXCEPTION 'TEAM_HAS_PLAYED_MATCHES';
  END IF;

  SELECT name INTO v_team_name
  FROM public.teams
  WHERE id = p_team_id AND category_id = p_event_id;

  IF v_team_name IS NULL THEN
    RETURN jsonb_build_object('removed', false, 'code', 'TEAM_NOT_FOUND');
  END IF;

  DELETE FROM public.team_players
  WHERE team_id = p_team_id;

  UPDATE public.registrations
  SET status = 'rejected',
      team_id = NULL
  WHERE team_id = p_team_id;

  DELETE FROM public.teams
  WHERE id = p_team_id AND category_id = p_event_id;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club_id,
    v_tournament_id,
    auth.uid(),
    'remove_event_team',
    'team',
    p_team_id,
    jsonb_build_object('event_id', p_event_id, 'team_name', v_team_name)
  );

  RETURN jsonb_build_object(
    'removed', true,
    'team_id', p_team_id,
    'team_name', v_team_name
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. RPC: list_club_members_for_event_picker
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_club_members_for_event_picker(p_event_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tournament_id UUID;
  v_club_id UUID;
  v_members JSONB;
BEGIN
  SELECT t.id, t.club_id
  INTO v_tournament_id, v_club_id
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF v_tournament_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF auth.uid() IS NULL OR NOT (
    (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_tournament_manager(v_tournament_id)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_club_id IS NULL THEN
    RETURN jsonb_build_object('club_id', NULL, 'event_id', p_event_id, 'members', '[]'::jsonb);
  END IF;

  WITH active_event_profiles AS (
    SELECT DISTINCT tp.player_id AS profile_id
    FROM public.team_players tp
    JOIN public.teams t ON t.id = tp.team_id
    WHERE t.category_id = p_event_id
      AND t.withdrawn = false
  ),
  active_event_names AS (
    SELECT DISTINCT LOWER(REGEXP_REPLACE(TRIM(t.name), '\s+', ' ', 'g')) AS norm_name
    FROM public.teams t
    WHERE t.category_id = p_event_id
      AND t.withdrawn = false
  ),
  active_reg_players AS (
    SELECT DISTINCT r.player_id AS pid
    FROM public.registrations r
    WHERE r.category_id = p_event_id
      AND r.status = 'approved'
      AND r.player_id IS NOT NULL
    UNION
    SELECT DISTINCT r.partner_player_id AS pid
    FROM public.registrations r
    WHERE r.category_id = p_event_id
      AND r.status = 'approved'
      AND r.partner_player_id IS NOT NULL
  ),
  member_rows AS (
    SELECT
      cm.user_id,
      p.id AS player_id,
      COALESCE(
        NULLIF(TRIM(pr.display_name), ''),
        NULLIF(TRIM(pr.full_name), ''),
        NULLIF(TRIM(pr.name), ''),
        NULLIF(TRIM(p.name), ''),
        'Thành viên CLB'
      ) AS display_name,
      pr.avatar_url,
      COALESCE(p.gender::text, pr.gender::text) AS gender,
      true AS is_club_member,
      (p.id IS NOT NULL AND p.profile_id IS NULL) AS is_ghost,
      1 AS sort_priority
    FROM public.club_members cm
    JOIN public.profiles pr ON pr.id = cm.user_id
    LEFT JOIN LATERAL (
      SELECT pl.id, pl.profile_id, pl.name, pl.gender
      FROM public.players pl
      WHERE pl.club_id = v_club_id
        AND pl.profile_id = cm.user_id
      ORDER BY pl.created_at ASC
      LIMIT 1
    ) p ON true
    WHERE cm.club_id = v_club_id
      AND cm.status = 'active'
  ),
  ghost_or_extra_players AS (
    SELECT
      pl.profile_id AS user_id,
      pl.id AS player_id,
      COALESCE(NULLIF(TRIM(pl.name), ''), 'VĐV CLB') AS display_name,
      pr.avatar_url,
      COALESCE(pl.gender::text, pr.gender::text) AS gender,
      false AS is_club_member,
      (pl.profile_id IS NULL) AS is_ghost,
      2 AS sort_priority
    FROM public.players pl
    LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
    WHERE pl.club_id = v_club_id
      AND (
        pl.profile_id IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.club_members cm
          WHERE cm.club_id = v_club_id
            AND cm.status = 'active'
            AND cm.user_id = pl.profile_id
        )
      )
  ),
  combined AS (
    SELECT * FROM member_rows
    UNION ALL
    SELECT * FROM ghost_or_extra_players
  ),
  deduped AS (
    SELECT DISTINCT ON (COALESCE(c.user_id::text, 'player:' || c.player_id::text))
      c.user_id,
      c.player_id,
      c.display_name,
      c.avatar_url,
      c.gender,
      c.is_club_member,
      c.is_ghost,
      (
        (c.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM active_event_profiles aep WHERE aep.profile_id = c.user_id))
        OR (c.player_id IS NOT NULL AND EXISTS (SELECT 1 FROM active_reg_players arp WHERE arp.pid = c.player_id))
        OR EXISTS (SELECT 1 FROM active_event_names aen WHERE aen.norm_name = LOWER(REGEXP_REPLACE(TRIM(c.display_name), '\s+', ' ', 'g')))
      ) AS already_in_event
    FROM combined c
    ORDER BY COALESCE(c.user_id::text, 'player:' || c.player_id::text), c.sort_priority ASC
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'user_id', d.user_id,
        'player_id', d.player_id,
        'display_name', d.display_name,
        'avatar_url', d.avatar_url,
        'gender', d.gender,
        'is_club_member', d.is_club_member,
        'is_ghost', d.is_ghost,
        'already_in_event', d.already_in_event
      )
      ORDER BY d.already_in_event ASC, d.display_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_members
  FROM deduped d;

  RETURN jsonb_build_object(
    'club_id', v_club_id,
    'event_id', p_event_id,
    'members', v_members
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. RPC: bulk_add_club_members_to_event (individual & fixed-pair modes)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bulk_add_club_members_to_event(
  p_event_id UUID,
  p_entries JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tournament_id UUID;
  v_club_id UUID;
  v_entry JSONB;
  v_added_count INT := 0;
  v_skipped_count INT := 0;
  v_added_teams JSONB := '[]'::jsonb;
  v_team_id UUID;
  v_team_name TEXT;
  v_seed INT;
  v_u1 UUID;
  v_p1 UUID;
  v_n1 TEXT;
  v_g1 TEXT;
  v_u2 UUID;
  v_p2 UUID;
  v_n2 TEXT;
  v_g2 TEXT;
  v_norm_name TEXT;
BEGIN
  SELECT t.id, t.club_id
  INTO v_tournament_id, v_club_id
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF v_tournament_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF auth.uid() IS NULL OR NOT (
    (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_tournament_manager(v_tournament_id)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' THEN
    RETURN jsonb_build_object('added_count', 0, 'skipped_count', 0, 'added_teams', '[]'::jsonb);
  END IF;

  FOR v_entry IN SELECT * FROM jsonb_array_elements(p_entries)
  LOOP
    -- Fixed pair mode: { member_a: {...}, member_b: {...}, seed?: int }
    IF v_entry ? 'member_a' AND v_entry ? 'member_b' THEN
      v_u1 := NULLIF(v_entry->'member_a'->>'user_id', '')::uuid;
      v_p1 := NULLIF(v_entry->'member_a'->>'player_id', '')::uuid;
      v_n1 := COALESCE(NULLIF(TRIM(v_entry->'member_a'->>'display_name'), ''), 'VĐV 1');
      v_g1 := NULLIF(TRIM(COALESCE(v_entry->'member_a'->>'gender', '')), '');

      v_u2 := NULLIF(v_entry->'member_b'->>'user_id', '')::uuid;
      v_p2 := NULLIF(v_entry->'member_b'->>'player_id', '')::uuid;
      v_n2 := COALESCE(NULLIF(TRIM(v_entry->'member_b'->>'display_name'), ''), 'VĐV 2');
      v_g2 := NULLIF(TRIM(COALESCE(v_entry->'member_b'->>'gender', '')), '');
      v_seed := NULLIF(v_entry->>'seed', '')::int;

      IF (v_u1 IS NOT NULL AND v_u1 = v_u2) OR (v_p1 IS NOT NULL AND v_p1 = v_p2) THEN
        v_skipped_count := v_skipped_count + 1;
        CONTINUE;
      END IF;

      -- Ensure players row exists for user_id if missing
      IF v_club_id IS NOT NULL AND v_u1 IS NOT NULL AND v_p1 IS NULL THEN
        SELECT id INTO v_p1 FROM public.players WHERE club_id = v_club_id AND profile_id = v_u1 LIMIT 1;
        IF v_p1 IS NULL THEN
          INSERT INTO public.players (club_id, profile_id, name, gender)
          VALUES (v_club_id, v_u1, v_n1, CASE WHEN v_g1 IN ('male', 'female', 'other') THEN v_g1::public.gender_type ELSE NULL END)
          RETURNING id INTO v_p1;
        END IF;
      ELSIF v_p1 IS NOT NULL AND v_g1 IN ('male', 'female', 'other') THEN
        UPDATE public.players SET gender = v_g1::public.gender_type WHERE id = v_p1 AND gender IS NULL;
      END IF;

      IF v_club_id IS NOT NULL AND v_u2 IS NOT NULL AND v_p2 IS NULL THEN
        SELECT id INTO v_p2 FROM public.players WHERE club_id = v_club_id AND profile_id = v_u2 LIMIT 1;
        IF v_p2 IS NULL THEN
          INSERT INTO public.players (club_id, profile_id, name, gender)
          VALUES (v_club_id, v_u2, v_n2, CASE WHEN v_g2 IN ('male', 'female', 'other') THEN v_g2::public.gender_type ELSE NULL END)
          RETURNING id INTO v_p2;
        END IF;
      ELSIF v_p2 IS NOT NULL AND v_g2 IN ('male', 'female', 'other') THEN
        UPDATE public.players SET gender = v_g2::public.gender_type WHERE id = v_p2 AND gender IS NULL;
      END IF;

      v_team_name := v_n1 || ' - ' || v_n2;
      v_norm_name := LOWER(REGEXP_REPLACE(TRIM(v_team_name), '\s+', ' ', 'g'));

      IF (v_u1 IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.team_players tp JOIN public.teams t ON t.id = tp.team_id
            WHERE t.category_id = p_event_id AND t.withdrawn = false AND tp.player_id = v_u1
          ))
         OR (v_u2 IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.team_players tp JOIN public.teams t ON t.id = tp.team_id
            WHERE t.category_id = p_event_id AND t.withdrawn = false AND tp.player_id = v_u2
          ))
         OR EXISTS (
            SELECT 1 FROM public.teams t
            WHERE t.category_id = p_event_id AND t.withdrawn = false
              AND LOWER(REGEXP_REPLACE(TRIM(t.name), '\s+', ' ', 'g')) = v_norm_name
          )
      THEN
        v_skipped_count := v_skipped_count + 1;
        CONTINUE;
      END IF;

      INSERT INTO public.teams (tournament_id, category_id, name, seed, is_fixed_pair)
      VALUES (v_tournament_id, p_event_id, v_team_name, v_seed, true)
      RETURNING id INTO v_team_id;

      IF v_u1 IS NOT NULL THEN
        INSERT INTO public.team_players (team_id, player_id) VALUES (v_team_id, v_u1) ON CONFLICT DO NOTHING;
      END IF;
      IF v_u2 IS NOT NULL THEN
        INSERT INTO public.team_players (team_id, player_id) VALUES (v_team_id, v_u2) ON CONFLICT DO NOTHING;
      END IF;

      INSERT INTO public.registrations (
        tournament_id, category_id, user_id, player_id, partner_player_id,
        player_name, partner_name, gender, status, team_id
      ) VALUES (
        v_tournament_id, p_event_id, v_u1, v_p1, v_p2,
        v_n1, v_n2,
        CASE WHEN v_g1 IN ('male', 'female', 'other') THEN v_g1::public.gender_type ELSE NULL END,
        'approved', v_team_id
      );

      v_added_count := v_added_count + 1;
      v_added_teams := v_added_teams || jsonb_build_object('id', v_team_id, 'name', v_team_name);

    ELSE
      -- Individual / Random Partner mode: { user_id, player_id, display_name, gender }
      v_u1 := NULLIF(v_entry->>'user_id', '')::uuid;
      v_p1 := NULLIF(v_entry->>'player_id', '')::uuid;
      v_n1 := COALESCE(NULLIF(TRIM(v_entry->>'display_name'), ''), 'Thành viên CLB');
      v_g1 := NULLIF(TRIM(COALESCE(v_entry->>'gender', '')), '');
      v_seed := NULLIF(v_entry->>'seed', '')::int;

      IF v_club_id IS NOT NULL AND v_u1 IS NOT NULL AND v_p1 IS NULL THEN
        SELECT id INTO v_p1 FROM public.players WHERE club_id = v_club_id AND profile_id = v_u1 LIMIT 1;
        IF v_p1 IS NULL THEN
          INSERT INTO public.players (club_id, profile_id, name, gender)
          VALUES (v_club_id, v_u1, v_n1, CASE WHEN v_g1 IN ('male', 'female', 'other') THEN v_g1::public.gender_type ELSE NULL END)
          RETURNING id INTO v_p1;
        END IF;
      ELSIF v_p1 IS NOT NULL AND v_g1 IN ('male', 'female', 'other') THEN
        UPDATE public.players SET gender = v_g1::public.gender_type WHERE id = v_p1 AND gender IS NULL;
      END IF;

      v_norm_name := LOWER(REGEXP_REPLACE(TRIM(v_n1), '\s+', ' ', 'g'));

      IF (v_u1 IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.team_players tp JOIN public.teams t ON t.id = tp.team_id
            WHERE t.category_id = p_event_id AND t.withdrawn = false AND tp.player_id = v_u1
          ))
         OR (v_p1 IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.registrations r
            WHERE r.category_id = p_event_id AND r.status = 'approved'
              AND (r.player_id = v_p1 OR r.partner_player_id = v_p1)
          ))
         OR EXISTS (
            SELECT 1 FROM public.teams t
            WHERE t.category_id = p_event_id AND t.withdrawn = false
              AND LOWER(REGEXP_REPLACE(TRIM(t.name), '\s+', ' ', 'g')) = v_norm_name
          )
      THEN
        v_skipped_count := v_skipped_count + 1;
        CONTINUE;
      END IF;

      INSERT INTO public.teams (tournament_id, category_id, name, seed, is_fixed_pair)
      VALUES (v_tournament_id, p_event_id, v_n1, v_seed, false)
      RETURNING id INTO v_team_id;

      IF v_u1 IS NOT NULL THEN
        INSERT INTO public.team_players (team_id, player_id) VALUES (v_team_id, v_u1) ON CONFLICT DO NOTHING;
      END IF;

      INSERT INTO public.registrations (
        tournament_id, category_id, user_id, player_id,
        player_name, gender, status, team_id
      ) VALUES (
        v_tournament_id, p_event_id, v_u1, v_p1,
        v_n1,
        CASE WHEN v_g1 IN ('male', 'female', 'other') THEN v_g1::public.gender_type ELSE NULL END,
        'approved', v_team_id
      );

      v_added_count := v_added_count + 1;
      v_added_teams := v_added_teams || jsonb_build_object('id', v_team_id, 'name', v_n1);
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club_id,
    v_tournament_id,
    auth.uid(),
    'bulk_add_club_members_to_event',
    'category',
    p_event_id,
    jsonb_build_object('added_count', v_added_count, 'skipped_count', v_skipped_count)
  );

  RETURN jsonb_build_object(
    'added_count', v_added_count,
    'skipped_count', v_skipped_count,
    'added_teams', v_added_teams
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.approve_registration(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_event_team(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_club_members_for_event_picker(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_add_club_members_to_event(UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
