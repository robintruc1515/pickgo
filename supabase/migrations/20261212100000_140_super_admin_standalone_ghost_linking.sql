-- ============================================================================
-- Migration 140: Super Admin Standalone Tournament Ghosts + Atomic Account Linking
-- ============================================================================
-- 100% additive-only:
--   1. Idempotently materializes unlinked Ghost Players (`public.players` with
--      `profile_id IS NULL`) for standalone / club tournaments where `team_roster`
--      had `player_id IS NULL` OR `teams` had no `team_roster` rows yet (e.g.,
--      `Pick thách đấu`, `Pick Nữ Thách Đấu`, `Mini game nội bộ`).
--   2. Adds `public.admin_list_all_ghost_players(p_scope, p_search, p_limit, p_offset, p_club_id)`
--      and updates `admin_list_ghost_players` to use `LEFT JOIN public.clubs`.
--   3. Adds `public.admin_search_linkable_accounts(p_query, p_limit)`.
--   4. Adds `public.admin_link_ghost_to_user(p_ghost_player_id, p_target_user_id, p_reason)`
--      handling both Branch A (`direct_attach`) and Branch B (`merge_into_existing`),
--      preserving 100% match/tournament history and logging strict UUID `entity_id`.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Idempotent Backfill of Unmaterialized Tournament Ghosts
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_tr         RECORD;
  v_tm         RECORD;
  v_pid        UUID;
  v_parts      TEXT[];
  v_raw_name   TEXT;
  v_clean_name TEXT;
