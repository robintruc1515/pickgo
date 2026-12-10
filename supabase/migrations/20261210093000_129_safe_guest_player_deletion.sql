-- Migration 129: Safe Guest / Ghost Player Deletion with History Protection & Audit Logging
-- 100% additive-only: adds archival columns on public.players, inspect_guest_player_delete_impact RPC,
-- admin_delete_guest_player RPC, and updates admin_list_ghost_players to exclude archived ghosts.

-- ============================================================================
-- 1. Soft-archive columns on public.players
-- ============================================================================

ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_players_club_active_ghost
  ON public.players (club_id, is_archived)
  WHERE profile_id IS NULL AND is_archived = false;

-- ============================================================================
-- 2. Helper function & RPC: inspect_guest_player_delete_impact
-- ============================================================================

CREATE OR REPLACE FUNCTION public.inspect_guest_player_delete_impact(
  p_player_id UUID,
  p_club_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_player RECORD;
  v_club_id UUID;
  v_is_super_admin BOOLEAN := false;
  v_is_club_admin BOOLEAN := false;
  v_is_ghost BOOLEAN := false;
  v_matches_count INTEGER := 0;
  v_teams_count INTEGER := 0;
  v_tournaments_count INTEGER := 0;
  v_registrations_count INTEGER := 0;
  v_awards_count INTEGER := 0;
  v_finance_count INTEGER := 0;
  v_attendance_count INTEGER := 0;
  v_other_clubs_count INTEGER := 0;
  v_can_hard_delete BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, club_id, profile_id, name, is_archived
  INTO v_player
  FROM public.players
  WHERE id = p_player_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;

  v_club_id := COALESCE(p_club_id, v_player.club_id);
  v_is_super_admin := public.is_platform_admin();

  IF v_club_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.club_id = v_club_id
        AND cm.user_id = v_uid
        AND cm.status = 'active'
        AND cm.role IN ('owner', 'admin')
    ) INTO v_is_club_admin;
  END IF;

  IF NOT v_is_super_admin THEN
    IF NOT v_is_club_admin OR v_player.club_id IS DISTINCT FROM v_club_id THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  END IF;

  v_is_ghost := (v_player.profile_id IS NULL);

  -- 1. Tournament matches + sub-matches + water/scar matches + rating ledger
  SELECT (
    COALESCE((
      SELECT COUNT(DISTINCT m.id)::int
      FROM public.matches m
      JOIN public.team_roster tr ON tr.team_id IN (m.team1_id, m.team2_id)
      WHERE tr.player_id = p_player_id
    ), 0)
    + COALESCE((
      SELECT COUNT(*)::int
      FROM public.team_sub_matches tsm
      WHERE p_player_id = ANY(tsm.team_a_player_ids)
         OR p_player_id = ANY(tsm.team_b_player_ids)
    ), 0)
    + COALESCE((
      SELECT COUNT(*)::int
      FROM public.water_match_participants wmp
      WHERE wmp.player_id = p_player_id
    ), 0)
    + COALESCE((
      SELECT COUNT(*)::int
      FROM public.scar_match_participants smp
      WHERE smp.player_id = p_player_id
    ), 0)
    + COALESCE((
      SELECT COUNT(*)::int
      FROM public.match_substitutions ms
      WHERE ms.in_player_id = p_player_id OR ms.out_player_id = p_player_id
    ), 0)
    + COALESCE((
      SELECT COUNT(*)::int
      FROM public.player_hidden_rating_ledger l
      WHERE l.player_id = p_player_id
    ), 0)
  ) INTO v_matches_count;

  -- 2. Teams / rosters / scar sessions / pair blacklists
  SELECT (
    COALESCE((
      SELECT COUNT(*)::int
      FROM public.team_roster tr
      WHERE tr.player_id = p_player_id
    ), 0)
    + COALESCE((
      SELECT COUNT(*)::int
      FROM public.teams tm
      WHERE tm.captain_player_id = p_player_id
    ), 0)
    + COALESCE((
      SELECT COUNT(*)::int
      FROM public.scar_session_participants ssp
      WHERE ssp.player_id = p_player_id
    ), 0)
    + COALESCE((
      SELECT COUNT(*)::int
      FROM public.club_pair_blacklists cpb
      WHERE cpb.player_a_id = p_player_id OR cpb.player_b_id = p_player_id
    ), 0)
  ) INTO v_teams_count;

  -- 3. Distinct tournaments count
  SELECT COUNT(DISTINCT tid)::int INTO v_tournaments_count
  FROM (
    SELECT tm.tournament_id AS tid
    FROM public.team_roster tr
    JOIN public.teams tm ON tm.id = tr.team_id
    WHERE tr.player_id = p_player_id
    UNION
    SELECT r.tournament_id AS tid
    FROM public.registrations r
    WHERE (r.player_id = p_player_id OR r.partner_player_id = p_player_id)
      AND (r.status IN ('pending', 'approved') OR r.bill_image_url IS NOT NULL)
  ) t_sub;

  -- 4. Active or payment-backed tournament registrations
  SELECT COALESCE(COUNT(*)::int, 0)
  INTO v_registrations_count
  FROM public.registrations r
  WHERE (r.player_id = p_player_id OR r.partner_player_id = p_player_id)
    AND (r.status IN ('pending', 'approved') OR r.bill_image_url IS NOT NULL);

  -- 5. Trophies, titles, awards, hall records, external honors
  SELECT (
    COALESCE((SELECT COUNT(*)::int FROM public.trophy_awards ta WHERE ta.player_id = p_player_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.title_awards tia WHERE tia.player_id = p_player_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_award_grants cag WHERE cag.player_id = p_player_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_recognitions cr WHERE cr.player_id = p_player_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_top_tier_honors cth WHERE cth.player_id = p_player_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.hall_records hr WHERE hr.holder_player_id = p_player_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.external_achievements ea WHERE ea.player_id = p_player_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.player_rare_card_unlocks prcu WHERE prcu.player_id = p_player_id), 0)
  ) INTO v_awards_count;

  -- 6. Club finance dues / ledger / transactions
  SELECT (
    COALESCE((SELECT COUNT(*)::int FROM public.club_dues cd WHERE cd.player_id = p_player_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_fund_ledger cfl WHERE cfl.player_id = p_player_id), 0)
    + COALESCE((
      SELECT COUNT(*)::int
      FROM public.club_finance_transactions cft
      JOIN public.club_dues cd ON cd.id = cft.due_id
      WHERE cd.player_id = p_player_id
    ), 0)
  ) INTO v_finance_count;

  -- 7. Verified / checked-in activity attendance
  SELECT COALESCE(COUNT(*)::int, 0)
  INTO v_attendance_count
  FROM public.activity_attendance aa
  WHERE aa.player_id = p_player_id
    AND aa.status IN ('checked_in', 'verified');

  -- 8. Activity in other clubs besides v_club_id
  SELECT COUNT(DISTINCT cid)::int INTO v_other_clubs_count
  FROM (
    SELECT v_player.club_id AS cid
    WHERE v_player.club_id IS NOT NULL AND v_club_id IS NOT NULL AND v_player.club_id <> v_club_id
    UNION
    SELECT t.club_id AS cid
    FROM public.team_roster tr
    JOIN public.teams tm ON tm.id = tr.team_id
    JOIN public.tournaments t ON t.id = tm.tournament_id
    WHERE tr.player_id = p_player_id AND t.club_id IS NOT NULL AND v_club_id IS NOT NULL AND t.club_id <> v_club_id
    UNION
    SELECT cd.club_id AS cid
    FROM public.club_dues cd
    WHERE cd.player_id = p_player_id AND v_club_id IS NOT NULL AND cd.club_id <> v_club_id
    UNION
    SELECT cfl.club_id AS cid
    FROM public.club_fund_ledger cfl
    WHERE cfl.player_id = p_player_id AND v_club_id IS NOT NULL AND cfl.club_id <> v_club_id
  ) other_c;

  v_can_hard_delete := (
    v_is_ghost
    AND v_matches_count = 0
    AND v_teams_count = 0
    AND v_registrations_count = 0
    AND v_awards_count = 0
    AND v_finance_count = 0
    AND v_attendance_count = 0
    AND v_other_clubs_count = 0
  );

  RETURN jsonb_build_object(
    'player_id', v_player.id,
    'player_name', v_player.name,
    'club_id', v_player.club_id,
    'is_archived', v_player.is_archived,
    'is_ghost', v_is_ghost,
    'matches_count', v_matches_count,
    'teams_count', v_teams_count,
    'tournaments_count', v_tournaments_count,
    'registrations_count', v_registrations_count,
    'awards_count', v_awards_count,
    'finance_count', v_finance_count,
    'attendance_count', v_attendance_count,
    'other_clubs_count', v_other_clubs_count,
    'can_hard_delete', v_can_hard_delete
  );
