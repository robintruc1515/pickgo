-- ============================================================================
-- Migration 081: Merge Ghost Player "Hưng" -> "Hưng HD" (Gáy Sớm Team)
-- - Preserves historical player_id (5f1a5b70-4e59-40e3-8713-3e96c34ae66f)
-- - Links to authenticated profile (e8a3693d-4e68-43b0-a9d8-aaa752102d88)
-- - Updates team_roster, club_leaderboard_entries, hidden ratings, badges & top honors
-- - Writes audit_logs entry (action = 'merge_ghost_player')
-- ============================================================================

DO $$
DECLARE
  v_club_id UUID := 'ba1cde19-5112-40bb-ac65-c9d1338f069e';
  v_ghost_player_id UUID := '5f1a5b70-4e59-40e3-8713-3e96c34ae66f';
  v_target_user_id UUID := 'e8a3693d-4e68-43b0-a9d8-aaa752102d88';
BEGIN
  IF EXISTS (SELECT 1 FROM public.players WHERE id = v_ghost_player_id)
     AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_target_user_id) THEN

    UPDATE public.players
    SET
      profile_id = v_target_user_id,
      name = 'Hưng HD',
      updated_at = now()
    WHERE id = v_ghost_player_id;

    UPDATE public.team_roster
    SET
      profile_id = v_target_user_id,
      player_name = 'Hưng HD'
    WHERE player_id = v_ghost_player_id;

    UPDATE public.club_leaderboard_entries
    SET
      user_id = v_target_user_id,
      display_name = 'Hưng HD',
      updated_at = now()
    WHERE player_id = v_ghost_player_id;

    UPDATE public.player_hidden_ratings
    SET
      profile_id = v_target_user_id,
      updated_at = now()
    WHERE player_id = v_ghost_player_id;

    UPDATE public.player_skill_badges
    SET
      profile_id = v_target_user_id,
      updated_at = now()
    WHERE player_id = v_ghost_player_id;

    UPDATE public.club_top_tier_honors
    SET
      profile_id = v_target_user_id,
      updated_at = now()
    WHERE player_id = v_ghost_player_id;

    INSERT INTO public.audit_logs (
      club_id,
      actor_id,
      action,
      entity_type,
      entity_id,
      details
    )
    VALUES (
      v_club_id,
      v_target_user_id,
      'merge_ghost_player',
      'player',
      v_ghost_player_id,
      jsonb_build_object(
        'from_ghost_name', 'Hưng',
        'to_display_name', 'Hưng HD',
        'target_user_id', v_target_user_id,
        'preserved_player_id', v_ghost_player_id
      )
    );
  END IF;
END;
$$;

SELECT public.recompute_hidden_skill_from_verified_matches();

NOTIFY pgrst, 'reload schema';