BEGIN
  -- Pass A: `team_roster` rows that exist with `player_id IS NULL AND profile_id IS NULL`
  FOR v_tr IN
    SELECT
      tr.id AS roster_id,
      tr.team_id,
      tr.player_name,
      tr.gender,
      tm.tournament_id,
      t.club_id
    FROM public.team_roster tr
    JOIN public.teams tm ON tm.id = tr.team_id
    JOIN public.tournaments t ON t.id = tm.tournament_id
    WHERE tr.is_active = true
      AND tr.player_id IS NULL
      AND tr.profile_id IS NULL
      AND NULLIF(BTRIM(COALESCE(tr.player_name, '')), '') IS NOT NULL
    ORDER BY t.created_at ASC, tr.created_at ASC
  LOOP
    v_clean_name := BTRIM(v_tr.player_name);
    v_pid := NULL;

    -- Reuse existing Ghost in same tournament if exact name matches
    SELECT p.id
    INTO v_pid
    FROM public.team_roster tr2
    JOIN public.teams tm2 ON tm2.id = tr2.team_id
    JOIN public.players p ON p.id = tr2.player_id
    WHERE tm2.tournament_id = v_tr.tournament_id
      AND p.profile_id IS NULL
      AND LOWER(BTRIM(p.name)) = LOWER(v_clean_name)
    LIMIT 1;

    -- Or reuse existing Ghost in same club if club_id IS NOT NULL
    IF v_pid IS NULL AND v_tr.club_id IS NOT NULL THEN
      SELECT p.id
      INTO v_pid
      FROM public.players p
      WHERE p.club_id = v_tr.club_id
        AND p.profile_id IS NULL
        AND p.is_archived = false
        AND LOWER(BTRIM(p.name)) = LOWER(v_clean_name)
      ORDER BY p.created_at ASC
      LIMIT 1;
    END IF;

    IF v_pid IS NULL THEN
      INSERT INTO public.players (club_id, profile_id, name, gender, notes)
      VALUES (v_tr.club_id, NULL, v_clean_name, v_tr.gender, 'Tạo từ danh sách đội giải đấu')
      RETURNING id INTO v_pid;
    END IF;

    UPDATE public.team_roster
    SET player_id = v_pid
    WHERE id = v_tr.roster_id
      AND player_id IS NULL;
  END LOOP;

  -- Pass B: `teams` with 0 `team_roster` and 0 `team_players` rows (real tournaments, excluding empty placeholders)
  FOR v_tm IN
    SELECT
      tm.id AS team_id,
      tm.name AS team_name,
      tm.tournament_id,
      t.club_id,
      t.name AS tournament_name
    FROM public.teams tm
    JOIN public.tournaments t ON t.id = tm.tournament_id
    WHERE NOT EXISTS (SELECT 1 FROM public.team_roster tr WHERE tr.team_id = tm.id)
      AND NOT EXISTS (SELECT 1 FROM public.team_players tp WHERE tp.team_id = tm.id)
      AND NULLIF(BTRIM(COALESCE(tm.name, '')), '') IS NOT NULL
      AND tm.name NOT IN ('CLB Đội Nhà', 'CLB Đội Khách')
      AND (
        t.status::text <> 'draft'
        OR t.name = 'Mini game nội bộ'
        OR EXISTS (SELECT 1 FROM public.matches m WHERE m.tournament_id = t.id)
      )
    ORDER BY t.created_at ASC, tm.created_at ASC
  LOOP
    v_parts := regexp_split_to_array(BTRIM(v_tm.team_name), '\s+(?:-|–|—|\+|/|•)\s+');
    IF v_parts IS NULL OR array_length(v_parts, 1) IS NULL THEN
      v_parts := ARRAY[BTRIM(v_tm.team_name)];
    END IF;

    FOREACH v_raw_name IN ARRAY v_parts LOOP
      v_clean_name := BTRIM(COALESCE(v_raw_name, ''));
      IF v_clean_name = '' THEN
        CONTINUE;
      END IF;

      v_pid := NULL;

      SELECT p.id
      INTO v_pid
      FROM public.team_roster tr2
      JOIN public.teams tm2 ON tm2.id = tr2.team_id
      JOIN public.players p ON p.id = tr2.player_id
      WHERE tm2.tournament_id = v_tm.tournament_id
        AND p.profile_id IS NULL
        AND LOWER(BTRIM(p.name)) = LOWER(v_clean_name)
      LIMIT 1;

      IF v_pid IS NULL AND v_tm.club_id IS NOT NULL THEN
        SELECT p.id
        INTO v_pid
        FROM public.players p
        WHERE p.club_id = v_tm.club_id
          AND p.profile_id IS NULL
          AND p.is_archived = false
          AND LOWER(BTRIM(p.name)) = LOWER(v_clean_name)
        ORDER BY p.created_at ASC
        LIMIT 1;
      END IF;

      IF v_pid IS NULL THEN
        INSERT INTO public.players (club_id, profile_id, name, notes)
        VALUES (v_tm.club_id, NULL, v_clean_name, 'Tạo từ đội giải đấu: ' || v_tm.tournament_name)
        RETURNING id INTO v_pid;
      END IF;

      INSERT INTO public.team_roster (
        team_id, player_id, profile_id, player_name, is_active, role
      )
      VALUES (
        v_tm.team_id, v_pid, NULL, v_clean_name, true, 'member'
      );
    END LOOP;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. RPC: admin_list_all_ghost_players (Super Admin only, all scopes)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_all_ghost_players(
  p_scope   TEXT DEFAULT 'all',
  p_search  TEXT DEFAULT NULL,
  p_limit   INT DEFAULT 100,
  p_offset  INT DEFAULT 0,
  p_club_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_scope        TEXT := LOWER(BTRIM(COALESCE(p_scope, 'all')));
  v_search       TEXT := NULLIF(BTRIM(COALESCE(p_search, '')), '');
  v_limit        INT := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
  v_offset       INT := GREATEST(COALESCE(p_offset, 0), 0);
  v_total        INT := 0;
  v_count_all    INT := 0;
  v_count_std    INT := 0;
  v_count_club   INT := 0;
  v_items        JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  IF v_scope NOT IN ('all', 'standalone', 'club') THEN
    v_scope := 'all';
  END IF;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE pl.club_id IS NULL)::int,
    COUNT(*) FILTER (WHERE pl.club_id IS NOT NULL)::int
  INTO v_count_all, v_count_std, v_count_club
  FROM public.players pl
  WHERE pl.profile_id IS NULL
    AND pl.is_archived = false;

  WITH enriched AS (
    SELECT
      pl.id AS player_id,
      pl.name AS display_name,
      pl.name,
      pl.gender::text AS gender,
      pl.skill_tier AS skill_tier_code,
      pl.club_id,
      c.name AS club_name,
      pl.dupr_rating,
      pl.created_at,
      CASE
        WHEN c.name IS NOT NULL THEN ARRAY[c.name]
        ELSE '{}'::text[]
      END AS club_names,
      COALESCE((
        SELECT ARRAY_AGG(DISTINCT tn ORDER BY tn)
        FROM (
          SELECT t.name AS tn
          FROM public.team_roster tr
          JOIN public.teams tm ON tm.id = tr.team_id
          JOIN public.tournaments t ON t.id = tm.tournament_id
          WHERE tr.player_id = pl.id AND tr.is_active = true
          UNION
          SELECT t.name AS tn
          FROM public.registrations r
          JOIN public.tournaments t ON t.id = r.tournament_id
          WHERE r.player_id = pl.id OR r.partner_player_id = pl.id
          UNION
          SELECT t.name AS tn
          FROM public.matches m
          JOIN public.tournaments t ON t.id = m.tournament_id
          WHERE pl.id = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[]))
             OR pl.id = ANY(COALESCE(m.team_b_player_ids, '{}'::uuid[]))
        ) sub_t
        WHERE tn IS NOT NULL AND BTRIM(tn) <> ''
      ), '{}'::text[]) AS tournament_names,
      COALESCE((
        SELECT COUNT(DISTINCT mid)::int
        FROM (
          SELECT m.id AS mid
          FROM public.team_roster tr
          JOIN public.matches m ON (m.team1_id = tr.team_id OR m.team2_id = tr.team_id)
          WHERE tr.player_id = pl.id
            AND tr.is_active = true
            AND m.status::text <> 'cancelled'
          UNION
          SELECT m.id AS mid
          FROM public.matches m
          WHERE (
            pl.id = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[]))
            OR pl.id = ANY(COALESCE(m.team_b_player_ids, '{}'::uuid[]))
          )
            AND m.status::text <> 'cancelled'
          UNION
          SELECT sm.id AS mid
          FROM public.team_sub_matches sm
          WHERE (
            pl.id = ANY(COALESCE(sm.team_a_player_ids, '{}'::uuid[]))
            OR pl.id = ANY(COALESCE(sm.team_b_player_ids, '{}'::uuid[]))
          )
            AND sm.status::text <> 'cancelled'
        ) sub_m
      ), 0) AS all_matches_count,
      COALESCE(vcs.tournaments_played, 0)::int AS career_tournaments_played,
      COALESCE(vcs.matches_played, 0)::int AS matches_played,
      COALESCE(vcs.matches_won, 0)::int AS matches_won,
      COALESCE(vcs.win_rate, 0) AS win_rate,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.trophy_awards ta
        WHERE ta.player_id = pl.id AND ta.status = 'granted'
      ), 0) AS trophy_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.team_roster tr
        WHERE tr.player_id = pl.id AND tr.is_active = true
      ), 0) AS team_roster_count,
      COALESCE(
        NULLIF(BTRIM(pl.phone), ''),
        (
          SELECT COALESCE(
            NULLIF(BTRIM(r.phone), ''),
            NULLIF(BTRIM(r.preferred_partner_phone), ''),
            NULLIF(BTRIM(r.partner_phone), '')
          )
          FROM public.registrations r
          WHERE r.player_id = pl.id OR r.partner_player_id = pl.id
          ORDER BY r.created_at DESC
          LIMIT 1
        )
      ) AS contact_phone
    FROM public.players pl
    LEFT JOIN public.clubs c ON c.id = pl.club_id
    LEFT JOIN public.v_player_career_stats vcs ON vcs.player_id = pl.id
    WHERE pl.profile_id IS NULL
      AND pl.is_archived = false
  ),
  scoped AS (
    SELECT
      e.*,
      GREATEST(e.career_tournaments_played, COALESCE(array_length(e.tournament_names, 1), 0)) AS tournaments_count,
      GREATEST(e.matches_played, e.all_matches_count) AS matches_count,
      CASE
        WHEN e.club_id IS NOT NULL THEN 'club'
        WHEN COALESCE(array_length(e.tournament_names, 1), 0) > 0 THEN 'standalone_tournament'
        ELSE 'orphan'
      END AS source_scope
    FROM enriched e
    WHERE (
      v_scope = 'all'
      OR (v_scope = 'standalone' AND e.club_id IS NULL)
      OR (v_scope = 'club' AND e.club_id IS NOT NULL AND (p_club_id IS NULL OR e.club_id = p_club_id))
    )
      AND (
        v_search IS NULL
        OR e.display_name ILIKE '%' || v_search || '%'
        OR COALESCE(e.club_name, '') ILIKE '%' || v_search || '%'
        OR array_to_string(e.tournament_names, ' ') ILIKE '%' || v_search || '%'
        OR COALESCE(e.contact_phone, '') ILIKE '%' || v_search || '%'
      )
  )
  SELECT COUNT(*)::int INTO v_total FROM scoped;

  WITH enriched AS (
    SELECT
      pl.id AS player_id,
      pl.name AS display_name,
      pl.name,
      pl.gender::text AS gender,
      pl.skill_tier AS skill_tier_code,
      pl.club_id,
      c.name AS club_name,
      pl.dupr_rating,
      pl.created_at,
      CASE
        WHEN c.name IS NOT NULL THEN ARRAY[c.name]
        ELSE '{}'::text[]
      END AS club_names,
      COALESCE((
        SELECT ARRAY_AGG(DISTINCT tn ORDER BY tn)
        FROM (
          SELECT t.name AS tn
          FROM public.team_roster tr
          JOIN public.teams tm ON tm.id = tr.team_id
          JOIN public.tournaments t ON t.id = tm.tournament_id
          WHERE tr.player_id = pl.id AND tr.is_active = true
          UNION
          SELECT t.name AS tn
          FROM public.registrations r
          JOIN public.tournaments t ON t.id = r.tournament_id
          WHERE r.player_id = pl.id OR r.partner_player_id = pl.id
          UNION
          SELECT t.name AS tn
          FROM public.matches m
          JOIN public.tournaments t ON t.id = m.tournament_id
          WHERE pl.id = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[]))
             OR pl.id = ANY(COALESCE(m.team_b_player_ids, '{}'::uuid[]))
        ) sub_t
        WHERE tn IS NOT NULL AND BTRIM(tn) <> ''
      ), '{}'::text[]) AS tournament_names,
      COALESCE((
        SELECT COUNT(DISTINCT mid)::int
        FROM (
          SELECT m.id AS mid
          FROM public.team_roster tr
          JOIN public.matches m ON (m.team1_id = tr.team_id OR m.team2_id = tr.team_id)
          WHERE tr.player_id = pl.id
            AND tr.is_active = true
            AND m.status::text <> 'cancelled'
          UNION
          SELECT m.id AS mid
          FROM public.matches m
          WHERE (
            pl.id = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[]))
            OR pl.id = ANY(COALESCE(m.team_b_player_ids, '{}'::uuid[]))
          )
            AND m.status::text <> 'cancelled'
          UNION
          SELECT sm.id AS mid
          FROM public.team_sub_matches sm
          WHERE (
            pl.id = ANY(COALESCE(sm.team_a_player_ids, '{}'::uuid[]))
            OR pl.id = ANY(COALESCE(sm.team_b_player_ids, '{}'::uuid[]))
          )
            AND sm.status::text <> 'cancelled'
        ) sub_m
      ), 0) AS all_matches_count,
      COALESCE(vcs.tournaments_played, 0)::int AS career_tournaments_played,
      COALESCE(vcs.matches_played, 0)::int AS matches_played,
      COALESCE(vcs.matches_won, 0)::int AS matches_won,
      COALESCE(vcs.win_rate, 0) AS win_rate,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.trophy_awards ta
        WHERE ta.player_id = pl.id AND ta.status = 'granted'
      ), 0) AS trophy_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.team_roster tr
        WHERE tr.player_id = pl.id AND tr.is_active = true
      ), 0) AS team_roster_count,
      COALESCE(
        NULLIF(BTRIM(pl.phone), ''),
        (
          SELECT COALESCE(
            NULLIF(BTRIM(r.phone), ''),
            NULLIF(BTRIM(r.preferred_partner_phone), ''),
            NULLIF(BTRIM(r.partner_phone), '')
          )
          FROM public.registrations r
          WHERE r.player_id = pl.id OR r.partner_player_id = pl.id
          ORDER BY r.created_at DESC
          LIMIT 1
        )
      ) AS contact_phone
    FROM public.players pl
    LEFT JOIN public.clubs c ON c.id = pl.club_id
    LEFT JOIN public.v_player_career_stats vcs ON vcs.player_id = pl.id
    WHERE pl.profile_id IS NULL
      AND pl.is_archived = false
  ),
  scoped AS (
    SELECT
      e.*,
      GREATEST(e.career_tournaments_played, COALESCE(array_length(e.tournament_names, 1), 0)) AS tournaments_count,
      GREATEST(e.matches_played, e.all_matches_count) AS matches_count,
      CASE
        WHEN e.club_id IS NOT NULL THEN 'club'
        WHEN COALESCE(array_length(e.tournament_names, 1), 0) > 0 THEN 'standalone_tournament'
        ELSE 'orphan'
      END AS source_scope
    FROM enriched e
    WHERE (
      v_scope = 'all'
      OR (v_scope = 'standalone' AND e.club_id IS NULL)
      OR (v_scope = 'club' AND e.club_id IS NOT NULL AND (p_club_id IS NULL OR e.club_id = p_club_id))
    )
      AND (
        v_search IS NULL
        OR e.display_name ILIKE '%' || v_search || '%'
        OR COALESCE(e.club_name, '') ILIKE '%' || v_search || '%'
        OR array_to_string(e.tournament_names, ' ') ILIKE '%' || v_search || '%'
        OR COALESCE(e.contact_phone, '') ILIKE '%' || v_search || '%'
      )
    ORDER BY
      GREATEST(e.matches_played, e.all_matches_count) DESC,
      GREATEST(e.career_tournaments_played, COALESCE(array_length(e.tournament_names, 1), 0)) DESC,
      e.created_at DESC,
      e.display_name ASC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'player_id', s.player_id,
    'display_name', s.display_name,
    'name', s.name,
    'gender', s.gender,
    'skill_tier_code', s.skill_tier_code,
    'club_id', s.club_id,
    'club_name', s.club_name,
    'club_names', to_jsonb(s.club_names),
    'tournament_names', to_jsonb(s.tournament_names),
    'source_scope', s.source_scope,
    'tournaments_count', s.tournaments_count,
    'tournaments_played', s.tournaments_count,
    'matches_count', s.matches_count,
    'matches_played', s.matches_played,
    'matches_won', s.matches_won,
    'win_rate', s.win_rate,
    'trophy_count', s.trophy_count,
    'team_roster_count', s.team_roster_count,
    'contact_phone', s.contact_phone,
    'phone', s.contact_phone,
    'dupr_rating', s.dupr_rating,
    'created_at', s.created_at
  )), '[]'::jsonb)
  INTO v_items
  FROM scoped s;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'counts', jsonb_build_object(
      'all', v_count_all,
      'standalone', v_count_std,
      'club', v_count_club
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_all_ghost_players(TEXT, TEXT, INT, INT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_all_ghost_players(TEXT, TEXT, INT, INT, UUID) TO authenticated;

-- Also update legacy `admin_list_ghost_players` to use `LEFT JOIN public.clubs`
CREATE OR REPLACE FUNCTION public.admin_list_ghost_players(
  p_search TEXT DEFAULT NULL,
  p_club_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 30,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_scope TEXT := CASE WHEN p_club_id IS NOT NULL THEN 'club' ELSE 'all' END;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  RETURN public.admin_list_all_ghost_players(
    v_scope,
    p_search,
    p_limit,
    p_offset,
    p_club_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. RPC: admin_search_linkable_accounts (Super Admin only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_search_linkable_accounts(
  p_query TEXT DEFAULT NULL,
  p_limit INT DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_query        TEXT := NULLIF(BTRIM(COALESCE(p_query, '')), '');
  v_digits_query TEXT := NULLIF(regexp_replace(COALESCE(p_query, ''), '[^0-9]+', '', 'g'), '');
  v_limit        INT := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_items        JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  WITH base AS (
    SELECT
      pr.id AS user_id,
      COALESCE(
        NULLIF(BTRIM(pr.display_name), ''),
        NULLIF(BTRIM(pr.full_name), ''),
        NULLIF(BTRIM(pr.name), ''),
        'Thành viên PickGo'
      ) AS display_name,
      pr.avatar_url,
      pr.gender::text AS gender,
      u.email::text AS email,
      COALESCE(NULLIF(BTRIM(ppc.phone_number), ''), NULLIF(BTRIM(pr.phone), '')) AS phone_number,
      pr.is_suspended,
      pr.created_at,
      (
        SELECT p.id
        FROM public.players p
        LEFT JOIN public.v_player_career_stats vcs ON vcs.player_id = p.id
        WHERE p.profile_id = pr.id
          AND p.is_archived = false
        ORDER BY
          COALESCE(vcs.matches_played, 0) DESC,
          (p.club_id IS NULL) DESC,
          p.created_at ASC
        LIMIT 1
      ) AS existing_player_id,
      COALESCE((
        SELECT COUNT(DISTINCT mid)::int
        FROM (
          SELECT m.id AS mid
          FROM public.players p
          JOIN public.team_roster tr ON tr.player_id = p.id
          JOIN public.matches m ON (m.team1_id = tr.team_id OR m.team2_id = tr.team_id)
          WHERE p.profile_id = pr.id AND m.status::text <> 'cancelled'
          UNION
          SELECT m.id AS mid
          FROM public.players p
          JOIN public.matches m ON (
            p.id = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[]))
            OR p.id = ANY(COALESCE(m.team_b_player_ids, '{}'::uuid[]))
          )
          WHERE p.profile_id = pr.id AND m.status::text <> 'cancelled'
        ) sub_m
      ), 0) AS existing_matches_count,
      COALESCE((
        SELECT COUNT(DISTINCT tid)::int
        FROM (
          SELECT tm.tournament_id AS tid
          FROM public.players p
          JOIN public.team_roster tr ON tr.player_id = p.id
          JOIN public.teams tm ON tm.id = tr.team_id
          WHERE p.profile_id = pr.id
          UNION
          SELECT m.tournament_id AS tid
          FROM public.players p
          JOIN public.matches m ON (
            p.id = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[]))
            OR p.id = ANY(COALESCE(m.team_b_player_ids, '{}'::uuid[]))
          )
          WHERE p.profile_id = pr.id
        ) sub_t
      ), 0) AS existing_tournaments_count,
      COALESCE((
        SELECT ARRAY_AGG(DISTINCT c.name ORDER BY c.name)
        FROM public.club_members cm
        JOIN public.clubs c ON c.id = cm.club_id
        WHERE cm.user_id = pr.id AND cm.status = 'active'
      ), '{}'::text[]) AS club_names
    FROM public.profiles pr
    LEFT JOIN public.profile_private_contacts ppc ON ppc.user_id = pr.id
    LEFT JOIN auth.users u ON u.id = pr.id
    WHERE pr.merged_into_user_id IS NULL
      AND (
        v_query IS NULL
        OR COALESCE(pr.display_name, '') ILIKE '%' || v_query || '%'
        OR COALESCE(pr.full_name, '') ILIKE '%' || v_query || '%'
        OR COALESCE(pr.name, '') ILIKE '%' || v_query || '%'
        OR COALESCE(u.email, '') ILIKE '%' || v_query || '%'
        OR COALESCE(ppc.phone_number, '') ILIKE '%' || v_query || '%'
        OR (
          v_digits_query IS NOT NULL
          AND length(v_digits_query) >= 3
          AND COALESCE(ppc.phone_normalized, '') LIKE '%' || v_digits_query || '%'
        )
      )
    ORDER BY pr.created_at DESC
    LIMIT v_limit
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'user_id', b.user_id,
    'display_name', b.display_name,
    'avatar_url', b.avatar_url,
    'gender', b.gender,
    'email', b.email,
    'phone_number', b.phone_number,
    'is_suspended', b.is_suspended,
    'existing_player_id', b.existing_player_id,
    'existing_matches_count', b.existing_matches_count,
    'existing_tournaments_count', b.existing_tournaments_count,
    'club_names', to_jsonb(b.club_names)
  )), '[]'::jsonb)
  INTO v_items
  FROM base b;

  RETURN v_items;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_search_linkable_accounts(TEXT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_search_linkable_accounts(TEXT, INT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC: admin_link_ghost_to_user (Atomic Branch A Direct Attach & Branch B Merge)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_link_ghost_to_user(
  p_ghost_player_id UUID,
  p_target_user_id  UUID,
  p_reason          TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id            UUID := (SELECT auth.uid());
  v_clean_reason        TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_ghost               RECORD;
  v_target              RECORD;
  v_target_name         TEXT;
  v_existing_player_id  UUID := NULL;
  v_existing_club_id    UUID := NULL;
  v_existing_has_history BOOLEAN := false;
  v_lock_id             UUID;
  v_final_player_id     UUID;
  v_mode                TEXT;
  v_source_scope        TEXT;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  IF p_ghost_player_id IS NULL OR p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_LINK_PARAMETERS';
  END IF;

  SELECT
    p.id,
    COALESCE(
      NULLIF(BTRIM(p.display_name), ''),
      NULLIF(BTRIM(p.full_name), ''),
      NULLIF(BTRIM(p.name), ''),
      'Thành viên PickGo'
    ) AS resolved_name,
    p.merged_into_user_id
  INTO v_target
  FROM public.profiles p
  WHERE p.id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_target.merged_into_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'TARGET_USER_NOT_FOUND';
  END IF;

  v_target_name := v_target.resolved_name;

  SELECT id, club_id, profile_id, name, gender
  INTO v_ghost
  FROM public.players
  WHERE id = p_ghost_player_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'GHOST_PLAYER_NOT_FOUND';
  END IF;

  IF v_ghost.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_A_GHOST_PLAYER';
  END IF;

  v_source_scope := CASE
    WHEN v_ghost.club_id IS NOT NULL THEN 'club'
    ELSE 'standalone_tournament'
  END;

  -- Resolve existing linked player record for target user
  IF v_ghost.club_id IS NOT NULL THEN
    SELECT p.id, p.club_id
    INTO v_existing_player_id, v_existing_club_id
    FROM public.players p
    WHERE p.profile_id = p_target_user_id
      AND p.club_id = v_ghost.club_id
      AND p.is_archived = false
      AND p.id <> p_ghost_player_id
    LIMIT 1;
  END IF;

  IF v_existing_player_id IS NULL THEN
    SELECT p.id, p.club_id
    INTO v_existing_player_id, v_existing_club_id
    FROM public.players p
    LEFT JOIN public.v_player_career_stats vcs ON vcs.player_id = p.id
    WHERE p.profile_id = p_target_user_id
      AND p.is_archived = false
      AND p.id <> p_ghost_player_id
      AND (v_ghost.club_id IS NULL OR p.club_id = v_ghost.club_id OR p.club_id IS NULL)
    ORDER BY
      (p.club_id IS NOT DISTINCT FROM v_ghost.club_id) DESC,
      COALESCE(vcs.matches_played, 0) DESC,
      p.created_at ASC
    LIMIT 1;
  END IF;

  -- Lock players in ascending UUID order to avoid deadlocks
  FOR v_lock_id IN
    SELECT id FROM public.players
    WHERE id = ANY(ARRAY[p_ghost_player_id, v_existing_player_id])
      AND id IS NOT NULL
    ORDER BY id ASC
  LOOP
    PERFORM 1 FROM public.players WHERE id = v_lock_id FOR UPDATE;
  END LOOP;

  -- Re-check ghost profile_id after acquiring row lock
  IF EXISTS (SELECT 1 FROM public.players WHERE id = p_ghost_player_id AND profile_id IS NOT NULL) THEN
    RAISE EXCEPTION 'NOT_A_GHOST_PLAYER';
  END IF;

  IF v_existing_player_id IS NOT NULL THEN
    v_existing_has_history := (
      EXISTS (SELECT 1 FROM public.team_roster tr WHERE tr.player_id = v_existing_player_id)
      OR EXISTS (
        SELECT 1 FROM public.matches m
        WHERE v_existing_player_id = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[]))
           OR v_existing_player_id = ANY(COALESCE(m.team_b_player_ids, '{}'::uuid[]))
      )
      OR EXISTS (
        SELECT 1 FROM public.team_sub_matches sm
        WHERE v_existing_player_id = ANY(COALESCE(sm.team_a_player_ids, '{}'::uuid[]))
           OR v_existing_player_id = ANY(COALESCE(sm.team_b_player_ids, '{}'::uuid[]))
      )
      OR EXISTS (
        SELECT 1 FROM public.registrations r
        WHERE r.player_id = v_existing_player_id OR r.partner_player_id = v_existing_player_id
      )
      OR EXISTS (SELECT 1 FROM public.trophy_awards ta WHERE ta.player_id = v_existing_player_id)
      OR EXISTS (SELECT 1 FROM public.title_awards ta WHERE ta.player_id = v_existing_player_id)
      OR EXISTS (SELECT 1 FROM public.scar_session_participants ssp WHERE ssp.player_id = v_existing_player_id)
      OR EXISTS (SELECT 1 FROM public.water_match_participants wmp WHERE wmp.player_id = v_existing_player_id)
      OR EXISTS (SELECT 1 FROM public.club_dues cd WHERE cd.player_id = v_existing_player_id)
    );
  END IF;

  -- Permit ledger & hidden-rating cleanup cleanly inside this atomic transaction
  PERFORM set_config('pickgo.allow_recompute', 'true', true);

  IF v_existing_player_id IS NULL OR NOT v_existing_has_history THEN
    -- =======================================================================
    -- BRANCH A (`direct_attach`): Preserve ghost's player_id and attach user
    -- =======================================================================
    IF v_existing_player_id IS NOT NULL AND v_existing_club_id IS NOT DISTINCT FROM v_ghost.club_id THEN
      DELETE FROM public.club_leaderboard_entries WHERE player_id = v_existing_player_id;
      DELETE FROM public.player_hidden_rating_ledger WHERE player_id = v_existing_player_id;
      DELETE FROM public.player_hidden_ratings WHERE player_id = v_existing_player_id;
      DELETE FROM public.player_skill_badges WHERE player_id = v_existing_player_id;
      DELETE FROM public.club_top_tier_honors WHERE player_id = v_existing_player_id;
      DELETE FROM public.player_unlocked_frames WHERE player_id = v_existing_player_id;
      DELETE FROM public.players WHERE id = v_existing_player_id;
    END IF;

    UPDATE public.players
    SET
      profile_id = p_target_user_id,
      name = v_target_name,
      is_archived = false,
      archived_at = NULL,
      archived_reason = NULL,
      updated_at = now()
    WHERE id = p_ghost_player_id;

    UPDATE public.team_roster
    SET
      profile_id = p_target_user_id,
      player_name = v_target_name
    WHERE player_id = p_ghost_player_id;

    INSERT INTO public.team_players (team_id, player_id)
    SELECT DISTINCT tr.team_id, p_target_user_id
    FROM public.team_roster tr
    WHERE tr.player_id = p_ghost_player_id
    ON CONFLICT (team_id, player_id) DO NOTHING;

    UPDATE public.club_leaderboard_entries
    SET
      user_id = p_target_user_id,
      display_name = v_target_name,
      updated_at = now()
    WHERE player_id = p_ghost_player_id;

    UPDATE public.player_hidden_ratings
    SET
      profile_id = p_target_user_id,
      updated_at = now()
    WHERE player_id = p_ghost_player_id;

    UPDATE public.player_skill_badges
    SET
      profile_id = p_target_user_id,
      updated_at = now()
    WHERE player_id = p_ghost_player_id;

    DELETE FROM public.player_skill_badges
    WHERE profile_id = p_target_user_id
      AND player_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.player_skill_badges verified
        WHERE verified.profile_id = p_target_user_id
          AND verified.player_id IS NOT NULL
      );

    UPDATE public.club_top_tier_honors
    SET
      profile_id = p_target_user_id,
      updated_at = now()
    WHERE player_id = p_ghost_player_id;

    v_final_player_id := p_ghost_player_id;
    v_mode := 'direct_attach';
  ELSE
    -- =======================================================================
    -- BRANCH B (`merge_into_existing`): Move all refs from ghost -> existing
    -- =======================================================================
    UPDATE public.team_roster
    SET
      player_id = v_existing_player_id,
      profile_id = p_target_user_id,
      player_name = v_target_name
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.team_roster tr2
        WHERE tr2.team_id = public.team_roster.team_id
          AND tr2.player_id = v_existing_player_id
      );
    DELETE FROM public.team_roster WHERE player_id = p_ghost_player_id;

    INSERT INTO public.team_players (team_id, player_id)
    SELECT DISTINCT tr.team_id, p_target_user_id
    FROM public.team_roster tr
    WHERE tr.player_id = v_existing_player_id
    ON CONFLICT (team_id, player_id) DO NOTHING;

    UPDATE public.registrations
    SET
      player_id = v_existing_player_id,
      user_id = COALESCE(user_id, p_target_user_id),
      player_name = v_target_name
    WHERE player_id = p_ghost_player_id;

    UPDATE public.registrations
    SET
      partner_player_id = v_existing_player_id,
      partner_name = v_target_name
    WHERE partner_player_id = p_ghost_player_id;

    UPDATE public.matches
    SET
      team_a_player_ids = array_replace(team_a_player_ids, p_ghost_player_id, v_existing_player_id),
      updated_at = now()
    WHERE team_a_player_ids IS NOT NULL
      AND p_ghost_player_id = ANY(team_a_player_ids);

    UPDATE public.matches
    SET
      team_b_player_ids = array_replace(team_b_player_ids, p_ghost_player_id, v_existing_player_id),
      updated_at = now()
    WHERE team_b_player_ids IS NOT NULL
      AND p_ghost_player_id = ANY(team_b_player_ids);

    UPDATE public.team_sub_matches
    SET
      team_a_player_ids = array_replace(team_a_player_ids, p_ghost_player_id, v_existing_player_id),
      updated_at = now()
    WHERE team_a_player_ids IS NOT NULL
      AND p_ghost_player_id = ANY(team_a_player_ids);

    UPDATE public.team_sub_matches
    SET
      team_b_player_ids = array_replace(team_b_player_ids, p_ghost_player_id, v_existing_player_id),
      updated_at = now()
    WHERE team_b_player_ids IS NOT NULL
      AND p_ghost_player_id = ANY(team_b_player_ids);

    UPDATE public.trophy_awards
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.trophy_awards ta2
        WHERE ta2.tournament_id = public.trophy_awards.tournament_id
          AND ta2.player_id = v_existing_player_id
          AND ta2.placement = public.trophy_awards.placement
      );
    DELETE FROM public.trophy_awards WHERE player_id = p_ghost_player_id;

    UPDATE public.title_awards
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.title_awards ta2
        WHERE ta2.player_id = v_existing_player_id
          AND ta2.title_definition_id = public.title_awards.title_definition_id
      );
    DELETE FROM public.title_awards WHERE player_id = p_ghost_player_id;

    UPDATE public.player_badges
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.player_badges pb2
        WHERE pb2.club_id = public.player_badges.club_id
          AND pb2.player_id = v_existing_player_id
          AND pb2.badge_id = public.player_badges.badge_id
          AND COALESCE(pb2.tournament_id, '00000000-0000-0000-0000-000000000000'::uuid)
              = COALESCE(public.player_badges.tournament_id, '00000000-0000-0000-0000-000000000000'::uuid)
          AND COALESCE(pb2.category_id, '00000000-0000-0000-0000-000000000000'::uuid)
              = COALESCE(public.player_badges.category_id, '00000000-0000-0000-0000-000000000000'::uuid)
      );
    DELETE FROM public.player_badges WHERE player_id = p_ghost_player_id;

    UPDATE public.player_unlocked_frames
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.player_unlocked_frames f2
        WHERE f2.player_id = v_existing_player_id
          AND f2.frame_id = public.player_unlocked_frames.frame_id
      );
    DELETE FROM public.player_unlocked_frames WHERE player_id = p_ghost_player_id;

    UPDATE public.player_asset_ownership
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.player_asset_ownership pao2
        WHERE pao2.player_id = v_existing_player_id
          AND pao2.asset_key = public.player_asset_ownership.asset_key
          AND pao2.source_title_award_id IS NOT DISTINCT FROM public.player_asset_ownership.source_title_award_id
      );
    DELETE FROM public.player_asset_ownership WHERE player_id = p_ghost_player_id;

    UPDATE public.club_award_grants
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id;

    UPDATE public.hall_records
    SET holder_player_id = v_existing_player_id
    WHERE holder_player_id = p_ghost_player_id;

    UPDATE public.club_dues
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id;

    UPDATE public.club_activity_rsvps
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.club_activity_rsvps r2
        WHERE r2.activity_id = public.club_activity_rsvps.activity_id
          AND r2.player_id = v_existing_player_id
      );
    DELETE FROM public.club_activity_rsvps WHERE player_id = p_ghost_player_id;

    UPDATE public.club_pair_blacklists
    SET player_a_id = v_existing_player_id
    WHERE player_a_id = p_ghost_player_id
      AND player_b_id <> v_existing_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.club_pair_blacklists cpb2
        WHERE cpb2.club_id = public.club_pair_blacklists.club_id
          AND cpb2.series_key = public.club_pair_blacklists.series_key
          AND cpb2.player_a_id = v_existing_player_id
          AND cpb2.player_b_id = public.club_pair_blacklists.player_b_id
      );
    UPDATE public.club_pair_blacklists
    SET player_b_id = v_existing_player_id
    WHERE player_b_id = p_ghost_player_id
      AND player_a_id <> v_existing_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.club_pair_blacklists cpb2
        WHERE cpb2.club_id = public.club_pair_blacklists.club_id
          AND cpb2.series_key = public.club_pair_blacklists.series_key
          AND cpb2.player_a_id = public.club_pair_blacklists.player_a_id
          AND cpb2.player_b_id = v_existing_player_id
      );
    DELETE FROM public.club_pair_blacklists
    WHERE player_a_id = p_ghost_player_id OR player_b_id = p_ghost_player_id;

    UPDATE public.scar_session_participants
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.scar_session_participants s2
        WHERE s2.session_id = public.scar_session_participants.session_id
          AND s2.player_id = v_existing_player_id
      );
    DELETE FROM public.scar_session_participants WHERE player_id = p_ghost_player_id;

    UPDATE public.scar_match_participants
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.scar_match_participants s2
        WHERE s2.scar_match_id = public.scar_match_participants.scar_match_id
          AND s2.player_id = v_existing_player_id
      );
    DELETE FROM public.scar_match_participants WHERE player_id = p_ghost_player_id;

    UPDATE public.water_match_participants
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.water_match_participants w2
        WHERE w2.water_match_id = public.water_match_participants.water_match_id
          AND w2.player_id = v_existing_player_id
      );
    DELETE FROM public.water_match_participants WHERE player_id = p_ghost_player_id;

    UPDATE public.player_hidden_rating_ledger
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id;

    UPDATE public.tournament_player_claims
    SET target_player_id = v_existing_player_id
    WHERE target_player_id = p_ghost_player_id
      AND status <> 'pending';

    UPDATE public.tournament_player_claim_links
    SET player_id = v_existing_player_id
    WHERE player_id = p_ghost_player_id
      AND status <> 'active';

    DELETE FROM public.club_leaderboard_entries WHERE player_id = p_ghost_player_id;
    DELETE FROM public.player_hidden_ratings WHERE player_id = p_ghost_player_id;
    DELETE FROM public.player_skill_badges WHERE player_id = p_ghost_player_id;
    DELETE FROM public.club_top_tier_honors WHERE player_id = p_ghost_player_id;

    DELETE FROM public.players
    WHERE id = p_ghost_player_id
      AND profile_id IS NULL;

    v_final_player_id := v_existing_player_id;
    v_mode := 'merge_into_existing';
  END IF;

  -- Close pending/active tournament claims targeting this ghost
  UPDATE public.tournament_player_claims
  SET
    status = 'approved',
    target_player_id = v_final_player_id,
    reviewed_by = v_actor_id,
    reviewed_at = now()
  WHERE target_player_id IN (p_ghost_player_id, v_final_player_id)
    AND claimant_user_id = p_target_user_id
    AND status = 'pending';

  UPDATE public.tournament_player_claim_links
  SET
    status = 'claimed',
    claimed_by = COALESCE(claimed_by, p_target_user_id),
    claimed_at = COALESCE(claimed_at, now())
  WHERE player_id IN (p_ghost_player_id, v_final_player_id)
    AND status = 'active';

  -- Ensure active club membership if ghost belonged to a club
  IF v_ghost.club_id IS NOT NULL THEN
    INSERT INTO public.club_members (club_id, user_id, role, status, approved_by)
    VALUES (v_ghost.club_id, p_target_user_id, 'member', 'active', v_actor_id)
    ON CONFLICT (club_id, user_id) DO UPDATE
      SET status = CASE
            WHEN public.club_members.status = 'pending' THEN 'active'
            ELSE public.club_members.status
          END,
          updated_at = now();

    IF to_regprocedure('public.rebuild_club_leaderboard(uuid)') IS NOT NULL THEN
      PERFORM public.rebuild_club_leaderboard(v_ghost.club_id);
    END IF;
  END IF;

  -- Record strict UUID audit log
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
    v_ghost.club_id,
    NULL,
    v_actor_id,
    'super_admin_link_ghost_player',
    'player',
    v_final_player_id,
    jsonb_build_object(
      'ghost_player_id', p_ghost_player_id,
      'ghost_name', v_ghost.name,
      'target_user_id', p_target_user_id,
      'target_display_name', v_target_name,
      'final_player_id', v_final_player_id,
      'mode', v_mode,
      'source_scope', v_source_scope,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'mode', v_mode,
    'ghost_player_id', p_ghost_player_id,
    'ghost_name', v_ghost.name,
    'target_user_id', p_target_user_id,
    'target_display_name', v_target_name,
    'final_player_id', v_final_player_id,
    'source_scope', v_source_scope
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_link_ghost_to_user(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_link_ghost_to_user(UUID, UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
