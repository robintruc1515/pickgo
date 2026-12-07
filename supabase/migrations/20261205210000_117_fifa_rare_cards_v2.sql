-- =============================================================================
-- Migration 117: FIFA Online Collectible Player Cards v2 (Additive-Only)
-- =============================================================================
-- Upgrades:
--   1. Adds player_id reference + index on public.player_rare_card_unlocks
--      and optimizes RLS policies with (SELECT auth.uid())
--   2. Upgrades public.get_player_rare_card_status(p_player_id, p_club_id)
--      STRICTLY from official confirmed tournament matches & club attendance
--      (NEVER counts water_matches or scar_matches, NEVER leaks MMR/PII)
--   3. Upgrades public.mark_rare_card_celebrated(p_card_key)
-- =============================================================================

-- 1. Extend public.player_rare_card_unlocks additively
ALTER TABLE public.player_rare_card_unlocks
  ADD COLUMN IF NOT EXISTS player_id UUID REFERENCES public.players(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_player_rare_card_unlocks_player_id
  ON public.player_rare_card_unlocks(player_id);

-- Backfill player_id where missing
UPDATE public.player_rare_card_unlocks prcu
SET player_id = (
  SELECT pl.id
  FROM public.players pl
  WHERE pl.profile_id = prcu.profile_id
  ORDER BY pl.created_at ASC
  LIMIT 1
)
WHERE prcu.player_id IS NULL;

DROP POLICY IF EXISTS "player_rare_card_unlocks_select" ON public.player_rare_card_unlocks;
CREATE POLICY "player_rare_card_unlocks_select"
  ON public.player_rare_card_unlocks
  FOR SELECT
  TO authenticated
  USING (
    profile_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.club_members cm1
      JOIN public.club_members cm2 ON cm2.club_id = cm1.club_id
      WHERE cm1.user_id = (SELECT auth.uid())
        AND cm1.status = 'active'
        AND cm2.user_id = player_rare_card_unlocks.profile_id
        AND cm2.status = 'active'
    )
  );

DROP POLICY IF EXISTS "player_rare_card_unlocks_update_self" ON public.player_rare_card_unlocks;
CREATE POLICY "player_rare_card_unlocks_update_self"
  ON public.player_rare_card_unlocks
  FOR UPDATE
  TO authenticated
  USING (profile_id = (SELECT auth.uid()))
  WITH CHECK (profile_id = (SELECT auth.uid()));

-- 2. Upgrade RPC: get_player_rare_card_status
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

  -- 2C. Championships & approved title definitions
  SELECT COUNT(DISTINCT ta.tournament_id)::INT
  INTO v_trophy_champions
  FROM public.trophy_awards ta
  WHERE ta.status = 'granted'
    AND ta.placement = 1
    AND (
      (v_profile_id IS NOT NULL AND ta.player_id = v_profile_id)
      OR ta.player_id = ANY(v_player_ids)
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

-- 3. Upgrade RPC: mark_rare_card_celebrated
CREATE OR REPLACE FUNCTION public.mark_rare_card_celebrated(
  p_card_key TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_updated INT := 0;
BEGIN
  IF v_uid IS NULL OR p_card_key IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.player_rare_card_unlocks
  SET celebrated_at = COALESCE(celebrated_at, now())
  WHERE card_key = p_card_key
    AND (
      profile_id = v_uid
      OR player_id IN (SELECT pl.id FROM public.players pl WHERE pl.profile_id = v_uid)
    );

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN (v_updated > 0);
END;
$$;

REVOKE ALL ON FUNCTION public.get_player_rare_card_status(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_rare_card_celebrated(TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_player_rare_card_status(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_rare_card_celebrated(TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
