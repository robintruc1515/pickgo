-- =============================================================================
-- Migration 118: Unify Podium Single Source of Truth (Additive-Only)
-- =============================================================================
-- Fixes mismatch between Legends Wall (club_trophies) and Hồ sơ phong độ /
-- Thẻ Phong Độ 9:16 (get_player_personal_form_stats / trophy_awards):
--   1. Adds composite indexes on trophy_awards & club_trophies.
--   2. Creates canonical deduplicated view public.v_official_player_podiums
--      combining trophy_awards (granted) + club_trophies for completed
--      official tournaments (STRICTLY excludes water_matches / scar_matches).
--   3. Adds idempotent sync helper _sync_missing_trophy_awards_from_club_trophies
--      + AFTER INSERT/UPDATE trigger on public.club_trophies so future writes
--      never drift between Legends Wall, Tủ Cúp Giải Đấu, and Hồ sơ phong độ.
--   4. Upgrades public.get_player_personal_form_stats to read BOTH podium KPIs
--      (podium_seasons_count, gold_count, silver_count, bronze_count) AND
--      season_bars.final_rank from public.v_official_player_podiums.
--   5. Backfills missing historical trophy_awards & champion titles idempotently
--      for Gáy Sớm Team (e.g. Úu Lan M1/M3/M4/M5, Mận M3, Khánh M5) and any
--      other completed club tournaments without spamming Honor Reveal.
-- =============================================================================

-- 1A. Additive Indexes
CREATE INDEX IF NOT EXISTS idx_trophy_awards_tour_player_placement
  ON public.trophy_awards (tournament_id, player_id, placement)
  WHERE status = 'granted';

CREATE INDEX IF NOT EXISTS idx_club_trophies_club_tour
  ON public.club_trophies (club_id, tournament_id);

-- 1B. Canonical Single-Source-of-Truth View: public.v_official_player_podiums
CREATE OR REPLACE VIEW public.v_official_player_podiums
WITH (security_invoker = true) AS
SELECT
  dedup.club_id,
  dedup.tournament_id,
  dedup.player_id,
  pl.profile_id,
  dedup.placement,
  dedup.tier_key,
  dedup.awarded_at,
  dedup.tournament_name
FROM (
  SELECT DISTINCT ON (u.tournament_id, u.player_id, u.placement)
    u.club_id,
    u.tournament_id,
    u.player_id,
    u.placement,
    u.tier_key,
    u.awarded_at,
    u.tournament_name
  FROM (
    SELECT
      COALESCE(ta.club_id, t.club_id) AS club_id,
      ta.tournament_id,
      ta.player_id,
      ta.placement::SMALLINT AS placement,
      ta.tier_key,
      ta.awarded_at,
      t.name AS tournament_name,
      1 AS source_priority
    FROM public.trophy_awards ta
    JOIN public.tournaments t ON t.id = ta.tournament_id
    WHERE ta.status = 'granted'
      AND ta.placement IN (1, 2, 3)
      AND t.status = 'completed'

    UNION ALL

    SELECT
      COALESCE(ct.club_id, t.club_id) AS club_id,
      ct.tournament_id,
      pid AS player_id,
      ct.placement::SMALLINT AS placement,
      COALESCE(NULLIF(trim(t.tier_key), ''), 'L2') AS tier_key,
      ct.awarded_at,
      t.name AS tournament_name,
      2 AS source_priority
    FROM public.club_trophies ct
    CROSS JOIN LATERAL unnest(ct.player_ids) AS pid
    JOIN public.tournaments t ON t.id = ct.tournament_id
    WHERE ct.placement IN (1, 2, 3)
      AND t.status = 'completed'
  ) u
  ORDER BY u.tournament_id, u.player_id, u.placement, u.source_priority ASC, u.awarded_at ASC NULLS LAST
) dedup
LEFT JOIN public.players pl ON pl.id = dedup.player_id;

GRANT SELECT ON public.v_official_player_podiums TO authenticated, anon;

