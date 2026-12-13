-- Migration 147: Unify Career Stats Across Matches & Team Sub-Matches, Backfill Titles/Trophies/Leaderboard on Club Transfer & Return Ghost Merge Suggestions

-- ============================================================================
-- 1. Pure SQL helpers (Vietnamese diacritic stripping & phone normalization)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._strip_vi_lower(p_text TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT TRIM(
    REGEXP_REPLACE(
      TRANSLATE(
        LOWER(COALESCE(p_text, '')),
        'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ',
        'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'
      ),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

CREATE OR REPLACE FUNCTION public._normalize_phone_vn(p_phone TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_digits TEXT := REGEXP_REPLACE(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
BEGIN
  IF v_digits = '' THEN
    RETURN NULL;
  END IF;
  IF LEFT(v_digits, 2) = '84' AND LENGTH(v_digits) >= 11 THEN
    v_digits := '0' || SUBSTRING(v_digits FROM 3);
  END IF;
  RETURN v_digits;
END;
$$;

-- ============================================================================
-- 2. Unified v_player_career_stats (matches via team_roster + array matches + team_sub_matches)
--    Strictly excludes water_matches & scar_matches; deduplicates parent match when sub-matches exist.
-- ============================================================================
CREATE OR REPLACE VIEW public.v_player_career_stats
WITH (security_invoker = true) AS
WITH team_match_rows AS (
  SELECT
    tr.player_id,
    m.tournament_id,
    m.id AS match_id,
    (m.winner_id IS NOT NULL AND m.winner_id = tr.team_id) AS is_win,
    COALESCE((
      SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team1_score ELSE gs.team2_score END)
      FROM public.game_scores gs WHERE gs.match_id = m.id
    ), 0)::BIGINT AS points_for,
    COALESCE((
      SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team2_score ELSE gs.team1_score END)
      FROM public.game_scores gs WHERE gs.match_id = m.id
    ), 0)::BIGINT AS points_against
  FROM public.team_roster tr
  JOIN public.matches m ON (m.team1_id = tr.team_id OR m.team2_id = tr.team_id)
  WHERE tr.player_id IS NOT NULL
    AND m.status::text IN ('completed', 'walkover')
    AND m.is_confirmed = true
    AND NOT EXISTS (
      SELECT 1
      FROM public.team_sub_matches sm
      WHERE sm.parent_match_id = m.id
        AND sm.status IN ('confirmed', 'completed', 'walkover')
    )
),
array_match_rows AS (
  SELECT
    pid AS player_id,
    m.tournament_id,
    m.id AS match_id,
    (m.winner_id IS NOT NULL AND (
      (side = 'a' AND m.winner_id = m.team1_id) OR
      (side = 'b' AND m.winner_id = m.team2_id)
    )) AS is_win,
    COALESCE((
      SELECT SUM(CASE WHEN side = 'a' THEN gs.team1_score ELSE gs.team2_score END)
      FROM public.game_scores gs WHERE gs.match_id = m.id
    ), 0)::BIGINT AS points_for,
    COALESCE((
      SELECT SUM(CASE WHEN side = 'a' THEN gs.team2_score ELSE gs.team1_score END)
      FROM public.game_scores gs WHERE gs.match_id = m.id
    ), 0)::BIGINT AS points_against
  FROM public.matches m
  CROSS JOIN LATERAL (
    SELECT 'a'::text AS side, unnest(COALESCE(m.team_a_player_ids, '{}'::uuid[])) AS pid
    UNION ALL
    SELECT 'b'::text AS side, unnest(COALESCE(m.team_b_player_ids, '{}'::uuid[])) AS pid
  ) expanded
  WHERE m.status::text IN ('completed', 'walkover')
    AND m.is_confirmed = true
    AND NOT EXISTS (
      SELECT 1
      FROM public.team_sub_matches sm
      WHERE sm.parent_match_id = m.id
        AND sm.status IN ('confirmed', 'completed', 'walkover')
    )
),
dedup_matches AS (
  SELECT DISTINCT ON (u.player_id, u.match_id)
    u.player_id,
    u.tournament_id,
    u.match_id,
    u.is_win,
    u.points_for,
    u.points_against
  FROM (
    SELECT 1 AS prio, * FROM team_match_rows
    UNION ALL
    SELECT 2 AS prio, * FROM array_match_rows
  ) u
  ORDER BY u.player_id, u.match_id, u.prio ASC
),
sub_match_rows AS (
  SELECT
    pid AS player_id,
    sm.tournament_id,
    sm.id AS match_id,
    (sm.winner_side = side) AS is_win,
    COALESCE(CASE WHEN side = 'a' THEN sm.score_a ELSE sm.score_b END, 0)::BIGINT AS points_for,
    COALESCE(CASE WHEN side = 'a' THEN sm.score_b ELSE sm.score_a END, 0)::BIGINT AS points_against
  FROM public.team_sub_matches sm
  CROSS JOIN LATERAL (
    SELECT 'a'::text AS side, unnest(COALESCE(sm.team_a_player_ids, '{}'::uuid[])) AS pid
    UNION ALL
    SELECT 'b'::text AS side, unnest(COALESCE(sm.team_b_player_ids, '{}'::uuid[])) AS pid
  ) expanded
  WHERE sm.status IN ('confirmed', 'completed', 'walkover')
    AND sm.winner_side IN ('a', 'b')
),
all_official_matches AS (
  SELECT player_id, tournament_id, match_id, is_win, points_for, points_against FROM dedup_matches
  UNION ALL
  SELECT player_id, tournament_id, match_id, is_win, points_for, points_against FROM sub_match_rows
)
SELECT
  p.id AS player_id,
  p.club_id,
  p.name AS player_name,
  p.gender,
  COUNT(DISTINCT aom.tournament_id)::integer AS tournaments_played,
  COUNT(aom.match_id)::integer AS matches_played,
  COUNT(aom.match_id) FILTER (WHERE aom.is_win)::integer AS matches_won,
  CASE
    WHEN COUNT(aom.match_id) > 0 THEN ROUND(
      COUNT(aom.match_id) FILTER (WHERE aom.is_win)::numeric / COUNT(aom.match_id)::numeric * 100::numeric,
      1
    )
    ELSE 0::numeric
  END AS win_rate,
  COALESCE(SUM(aom.points_for), 0::numeric)::integer AS total_points_for,
  COALESCE(SUM(aom.points_against), 0::numeric)::integer AS total_points_against,
  COALESCE(SUM(aom.points_for) - SUM(aom.points_against), 0::numeric)::integer AS point_diff
FROM all_official_matches aom
JOIN public.players p ON p.id = aom.player_id
GROUP BY p.id, p.club_id, p.name, p.gender;

-- ============================================================================
-- 3. Unified helper for Personal Form Stats & H2H across all 3 official sources
-- ============================================================================
CREATE OR REPLACE FUNCTION public._player_official_match_history(
  p_player_id UUID,
  p_profile_id UUID DEFAULT NULL
)
RETURNS TABLE (
  match_id UUID,
  tournament_id UUID,
  season_label TEXT,
  short_season_label TEXT,
  tour_date DATE,
  club_id UUID,
  played_at TIMESTAMPTZ,
  round_num INT,
  match_idx INT,
  is_win BOOLEAN,
  score_for INT,
  score_against INT,
  partner_player_id UUID,
  partner_name TEXT,
  opponent_player_ids UUID[],
  opponent_names TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH my_pids AS (
    SELECT id AS pid
    FROM public.players
    WHERE id = p_player_id
       OR (p_profile_id IS NOT NULL AND profile_id = p_profile_id)
  ),
  m_roster AS (
    SELECT
      m.id AS match_id,
      m.tournament_id,
      t.name AS season_label,
      COALESCE(NULLIF(regexp_replace(t.name, '.*?(Mùa\s*\d+).*', '\1', 'i'), t.name), LEFT(t.name, 12)) AS short_season_label,
      COALESCE(t.start_date, t.created_at::date) AS tour_date,
      t.club_id,
      COALESCE(m.completed_at, m.created_at) AS played_at,
      COALESCE(m.round, 0)::INT AS round_num,
      COALESCE(m.match_index, 0)::INT AS match_idx,
      (m.winner_id = tr.team_id) AS is_win,
      COALESCE((
        SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team1_score ELSE gs.team2_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      ), 0)::INT AS score_for,
      COALESCE((
        SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team2_score ELSE gs.team1_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      ), 0)::INT AS score_against,
      (
        SELECT tr_p.player_id
        FROM public.team_roster tr_p
        WHERE tr_p.team_id = tr.team_id AND tr_p.is_active = true
          AND tr_p.player_id IS NOT NULL
          AND tr_p.player_id NOT IN (SELECT pid FROM my_pids)
        ORDER BY tr_p.id
        LIMIT 1
      ) AS partner_player_id,
      (
        SELECT string_agg(COALESCE(pr.display_name, pl.name, tr_p.player_name), ' – ' ORDER BY tr_p.id)
        FROM public.team_roster tr_p
        LEFT JOIN public.players pl ON pl.id = tr_p.player_id
        LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_p.profile_id, pl.profile_id)
        WHERE tr_p.team_id = tr.team_id AND tr_p.is_active = true
          AND (tr_p.player_id IS NULL OR tr_p.player_id NOT IN (SELECT pid FROM my_pids))
      ) AS partner_name,
      COALESCE((
        SELECT array_agg(tr_o.player_id ORDER BY tr_o.id) FILTER (WHERE tr_o.player_id IS NOT NULL)
        FROM public.team_roster tr_o
        WHERE tr_o.team_id = (CASE WHEN tr.team_id = m.team1_id THEN m.team2_id ELSE m.team1_id END)
          AND tr_o.is_active = true
      ), '{}'::uuid[]) AS opponent_player_ids,
      (
        SELECT string_agg(COALESCE(pr.display_name, pl.name, tr_o.player_name), ' – ' ORDER BY tr_o.id)
        FROM public.team_roster tr_o
        LEFT JOIN public.players pl ON pl.id = tr_o.player_id
        LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_o.profile_id, pl.profile_id)
        WHERE tr_o.team_id = (CASE WHEN tr.team_id = m.team1_id THEN m.team2_id ELSE m.team1_id END)
          AND tr_o.is_active = true
      ) AS opponent_names
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    JOIN public.team_roster tr ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id) AND tr.is_active = true
    WHERE m.status::TEXT IN ('completed', 'walkover')
      AND m.is_confirmed = true
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
      AND tr.player_id IN (SELECT pid FROM my_pids)
      AND NOT EXISTS (
        SELECT 1 FROM public.team_sub_matches sm
        WHERE sm.parent_match_id = m.id AND sm.status IN ('confirmed', 'completed', 'walkover')
      )
  ),
  m_arrays AS (
    SELECT
      m.id AS match_id,
      m.tournament_id,
      t.name AS season_label,
      COALESCE(NULLIF(regexp_replace(t.name, '.*?(Mùa\s*\d+).*', '\1', 'i'), t.name), LEFT(t.name, 12)) AS short_season_label,
      COALESCE(t.start_date, t.created_at::date) AS tour_date,
      t.club_id,
      COALESCE(m.completed_at, m.created_at) AS played_at,
      COALESCE(m.round, 0)::INT AS round_num,
      COALESCE(m.match_index, 0)::INT AS match_idx,
      CASE
        WHEN EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[])))
          THEN (m.winner_id = m.team1_id)
        ELSE (m.winner_id = m.team2_id)
      END AS is_win,
      COALESCE((
        SELECT SUM(CASE
          WHEN EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[])))
            THEN gs.team1_score ELSE gs.team2_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      ), 0)::INT AS score_for,
      COALESCE((
        SELECT SUM(CASE
          WHEN EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[])))
            THEN gs.team2_score ELSE gs.team1_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      ), 0)::INT AS score_against,
      (
        SELECT pid_p
        FROM unnest(CASE
          WHEN EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[])))
            THEN COALESCE(m.team_a_player_ids, '{}'::uuid[])
          ELSE COALESCE(m.team_b_player_ids, '{}'::uuid[])
        END) pid_p
        WHERE pid_p NOT IN (SELECT pid FROM my_pids)
        LIMIT 1
      ) AS partner_player_id,
      (
        SELECT string_agg(COALESCE(pr.display_name, pl.name), ' – ')
        FROM unnest(CASE
          WHEN EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[])))
            THEN COALESCE(m.team_a_player_ids, '{}'::uuid[])
          ELSE COALESCE(m.team_b_player_ids, '{}'::uuid[])
        END) pid_p
        JOIN public.players pl ON pl.id = pid_p
        LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
        WHERE pid_p NOT IN (SELECT pid FROM my_pids)
      ) AS partner_name,
      CASE
        WHEN EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[])))
          THEN COALESCE(m.team_b_player_ids, '{}'::uuid[])
        ELSE COALESCE(m.team_a_player_ids, '{}'::uuid[])
      END AS opponent_player_ids,
      (
        SELECT string_agg(COALESCE(pr.display_name, pl.name), ' – ')
        FROM unnest(CASE
          WHEN EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[])))
            THEN COALESCE(m.team_b_player_ids, '{}'::uuid[])
          ELSE COALESCE(m.team_a_player_ids, '{}'::uuid[])
        END) pid_o
        JOIN public.players pl ON pl.id = pid_o
        LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
      ) AS opponent_names
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.status::TEXT IN ('completed', 'walkover')
      AND m.is_confirmed = true
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM m_roster mr WHERE mr.match_id = m.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.team_sub_matches sm
        WHERE sm.parent_match_id = m.id AND sm.status IN ('confirmed', 'completed', 'walkover')
      )
      AND (
        EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(m.team_a_player_ids, '{}'::uuid[])))
        OR EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(m.team_b_player_ids, '{}'::uuid[])))
      )
  ),
  m_sub AS (
    SELECT
      sm.id AS match_id,
      sm.tournament_id,
      t.name AS season_label,
      COALESCE(NULLIF(regexp_replace(t.name, '.*?(Mùa\s*\d+).*', '\1', 'i'), t.name), LEFT(t.name, 12)) AS short_season_label,
      COALESCE(t.start_date, t.created_at::date) AS tour_date,
      t.club_id,
      COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) AS played_at,
      COALESCE(sm.slot_order, 0)::INT AS round_num,
      COALESCE(sm.slot_order, 0)::INT AS match_idx,
      CASE WHEN side = 'a' THEN (sm.winner_side = 'a') ELSE (sm.winner_side = 'b') END AS is_win,
      COALESCE(CASE WHEN side = 'a' THEN sm.score_a ELSE sm.score_b END, 0)::INT AS score_for,
      COALESCE(CASE WHEN side = 'a' THEN sm.score_b ELSE sm.score_a END, 0)::INT AS score_against,
      (
        SELECT pid_p
        FROM unnest(CASE WHEN side = 'a' THEN COALESCE(sm.team_a_player_ids, '{}'::uuid[]) ELSE COALESCE(sm.team_b_player_ids, '{}'::uuid[]) END) pid_p
        WHERE pid_p NOT IN (SELECT pid FROM my_pids)
        LIMIT 1
      ) AS partner_player_id,
      (
        SELECT string_agg(COALESCE(pr.display_name, pl.name), ' – ')
        FROM unnest(CASE WHEN side = 'a' THEN COALESCE(sm.team_a_player_ids, '{}'::uuid[]) ELSE COALESCE(sm.team_b_player_ids, '{}'::uuid[]) END) pid_p
        JOIN public.players pl ON pl.id = pid_p
        LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
        WHERE pid_p NOT IN (SELECT pid FROM my_pids)
      ) AS partner_name,
      CASE WHEN side = 'a' THEN COALESCE(sm.team_b_player_ids, '{}'::uuid[]) ELSE COALESCE(sm.team_a_player_ids, '{}'::uuid[]) END AS opponent_player_ids,
      (
        SELECT string_agg(COALESCE(pr.display_name, pl.name), ' – ')
        FROM unnest(CASE WHEN side = 'a' THEN COALESCE(sm.team_b_player_ids, '{}'::uuid[]) ELSE COALESCE(sm.team_a_player_ids, '{}'::uuid[]) END) pid_o
        JOIN public.players pl ON pl.id = pid_o
        LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
      ) AS opponent_names
    FROM public.team_sub_matches sm
    JOIN public.tournaments t ON t.id = sm.tournament_id
    CROSS JOIN LATERAL (
      SELECT 'a'::text AS side
      WHERE EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(sm.team_a_player_ids, '{}'::uuid[])))
      UNION ALL
      SELECT 'b'::text AS side
      WHERE EXISTS (SELECT 1 FROM my_pids mp WHERE mp.pid = ANY(COALESCE(sm.team_b_player_ids, '{}'::uuid[])))
    ) sides
    WHERE sm.status IN ('confirmed', 'completed', 'walkover')
      AND sm.winner_side IN ('a', 'b')
  )
  SELECT * FROM m_roster
  UNION ALL
  SELECT * FROM m_arrays
  UNION ALL
  SELECT * FROM m_sub;
