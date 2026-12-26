-- ============================================================================
-- Migration 202: PickGo Wrapped 2026 (Annual Player Recap RPC)
-- Additive-only | SECURITY DEFINER STABLE | Zero hidden_mmr | Zero PII
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_my_pickgo_wrapped(p_year INTEGER DEFAULT 2026)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_start_ts TIMESTAMPTZ;
  v_end_ts TIMESTAMPTZ;
  v_start_date DATE;
  v_end_date DATE;
  v_player_ids UUID[];
  v_display_name TEXT;
  v_avatar_url TEXT;
  v_featured_title_award_id UUID;
  v_featured_title_name TEXT;
  v_primary_club_name TEXT;
  v_skill_tier_code TEXT;
  v_skill_tier_name TEXT;

  v_matches_played INTEGER := 0;
  v_matches_won INTEGER := 0;
  v_win_rate NUMERIC := 0;
  v_longest_streak INTEGER := 0;
  v_points_for INTEGER := 0;
  v_points_against INTEGER := 0;
  v_tournaments_played INTEGER := 0;

  v_most_active_month INTEGER := NULL;
  v_most_active_month_matches INTEGER := 0;
  v_most_active_weekday INTEGER := NULL;
  v_most_active_slot TEXT := NULL;

  v_podium_gold INTEGER := 0;
  v_podium_silver INTEGER := 0;
  v_podium_bronze INTEGER := 0;
  v_top_tournament_name TEXT := NULL;
  v_titles_count INTEGER := 0;

  v_social_sessions_count INTEGER := 0;
  v_social_games_played INTEGER := 0;

  v_water_matches_played INTEGER := 0;
  v_water_matches_won INTEGER := 0;
  v_water_drinks_earned INTEGER := 0;

  v_top_partner JSONB := NULL;
  v_top_rival JSONB := NULL;

  v_tagged_photos_count INTEGER := 0;
  v_photo_likes_received INTEGER := 0;
  v_hero_photo_url TEXT := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_year IS NULL OR p_year < 2024 OR p_year > 2030 THEN
    RAISE EXCEPTION 'INVALID_YEAR' USING ERRCODE = '22023';
  END IF;

  v_start_ts := make_timestamptz(p_year, 1, 1, 0, 0, 0, 'Asia/Ho_Chi_Minh');
  v_end_ts := make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'Asia/Ho_Chi_Minh');
  v_start_date := make_date(p_year, 1, 1);
  v_end_date := make_date(p_year + 1, 1, 1);

  -- Profile basic public fields (Zero PII: no phone/email)
  SELECT
    COALESCE(NULLIF(trim(p.display_name), ''), NULLIF(trim(p.name), ''), 'VĐV PickGo'),
    p.avatar_url,
    p.featured_title_award_id
  INTO v_display_name, v_avatar_url, v_featured_title_award_id
  FROM public.profiles p
  WHERE p.id = v_uid;

  v_display_name := COALESCE(v_display_name, 'VĐV PickGo');

  -- Primary active club
  SELECT c.name
  INTO v_primary_club_name
  FROM public.club_members cm
  JOIN public.clubs c ON c.id = cm.club_id
  WHERE cm.user_id = v_uid
    AND cm.status = 'active'
    AND c.deleted_at IS NULL
  ORDER BY cm.joined_at ASC
  LIMIT 1;

  -- Player IDs linked to this user
  SELECT COALESCE(array_agg(pl.id), '{}'::uuid[])
  INTO v_player_ids
  FROM public.players pl
  WHERE pl.profile_id = v_uid;

  -- Authoritative skill tier badge (highest tier_order)
  SELECT sb.tier_code, sb.tier_name
  INTO v_skill_tier_code, v_skill_tier_name
  FROM public.player_skill_badges sb
  WHERE sb.profile_id = v_uid
     OR (cardinality(v_player_ids) > 0 AND sb.player_id = ANY(v_player_ids))
  ORDER BY sb.tier_order DESC NULLS LAST, sb.updated_at DESC NULLS LAST
  LIMIT 1;

  -- Featured title name (if approved)
  IF v_featured_title_award_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(trim(ta.custom_label), ''), td.name)
    INTO v_featured_title_name
    FROM public.title_awards ta
    LEFT JOIN public.title_definitions td ON td.id = ta.title_definition_id
    WHERE ta.id = v_featured_title_award_id
      AND ta.status = 'approved'
    LIMIT 1;
  END IF;

  -- Official matches (deduped, UNION ALL on team1_id / team2_id, plus team_sub_matches)
  IF cardinality(v_player_ids) > 0 THEN
    WITH team_ids AS (
      SELECT DISTINCT tr.team_id, tr.player_id
      FROM public.team_roster tr
      WHERE tr.player_id = ANY(v_player_ids)
        AND tr.is_active = true
    ),
    parent_team1 AS (
      SELECT
        m.id AS match_id,
        m.tournament_id,
        COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) AS played_at,
        (m.winner_id IS NOT NULL AND m.winner_id = m.team1_id) AS is_win,
        COALESCE((SELECT sum(gs.team1_score) FROM public.game_scores gs WHERE gs.match_id = m.id), 0)::int AS pts_for,
        COALESCE((SELECT sum(gs.team2_score) FROM public.game_scores gs WHERE gs.match_id = m.id), 0)::int AS pts_against
      FROM public.matches m
      JOIN team_ids ti ON ti.team_id = m.team1_id
      WHERE m.status::text IN ('completed', 'walkover')
        AND m.is_confirmed = true
        AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) >= v_start_ts
        AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) < v_end_ts
        AND NOT EXISTS (
          SELECT 1 FROM public.team_sub_matches sm
          WHERE sm.parent_match_id = m.id
            AND sm.status IN ('confirmed', 'completed', 'walkover')
        )
    ),
    parent_team2 AS (
      SELECT
        m.id AS match_id,
        m.tournament_id,
        COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) AS played_at,
        (m.winner_id IS NOT NULL AND m.winner_id = m.team2_id) AS is_win,
        COALESCE((SELECT sum(gs.team2_score) FROM public.game_scores gs WHERE gs.match_id = m.id), 0)::int AS pts_for,
        COALESCE((SELECT sum(gs.team1_score) FROM public.game_scores gs WHERE gs.match_id = m.id), 0)::int AS pts_against
      FROM public.matches m
      JOIN team_ids ti ON ti.team_id = m.team2_id
      WHERE m.status::text IN ('completed', 'walkover')
        AND m.is_confirmed = true
        AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) >= v_start_ts
        AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) < v_end_ts
        AND NOT EXISTS (
          SELECT 1 FROM public.team_sub_matches sm
          WHERE sm.parent_match_id = m.id
            AND sm.status IN ('confirmed', 'completed', 'walkover')
        )
    ),
    array_side_a AS (
      SELECT
        m.id AS match_id,
        m.tournament_id,
        COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) AS played_at,
        (m.winner_id IS NOT NULL AND m.winner_id = m.team1_id) AS is_win,
        COALESCE((SELECT sum(gs.team1_score) FROM public.game_scores gs WHERE gs.match_id = m.id), 0)::int AS pts_for,
        COALESCE((SELECT sum(gs.team2_score) FROM public.game_scores gs WHERE gs.match_id = m.id), 0)::int AS pts_against
      FROM public.matches m
      WHERE m.team_a_player_ids && v_player_ids
        AND m.status::text IN ('completed', 'walkover')
        AND m.is_confirmed = true
        AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) >= v_start_ts
        AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) < v_end_ts
        AND NOT EXISTS (
          SELECT 1 FROM public.team_sub_matches sm
          WHERE sm.parent_match_id = m.id
            AND sm.status IN ('confirmed', 'completed', 'walkover')
        )
    ),
    array_side_b AS (
      SELECT
        m.id AS match_id,
        m.tournament_id,
        COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) AS played_at,
        (m.winner_id IS NOT NULL AND m.winner_id = m.team2_id) AS is_win,
        COALESCE((SELECT sum(gs.team2_score) FROM public.game_scores gs WHERE gs.match_id = m.id), 0)::int AS pts_for,
        COALESCE((SELECT sum(gs.team1_score) FROM public.game_scores gs WHERE gs.match_id = m.id), 0)::int AS pts_against
      FROM public.matches m
      WHERE m.team_b_player_ids && v_player_ids
        AND m.status::text IN ('completed', 'walkover')
        AND m.is_confirmed = true
        AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) >= v_start_ts
        AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) < v_end_ts
        AND NOT EXISTS (
          SELECT 1 FROM public.team_sub_matches sm
          WHERE sm.parent_match_id = m.id
            AND sm.status IN ('confirmed', 'completed', 'walkover')
        )
    ),
    sub_side_a AS (
      SELECT
        sm.id AS match_id,
        sm.tournament_id,
        COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) AS played_at,
        (sm.winner_side = 'a') AS is_win,
        COALESCE(sm.score_a, 0)::int AS pts_for,
        COALESCE(sm.score_b, 0)::int AS pts_against
      FROM public.team_sub_matches sm
      WHERE sm.team_a_player_ids && v_player_ids
        AND sm.status IN ('confirmed', 'completed', 'walkover')
        AND sm.winner_side IN ('a', 'b')
        AND COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) >= v_start_ts
        AND COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) < v_end_ts
    ),
    sub_side_b AS (
      SELECT
        sm.id AS match_id,
        sm.tournament_id,
        COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) AS played_at,
        (sm.winner_side = 'b') AS is_win,
        COALESCE(sm.score_b, 0)::int AS pts_for,
        COALESCE(sm.score_a, 0)::int AS pts_against
      FROM public.team_sub_matches sm
      WHERE sm.team_b_player_ids && v_player_ids
        AND sm.status IN ('confirmed', 'completed', 'walkover')
        AND sm.winner_side IN ('a', 'b')
        AND COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) >= v_start_ts
        AND COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) < v_end_ts
    ),
    dedup AS (
      SELECT DISTINCT ON (match_id)
        match_id, tournament_id, played_at, is_win, pts_for, pts_against
      FROM (
        SELECT * FROM parent_team1
        UNION ALL SELECT * FROM parent_team2
        UNION ALL SELECT * FROM array_side_a
        UNION ALL SELECT * FROM array_side_b
        UNION ALL SELECT * FROM sub_side_a
        UNION ALL SELECT * FROM sub_side_b
      ) u
      ORDER BY match_id, played_at DESC
    ),
    streaks AS (
      SELECT
        is_win,
        row_number() OVER (ORDER BY played_at, match_id)
          - row_number() OVER (PARTITION BY is_win ORDER BY played_at, match_id) AS grp
      FROM dedup
    ),
    win_runs AS (
      SELECT count(*)::int AS run_len
      FROM streaks
      WHERE is_win = true
      GROUP BY grp
    )
    SELECT
      COALESCE((SELECT count(*)::int FROM dedup), 0),
      COALESCE((SELECT count(*)::int FROM dedup WHERE is_win), 0),
      COALESCE((SELECT sum(pts_for)::int FROM dedup), 0),
      COALESCE((SELECT sum(pts_against)::int FROM dedup), 0),
      COALESCE((SELECT count(DISTINCT tournament_id)::int FROM dedup), 0),
      COALESCE((SELECT max(run_len)::int FROM win_runs), 0)
    INTO
      v_matches_played,
      v_matches_won,
      v_points_for,
      v_points_against,
      v_tournaments_played,
      v_longest_streak;

    IF v_matches_played > 0 THEN
      v_win_rate := round((v_matches_won::numeric / v_matches_played::numeric) * 100, 1);
    END IF;

    -- Podiums bounded to p_year
    SELECT
      COALESCE(count(*) FILTER (WHERE vp.rank = 1), 0)::int,
      COALESCE(count(*) FILTER (WHERE vp.rank = 2), 0)::int,
      COALESCE(count(*) FILTER (WHERE vp.rank = 3), 0)::int,
      (
        SELECT vp2.tournament_name
        FROM public.v_player_tournament_podiums vp2
        WHERE vp2.player_id = ANY(v_player_ids)
          AND COALESCE(vp2.season_date, vp2.awarded_at) >= v_start_ts
          AND COALESCE(vp2.season_date, vp2.awarded_at) < v_end_ts
        ORDER BY vp2.rank ASC, vp2.awarded_at DESC
        LIMIT 1
      )
    INTO v_podium_gold, v_podium_silver, v_podium_bronze, v_top_tournament_name
    FROM public.v_player_tournament_podiums vp
    WHERE vp.player_id = ANY(v_player_ids)
      AND COALESCE(vp.season_date, vp.awarded_at) >= v_start_ts
      AND COALESCE(vp.season_date, vp.awarded_at) < v_end_ts;

    -- Titles count in year
    SELECT
      (
        SELECT count(*)::int
        FROM public.title_awards ta
        WHERE ta.player_id = ANY(v_player_ids)
          AND ta.status = 'approved'
          AND ta.awarded_at >= v_start_ts
          AND ta.awarded_at < v_end_ts
      )
      + (
        SELECT count(*)::int
        FROM public.club_award_grants cag
        WHERE cag.player_id = ANY(v_player_ids)
          AND cag.grant_status IN ('granted', 'active', 'approved')
          AND cag.granted_at >= v_start_ts
          AND cag.granted_at < v_end_ts
      )
    INTO v_titles_count;

    -- Water matches bounded to p_year
    SELECT
      COALESCE(count(*) FILTER (WHERE wmp.role IN ('team_a', 'team_b')), 0)::int,
      COALESCE(count(*) FILTER (
        WHERE (wmp.role = 'team_a' AND wm.winner_side = 'a')
           OR (wmp.role = 'team_b' AND wm.winner_side = 'b')
      ), 0)::int,
      COALESCE(count(*) FILTER (
        WHERE (wmp.role = 'team_a' AND wm.winner_side = 'a')
           OR (wmp.role = 'team_b' AND wm.winner_side = 'b')
           OR (
             wmp.role = 'referee'
             AND COALESCE(wm.drink_rule->'loser_pays_for', '[]'::jsonb) ? 'referee'
           )
      ), 0)::int
    INTO v_water_matches_played, v_water_matches_won, v_water_drinks_earned
    FROM public.water_match_participants wmp
    JOIN public.water_matches wm ON wm.id = wmp.water_match_id
    WHERE wmp.player_id = ANY(v_player_ids)
      AND wm.deleted_at IS NULL
      AND wm.status = 'completed'
      AND COALESCE(wm.played_at, wm.created_at) >= v_start_ts
      AND COALESCE(wm.played_at, wm.created_at) < v_end_ts;

    -- Top partner (prioritize active in p_year)
    SELECT jsonb_build_object(
      'name', COALESCE(pp.name, 'Đồng đội'),
      'matches', ps.matches_together,
      'wins', ps.wins_together,
      'win_rate', CASE WHEN ps.matches_together > 0 THEN round(ps.wins_together::numeric / ps.matches_together::numeric * 100, 0) ELSE 0 END
    )
    INTO v_top_partner
    FROM public.partnership_stats ps
    JOIN public.players pp
      ON pp.id = CASE WHEN ps.player_a_id = ANY(v_player_ids) THEN ps.player_b_id ELSE ps.player_a_id END
    WHERE (ps.player_a_id = ANY(v_player_ids) OR ps.player_b_id = ANY(v_player_ids))
      AND (ps.last_match_at IS NULL OR (ps.last_match_at >= v_start_ts AND ps.last_match_at < v_end_ts))
    ORDER BY ps.matches_together DESC, ps.wins_together DESC
    LIMIT 1;

    -- Top rival (prioritize active in p_year)
    SELECT jsonb_build_object(
      'name', COALESCE(rp.name, 'Đối thủ'),
      'matches', rs.matches_played,
      'my_wins', CASE WHEN rs.player_a_id = ANY(v_player_ids) THEN rs.wins_a ELSE rs.wins_b END,
      'rival_wins', CASE WHEN rs.player_a_id = ANY(v_player_ids) THEN rs.wins_b ELSE rs.wins_a END
    )
    INTO v_top_rival
    FROM public.rivalry_pair_stats rs
    JOIN public.players rp
      ON rp.id = CASE WHEN rs.player_a_id = ANY(v_player_ids) THEN rs.player_b_id ELSE rs.player_a_id END
    WHERE (rs.player_a_id = ANY(v_player_ids) OR rs.player_b_id = ANY(v_player_ids))
      AND (rs.last_match_at IS NULL OR (rs.last_match_at >= v_start_ts AND rs.last_match_at < v_end_ts))
    ORDER BY rs.matches_played DESC
    LIMIT 1;
  END IF;

  -- Social sessions bounded to p_year
  SELECT
    COALESCE(count(DISTINCT se.session_id), 0)::int,
    COALESCE(sum(COALESCE(se.games_played, 0)), 0)::int
  INTO v_social_sessions_count, v_social_games_played
  FROM public.social_session_entries se
  JOIN public.social_sessions ss ON ss.id = se.session_id
  WHERE (
      se.user_id = v_uid
      OR (cardinality(v_player_ids) > 0 AND se.player_id = ANY(v_player_ids))
    )
    AND se.checkin_status NOT IN ('cancelled', 'waitlist')
    AND ss.session_date >= v_start_date
    AND ss.session_date < v_end_date;

  -- Activity rhythm (month / weekday / time slot in Asia/Ho_Chi_Minh) across matches + social + water
  WITH activity_events AS (
    SELECT COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS local_dt
    FROM public.matches m
    WHERE cardinality(v_player_ids) > 0
      AND m.status::text IN ('completed', 'walkover')
      AND m.is_confirmed = true
      AND (m.team_a_player_ids && v_player_ids OR m.team_b_player_ids && v_player_ids)
      AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) >= v_start_ts
      AND COALESCE(m.completed_at, m.confirmed_at, m.scheduled_time, m.created_at) < v_end_ts
    UNION ALL
    SELECT COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh'
    FROM public.team_sub_matches sm
    WHERE cardinality(v_player_ids) > 0
      AND sm.status IN ('confirmed', 'completed', 'walkover')
      AND (sm.team_a_player_ids && v_player_ids OR sm.team_b_player_ids && v_player_ids)
      AND COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) >= v_start_ts
      AND COALESCE(sm.confirmed_at, sm.scheduled_at, sm.created_at) < v_end_ts
    UNION ALL
    SELECT COALESCE(wm.played_at, wm.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh'
    FROM public.water_match_participants wmp
    JOIN public.water_matches wm ON wm.id = wmp.water_match_id
    WHERE cardinality(v_player_ids) > 0
      AND wmp.player_id = ANY(v_player_ids)
      AND wm.deleted_at IS NULL
      AND wm.status = 'completed'
      AND COALESCE(wm.played_at, wm.created_at) >= v_start_ts
      AND COALESCE(wm.played_at, wm.created_at) < v_end_ts
    UNION ALL
    SELECT (ss.session_date + COALESCE(ss.start_time, TIME '17:00'))
    FROM public.social_session_entries se
    JOIN public.social_sessions ss ON ss.id = se.session_id
    WHERE (
        se.user_id = v_uid
        OR (cardinality(v_player_ids) > 0 AND se.player_id = ANY(v_player_ids))
      )
      AND se.checkin_status NOT IN ('cancelled', 'waitlist')
      AND ss.session_date >= v_start_date
      AND ss.session_date < v_end_date
  )
  SELECT
    (SELECT extract(month FROM local_dt)::int FROM activity_events GROUP BY 1 ORDER BY count(*) DESC, 1 DESC LIMIT 1),
    COALESCE((SELECT count(*)::int FROM activity_events GROUP BY extract(month FROM local_dt) ORDER BY count(*) DESC LIMIT 1), 0),
    (SELECT extract(dow FROM local_dt)::int FROM activity_events GROUP BY 1 ORDER BY count(*) DESC, 1 ASC LIMIT 1),
    (
      SELECT CASE
        WHEN extract(hour FROM local_dt) < 12 THEN 'sang'
        WHEN extract(hour FROM local_dt) < 18 THEN 'chieu'
        ELSE 'toi'
      END
      FROM activity_events
      GROUP BY 1
      ORDER BY count(*) DESC
      LIMIT 1
    )
  INTO v_most_active_month, v_most_active_month_matches, v_most_active_weekday, v_most_active_slot;

  -- Tagged photos & likes received (tournament_photos + memory_photos)
  WITH t_photos AS (
    SELECT DISTINCT tp.id, COALESCE(tp.like_count, 0)::int AS like_count,
           COALESCE(NULLIF(tp.r2_thumbnail_url, ''), NULLIF(tp.r2_thumbnail_path, '')) AS thumb_url,
           tp.created_at
    FROM public.tournament_photo_tags tpt
    JOIN public.tournament_photos tp ON tp.id = tpt.photo_id
    WHERE (
        tpt.tagged_user_id = v_uid
        OR (cardinality(v_player_ids) > 0 AND tpt.tagged_player_id = ANY(v_player_ids))
      )
      AND tp.is_hidden = false
      AND tp.created_at >= v_start_ts
      AND tp.created_at < v_end_ts
  ),
  m_photos AS (
    SELECT DISTINCT mp.id, mp.storage_path, mp.is_pinned_hero, mp.created_at
    FROM public.memory_photo_tags mpt
    JOIN public.memory_photos mp ON mp.id = mpt.photo_id
    WHERE cardinality(v_player_ids) > 0
      AND mpt.player_id = ANY(v_player_ids)
      AND COALESCE(mp.moderation_status, 'approved') NOT IN ('rejected', 'hidden')
      AND mp.created_at >= v_start_ts
      AND mp.created_at < v_end_ts
  )
  SELECT
    COALESCE((SELECT count(*)::int FROM t_photos), 0) + COALESCE((SELECT count(*)::int FROM m_photos), 0),
    COALESCE((SELECT sum(like_count)::int FROM t_photos), 0),
    COALESCE(
      (SELECT thumb_url FROM t_photos WHERE thumb_url IS NOT NULL ORDER BY like_count DESC, created_at DESC LIMIT 1),
      (SELECT storage_path FROM m_photos WHERE storage_path IS NOT NULL ORDER BY is_pinned_hero DESC NULLS LAST, created_at DESC LIMIT 1)
    )
  INTO v_tagged_photos_count, v_photo_likes_received, v_hero_photo_url;

  RETURN jsonb_build_object(
    'year', p_year,
    'display_name', v_display_name,
    'avatar_url', v_avatar_url,
    'primary_club_name', v_primary_club_name,
    'skill_tier_code', v_skill_tier_code,
    'skill_tier_name', v_skill_tier_name,
    'matches_played', v_matches_played,
    'matches_won', v_matches_won,
    'win_rate', v_win_rate,
    'longest_win_streak', v_longest_streak,
    'points_for', v_points_for,
    'points_against', v_points_against,
    'tournaments_played', v_tournaments_played,
    'podium_gold', v_podium_gold,
    'podium_silver', v_podium_silver,
    'podium_bronze', v_podium_bronze,
    'titles_count', v_titles_count,
    'featured_title_name', v_featured_title_name,
    'social_sessions_count', v_social_sessions_count,
    'social_games_played', v_social_games_played,
    'water_matches_played', v_water_matches_played,
    'water_matches_won', v_water_matches_won,
    'water_drinks_earned', v_water_drinks_earned,
    'most_active_month', v_most_active_month,
    'most_active_month_matches', v_most_active_month_matches,
    'most_active_weekday', v_most_active_weekday,
    'most_active_slot', v_most_active_slot,
    'top_partner', v_top_partner,
    'top_rival', v_top_rival,
    'tagged_photos_count', v_tagged_photos_count,
    'photo_likes_received', v_photo_likes_received,
    'hero_photo_url', v_hero_photo_url,
    'top_tournament_name', v_top_tournament_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_pickgo_wrapped(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_pickgo_wrapped(INTEGER) TO authenticated;

NOTIFY pgrst, 'reload schema';
