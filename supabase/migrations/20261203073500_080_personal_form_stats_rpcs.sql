-- ============================================================================
-- Migration 080: Personal Form Stats RPCs (Giải đấu + Kèo Nước + H2H)
-- - 100% Server-side aggregation (zero client math)
-- - ZERO LEAK: Never reads or returns hidden_mmr, reliability, delta, dupr, phone, email
-- - Respects multi-club membership & opt-in public privacy (access_state)
-- ============================================================================

-- 1. Helper: check if viewer can access target player's stats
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

  -- Own profile
  IF p_viewer_id IS NOT NULL AND v_target_profile_id = p_viewer_id THEN
    RETURN true;
  END IF;

  -- Shared active club (via target profile_id or ghost player's club_id)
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

  -- Opt-in public profile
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

-- 2. Main RPC: get_player_personal_form_stats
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

  -- Podium counts from trophy_awards
  SELECT
    COUNT(DISTINCT tournament_id) FILTER (WHERE placement IN (1,2,3))::INT,
    COUNT(*) FILTER (WHERE placement = 1)::INT,
    COUNT(*) FILTER (WHERE placement = 2)::INT,
    COUNT(*) FILTER (WHERE placement = 3)::INT
  INTO v_podium_seasons, v_gold, v_silver, v_bronze
  FROM public.trophy_awards ta
  WHERE ta.status = 'granted'
    AND (ta.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND ta.player_id IN (SELECT id FROM public.players WHERE profile_id = v_p.profile_id)))
    AND (p_club_id IS NULL OR ta.club_id = p_club_id)
    AND (v_season_filter IS NULL OR ta.tournament_id = v_season_filter);

  -- Season bars (chronological ascending)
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
        SELECT MIN(ta.placement)
        FROM public.trophy_awards ta
        WHERE ta.tournament_id = t.id AND ta.status = 'granted'
          AND (ta.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND ta.player_id IN (SELECT id FROM public.players WHERE profile_id = v_p.profile_id)))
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

