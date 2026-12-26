-- Migration 198: Audit Security & Performance Hardening (Additive-Only)
-- 1. Anti-spam idempotency timestamps on public.social_drink_orders (H-05)
-- 2. Block legacy public.profiles.phone writes to guarantee Zero PII (M-04)
-- 3. Drop unused legacy 5-arg public.submit_match_score overload (M-05)
-- 4. Targeted partial/covering indexes for get_uncelebrated_honors & get_player_rare_card_status (H-03)
-- 5. Fast-path optimization for get_uncelebrated_honors & set-based rewrite for get_player_rare_card_status (H-03)

-- ============================================================
-- 1. social_drink_orders notification idempotency columns (H-05)
-- ============================================================
ALTER TABLE public.social_drink_orders
  ADD COLUMN IF NOT EXISTS staff_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivered_notified_at TIMESTAMPTZ;

-- ============================================================
-- 2. Block writes to legacy public.profiles.phone (M-04)
-- ============================================================
CREATE OR REPLACE FUNCTION public.trg_fn_profiles_clear_legacy_phone()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.phone IS NOT NULL THEN
    NEW.phone := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_block_legacy_phone_write ON public.profiles;
CREATE TRIGGER trg_profiles_block_legacy_phone_write
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_profiles_clear_legacy_phone();

-- ============================================================
-- 3. Drop dead legacy 5-arg submit_match_score overload (M-05)
-- ============================================================
DROP FUNCTION IF EXISTS public.submit_match_score(text, uuid, jsonb, uuid, public.match_status);

-- ============================================================
-- 4. Targeted performance indexes (H-03)
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_player_asset_ownership_source_award_active
  ON public.player_asset_ownership (source_title_award_id)
  WHERE status = 'active' AND source_title_award_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_matches_team1_confirmed
  ON public.matches (team1_id)
  WHERE winner_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_matches_team2_confirmed
  ON public.matches (team2_id)
  WHERE winner_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_activity_attendance_user_checked
  ON public.activity_attendance (user_id, activity_id)
  WHERE status IN ('checked_in', 'verified') AND user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_activity_attendance_player_checked
  ON public.activity_attendance (player_id, activity_id)
  WHERE status IN ('checked_in', 'verified') AND player_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_player_rare_card_unlocks_card_profile
  ON public.player_rare_card_unlocks (card_key, profile_id);

-- ============================================================
-- 5A. Optimized get_uncelebrated_honors() with fast-path exit
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_uncelebrated_honors()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_player_ids UUID[];
  v_active_frame_key TEXT;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(array_agg(pl.id), ARRAY[]::UUID[])
  INTO v_player_ids
  FROM public.players pl
  WHERE pl.profile_id = v_uid;

  IF cardinality(v_player_ids) = 0 THEN
    RETURN '[]'::jsonb;
  END IF;

  -- Fast-path: skip active frame lookup and 7 LEFT JOINs for ~99% of calls
  IF NOT EXISTS (
    SELECT 1
    FROM public.title_notifications tn
    WHERE tn.player_id = ANY(v_player_ids)
      AND tn.celebrated_at IS NULL
  ) THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT paf.asset_key INTO v_active_frame_key
  FROM public.player_active_frame paf
  WHERE paf.user_id = v_uid
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(item ORDER BY delivered_at ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      tn.delivered_at,
      jsonb_build_object(
        'notification_id', tn.id,
        'kind', CASE WHEN tn.club_award_grant_id IS NOT NULL THEN 'club_award_grant' ELSE 'title_award' END,
        'award_id', COALESCE(tn.title_award_id, tn.club_award_grant_id),
        'title_name', COALESCE(td.name, cac.name, 'Danh hiệu PickGo'),
        'rarity', COALESCE(td.rarity, CASE WHEN cac.award_type = 'trophy' THEN 'legendary' WHEN cac.award_type = 'medal' THEN 'rare' ELSE 'epic' END, 'common'),
        'award_type', COALESCE(cac.award_type, 'title'),
        'club_id', COALESCE(ta.club_id, cag.club_id),
        'club_name', COALESCE(c_ta.name, c_cag.name, 'PickGo Pickleball'),
        'reason', COALESCE(ta.reason, cag.note),
        'awarded_at', COALESCE(ta.awarded_at, cag.granted_at, tn.delivered_at),
        'active_frame_key', v_active_frame_key,
        'unlocked_frame', CASE
          WHEN pad.asset_key IS NOT NULL THEN jsonb_build_object(
            'asset_key', pad.asset_key,
            'name', pad.name,
            'rarity', pad.rarity,
            'asset_url', pad.asset_url
          )
          ELSE NULL
        END
      ) AS item
    FROM public.title_notifications tn
    LEFT JOIN public.title_awards ta ON ta.id = tn.title_award_id
    LEFT JOIN public.title_definitions td ON td.id = ta.title_definition_id
    LEFT JOIN public.clubs c_ta ON c_ta.id = ta.club_id
    LEFT JOIN public.club_award_grants cag ON cag.id = tn.club_award_grant_id
    LEFT JOIN public.club_award_catalog cac ON cac.id = cag.catalog_award_id
    LEFT JOIN public.clubs c_cag ON c_cag.id = cag.club_id
    LEFT JOIN public.player_asset_ownership pao
      ON pao.source_title_award_id = ta.id AND pao.status = 'active'
    LEFT JOIN public.prestige_asset_definitions pad
      ON pad.asset_key = pao.asset_key AND pad.asset_kind = 'avatar_frame'
    WHERE tn.player_id = ANY(v_player_ids)
      AND tn.celebrated_at IS NULL
      AND (
        (tn.title_award_id IS NOT NULL AND ta.status = 'approved')
        OR (tn.club_award_grant_id IS NOT NULL AND cag.grant_status IN ('granted', 'awarded'))
      )
    ORDER BY tn.delivered_at DESC
    LIMIT 5
  ) sub;

  RETURN v_items;
