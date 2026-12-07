-- =============================================================================
-- Migration 119: Complete Podium Single Source of Truth & Filter Consistency
-- =============================================================================
-- 100% Additive-Only:
--   1. Creates canonical view public.v_player_tournament_podiums
--      (security_invoker = true) unifying trophy_awards + club_trophies +
--      latest standings_snapshots for completed official tournaments,
--      deduplicated per (player_id, tournament_id, rank), excluding water_matches
--      and scar_matches.
--   2. Creates shared RPC public.get_club_legends_podiums(p_club_id UUID) so
--      Legends Wall reads the exact same PostgreSQL SSOT as player profiles.
--   3. Upgrades public.get_player_personal_form_stats so p_time_scope = '3m'
--      applies consistently across matches, podium KPIs, and season_bars, all
--      reading from public.v_player_tournament_podiums.
--   4. Upgrades public.get_player_rare_card_status champion count to read from
--      public.v_player_tournament_podiums.
--   5. Adds idempotent AFTER INSERT trigger on public.standings_snapshots to
--      auto-sync completed tournament podiums into public.trophy_awards.
-- =============================================================================

-- 1A. Canonical Single-Source-of-Truth View: public.v_player_tournament_podiums
CREATE OR REPLACE VIEW public.v_player_tournament_podiums
WITH (security_invoker = true) AS
SELECT
  dedup.player_id,
  pl.profile_id AS user_id,
  dedup.tournament_id,
  dedup.event_id,
  dedup.club_id,
  dedup.rank,
  dedup.tier_key,
  dedup.awarded_at,
  dedup.season_date,
  dedup.tournament_name
FROM (
  SELECT DISTINCT ON (u.player_id, u.tournament_id, u.rank)
    u.player_id,
    u.tournament_id,
    u.event_id,
    u.club_id,
    u.rank,
    u.tier_key,
    u.awarded_at,
    u.season_date,
    u.tournament_name
  FROM (
    -- Source 1: granted trophy_awards (canonical ledger)
    SELECT
      ta.player_id,
      ta.tournament_id,
      ta.tournament_id AS event_id,
      COALESCE(ta.club_id, t.club_id) AS club_id,
      ta.placement::SMALLINT AS rank,
      ta.tier_key,
      ta.awarded_at,
      COALESCE(t.start_date::timestamptz, ta.awarded_at, t.created_at) AS season_date,
      t.name AS tournament_name,
      1 AS source_priority
    FROM public.trophy_awards ta
    JOIN public.tournaments t ON t.id = ta.tournament_id
    WHERE ta.status = 'granted'
      AND ta.placement IN (1, 2, 3)
      AND t.status = 'completed'

    UNION ALL

    -- Source 2: club_trophies (historical & tournament podium awards)
    SELECT
      pid AS player_id,
      ct.tournament_id,
      COALESCE(ct.category_id, ct.tournament_id) AS event_id,
      COALESCE(ct.club_id, t.club_id) AS club_id,
      ct.placement::SMALLINT AS rank,
      COALESCE(NULLIF(trim(t.tier_key), ''), 'L2') AS tier_key,
      ct.awarded_at,
      COALESCE(t.start_date::timestamptz, ct.awarded_at, t.created_at) AS season_date,
      t.name AS tournament_name,
      2 AS source_priority
    FROM public.club_trophies ct
    CROSS JOIN LATERAL unnest(ct.player_ids) AS pid
    JOIN public.tournaments t ON t.id = ct.tournament_id
    WHERE ct.placement IN (1, 2, 3)
      AND t.status = 'completed'

    UNION ALL

    -- Source 3: latest finalized standings_snapshots per category
    SELECT
      tr.player_id,
      latest_ss.tournament_id,
      COALESCE(latest_ss.category_id, latest_ss.tournament_id) AS event_id,
      t.club_id,
      (sr.row_data->>'rank')::SMALLINT AS rank,
      COALESCE(NULLIF(trim(t.tier_key), ''), 'L2') AS tier_key,
      COALESCE(latest_ss.finalized_at, latest_ss.created_at) AS awarded_at,
      COALESCE(t.start_date::timestamptz, latest_ss.finalized_at, t.created_at) AS season_date,
      t.name AS tournament_name,
      3 AS source_priority
    FROM (
      SELECT DISTINCT ON (ss.tournament_id, ss.category_id)
        ss.tournament_id,
        ss.category_id,
        ss.standings_rows,
        ss.finalized_at,
        ss.created_at
      FROM public.standings_snapshots ss
      ORDER BY ss.tournament_id, ss.category_id, ss.version DESC, ss.finalized_at DESC NULLS LAST, ss.created_at DESC
    ) latest_ss
    JOIN public.tournaments t ON t.id = latest_ss.tournament_id
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(latest_ss.standings_rows, '[]'::jsonb)) AS sr(row_data)
    JOIN public.team_roster tr
      ON (sr.row_data->>'team_id') ~* '^[0-9a-f-]{36}$'
     AND tr.team_id = (sr.row_data->>'team_id')::UUID
     AND tr.is_active = true
     AND tr.player_id IS NOT NULL
    WHERE t.status = 'completed'
      AND (sr.row_data->>'rank') ~ '^[123]$'
  ) u
  ORDER BY u.player_id, u.tournament_id, u.rank, u.source_priority ASC, u.awarded_at ASC NULLS LAST
) dedup
LEFT JOIN public.players pl ON pl.id = dedup.player_id;

GRANT SELECT ON public.v_player_tournament_podiums TO authenticated, anon;