$$;

REVOKE ALL ON FUNCTION public._player_official_match_history(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._player_official_match_history(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public._can_view_player_form_stats(
  p_viewer_id UUID,
  p_target_player_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_profile_id UUID;
  v_target_club_id UUID;
  v_visibility TEXT;
BEGIN
  SELECT p.profile_id, p.club_id
  INTO v_target_profile_id, v_target_club_id
  FROM public.players p
  WHERE p.id = p_target_player_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF p_viewer_id IS NOT NULL AND (v_target_profile_id = p_viewer_id OR public.is_platform_admin()) THEN
    RETURN true;
  END IF;

  IF p_viewer_id IS NOT NULL THEN
    IF v_target_club_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.club_members cm
      WHERE cm.club_id = v_target_club_id
        AND cm.user_id = p_viewer_id
        AND cm.status = 'active'
    ) THEN
      RETURN true;
    END IF;

    IF v_target_profile_id IS NOT NULL AND EXISTS (
      SELECT 1
      FROM public.club_members cm_v
      JOIN public.club_members cm_t ON cm_t.club_id = cm_v.club_id
      WHERE cm_v.user_id = p_viewer_id AND cm_v.status = 'active'
        AND cm_t.user_id = v_target_profile_id AND cm_t.status = 'active'
    ) THEN
      RETURN true;
    END IF;
  END IF;

  IF v_target_profile_id IS NOT NULL THEN
    SELECT trophy_cabinet_visibility INTO v_visibility
    FROM public.profiles
    WHERE id = v_target_profile_id;

    IF v_visibility = 'public' THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_player_personal_form_stats(
  p_player_id UUID,
  p_club_id UUID DEFAULT NULL,
  p_time_scope TEXT DEFAULT 'all'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_viewer UUID := auth.uid();
  v_p RECORD;
  v_display_name TEXT;
  v_avatar_url TEXT := NULL;
  v_allowed BOOLEAN;
  v_season_filter UUID := NULL;
  v_tier_code TEXT := NULL;
  v_tier_name TEXT := NULL;
  v_top_rank SMALLINT := NULL;
  v_top_title TEXT := NULL;
  v_top_club_name TEXT := NULL;
  v_total_matches INT := 0;
  v_is_rookie BOOLEAN := true;
  v_wins INT := 0;
  v_losses INT := 0;
  v_pts_for INT := 0;
  v_pts_against INT := 0;
  v_clutch_total INT := 0;
  v_clutch_won INT := 0;
  v_podium_seasons INT := 0;
  v_total_seasons INT := 0;
  v_gold INT := 0;
  v_silver INT := 0;
  v_bronze INT := 0;
  v_form_last_5 JSONB := '[]'::jsonb;
  v_streak_type TEXT := NULL;
  v_streak_count INT := 0;
  v_last5_wins INT := 0;
  v_mood TEXT := 'Đang tìm lại nhịp';
  v_last_updated_label TEXT := NULL;
  v_season_bars JSONB := '[]'::jsonb;
  v_top_partners JSONB := '[]'::jsonb;
  v_freq_opponents JSONB := '[]'::jsonb;
  v_recent_matches JSONB := '[]'::jsonb;
  v_avail_clubs JSONB := '[]'::jsonb;
  v_avail_seasons JSONB := '[]'::jsonb;
  v_rec RECORD;
BEGIN
  SELECT id, club_id, profile_id, name
  INTO v_p
  FROM public.players
  WHERE id = p_player_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('access_state', 'private_outside_club', 'player_meta', NULL);
  END IF;

  v_display_name := v_p.name;
  IF v_p.profile_id IS NOT NULL THEN
    SELECT COALESCE(display_name, name, v_p.name), avatar_url
    INTO v_display_name, v_avatar_url
    FROM public.profiles
    WHERE id = v_p.profile_id;
    v_display_name := COALESCE(v_display_name, v_p.name);
  END IF;

  v_allowed := public._can_view_player_form_stats(v_viewer, p_player_id);
  IF NOT v_allowed THEN
    RETURN jsonb_build_object(
      'access_state', 'private_outside_club',
      'player_meta', jsonb_build_object(
        'player_id', v_p.id,
        'user_id', v_p.profile_id,
        'display_name', v_display_name,
        'avatar_url', v_avatar_url,
        'is_ghost', (v_p.profile_id IS NULL),
        'available_clubs', '[]'::jsonb,
        'available_seasons', '[]'::jsonb
      )
    );
  END IF;

  IF p_time_scope LIKE 'season:%' THEN
    BEGIN
      v_season_filter := substring(p_time_scope FROM 8)::UUID;
    EXCEPTION WHEN OTHERS THEN
      v_season_filter := NULL;
    END;
  END IF;

  -- Available clubs for filter
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'club_id', c.id,
    'name', c.name,
    'slug', c.slug
  ) ORDER BY c.name), '[]'::jsonb)
  INTO v_avail_clubs
  FROM public.clubs c
  WHERE c.id IN (
    SELECT DISTINCT p2.club_id FROM public.players p2
    WHERE p2.club_id IS NOT NULL
      AND (p2.id = p_player_id OR (v_p.profile_id IS NOT NULL AND p2.profile_id = v_p.profile_id))
  );

  -- Available seasons for filter (includes matches & sub-matches)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'tournament_id', sub.tournament_id,
    'season_label', sub.season_label,
    'short_label', sub.short_season_label
  ) ORDER BY sub.tour_date DESC, sub.last_played DESC), '[]'::jsonb)
  INTO v_avail_seasons
  FROM (
    SELECT
      h.tournament_id,
      MAX(h.season_label) AS season_label,
      MAX(h.short_season_label) AS short_season_label,
      MAX(h.tour_date) AS tour_date,
      MAX(h.played_at) AS last_played
    FROM public._player_official_match_history(p_player_id, v_p.profile_id) h
    WHERE (p_club_id IS NULL OR h.club_id = p_club_id)
    GROUP BY h.tournament_id
  ) sub;

  -- Public skill badge
  SELECT tier_code, tier_name
  INTO v_tier_code, v_tier_name
  FROM public.player_skill_badges
  WHERE player_id = p_player_id
     OR (v_p.profile_id IS NOT NULL AND profile_id = v_p.profile_id)
  ORDER BY tier_order DESC
  LIMIT 1;

  -- Club top honor
  SELECT h.top_rank, h.title_label, c.name
  INTO v_top_rank, v_top_title, v_top_club_name
  FROM public.club_top_tier_honors h
  JOIN public.clubs c ON c.id = h.club_id
  WHERE (h.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND h.profile_id = v_p.profile_id))
    AND (p_club_id IS NULL OR h.club_id = p_club_id)
  ORDER BY h.top_rank ASC
  LIMIT 1;

  -- Aggregate KPIs across all unified match sources
  WITH scoped_matches AS (
    SELECT h.*
    FROM public._player_official_match_history(p_player_id, v_p.profile_id) h
    WHERE (p_club_id IS NULL OR h.club_id = p_club_id)
      AND (v_season_filter IS NULL OR h.tournament_id = v_season_filter)
      AND (p_time_scope <> '3m' OR h.played_at >= (now() - interval '3 months'))
    ORDER BY h.played_at DESC, h.round_num DESC, h.match_idx DESC, h.match_id DESC
    LIMIT CASE WHEN p_time_scope = 'last_10' THEN 10 ELSE 10000 END
  )
  SELECT
    COUNT(*)::INT,
    COUNT(*) FILTER (WHERE is_win)::INT,
    COUNT(*) FILTER (WHERE NOT is_win)::INT,
    COALESCE(SUM(score_for), 0)::INT,
    COALESCE(SUM(score_against), 0)::INT,
    COUNT(*) FILTER (WHERE ABS(score_for - score_against) BETWEEN 1 AND 2)::INT,
    COUNT(*) FILTER (WHERE is_win AND ABS(score_for - score_against) BETWEEN 1 AND 2)::INT,
    MAX(season_label) FILTER (WHERE played_at = (SELECT MAX(played_at) FROM scoped_matches))
  INTO
    v_total_matches, v_wins, v_losses, v_pts_for, v_pts_against,
    v_clutch_total, v_clutch_won, v_last_updated_label
  FROM scoped_matches;

  v_is_rookie := (v_total_matches < 3);

  -- Form last 5 (ordered oldest -> newest)
  WITH last5 AS (
    SELECT h.*
    FROM public._player_official_match_history(p_player_id, v_p.profile_id) h
    WHERE (p_club_id IS NULL OR h.club_id = p_club_id)
      AND (v_season_filter IS NULL OR h.tournament_id = v_season_filter)
      AND (p_time_scope <> '3m' OR h.played_at >= (now() - interval '3 months'))
    ORDER BY h.played_at DESC, h.round_num DESC, h.match_idx DESC, h.match_id DESC
    LIMIT 5
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'match_id', l.match_id,
      'result', CASE WHEN l.is_win THEN 'W' ELSE 'L' END,
      'score_for', l.score_for,
      'score_against', l.score_against,
      'score_text', l.score_for || '–' || l.score_against,
      'season_label', l.season_label,
      'short_season_label', l.short_season_label,
      'partner_name', l.partner_name,
      'opponent_names', l.opponent_names,
      'played_at', l.played_at
    ) ORDER BY l.played_at ASC, l.round_num ASC, l.match_idx ASC, l.match_id ASC), '[]'::jsonb),
    COUNT(*) FILTER (WHERE l.is_win)::INT
  INTO v_form_last_5, v_last5_wins
  FROM last5 l;

  v_mood := CASE
    WHEN v_last5_wins >= 4 THEN 'Đang vào phom'
    WHEN v_last5_wins = 3 THEN 'Phong độ ổn định'
    ELSE 'Đang tìm lại nhịp'
  END;

  -- Streak
  FOR v_rec IN
    SELECT h.is_win
    FROM public._player_official_match_history(p_player_id, v_p.profile_id) h
    WHERE (p_club_id IS NULL OR h.club_id = p_club_id)
      AND (v_season_filter IS NULL OR h.tournament_id = v_season_filter)
      AND (p_time_scope <> '3m' OR h.played_at >= (now() - interval '3 months'))
    ORDER BY h.played_at DESC, h.round_num DESC, h.match_idx DESC, h.match_id DESC
    LIMIT 25
  LOOP
    IF v_streak_type IS NULL THEN
      v_streak_type := CASE WHEN v_rec.is_win THEN 'win' ELSE 'loss' END;
      v_streak_count := 1;
    ELSIF (v_streak_type = 'win' AND v_rec.is_win) OR (v_streak_type = 'loss' AND NOT v_rec.is_win) THEN
      v_streak_count := v_streak_count + 1;
    ELSE
      EXIT;
    END IF;
  END LOOP;

  -- Podium counts
  WITH player_podiums AS (
    SELECT DISTINCT vp.tournament_id, vp.rank
    FROM public.v_player_tournament_podiums vp
    WHERE vp.rank IN (1, 2, 3)
      AND (vp.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND vp.user_id = v_p.profile_id))
      AND (p_club_id IS NULL OR vp.club_id = p_club_id)
      AND (v_season_filter IS NULL OR vp.tournament_id = v_season_filter)
      AND (p_time_scope <> '3m' OR vp.season_date >= (now() - interval '3 months'))
  )
  SELECT
    COUNT(DISTINCT tournament_id)::INT,
    COUNT(*) FILTER (WHERE rank = 1)::INT,
    COUNT(*) FILTER (WHERE rank = 2)::INT,
    COUNT(*) FILTER (WHERE rank = 3)::INT
  INTO v_podium_seasons, v_gold, v_silver, v_bronze
  FROM player_podiums;

  -- Season bars
  WITH season_agg AS (
    SELECT
      h.tournament_id,
      MAX(h.season_label) AS season_label,
      COALESCE(
        NULLIF(regexp_replace(MAX(h.season_label), '.*?(Mùa\s*\d+).*', 'M\1', 'i'), MAX(h.season_label)),
        LEFT(MAX(h.season_label), 10)
      ) AS raw_short,
      MAX(h.tour_date) AS sort_date,
      MAX(h.played_at) AS sort_played,
      COUNT(*)::INT AS played,
      COUNT(*) FILTER (WHERE h.is_win)::INT AS won,
      COUNT(*) FILTER (WHERE NOT h.is_win)::INT AS lost,
      COALESCE(SUM(h.score_for - h.score_against), 0)::INT AS diff,
      string_agg(DISTINCT h.partner_name, ', ') FILTER (WHERE h.partner_name IS NOT NULL) AS partner_names,
      (
        SELECT MIN(vp.rank)::INT
        FROM public.v_player_tournament_podiums vp
        WHERE vp.tournament_id = h.tournament_id
          AND vp.rank IN (1, 2, 3)
          AND (vp.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND vp.user_id = v_p.profile_id))
      ) AS final_rank
    FROM public._player_official_match_history(p_player_id, v_p.profile_id) h
    WHERE (p_club_id IS NULL OR h.club_id = p_club_id)
      AND (v_season_filter IS NULL OR h.tournament_id = v_season_filter)
      AND (p_time_scope <> '3m' OR h.played_at >= (now() - interval '3 months'))
    GROUP BY h.tournament_id
  )
  SELECT
    COUNT(*)::INT,
    COALESCE(jsonb_agg(jsonb_build_object(
      'tournament_id', sa.tournament_id,
      'season_label', sa.season_label,
      'short_label', regexp_replace(sa.raw_short, 'Mùa\s*', '', 'i'),
      'win_rate_pct', CASE WHEN sa.played > 0 THEN ROUND(sa.won::numeric / sa.played * 100, 1) ELSE 0 END,
      'matches_won', sa.won,
      'matches_lost', sa.lost,
      'point_diff', sa.diff,
      'final_rank', sa.final_rank,
      'rank_badge_label', CASE sa.final_rank WHEN 1 THEN '🥇VĐ' WHEN 2 THEN '🥈AQ' WHEN 3 THEN '🥉H3' ELSE NULL END,
      'partner_names', sa.partner_names
    ) ORDER BY sa.sort_date ASC, sa.sort_played ASC), '[]'::jsonb)
  INTO v_total_seasons, v_season_bars
  FROM season_agg sa;

  -- Top 3 partners
  WITH scoped AS (
    SELECT h.*
    FROM public._player_official_match_history(p_player_id, v_p.profile_id) h
    WHERE h.partner_player_id IS NOT NULL
      AND (p_club_id IS NULL OR h.club_id = p_club_id)
      AND (v_season_filter IS NULL OR h.tournament_id = v_season_filter)
      AND (p_time_scope <> '3m' OR h.played_at >= (now() - interval '3 months'))
  ),
  partner_agg AS (
    SELECT
      sc.partner_player_id,
      pl.profile_id AS partner_user_id,
      COALESCE(pr.display_name, pl.name, MAX(sc.partner_name), 'Đồng đội') AS display_name,
      pr.avatar_url,
      (pl.profile_id IS NULL) AS is_ghost,
      COUNT(*)::INT AS played,
      COUNT(*) FILTER (WHERE sc.is_win)::INT AS won,
      COUNT(*) FILTER (WHERE NOT sc.is_win)::INT AS lost,
      SUM(sc.score_for - sc.score_against)::INT AS point_diff,
      ROUND(COUNT(*) FILTER (WHERE sc.is_win)::numeric / COUNT(*)::numeric * 100, 1) AS win_rate_pct
    FROM scoped sc
    JOIN public.players pl ON pl.id = sc.partner_player_id
    LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
    GROUP BY sc.partner_player_id, pl.profile_id, pr.display_name, pl.name, pr.avatar_url
    ORDER BY (COUNT(*) >= 3) DESC, win_rate_pct DESC, played DESC, point_diff DESC
    LIMIT 3
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'partner_player_id', pa.partner_player_id,
    'partner_user_id', pa.partner_user_id,
    'display_name', pa.display_name,
    'avatar_url', pa.avatar_url,
    'is_ghost', pa.is_ghost,
    'matches_won', pa.won,
    'matches_lost', pa.lost,
    'win_rate_pct', pa.win_rate_pct,
    'point_diff', pa.point_diff
  )), '[]'::jsonb)
  INTO v_top_partners
  FROM partner_agg pa;

  -- Top 3 frequent opponents
  WITH scoped_opps AS (
    SELECT
      unnest(h.opponent_player_ids) AS opponent_player_id,
      h.is_win
    FROM public._player_official_match_history(p_player_id, v_p.profile_id) h
    WHERE (p_club_id IS NULL OR h.club_id = p_club_id)
      AND (v_season_filter IS NULL OR h.tournament_id = v_season_filter)
      AND (p_time_scope <> '3m' OR h.played_at >= (now() - interval '3 months'))
  ),
  opp_agg AS (
    SELECT
      so.opponent_player_id,
      pl.profile_id AS opponent_user_id,
      COALESCE(pr.display_name, pl.name, 'Đối thủ') AS display_name,
      pr.avatar_url,
      (pl.profile_id IS NULL) AS is_ghost,
      COUNT(*)::INT AS played,
      COUNT(*) FILTER (WHERE so.is_win)::INT AS wins_against,
      COUNT(*) FILTER (WHERE NOT so.is_win)::INT AS losses_against
    FROM scoped_opps so
    JOIN public.players pl ON pl.id = so.opponent_player_id
    LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
    GROUP BY so.opponent_player_id, pl.profile_id, pr.display_name, pl.name, pr.avatar_url
    ORDER BY played DESC, wins_against DESC
    LIMIT 3
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'opponent_player_id', oa.opponent_player_id,
    'opponent_user_id', oa.opponent_user_id,
    'display_name', oa.display_name,
    'avatar_url', oa.avatar_url,
    'is_ghost', oa.is_ghost,
    'wins_against', oa.wins_against,
    'losses_against', oa.losses_against,
    'relation_tag', CASE
      WHEN oa.wins_against > oa.losses_against THEN 'Đang lấn lướt'
      WHEN oa.wins_against < oa.losses_against THEN 'Khắc tinh'
      ELSE 'Cân tài cân sức'
    END
  )), '[]'::jsonb)
  INTO v_freq_opponents
  FROM opp_agg oa;

  -- Recent matches
  WITH match_list AS (
    SELECT h.*
    FROM public._player_official_match_history(p_player_id, v_p.profile_id) h
    WHERE (p_club_id IS NULL OR h.club_id = p_club_id)
      AND (v_season_filter IS NULL OR h.tournament_id = v_season_filter)
      AND (p_time_scope <> '3m' OR h.played_at >= (now() - interval '3 months'))
    ORDER BY h.played_at DESC, h.round_num DESC, h.match_idx DESC, h.match_id DESC
    LIMIT CASE WHEN p_time_scope = 'last_10' THEN 10 ELSE 60 END
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'match_id', ml.match_id,
    'result', CASE WHEN ml.is_win THEN 'W' ELSE 'L' END,
    'score_for', ml.score_for,
    'score_against', ml.score_against,
    'score_text', ml.score_for || '–' || ml.score_against,
    'season_label', ml.season_label,
    'short_season_label', ml.short_season_label,
    'partner_name', ml.partner_name,
    'opponent_names', ml.opponent_names,
    'played_at', ml.played_at
  )), '[]'::jsonb)
  INTO v_recent_matches
  FROM match_list ml;

  RETURN jsonb_build_object(
    'access_state', 'allowed',
    'player_meta', jsonb_build_object(
      'player_id', v_p.id,
      'user_id', v_p.profile_id,
      'display_name', v_display_name,
      'avatar_url', v_avatar_url,
      'is_ghost', (v_p.profile_id IS NULL),
      'available_clubs', v_avail_clubs,
      'available_seasons', v_avail_seasons
    ),
    'is_rookie', v_is_rookie,
    'verified_matches_count', v_total_matches,
    'status_card', jsonb_build_object(
      'tier_code', COALESCE(v_tier_code, 'tier_3'),
      'tier_name', COALESCE(v_tier_name, 'Vợt Vàng'),
      'club_top_rank', v_top_rank,
      'club_top_title', v_top_title,
      'club_top_club_name', v_top_club_name,
      'form_last_5', v_form_last_5,
      'streak', jsonb_build_object('type', v_streak_type, 'count', v_streak_count),
      'form_mood_label', v_mood,
      'last_updated_label', v_last_updated_label
    ),
    'kpis', jsonb_build_object(
      'win_rate_pct', CASE WHEN v_total_matches > 0 THEN ROUND(v_wins::numeric / v_total_matches * 100, 1) ELSE 0 END,
      'matches_played', v_total_matches,
      'matches_won', v_wins,
      'matches_lost', v_losses,
      'point_diff', v_pts_for - v_pts_against,
      'avg_points_for', CASE WHEN v_total_matches > 0 THEN ROUND(v_pts_for::numeric / v_total_matches, 1) ELSE 0 END,
      'avg_points_against', CASE WHEN v_total_matches > 0 THEN ROUND(v_pts_against::numeric / v_total_matches, 1) ELSE 0 END,
      'podium_seasons_count', v_podium_seasons,
      'total_seasons_count', v_total_seasons,
      'gold_count', v_gold,
      'silver_count', v_silver,
      'bronze_count', v_bronze,
      'clutch_matches_count', v_clutch_total,
      'clutch_won', v_clutch_won,
      'clutch_lost', v_clutch_total - v_clutch_won,
      'clutch_win_rate_pct', CASE WHEN v_clutch_total > 0 THEN ROUND(v_clutch_won::numeric / v_clutch_total * 100, 1) ELSE NULL END
    ),
    'season_bars', v_season_bars,
    'top_partners', v_top_partners,
    'frequent_opponents', v_freq_opponents,
    'recent_matches', v_recent_matches,
    'total_matches_count', v_total_matches,
    'has_more', (v_total_matches > 5)
  );
