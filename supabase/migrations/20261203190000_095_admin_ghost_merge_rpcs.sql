-- Migration 095: Platform Super Admin Ghost Player Merge RPCs
-- 100% additive-only. Allows Super Admin (/admin) to inspect unlinked Ghost players
-- and atomically merge them into a real PickGo member account while preserving
-- historical player_id, stats, trophies, titles, blacklists, and club leaderboard.

-- ============================================================================
-- 1. RPC: admin_list_ghost_players
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_list_ghost_players(
  p_search TEXT DEFAULT NULL,
  p_club_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 30,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_search TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_total INTEGER := 0;
  v_items JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  WITH base AS (
    SELECT
      pl.id AS player_id,
      pl.name,
      pl.club_id,
      c.name AS club_name,
      pl.gender::text AS gender,
      pl.phone,
      pl.dupr_rating,
      pl.created_at,
      COALESCE(vcs.tournaments_played, 0)::int AS tournaments_played,
      COALESCE(vcs.matches_played, 0)::int AS matches_played,
      COALESCE(vcs.matches_won, 0)::int AS matches_won,
      COALESCE(vcs.win_rate, 0) AS win_rate,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.trophy_awards ta
        WHERE ta.player_id = pl.id AND ta.status = 'granted'
      ), 0) AS trophy_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.team_roster tr
        WHERE tr.player_id = pl.id
      ), 0) AS team_roster_count
    FROM public.players pl
    JOIN public.clubs c ON c.id = pl.club_id
    LEFT JOIN public.v_player_career_stats vcs ON vcs.player_id = pl.id
    WHERE pl.profile_id IS NULL
      AND (p_club_id IS NULL OR pl.club_id = p_club_id)
      AND (
        v_search IS NULL
        OR pl.name ILIKE '%' || v_search || '%'
        OR c.name ILIKE '%' || v_search || '%'
        OR COALESCE(pl.phone, '') ILIKE '%' || v_search || '%'
      )
  )
  SELECT COUNT(*)::int INTO v_total FROM base;

  WITH base AS (
    SELECT
      pl.id AS player_id,
      pl.name,
      pl.club_id,
      c.name AS club_name,
      pl.gender::text AS gender,
      pl.phone,
      pl.dupr_rating,
      pl.created_at,
      COALESCE(vcs.tournaments_played, 0)::int AS tournaments_played,
      COALESCE(vcs.matches_played, 0)::int AS matches_played,
      COALESCE(vcs.matches_won, 0)::int AS matches_won,
      COALESCE(vcs.win_rate, 0) AS win_rate,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.trophy_awards ta
        WHERE ta.player_id = pl.id AND ta.status = 'granted'
      ), 0) AS trophy_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.team_roster tr
        WHERE tr.player_id = pl.id
      ), 0) AS team_roster_count
    FROM public.players pl
    JOIN public.clubs c ON c.id = pl.club_id
    LEFT JOIN public.v_player_career_stats vcs ON vcs.player_id = pl.id
    WHERE pl.profile_id IS NULL
      AND (p_club_id IS NULL OR pl.club_id = p_club_id)
      AND (
        v_search IS NULL
        OR pl.name ILIKE '%' || v_search || '%'
        OR c.name ILIKE '%' || v_search || '%'
        OR COALESCE(pl.phone, '') ILIKE '%' || v_search || '%'
      )
    ORDER BY COALESCE(vcs.matches_played, 0) DESC, COALESCE(vcs.tournaments_played, 0) DESC, pl.created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(base)), '[]'::jsonb)
  INTO v_items
  FROM base;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_ghost_players(TEXT, UUID, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_ghost_players(TEXT, UUID, INTEGER, INTEGER) TO authenticated;

-- ============================================================================
-- 2. RPC: admin_merge_ghost_player (Atomic, Preserves Historical player_id)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_merge_ghost_player(
  p_ghost_player_id UUID,
  p_target_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_ghost RECORD;
  v_target RECORD;
  v_target_name TEXT;
  v_dup_player_id UUID;
  v_stats RECORD;
  v_td_t1 UUID;
  v_td_fw UUID;
  v_td_m10 UUID;
  v_frame_id UUID;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_ghost_player_id IS NULL OR p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_MERGE_PARAMETERS';
  END IF;

  -- Lock Ghost player row
  SELECT id, club_id, profile_id, name
  INTO v_ghost
  FROM public.players
  WHERE id = p_ghost_player_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'GHOST_PLAYER_NOT_FOUND';
  END IF;

  IF v_ghost.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_LINKED';
  END IF;

  -- Lock target profile row
  SELECT
    p.id,
    COALESCE(NULLIF(TRIM(p.display_name), ''), NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.name), ''), 'Thành viên PickGo') AS resolved_name,
    p.is_suspended
  INTO v_target
  FROM public.profiles p
  WHERE p.id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TARGET_USER_NOT_FOUND';
  END IF;

  v_target_name := v_target.resolved_name;

  -- Handle duplicate player row for same (club_id, profile_id) if one was auto-created on sign-up
  SELECT id INTO v_dup_player_id
  FROM public.players
  WHERE club_id = v_ghost.club_id
    AND profile_id = p_target_user_id
    AND id <> p_ghost_player_id
  LIMIT 1
  FOR UPDATE;

  IF v_dup_player_id IS NOT NULL THEN
    -- Move any references from duplicate player -> historical ghost player_id
    UPDATE public.team_roster
    SET player_id = p_ghost_player_id, profile_id = p_target_user_id, player_name = v_target_name
    WHERE player_id = v_dup_player_id;

    UPDATE public.team_players
    SET player_id = p_ghost_player_id
    WHERE player_id = v_dup_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.team_players tp2
        WHERE tp2.team_id = public.team_players.team_id
          AND tp2.player_id = p_ghost_player_id
      );

    DELETE FROM public.team_players WHERE player_id = v_dup_player_id;

    UPDATE public.trophy_awards
    SET player_id = p_ghost_player_id
    WHERE player_id = v_dup_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.trophy_awards ta2
        WHERE ta2.tournament_id = public.trophy_awards.tournament_id
          AND ta2.player_id = p_ghost_player_id
          AND ta2.placement = public.trophy_awards.placement
      );

    DELETE FROM public.trophy_awards WHERE player_id = v_dup_player_id;

    UPDATE public.title_awards
    SET player_id = p_ghost_player_id
    WHERE player_id = v_dup_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.title_awards ta2
        WHERE ta2.player_id = p_ghost_player_id
          AND ta2.title_definition_id = public.title_awards.title_definition_id
      );

    DELETE FROM public.title_awards WHERE player_id = v_dup_player_id;

    UPDATE public.player_unlocked_frames
    SET player_id = p_ghost_player_id
    WHERE player_id = v_dup_player_id
      AND NOT EXISTS (
        SELECT 1 FROM public.player_unlocked_frames f2
        WHERE f2.player_id = p_ghost_player_id
          AND f2.frame_id = public.player_unlocked_frames.frame_id
      );

    DELETE FROM public.player_unlocked_frames WHERE player_id = v_dup_player_id;

    UPDATE public.club_pair_blacklists
    SET player_a_id = p_ghost_player_id
    WHERE player_a_id = v_dup_player_id;

    UPDATE public.club_pair_blacklists
    SET player_b_id = p_ghost_player_id
    WHERE player_b_id = v_dup_player_id;

    DELETE FROM public.club_leaderboard_entries WHERE player_id = v_dup_player_id;
    DELETE FROM public.player_hidden_ratings WHERE player_id = v_dup_player_id;
    DELETE FROM public.player_skill_badges WHERE player_id = v_dup_player_id;
    DELETE FROM public.club_top_tier_honors WHERE player_id = v_dup_player_id;

    -- Remove now-empty duplicate player row so unique (club_id, profile_id) stays clean
    DELETE FROM public.players WHERE id = v_dup_player_id;
  END IF;

  -- Link historical Ghost player_id -> target user profile
  UPDATE public.players
  SET
    profile_id = p_target_user_id,
    name = v_target_name,
    updated_at = now()
  WHERE id = p_ghost_player_id;

  UPDATE public.team_roster
  SET
    profile_id = p_target_user_id,
    player_name = v_target_name
  WHERE player_id = p_ghost_player_id;

  UPDATE public.club_leaderboard_entries
  SET
    user_id = p_target_user_id,
    display_name = v_target_name,
    updated_at = now()
  WHERE player_id = p_ghost_player_id;

  UPDATE public.player_hidden_ratings
  SET
    profile_id = p_target_user_id,
    updated_at = now()
  WHERE player_id = p_ghost_player_id;

  UPDATE public.player_skill_badges
  SET
    profile_id = p_target_user_id,
    updated_at = now()
  WHERE player_id = p_ghost_player_id;

  UPDATE public.club_top_tier_honors
  SET
    profile_id = p_target_user_id,
    updated_at = now()
  WHERE player_id = p_ghost_player_id;

  -- Ensure active membership in that club
  INSERT INTO public.club_members (club_id, user_id, role, status, approved_by)
  VALUES (v_ghost.club_id, p_target_user_id, 'member', 'active', v_actor_id)
  ON CONFLICT (club_id, user_id) DO UPDATE
    SET status = CASE WHEN public.club_members.status = 'pending' THEN 'active' ELSE public.club_members.status END,
        updated_at = now();

  -- Read career stats for milestone title backfill
  SELECT
    COALESCE(tournaments_played, 0)::int AS tournaments_played,
    COALESCE(matches_played, 0)::int AS matches_played,
    COALESCE(matches_won, 0)::int AS matches_won,
    COALESCE(win_rate, 0) AS win_rate
  INTO v_stats
  FROM public.v_player_career_stats
  WHERE player_id = p_ghost_player_id;

  -- Idempotent milestone titles backfill (lookup by key)
  SELECT id, reward_frame_id INTO v_td_t1, v_frame_id
  FROM public.title_definitions WHERE key = 'tournament_1' LIMIT 1;

  SELECT id INTO v_td_fw
  FROM public.title_definitions WHERE key = 'first_win' LIMIT 1;

  SELECT id INTO v_td_m10
  FROM public.title_definitions WHERE key = 'matches_10' LIMIT 1;

  IF COALESCE(v_stats.tournaments_played, 0) >= 1 AND v_td_t1 IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.title_awards
    WHERE player_id = p_ghost_player_id AND title_definition_id = v_td_t1 AND status = 'approved'
  ) THEN
    INSERT INTO public.title_awards (
      player_id, title_definition_id, scope_type, club_id, status, visibility,
      reason, awarded_at, idempotency_key, awarded_by, approved_by
    )
    VALUES (
      p_ghost_player_id, v_td_t1, 'global', v_ghost.club_id, 'approved', 'club_only',
      'Đồng bộ danh hiệu khi gộp hồ sơ Ghost', now(),
      'merge:title:tournament_1:' || p_ghost_player_id::text,
      v_actor_id, v_actor_id
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  IF COALESCE(v_stats.matches_won, 0) >= 1 AND v_td_fw IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.title_awards
    WHERE player_id = p_ghost_player_id AND title_definition_id = v_td_fw AND status = 'approved'
  ) THEN
    INSERT INTO public.title_awards (
      player_id, title_definition_id, scope_type, club_id, status, visibility,
      reason, awarded_at, idempotency_key, awarded_by, approved_by
    )
    VALUES (
      p_ghost_player_id, v_td_fw, 'global', v_ghost.club_id, 'approved', 'club_only',
      'Đồng bộ danh hiệu khi gộp hồ sơ Ghost', now(),
      'merge:title:first_win:' || p_ghost_player_id::text,
      v_actor_id, v_actor_id
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  IF COALESCE(v_stats.matches_played, 0) >= 10 AND v_td_m10 IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.title_awards
    WHERE player_id = p_ghost_player_id AND title_definition_id = v_td_m10 AND status = 'approved'
  ) THEN
    INSERT INTO public.title_awards (
      player_id, title_definition_id, scope_type, club_id, status, visibility,
      reason, awarded_at, idempotency_key, awarded_by, approved_by
    )
    VALUES (
      p_ghost_player_id, v_td_m10, 'global', v_ghost.club_id, 'approved', 'club_only',
      'Đồng bộ danh hiệu khi gộp hồ sơ Ghost', now(),
      'merge:title:matches_10:' || p_ghost_player_id::text,
      v_actor_id, v_actor_id
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  IF v_frame_id IS NOT NULL AND COALESCE(v_stats.tournaments_played, 0) >= 1 THEN
    INSERT INTO public.player_unlocked_frames (player_id, frame_id)
    SELECT p_ghost_player_id, v_frame_id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.player_unlocked_frames
      WHERE player_id = p_ghost_player_id AND frame_id = v_frame_id
    );
  END IF;

  -- Rebuild club leaderboard if helper exists
  IF to_regprocedure('public.rebuild_club_leaderboard(uuid)') IS NOT NULL THEN
    PERFORM public.rebuild_club_leaderboard(v_ghost.club_id);
  END IF;

  -- Audit log
  INSERT INTO public.audit_logs (
    club_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_ghost.club_id,
    v_actor_id,
    'merge_ghost_player',
    'player',
    p_ghost_player_id,
    jsonb_build_object(
      'from_ghost_name', v_ghost.name,
      'to_display_name', v_target_name,
      'target_user_id', p_target_user_id,
      'preserved_player_id', p_ghost_player_id,
      'removed_duplicate_player_id', v_dup_player_id,
      'source', 'platform_admin_console'
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'preserved_player_id', p_ghost_player_id,
    'removed_duplicate_player_id', v_dup_player_id,
    'from_ghost_name', v_ghost.name,
    'to_display_name', v_target_name,
    'target_user_id', p_target_user_id,
    'club_id', v_ghost.club_id,
    'stats', jsonb_build_object(
      'tournaments_played', COALESCE(v_stats.tournaments_played, 0),
      'matches_played', COALESCE(v_stats.matches_played, 0),
      'matches_won', COALESCE(v_stats.matches_won, 0),
      'win_rate', COALESCE(v_stats.win_rate, 0)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_merge_ghost_player(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_merge_ghost_player(UUID, UUID) TO authenticated;