-- 3. Water Match Form Stats RPC
CREATE OR REPLACE FUNCTION public.get_player_water_form_stats(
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
  v_won INT := 0;
  v_lost INT := 0;
  v_drinks_won INT := 0;
  v_drinks_sponsored INT := 0;
  v_pending_treats INT := 0;
  v_refereed INT := 0;
  v_chains JSONB := '[]'::jsonb;
BEGIN
  SELECT id, profile_id INTO v_p FROM public.players WHERE id = p_player_id;
  IF NOT FOUND OR NOT public._can_view_player_form_stats(v_viewer, p_player_id) THEN
    RETURN jsonb_build_object('access_state', 'private_outside_club');
  END IF;

  WITH wm_scoped AS (
    SELECT
      wm.id,
      COALESCE(wm.parent_match_id, wm.id) AS chain_id,
      wm.played_at,
      wm.sets,
      wm.winner_side,
      wm.treat_status,
      COALESCE(
        NULLIF(regexp_replace(COALESCE(wm.drink_rule->>'cups', wm.drink_rule->>'quantity', '1'), '[^0-9]', '', 'g'), '')::INT,
        1
      ) AS cups,
      wmp.role,
      (
        (wmp.role = 'team_a' AND wm.winner_side = 'team_a')
        OR (wmp.role = 'team_b' AND wm.winner_side = 'team_b')
      ) AS is_win,
      (
        (wmp.role = 'team_a' AND wm.winner_side = 'team_b')
        OR (wmp.role = 'team_b' AND wm.winner_side = 'team_a')
      ) AS is_loss
    FROM public.water_matches wm
    JOIN public.water_match_participants wmp ON wmp.water_match_id = wm.id
    LEFT JOIN public.players pl ON pl.id = wmp.player_id
    WHERE wm.status = 'completed'
      AND wm.deleted_at IS NULL
      AND (wmp.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND pl.profile_id = v_p.profile_id))
      AND (p_club_id IS NULL OR wm.club_id = p_club_id)
      AND (p_time_scope <> '3m' OR wm.played_at >= (now() - interval '3 months'))
  )
  SELECT
    COUNT(*) FILTER (WHERE role IN ('team_a','team_b') AND is_win)::INT,
    COUNT(*) FILTER (WHERE role IN ('team_a','team_b') AND is_loss)::INT,
    COALESCE(SUM(cups) FILTER (WHERE role IN ('team_a','team_b') AND is_win), 0)::INT,
    COALESCE(SUM(cups) FILTER (WHERE role IN ('team_a','team_b') AND is_loss AND wm_scoped.treat_status IN ('settled','paid','completed')), 0)::INT,
    COUNT(*) FILTER (WHERE role IN ('team_a','team_b') AND is_loss AND wm_scoped.treat_status = 'pending')::INT,
    COUNT(*) FILTER (WHERE role = 'referee')::INT
  INTO v_won, v_lost, v_drinks_won, v_drinks_sponsored, v_pending_treats, v_refereed
  FROM wm_scoped;

  WITH chain_agg AS (
    SELECT
      COALESCE(wm.parent_match_id, wm.id) AS chain_id,
      MAX(wm.played_at) AS played_at,
      COUNT(*)::INT AS games_count,
      SUM(COALESCE(
        NULLIF(regexp_replace(COALESCE(wm.drink_rule->>'cups', wm.drink_rule->>'quantity', '1'), '[^0-9]', '', 'g'), '')::INT,
        1
      ))::INT AS total_cups,
      MAX(wm.treat_status) AS treat_status,
      bool_or(wmp.role IN ('team_a','team_b') AND (
        (wmp.role = 'team_a' AND wm.winner_side = 'team_a') OR (wmp.role = 'team_b' AND wm.winner_side = 'team_b')
      )) AS has_win,
      MAX(wmp.role) AS my_role,
      (
        SELECT string_agg(pl_r.name, ', ')
        FROM public.water_match_participants wmp_r
        JOIN public.players pl_r ON pl_r.id = wmp_r.player_id
        WHERE wmp_r.water_match_id = MAX(wm.id::text)::uuid AND wmp_r.role = 'referee'
      ) AS referee_name
    FROM public.water_matches wm
    JOIN public.water_match_participants wmp ON wmp.water_match_id = wm.id
    LEFT JOIN public.players pl ON pl.id = wmp.player_id
    WHERE wm.status = 'completed'
      AND wm.deleted_at IS NULL
      AND (wmp.player_id = p_player_id OR (v_p.profile_id IS NOT NULL AND pl.profile_id = v_p.profile_id))
      AND (p_club_id IS NULL OR wm.club_id = p_club_id)
      AND (p_time_scope <> '3m' OR wm.played_at >= (now() - interval '3 months'))
    GROUP BY COALESCE(wm.parent_match_id, wm.id)
    ORDER BY MAX(wm.played_at) DESC
    LIMIT 5
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'chain_id', ca.chain_id,
    'played_at', ca.played_at,
    'games_count', ca.games_count,
    'total_cups', ca.total_cups,
    'my_role', ca.my_role,
    'has_win', ca.has_win,
    'referee_name', ca.referee_name,
    'treat_status_label', CASE
      WHEN ca.treat_status IN ('settled','paid','completed') THEN 'Đã mời nước'
      ELSE 'Đang chờ mời'
    END
  )), '[]'::jsonb)
  INTO v_chains
  FROM chain_agg ca;

  RETURN jsonb_build_object(
    'access_state', 'allowed',
    'matches_won', v_won,
    'matches_lost', v_lost,
    'win_rate_pct', CASE WHEN (v_won + v_lost) > 0 THEN ROUND(v_won::numeric / (v_won + v_lost) * 100, 1) ELSE 0 END,
    'drinks_won_count', v_drinks_won,
    'drinks_sponsored_count', v_drinks_sponsored,
    'pending_treat_count', v_pending_treats,
    'refereed_matches_count', v_refereed,
    'recent_chains', v_chains
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_player_water_form_stats(UUID, UUID, TEXT) TO authenticated, anon;

-- 4. Viewer H2H & Partnership comparison (supports mode = 'tournament' | 'water')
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
    SELECT
      COUNT(*) FILTER (WHERE tr_v.team_id <> tr_t.team_id AND m.winner_id = tr_v.team_id)::INT,
      COUNT(*) FILTER (WHERE tr_v.team_id <> tr_t.team_id AND m.winner_id = tr_t.team_id)::INT,
      COUNT(*) FILTER (WHERE tr_v.team_id = tr_t.team_id AND m.winner_id = tr_v.team_id)::INT,
      COUNT(*) FILTER (WHERE tr_v.team_id = tr_t.team_id AND m.winner_id <> tr_v.team_id)::INT
    INTO v_h2h_wins, v_h2h_losses, v_partner_wins, v_partner_losses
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
      AND COALESCE(tr_t.profile_id, pt.profile_id) = p_target_user_id;
  END IF;

  RETURN jsonb_build_object(
    'h2h_wins', v_h2h_wins,
    'h2h_losses', v_h2h_losses,
    'partner_wins', v_partner_wins,
    'partner_losses', v_partner_losses
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_viewer_h2h_with_player(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