END;
$$;

REVOKE ALL ON FUNCTION public.inspect_guest_player_delete_impact(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inspect_guest_player_delete_impact(UUID, UUID) TO authenticated;

-- ============================================================================
-- 3. RPC: admin_delete_guest_player
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_delete_guest_player(
  p_player_id UUID,
  p_club_id UUID DEFAULT NULL,
  p_mode TEXT DEFAULT 'auto',
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_player RECORD;
  v_club_id UUID;
  v_is_super_admin BOOLEAN := false;
  v_is_club_admin BOOLEAN := false;
  v_mode TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_mode, '')), ''), 'auto');
  v_clean_reason TEXT := NULLIF(LEFT(TRIM(COALESCE(p_reason, '')), 240), '');
  v_impact JSONB;
  v_can_hard_delete BOOLEAN := false;
  v_effective_mode TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_mode NOT IN ('auto', 'hard_delete', 'archive_from_club') THEN
    RAISE EXCEPTION 'INVALID_DELETE_MODE';
  END IF;

  SELECT id, club_id, profile_id, name, is_archived
  INTO v_player
  FROM public.players
  WHERE id = p_player_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;

  IF v_player.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'CANNOT_DELETE_LINKED_USER';
  END IF;

  v_club_id := COALESCE(p_club_id, v_player.club_id);
  v_is_super_admin := public.is_platform_admin();

  IF v_club_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.club_id = v_club_id
        AND cm.user_id = v_uid
        AND cm.status = 'active'
        AND cm.role IN ('owner', 'admin')
    ) INTO v_is_club_admin;
  END IF;

  IF NOT v_is_super_admin THEN
    IF NOT v_is_club_admin OR v_player.club_id IS DISTINCT FROM v_club_id THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  END IF;

  v_impact := public.inspect_guest_player_delete_impact(p_player_id, v_club_id);
  v_can_hard_delete := COALESCE((v_impact ->> 'can_hard_delete')::boolean, false);

  IF v_mode = 'hard_delete' AND NOT v_can_hard_delete THEN
    RAISE EXCEPTION 'CANNOT_HARD_DELETE_HAS_HISTORY';
  END IF;

  IF v_mode = 'hard_delete' OR (v_mode = 'auto' AND v_can_hard_delete) THEN
    v_effective_mode := 'hard_delete';
  ELSE
    v_effective_mode := 'archive_from_club';
  END IF;

  IF v_effective_mode = 'hard_delete' THEN
    -- Clean empty / transient dependents safely before deleting ghost player
    DELETE FROM public.tournament_player_claims WHERE target_player_id = p_player_id;
    DELETE FROM public.tournament_player_claim_links WHERE player_id = p_player_id;
    DELETE FROM public.club_activity_rsvps WHERE player_id = p_player_id;
    DELETE FROM public.activity_attendance
    WHERE player_id = p_player_id
      AND status NOT IN ('checked_in', 'verified');

    UPDATE public.registrations
    SET player_id = NULL
    WHERE player_id = p_player_id
      AND status = 'rejected'
      AND bill_image_url IS NULL;

    UPDATE public.registrations
    SET partner_player_id = NULL
    WHERE partner_player_id = p_player_id
      AND status = 'rejected'
      AND bill_image_url IS NULL;

    DELETE FROM public.players
    WHERE id = p_player_id
      AND profile_id IS NULL;

    INSERT INTO public.audit_logs (
      club_id, actor_id, action, entity_type, entity_id, details
    ) VALUES (
      v_club_id,
      v_uid,
      'delete_guest_player',
      'player',
      p_player_id,
      jsonb_build_object(
        'player_name', v_player.name,
        'mode', 'hard_delete',
        'reason', v_clean_reason,
        'impact', v_impact
      )
    );
  ELSE
    UPDATE public.players
    SET is_archived = true,
        archived_at = COALESCE(archived_at, now()),
        archived_reason = COALESCE(v_clean_reason, archived_reason),
        updated_at = now()
    WHERE id = p_player_id
      AND profile_id IS NULL;

    INSERT INTO public.audit_logs (
      club_id, actor_id, action, entity_type, entity_id, details
    ) VALUES (
      v_club_id,
      v_uid,
      'archive_guest_player',
      'player',
      p_player_id,
      jsonb_build_object(
        'player_name', v_player.name,
        'mode', 'archive_from_club',
        'reason', v_clean_reason,
        'impact', v_impact
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'mode', v_effective_mode,
    'player_id', p_player_id,
    'player_name', v_player.name,
    'club_id', v_club_id,
    'impact', v_impact
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_guest_player(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_guest_player(UUID, UUID, TEXT, TEXT) TO authenticated;

-- ============================================================================
-- 4. Update admin_list_ghost_players to exclude archived ghosts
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
      AND pl.is_archived = false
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
      AND pl.is_archived = false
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

NOTIFY pgrst, 'reload schema';
