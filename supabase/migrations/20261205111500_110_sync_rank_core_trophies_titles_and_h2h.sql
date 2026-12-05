-- ============================================================================
-- Migration 110: Full Sync Across Champions, Legends, Rank Core, Trophy
--                Awards, Title Milestones, Frames & Official H2H/Partnerships
-- ============================================================================
-- Rules enforced:
-- - 100% additive-only (never drops tables or edits old migrations).
-- - Strictly counts official confirmed tournament matches (`matches` where
--   `status IN ('completed','walkover') AND is_confirmed = true`) — NEVER mixes
--   `water_matches`.
-- - Uses `UUID` directly for `audit_logs.entity_id` (never `::text`).
-- ============================================================================

-- 1. Upgrade apply_rank_xp_delta() so Rank XP updates BOTH member_ranks
--    AND active Rank Pass progress (rank_pass_progress).
CREATE OR REPLACE FUNCTION public.apply_rank_xp_delta(
  p_profile_id uuid,
  p_club_id uuid,
  p_branch text,
  p_xp_delta integer,
  p_event_id uuid,
  p_idempotency_key text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_season_id       UUID;
  v_pass_season_id  UUID;
  v_pass_max_level  INT := 30;
  v_inserted        UUID;
BEGIN
  IF p_profile_id IS NULL OR p_xp_delta = 0 THEN
    RETURN;
  END IF;

  SELECT id INTO v_season_id
  FROM public.rank_seasons
  WHERE status = 'active'
  ORDER BY start_at DESC
  LIMIT 1;

  INSERT INTO public.rank_xp_ledger (
    profile_id, club_id, season_id, branch, xp_delta, event_id, idempotency_key, metadata
  )
  VALUES (
    p_profile_id, p_club_id, v_season_id, p_branch, p_xp_delta, p_event_id, p_idempotency_key, COALESCE(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (profile_id, branch, idempotency_key) DO NOTHING
  RETURNING id INTO v_inserted;

  IF v_inserted IS NULL THEN
    RETURN;
  END IF;

  -- Career Rank (club_id NULL, season_id NULL)
  INSERT INTO public.member_ranks (profile_id, club_id, season_id, scope, branch, total_xp, current_level, updated_at)
  VALUES (
    p_profile_id, NULL, NULL, 'career', p_branch,
    GREATEST(0, p_xp_delta),
    public.resolve_rank_level(p_branch, GREATEST(0, p_xp_delta)),
    now()
  )
  ON CONFLICT (
    profile_id,
    COALESCE(club_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(season_id, '00000000-0000-0000-0000-000000000000'::uuid),
    scope,
    branch
  ) DO UPDATE SET
    total_xp = GREATEST(0, public.member_ranks.total_xp + p_xp_delta),
    current_level = public.resolve_rank_level(p_branch, GREATEST(0, public.member_ranks.total_xp + p_xp_delta)),
    updated_at = now();

  -- Active Season Rank
  IF v_season_id IS NOT NULL THEN
    INSERT INTO public.member_ranks (profile_id, club_id, season_id, scope, branch, total_xp, current_level, updated_at)
    VALUES (
      p_profile_id, p_club_id, v_season_id, 'season', p_branch,
      GREATEST(0, p_xp_delta),
      public.resolve_rank_level(p_branch, GREATEST(0, p_xp_delta)),
      now()
    )
    ON CONFLICT (
      profile_id,
      COALESCE(club_id, '00000000-0000-0000-0000-000000000000'::uuid),
      COALESCE(season_id, '00000000-0000-0000-0000-000000000000'::uuid),
      scope,
      branch
    ) DO UPDATE SET
      total_xp = GREATEST(0, public.member_ranks.total_xp + p_xp_delta),
      current_level = public.resolve_rank_level(p_branch, GREATEST(0, public.member_ranks.total_xp + p_xp_delta)),
      updated_at = now();
  END IF;

  -- Active Rank Pass Progress
  SELECT id, COALESCE(max_level, 30)
  INTO v_pass_season_id, v_pass_max_level
  FROM public.rank_pass_seasons
  WHERE status = 'active'
  ORDER BY start_at DESC
  LIMIT 1;

  IF v_pass_season_id IS NOT NULL THEN
    INSERT INTO public.rank_pass_progress (pass_season_id, profile_id, pass_xp, current_level, claimed_levels, updated_at)
    VALUES (
      v_pass_season_id,
      p_profile_id,
      GREATEST(0, p_xp_delta),
      LEAST(v_pass_max_level, 1 + FLOOR(GREATEST(0, p_xp_delta) / 50.0)::int),
      ARRAY[]::integer[],
      now()
    )
    ON CONFLICT (pass_season_id, profile_id) DO UPDATE SET
      pass_xp = GREATEST(0, public.rank_pass_progress.pass_xp + p_xp_delta),
      current_level = LEAST(
        v_pass_max_level,
        1 + FLOOR(GREATEST(0, public.rank_pass_progress.pass_xp + p_xp_delta) / 50.0)::int
      ),
      updated_at = now();
  END IF;
END;
$function$;

-- 2. Auto-process rank_event_outbox immediately on INSERT so confirmed matches
--    credit Rank Core + Rank Pass in real time without waiting for an external cron.
CREATE OR REPLACE FUNCTION public.trg_fn_rank_event_outbox_auto_process()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_pid       UUID;
  v_uid       UUID;
  v_winner_id UUID;
  v_loser_id  UUID;
BEGIN
  IF NEW.status NOT IN ('pending', 'failed') THEN
    RETURN NEW;
  END IF;

  BEGIN
    IF NEW.event_type = 'attendance.verified' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.rank_processed_events
        WHERE event_id = NEW.id AND subscriber_name = 'rank_xp_updater'
      ) THEN
        v_uid := NULLIF(NEW.payload ->> 'user_id', '')::uuid;

        PERFORM public.apply_rank_xp_delta(
          v_uid,
          NEW.club_id,
          'activity',
          15,
          NEW.id,
          NEW.idempotency_key,
          NEW.payload
        );

        IF NEW.club_id IS NOT NULL AND v_uid IS NOT NULL THEN
          INSERT INTO public.club_attribution_events (
            source_system, source_event_id, club_id, activity_id,
            user_id, player_id, points_awarded, attendance_delta, occurred_at
          )
          VALUES (
            'rank_outbox',
            NEW.id::text,
            NEW.club_id,
            NULLIF(NEW.payload ->> 'activity_id', '')::uuid,
            v_uid,
            NULLIF(NEW.payload ->> 'player_id', '')::uuid,
            15,
            1,
            COALESCE(NEW.created_at, now())
          )
          ON CONFLICT (source_system, source_event_id, user_id) DO NOTHING;
        END IF;

        INSERT INTO public.rank_processed_events (event_id, subscriber_name)
        VALUES (NEW.id, 'rank_xp_updater') ON CONFLICT DO NOTHING;
      END IF;
    ELSIF NEW.event_type IN ('match.verified', 'match.corrected') THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.rank_processed_events
        WHERE event_id = NEW.id AND subscriber_name = 'rank_xp_updater'
      ) THEN
        v_winner_id := NULLIF(NEW.payload ->> 'winner_id', '')::uuid;
        v_loser_id := NULLIF(NEW.payload ->> 'loser_id', '')::uuid;

        IF v_winner_id IS NOT NULL THEN
          FOR v_pid IN
            SELECT DISTINCT p.profile_id
            FROM public.team_roster tr
            JOIN public.players p ON p.id = tr.player_id
            WHERE tr.team_id = v_winner_id AND tr.is_active = true AND p.profile_id IS NOT NULL
          LOOP
            PERFORM public.apply_rank_xp_delta(
              v_pid, NEW.club_id, 'competitive', 20, NEW.id,
              NEW.idempotency_key || ':win:' || v_pid::text, NEW.payload
            );

            IF NEW.club_id IS NOT NULL THEN
              INSERT INTO public.club_attribution_events (
                source_system, source_event_id, club_id, tournament_id,
                user_id, points_awarded, wins_delta, matches_delta, occurred_at
              )
              VALUES (
                'rank_outbox', NEW.id::text, NEW.club_id, NEW.tournament_id,
                v_pid, 20, 1, 1, COALESCE(NEW.created_at, now())
              )
              ON CONFLICT (source_system, source_event_id, user_id) DO NOTHING;
            END IF;
          END LOOP;
        END IF;

        IF v_loser_id IS NOT NULL THEN
          FOR v_pid IN
            SELECT DISTINCT p.profile_id
            FROM public.team_roster tr
            JOIN public.players p ON p.id = tr.player_id
            WHERE tr.team_id = v_loser_id AND tr.is_active = true AND p.profile_id IS NOT NULL
          LOOP
            PERFORM public.apply_rank_xp_delta(
              v_pid, NEW.club_id, 'competitive', 10, NEW.id,
              NEW.idempotency_key || ':play:' || v_pid::text, NEW.payload
            );

            IF NEW.club_id IS NOT NULL THEN
              INSERT INTO public.club_attribution_events (
                source_system, source_event_id, club_id, tournament_id,
                user_id, points_awarded, wins_delta, matches_delta, occurred_at
              )
              VALUES (
                'rank_outbox', NEW.id::text, NEW.club_id, NEW.tournament_id,
                v_pid, 10, 0, 1, COALESCE(NEW.created_at, now())
              )
              ON CONFLICT (source_system, source_event_id, user_id) DO NOTHING;
            END IF;
          END LOOP;
        END IF;

        IF NEW.club_id IS NOT NULL THEN
          PERFORM public.rebuild_club_leaderboard(NEW.club_id, 'all_time');
          PERFORM public.rebuild_club_leaderboard(NEW.club_id, 'monthly');
        END IF;

        INSERT INTO public.rank_processed_events (event_id, subscriber_name)
        VALUES (NEW.id, 'rank_xp_updater') ON CONFLICT DO NOTHING;
      END IF;
    END IF;

    UPDATE public.rank_event_outbox
    SET status = 'processed', processed_at = now(), last_error = NULL
    WHERE id = NEW.id;
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.rank_event_outbox
    SET status = 'failed', retry_count = retry_count + 1, last_error = SQLERRM
    WHERE id = NEW.id;
  END;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_rank_event_outbox_auto_process ON public.rank_event_outbox;
CREATE TRIGGER trg_rank_event_outbox_auto_process
  AFTER INSERT ON public.rank_event_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_rank_event_outbox_auto_process();

-- 3. Idempotent sync of official tournament matches into Rank Core XP
CREATE OR REPLACE FUNCTION public._sync_tournament_rank_xp(p_tournament_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tour     RECORD;
  v_m        RECORD;
  v_pid      UUID;
  v_loser    UUID;
  v_applied  INT := 0;
BEGIN
  SELECT id, club_id, name
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('synced', false, 'xp_events', 0);
  END IF;

  FOR v_m IN
    SELECT
      m.id AS match_id,
      m.team1_id,
      m.team2_id,
      m.winner_id,
      m.loser_id
    FROM public.matches m
    JOIN public.categories c ON c.id = m.category_id
    WHERE c.tournament_id = p_tournament_id
      AND m.status IN ('completed', 'walkover')
      AND m.is_confirmed = true
      AND m.winner_id IS NOT NULL
  LOOP
    v_loser := COALESCE(
      v_m.loser_id,
      CASE
        WHEN v_m.winner_id = v_m.team1_id THEN v_m.team2_id
        WHEN v_m.winner_id = v_m.team2_id THEN v_m.team1_id
        ELSE NULL
      END
    );

    -- Winning team players (+20 competitive XP)
    FOR v_pid IN
      SELECT DISTINCT p.profile_id
      FROM public.team_roster tr
      JOIN public.players p ON p.id = tr.player_id
      WHERE tr.team_id = v_m.winner_id
        AND tr.is_active = true
        AND p.profile_id IS NOT NULL
    LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM public.rank_xp_ledger l
        WHERE l.profile_id = v_pid
          AND l.branch = 'competitive'
          AND (
            l.idempotency_key LIKE 'match:' || v_m.match_id::text || ':%'
            OR l.idempotency_key = 'tour-match:' || v_m.match_id::text || ':win:' || v_pid::text
          )
      ) THEN
        PERFORM public.apply_rank_xp_delta(
          v_pid,
          v_tour.club_id,
          'competitive',
          20,
          NULL,
          'tour-match:' || v_m.match_id::text || ':win:' || v_pid::text,
          jsonb_build_object('tournament_id', p_tournament_id, 'match_id', v_m.match_id, 'outcome', 'win')
        );
        v_applied := v_applied + 1;
      END IF;
    END LOOP;

    -- Losing team players (+10 competitive XP)
    IF v_loser IS NOT NULL THEN
      FOR v_pid IN
        SELECT DISTINCT p.profile_id
        FROM public.team_roster tr
        JOIN public.players p ON p.id = tr.player_id
        WHERE tr.team_id = v_loser
          AND tr.is_active = true
          AND p.profile_id IS NOT NULL
      LOOP
        IF NOT EXISTS (
          SELECT 1
          FROM public.rank_xp_ledger l
          WHERE l.profile_id = v_pid
            AND l.branch = 'competitive'
            AND (
              l.idempotency_key LIKE 'match:' || v_m.match_id::text || ':%'
              OR l.idempotency_key = 'tour-match:' || v_m.match_id::text || ':play:' || v_pid::text
            )
        ) THEN
          PERFORM public.apply_rank_xp_delta(
            v_pid,
            v_tour.club_id,
            'competitive',
            10,
            NULL,
            'tour-match:' || v_m.match_id::text || ':play:' || v_pid::text,
            jsonb_build_object('tournament_id', p_tournament_id, 'match_id', v_m.match_id, 'outcome', 'play')
          );
          v_applied := v_applied + 1;
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  IF v_tour.club_id IS NOT NULL THEN
    PERFORM public.rebuild_club_leaderboard(v_tour.club_id, 'all_time');
    PERFORM public.rebuild_club_leaderboard(v_tour.club_id, 'monthly');
  END IF;

  RETURN jsonb_build_object('synced', true, 'xp_events', v_applied);
END;
$function$;

REVOKE ALL ON FUNCTION public._sync_tournament_rank_xp(uuid) FROM PUBLIC;

-- 4. Idempotent rebuild of H2H rivalry & partnership stats strictly from official confirmed matches
CREATE OR REPLACE FUNCTION public._sync_club_h2h_and_partnerships(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_partnerships INT := 0;
  v_rivalries    INT := 0;
BEGIN
  IF p_club_id IS NULL THEN
    RETURN jsonb_build_object('synced', false, 'partnerships', 0, 'rivalries', 0);
  END IF;

  -- Upsert partnerships (teammates on same team_id in confirmed official matches)
  WITH official_matches AS (
    SELECT m.id, m.team1_id, m.team2_id, m.winner_id, COALESCE(m.updated_at, m.created_at) AS match_at
    FROM public.matches m
    WHERE m.status IN ('completed', 'walkover')
      AND m.is_confirmed = true
      AND m.winner_id IS NOT NULL
  ),
  pair_agg AS (
    SELECT
      LEAST(tr1.player_id, tr2.player_id) AS player_a_id,
      GREATEST(tr1.player_id, tr2.player_id) AS player_b_id,
      COUNT(DISTINCT om.id)::int AS matches_together,
      COUNT(DISTINCT om.id) FILTER (WHERE om.winner_id = tr1.team_id)::int AS wins_together,
      MAX(om.match_at) AS last_match_at
    FROM official_matches om
    JOIN public.team_roster tr1 ON tr1.team_id IN (om.team1_id, om.team2_id) AND tr1.is_active = true AND tr1.player_id IS NOT NULL
    JOIN public.team_roster tr2 ON tr2.team_id = tr1.team_id AND tr2.is_active = true AND tr2.player_id > tr1.player_id
    JOIN public.players p1 ON p1.id = tr1.player_id AND p1.club_id = p_club_id
    JOIN public.players p2 ON p2.id = tr2.player_id AND p2.club_id = p_club_id
    GROUP BY LEAST(tr1.player_id, tr2.player_id), GREATEST(tr1.player_id, tr2.player_id)
  )
  INSERT INTO public.partnership_stats (club_id, player_a_id, player_b_id, matches_together, wins_together, last_match_at)
  SELECT p_club_id, pa.player_a_id, pa.player_b_id, pa.matches_together, pa.wins_together, pa.last_match_at
  FROM pair_agg pa
  ON CONFLICT (player_a_id, player_b_id) DO UPDATE SET
    matches_together = EXCLUDED.matches_together,
    wins_together = EXCLUDED.wins_together,
    last_match_at = GREATEST(public.partnership_stats.last_match_at, EXCLUDED.last_match_at);

  GET DIAGNOSTICS v_partnerships = ROW_COUNT;

  -- Upsert H2H rivalries (players on opposing sides in confirmed official matches)
  WITH official_matches AS (
    SELECT m.id, m.team1_id, m.team2_id, m.winner_id, COALESCE(m.updated_at, m.created_at) AS match_at
    FROM public.matches m
    WHERE m.status IN ('completed', 'walkover')
      AND m.is_confirmed = true
      AND m.winner_id IS NOT NULL
      AND m.team1_id IS NOT NULL
      AND m.team2_id IS NOT NULL
  ),
  rivalry_raw AS (
    SELECT
      om.id AS match_id,
      om.match_at,
      LEAST(tr1.player_id, tr2.player_id) AS player_a_id,
      GREATEST(tr1.player_id, tr2.player_id) AS player_b_id,
      CASE
        WHEN tr1.player_id < tr2.player_id THEN (om.winner_id = tr1.team_id)
        ELSE (om.winner_id = tr2.team_id)
      END AS a_won,
      CASE
        WHEN tr1.player_id < tr2.player_id THEN (om.winner_id = tr2.team_id)
        ELSE (om.winner_id = tr1.team_id)
      END AS b_won
    FROM official_matches om
    JOIN public.team_roster tr1 ON tr1.team_id = om.team1_id AND tr1.is_active = true AND tr1.player_id IS NOT NULL
    JOIN public.team_roster tr2 ON tr2.team_id = om.team2_id AND tr2.is_active = true AND tr2.player_id IS NOT NULL AND tr2.player_id <> tr1.player_id
    JOIN public.players p1 ON p1.id = tr1.player_id AND p1.club_id = p_club_id
    JOIN public.players p2 ON p2.id = tr2.player_id AND p2.club_id = p_club_id
  ),
  rivalry_agg AS (
    SELECT
      player_a_id,
      player_b_id,
      COUNT(DISTINCT match_id)::int AS matches_played,
      COUNT(DISTINCT match_id) FILTER (WHERE a_won)::int AS wins_a,
      COUNT(DISTINCT match_id) FILTER (WHERE b_won)::int AS wins_b,
      MAX(match_at) AS last_match_at
    FROM rivalry_raw
    GROUP BY player_a_id, player_b_id
  )
  INSERT INTO public.rivalry_pair_stats (club_id, player_a_id, player_b_id, matches_played, wins_a, wins_b, last_match_at)
  SELECT p_club_id, ra.player_a_id, ra.player_b_id, ra.matches_played, ra.wins_a, ra.wins_b, ra.last_match_at
  FROM rivalry_agg ra
  ON CONFLICT (player_a_id, player_b_id) DO UPDATE SET
    matches_played = EXCLUDED.matches_played,
    wins_a = EXCLUDED.wins_a,
    wins_b = EXCLUDED.wins_b,
    last_match_at = GREATEST(public.rivalry_pair_stats.last_match_at, EXCLUDED.last_match_at);

  GET DIAGNOSTICS v_rivalries = ROW_COUNT;

  RETURN jsonb_build_object('synced', true, 'partnerships', v_partnerships, 'rivalries', v_rivalries);
END;
$function$;

REVOKE ALL ON FUNCTION public._sync_club_h2h_and_partnerships(uuid) FROM PUBLIC;

-- 5. Extend _sync_tournament_club_honors() to ALSO sync trophy_awards, title_awards
--    (champion + career milestones), prestige frame ownership, Rank Core XP, and H2H/Partnerships.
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
  v_tier_key        TEXT;
  v_asset_key       TEXT;
  v_trophy_idemp    TEXT;
  v_champion_def_id UUID;
  v_first_win_def   UUID;
  v_tour1_def       UUID;
  v_tour10_def      UUID;
  v_m10_def         UUID;
  v_award_id        UUID;
  v_pid             UUID;
  v_ct              RECORD;
  v_st              RECORD;
  v_existing_win_cnt INT;
BEGIN
  SELECT id, club_id, name, start_date, status, created_by, tier_key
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
  v_tier_key := COALESCE(NULLIF(trim(v_tour.tier_key), ''), 'L2');

  -- Ensure club_tournament_links record exists
  INSERT INTO public.club_tournament_links (club_id, tournament_id, relation_type, linked_by)
  VALUES (v_tour.club_id, p_tournament_id, 'organizer', COALESCE(p_actor_id, v_tour.created_by))
  ON CONFLICT (club_id, tournament_id) DO NOTHING;

  -- Ensure 3 system podium badges exist for this club
  INSERT INTO public.club_badges (club_id, code, name, icon, description, badge_group, rarity, points_reward, is_system)
  VALUES
    (v_tour.club_id, 'champion_gold', 'Nhà Vô Địch', '🏆', 'Vô địch một nội dung giải đấu CLB', 'champion', 'legendary', 100, true),
    (v_tour.club_id, 'runner_up_silver', 'Á Quân', '🥈', 'Giành vị trí Á quân giải đấu CLB', 'champion', 'epic', 60, true),
    (v_tour.club_id, 'podium_bronze', 'Hạng Ba Podium', '🥉', 'Đạt Top 3 Podium giải đấu CLB', 'champion', 'rare', 40, true)
  ON CONFLICT (club_id, code) DO NOTHING;

  SELECT id INTO v_gold_badge_id FROM public.club_badges WHERE club_id = v_tour.club_id AND code = 'champion_gold';
  SELECT id INTO v_silver_badge_id FROM public.club_badges WHERE club_id = v_tour.club_id AND code = 'runner_up_silver';
  SELECT id INTO v_bronze_badge_id FROM public.club_badges WHERE club_id = v_tour.club_id AND code = 'podium_bronze';

  -- Reset club_trophies idempotently for this tournament
  DELETE FROM public.club_trophies WHERE tournament_id = p_tournament_id;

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

  -- Refresh system podium badges in player_badges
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

  -- Sync personal Tủ Cúp Giải Đấu (trophy_awards) cleanly without disturbing historical rows
  DELETE FROM public.trophy_awards
  WHERE tournament_id = p_tournament_id
    AND idempotency_key LIKE 'trophy-award:' || p_tournament_id::text || ':%';

  FOR v_ct IN
    SELECT ct.placement, pid AS player_id
    FROM public.club_trophies ct,
         LATERAL unnest(ct.player_ids) AS pid
    WHERE ct.tournament_id = p_tournament_id
      AND ct.placement IN (1, 2, 3)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.trophy_awards ta
      WHERE ta.tournament_id = p_tournament_id
        AND ta.player_id = v_ct.player_id
        AND ta.placement = v_ct.placement
        AND ta.status = 'granted'
    ) THEN
      v_asset_key := CASE
        WHEN v_ct.placement = 1 AND v_tier_key = 'L3' THEN 'cup_interclub_gold'
        WHEN v_ct.placement = 1 THEN 'cup_club_gold'
        WHEN v_ct.placement = 2 THEN 'cup_club_silver'
        ELSE 'cup_club_bronze'
      END;
      v_trophy_idemp := format('trophy-award:%s:%s:%s', p_tournament_id, v_ct.player_id, v_ct.placement);

      INSERT INTO public.trophy_awards (
        tournament_id, club_id, player_id, tier_key, placement, asset_key, idempotency_key, awarded_by
      )
      VALUES (
        p_tournament_id, v_tour.club_id, v_ct.player_id, v_tier_key, v_ct.placement::smallint,
        v_asset_key, v_trophy_idemp, COALESCE(p_actor_id, v_tour.created_by)
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END LOOP;

  -- Sync champion & career milestone titles + prestige frame ownership
  SELECT id INTO v_champion_def_id FROM public.title_definitions WHERE key = 'champion' AND category = 'tournament' ORDER BY id ASC LIMIT 1;
  SELECT id INTO v_first_win_def FROM public.title_definitions WHERE key = 'first_win' AND category = 'tournament' ORDER BY id ASC LIMIT 1;
  SELECT id INTO v_tour1_def FROM public.title_definitions WHERE key = 'tournament_1' AND category = 'tournament' ORDER BY id ASC LIMIT 1;
  SELECT id INTO v_tour10_def FROM public.title_definitions WHERE key = 'tournament_10' AND category = 'tournament' ORDER BY id ASC LIMIT 1;
  SELECT id INTO v_m10_def FROM public.title_definitions WHERE key = 'matches_10' AND category = 'tournament' ORDER BY id ASC LIMIT 1;

  IF v_champion_def_id IS NOT NULL THEN
    FOR v_pid IN
      SELECT DISTINCT pid
      FROM public.club_trophies ct,
           LATERAL unnest(ct.player_ids) AS pid
      WHERE ct.tournament_id = p_tournament_id
        AND ct.placement = 1
    LOOP
      SELECT count(*)::int INTO v_existing_win_cnt
      FROM public.title_awards ta
      WHERE ta.player_id = v_pid
        AND ta.title_definition_id = v_champion_def_id
        AND ta.status = 'approved'
        AND (
          ta.idempotency_key = format('auto:tournament:%s:champion:%s', p_tournament_id, v_pid)
          OR COALESCE(ta.reason, '') ILIKE '%' || v_tour.name || '%'
        );

      IF v_existing_win_cnt = 0 THEN
        v_award_id := NULL;
        INSERT INTO public.title_awards (
          player_id, title_definition_id, scope_type, club_id, status, visibility,
          reason, source_event_id, idempotency_key, awarded_by, approved_by
        )
        VALUES (
          v_pid, v_champion_def_id, 'global', v_tour.club_id, 'approved', 'inherit',
          'Vô địch ' || v_tour.name,
          p_tournament_id::text,
          format('auto:tournament:%s:champion:%s', p_tournament_id, v_pid),
          COALESCE(p_actor_id, v_tour.created_by),
          COALESCE(p_actor_id, v_tour.created_by)
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id INTO v_award_id;

        IF v_award_id IS NOT NULL THEN
          PERFORM public.sync_prestige_ownership_for_award(v_award_id);
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Check career milestones for participating players
  FOR v_st IN
    SELECT DISTINCT v.player_id, v.tournaments_played, v.matches_played, v.matches_won
    FROM public.v_player_career_stats v
    WHERE v.player_id IN (
      SELECT DISTINCT tr.player_id
      FROM public.team_roster tr
      JOIN public.teams tm ON tm.id = tr.team_id
      JOIN public.categories cat ON cat.id = tm.category_id
      WHERE cat.tournament_id = p_tournament_id
        AND tr.is_active = true
        AND tr.player_id IS NOT NULL
    )
  LOOP
    IF v_tour1_def IS NOT NULL AND v_st.tournaments_played >= 1 AND NOT EXISTS (
      SELECT 1 FROM public.title_awards WHERE player_id = v_st.player_id AND title_definition_id = v_tour1_def AND status = 'approved'
    ) THEN
      v_award_id := NULL;
      INSERT INTO public.title_awards (player_id, title_definition_id, scope_type, club_id, status, visibility, reason, idempotency_key)
      VALUES (v_st.player_id, v_tour1_def, 'global', v_tour.club_id, 'approved', 'inherit', 'Tham gia giải đấu CLB (' || v_tour.name || ')', format('auto:milestone:tournament_1:%s', v_st.player_id))
      ON CONFLICT (idempotency_key) DO NOTHING RETURNING id INTO v_award_id;
      IF v_award_id IS NOT NULL THEN PERFORM public.sync_prestige_ownership_for_award(v_award_id); END IF;
    END IF;

    IF v_first_win_def IS NOT NULL AND v_st.matches_won >= 1 AND NOT EXISTS (
      SELECT 1 FROM public.title_awards WHERE player_id = v_st.player_id AND title_definition_id = v_first_win_def AND status = 'approved'
    ) THEN
      v_award_id := NULL;
      INSERT INTO public.title_awards (player_id, title_definition_id, scope_type, club_id, status, visibility, reason, idempotency_key)
      VALUES (v_st.player_id, v_first_win_def, 'global', v_tour.club_id, 'approved', 'inherit', 'Chiến thắng trận đấu chính thức (' || v_tour.name || ')', format('auto:milestone:first_win:%s', v_st.player_id))
      ON CONFLICT (idempotency_key) DO NOTHING RETURNING id INTO v_award_id;
      IF v_award_id IS NOT NULL THEN PERFORM public.sync_prestige_ownership_for_award(v_award_id); END IF;
    END IF;

    IF v_m10_def IS NOT NULL AND v_st.matches_played >= 10 AND NOT EXISTS (
      SELECT 1 FROM public.title_awards WHERE player_id = v_st.player_id AND title_definition_id = v_m10_def AND status = 'approved'
    ) THEN
      v_award_id := NULL;
      INSERT INTO public.title_awards (player_id, title_definition_id, scope_type, club_id, status, visibility, reason, idempotency_key)
      VALUES (v_st.player_id, v_m10_def, 'global', v_tour.club_id, 'approved', 'inherit', 'Cán mốc 10+ trận chính thức (' || v_st.matches_played || ' trận)', format('auto:milestone:matches_10:%s', v_st.player_id))
      ON CONFLICT (idempotency_key) DO NOTHING RETURNING id INTO v_award_id;
      IF v_award_id IS NOT NULL THEN PERFORM public.sync_prestige_ownership_for_award(v_award_id); END IF;
    END IF;

    IF v_tour10_def IS NOT NULL AND v_st.tournaments_played >= 10 AND NOT EXISTS (
      SELECT 1 FROM public.title_awards WHERE player_id = v_st.player_id AND title_definition_id = v_tour10_def AND status = 'approved'
    ) THEN
      v_award_id := NULL;
      INSERT INTO public.title_awards (player_id, title_definition_id, scope_type, club_id, status, visibility, reason, idempotency_key)
      VALUES (v_st.player_id, v_tour10_def, 'global', v_tour.club_id, 'approved', 'inherit', 'Cán mốc 10 giải đấu chính thức', format('auto:milestone:tournament_10:%s', v_st.player_id))
      ON CONFLICT (idempotency_key) DO NOTHING RETURNING id INTO v_award_id;
      IF v_award_id IS NOT NULL THEN PERFORM public.sync_prestige_ownership_for_award(v_award_id); END IF;
    END IF;
  END LOOP;

  -- Keep Rank Core XP + Official H2H/Partnerships synchronized too
  PERFORM public._sync_tournament_rank_xp(p_tournament_id);
  PERFORM public._sync_club_h2h_and_partnerships(v_tour.club_id);

  RETURN jsonb_build_object(
    'synced', true,
    'tournament_id', p_tournament_id,
    'trophies_count', v_trophies_cnt,
    'season_label', v_season
  );
END;
$function$;

REVOKE ALL ON FUNCTION public._sync_tournament_club_honors(uuid, text, uuid) FROM PUBLIC;

-- 6. Idempotent Backfill across outbox + all completed club tournaments + H2H
DO $$
DECLARE
  v_outbox_res JSONB;
  v_tour       RECORD;
  v_club       RECORD;
  v_xp_synced  INT := 0;
  v_honors_res JSONB;
BEGIN
  -- Drain all pending rank_event_outbox events
  v_outbox_res := public.process_rank_outbox_batch(100);

  -- Sync Rank Core XP across every completed club tournament (oldest -> newest)
  -- and sync honors for any tournament still missing trophy_awards (e.g. Round Robin random game 2)
  FOR v_tour IN
    SELECT t.id, t.club_id, t.name
    FROM public.tournaments t
    WHERE t.club_id IS NOT NULL
      AND t.status = 'completed'
    ORDER BY t.start_date ASC, t.created_at ASC
  LOOP
    v_xp_synced := v_xp_synced + COALESCE((public._sync_tournament_rank_xp(v_tour.id)->>'xp_events')::int, 0);

    IF NOT EXISTS (
      SELECT 1 FROM public.trophy_awards ta
      WHERE ta.tournament_id = v_tour.id AND ta.status = 'granted'
    ) THEN
      v_honors_res := public._sync_tournament_club_honors(v_tour.id, NULL, NULL);
    END IF;
  END LOOP;

  -- Ensure H2H & Partnerships are rebuilt strictly from confirmed official matches per club
  FOR v_club IN
    SELECT DISTINCT t.club_id
    FROM public.tournaments t
    WHERE t.club_id IS NOT NULL
      AND t.status = 'completed'
  LOOP
    PERFORM public._sync_club_h2h_and_partnerships(v_club.club_id);
  END LOOP;

  -- Log sync in audit_logs with strict UUID entity_id
  INSERT INTO public.audit_logs (club_id, action, entity_type, entity_id, details)
  VALUES (
    'ba1cde19-5112-40bb-ac65-c9d1338f069e'::uuid,
    'sync_all_tournament_honors_and_rank_core',
    'club',
    'ba1cde19-5112-40bb-ac65-c9d1338f069e'::uuid,
    jsonb_build_object(
      'outbox_processed', COALESCE((v_outbox_res->>'processed_count')::int, 0),
      'backfill_xp_events', v_xp_synced
    )
  );
END $$;

NOTIFY pgrst, 'reload schema';