-- 1C. Idempotent Sync Helper: _sync_missing_trophy_awards_from_club_trophies
CREATE OR REPLACE FUNCTION public._sync_missing_trophy_awards_from_club_trophies(
  p_tournament_id UUID DEFAULT NULL,
  p_suppress_celebrations BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row               RECORD;
  v_p1                RECORD;
  v_tier_key          TEXT;
  v_asset_key         TEXT;
  v_awarded_at        TIMESTAMPTZ;
  v_new_trophy_id     UUID;
  v_new_title_id      UUID;
  v_champion_def_id   UUID;
  v_champ_target      INT;
  v_champ_have        INT;
  v_i                 INT;
  v_inserted_trophies INT := 0;
  v_inserted_titles   INT := 0;
BEGIN
  -- Part 1: Backfill missing trophy_awards rows from official completed club_trophies
  FOR v_row IN
    SELECT DISTINCT
      ct.club_id,
      ct.tournament_id,
      pid AS player_id,
      ct.placement::smallint AS placement,
      ct.awarded_at AS ct_awarded_at,
      t.tier_key,
      t.start_date,
      t.created_at AS tour_created_at,
      t.created_by
    FROM public.club_trophies ct
    CROSS JOIN LATERAL unnest(ct.player_ids) AS pid
    JOIN public.tournaments t ON t.id = ct.tournament_id
    JOIN public.players pl ON pl.id = pid
    WHERE t.status = 'completed'
      AND ct.placement IN (1, 2, 3)
      AND (p_tournament_id IS NULL OR ct.tournament_id = p_tournament_id)
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.trophy_awards ta
      WHERE ta.tournament_id = v_row.tournament_id
        AND ta.player_id = v_row.player_id
        AND ta.placement = v_row.placement
        AND ta.status = 'granted'
    ) THEN
      v_tier_key := COALESCE(NULLIF(trim(v_row.tier_key), ''), 'L2');
      v_asset_key := CASE
        WHEN v_row.placement = 1 AND v_tier_key = 'L3' THEN 'cup_interclub_gold'
        WHEN v_row.placement = 1 THEN 'cup_club_gold'
        WHEN v_row.placement = 2 THEN 'cup_club_silver'
        ELSE 'cup_club_bronze'
      END;
      v_awarded_at := COALESCE(
        v_row.ct_awarded_at,
        CASE WHEN v_row.start_date IS NOT NULL THEN (v_row.start_date::text || 'T11:00:00+00:00')::timestamptz ELSE NULL END,
        v_row.tour_created_at,
        now()
      );

      v_new_trophy_id := NULL;
      INSERT INTO public.trophy_awards (
        tournament_id, club_id, player_id, tier_key, placement, asset_key,
        visibility, status, idempotency_key, awarded_by, awarded_at
      )
      VALUES (
        v_row.tournament_id,
        v_row.club_id,
        v_row.player_id,
        v_tier_key,
        v_row.placement,
        v_asset_key,
        'inherit',
        'granted',
        format('sync:club-trophy:%s:%s:%s', v_row.tournament_id, v_row.player_id, v_row.placement),
        v_row.created_by,
        v_awarded_at
      )
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id INTO v_new_trophy_id;

      IF v_new_trophy_id IS NOT NULL THEN
        v_inserted_trophies := v_inserted_trophies + 1;
        IF p_suppress_celebrations THEN
          UPDATE public.celebration_events
          SET status = 'skipped'
          WHERE source_type = 'trophy_award'
            AND reward_id = v_new_trophy_id
            AND status = 'pending';
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- Part 2: Ensure champion title count matches distinct official Gold tournaments
  SELECT id INTO v_champion_def_id
  FROM public.title_definitions
  WHERE key = 'champion'
    AND category = 'tournament'
  ORDER BY id ASC
  LIMIT 1;

  IF v_champion_def_id IS NOT NULL THEN
    FOR v_p1 IN
      SELECT
        vp.player_id,
        (ARRAY_AGG(vp.club_id ORDER BY vp.awarded_at DESC NULLS LAST))[1] AS club_id
      FROM public.v_official_player_podiums vp
      WHERE vp.placement = 1
        AND (p_tournament_id IS NULL OR vp.tournament_id = p_tournament_id)
      GROUP BY vp.player_id
    LOOP
      SELECT COUNT(DISTINCT vp2.tournament_id)::INT
      INTO v_champ_target
      FROM public.v_official_player_podiums vp2
      WHERE vp2.player_id = v_p1.player_id
        AND vp2.placement = 1;

      SELECT COUNT(*)::INT
      INTO v_champ_have
      FROM public.title_awards ta
      WHERE ta.player_id = v_p1.player_id
        AND ta.title_definition_id = v_champion_def_id
        AND ta.status = 'approved';

      IF v_champ_target > v_champ_have THEN
        FOR v_i IN (v_champ_have + 1)..v_champ_target LOOP
          v_new_title_id := NULL;
          INSERT INTO public.title_awards (
            player_id, title_definition_id, scope_type, club_id, status,
            visibility, reason, awarded_at, idempotency_key
          )
          VALUES (
            v_p1.player_id,
            v_champion_def_id,
            'global',
            v_p1.club_id,
            'approved',
            'inherit',
            format('Vô địch giải đấu CLB (lần %s)', v_i),
            now(),
            format('sync:podium-champion:%s:%s', v_p1.player_id, v_i)
          )
          ON CONFLICT (idempotency_key) DO NOTHING
          RETURNING id INTO v_new_title_id;

          IF v_new_title_id IS NOT NULL THEN
            v_inserted_titles := v_inserted_titles + 1;
            PERFORM public.sync_prestige_ownership_for_award(v_new_title_id);
            IF p_suppress_celebrations THEN
              UPDATE public.celebration_events
              SET status = 'skipped'
              WHERE source_type = 'title_award'
                AND reward_id = v_new_title_id
                AND status = 'pending';
            END IF;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'inserted_trophies', v_inserted_trophies,
    'inserted_champion_titles', v_inserted_titles
  );
END;
$$;