END;
$$;

-- ============================================================================
-- 4. Unified H2H RPCs (covering team_roster, rotating arrays, and team_sub_matches)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_player_h2h_summary(p_target_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_my_pids UUID[];
  v_target_pids UUID[];
  v_h2h_total INTEGER := 0;
  v_my_wins INTEGER := 0;
  v_target_wins INTEGER := 0;
  v_coop_total INTEGER := 0;
  v_coop_wins INTEGER := 0;
  v_recent JSONB := '[]'::jsonb;
BEGIN
  IF v_me IS NULL OR p_target_user_id IS NULL OR v_me = p_target_user_id THEN
    RETURN jsonb_build_object(
      'h2h_matches', 0, 'my_wins', 0, 'target_wins', 0,
      'coop_matches', 0, 'coop_wins', 0, 'recent_h2h', '[]'::jsonb
    );
  END IF;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_my_pids
  FROM public.players WHERE profile_id = v_me;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_target_pids
  FROM public.players WHERE profile_id = p_target_user_id;

  IF array_length(v_my_pids, 1) IS NULL OR array_length(v_target_pids, 1) IS NULL THEN
    RETURN jsonb_build_object(
      'h2h_matches', 0, 'my_wins', 0, 'target_wins', 0,
      'coop_matches', 0, 'coop_wins', 0, 'recent_h2h', '[]'::jsonb
    );
  END IF;

  WITH pairwise AS (
    -- Standard team_roster matches (excluding parent matches that have confirmed sub-matches)
    SELECT DISTINCT
      m.id AS match_id,
      COALESCE(m.completed_at, m.created_at) AS played_at,
      COALESCE(t.name, 'Trận đấu CLB') AS tournament_name,
      (tr_me.team_id = tr_tg.team_id) AS same_side,
      (m.winner_id = tr_me.team_id) AS my_won
    FROM public.matches m
    LEFT JOIN public.tournaments t ON t.id = m.tournament_id
    JOIN public.team_roster tr_me ON (tr_me.team_id = m.team1_id OR tr_me.team_id = m.team2_id) AND tr_me.is_active = true
    JOIN public.team_roster tr_tg ON (tr_tg.team_id = m.team1_id OR tr_tg.team_id = m.team2_id) AND tr_tg.is_active = true
    WHERE m.winner_id IS NOT NULL
      AND m.is_confirmed = true
      AND m.status::text IN ('completed', 'walkover')
      AND tr_me.player_id = ANY(v_my_pids)
      AND tr_tg.player_id = ANY(v_target_pids)
      AND NOT EXISTS (
        SELECT 1 FROM public.team_sub_matches sm
        WHERE sm.parent_match_id = m.id AND sm.status IN ('confirmed', 'completed', 'walkover')
      )

    UNION ALL

    -- Rotating partner array matches
    SELECT
      m.id AS match_id,
      COALESCE(m.completed_at, m.created_at) AS played_at,
      COALESCE(t.name, 'Trận đấu CLB') AS tournament_name,
      (me_side = tg_side) AS same_side,
      ((me_side = 'a' AND m.winner_id = m.team1_id) OR (me_side = 'b' AND m.winner_id = m.team2_id)) AS my_won
    FROM public.matches m
    LEFT JOIN public.tournaments t ON t.id = m.tournament_id
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN COALESCE(m.team_a_player_ids, '{}'::uuid[]) && v_my_pids THEN 'a'
        WHEN COALESCE(m.team_b_player_ids, '{}'::uuid[]) && v_my_pids THEN 'b'
      END AS me_side,
      CASE
        WHEN COALESCE(m.team_a_player_ids, '{}'::uuid[]) && v_target_pids THEN 'a'
        WHEN COALESCE(m.team_b_player_ids, '{}'::uuid[]) && v_target_pids THEN 'b'
      END AS tg_side
    ) sides
    WHERE m.winner_id IS NOT NULL
      AND m.is_confirmed = true
      AND m.status::text IN ('completed', 'walkover')
      AND sides.me_side IS NOT NULL AND sides.tg_side IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.team_sub_matches sm
        WHERE sm.parent_match_id = m.id AND sm.status IN ('confirmed', 'completed', 'walkover')
      )

    UNION ALL

    -- Sub-matches (team_battle & club_vs_club_battle)
    SELECT
      sm.id AS match_id,
      COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) AS played_at,
      COALESCE(t.name, 'Giải đấu CLB') AS tournament_name,
      (me_side = tg_side) AS same_side,
      (sm.winner_side = me_side) AS my_won
    FROM public.team_sub_matches sm
    LEFT JOIN public.tournaments t ON t.id = sm.tournament_id
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN COALESCE(sm.team_a_player_ids, '{}'::uuid[]) && v_my_pids THEN 'a'
        WHEN COALESCE(sm.team_b_player_ids, '{}'::uuid[]) && v_my_pids THEN 'b'
      END AS me_side,
      CASE
        WHEN COALESCE(sm.team_a_player_ids, '{}'::uuid[]) && v_target_pids THEN 'a'
        WHEN COALESCE(sm.team_b_player_ids, '{}'::uuid[]) && v_target_pids THEN 'b'
      END AS tg_side
    ) sides
    WHERE sm.status IN ('confirmed', 'completed', 'walkover')
      AND sm.winner_side IN ('a', 'b')
      AND sides.me_side IS NOT NULL AND sides.tg_side IS NOT NULL
  ),
  dedup_pair AS (
    SELECT DISTINCT ON (match_id) * FROM pairwise ORDER BY match_id, same_side
  )
  SELECT
    COUNT(*) FILTER (WHERE NOT same_side)::int,
    COUNT(*) FILTER (WHERE NOT same_side AND my_won)::int,
    COUNT(*) FILTER (WHERE NOT same_side AND NOT my_won)::int,
    COUNT(*) FILTER (WHERE same_side)::int,
    COUNT(*) FILTER (WHERE same_side AND my_won)::int
  INTO v_h2h_total, v_my_wins, v_target_wins, v_coop_total, v_coop_wins
  FROM dedup_pair;

  WITH pairwise_recent AS (
    SELECT DISTINCT ON (match_id)
      match_id,
      played_at,
      tournament_name,
      my_won
    FROM (
      SELECT
        m.id AS match_id,
        COALESCE(m.completed_at, m.created_at) AS played_at,
        COALESCE(t.name, 'Trận đấu CLB') AS tournament_name,
        (m.winner_id = tr_me.team_id) AS my_won
      FROM public.matches m
      LEFT JOIN public.tournaments t ON t.id = m.tournament_id
      JOIN public.team_roster tr_me ON (tr_me.team_id = m.team1_id OR tr_me.team_id = m.team2_id) AND tr_me.is_active = true
      JOIN public.team_roster tr_tg ON (tr_tg.team_id = m.team1_id OR tr_tg.team_id = m.team2_id) AND tr_tg.is_active = true
      WHERE m.winner_id IS NOT NULL AND m.is_confirmed = true AND m.status::text IN ('completed', 'walkover')
        AND tr_me.player_id = ANY(v_my_pids) AND tr_tg.player_id = ANY(v_target_pids)
        AND tr_me.team_id <> tr_tg.team_id
      UNION ALL
      SELECT
        sm.id AS match_id,
        COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) AS played_at,
        COALESCE(t.name, 'Giải đấu CLB') AS tournament_name,
        (sm.winner_side = CASE WHEN COALESCE(sm.team_a_player_ids, '{}'::uuid[]) && v_my_pids THEN 'a' ELSE 'b' END) AS my_won
      FROM public.team_sub_matches sm
      LEFT JOIN public.tournaments t ON t.id = sm.tournament_id
      WHERE sm.status IN ('confirmed', 'completed', 'walkover') AND sm.winner_side IN ('a', 'b')
        AND (
          (COALESCE(sm.team_a_player_ids, '{}'::uuid[]) && v_my_pids AND COALESCE(sm.team_b_player_ids, '{}'::uuid[]) && v_target_pids)
          OR
          (COALESCE(sm.team_b_player_ids, '{}'::uuid[]) && v_my_pids AND COALESCE(sm.team_a_player_ids, '{}'::uuid[]) && v_target_pids)
        )
    ) r
    ORDER BY match_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'match_id', x.match_id,
    'completed_at', x.played_at,
    'tournament_name', x.tournament_name,
    'i_won', x.my_won
  ) ORDER BY x.played_at DESC NULLS LAST), '[]'::jsonb)
  INTO v_recent
  FROM (SELECT * FROM pairwise_recent ORDER BY played_at DESC NULLS LAST LIMIT 5) x;

  RETURN jsonb_build_object(
    'h2h_matches', v_h2h_total,
    'my_wins', v_my_wins,
    'target_wins', v_target_wins,
    'coop_matches', v_coop_total,
    'coop_wins', v_coop_wins,
    'recent_h2h', v_recent
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_viewer_h2h_with_player(
  p_target_user_id UUID,
  p_mode TEXT DEFAULT 'tournament'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_viewer UUID := auth.uid();
  v_my_pids UUID[];
  v_target_pids UUID[];
  v_h2h_wins INT := 0;
  v_h2h_losses INT := 0;
  v_partner_wins INT := 0;
  v_partner_losses INT := 0;
BEGIN
  IF v_viewer IS NULL OR v_viewer = p_target_user_id THEN
    RETURN jsonb_build_object('h2h_wins', 0, 'h2h_losses', 0, 'partner_wins', 0, 'partner_losses', 0);
  END IF;

  IF p_mode = 'water' THEN
    SELECT
      COUNT(*) FILTER (WHERE wmp_v.role <> wmp_t.role AND (
        (wmp_v.role = 'team_a' AND wm.winner_side = 'team_a') OR (wmp_v.role = 'team_b' AND wm.winner_side = 'team_b')
      ))::INT,
      COUNT(*) FILTER (WHERE wmp_v.role <> wmp_t.role AND (
        (wmp_v.role = 'team_a' AND wm.winner_side = 'team_b') OR (wmp_v.role = 'team_b' AND wm.winner_side = 'team_a')
      ))::INT,
      COUNT(*) FILTER (WHERE wmp_v.role = wmp_t.role AND (
        (wmp_v.role = 'team_a' AND wm.winner_side = 'team_a') OR (wmp_v.role = 'team_b' AND wm.winner_side = 'team_b')
      ))::INT,
      COUNT(*) FILTER (WHERE wmp_v.role = wmp_t.role AND (
        (wmp_v.role = 'team_a' AND wm.winner_side = 'team_b') OR (wmp_v.role = 'team_b' AND wm.winner_side = 'team_a')
      ))::INT
    INTO v_h2h_wins, v_h2h_losses, v_partner_wins, v_partner_losses
    FROM public.water_matches wm
    JOIN public.water_match_participants wmp_v ON wmp_v.water_match_id = wm.id AND wmp_v.role IN ('team_a','team_b')
    JOIN public.players pv ON pv.id = wmp_v.player_id AND pv.profile_id = v_viewer
    JOIN public.water_match_participants wmp_t ON wmp_t.water_match_id = wm.id AND wmp_t.role IN ('team_a','team_b')
    JOIN public.players pt ON pt.id = wmp_t.player_id AND pt.profile_id = p_target_user_id
    WHERE wm.status = 'completed' AND wm.deleted_at IS NULL;
  ELSE
    SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_my_pids FROM public.players WHERE profile_id = v_viewer;
    SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_target_pids FROM public.players WHERE profile_id = p_target_user_id;

    WITH pairwise AS (
      SELECT DISTINCT
        m.id AS match_id,
        (tr_v.team_id = tr_t.team_id) AS same_side,
        (m.winner_id = tr_v.team_id) AS my_won
      FROM public.matches m
      JOIN public.team_roster tr_v ON (tr_v.team_id = m.team1_id OR tr_v.team_id = m.team2_id) AND tr_v.is_active = true
      LEFT JOIN public.players pv ON pv.id = tr_v.player_id
      JOIN public.team_roster tr_t ON (tr_t.team_id = m.team1_id OR tr_t.team_id = m.team2_id) AND tr_t.is_active = true
      LEFT JOIN public.players pt ON pt.id = tr_t.player_id
      WHERE m.status::TEXT = 'completed'
        AND m.is_confirmed = true
        AND COALESCE(m.walkover, false) = false
        AND m.winner_id IS NOT NULL
        AND COALESCE(tr_v.profile_id, pv.profile_id) = v_viewer
        AND COALESCE(tr_t.profile_id, pt.profile_id) = p_target_user_id
        AND NOT EXISTS (
          SELECT 1 FROM public.team_sub_matches sm
          WHERE sm.parent_match_id = m.id AND sm.status IN ('confirmed', 'completed', 'walkover')
        )

      UNION ALL

      SELECT
        m.id AS match_id,
        (me_side = tg_side) AS same_side,
        ((me_side = 'a' AND m.winner_id = m.team1_id) OR (me_side = 'b' AND m.winner_id = m.team2_id)) AS my_won
      FROM public.matches m
      CROSS JOIN LATERAL (
        SELECT CASE
          WHEN COALESCE(m.team_a_player_ids, '{}'::uuid[]) && v_my_pids THEN 'a'
          WHEN COALESCE(m.team_b_player_ids, '{}'::uuid[]) && v_my_pids THEN 'b'
        END AS me_side,
        CASE
          WHEN COALESCE(m.team_a_player_ids, '{}'::uuid[]) && v_target_pids THEN 'a'
          WHEN COALESCE(m.team_b_player_ids, '{}'::uuid[]) && v_target_pids THEN 'b'
        END AS tg_side
      ) sides
      WHERE m.status::TEXT = 'completed'
        AND m.is_confirmed = true
        AND COALESCE(m.walkover, false) = false
        AND m.winner_id IS NOT NULL
        AND sides.me_side IS NOT NULL AND sides.tg_side IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.team_sub_matches sm
          WHERE sm.parent_match_id = m.id AND sm.status IN ('confirmed', 'completed', 'walkover')
        )

      UNION ALL

      SELECT
        sm.id AS match_id,
        (me_side = tg_side) AS same_side,
        (sm.winner_side = me_side) AS my_won
      FROM public.team_sub_matches sm
      CROSS JOIN LATERAL (
        SELECT CASE
          WHEN COALESCE(sm.team_a_player_ids, '{}'::uuid[]) && v_my_pids THEN 'a'
          WHEN COALESCE(sm.team_b_player_ids, '{}'::uuid[]) && v_my_pids THEN 'b'
        END AS me_side,
        CASE
          WHEN COALESCE(sm.team_a_player_ids, '{}'::uuid[]) && v_target_pids THEN 'a'
          WHEN COALESCE(sm.team_b_player_ids, '{}'::uuid[]) && v_target_pids THEN 'b'
        END AS tg_side
      ) sides
      WHERE sm.status IN ('confirmed', 'completed', 'walkover')
        AND sm.winner_side IN ('a', 'b')
        AND sides.me_side IS NOT NULL AND sides.tg_side IS NOT NULL
    ),
    dedup_pair AS (
      SELECT DISTINCT ON (match_id) * FROM pairwise ORDER BY match_id
    )
    SELECT
      COUNT(*) FILTER (WHERE NOT same_side AND my_won)::INT,
      COUNT(*) FILTER (WHERE NOT same_side AND NOT my_won)::INT,
      COUNT(*) FILTER (WHERE same_side AND my_won)::INT,
      COUNT(*) FILTER (WHERE same_side AND NOT my_won)::INT
    INTO v_h2h_wins, v_h2h_losses, v_partner_wins, v_partner_losses
    FROM dedup_pair;
  END IF;

  RETURN jsonb_build_object(
    'h2h_wins', v_h2h_wins,
    'h2h_losses', v_h2h_losses,
    'partner_wins', v_partner_wins,
    'partner_losses', v_partner_losses
  );
END;
$$;

-- ============================================================================
-- 5. Internal idempotent backfill helper for transferred / club tournaments
--    (auto-merges ONLY exact normalized phone; builds name-match Ghost suggestions;
--     backfills honors, champion titles, milestones, frames & club leaderboard)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._backfill_tournament_member_stats(
  p_tournament_id UUID,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour RECORD;
  v_auto_merged_count INTEGER := 0;
  v_titles_granted_count INTEGER := 0;
  v_attribution_synced_count INTEGER := 0;
  v_leaderboard_entries_count INTEGER := 0;
  v_suggestions JSONB := '[]'::jsonb;
  v_ghost_rec RECORD;
  v_member_rec RECORD;
  v_match_phone_user_id UUID;
  v_match_phone_count INTEGER;
  v_win_side TEXT := NULL;
  v_wins_a INTEGER := 0;
  v_wins_b INTEGER := 0;
  v_parent_rec RECORD;
  v_winner_team_id UUID := NULL;
  v_runner_team_id UUID := NULL;
  v_first_cat_id UUID := NULL;
  v_winner_asset_key TEXT := 'cup_club_gold';
  v_runner_asset_key TEXT := 'cup_club_silver';
  v_champion_def_id UUID;
  v_tour1_def_id UUID;
  v_first_win_def_id UUID;
  v_matches10_def_id UUID;
  v_champion_frame_id UUID;
  v_tour1_frame_id UUID;
  v_first_win_frame_id UUID;
  v_matches10_frame_id UUID;
  v_rec RECORD;
  v_award_id UUID;
  v_lb_res JSONB;
  v_row_cnt INTEGER := 0;
  v_sub_win_pids UUID[] := '{}'::uuid[];
  v_sub_loss_pids UUID[] := '{}'::uuid[];
  v_tour_player_ids UUID[] := '{}'::uuid[];
  v_tour_user_ids UUID[] := '{}'::uuid[];
BEGIN
  SELECT t.*, c.name AS club_name
  INTO v_tour
  FROM public.tournaments t
  LEFT JOIN public.clubs c ON c.id = t.club_id
  WHERE t.id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  SELECT id INTO v_first_cat_id
  FROM public.categories
  WHERE tournament_id = p_tournament_id
  ORDER BY created_at ASC
  LIMIT 1;

  -- A. Safe auto-merge ONLY when normalized phone matches an active member of target club
  IF v_tour.club_id IS NOT NULL THEN
    FOR v_ghost_rec IN
      WITH tour_pids AS (
        SELECT r.player_id AS pid FROM public.registrations r WHERE r.tournament_id = p_tournament_id AND r.player_id IS NOT NULL
        UNION
        SELECT r.partner_player_id AS pid FROM public.registrations r WHERE r.tournament_id = p_tournament_id AND r.partner_player_id IS NOT NULL
        UNION
        SELECT tr.player_id AS pid FROM public.team_roster tr JOIN public.teams tm ON tm.id = tr.team_id WHERE tm.tournament_id = p_tournament_id AND tr.player_id IS NOT NULL
        UNION
        SELECT tp.player_id AS pid FROM public.team_players tp JOIN public.teams tm ON tm.id = tp.team_id WHERE tm.tournament_id = p_tournament_id AND tp.player_id IS NOT NULL
        UNION
        SELECT unnest(COALESCE(m.team_a_player_ids, '{}'::uuid[])) AS pid FROM public.matches m WHERE m.tournament_id = p_tournament_id
        UNION
        SELECT unnest(COALESCE(m.team_b_player_ids, '{}'::uuid[])) AS pid FROM public.matches m WHERE m.tournament_id = p_tournament_id
        UNION
        SELECT unnest(COALESCE(sm.team_a_player_ids, '{}'::uuid[])) AS pid FROM public.team_sub_matches sm WHERE sm.tournament_id = p_tournament_id
        UNION
        SELECT unnest(COALESCE(sm.team_b_player_ids, '{}'::uuid[])) AS pid FROM public.team_sub_matches sm WHERE sm.tournament_id = p_tournament_id
        UNION
        SELECT (elem->>'player_id')::uuid AS pid
        FROM public.club_battle_rosters cbr, LATERAL jsonb_array_elements(COALESCE(cbr.roster_players, '[]'::jsonb)) elem
        WHERE cbr.tournament_id = p_tournament_id
          AND COALESCE(elem->>'player_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
      SELECT DISTINCT p.id AS ghost_id, p.name AS ghost_name, public._normalize_phone_vn(p.phone) AS phone_norm
      FROM tour_pids tp
      JOIN public.players p ON p.id = tp.pid
      WHERE p.profile_id IS NULL
        AND COALESCE(p.is_archived, false) = false
        AND public._normalize_phone_vn(p.phone) IS NOT NULL
    LOOP
      SELECT COUNT(DISTINCT cm.user_id)::int, MAX(cm.user_id::text)::uuid
      INTO v_match_phone_count, v_match_phone_user_id
      FROM public.club_members cm
      JOIN public.profiles pr ON pr.id = cm.user_id
      LEFT JOIN public.profile_private_contacts ppc ON ppc.user_id = cm.user_id
      WHERE cm.club_id = v_tour.club_id
        AND cm.status = 'active'
        AND (
          public._normalize_phone_vn(ppc.phone_normalized) = v_ghost_rec.phone_norm
          OR public._normalize_phone_vn(ppc.phone_number) = v_ghost_rec.phone_norm
          OR public._normalize_phone_vn(pr.phone) = v_ghost_rec.phone_norm
        );

      IF v_match_phone_count = 1 AND v_match_phone_user_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.players WHERE id = v_ghost_rec.ghost_id AND profile_id IS NULL) THEN
          IF public.is_platform_admin() THEN
            PERFORM public.admin_link_ghost_to_user(
              v_ghost_rec.ghost_id,
              v_match_phone_user_id,
              'Tự động nối hồ sơ trùng SĐT khi chuyển/đồng bộ giải về CLB'
            );
            v_auto_merged_count := v_auto_merged_count + 1;
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- B. Re-collect distinct tournament player_ids & user_ids (post phone auto-merge)
  WITH tour_pids AS (
    SELECT r.player_id AS pid FROM public.registrations r WHERE r.tournament_id = p_tournament_id AND r.player_id IS NOT NULL
    UNION
    SELECT r.partner_player_id AS pid FROM public.registrations r WHERE r.tournament_id = p_tournament_id AND r.partner_player_id IS NOT NULL
    UNION
    SELECT tr.player_id AS pid FROM public.team_roster tr JOIN public.teams tm ON tm.id = tr.team_id WHERE tm.tournament_id = p_tournament_id AND tr.player_id IS NOT NULL
    UNION
    SELECT tp.player_id AS pid FROM public.team_players tp JOIN public.teams tm ON tm.id = tp.team_id WHERE tm.tournament_id = p_tournament_id AND tp.player_id IS NOT NULL
    UNION
    SELECT unnest(COALESCE(m.team_a_player_ids, '{}'::uuid[])) AS pid FROM public.matches m WHERE m.tournament_id = p_tournament_id
    UNION
    SELECT unnest(COALESCE(m.team_b_player_ids, '{}'::uuid[])) AS pid FROM public.matches m WHERE m.tournament_id = p_tournament_id
    UNION
    SELECT unnest(COALESCE(sm.team_a_player_ids, '{}'::uuid[])) AS pid FROM public.team_sub_matches sm WHERE sm.tournament_id = p_tournament_id
    UNION
    SELECT unnest(COALESCE(sm.team_b_player_ids, '{}'::uuid[])) AS pid FROM public.team_sub_matches sm WHERE sm.tournament_id = p_tournament_id
    UNION
    SELECT (elem->>'player_id')::uuid AS pid
    FROM public.club_battle_rosters cbr, LATERAL jsonb_array_elements(COALESCE(cbr.roster_players, '[]'::jsonb)) elem
    WHERE cbr.tournament_id = p_tournament_id
      AND COALESCE(elem->>'player_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  SELECT
    COALESCE(array_agg(DISTINCT p.id), '{}'::uuid[]),
    COALESCE(array_agg(DISTINCT p.profile_id) FILTER (WHERE p.profile_id IS NOT NULL), '{}'::uuid[])
  INTO v_tour_player_ids, v_tour_user_ids
  FROM tour_pids tp
  JOIN public.players p ON p.id = tp.pid;

  -- C. Ensure public.players club directory has club_id set for standalone players when club_id IS NOT NULL
  IF v_tour.club_id IS NOT NULL AND array_length(v_tour_player_ids, 1) IS NOT NULL THEN
    UPDATE public.players p
    SET club_id = v_tour.club_id, updated_at = now()
    WHERE p.id = ANY(v_tour_player_ids)
      AND p.club_id IS NULL
      AND (
        p.profile_id IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.players ep
          WHERE ep.club_id = v_tour.club_id
            AND ep.profile_id = p.profile_id
            AND COALESCE(ep.is_archived, false) = false
            AND ep.id <> p.id
        )
      );
  END IF;

  -- D. Sync honors, trophies, champion & milestone titles, frames, attribution & leaderboard
  SELECT id, reward_frame_id INTO v_champion_def_id, v_champion_frame_id FROM public.title_definitions WHERE key = 'champion' AND scope_type = 'global' LIMIT 1;
  SELECT id, reward_frame_id INTO v_tour1_def_id, v_tour1_frame_id FROM public.title_definitions WHERE key = 'tournament_1' AND scope_type = 'global' LIMIT 1;
  SELECT id, reward_frame_id INTO v_first_win_def_id, v_first_win_frame_id FROM public.title_definitions WHERE key = 'first_win' AND scope_type = 'global' LIMIT 1;
  SELECT id, reward_frame_id INTO v_matches10_def_id, v_matches10_frame_id FROM public.title_definitions WHERE key = 'matches_10' AND scope_type = 'global' LIMIT 1;

  IF v_tour.status::text = 'completed' THEN
    IF v_tour.club_id IS NOT NULL THEN
      PERFORM public._sync_tournament_club_honors(p_tournament_id, NULL, COALESCE(p_actor_id, v_tour.created_by));
    END IF;

    -- Special handling for completed club_vs_club_battle / team_battle tournaments driven by team_sub_matches
    SELECT m.id, m.team1_id, m.team2_id, m.winner_id
    INTO v_parent_rec
    FROM public.matches m
    WHERE m.tournament_id = p_tournament_id
      AND EXISTS (
        SELECT 1 FROM public.team_sub_matches sm
        WHERE sm.parent_match_id = m.id
          AND sm.status IN ('confirmed', 'completed', 'walkover')
          AND sm.winner_side IN ('a', 'b')
      )
    LIMIT 1;

    IF v_parent_rec.id IS NOT NULL THEN
      SELECT
        COUNT(*) FILTER (WHERE sm.winner_side = 'a')::int,
        COUNT(*) FILTER (WHERE sm.winner_side = 'b')::int
      INTO v_wins_a, v_wins_b
      FROM public.team_sub_matches sm
      WHERE sm.parent_match_id = v_parent_rec.id
        AND sm.status IN ('confirmed', 'completed', 'walkover')
        AND sm.winner_side IN ('a', 'b');

      IF v_wins_a > v_wins_b THEN
        v_win_side := 'a';
        v_winner_team_id := v_parent_rec.team1_id;
        v_runner_team_id := v_parent_rec.team2_id;
      ELSIF v_wins_b > v_wins_a THEN
        v_win_side := 'b';
        v_winner_team_id := v_parent_rec.team2_id;
        v_runner_team_id := v_parent_rec.team1_id;
      END IF;

      IF v_win_side IS NOT NULL THEN
        IF v_tour.tier_key IN ('L3', 'L4', 'L5', 'L6', 'L7', 'L8') THEN
          v_winner_asset_key := 'cup_interclub_gold';
        END IF;

        SELECT COALESCE(array_agg(DISTINCT pid), '{}'::uuid[])
        INTO v_sub_win_pids
        FROM (
          SELECT unnest(CASE WHEN v_win_side = 'a' THEN COALESCE(sm.team_a_player_ids, '{}'::uuid[]) ELSE COALESCE(sm.team_b_player_ids, '{}'::uuid[]) END) AS pid
          FROM public.team_sub_matches sm
          WHERE sm.parent_match_id = v_parent_rec.id
            AND sm.status IN ('confirmed', 'completed', 'walkover')
            AND sm.winner_side IN ('a', 'b')
        ) w
        JOIN public.players p ON p.id = w.pid;

        SELECT COALESCE(array_agg(DISTINCT pid), '{}'::uuid[])
        INTO v_sub_loss_pids
        FROM (
          SELECT unnest(CASE WHEN v_win_side = 'a' THEN COALESCE(sm.team_b_player_ids, '{}'::uuid[]) ELSE COALESCE(sm.team_a_player_ids, '{}'::uuid[]) END) AS pid
          FROM public.team_sub_matches sm
          WHERE sm.parent_match_id = v_parent_rec.id
            AND sm.status IN ('confirmed', 'completed', 'walkover')
            AND sm.winner_side IN ('a', 'b')
        ) l
        JOIN public.players p ON p.id = l.pid;

        -- Sync club_trophies for club_vs_club_battle if club_id exists
        IF v_tour.club_id IS NOT NULL AND v_first_cat_id IS NOT NULL AND v_winner_team_id IS NOT NULL THEN
          INSERT INTO public.club_trophies (
            club_id, tournament_id, category_id, team_id, placement, team_name, player_ids, season_label, is_banner_pinned
          )
          SELECT
            v_tour.club_id,
            p_tournament_id,
            v_first_cat_id,
            tm.id,
            1,
            tm.name,
            v_sub_win_pids,
            to_char(COALESCE(v_tour.start_date, CURRENT_DATE), 'YYYY'),
            true
          FROM public.teams tm
          WHERE tm.id = v_winner_team_id
          ON CONFLICT (tournament_id, category_id, placement, team_id) DO NOTHING;

          IF v_runner_team_id IS NOT NULL THEN
            INSERT INTO public.club_trophies (
              club_id, tournament_id, category_id, team_id, placement, team_name, player_ids, season_label, is_banner_pinned
            )
            SELECT
              v_tour.club_id,
              p_tournament_id,
              v_first_cat_id,
              tm.id,
              2,
              tm.name,
              v_sub_loss_pids,
              to_char(COALESCE(v_tour.start_date, CURRENT_DATE), 'YYYY'),
              false
            FROM public.teams tm
            WHERE tm.id = v_runner_team_id
            ON CONFLICT (tournament_id, category_id, placement, team_id) DO NOTHING;
          END IF;
        END IF;

        -- Grant trophy_awards & champion title to winning side players (avoiding duplicate award per placement/definition)
        FOR v_rec IN
          SELECT p.id AS player_id
          FROM public.players p
          WHERE p.id = ANY(v_sub_win_pids)
        LOOP
          IF NOT EXISTS (
            SELECT 1 FROM public.trophy_awards ta
            WHERE ta.tournament_id = p_tournament_id
              AND ta.player_id = v_rec.player_id
              AND ta.placement = 1
              AND ta.status = 'granted'
          ) THEN
            INSERT INTO public.trophy_awards (
              tournament_id, club_id, player_id, tier_key, placement, asset_key, visibility, status, idempotency_key, awarded_by
            ) VALUES (
              p_tournament_id,
              v_tour.club_id,
              v_rec.player_id,
              COALESCE(NULLIF(TRIM(v_tour.tier_key), ''), 'L2'),
              1,
              v_winner_asset_key,
              'public',
              'granted',
              'sub_trophy:' || p_tournament_id || ':' || v_rec.player_id || ':1',
              COALESCE(p_actor_id, v_tour.created_by)
            )
            ON CONFLICT (idempotency_key) DO NOTHING;
          END IF;

          IF v_champion_def_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.title_awards ta
            WHERE ta.player_id = v_rec.player_id
              AND ta.title_definition_id = v_champion_def_id
              AND ta.source_event_id = p_tournament_id::text
              AND ta.status = 'approved'
          ) THEN
            v_award_id := NULL;
            INSERT INTO public.title_awards (
              player_id, title_definition_id, scope_type, club_id, status, visibility, reason, source_event_id, idempotency_key, awarded_by, awarded_at
            ) VALUES (
              v_rec.player_id,
              v_champion_def_id,
              'global',
              v_tour.club_id,
              'approved',
              'public',
              'Vô địch giải "' || v_tour.name || '"',
              p_tournament_id::text,
              'tournament_champion:' || p_tournament_id || ':' || v_rec.player_id,
              COALESCE(p_actor_id, v_tour.created_by),
              now()
            )
            ON CONFLICT (idempotency_key) DO NOTHING
            RETURNING id INTO v_award_id;

            IF v_award_id IS NOT NULL THEN
              v_titles_granted_count := v_titles_granted_count + 1;
              IF v_champion_frame_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.avatar_frame_definitions WHERE id = v_champion_frame_id) THEN
                INSERT INTO public.player_unlocked_frames (player_id, frame_id, source_award_id)
                VALUES (v_rec.player_id, v_champion_frame_id, v_award_id)
                ON CONFLICT (player_id, frame_id) DO NOTHING;
              END IF;
            END IF;
          END IF;
        END LOOP;

        -- Runner-up silver trophy
        FOR v_rec IN
          SELECT p.id AS player_id
          FROM public.players p
          WHERE p.id = ANY(v_sub_loss_pids)
        LOOP
          IF NOT EXISTS (
            SELECT 1 FROM public.trophy_awards ta
            WHERE ta.tournament_id = p_tournament_id
              AND ta.player_id = v_rec.player_id
              AND ta.placement = 2
              AND ta.status = 'granted'
          ) THEN
            INSERT INTO public.trophy_awards (
              tournament_id, club_id, player_id, tier_key, placement, asset_key, visibility, status, idempotency_key, awarded_by
            ) VALUES (
              p_tournament_id,
              v_tour.club_id,
              v_rec.player_id,
              COALESCE(NULLIF(TRIM(v_tour.tier_key), ''), 'L2'),
              2,
              v_runner_asset_key,
              'public',
              'granted',
              'sub_trophy:' || p_tournament_id || ':' || v_rec.player_id || ':2',
              COALESCE(p_actor_id, v_tour.created_by)
            )
            ON CONFLICT (idempotency_key) DO NOTHING;
          END IF;
        END LOOP;
      END IF;
    END IF;
  END IF;

  -- E. Idempotent milestone title_awards (tournament_1, first_win, matches_10) for tournament players
  IF array_length(v_tour_player_ids, 1) IS NOT NULL THEN
    FOR v_rec IN
      SELECT vcs.player_id, vcs.tournaments_played, vcs.matches_played, vcs.matches_won
      FROM public.v_player_career_stats vcs
      WHERE vcs.player_id = ANY(v_tour_player_ids)
    LOOP
      IF v_tour1_def_id IS NOT NULL AND v_rec.tournaments_played >= 1 AND NOT EXISTS (
        SELECT 1 FROM public.title_awards ta
        WHERE ta.player_id = v_rec.player_id
          AND ta.title_definition_id = v_tour1_def_id
          AND ta.status = 'approved'
      ) THEN
        v_award_id := NULL;
        INSERT INTO public.title_awards (
          player_id, title_definition_id, scope_type, club_id, status, visibility, reason, source_event_id, idempotency_key, awarded_by, awarded_at
        ) VALUES (
          v_rec.player_id, v_tour1_def_id, 'global', v_tour.club_id, 'approved', 'public',
          'Tham gia giải đấu chính thức trên PickGo', p_tournament_id::text,
          'milestone:tournament_1:' || v_rec.player_id, COALESCE(p_actor_id, v_tour.created_by), now()
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id INTO v_award_id;

        IF v_award_id IS NOT NULL THEN
          v_titles_granted_count := v_titles_granted_count + 1;
          IF v_tour1_frame_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.avatar_frame_definitions WHERE id = v_tour1_frame_id) THEN
            INSERT INTO public.player_unlocked_frames (player_id, frame_id, source_award_id)
            VALUES (v_rec.player_id, v_tour1_frame_id, v_award_id)
            ON CONFLICT (player_id, frame_id) DO NOTHING;
          END IF;
        END IF;
      END IF;

      IF v_first_win_def_id IS NOT NULL AND v_rec.matches_won >= 1 AND NOT EXISTS (
        SELECT 1 FROM public.title_awards ta
        WHERE ta.player_id = v_rec.player_id
          AND ta.title_definition_id = v_first_win_def_id
          AND ta.status = 'approved'
      ) THEN
        v_award_id := NULL;
        INSERT INTO public.title_awards (
          player_id, title_definition_id, scope_type, club_id, status, visibility, reason, source_event_id, idempotency_key, awarded_by, awarded_at
        ) VALUES (
          v_rec.player_id, v_first_win_def_id, 'global', v_tour.club_id, 'approved', 'public',
          'Giành chiến thắng trận giải đấu chính thức đầu tiên', p_tournament_id::text,
          'milestone:first_win:' || v_rec.player_id, COALESCE(p_actor_id, v_tour.created_by), now()
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id INTO v_award_id;

        IF v_award_id IS NOT NULL THEN
          v_titles_granted_count := v_titles_granted_count + 1;
          IF v_first_win_frame_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.avatar_frame_definitions WHERE id = v_first_win_frame_id) THEN
            INSERT INTO public.player_unlocked_frames (player_id, frame_id, source_award_id)
            VALUES (v_rec.player_id, v_first_win_frame_id, v_award_id)
            ON CONFLICT (player_id, frame_id) DO NOTHING;
          END IF;
        END IF;
      END IF;

      IF v_matches10_def_id IS NOT NULL AND v_rec.matches_played >= 10 AND NOT EXISTS (
        SELECT 1 FROM public.title_awards ta
        WHERE ta.player_id = v_rec.player_id
          AND ta.title_definition_id = v_matches10_def_id
          AND ta.status = 'approved'
      ) THEN
        v_award_id := NULL;
        INSERT INTO public.title_awards (
          player_id, title_definition_id, scope_type, club_id, status, visibility, reason, source_event_id, idempotency_key, awarded_by, awarded_at
        ) VALUES (
          v_rec.player_id, v_matches10_def_id, 'global', v_tour.club_id, 'approved', 'public',
          'Đạt cột mốc 10 trận giải đấu chính thức', p_tournament_id::text,
          'milestone:matches_10:' || v_rec.player_id, COALESCE(p_actor_id, v_tour.created_by), now()
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id INTO v_award_id;

        IF v_award_id IS NOT NULL THEN
          v_titles_granted_count := v_titles_granted_count + 1;
          IF v_matches10_frame_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.avatar_frame_definitions WHERE id = v_matches10_frame_id) THEN
            INSERT INTO public.player_unlocked_frames (player_id, frame_id, source_award_id)
            VALUES (v_rec.player_id, v_matches10_frame_id, v_award_id)
            ON CONFLICT (player_id, frame_id) DO NOTHING;
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- F. Backfill club_attribution_events + rebuild_club_leaderboard for target club
  IF v_tour.club_id IS NOT NULL AND array_length(v_tour_player_ids, 1) IS NOT NULL THEN
    FOR v_rec IN
      WITH tour_linked_players AS (
        SELECT p.id AS player_id, p.profile_id AS user_id
        FROM public.players p
        WHERE p.id = ANY(v_tour_player_ids)
          AND p.profile_id IS NOT NULL
      ),
      per_player_tour AS (
        SELECT
          tlp.user_id,
          tlp.player_id,
          COUNT(*)::int AS matches_cnt,
          COUNT(*) FILTER (WHERE h.is_win)::int AS wins_cnt
        FROM tour_linked_players tlp
        JOIN public._player_official_match_history(tlp.player_id, tlp.user_id) h
          ON h.tournament_id = p_tournament_id
        GROUP BY tlp.user_id, tlp.player_id
      )
      SELECT
        user_id,
        MAX(player_id::text)::uuid AS player_id,
        SUM(matches_cnt)::int AS matches_delta,
        SUM(wins_cnt)::int AS wins_delta
      FROM per_player_tour
      GROUP BY user_id
      HAVING SUM(matches_cnt) > 0
    LOOP
      INSERT INTO public.club_attribution_events (
        source_system, source_event_id, club_id, tournament_id, user_id, player_id,
        points_awarded, wins_delta, matches_delta, attendance_delta, occurred_at
      ) VALUES (
        'tournament_transfer_sync',
        'tour_stats:' || p_tournament_id || ':' || v_rec.user_id,
        v_tour.club_id,
        p_tournament_id,
        v_rec.user_id,
        v_rec.player_id,
        (v_rec.wins_delta * 10) + ((v_rec.matches_delta - v_rec.wins_delta) * 3),
        v_rec.wins_delta,
        v_rec.matches_delta,
        0,
        COALESCE(v_tour.start_date::timestamptz, v_tour.created_at, now())
      )
      ON CONFLICT (source_system, source_event_id, user_id)
      DO UPDATE SET
        club_id = EXCLUDED.club_id,
        player_id = EXCLUDED.player_id,
        points_awarded = EXCLUDED.points_awarded,
        wins_delta = EXCLUDED.wins_delta,
        matches_delta = EXCLUDED.matches_delta;

      v_attribution_synced_count := v_attribution_synced_count + 1;
    END LOOP;

    v_lb_res := public.rebuild_club_leaderboard(v_tour.club_id, 'all_time');
    PERFORM public.rebuild_club_leaderboard(v_tour.club_id, 'monthly');
    v_leaderboard_entries_count := COALESCE((v_lb_res->>'entries_count')::int, 0);
  END IF;

  -- G. Build ghost_merge_suggestions for remaining unlinked Ghosts in this tournament
  IF v_tour.club_id IS NOT NULL AND array_length(v_tour_player_ids, 1) IS NOT NULL THEN
    WITH ghost_candidates AS (
      SELECT
        p.id AS ghost_player_id,
        p.name AS ghost_name,
        public._strip_vi_lower(p.name) AS ghost_norm,
        (
          SELECT string_agg(DISTINCT tm.name, ', ')
          FROM public.teams tm
          LEFT JOIN public.team_roster tr ON tr.team_id = tm.id AND tr.player_id = p.id
          LEFT JOIN public.club_battle_rosters cbr ON cbr.team_id = tm.id
          WHERE tm.tournament_id = p_tournament_id
            AND (
              tr.id IS NOT NULL
              OR EXISTS (
                SELECT 1 FROM jsonb_array_elements(COALESCE(cbr.roster_players, '[]'::jsonb)) el
                WHERE el->>'player_id' = p.id::text
              )
            )
        ) AS team_name,
        COALESCE((
          SELECT COUNT(*)::int
          FROM public._player_official_match_history(p.id, NULL) h
          WHERE h.tournament_id = p_tournament_id
        ), 0) AS confirmed_matches
      FROM public.players p
      WHERE p.id = ANY(v_tour_player_ids)
        AND p.profile_id IS NULL
        AND COALESCE(p.is_archived, false) = false
    ),
    club_members_norm AS (
      SELECT
        cm.user_id,
        COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.full_name), ''), NULLIF(TRIM(pr.name), ''), 'Thành viên') AS member_name,
        pr.avatar_url,
        cm.role::text AS club_role,
        public._strip_vi_lower(COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.full_name), ''), NULLIF(TRIM(pr.name), ''), '')) AS member_norm,
        (cm.user_id = ANY(v_tour_user_ids)) AS already_in_tournament
      FROM public.club_members cm
      JOIN public.profiles pr ON pr.id = cm.user_id
      WHERE cm.club_id = v_tour.club_id
        AND cm.status = 'active'
    ),
    pairs AS (
      SELECT
        gc.ghost_player_id,
        gc.ghost_name,
        gc.team_name,
        gc.confirmed_matches,
        cmn.user_id AS target_user_id,
        cmn.member_name AS target_display_name,
        cmn.avatar_url AS target_avatar_url,
        cmn.club_role AS target_club_role,
        cmn.already_in_tournament,
        v_tour.club_name AS club_name
      FROM ghost_candidates gc
      JOIN club_members_norm cmn
        ON LENGTH(gc.ghost_norm) >= 2
       AND (
         cmn.member_norm = gc.ghost_norm
         OR cmn.member_norm LIKE '% ' || gc.ghost_norm
         OR cmn.member_norm LIKE gc.ghost_norm || ' %'
       )
      ORDER BY gc.confirmed_matches DESC, gc.ghost_name ASC
    )
    SELECT COALESCE(jsonb_agg(row_to_json(pairs)), '[]'::jsonb)
    INTO v_suggestions
    FROM pairs;
  END IF;

  RETURN jsonb_build_object(
    'auto_merged_count', v_auto_merged_count,
    'titles_granted_count', v_titles_granted_count,
    'attribution_synced_count', v_attribution_synced_count,
    'leaderboard_entries_count', v_leaderboard_entries_count,
    'ghost_merge_suggestions', v_suggestions
  );