-- 1B. Shared Legends Wall RPC: public.get_club_legends_podiums(p_club_id UUID)
CREATE OR REPLACE FUNCTION public.get_club_legends_podiums(
  p_club_id UUID
)
RETURNS TABLE (
  player_id UUID,
  user_id UUID,
  podium_seasons_count INT,
  gold_count INT,
  silver_count INT,
  bronze_count INT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH dedup AS (
    SELECT DISTINCT
      vp.player_id,
      vp.user_id,
      vp.tournament_id,
      vp.rank
    FROM public.v_player_tournament_podiums vp
    WHERE vp.club_id = p_club_id
      AND vp.rank IN (1, 2, 3)
  )
  SELECT
    d.player_id,
    MAX(d.user_id::text)::uuid AS user_id,
    COUNT(DISTINCT d.tournament_id)::INT AS podium_seasons_count,
    COUNT(*) FILTER (WHERE d.rank = 1)::INT AS gold_count,
    COUNT(*) FILTER (WHERE d.rank = 2)::INT AS silver_count,
    COUNT(*) FILTER (WHERE d.rank = 3)::INT AS bronze_count
  FROM dedup d
  GROUP BY d.player_id;
$$;

GRANT EXECUTE ON FUNCTION public.get_club_legends_podiums(UUID) TO authenticated, anon;

-- 1C. Upgrade public.get_player_personal_form_stats with v_player_tournament_podiums & 3m filter consistency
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

  -- Available seasons for filter
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'tournament_id', t.id,
    'season_label', t.name,
    'short_label', COALESCE(
      NULLIF(regexp_replace(t.name, '.*?(Mùa\s*\d+).*', '\1', 'i'), t.name),
      LEFT(t.name, 14)
    )
  ) ORDER BY COALESCE(t.start_date, t.created_at::date) DESC, t.created_at DESC), '[]'::jsonb)
  INTO v_avail_seasons
  FROM public.tournaments t
  WHERE (p_club_id IS NULL OR t.club_id = p_club_id)
    AND EXISTS (
      SELECT 1
      FROM public.matches m
      JOIN public.team_roster tr ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id) AND tr.is_active = true
      WHERE m.tournament_id = t.id
        AND m.status::TEXT = 'completed'
        AND m.is_confirmed = true
        AND COALESCE(m.walkover, false) = false
        AND (tr.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND tr.profile_id = v_p.profile_id))
    );

  -- Public skill badge (ZERO MMR)
  SELECT tier_code, tier_name
  INTO v_tier_code, v_tier_name
  FROM public.player_skill_badges
  WHERE player_id = p_player_id
     OR (v_p.profile_id IS NOT NULL AND profile_id = v_p.profile_id)
  ORDER BY tier_order DESC
  LIMIT 1;

  -- Club top honor (prefer filtered club, else highest rank across clubs)
  SELECT h.top_rank, h.title_label, c.name
  INTO v_top_rank, v_top_title, v_top_club_name
  FROM public.club_top_tier_honors h
  JOIN public.clubs c ON c.id = h.club_id
  WHERE (h.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND h.profile_id = v_p.profile_id))
    AND (p_club_id IS NULL OR h.club_id = p_club_id)
  ORDER BY h.top_rank ASC
  LIMIT 1;

  -- Build scoped verified matches temp table via CTEs
  WITH raw_matches AS (
    SELECT
      m.id AS match_id,
      m.tournament_id,
      t.name AS season_label,
      COALESCE(
        NULLIF(regexp_replace(t.name, '.*?(Mùa\s*\d+).*', '\1', 'i'), t.name),
        LEFT(t.name, 12)
      ) AS short_season_label,
      COALESCE(t.start_date, t.created_at::date) AS tour_date,
      COALESCE(m.completed_at, m.created_at) AS played_at,
      COALESCE(m.round, 0) AS round_num,
      COALESCE(m.match_index, 0) AS match_idx,
      tr.team_id AS my_team_id,
      CASE WHEN tr.team_id = m.team1_id THEN m.team2_id ELSE m.team1_id END AS opp_team_id,
      (m.winner_id = tr.team_id) AS is_win,
      COALESCE((
        SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team1_score ELSE gs.team2_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      ), 0)::INT AS score_for,
      COALESCE((
        SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team2_score ELSE gs.team1_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      ), 0)::INT AS score_against
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    JOIN public.team_roster tr ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id) AND tr.is_active = true
    WHERE m.status::TEXT = 'completed'
      AND m.is_confirmed = true
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
      AND (tr.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND tr.profile_id = v_p.profile_id))
      AND (p_club_id IS NULL OR t.club_id = p_club_id)
      AND (v_season_filter IS NULL OR t.id = v_season_filter)
      AND (p_time_scope <> '3m' OR COALESCE(m.completed_at, m.created_at) >= (now() - interval '3 months'))
  ),
  scoped_matches AS (
    SELECT *
    FROM raw_matches
    ORDER BY played_at DESC, round_num DESC, match_idx DESC, match_id DESC
    LIMIT CASE WHEN p_time_scope = 'last_10' THEN 10 ELSE 10000 END
  ),
  enriched_matches AS (
    SELECT
      sm.*,
      (
        SELECT string_agg(COALESCE(pr.display_name, pl.name, tr_p.player_name), ' – ' ORDER BY tr_p.id)
        FROM public.team_roster tr_p
        LEFT JOIN public.players pl ON pl.id = tr_p.player_id
        LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_p.profile_id, pl.profile_id)
        WHERE tr_p.team_id = sm.my_team_id
          AND tr_p.is_active = true
          AND tr_p.player_id <> p_player_id
          AND (v_p.profile_id IS NULL OR COALESCE(tr_p.profile_id, pl.profile_id) IS DISTINCT FROM v_p.profile_id)
      ) AS partner_name,
      (
        SELECT string_agg(COALESCE(pr.display_name, pl.name, tr_o.player_name), ' – ' ORDER BY tr_o.id)
        FROM public.team_roster tr_o
        LEFT JOIN public.players pl ON pl.id = tr_o.player_id
        LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_o.profile_id, pl.profile_id)
        WHERE tr_o.team_id = sm.opp_team_id AND tr_o.is_active = true
      ) AS opponent_names
    FROM scoped_matches sm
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
  FROM enriched_matches;

  v_is_rookie := (v_total_matches < 3);

  -- Form last 5 (ordered oldest -> newest so newest is rightmost)
  WITH raw_matches AS (
    SELECT
      m.id AS match_id,
      t.name AS season_label,
      COALESCE(
        NULLIF(regexp_replace(t.name, '.*?(Mùa\s*\d+).*', '\1', 'i'), t.name),
        LEFT(t.name, 12)
      ) AS short_season_label,
      COALESCE(m.completed_at, m.created_at) AS played_at,
      COALESCE(m.round, 0) AS round_num,
      COALESCE(m.match_index, 0) AS match_idx,
      tr.team_id AS my_team_id,
      CASE WHEN tr.team_id = m.team1_id THEN m.team2_id ELSE m.team1_id END AS opp_team_id,
      (m.winner_id = tr.team_id) AS is_win,
      COALESCE((
        SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team1_score ELSE gs.team2_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      ), 0)::INT AS score_for,
      COALESCE((
        SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team2_score ELSE gs.team1_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      ), 0)::INT AS score_against
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    JOIN public.team_roster tr ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id) AND tr.is_active = true
    WHERE m.status::TEXT = 'completed'
      AND m.is_confirmed = true
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
      AND (tr.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND tr.profile_id = v_p.profile_id))
      AND (p_club_id IS NULL OR t.club_id = p_club_id)
      AND (v_season_filter IS NULL OR t.id = v_season_filter)
      AND (p_time_scope <> '3m' OR COALESCE(m.completed_at, m.created_at) >= (now() - interval '3 months'))
    ORDER BY played_at DESC, round_num DESC, match_idx DESC, m.id DESC
    LIMIT 5
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'match_id', rm.match_id,
      'result', CASE WHEN rm.is_win THEN 'W' ELSE 'L' END,
      'score_for', rm.score_for,
      'score_against', rm.score_against,
      'score_text', rm.score_for || '–' || rm.score_against,
      'season_label', rm.season_label,
      'short_season_label', rm.short_season_label,
      'partner_name', (
        SELECT string_agg(COALESCE(pr.display_name, pl.name, tr_p.player_name), ' – ' ORDER BY tr_p.id)
        FROM public.team_roster tr_p
        LEFT JOIN public.players pl ON pl.id = tr_p.player_id
        LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_p.profile_id, pl.profile_id)
        WHERE tr_p.team_id = rm.my_team_id AND tr_p.is_active = true
          AND tr_p.player_id <> p_player_id
          AND (v_p.profile_id IS NULL OR COALESCE(tr_p.profile_id, pl.profile_id) IS DISTINCT FROM v_p.profile_id)
      ),
      'opponent_names', (
        SELECT string_agg(COALESCE(pr.display_name, pl.name, tr_o.player_name), ' – ' ORDER BY tr_o.id)
        FROM public.team_roster tr_o
        LEFT JOIN public.players pl ON pl.id = tr_o.player_id
        LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_o.profile_id, pl.profile_id)
        WHERE tr_o.team_id = rm.opp_team_id AND tr_o.is_active = true
      ),
      'played_at', rm.played_at
    ) ORDER BY rm.played_at ASC, rm.round_num ASC, rm.match_idx ASC, rm.match_id ASC), '[]'::jsonb),
    COUNT(*) FILTER (WHERE rm.is_win)::INT
  INTO v_form_last_5, v_last5_wins
  FROM raw_matches rm;

  v_mood := CASE
    WHEN v_last5_wins >= 4 THEN 'Đang vào phom'
    WHEN v_last5_wins = 3 THEN 'Phong độ ổn định'
    ELSE 'Đang tìm lại nhịp'
  END;

  -- Current streak from latest match backwards
  FOR v_rec IN
    SELECT (m.winner_id = tr.team_id) AS is_win
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    JOIN public.team_roster tr ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id) AND tr.is_active = true
    WHERE m.status::TEXT = 'completed'
      AND m.is_confirmed = true
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
      AND (tr.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND tr.profile_id = v_p.profile_id))
      AND (p_club_id IS NULL OR t.club_id = p_club_id)
      AND (v_season_filter IS NULL OR t.id = v_season_filter)
      AND (p_time_scope <> '3m' OR COALESCE(m.completed_at, m.created_at) >= (now() - interval '3 months'))
    ORDER BY COALESCE(m.completed_at, m.created_at) DESC, COALESCE(m.round, 0) DESC, COALESCE(m.match_index, 0) DESC, m.id DESC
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

  -- Podium counts from unified canonical Single Source of Truth (v_player_tournament_podiums)
  WITH player_podiums AS (
    SELECT DISTINCT vp.tournament_id, vp.rank
    FROM public.v_player_tournament_podiums vp
    WHERE vp.rank IN (1, 2, 3)
      AND (
        vp.player_id = p_player_id
        OR (v_p.profile_id IS NOT NULL AND vp.user_id = v_p.profile_id)
      )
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

  -- Season bars (chronological ascending, honors p_club_id, season filter, and 3m filter)
  WITH season_agg AS (
    SELECT
      t.id AS tournament_id,
      t.name AS season_label,
      COALESCE(
        NULLIF(regexp_replace(t.name, '.*?(Mùa\s*\d+).*', 'M\1', 'i'), t.name),
        LEFT(t.name, 8)
      ) AS raw_short,
      COALESCE(t.start_date, t.created_at::date) AS sort_date,
      t.created_at AS sort_created,
      COUNT(*)::INT AS played,
      COUNT(*) FILTER (WHERE m.winner_id = tr.team_id)::INT AS won,
      COUNT(*) FILTER (WHERE m.winner_id <> tr.team_id)::INT AS lost,
      COALESCE(SUM((
        SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team1_score - gs.team2_score ELSE gs.team2_score - gs.team1_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      )), 0)::INT AS diff,
      (
        SELECT string_agg(DISTINCT COALESCE(pr.display_name, pl.name, tr_p.player_name), ', ')
        FROM public.matches m2
        JOIN public.team_roster tr2 ON (tr2.team_id = m2.team1_id OR tr2.team_id = m2.team2_id) AND tr2.is_active = true
        JOIN public.team_roster tr_p ON tr_p.team_id = tr2.team_id AND tr_p.is_active = true
        LEFT JOIN public.players pl ON pl.id = tr_p.player_id
        LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_p.profile_id, pl.profile_id)
        WHERE m2.tournament_id = t.id
          AND m2.status::TEXT = 'completed' AND m2.is_confirmed = true
          AND (tr2.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND tr2.profile_id = v_p.profile_id))
          AND tr_p.player_id <> p_player_id
          AND (v_p.profile_id IS NULL OR COALESCE(tr_p.profile_id, pl.profile_id) IS DISTINCT FROM v_p.profile_id)
      ) AS partner_names,
      (
        SELECT MIN(vp.rank)::INT
        FROM public.v_player_tournament_podiums vp
        WHERE vp.tournament_id = t.id
          AND vp.rank IN (1, 2, 3)
          AND (
            vp.player_id = p_player_id
            OR (v_p.profile_id IS NOT NULL AND vp.user_id = v_p.profile_id)
          )
      ) AS final_rank
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    JOIN public.team_roster tr ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id) AND tr.is_active = true
    WHERE m.status::TEXT = 'completed'
      AND m.is_confirmed = true
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
      AND (tr.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND tr.profile_id = v_p.profile_id))
      AND (p_club_id IS NULL OR t.club_id = p_club_id)
      AND (v_season_filter IS NULL OR t.id = v_season_filter)
      AND (p_time_scope <> '3m' OR COALESCE(m.completed_at, m.created_at) >= (now() - interval '3 months'))
    GROUP BY t.id, t.name, t.start_date, t.created_at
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
      'rank_badge_label', CASE sa.final_rank
        WHEN 1 THEN '🥇VĐ'
        WHEN 2 THEN '🥈AQ'
        WHEN 3 THEN '🥉H3'
        ELSE NULL
      END,
      'partner_names', sa.partner_names
    ) ORDER BY sa.sort_date ASC, sa.sort_created ASC), '[]'::jsonb)
  INTO v_total_seasons, v_season_bars
  FROM season_agg sa;

  -- Top 3 partners
  WITH partner_matches AS (
    SELECT
      tr_p.player_id AS partner_player_id,
      COALESCE(tr_p.profile_id, pl.profile_id) AS partner_user_id,
      COALESCE(pr.display_name, pl.name, tr_p.player_name) AS display_name,
      pr.avatar_url,
      (COALESCE(tr_p.profile_id, pl.profile_id) IS NULL) AS is_ghost,
      (m.winner_id = tr.team_id) AS is_win,
      COALESCE((
        SELECT SUM(CASE WHEN tr.team_id = m.team1_id THEN gs.team1_score - gs.team2_score ELSE gs.team2_score - gs.team1_score END)
        FROM public.game_scores gs WHERE gs.match_id = m.id
      ), 0)::INT AS diff
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    JOIN public.team_roster tr ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id) AND tr.is_active = true
    JOIN public.team_roster tr_p ON tr_p.team_id = tr.team_id AND tr_p.is_active = true
    LEFT JOIN public.players pl ON pl.id = tr_p.player_id
    LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_p.profile_id, pl.profile_id)
    WHERE m.status::TEXT = 'completed'
      AND m.is_confirmed = true
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
      AND (tr.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND tr.profile_id = v_p.profile_id))
      AND tr_p.player_id <> p_player_id
      AND (v_p.profile_id IS NULL OR COALESCE(tr_p.profile_id, pl.profile_id) IS DISTINCT FROM v_p.profile_id)
      AND (p_club_id IS NULL OR t.club_id = p_club_id)
      AND (v_season_filter IS NULL OR t.id = v_season_filter)
      AND (p_time_scope <> '3m' OR COALESCE(m.completed_at, m.created_at) >= (now() - interval '3 months'))
  ),
  partner_agg AS (
    SELECT
      partner_player_id,
      MAX(partner_user_id::text)::uuid AS partner_user_id,
      MAX(display_name) AS display_name,
      MAX(avatar_url) AS avatar_url,
      bool_and(is_ghost) AS is_ghost,
      COUNT(*)::INT AS played,
      COUNT(*) FILTER (WHERE is_win)::INT AS won,
      COUNT(*) FILTER (WHERE NOT is_win)::INT AS lost,
      SUM(diff)::INT AS point_diff,
      ROUND(COUNT(*) FILTER (WHERE is_win)::numeric / COUNT(*)::numeric * 100, 1) AS win_rate_pct
    FROM partner_matches
    GROUP BY partner_player_id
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
  WITH opp_matches AS (
    SELECT
      tr_o.player_id AS opponent_player_id,
      COALESCE(tr_o.profile_id, pl.profile_id) AS opponent_user_id,
      COALESCE(pr.display_name, pl.name, tr_o.player_name) AS display_name,
      pr.avatar_url,
      (COALESCE(tr_o.profile_id, pl.profile_id) IS NULL) AS is_ghost,
      (m.winner_id = tr.team_id) AS is_win
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    JOIN public.team_roster tr ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id) AND tr.is_active = true
    JOIN public.team_roster tr_o ON tr_o.team_id = (CASE WHEN tr.team_id = m.team1_id THEN m.team2_id ELSE m.team1_id END) AND tr_o.is_active = true
    LEFT JOIN public.players pl ON pl.id = tr_o.player_id
    LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_o.profile_id, pl.profile_id)
    WHERE m.status::TEXT = 'completed'
      AND m.is_confirmed = true
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
      AND (tr.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND tr.profile_id = v_p.profile_id))
      AND (p_club_id IS NULL OR t.club_id = p_club_id)
      AND (v_season_filter IS NULL OR t.id = v_season_filter)
      AND (p_time_scope <> '3m' OR COALESCE(m.completed_at, m.created_at) >= (now() - interval '3 months'))
  ),
  opp_agg AS (
    SELECT
      opponent_player_id,
      MAX(opponent_user_id::text)::uuid AS opponent_user_id,
      MAX(display_name) AS display_name,
      MAX(avatar_url) AS avatar_url,
      bool_and(is_ghost) AS is_ghost,
      COUNT(*)::INT AS played,
      COUNT(*) FILTER (WHERE is_win)::INT AS wins_against,
      COUNT(*) FILTER (WHERE NOT is_win)::INT AS losses_against
    FROM opp_matches
    GROUP BY opponent_player_id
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

  -- Recent matches list (up to 60 for drawer filtering without extra round-trips)
  WITH match_list AS (
    SELECT
      m.id AS match_id,
      t.name AS season_label,
      COALESCE(
        NULLIF(regexp_replace(t.name, '.*?(Mùa\s*\d+).*', '\1', 'i'), t.name),
        LEFT(t.name, 12)
      ) AS short_season_label,
      COALESCE(m.completed_at, m.created_at) AS played_at,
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
        SELECT string_agg(COALESCE(pr.display_name, pl.name, tr_p.player_name), ' – ' ORDER BY tr_p.id)
        FROM public.team_roster tr_p
        LEFT JOIN public.players pl ON pl.id = tr_p.player_id
        LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_p.profile_id, pl.profile_id)
        WHERE tr_p.team_id = tr.team_id AND tr_p.is_active = true
          AND tr_p.player_id <> p_player_id
          AND (v_p.profile_id IS NULL OR COALESCE(tr_p.profile_id, pl.profile_id) IS DISTINCT FROM v_p.profile_id)
      ) AS partner_name,
      (
        SELECT string_agg(COALESCE(pr.display_name, pl.name, tr_o.player_name), ' – ' ORDER BY tr_o.id)
        FROM public.team_roster tr_o
        LEFT JOIN public.players pl ON pl.id = tr_o.player_id
        LEFT JOIN public.profiles pr ON pr.id = COALESCE(tr_o.profile_id, pl.profile_id)
        WHERE tr_o.team_id = (CASE WHEN tr.team_id = m.team1_id THEN m.team2_id ELSE m.team1_id END) AND tr_o.is_active = true
      ) AS opponent_names
    FROM public.matches m
    JOIN public.tournaments t ON t.id = m.tournament_id
    JOIN public.team_roster tr ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id) AND tr.is_active = true
    WHERE m.status::TEXT = 'completed'
      AND m.is_confirmed = true
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
      AND (tr.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND tr.profile_id = v_p.profile_id))
      AND (p_club_id IS NULL OR t.club_id = p_club_id)
      AND (v_season_filter IS NULL OR t.id = v_season_filter)
      AND (p_time_scope <> '3m' OR COALESCE(m.completed_at, m.created_at) >= (now() - interval '3 months'))
    ORDER BY COALESCE(m.completed_at, m.created_at) DESC, COALESCE(m.round, 0) DESC, COALESCE(m.match_index, 0) DESC, m.id DESC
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