REVOKE ALL ON FUNCTION public._sync_missing_trophy_awards_from_club_trophies(UUID, BOOLEAN) FROM PUBLIC;

-- 1D. Automatic Trigger on public.club_trophies (Prevents Future Drift)
CREATE OR REPLACE FUNCTION public.trg_fn_sync_trophy_awards_from_club_trophies()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour       RECORD;
  v_pid        UUID;
  v_tier_key   TEXT;
  v_asset_key  TEXT;
  v_awarded_at TIMESTAMPTZ;
BEGIN
  IF NEW.placement NOT IN (1, 2, 3)
     OR NEW.player_ids IS NULL
     OR array_length(NEW.player_ids, 1) IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT status, tier_key, start_date, created_at, created_by
  INTO v_tour
  FROM public.tournaments
  WHERE id = NEW.tournament_id;

  IF NOT FOUND OR v_tour.status <> 'completed' THEN
    RETURN NEW;
  END IF;

  v_tier_key := COALESCE(NULLIF(trim(v_tour.tier_key), ''), 'L2');
  v_asset_key := CASE
    WHEN NEW.placement = 1 AND v_tier_key = 'L3' THEN 'cup_interclub_gold'
    WHEN NEW.placement = 1 THEN 'cup_club_gold'
    WHEN NEW.placement = 2 THEN 'cup_club_silver'
    ELSE 'cup_club_bronze'
  END;
  v_awarded_at := COALESCE(
    NEW.awarded_at,
    CASE WHEN v_tour.start_date IS NOT NULL THEN (v_tour.start_date::text || 'T11:00:00+00:00')::timestamptz ELSE NULL END,
    v_tour.created_at,
    now()
  );

  FOR v_pid IN
    SELECT DISTINCT pid
    FROM unnest(NEW.player_ids) AS pid
    JOIN public.players pl ON pl.id = pid
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.trophy_awards ta
      WHERE ta.tournament_id = NEW.tournament_id
        AND ta.player_id = v_pid
        AND ta.placement = NEW.placement
        AND ta.status = 'granted'
    ) THEN
      INSERT INTO public.trophy_awards (
        tournament_id, club_id, player_id, tier_key, placement, asset_key,
        visibility, status, idempotency_key, awarded_by, awarded_at
      )
      VALUES (
        NEW.tournament_id,
        NEW.club_id,
        v_pid,
        v_tier_key,
        NEW.placement::smallint,
        v_asset_key,
        'inherit',
        'granted',
        format('trophy-award:%s:%s:%s', NEW.tournament_id, v_pid, NEW.placement),
        v_tour.created_by,
        v_awarded_at
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_trophy_awards_from_club_trophies ON public.club_trophies;
CREATE TRIGGER trg_sync_trophy_awards_from_club_trophies
  AFTER INSERT OR UPDATE OF player_ids, placement ON public.club_trophies
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_sync_trophy_awards_from_club_trophies();

-- 1E. Upgrade public.get_player_personal_form_stats to use public.v_official_player_podiums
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

  -- Podium counts from unified canonical Single Source of Truth (v_official_player_podiums)
  WITH player_podiums AS (
    SELECT DISTINCT vp.tournament_id, vp.placement
    FROM public.v_official_player_podiums vp
    WHERE vp.placement IN (1, 2, 3)
      AND (
        vp.player_id = p_player_id
        OR (v_p.profile_id IS NOT NULL AND vp.profile_id = v_p.profile_id)
      )
      AND (p_club_id IS NULL OR vp.club_id = p_club_id)
      AND (v_season_filter IS NULL OR vp.tournament_id = v_season_filter)
  )
  SELECT
    COUNT(DISTINCT tournament_id)::INT,
    COUNT(*) FILTER (WHERE placement = 1)::INT,
    COUNT(*) FILTER (WHERE placement = 2)::INT,
    COUNT(*) FILTER (WHERE placement = 3)::INT
  INTO v_podium_seasons, v_gold, v_silver, v_bronze
  FROM player_podiums;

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
        SELECT MIN(vp.placement)::INT
        FROM public.v_official_player_podiums vp
        WHERE vp.tournament_id = t.id
          AND vp.placement IN (1, 2, 3)
          AND (
            vp.player_id = p_player_id
            OR (v_p.profile_id IS NOT NULL AND vp.profile_id = v_p.profile_id)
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

-- 1F. Run Idempotent Historical Backfill & Audit Log
DO $$
DECLARE
  v_res JSONB;
BEGIN
  v_res := public._sync_missing_trophy_awards_from_club_trophies(NULL, true);

  INSERT INTO public.audit_logs (club_id, action, entity_type, entity_id, details)
  VALUES (
    'ba1cde19-5112-40bb-ac65-c9d1338f069e'::uuid,
    'unify_podium_single_source_of_truth',
    'club',
    'ba1cde19-5112-40bb-ac65-c9d1338f069e'::uuid,
    COALESCE(v_res, '{}'::jsonb)
  );
END $$;

NOTIFY pgrst, 'reload schema';