END;
$function$;

-- ============================================================
-- 5B. Optimized get_player_rare_card_status (set-based + indexed)
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_player_rare_card_status(p_player_id uuid, p_club_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_viewer UUID := (SELECT auth.uid());
  v_profile_id UUID := NULL;
  v_primary_player_id UUID := NULL;
  v_player_ids UUID[] := ARRAY[]::UUID[];
  v_team_ids UUID[] := ARRAY[]::UUID[];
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

  -- Resolve active team_ids once to avoid expensive OR joins on matches
  SELECT COALESCE(array_agg(DISTINCT tr.team_id), ARRAY[]::UUID[])
  INTO v_team_ids
  FROM public.team_roster tr
  WHERE tr.is_active = true
    AND (
      (cardinality(v_player_ids) > 0 AND tr.player_id = ANY(v_player_ids))
      OR (v_profile_id IS NOT NULL AND tr.profile_id = v_profile_id)
    );

  -- 2A. Official confirmed non-walkover tournament matches (set-based, UNION ALL uses team1/team2 indexes)
  IF cardinality(v_team_ids) > 0 THEN
    WITH player_matches AS (
      SELECT
        m.id AS match_id,
        COALESCE(m.completed_at, m.created_at) AS played_at,
        COALESCE(m.round, 0) AS round_num,
        COALESCE(m.match_index, 0) AS match_idx,
        (m.winner_id = m.team1_id) AS is_win,
        true AS is_team1,
        m.category_id,
        m.tournament_id
      FROM public.matches m
      WHERE m.team1_id = ANY(v_team_ids)
        AND m.winner_id IS NOT NULL
        AND COALESCE(m.walkover, false) = false
        AND (
          (m.status::TEXT = 'completed' AND COALESCE(m.is_confirmed, false) = true)
          OR m.status::TEXT = 'confirmed'
        )
      UNION ALL
      SELECT
        m.id AS match_id,
        COALESCE(m.completed_at, m.created_at) AS played_at,
        COALESCE(m.round, 0) AS round_num,
        COALESCE(m.match_index, 0) AS match_idx,
        (m.winner_id = m.team2_id) AS is_win,
        false AS is_team1,
        m.category_id,
        m.tournament_id
      FROM public.matches m
      WHERE m.team2_id = ANY(v_team_ids)
        AND m.winner_id IS NOT NULL
        AND COALESCE(m.walkover, false) = false
        AND (
          (m.status::TEXT = 'completed' AND COALESCE(m.is_confirmed, false) = true)
          OR m.status::TEXT = 'confirmed'
        )
    ),
    deduped AS (
      SELECT DISTINCT ON (pm.match_id)
        pm.match_id,
        pm.played_at,
        pm.round_num,
        pm.match_idx,
        pm.is_win,
        pm.is_team1,
        pm.category_id,
        pm.tournament_id,
        gs.team1_score,
        gs.team2_score
      FROM player_matches pm
      LEFT JOIN LATERAL (
        SELECT g.team1_score, g.team2_score
        FROM public.game_scores g
        WHERE g.match_id = pm.match_id
        ORDER BY g.game_number DESC, g.created_at DESC
        LIMIT 1
      ) gs ON true
      ORDER BY pm.match_id, pm.is_win DESC
    ),
    ordered AS (
      SELECT
        d.*,
        ROW_NUMBER() OVER (ORDER BY d.played_at ASC, d.round_num ASC, d.match_idx ASC, d.match_id ASC) AS rn
      FROM deduped d
    ),
    streaks AS (
      SELECT
        o.rn,
        o.is_win,
        o.rn - ROW_NUMBER() OVER (PARTITION BY o.is_win ORDER BY o.rn) AS grp
      FROM ordered o
      WHERE o.is_win = true
    ),
    best_streak_cte AS (
      SELECT COALESCE(MAX(cnt), 0)::INT AS best_streak
      FROM (
        SELECT COUNT(*) AS cnt
        FROM streaks
        GROUP BY grp
      ) s
    ),
    agg_stats AS (
      SELECT
        COUNT(*)::INT AS matches_count,
        COUNT(*) FILTER (WHERE d.is_win)::INT AS wins_count,
        COUNT(*) FILTER (
          WHERE d.is_win
            AND d.team1_score IS NOT NULL
            AND d.team2_score IS NOT NULL
            AND (
              (d.is_team1 AND d.team1_score > d.team2_score AND (d.team1_score - d.team2_score) <= 2)
              OR (NOT d.is_team1 AND d.team2_score > d.team1_score AND (d.team2_score - d.team1_score) <= 2)
            )
        )::INT AS clutch_wins
      FROM deduped d
    ),
    undefeated_cte AS (
      SELECT EXISTS (
        SELECT 1
        FROM deduped d
        JOIN public.categories c ON c.id = d.category_id
        JOIN public.tournaments t ON t.id = d.tournament_id
        WHERE c.format::TEXT IN ('round_robin', 'round_robin_knockout', 'team_round_robin')
          AND t.status::TEXT = 'completed'
        GROUP BY c.id
        HAVING COUNT(*) >= 4 AND COUNT(*) = COUNT(*) FILTER (WHERE d.is_win)
      ) AS is_undefeated
    )
    SELECT
      a.matches_count,
      a.wins_count,
      a.clutch_wins,
      b.best_streak,
      u.is_undefeated
    INTO
      v_matches_count,
      v_wins_count,
      v_clutch_wins,
      v_best_streak,
      v_undefeated_rr_season
    FROM agg_stats a
    CROSS JOIN best_streak_cte b
    CROSS JOIN undefeated_cte u;
  END IF;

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
      OR (cardinality(v_player_ids) > 0 AND aa.player_id = ANY(v_player_ids))
    );

  -- 2C. Championships from unified canonical Single Source of Truth (v_player_tournament_podiums)
  SELECT COUNT(DISTINCT vp.tournament_id)::INT
  INTO v_trophy_champions
  FROM public.v_player_tournament_podiums vp
  WHERE vp.rank = 1
    AND (
      (cardinality(v_player_ids) > 0 AND vp.player_id = ANY(v_player_ids))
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
      (cardinality(v_player_ids) > 0 AND tia.player_id = ANY(v_player_ids))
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

  -- 2E. Persist newly earned unlocks in a single batch INSERT
  IF v_profile_id IS NOT NULL THEN
    INSERT INTO public.player_rare_card_unlocks (profile_id, player_id, card_key, progress_snapshot)
    SELECT v_profile_id, v_primary_player_id, t.card_key, t.snap
    FROM (VALUES
      ('streak_5', v_unlock_streak_5, jsonb_build_object('best_streak', v_best_streak, 'undefeated_season', v_undefeated_rr_season)),
      ('streak_10', v_unlock_streak_10, jsonb_build_object('best_streak', v_best_streak, 'back_to_back', v_has_back_to_back_title, 'undefeated_season', v_undefeated_rr_season)),
      ('matches_100', v_unlock_matches_100, jsonb_build_object('matches_count', v_matches_count)),
      ('wins_100', v_unlock_wins_100, jsonb_build_object('wins_count', v_wins_count)),
      ('clutch_10', v_unlock_clutch_10, jsonb_build_object('clutch_wins', v_clutch_wins)),
      ('early_bird_10', v_unlock_early_bird_10, jsonb_build_object('morning_attendance', v_morning_attendance, 'total_attendance', v_total_attendance)),
      ('mythic_immortal', v_unlock_mythic_immortal, jsonb_build_object('champions_count', v_champions_count, 'hall_of_fame', v_has_hall_of_fame))
    ) AS t(card_key, is_earned, snap)
    WHERE t.is_earned = true
    ON CONFLICT (profile_id, card_key) DO NOTHING;
  END IF;

  -- Active club member count for anonymous rarity percentage
  IF p_club_id IS NOT NULL THEN
    SELECT COUNT(*)::INT
    INTO v_club_active_members
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.status = 'active';
  END IF;

  -- 2F. Build normalized cards array + uncelebrated list (single grouped CTE for rarity)
  WITH club_card_counts AS (
    SELECT
      u.card_key,
      COUNT(DISTINCT cm.user_id)::NUMERIC AS holders
    FROM public.club_members cm
    JOIN public.player_rare_card_unlocks u ON u.profile_id = cm.user_id
    WHERE p_club_id IS NOT NULL
      AND v_club_active_members > 0
      AND cm.club_id = p_club_id
      AND cm.status = 'active'
    GROUP BY u.card_key
  ),
  card_defs AS (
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
          (COALESCE(ccc.holders, 0) * 100.0) / GREATEST(v_club_active_members, 1),
          1
        )
      END AS club_rarity_pct
    FROM card_defs cd
    LEFT JOIN public.player_rare_card_unlocks prcu
      ON prcu.profile_id = v_profile_id
     AND prcu.card_key = cd.card_key
    LEFT JOIN club_card_counts ccc
      ON ccc.card_key = cd.card_key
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
$function$;

NOTIFY pgrst, 'reload schema';