GRANT EXECUTE ON FUNCTION public.get_player_personal_form_stats(UUID, UUID, TEXT) TO authenticated, anon;

-- 1D. Upgrade public.get_player_rare_card_status to count championships from v_player_tournament_podiums
CREATE OR REPLACE FUNCTION public.get_player_rare_card_status(
  p_player_id UUID,
  p_club_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_viewer UUID := auth.uid();
  v_profile_id UUID := NULL;
  v_primary_player_id UUID := NULL;
  v_player_ids UUID[] := ARRAY[]::UUID[];
  v_match_rec RECORD;
  v_curr_streak INT := 0;
  v_best_streak INT := 0;
  v_matches_count INT := 0;
  v_wins_count INT := 0;
  v_clutch_wins INT := 0;
  v_undefeated_rr_season BOOLEAN := false;
  v_morning_attendance INT := 0;
  v_total_attendance INT := 0;
  v_title_champions INT := 0;
  v_trophy_champions INT := 0;
  v_champions_count INT := 0;
  v_has_hall_of_fame BOOLEAN := false;
  v_has_back_to_back_title BOOLEAN := false;
  v_has_matches_100_title BOOLEAN := false;
  v_has_wins_100_title BOOLEAN := false;
  v_has_early_bird_title BOOLEAN := false;
  v_club_active_members INT := 0;
  v_newly_unlocked JSONB := '[]'::jsonb;
  v_cards_json JSONB := '[]'::jsonb;

  v_unlock_streak_5 BOOLEAN := false;
  v_unlock_streak_10 BOOLEAN := false;
  v_unlock_matches_100 BOOLEAN := false;
  v_unlock_wins_100 BOOLEAN := false;
  v_unlock_clutch_10 BOOLEAN := false;
  v_unlock_early_bird_10 BOOLEAN := false;
  v_unlock_mythic_immortal BOOLEAN := false;

  v_card RECORD;
BEGIN
  IF p_player_id IS NULL THEN
    RETURN jsonb_build_object(
      'profile_id', NULL,
      'stats', '{}'::jsonb,
      'cards', '[]'::jsonb,
      'newly_unlocked', '[]'::jsonb
    );
  END IF;

  -- Resolve profile_id & associated player_ids cleanly (accepts either profiles.id or players.id)
  SELECT p.id INTO v_profile_id
  FROM public.profiles p
  WHERE p.id = p_player_id;

  IF v_profile_id IS NULL THEN
    SELECT pl.profile_id, pl.id INTO v_profile_id, v_primary_player_id
    FROM public.players pl
    WHERE pl.id = p_player_id;
  END IF;

  IF v_primary_player_id IS NULL AND v_profile_id IS NOT NULL THEN
    SELECT pl.id INTO v_primary_player_id
    FROM public.players pl
    WHERE pl.profile_id = v_profile_id
    ORDER BY pl.created_at ASC
    LIMIT 1;
  END IF;

  SELECT COALESCE(array_agg(DISTINCT pl.id), ARRAY[]::UUID[])
  INTO v_player_ids
  FROM public.players pl
  WHERE pl.id = p_player_id
     OR (v_profile_id IS NOT NULL AND pl.profile_id = v_profile_id);

  -- 2A. Official confirmed non-walkover tournament matches (STRICTLY excludes water_matches/scar_matches)
  FOR v_match_rec IN
    SELECT *
    FROM (
      SELECT DISTINCT ON (m.id)
        m.id AS match_id,
        COALESCE(m.completed_at, m.created_at) AS played_at,
        COALESCE(m.round, 0) AS round_num,
        COALESCE(m.match_index, 0) AS match_idx,
        (m.winner_id = tr.team_id) AS is_win,
        deciding_set.team1_score,
        deciding_set.team2_score,
        (tr.team_id = m.team1_id) AS is_team1
      FROM public.matches m
      JOIN public.team_roster tr
        ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id)
       AND tr.is_active = true
      LEFT JOIN LATERAL (
        SELECT gs.team1_score, gs.team2_score
        FROM public.game_scores gs
        WHERE gs.match_id = m.id
        ORDER BY gs.game_number DESC, gs.created_at DESC
        LIMIT 1
      ) deciding_set ON true
      WHERE (
          (m.status::TEXT = 'completed' AND COALESCE(m.is_confirmed, false) = true)
          OR m.status::TEXT = 'confirmed'
        )
        AND COALESCE(m.walkover, false) = false
        AND m.winner_id IS NOT NULL
        AND (
          tr.player_id = ANY(v_player_ids)
          OR (v_profile_id IS NOT NULL AND tr.profile_id = v_profile_id)
        )
      ORDER BY m.id, (m.winner_id = tr.team_id) DESC
    ) deduped
    ORDER BY played_at ASC, round_num ASC, match_idx ASC, match_id ASC
  LOOP
    v_matches_count := v_matches_count + 1;
    IF v_match_rec.is_win THEN
      v_wins_count := v_wins_count + 1;
      v_curr_streak := v_curr_streak + 1;
      IF v_curr_streak > v_best_streak THEN
        v_best_streak := v_curr_streak;
      END IF;

      -- Clutch win: won deciding set by 1 or 2 points
      IF v_match_rec.team1_score IS NOT NULL AND v_match_rec.team2_score IS NOT NULL THEN
        IF v_match_rec.is_team1
           AND v_match_rec.team1_score > v_match_rec.team2_score
           AND (v_match_rec.team1_score - v_match_rec.team2_score) <= 2 THEN
          v_clutch_wins := v_clutch_wins + 1;
        ELSIF NOT v_match_rec.is_team1
           AND v_match_rec.team2_score > v_match_rec.team1_score
           AND (v_match_rec.team2_score - v_match_rec.team1_score) <= 2 THEN
          v_clutch_wins := v_clutch_wins + 1;
        END IF;
      END IF;
    ELSE
      v_curr_streak := 0;
    END IF;
  END LOOP;

  -- Undefeated completed Round Robin / tournament season (>= 4 matches, 100% win rate)
  SELECT EXISTS (
    SELECT 1
    FROM (
      SELECT
        c.id AS category_id,
        COUNT(DISTINCT m.id) AS total_cat_matches,
        COUNT(DISTINCT m.id) FILTER (WHERE m.winner_id = tr.team_id) AS won_cat_matches
      FROM public.matches m
      JOIN public.categories c ON c.id = m.category_id
      JOIN public.tournaments t ON t.id = m.tournament_id
      JOIN public.team_roster tr
        ON (tr.team_id = m.team1_id OR tr.team_id = m.team2_id)
       AND tr.is_active = true
      WHERE (
          (m.status::TEXT = 'completed' AND COALESCE(m.is_confirmed, false) = true)
          OR m.status::TEXT = 'confirmed'
        )
        AND COALESCE(m.walkover, false) = false
        AND m.winner_id IS NOT NULL
        AND c.format::TEXT IN ('round_robin', 'round_robin_knockout', 'team_round_robin')
        AND t.status::TEXT = 'completed'
        AND (
          tr.player_id = ANY(v_player_ids)
          OR (v_profile_id IS NOT NULL AND tr.profile_id = v_profile_id)
        )
      GROUP BY c.id
      HAVING COUNT(DISTINCT m.id) >= 4
         AND COUNT(DISTINCT m.id) = COUNT(DISTINCT m.id) FILTER (WHERE m.winner_id = tr.team_id)
    ) undefeated_seasons
  ) INTO v_undefeated_rr_season;

  -- 2B. Club activity morning attendance (< 08:00 Asia/Ho_Chi_Minh) & total attendance
  SELECT
    COUNT(DISTINCT aa.activity_id) FILTER (
      WHERE (ca.start_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::TIME < TIME '08:00:00'
    )::INT,
    COUNT(DISTINCT aa.activity_id)::INT
  INTO v_morning_attendance, v_total_attendance
  FROM public.activity_attendance aa
  JOIN public.club_activities ca ON ca.id = aa.activity_id
  WHERE aa.status IN ('checked_in', 'verified')
    AND (
      (v_profile_id IS NOT NULL AND aa.user_id = v_profile_id)
      OR aa.player_id = ANY(v_player_ids)
    );

  -- 2C. Championships from unified canonical Single Source of Truth (v_player_tournament_podiums)
  SELECT COUNT(DISTINCT vp.tournament_id)::INT
  INTO v_trophy_champions
  FROM public.v_player_tournament_podiums vp
  WHERE vp.rank = 1
    AND (
      vp.player_id = ANY(v_player_ids)
      OR (v_profile_id IS NOT NULL AND vp.user_id = v_profile_id)
    );

  SELECT
    COUNT(*) FILTER (WHERE td.key IN ('champion', 'champion_gold', 'back_to_back', 'hall_of_fame'))::INT,
    COALESCE(bool_or(td.key = 'hall_of_fame'), false),
    COALESCE(bool_or(td.key = 'back_to_back'), false),
    COALESCE(bool_or(td.key = 'matches_100'), false),
    COALESCE(bool_or(td.key = 'wins_100'), false),
    COALESCE(bool_or(td.key IN ('early_bird', 'early_bird_10')), false)
  INTO
    v_title_champions,
    v_has_hall_of_fame,
    v_has_back_to_back_title,
    v_has_matches_100_title,
    v_has_wins_100_title,
    v_has_early_bird_title
  FROM public.title_awards tia
  JOIN public.title_definitions td ON td.id = tia.title_definition_id
  WHERE tia.status = 'approved'
    AND (
      tia.player_id = ANY(v_player_ids)
      OR (v_profile_id IS NOT NULL AND tia.player_id = v_profile_id)
    );

  v_champions_count := GREATEST(v_trophy_champions, v_title_champions);

  -- 2D. Evaluate unlock booleans
  v_unlock_streak_5 := (v_best_streak >= 5 OR v_undefeated_rr_season);
  v_unlock_streak_10 := (v_best_streak >= 10 OR v_has_back_to_back_title OR v_undefeated_rr_season);
  v_unlock_matches_100 := (v_matches_count >= 100 OR v_has_matches_100_title);
  v_unlock_wins_100 := (v_wins_count >= 100 OR v_has_wins_100_title);
  v_unlock_clutch_10 := (v_clutch_wins >= 10);
  v_unlock_early_bird_10 := (v_morning_attendance >= 10 OR v_total_attendance >= 20 OR v_has_early_bird_title);
  v_unlock_mythic_immortal := (v_has_hall_of_fame OR v_champions_count >= 3);

  -- 2E. Persist newly earned unlocks into ledger
  IF v_profile_id IS NOT NULL THEN
    FOR v_card IN
      SELECT * FROM (VALUES
        ('streak_5', v_unlock_streak_5, jsonb_build_object('best_streak', v_best_streak, 'undefeated_season', v_undefeated_rr_season)),
        ('streak_10', v_unlock_streak_10, jsonb_build_object('best_streak', v_best_streak, 'back_to_back', v_has_back_to_back_title, 'undefeated_season', v_undefeated_rr_season)),
        ('matches_100', v_unlock_matches_100, jsonb_build_object('matches_count', v_matches_count)),
        ('wins_100', v_unlock_wins_100, jsonb_build_object('wins_count', v_wins_count)),
        ('clutch_10', v_unlock_clutch_10, jsonb_build_object('clutch_wins', v_clutch_wins)),
        ('early_bird_10', v_unlock_early_bird_10, jsonb_build_object('morning_attendance', v_morning_attendance, 'total_attendance', v_total_attendance)),
        ('mythic_immortal', v_unlock_mythic_immortal, jsonb_build_object('champions_count', v_champions_count, 'hall_of_fame', v_has_hall_of_fame))
      ) AS t(card_key, is_earned, snap)
      WHERE t.is_earned = true
    LOOP
      INSERT INTO public.player_rare_card_unlocks (profile_id, player_id, card_key, progress_snapshot)
      VALUES (v_profile_id, v_primary_player_id, v_card.card_key, v_card.snap)
      ON CONFLICT (profile_id, card_key) DO NOTHING;
    END LOOP;
  END IF;

  -- Active club member count for anonymous rarity percentage
  IF p_club_id IS NOT NULL THEN
    SELECT COUNT(*)::INT
    INTO v_club_active_members
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.status = 'active';
  END IF;

  -- 2F. Build normalized cards array + uncelebrated list
  WITH card_defs AS (
    SELECT * FROM (VALUES
      (
        1,
        'streak_5',
        v_unlock_streak_5,
        GREATEST(v_best_streak, CASE WHEN v_unlock_streak_5 THEN 5 ELSE 0 END),
        5,
        CASE
          WHEN v_undefeated_rr_season THEN 'Bất bại trọn vẹn mùa giải chính thức'
          ELSE format('Thắng %s/5 trận liên tiếp tại giải đấu', LEAST(v_best_streak, 5))
        END
      ),
      (
        2,
        'streak_10',
        v_unlock_streak_10,
        GREATEST(v_best_streak, CASE WHEN v_unlock_streak_10 THEN 10 ELSE 0 END),
        10,
        CASE
          WHEN v_has_back_to_back_title THEN 'Đạt danh hiệu Đương kim Vô địch liên tiếp'
          WHEN v_undefeated_rr_season THEN 'Đạt thành tích toàn thắng mùa giải chính thức'
          ELSE format('Thắng %s/10 trận liên tiếp tại giải đấu', LEAST(v_best_streak, 10))
        END
      ),
      (
        3,
        'matches_100',
        v_unlock_matches_100,
        GREATEST(v_matches_count, CASE WHEN v_unlock_matches_100 THEN 100 ELSE 0 END),
        100,
        format('Hoàn thành %s/100 trận giải đấu chính thức', LEAST(v_matches_count, 100))
      ),
      (
        4,
        'wins_100',
        v_unlock_wins_100,
        GREATEST(v_wins_count, CASE WHEN v_unlock_wins_100 THEN 100 ELSE 0 END),
        100,
        format('Giành %s/100 trận thắng chính thức', LEAST(v_wins_count, 100))
      ),
      (
        5,
        'clutch_10',
        v_unlock_clutch_10,
        GREATEST(v_clutch_wins, CASE WHEN v_unlock_clutch_10 THEN 10 ELSE 0 END),
        10,
        format('Thắng %s/10 trận sát nút (chênh ≤ 2 điểm)', LEAST(v_clutch_wins, 10))
      ),
      (
        6,
        'early_bird_10',
        v_unlock_early_bird_10,
        GREATEST(v_morning_attendance, CASE WHEN v_unlock_early_bird_10 THEN 10 ELSE 0 END),
        10,
        format('Điểm danh %s/10 buổi sáng trước 08:00 (%s/20 tổng buổi)', LEAST(v_morning_attendance, 10), LEAST(v_total_attendance, 20))
      ),
      (
        7,
        'mythic_immortal',
        v_unlock_mythic_immortal,
        GREATEST(v_champions_count, CASE WHEN v_unlock_mythic_immortal THEN 3 ELSE 0 END),
        3,
        CASE
          WHEN v_has_hall_of_fame THEN 'Đã ghi danh Ngôi đền Huyền thoại CLB'
          ELSE format('Đạt %s/3 chức vô địch giải đấu', LEAST(v_champions_count, 3))
        END
      )
    ) AS d(sort_idx, card_key, is_unlocked, current_value, target_value, progress_label)
  ),
  enriched AS (
    SELECT
      cd.sort_idx,
      cd.card_key,
      (cd.is_unlocked OR prcu.unlocked_at IS NOT NULL) AS unlocked_flag,
      LEAST(cd.current_value, cd.target_value) AS clamped_current,
      cd.current_value,
      cd.target_value,
      LEAST(
        100,
        ROUND((LEAST(cd.current_value, cd.target_value)::NUMERIC / GREATEST(cd.target_value, 1)) * 100)
      )::INT AS progress_pct,
      cd.progress_label,
      prcu.unlocked_at,
      prcu.celebrated_at,
      CASE
        WHEN p_club_id IS NULL OR v_club_active_members <= 0 THEN NULL
        ELSE ROUND(
          (
            (
              SELECT COUNT(DISTINCT cm.user_id)::NUMERIC
              FROM public.club_members cm
              JOIN public.player_rare_card_unlocks u ON u.profile_id = cm.user_id
              WHERE cm.club_id = p_club_id
                AND cm.status = 'active'
                AND u.card_key = cd.card_key
            ) * 100.0
          ) / GREATEST(v_club_active_members, 1),
          1
        )
      END AS club_rarity_pct
    FROM card_defs cd
    LEFT JOIN public.player_rare_card_unlocks prcu
      ON prcu.profile_id = v_profile_id
     AND prcu.card_key = cd.card_key
  )
  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'card_key', e.card_key,
          'unlocked', e.unlocked_flag,
          'is_unlocked', e.unlocked_flag,
          'current_value', e.clamped_current,
          'current', e.current_value,
          'target_value', e.target_value,
          'target', e.target_value,
          'progress_pct', CASE WHEN e.unlocked_flag THEN 100 ELSE e.progress_pct END,
          'progress_label', e.progress_label,
          'unlocked_at', e.unlocked_at,
          'celebrated_at', e.celebrated_at,
          'club_rarity_pct', e.club_rarity_pct,
          'newly_unlocked', (
            e.unlocked_flag
            AND e.unlocked_at IS NOT NULL
            AND e.celebrated_at IS NULL
            AND v_profile_id = v_viewer
          )
        )
        ORDER BY e.sort_idx
      ),
      '[]'::jsonb
    ),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'card_key', e.card_key,
          'unlocked_at', e.unlocked_at,
          'club_rarity_pct', e.club_rarity_pct,
          'progress_label', e.progress_label
        )
        ORDER BY e.sort_idx
      ) FILTER (
        WHERE e.unlocked_flag
          AND e.unlocked_at IS NOT NULL
          AND e.celebrated_at IS NULL
          AND v_profile_id = v_viewer
      ),
      '[]'::jsonb
    )
  INTO v_cards_json, v_newly_unlocked
  FROM enriched e;

  RETURN jsonb_build_object(
    'profile_id', v_profile_id,
    'stats', jsonb_build_object(
      'best_streak', v_best_streak,
      'matches_count', v_matches_count,
      'wins_count', v_wins_count,
      'clutch_wins', v_clutch_wins,
      'morning_attendance', v_morning_attendance,
      'total_attendance', v_total_attendance,
      'champions_count', v_champions_count,
      'undefeated_season', v_undefeated_rr_season
    ),
    'cards', v_cards_json,
    'newly_unlocked', v_newly_unlocked
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_player_rare_card_status(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_player_rare_card_status(UUID, UUID) TO authenticated;

-- 1E. Trigger on standings_snapshots + Idempotent Backfill + Audit Log
CREATE OR REPLACE FUNCTION public.trg_fn_sync_trophy_awards_from_standings_snapshot()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour       RECORD;
  v_row        JSONB;
  v_rank       SMALLINT;
  v_team_id    UUID;
  v_pid        UUID;
  v_tier_key   TEXT;
  v_asset_key  TEXT;
  v_awarded_at TIMESTAMPTZ;
BEGIN
  IF NEW.standings_rows IS NULL OR jsonb_typeof(NEW.standings_rows) <> 'array' THEN
    RETURN NEW;
  END IF;

  SELECT id, club_id, status, tier_key, start_date, created_at, created_by
  INTO v_tour
  FROM public.tournaments
  WHERE id = NEW.tournament_id;

  IF NOT FOUND OR v_tour.status <> 'completed' THEN
    RETURN NEW;
  END IF;

  v_tier_key := COALESCE(NULLIF(trim(v_tour.tier_key), ''), 'L2');
  v_awarded_at := COALESCE(
    NEW.finalized_at,
    NEW.created_at,
    CASE WHEN v_tour.start_date IS NOT NULL THEN (v_tour.start_date::text || 'T11:00:00+00:00')::timestamptz ELSE NULL END,
    v_tour.created_at,
    now()
  );

  FOR v_row IN SELECT value FROM jsonb_array_elements(NEW.standings_rows)
  LOOP
    IF COALESCE(v_row->>'rank', '') ~ '^[123]$'
       AND COALESCE(v_row->>'team_id', '') ~* '^[0-9a-f-]{36}$' THEN
      v_rank := (v_row->>'rank')::SMALLINT;
      v_team_id := (v_row->>'team_id')::UUID;
      v_asset_key := CASE
        WHEN v_rank = 1 AND v_tier_key = 'L3' THEN 'cup_interclub_gold'
        WHEN v_rank = 1 THEN 'cup_club_gold'
        WHEN v_rank = 2 THEN 'cup_club_silver'
        ELSE 'cup_club_bronze'
      END;

      FOR v_pid IN
        SELECT DISTINCT tr.player_id
        FROM public.team_roster tr
        JOIN public.players pl ON pl.id = tr.player_id
        WHERE tr.team_id = v_team_id
          AND tr.is_active = true
          AND tr.player_id IS NOT NULL
      LOOP
        IF NOT EXISTS (
          SELECT 1
          FROM public.trophy_awards ta
          WHERE ta.tournament_id = NEW.tournament_id
            AND ta.player_id = v_pid
            AND ta.placement = v_rank
            AND ta.status = 'granted'
        ) THEN
          INSERT INTO public.trophy_awards (
            tournament_id, club_id, player_id, tier_key, placement, asset_key,
            visibility, status, idempotency_key, awarded_by, awarded_at
          )
          VALUES (
            NEW.tournament_id,
            v_tour.club_id,
            v_pid,
            v_tier_key,
            v_rank,
            v_asset_key,
            'inherit',
            'granted',
            format('trophy-award:%s:%s:%s', NEW.tournament_id, v_pid, v_rank),
            v_tour.created_by,
            v_awarded_at
          )
          ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_trophy_awards_from_standings_snapshot ON public.standings_snapshots;
CREATE TRIGGER trg_sync_trophy_awards_from_standings_snapshot
  AFTER INSERT ON public.standings_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_sync_trophy_awards_from_standings_snapshot();

DO $$
DECLARE
  v_res JSONB;
BEGIN
  v_res := public._sync_missing_trophy_awards_from_club_trophies(NULL, true);

  INSERT INTO public.audit_logs (club_id, action, entity_type, entity_id, details)
  VALUES (
    'ba1cde19-5112-40bb-ac65-c9d1338f069e'::uuid,
    'complete_podium_ssot_and_filters',
    'club',
    'ba1cde19-5112-40bb-ac65-c9d1338f069e'::uuid,
    COALESCE(v_res, '{}'::jsonb)
  );
END $$;

NOTIFY pgrst, 'reload schema';
