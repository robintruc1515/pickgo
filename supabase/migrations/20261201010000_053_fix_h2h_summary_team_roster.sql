-- Migration 053: Fix get_player_h2h_summary to query team_roster (players.id) (Additive-Only)
-- team_players.player_id references profiles(id), whereas v_my_pids / v_target_pids
-- are players(id). Using team_roster ensures H2H & Co-op stats match all confirmed matches.

CREATE OR REPLACE FUNCTION public.get_player_h2h_summary(
  p_target_user_id UUID
)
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

  WITH my_teams AS (
    SELECT DISTINCT team_id FROM public.team_roster WHERE player_id = ANY(v_my_pids)
  ),
  target_teams AS (
    SELECT DISTINCT team_id FROM public.team_roster WHERE player_id = ANY(v_target_pids)
  ),
  h2h_matches AS (
    SELECT
      m.id,
      m.completed_at,
      t.name AS tournament_name,
      CASE
        WHEN EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team1_id) THEN m.team1_id
        ELSE m.team2_id
      END AS my_team_id,
      m.winner_id
    FROM public.matches m
    LEFT JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.winner_id IS NOT NULL
      AND m.is_confirmed = true
      AND (
        (EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team1_id)
         AND EXISTS (SELECT 1 FROM target_teams tt WHERE tt.team_id = m.team2_id))
        OR
        (EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team2_id)
         AND EXISTS (SELECT 1 FROM target_teams tt WHERE tt.team_id = m.team1_id))
      )
  )
  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE winner_id = my_team_id)::int,
    COUNT(*) FILTER (WHERE winner_id <> my_team_id)::int
  INTO v_h2h_total, v_my_wins, v_target_wins
  FROM h2h_matches;

  WITH shared_teams AS (
    SELECT DISTINCT tr1.team_id
    FROM public.team_roster tr1
    JOIN public.team_roster tr2 ON tr2.team_id = tr1.team_id
    WHERE tr1.player_id = ANY(v_my_pids)
      AND tr2.player_id = ANY(v_target_pids)
  )
  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE m.winner_id IN (SELECT team_id FROM shared_teams))::int
  INTO v_coop_total, v_coop_wins
  FROM public.matches m
  WHERE m.winner_id IS NOT NULL
    AND m.is_confirmed = true
    AND (m.team1_id IN (SELECT team_id FROM shared_teams) OR m.team2_id IN (SELECT team_id FROM shared_teams));

  WITH my_teams AS (
    SELECT DISTINCT team_id FROM public.team_roster WHERE player_id = ANY(v_my_pids)
  ),
  target_teams AS (
    SELECT DISTINCT team_id FROM public.team_roster WHERE player_id = ANY(v_target_pids)
  ),
  recent AS (
    SELECT
      m.id,
      m.completed_at,
      t.name AS tournament_name,
      (m.winner_id = CASE
        WHEN EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team1_id) THEN m.team1_id
        ELSE m.team2_id
      END) AS i_won
    FROM public.matches m
    LEFT JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.winner_id IS NOT NULL
      AND m.is_confirmed = true
      AND (
        (EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team1_id)
         AND EXISTS (SELECT 1 FROM target_teams tt WHERE tt.team_id = m.team2_id))
        OR
        (EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team2_id)
         AND EXISTS (SELECT 1 FROM target_teams tt WHERE tt.team_id = m.team1_id))
      )
    ORDER BY m.completed_at DESC NULLS LAST
    LIMIT 5
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'match_id', r.id,
    'completed_at', r.completed_at,
    'tournament_name', COALESCE(r.tournament_name, 'Trận đấu CLB'),
    'i_won', r.i_won
  )), '[]'::jsonb)
  INTO v_recent
  FROM recent r;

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

NOTIFY pgrst, 'reload schema';
