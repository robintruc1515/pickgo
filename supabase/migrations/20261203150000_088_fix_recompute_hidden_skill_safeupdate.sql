-- Migration 088: Fix pg_safeupdate compatibility in recompute_hidden_skill_from_verified_matches
-- When match_score_revisions triggers recompute_hidden_skill_from_verified_matches() from an
-- authenticated PostgREST session, pg_safeupdate requires WHERE clauses on DELETE and UPDATE.

CREATE OR REPLACE FUNCTION public.recompute_hidden_skill_from_verified_matches()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_m_rec RECORD;
  v_c_rec RECORD;
  v_processed INT := 0;
BEGIN
  PERFORM set_config('pickgo.allow_recompute', 'true', true);

  -- Reset ledger & match-derived ratings cleanly while preserving onboarding initial_tier_source
  DELETE FROM public.player_hidden_rating_ledger WHERE true;
  DELETE FROM public.club_top_tier_honors WHERE true;

  UPDATE public.player_hidden_ratings
  SET
    hidden_mmr = CASE
      WHEN initial_tier_source = 'onboarding_self_select' THEN public._hidden_skill_start_mmr(current_tier)
      ELSE 1000.00
    END,
    reliability_score = 1.00,
    current_tier = CASE
      WHEN initial_tier_source = 'onboarding_self_select' THEN current_tier
      ELSE 'tier_3'
    END,
    verified_matches_count = 0,
    distinct_peers_count = 0,
    last_match_at = NULL,
    updated_at = now()
  WHERE true;

  -- Seed all existing players that don't yet have a hidden rating row
  INSERT INTO public.player_hidden_ratings (
    player_id, club_id, profile_id, policy_version, hidden_mmr, reliability_score, current_tier, initial_tier_source
  )
  SELECT
    p.id,
    p.club_id,
    p.profile_id,
    1,
    1000.00,
    1.00,
    'tier_3',
    'ghost_default'
  FROM public.players p
  ON CONFLICT (player_id) DO NOTHING;

  -- Replay all verified/completed matches chronologically
  FOR v_m_rec IN
    SELECT m.id
    FROM public.matches m
    WHERE m.status::TEXT = 'completed'
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
    ORDER BY
      COALESCE(m.completed_at, m.created_at) ASC,
      COALESCE(m.round, 0) ASC,
      COALESCE(m.match_index, 0) ASC,
      m.id ASC
  LOOP
    IF public._hidden_skill_apply_match_internal(v_m_rec.id, 'backfill_replay', false) THEN
      v_processed := v_processed + 1;
    END IF;
  END LOOP;

  -- Ensure every player has a public-safe badge row
  INSERT INTO public.player_skill_badges (
    player_id, profile_id, club_id, tier_code, tier_name, tier_order, updated_at
  )
  SELECT
    r.player_id,
    r.profile_id,
    r.club_id,
    r.current_tier,
    public._hidden_skill_tier_name(r.current_tier),
    public._hidden_skill_tier_order(r.current_tier),
    now()
  FROM public.player_hidden_ratings r
  ON CONFLICT (player_id) DO UPDATE SET
    profile_id = COALESCE(EXCLUDED.profile_id, public.player_skill_badges.profile_id),
    club_id = COALESCE(EXCLUDED.club_id, public.player_skill_badges.club_id),
    tier_code = EXCLUDED.tier_code,
    tier_name = EXCLUDED.tier_name,
    tier_order = EXCLUDED.tier_order,
    updated_at = now();

  -- Refresh Top 1-2-3 per club
  FOR v_c_rec IN SELECT DISTINCT club_id FROM public.player_hidden_ratings WHERE club_id IS NOT NULL
  LOOP
    PERFORM public._hidden_skill_refresh_club_top(v_c_rec.club_id, false);
  END LOOP;

  PERFORM set_config('pickgo.allow_recompute', 'false', true);

  RETURN jsonb_build_object(
    'processed_matches', v_processed,
    'players_rated', (SELECT count(*) FROM public.player_hidden_ratings),
    'club_top_honors', (SELECT count(*) FROM public.club_top_tier_honors)
  );
END;
$function$;
