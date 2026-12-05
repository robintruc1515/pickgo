-- ============================================================================
-- Migration 109: Auto-Sync Club Trophies, Podium Badges & Legends Wall
-- ============================================================================
-- Goals:
-- 1. Extract an idempotent internal sync function
--    public._sync_tournament_club_honors(p_tournament_id, p_season_label, p_actor_id)
--    that computes Top 3 trophies + podium badges cleanly for any completed
--    club tournament (Knockout or Round Robin).
-- 2. Update public.finalize_tournament_honors() to allow Club Organizers,
--    Tournament Staff/Managers, and Platform Admins, delegating to the sync helper.
-- 3. Add auto-sync triggers on public.tournaments (when status transitions to
--    'completed') and public.matches (when completed/confirmed match results
--    change on an already-completed club tournament).
-- 4. Idempotently backfill any completed club tournament with 0 trophies
--    (e.g. Gáy Sớm Team's "Round Robin random game 2").
-- ============================================================================

CREATE OR REPLACE FUNCTION public._sync_tournament_club_honors(
  p_tournament_id uuid,
  p_season_label text DEFAULT NULL::text,
  p_actor_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tour            RECORD;
  v_cat             RECORD;
  v_season          TEXT;
  v_max_round       INT;
  v_final_match     RECORD;
  v_third_match     RECORD;
  v_semi_loser      RECORD;
  v_rr_row          RECORD;
  v_rank            INT;
  v_trophies_cnt    INT := 0;
  v_gold_badge_id   UUID;
  v_silver_badge_id UUID;
  v_bronze_badge_id UUID;
BEGIN
  SELECT id, club_id, name, start_date, status, created_by
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND OR v_tour.club_id IS NULL OR v_tour.status <> 'completed' THEN
    RETURN jsonb_build_object(
      'synced', false,
      'tournament_id', p_tournament_id,
      'trophies_count', 0
    );
  END IF;

  v_season := COALESCE(
    NULLIF(trim(p_season_label), ''),
    to_char(COALESCE(v_tour.start_date, CURRENT_DATE), 'YYYY')
  );

  -- Ensure club_tournament_links record exists (idempotent)
  INSERT INTO public.club_tournament_links (club_id, tournament_id, relation_type, linked_by)
  VALUES (v_tour.club_id, p_tournament_id, 'organizer', COALESCE(p_actor_id, v_tour.created_by))
  ON CONFLICT (club_id, tournament_id) DO NOTHING;

  -- Ensure 3 system podium badges exist for this club (idempotent)
  INSERT INTO public.club_badges (club_id, code, name, icon, description, badge_group, rarity, points_reward, is_system)
  VALUES
    (v_tour.club_id, 'champion_gold', 'Nhà Vô Địch', '🏆', 'Vô địch một nội dung giải đấu CLB', 'champion', 'legendary', 100, true),
    (v_tour.club_id, 'runner_up_silver', 'Á Quân', '🥈', 'Giành vị trí Á quân giải đấu CLB', 'champion', 'epic', 60, true),
    (v_tour.club_id, 'podium_bronze', 'Hạng Ba Podium', '🥉', 'Đạt Top 3 Podium giải đấu CLB', 'champion', 'rare', 40, true)
  ON CONFLICT (club_id, code) DO NOTHING;

  SELECT id INTO v_gold_badge_id FROM public.club_badges WHERE club_id = v_tour.club_id AND code = 'champion_gold';
  SELECT id INTO v_silver_badge_id FROM public.club_badges WHERE club_id = v_tour.club_id AND code = 'runner_up_silver';
  SELECT id INTO v_bronze_badge_id FROM public.club_badges WHERE club_id = v_tour.club_id AND code = 'podium_bronze';

  -- Idempotent reset of trophies for this tournament
  DELETE FROM public.club_trophies WHERE tournament_id = p_tournament_id;

  -- Resolve podium per category
  FOR v_cat IN
    SELECT id, name, format FROM public.categories WHERE tournament_id = p_tournament_id
  LOOP
    SELECT MAX(bracket_round) INTO v_max_round
    FROM public.matches
    WHERE category_id = v_cat.id
      AND group_id IS NULL
      AND bracket_round IS NOT NULL
      AND status IN ('completed', 'walkover')
      AND winner_id IS NOT NULL;

    IF v_max_round IS NOT NULL THEN
      SELECT * INTO v_third_match
      FROM public.matches
      WHERE category_id = v_cat.id
        AND group_id IS NULL
        AND bracket_round = v_max_round
        AND (feeder_match1_slot = 'loser' OR feeder_match2_slot = 'loser')
        AND status IN ('completed', 'walkover')
        AND winner_id IS NOT NULL
      LIMIT 1;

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
        INSERT INTO public.club_trophies (club_id, tournament_id, category_id, team_id, placement, team_name, player_ids, season_label, is_banner_pinned)
        SELECT v_tour.club_id, p_tournament_id, v_cat.id, t.id, 1, t.name,
          COALESCE(ARRAY(SELECT tr.player_id FROM public.team_roster tr WHERE tr.team_id = t.id AND tr.is_active = true AND tr.player_id IS NOT NULL), '{}'),
          v_season, true
        FROM public.teams t WHERE t.id = v_final_match.winner_id
        ON CONFLICT (tournament_id, category_id, placement, team_id) DO NOTHING;
        v_trophies_cnt := v_trophies_cnt + 1;

        IF v_final_match.loser_id IS NOT NULL THEN
          INSERT INTO public.club_trophies (club_id, tournament_id, category_id, team_id, placement, team_name, player_ids, season_label, is_banner_pinned)
          SELECT v_tour.club_id, p_tournament_id, v_cat.id, t.id, 2, t.name,
            COALESCE(ARRAY(SELECT tr.player_id FROM public.team_roster tr WHERE tr.team_id = t.id AND tr.is_active = true AND tr.player_id IS NOT NULL), '{}'),
            v_season, false
          FROM public.teams t WHERE t.id = v_final_match.loser_id
          ON CONFLICT (tournament_id, category_id, placement, team_id) DO NOTHING;
          v_trophies_cnt := v_trophies_cnt + 1;
        END IF;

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
      -- Round-robin podium ranking by wins, then point diff, then points_for
      v_rank := 0;
      FOR v_rr_row IN
        WITH cat_teams AS (
          SELECT id, name FROM public.teams WHERE category_id = v_cat.id AND COALESCE(withdrawn, false) = false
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

  -- Refresh system podium badges cleanly for this tournament only
  DELETE FROM public.player_badges
  WHERE tournament_id = p_tournament_id
    AND source_type = 'tournament'
    AND badge_id IN (v_gold_badge_id, v_silver_badge_id, v_bronze_badge_id);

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
    COALESCE(p_actor_id, v_tour.created_by)
  FROM public.club_trophies ct,
       LATERAL unnest(ct.player_ids) AS pid
  WHERE ct.tournament_id = p_tournament_id
  ON CONFLICT DO NOTHING;

  RETURN jsonb_build_object(
    'synced', true,
    'tournament_id', p_tournament_id,
    'trophies_count', v_trophies_cnt,
    'season_label', v_season
  );
END;
$function$;

REVOKE ALL ON FUNCTION public._sync_tournament_club_honors(uuid, text, uuid) FROM PUBLIC;

-- 2. Update finalize_tournament_honors to use _sync_tournament_club_honors cleanly
CREATE OR REPLACE FUNCTION public.finalize_tournament_honors(
  p_tournament_id uuid,
  p_season_label text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tour RECORD;
  v_sync JSONB;
BEGIN
  SELECT id, club_id, name, start_date, status
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Giải đấu % không tồn tại', p_tournament_id;
  END IF;

  IF NOT (
    public.is_platform_admin()
    OR (v_tour.club_id IS NOT NULL AND public.is_club_organizer(v_tour.club_id))
    OR public.is_tournament_manager(p_tournament_id)
    OR EXISTS (
      SELECT 1 FROM public.tournament_staff
      WHERE tournament_id = p_tournament_id
        AND user_id = auth.uid()
        AND role = 'organizer'
    )
  ) THEN
    RAISE EXCEPTION 'Chỉ Ban Tổ Chức hoặc Quản trị viên CLB mới được chốt giải & đồng bộ Tủ Cúp';
  END IF;

  UPDATE public.tournaments
  SET status = 'completed',
      updated_at = now()
  WHERE id = p_tournament_id
    AND status <> 'completed';

  v_sync := public._sync_tournament_club_honors(p_tournament_id, p_season_label, auth.uid());

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_tour.club_id,
    p_tournament_id,
    auth.uid(),
    'finalize_tournament_honors',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'trophies_count', COALESCE((v_sync->>'trophies_count')::int, 0),
      'season_label', COALESCE(v_sync->>'season_label', to_char(v_tour.start_date, 'YYYY'))
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'tournament_id', p_tournament_id,
    'trophies_count', COALESCE((v_sync->>'trophies_count')::int, 0),
    'season_label', COALESCE(v_sync->>'season_label', to_char(v_tour.start_date, 'YYYY'))
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.finalize_tournament_honors(uuid, text) TO authenticated;

-- 3. Auto-sync triggers when tournament finishes OR a match result changes on a completed club tournament
CREATE OR REPLACE FUNCTION public.trg_fn_tournaments_auto_sync_honors()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status = 'completed'
     AND NEW.club_id IS NOT NULL
     AND (
       OLD.status IS DISTINCT FROM NEW.status
       OR OLD.club_id IS DISTINCT FROM NEW.club_id
     ) THEN
    PERFORM public._sync_tournament_club_honors(NEW.id, NULL, auth.uid());
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_tournaments_auto_sync_honors ON public.tournaments;
CREATE TRIGGER trg_tournaments_auto_sync_honors
  AFTER UPDATE OF status, club_id ON public.tournaments
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_tournaments_auto_sync_honors();

CREATE OR REPLACE FUNCTION public.trg_fn_matches_resync_completed_tournament_honors()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tour RECORD;
BEGIN
  IF NEW.tournament_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status NOT IN ('completed', 'walkover') OR NEW.winner_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.status IS NOT DISTINCT FROM NEW.status
     AND OLD.winner_id IS NOT DISTINCT FROM NEW.winner_id
     AND OLD.is_confirmed IS NOT DISTINCT FROM NEW.is_confirmed THEN
    RETURN NEW;
  END IF;

  SELECT id, club_id, status
  INTO v_tour
  FROM public.tournaments
  WHERE id = NEW.tournament_id;

  IF FOUND AND v_tour.club_id IS NOT NULL AND v_tour.status = 'completed' THEN
    PERFORM public._sync_tournament_club_honors(v_tour.id, NULL, auth.uid());
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_matches_resync_completed_tournament_honors ON public.matches;
CREATE TRIGGER trg_matches_resync_completed_tournament_honors
  AFTER INSERT OR UPDATE OF status, winner_id, is_confirmed ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_matches_resync_completed_tournament_honors();

-- 4. Idempotent backfill for any completed club tournaments missing trophies
DO $$
DECLARE
  v_tour RECORD;
BEGIN
  FOR v_tour IN
    SELECT t.id
    FROM public.tournaments t
    WHERE t.club_id IS NOT NULL
      AND t.status = 'completed'
      AND NOT EXISTS (
        SELECT 1 FROM public.club_trophies ct WHERE ct.tournament_id = t.id
      )
      AND EXISTS (
        SELECT 1
        FROM public.matches m
        JOIN public.categories c ON c.id = m.category_id
        WHERE c.tournament_id = t.id
          AND m.status IN ('completed', 'walkover')
          AND m.winner_id IS NOT NULL
      )
    ORDER BY t.created_at ASC
  LOOP
    PERFORM public._sync_tournament_club_honors(v_tour.id, NULL, NULL);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
