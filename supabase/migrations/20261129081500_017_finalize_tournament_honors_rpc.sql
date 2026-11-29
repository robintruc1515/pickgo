-- ============================================================================
-- Migration 017: RPC finalize_tournament_honors (Transaction + Idempotency)
-- ============================================================================
-- Single Source of Truth: resolves podium (1st/2nd/3rd, including shared 3rd)
-- per category when finalizing a tournament, syncs club_trophies + system
-- player_badges, updates tournaments.status = 'completed', and logs audit_logs.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.finalize_tournament_honors(
  p_tournament_id UUID,
  p_season_label  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour          RECORD;
  v_cat           RECORD;
  v_season        TEXT;
  v_max_round     INT;
  v_final_match   RECORD;
  v_third_match   RECORD;
  v_semi_loser    RECORD;
  v_rr_row        RECORD;
  v_rank          INT;
  v_trophies_cnt  INT := 0;
  v_gold_badge_id   UUID;
  v_silver_badge_id UUID;
  v_bronze_badge_id UUID;
BEGIN
  SELECT id, club_id, name, start_date, status
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Giải đấu % không tồn tại', p_tournament_id;
  END IF;

  -- Check permission: Club Owner/Admin/Organizer OR Tournament Organizer
  IF NOT public.is_club_organizer(v_tour.club_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.tournament_staff
       WHERE tournament_id = p_tournament_id
         AND user_id = auth.uid()
         AND role = 'organizer'
     ) THEN
    RAISE EXCEPTION 'Chỉ Ban Tổ Chức hoặc Quản trị viên CLB mới được chốt giải & đồng bộ Tủ Cúp';
  END IF;

  v_season := COALESCE(NULLIF(trim(p_season_label), ''), to_char(v_tour.start_date, 'YYYY'));

  -- 1. Mark tournament as completed
  UPDATE public.tournaments
  SET status = 'completed'
  WHERE id = p_tournament_id AND status <> 'completed';

  -- 2. Ensure 3 system podium badges exist for this club (idempotent)
  INSERT INTO public.club_badges (club_id, code, name, icon, description, badge_group, rarity, points_reward, is_system)
  VALUES
    (v_tour.club_id, 'champion_gold', 'Nhà Vô Địch', '🏆', 'Vô địch một nội dung giải đấu CLB', 'champion', 'legendary', 100, true),
    (v_tour.club_id, 'runner_up_silver', 'Á Quân', '🥈', 'Giành vị trí Á quân giải đấu CLB', 'champion', 'epic', 60, true),
    (v_tour.club_id, 'podium_bronze', 'Hạng Ba Podium', '🥉', 'Đạt Top 3 Podium giải đấu CLB', 'champion', 'rare', 40, true)
  ON CONFLICT (club_id, code) DO NOTHING;

  SELECT id INTO v_gold_badge_id FROM public.club_badges WHERE club_id = v_tour.club_id AND code = 'champion_gold';
  SELECT id INTO v_silver_badge_id FROM public.club_badges WHERE club_id = v_tour.club_id AND code = 'runner_up_silver';
  SELECT id INTO v_bronze_badge_id FROM public.club_badges WHERE club_id = v_tour.club_id AND code = 'podium_bronze';

  -- 3. Idempotent reset of trophies for this tournament inside the same transaction
  DELETE FROM public.club_trophies WHERE tournament_id = p_tournament_id;

  -- 4. Resolve podium per category
  FOR v_cat IN
    SELECT id, name, format FROM public.categories WHERE tournament_id = p_tournament_id
  LOOP
    -- Check if category has completed knockout matches
    SELECT MAX(bracket_round) INTO v_max_round
    FROM public.matches
    WHERE category_id = v_cat.id
      AND group_id IS NULL
      AND bracket_round IS NOT NULL
      AND status IN ('completed', 'walkover')
      AND winner_id IS NOT NULL;

    IF v_max_round IS NOT NULL THEN
      -- Check if there is a 3rd-place match at max round
      SELECT * INTO v_third_match
      FROM public.matches
      WHERE category_id = v_cat.id
        AND group_id IS NULL
        AND bracket_round = v_max_round
        AND (feeder_match1_slot = 'loser' OR feeder_match2_slot = 'loser')
        AND status IN ('completed', 'walkover')
        AND winner_id IS NOT NULL
      LIMIT 1;

      -- Main final match
      SELECT * INTO v_final_match
      FROM public.matches
      WHERE category_id = v_cat.id
        AND group_id IS NULL
        AND bracket_round = v_max_round
        AND NOT (feeder_match1_slot = 'loser' OR feeder_match2_slot = 'loser')
        AND status IN ('completed', 'walkover')
        AND winner_id IS NOT NULL
      ORDER BY bracket_position ASC NULLS LAST, match_index ASC
      LIMIT 1;

      IF v_final_match.id IS NOT NULL THEN
        -- 1st Place
        INSERT INTO public.club_trophies (club_id, tournament_id, category_id, team_id, placement, team_name, player_ids, season_label, is_banner_pinned)
        SELECT v_tour.club_id, p_tournament_id, v_cat.id, t.id, 1, t.name,
          COALESCE(ARRAY(SELECT tr.player_id FROM public.team_roster tr WHERE tr.team_id = t.id AND tr.is_active = true AND tr.player_id IS NOT NULL), '{}'),
          v_season, true
        FROM public.teams t WHERE t.id = v_final_match.winner_id
        ON CONFLICT (tournament_id, category_id, placement, team_id) DO NOTHING;
        v_trophies_cnt := v_trophies_cnt + 1;

        -- 2nd Place
        IF v_final_match.loser_id IS NOT NULL THEN
          INSERT INTO public.club_trophies (club_id, tournament_id, category_id, team_id, placement, team_name, player_ids, season_label, is_banner_pinned)
          SELECT v_tour.club_id, p_tournament_id, v_cat.id, t.id, 2, t.name,
            COALESCE(ARRAY(SELECT tr.player_id FROM public.team_roster tr WHERE tr.team_id = t.id AND tr.is_active = true AND tr.player_id IS NOT NULL), '{}'),
            v_season, false
          FROM public.teams t WHERE t.id = v_final_match.loser_id
          ON CONFLICT (tournament_id, category_id, placement, team_id) DO NOTHING;
          v_trophies_cnt := v_trophies_cnt + 1;
        END IF;

        -- 3rd Place (explicit 3rd-place match OR shared semifinal losers)
        IF v_third_match.id IS NOT NULL THEN
          INSERT INTO public.club_trophies (club_id, tournament_id, category_id, team_id, placement, team_name, player_ids, season_label, is_banner_pinned)
          SELECT v_tour.club_id, p_tournament_id, v_cat.id, t.id, 3, t.name,
            COALESCE(ARRAY(SELECT tr.player_id FROM public.team_roster tr WHERE tr.team_id = t.id AND tr.is_active = true AND tr.player_id IS NOT NULL), '{}'),
            v_season, false
          FROM public.teams t WHERE t.id = v_third_match.winner_id
          ON CONFLICT (tournament_id, category_id, placement, team_id) DO NOTHING;
          v_trophies_cnt := v_trophies_cnt + 1;
        ELSIF v_max_round > 1 THEN
          FOR v_semi_loser IN
            SELECT DISTINCT loser_id
            FROM public.matches
            WHERE category_id = v_cat.id
              AND group_id IS NULL
              AND bracket_round = v_max_round - 1
              AND status IN ('completed', 'walkover')
              AND loser_id IS NOT NULL
              AND loser_id NOT IN (v_final_match.winner_id, COALESCE(v_final_match.loser_id, '00000000-0000-0000-0000-000000000000'::uuid))
          LOOP
            INSERT INTO public.club_trophies (club_id, tournament_id, category_id, team_id, placement, team_name, player_ids, season_label, is_banner_pinned)
            SELECT v_tour.club_id, p_tournament_id, v_cat.id, t.id, 3, t.name,
              COALESCE(ARRAY(SELECT tr.player_id FROM public.team_roster tr WHERE tr.team_id = t.id AND tr.is_active = true AND tr.player_id IS NOT NULL), '{}'),
              v_season, false
            FROM public.teams t WHERE t.id = v_semi_loser.loser_id
            ON CONFLICT (tournament_id, category_id, placement, team_id) DO NOTHING;
            v_trophies_cnt := v_trophies_cnt + 1;
          END LOOP;
        END IF;
      END IF;
    ELSE
      -- Round-robin podium ranking by wins, then point diff
      v_rank := 0;
      FOR v_rr_row IN
        WITH cat_teams AS (
          SELECT id, name FROM public.teams WHERE category_id = v_cat.id
        ),
        match_pts AS (
          SELECT
            m.team1_id,
            m.team2_id,
            m.winner_id,
            COALESCE(SUM(gs.team1_score), 0) AS p1,
            COALESCE(SUM(gs.team2_score), 0) AS p2
          FROM public.matches m
          LEFT JOIN public.game_scores gs ON gs.match_id = m.id
          WHERE m.category_id = v_cat.id
            AND m.status IN ('completed', 'walkover')
            AND m.winner_id IS NOT NULL
          GROUP BY m.id, m.team1_id, m.team2_id, m.winner_id
        ),
        team_agg AS (
          SELECT
            ct.id AS team_id,
            ct.name AS team_name,
            COUNT(mp.winner_id) FILTER (WHERE mp.winner_id = ct.id) AS wins,
            COALESCE(SUM(CASE WHEN mp.team1_id = ct.id THEN mp.p1 - mp.p2 WHEN mp.team2_id = ct.id THEN mp.p2 - mp.p1 ELSE 0 END), 0) AS point_diff,
            COALESCE(SUM(CASE WHEN mp.team1_id = ct.id THEN mp.p1 WHEN mp.team2_id = ct.id THEN mp.p2 ELSE 0 END), 0) AS points_for
          FROM cat_teams ct
          LEFT JOIN match_pts mp ON mp.team1_id = ct.id OR mp.team2_id = ct.id
          GROUP BY ct.id, ct.name
          HAVING COUNT(mp.winner_id) > 0 OR EXISTS (SELECT 1 FROM match_pts)
        )
        SELECT team_id, team_name
        FROM team_agg
        ORDER BY wins DESC, point_diff DESC, points_for DESC
        LIMIT 3
      LOOP
        v_rank := v_rank + 1;
        INSERT INTO public.club_trophies (club_id, tournament_id, category_id, team_id, placement, team_name, player_ids, season_label, is_banner_pinned)
        VALUES (
          v_tour.club_id,
          p_tournament_id,
          v_cat.id,
          v_rr_row.team_id,
          v_rank,
          v_rr_row.team_name,
          COALESCE(ARRAY(SELECT tr.player_id FROM public.team_roster tr WHERE tr.team_id = v_rr_row.team_id AND tr.is_active = true AND tr.player_id IS NOT NULL), '{}'),
          v_season,
          (v_rank = 1)
        )
        ON CONFLICT (tournament_id, category_id, placement, team_id) DO NOTHING;
        v_trophies_cnt := v_trophies_cnt + 1;
      END LOOP;
    END IF;
  END LOOP;

  -- 5. Sync system podium badges (idempotent via uq_player_badges_idempotency)
  INSERT INTO public.player_badges (club_id, player_id, badge_id, tournament_id, category_id, source_type, note, awarded_by)
  SELECT
    ct.club_id,
    pid,
    CASE ct.placement
      WHEN 1 THEN v_gold_badge_id
      WHEN 2 THEN v_silver_badge_id
      ELSE v_bronze_badge_id
    END,
    ct.tournament_id,
    ct.category_id,
    'tournament',
    v_tour.name,
    auth.uid()
  FROM public.club_trophies ct,
       LATERAL unnest(ct.player_ids) AS pid
  WHERE ct.tournament_id = p_tournament_id
  ON CONFLICT DO NOTHING;

  -- 6. Append-only audit log
  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_tour.club_id,
    p_tournament_id,
    auth.uid(),
    'finalize_tournament_honors',
    'tournament',
    p_tournament_id,
    jsonb_build_object('trophies_count', v_trophies_cnt, 'season_label', v_season)
  );

  RETURN jsonb_build_object(
    'success', true,
    'tournament_id', p_tournament_id,
    'trophies_count', v_trophies_cnt,
    'season_label', v_season
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.finalize_tournament_honors(UUID, TEXT) TO authenticated;