END;
$$;

-- ============================================================================
-- 6. Upgrade admin_transfer_tournament_to_club + add admin_resync_tournament_member_stats
-- ============================================================================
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
  v_backfill JSONB := '{}'::jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_tournament_id IS NULL OR p_target_club_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_TRANSFER_ARGUMENTS';
  END IF;

  SELECT * INTO v_tour FROM public.tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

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

  IF EXISTS (
    SELECT 1 FROM public.tournaments t2
    WHERE t2.club_id = p_target_club_id AND t2.slug = v_tour.slug AND t2.id <> p_tournament_id
  ) THEN
    RAISE EXCEPTION 'TARGET_CLUB_SLUG_CONFLICT';
  END IF;

  v_old_club_id := v_tour.club_id;
  v_old_organizer_type := v_tour.organizer_type;
  v_old_organizer_name := v_tour.organizer_name;

  IF v_old_club_id IS NOT NULL THEN
    SELECT name INTO v_old_club_name FROM public.clubs WHERE id = v_old_club_id;
  END IF;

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

  IF v_old_club_id IS NOT NULL THEN
    DELETE FROM public.club_tournament_links
    WHERE club_id = v_old_club_id AND tournament_id = p_tournament_id AND relation_type = 'organizer';
  END IF;

  INSERT INTO public.club_tournament_links (club_id, tournament_id, relation_type, linked_by)
  VALUES (p_target_club_id, p_tournament_id, 'organizer', auth.uid())
  ON CONFLICT (club_id, tournament_id)
  DO UPDATE SET relation_type = 'organizer', linked_by = COALESCE(public.club_tournament_links.linked_by, EXCLUDED.linked_by);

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
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_child_table AND column_name='club_id'),
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_child_table AND column_name='tournament_id')
      INTO v_has_club_id, v_has_tournament_id;

      IF v_has_club_id AND v_has_tournament_id THEN
        IF v_child_table = 'hall_records' THEN
          UPDATE public.hall_records hr
          SET club_id = p_target_club_id
          WHERE hr.tournament_id = p_tournament_id
            AND (hr.club_id IS NULL OR (v_old_club_id IS NOT NULL AND hr.club_id = v_old_club_id))
            AND NOT EXISTS (
              SELECT 1 FROM public.hall_records hr2
              WHERE hr2.club_id = p_target_club_id AND hr2.record_key = hr.record_key AND hr2.id <> hr.id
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

  -- Sync directory into public.players when enabled (NEVER touch public.club_members)
  IF COALESCE(p_sync_club_players, true) THEN
    FOR v_pl IN
      WITH tour_player_ids AS (
        SELECT r.player_id AS pid FROM public.registrations r WHERE r.tournament_id = p_tournament_id AND r.player_id IS NOT NULL
        UNION
        SELECT r.partner_player_id AS pid FROM public.registrations r WHERE r.tournament_id = p_tournament_id AND r.partner_player_id IS NOT NULL
        UNION
        SELECT tr.player_id AS pid FROM public.team_roster tr JOIN public.teams tm ON tm.id = tr.team_id WHERE tm.tournament_id = p_tournament_id AND tr.player_id IS NOT NULL
        UNION
        SELECT tp.player_id AS pid FROM public.team_players tp JOIN public.teams tm ON tm.id = tp.team_id WHERE tm.tournament_id = p_tournament_id AND tp.player_id IS NOT NULL
        UNION
        SELECT unnest(COALESCE(m.team_a_player_ids, '{}'::uuid[])) AS pid FROM public.matches m WHERE m.tournament_id = p_tournament_id
        UNION
        SELECT unnest(COALESCE(m.team_b_player_ids, '{}'::uuid[])) AS pid FROM public.matches m WHERE m.tournament_id = p_tournament_id
        UNION
        SELECT unnest(COALESCE(sm.team_a_player_ids, '{}'::uuid[])) AS pid FROM public.team_sub_matches sm WHERE sm.tournament_id = p_tournament_id
        UNION
        SELECT unnest(COALESCE(sm.team_b_player_ids, '{}'::uuid[])) AS pid FROM public.team_sub_matches sm WHERE sm.tournament_id = p_tournament_id
        UNION
        SELECT (elem->>'player_id')::uuid AS pid
        FROM public.club_battle_rosters cbr, LATERAL jsonb_array_elements(COALESCE(cbr.roster_players, '[]'::jsonb)) elem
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

      SELECT EXISTS (
        SELECT 1 FROM public.players ep
        WHERE ep.club_id = p_target_club_id
          AND COALESCE(ep.is_archived, false) = false
          AND (
            (v_pl.profile_id IS NOT NULL AND ep.profile_id = v_pl.profile_id)
            OR (
              v_pl.profile_id IS NULL AND ep.profile_id IS NULL AND (
                (NULLIF(TRIM(COALESCE(v_pl.phone, '')), '') IS NOT NULL AND ep.phone = v_pl.phone)
                OR (LOWER(TRIM(ep.name)) = LOWER(TRIM(v_pl.name)))
              )
            )
          )
      ) INTO v_dup_exists;

      IF v_pl.club_id IS NULL THEN
        IF NOT v_dup_exists THEN
          UPDATE public.players SET club_id = p_target_club_id, updated_at = now() WHERE id = v_pl.id;
          v_synced_players_count := v_synced_players_count + 1;
        END IF;
      ELSE
        IF NOT v_dup_exists THEN
          INSERT INTO public.players (
            club_id, profile_id, name, gender, phone, dupr_rating, pvna_rating, skill_tier, notes
          ) VALUES (
            p_target_club_id, v_pl.profile_id, v_pl.name, v_pl.gender, v_pl.phone,
            v_pl.dupr_rating, v_pl.pvna_rating, v_pl.skill_tier,
            COALESCE(NULLIF(TRIM(v_pl.notes), ''), 'Đồng bộ từ giải "' || v_tour.name || '"')
          );
          v_synced_players_count := v_synced_players_count + 1;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Run idempotent stats, titles, trophies, attribution, phone auto-merge & suggestions backfill
  v_backfill := public._backfill_tournament_member_stats(p_tournament_id, auth.uid());

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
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
        'synced_child_tables', to_jsonb(v_synced_child_tables),
        'auto_merged_count', COALESCE((v_backfill->>'auto_merged_count')::int, 0),
        'titles_granted_count', COALESCE((v_backfill->>'titles_granted_count')::int, 0),
        'attribution_synced_count', COALESCE((v_backfill->>'attribution_synced_count')::int, 0)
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
    'synced_child_tables', to_jsonb(v_synced_child_tables),
    'auto_merged_count', COALESCE((v_backfill->>'auto_merged_count')::int, 0),
    'titles_granted_count', COALESCE((v_backfill->>'titles_granted_count')::int, 0),
    'attribution_synced_count', COALESCE((v_backfill->>'attribution_synced_count')::int, 0),
    'leaderboard_entries_count', COALESCE((v_backfill->>'leaderboard_entries_count')::int, 0),
    'ghost_merge_suggestions', COALESCE(v_backfill->'ghost_merge_suggestions', '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_resync_tournament_member_stats(
  p_tournament_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour RECORD;
  v_backfill JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT t.id, t.name, t.club_id, c.name AS club_name, c.slug AS club_slug
  INTO v_tour
  FROM public.tournaments t
  LEFT JOIN public.clubs c ON c.id = t.club_id
  WHERE t.id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  v_backfill := public._backfill_tournament_member_stats(p_tournament_id, auth.uid());

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_tour.club_id,
    p_tournament_id,
    auth.uid(),
    'super_admin_resync_tournament_stats',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'actor_role', 'platform_admin',
      'tournament_name', v_tour.name,
      'club_id', v_tour.club_id,
      'club_name', v_tour.club_name,
      'auto_merged_count', COALESCE((v_backfill->>'auto_merged_count')::int, 0),
      'titles_granted_count', COALESCE((v_backfill->>'titles_granted_count')::int, 0),
      'attribution_synced_count', COALESCE((v_backfill->>'attribution_synced_count')::int, 0),
      'leaderboard_entries_count', COALESCE((v_backfill->>'leaderboard_entries_count')::int, 0)
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'tournament_name', v_tour.name,
    'club_id', v_tour.club_id,
    'club_name', v_tour.club_name,
    'club_slug', v_tour.club_slug,
    'auto_merged_count', COALESCE((v_backfill->>'auto_merged_count')::int, 0),
    'titles_granted_count', COALESCE((v_backfill->>'titles_granted_count')::int, 0),
    'attribution_synced_count', COALESCE((v_backfill->>'attribution_synced_count')::int, 0),
    'leaderboard_entries_count', COALESCE((v_backfill->>'leaderboard_entries_count')::int, 0),
    'ghost_merge_suggestions', COALESCE(v_backfill->'ghost_merge_suggestions', '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_resync_tournament_member_stats(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_resync_tournament_member_stats(UUID) TO authenticated;

-- Allow Platform Admin (profiles.is_platform_admin = true) in addition to legacy super_admins
-- to inspect restricted trophy cabinets & personal form tabs during moderation / QA.
CREATE OR REPLACE FUNCTION public.get_visitor_trophy_cabinet(p_target_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_viewer_id UUID := auth.uid();
  v_profile RECORD;
  v_is_owner BOOLEAN := false;
  v_is_super_admin BOOLEAN := false;
  v_shares_club BOOLEAN := false;
  v_can_view_cabinet BOOLEAN := false;
  v_frame JSONB := NULL;
  v_featured JSONB := NULL;
  v_titles JSONB := '[]'::jsonb;
  v_grants JSONB := '[]'::jsonb;
  v_trophies JSONB := '[]'::jsonb;
BEGIN
  SELECT
    p.id, p.display_name, p.avatar_url, p.cover_url, p.bio,
    p.dominant_hand, p.play_style, p.equipped_frame_id,
    p.featured_title_award_id, p.trophy_cabinet_visibility
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = p_target_user_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_is_owner := (v_viewer_id IS NOT NULL AND v_viewer_id = p_target_user_id);
  v_is_super_admin := COALESCE(public.is_super_admin(), false) OR COALESCE(public.is_platform_admin(), false);

  IF v_viewer_id IS NOT NULL AND NOT v_is_owner THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.club_members cm_target
      JOIN public.club_members cm_viewer ON cm_viewer.club_id = cm_target.club_id
      WHERE cm_target.user_id = p_target_user_id
        AND cm_target.status = 'active'
        AND cm_viewer.user_id = v_viewer_id
        AND cm_viewer.status = 'active'
    ) INTO v_shares_club;
  END IF;

  v_can_view_cabinet := v_is_owner
    OR v_is_super_admin
    OR (v_profile.trophy_cabinet_visibility = 'public')
    OR (v_profile.trophy_cabinet_visibility = 'club_only' AND v_shares_club);

  SELECT row_to_json(pf)::jsonb INTO v_frame
  FROM (
    SELECT pad.asset_key AS key, pad.name, pad.rarity, pad.asset_url, pad.css_fallback_ring AS css_ring_class
    FROM public.player_active_frame paf
    JOIN public.prestige_asset_definitions pad ON pad.asset_key = paf.asset_key
    WHERE paf.user_id = p_target_user_id
  ) pf;

  IF v_frame IS NULL AND v_profile.equipped_frame_id IS NOT NULL THEN
    SELECT row_to_json(f)::jsonb INTO v_frame
    FROM (
      SELECT id, key, name, rarity, css_ring_class, badge_icon
      FROM public.avatar_frame_definitions
      WHERE id = v_profile.equipped_frame_id
    ) f;
  END IF;

  IF v_profile.featured_title_award_id IS NOT NULL THEN
    SELECT row_to_json(ft)::jsonb INTO v_featured
    FROM (
      SELECT ta.id, td.key AS title_key, td.name, td.rarity, td.icon_asset
      FROM public.title_awards ta
      JOIN public.title_definitions td ON td.id = ta.title_definition_id
      WHERE ta.id = v_profile.featured_title_award_id AND ta.status = 'approved'
    ) ft;
  END IF;

  IF v_can_view_cabinet THEN
    SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
    INTO v_titles
    FROM (
      SELECT
        ta.id, ta.scope_type, ta.club_id, c.name AS club_name, ta.awarded_at,
        COALESCE(ta.award_note, ta.reason) AS reason, ta.award_note, ta.visibility,
        td.key AS title_key, td.name AS title_name, td.category, td.rarity, td.icon_asset
      FROM public.title_awards ta
      JOIN public.players pl ON pl.id = ta.player_id
      JOIN public.title_definitions td ON td.id = ta.title_definition_id
      LEFT JOIN public.clubs c ON c.id = ta.club_id
      WHERE pl.profile_id = p_target_user_id AND ta.status = 'approved'
        AND (v_is_owner OR v_is_super_admin OR (v_profile.trophy_cabinet_visibility = 'public' AND ta.visibility IN ('inherit', 'public')) OR (v_shares_club AND ta.visibility IN ('inherit', 'club_only', 'public')))
      ORDER BY ta.awarded_at DESC NULLS LAST
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(g)), '[]'::jsonb)
    INTO v_grants
    FROM (
      SELECT
        cag.id, cag.club_id, c.name AS club_name, cag.granted_at, cag.note, cag.visibility,
        cac.name AS award_name, cac.award_type, ea.event_name, ea.result
      FROM public.club_award_grants cag
      JOIN public.players pl ON pl.id = cag.player_id
      JOIN public.club_award_catalog cac ON cac.id = cag.catalog_award_id
      JOIN public.clubs c ON c.id = cag.club_id
      LEFT JOIN public.club_recognitions cr ON cr.id = cag.recognition_id
      LEFT JOIN public.external_achievements ea ON ea.id = cr.achievement_id
      WHERE pl.profile_id = p_target_user_id AND cag.grant_status = 'granted'
        AND (v_is_owner OR v_is_super_admin OR (v_profile.trophy_cabinet_visibility = 'public' AND cag.visibility IN ('inherit', 'public')) OR (v_shares_club AND cag.visibility IN ('inherit', 'club_only', 'public')))
      ORDER BY cag.granted_at DESC NULLS LAST
    ) g;

    SELECT COALESCE(jsonb_agg(row_to_json(tr)), '[]'::jsonb)
    INTO v_trophies
    FROM (
      SELECT
        ta.id, ta.tournament_id, t.name AS tournament_name, t.slug AS tournament_slug,
        c.name AS club_name, ta.tier_key, tt.name AS tier_name,
        ta.placement, ta.asset_key, pad.name AS asset_name, pad.asset_url, pad.rarity, ta.awarded_at
      FROM public.trophy_awards ta
      JOIN public.players pl ON pl.id = ta.player_id
      JOIN public.tournaments t ON t.id = ta.tournament_id
      LEFT JOIN public.clubs c ON c.id = t.club_id
      JOIN public.tournament_tiers tt ON tt.tier_key = ta.tier_key
      JOIN public.prestige_asset_definitions pad ON pad.asset_key = ta.asset_key
      WHERE pl.profile_id = p_target_user_id AND ta.status = 'granted'
        AND (v_is_owner OR v_is_super_admin OR (v_profile.trophy_cabinet_visibility = 'public' AND ta.visibility IN ('inherit', 'public')) OR (v_shares_club AND ta.visibility IN ('inherit', 'club_only', 'public')))
      ORDER BY ta.awarded_at DESC NULLS LAST
    ) tr;
  END IF;

  RETURN jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'display_name', v_profile.display_name,
      'avatar_url', v_profile.avatar_url,
      'cover_url', v_profile.cover_url,
      'bio', v_profile.bio,
      'dominant_hand', v_profile.dominant_hand,
      'play_style', v_profile.play_style,
      'trophy_cabinet_visibility', v_profile.trophy_cabinet_visibility
    ),
    'equipped_frame', v_frame,
    'featured_title', v_featured,
    'can_view_cabinet', v_can_view_cabinet,
    'is_owner', v_is_owner,
    'is_super_admin', v_is_super_admin,
    'shares_club', v_shares_club,
    'titles', v_titles,
    'grants', v_grants,
    'trophies', v_trophies
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
