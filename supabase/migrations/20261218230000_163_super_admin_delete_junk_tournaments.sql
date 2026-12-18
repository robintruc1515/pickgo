-- Migration 163: Super Admin Junk Tournament Permanent Delete, Safe Archive & Restore
-- Additive-only migration. Preserves audit_logs, real user profiles, and financial/award ledgers.

-- 1. Soft-delete columns & partial index on public.tournaments
ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_tournaments_active_not_deleted
  ON public.tournaments (created_at DESC)
  WHERE deleted_at IS NULL;

-- 2. Hide soft-deleted tournaments from standard SELECT RLS policy
DROP POLICY IF EXISTS tournaments_select_public ON public.tournaments;
CREATE POLICY tournaments_select_public ON public.tournaments
  FOR SELECT
  USING (
    deleted_at IS NULL
    AND (
      is_public = true
      OR (auth.uid() IS NOT NULL AND created_by = auth.uid())
      OR (club_id IS NOT NULL AND public.is_club_member(club_id))
      OR public.can_view_tournament(id)
    )
  );

-- 3. Keep platform overview & legacy admin list aligned with soft-delete filter
CREATE OR REPLACE FUNCTION public.admin_get_platform_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_totals      JSONB;
  v_growth      JSONB;
  v_recent_logs JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT jsonb_build_object(
    'total_users', (SELECT COUNT(*)::int FROM public.profiles),
    'new_users_7d', (SELECT COUNT(*)::int FROM public.profiles WHERE created_at >= now() - interval '7 days'),
    'active_users_7d', (SELECT COUNT(*)::int FROM auth.users WHERE last_sign_in_at >= now() - interval '7 days'),
    'suspended_users', (SELECT COUNT(*)::int FROM public.profiles WHERE is_suspended = true),
    'platform_admins', (SELECT COUNT(*)::int FROM public.profiles WHERE is_platform_admin = true AND is_suspended = false),
    'total_clubs', (SELECT COUNT(*)::int FROM public.clubs WHERE deleted_at IS NULL AND COALESCE(status, 'active') <> 'archived'),
    'archived_clubs', (SELECT COUNT(*)::int FROM public.clubs WHERE deleted_at IS NOT NULL OR COALESCE(status, 'active') = 'archived'),
    'pro_clubs', (
      SELECT COUNT(DISTINCT cs.club_id)::int
      FROM public.club_subscriptions cs
      JOIN public.clubs c ON c.id = cs.club_id
      WHERE cs.plan = 'club_pro'
        AND cs.status = 'active'
        AND c.deleted_at IS NULL
        AND COALESCE(c.status, 'active') <> 'archived'
    ),
    'total_tournaments', (SELECT COUNT(*)::int FROM public.tournaments WHERE deleted_at IS NULL),
    'archived_tournaments', (SELECT COUNT(*)::int FROM public.tournaments WHERE deleted_at IS NOT NULL),
    'active_tournaments', (
      SELECT COUNT(*)::int
      FROM public.tournaments
      WHERE deleted_at IS NULL
        AND status::text IN ('in_progress', 'registration_open', 'active', 'live')
    ),
    'completed_tournaments', (
      SELECT COUNT(*)::int
      FROM public.tournaments
      WHERE deleted_at IS NULL
        AND status::text = 'completed'
    ),
    'total_matches', (SELECT COUNT(*)::int FROM public.matches),
    'completed_matches', (
      SELECT COUNT(*)::int
      FROM public.matches
      WHERE status::text = 'completed'
    ),
    'total_players', (SELECT COUNT(*)::int FROM public.players),
    'ghost_players', (SELECT COUNT(*)::int FROM public.players WHERE profile_id IS NULL AND is_archived = false),
    'total_posts', (SELECT COUNT(*)::int FROM public.club_posts),
    'total_messages', (SELECT COUNT(*)::int FROM public.club_chat_messages)
  ) INTO v_totals;

  WITH days AS (
    SELECT generate_series(
      (current_date - interval '6 days')::date,
      current_date,
      interval '1 day'
    )::date AS d
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'date', to_char(days.d, 'YYYY-MM-DD'),
        'label', to_char(days.d, 'DD/MM'),
        'new_users', COALESCE((
          SELECT COUNT(*)::int FROM public.profiles p
          WHERE (p.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = days.d
        ), 0),
        'new_tournaments', COALESCE((
          SELECT COUNT(*)::int FROM public.tournaments t
          WHERE t.deleted_at IS NULL
            AND (t.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = days.d
        ), 0),
        'completed_matches', COALESCE((
          SELECT COUNT(*)::int FROM public.matches m
          WHERE m.completed_at IS NOT NULL
            AND (m.completed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = days.d
        ), 0)
      )
      ORDER BY days.d ASC
    ),
    '[]'::jsonb
  ) INTO v_growth
  FROM days;

  SELECT COALESCE(
    jsonb_agg(row_json ORDER BY created_at DESC),
    '[]'::jsonb
  ) INTO v_recent_logs
  FROM (
    SELECT
      al.created_at,
      jsonb_build_object(
        'id', al.id,
        'action', al.action,
        'entity_type', al.entity_type,
        'entity_id', al.entity_id,
        'club_id', al.club_id,
        'actor_id', al.actor_id,
        'actor_name', COALESCE(ap.display_name, ap.full_name, ap.name, 'Hệ thống'),
        'details', al.details,
        'created_at', al.created_at
      ) AS row_json
    FROM public.audit_logs al
    LEFT JOIN public.profiles ap ON ap.id = al.actor_id
    ORDER BY al.created_at DESC
    LIMIT 12
  ) sub;

  RETURN jsonb_build_object(
    'totals', v_totals,
    'growth_7d', v_growth,
    'recent_audit_logs', v_recent_logs
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_tournaments(
  p_scope text DEFAULT 'all'::text,
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT 'all'::text,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_scope TEXT := LOWER(COALESCE(NULLIF(TRIM(p_scope), ''), 'all'));
  v_status TEXT := LOWER(COALESCE(NULLIF(TRIM(p_status), ''), 'all'));
  v_search TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 25), 100));
  v_offset INTEGER := GREATEST(0, COALESCE(p_offset, 0));
  v_items JSONB := '[]'::jsonb;
  v_total INTEGER := 0;
  v_cnt_all INTEGER := 0;
  v_cnt_independent INTEGER := 0;
  v_cnt_club INTEGER := 0;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE t.club_id IS NULL)::int,
    COUNT(*) FILTER (WHERE t.club_id IS NOT NULL)::int
  INTO v_cnt_all, v_cnt_independent, v_cnt_club
  FROM public.tournaments t
  WHERE t.deleted_at IS NULL;

  WITH base AS (
    SELECT
      t.id,
      t.name,
      t.slug,
      t.status::text AS status,
      t.start_date,
      t.end_date,
      t.start_time,
      t.location,
      t.venue_name,
      t.court_count,
      t.club_id,
      c.name AS club_name,
      c.slug AS club_slug,
      c.logo_url AS club_logo_url,
      t.organizer_type,
      t.organizer_name,
      t.logo_url,
      t.created_at,
      COALESCE((SELECT COUNT(*)::int FROM public.categories cat WHERE cat.tournament_id = t.id), 0) AS categories_count,
      COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id), 0) AS matches_count
    FROM public.tournaments t
    LEFT JOIN public.clubs c ON c.id = t.club_id
    WHERE
      t.deleted_at IS NULL
      AND (
        v_scope = 'all'
        OR (v_scope = 'independent' AND t.club_id IS NULL)
        OR (v_scope = 'club' AND t.club_id IS NOT NULL)
      )
      AND (v_status = 'all' OR LOWER(t.status::text) = v_status)
      AND (
        v_search IS NULL
        OR t.name ILIKE '%' || v_search || '%'
        OR t.slug ILIKE '%' || v_search || '%'
        OR COALESCE(t.organizer_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(t.location, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.slug, '') ILIKE '%' || v_search || '%'
      )
  )
  SELECT COUNT(*)::int INTO v_total FROM base;

  WITH base AS (
    SELECT
      t.id,
      t.name,
      t.slug,
      t.status::text AS status,
      t.start_date,
      t.end_date,
      t.start_time,
      t.location,
      t.venue_name,
      t.court_count,
      t.club_id,
      c.name AS club_name,
      c.slug AS club_slug,
      c.logo_url AS club_logo_url,
      t.organizer_type,
      t.organizer_name,
      t.logo_url,
      t.created_at,
      COALESCE((SELECT COUNT(*)::int FROM public.categories cat WHERE cat.tournament_id = t.id), 0) AS categories_count,
      COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id), 0) AS matches_count
    FROM public.tournaments t
    LEFT JOIN public.clubs c ON c.id = t.club_id
    WHERE
      t.deleted_at IS NULL
      AND (
        v_scope = 'all'
        OR (v_scope = 'independent' AND t.club_id IS NULL)
        OR (v_scope = 'club' AND t.club_id IS NOT NULL)
      )
      AND (v_status = 'all' OR LOWER(t.status::text) = v_status)
      AND (
        v_search IS NULL
        OR t.name ILIKE '%' || v_search || '%'
        OR t.slug ILIKE '%' || v_search || '%'
        OR COALESCE(t.organizer_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(t.location, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.slug, '') ILIKE '%' || v_search || '%'
      )
    ORDER BY
      (t.club_id IS NULL) DESC,
      t.start_date DESC NULLS LAST,
      t.created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(base)), '[]'::jsonb)
  INTO v_items
  FROM base;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'counts', jsonb_build_object(
      'all', v_cnt_all,
      'independent', v_cnt_independent,
      'club', v_cnt_club
    )
  );
END;
$function$;

-- 4. RPC 1: Inspect tournament impact before delete/archive
CREATE OR REPLACE FUNCTION public.admin_inspect_tournament_delete_impact(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.tournaments%ROWTYPE;
  v_club_name TEXT;
  v_creator_name TEXT;
  v_events_count INT := 0;
  v_teams_count INT := 0;
  v_registrations_count INT := 0;
  v_matches_count INT := 0;
  v_sub_matches_count INT := 0;
  v_total_matches_count INT := 0;
  v_confirmed_matches_count INT := 0;
  v_financial_entries_count INT := 0;
  v_awards_count INT := 0;
  v_orphan_ghosts_count INT := 0;
  v_can_hard_delete BOOLEAN := false;
  v_is_likely_junk BOOLEAN := false;
  v_reasons TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_t FROM public.tournaments WHERE id = p_tournament_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  SELECT c.name INTO v_club_name FROM public.clubs c WHERE c.id = v_t.club_id;
  SELECT COALESCE(p.display_name, p.full_name, p.name)
  INTO v_creator_name
  FROM public.profiles p
  WHERE p.id = v_t.created_by;

  SELECT COUNT(*)::int INTO v_events_count
  FROM public.categories WHERE tournament_id = p_tournament_id;

  SELECT COUNT(*)::int INTO v_teams_count
  FROM public.teams WHERE tournament_id = p_tournament_id;

  SELECT COUNT(*)::int INTO v_registrations_count
  FROM public.registrations WHERE tournament_id = p_tournament_id;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE status::text = 'completed' OR is_confirmed = true)::int
  INTO v_matches_count, v_confirmed_matches_count
  FROM public.matches
  WHERE tournament_id = p_tournament_id;

  SELECT
    COUNT(*)::int,
    v_confirmed_matches_count + COUNT(*) FILTER (WHERE status IN ('confirmed', 'walkover'))::int
  INTO v_sub_matches_count, v_confirmed_matches_count
  FROM public.team_sub_matches
  WHERE tournament_id = p_tournament_id;

  v_total_matches_count := v_matches_count + v_sub_matches_count;

  v_financial_entries_count :=
    COALESCE((SELECT COUNT(*)::int FROM public.financial_ledger WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.gala_cost_splits WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_fund_ledger WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_finance_transactions WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_dues
        WHERE tournament_id = p_tournament_id
          AND (COALESCE(amount_paid, 0) > 0 OR LOWER(COALESCE(status, '')) IN ('paid', 'partial', 'settled'))
      ), 0);

  v_awards_count :=
    COALESCE((SELECT COUNT(*)::int FROM public.trophy_awards WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_trophies WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.player_badges WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((
        SELECT COUNT(*)::int
        FROM public.title_awards ta
        WHERE ta.source_event_id = p_tournament_id::text
          OR ta.source_event_id IN (
            SELECT cat.id::text FROM public.categories cat WHERE cat.tournament_id = p_tournament_id
          )
      ), 0);

  WITH tour_players AS (
    SELECT DISTINCT tr.player_id
    FROM public.team_roster tr
    JOIN public.teams tm ON tm.id = tr.team_id
    WHERE tm.tournament_id = p_tournament_id AND tr.player_id IS NOT NULL
    UNION
    SELECT DISTINCT tp.player_id
    FROM public.team_players tp
    JOIN public.teams tm ON tm.id = tp.team_id
    WHERE tm.tournament_id = p_tournament_id AND tp.player_id IS NOT NULL
    UNION
    SELECT DISTINCT r.player_id
    FROM public.registrations r
    WHERE r.tournament_id = p_tournament_id AND r.player_id IS NOT NULL
    UNION
    SELECT DISTINCT r.partner_player_id
    FROM public.registrations r
    WHERE r.tournament_id = p_tournament_id AND r.partner_player_id IS NOT NULL
  )
  SELECT COUNT(*)::int INTO v_orphan_ghosts_count
  FROM tour_players tp
  JOIN public.players pl ON pl.id = tp.player_id
  WHERE pl.profile_id IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.team_roster tr2
      JOIN public.teams tm2 ON tm2.id = tr2.team_id
      WHERE tr2.player_id = pl.id AND tm2.tournament_id <> p_tournament_id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.team_players tp2
      JOIN public.teams tm2 ON tm2.id = tp2.team_id
      WHERE tp2.player_id = pl.id AND tm2.tournament_id <> p_tournament_id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.registrations r2
      WHERE (r2.player_id = pl.id OR r2.partner_player_id = pl.id)
        AND r2.tournament_id <> p_tournament_id
    )
    AND NOT EXISTS (SELECT 1 FROM public.club_fund_ledger cfl WHERE cfl.player_id = pl.id)
    AND NOT EXISTS (SELECT 1 FROM public.trophy_awards ta WHERE ta.player_id = pl.id)
    AND NOT EXISTS (SELECT 1 FROM public.title_awards tia WHERE tia.player_id = pl.id)
    AND NOT EXISTS (SELECT 1 FROM public.player_badges pb WHERE pb.player_id = pl.id);

  v_can_hard_delete := (
    v_confirmed_matches_count = 0
    AND v_financial_entries_count = 0
    AND v_awards_count = 0
  );

  IF v_confirmed_matches_count > 0 THEN
    v_reasons := array_append(
      v_reasons,
      format('Giải đã có %s trận đấu được chốt kết quả.', v_confirmed_matches_count)
    );
  END IF;
  IF v_financial_entries_count > 0 THEN
    v_reasons := array_append(
      v_reasons,
      format('Giải đã có %s bản ghi sổ quỹ / lệ phí / chi phí gala.', v_financial_entries_count)
    );
  END IF;
  IF v_awards_count > 0 THEN
    v_reasons := array_append(
      v_reasons,
      format('Giải đã trao %s cúp / danh hiệu cho VĐV.', v_awards_count)
    );
  END IF;

  v_is_likely_junk := (
    v_can_hard_delete
    AND (
      v_teams_count = 0
      OR v_total_matches_count = 0
      OR LOWER(v_t.name) ~ '(test|dry-run|nháp|nhap|demo|rác|rac|thử|thu)'
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', v_t.id,
    'tournament_name', v_t.name,
    'slug', v_t.slug,
    'club_id', v_t.club_id,
    'club_name', v_club_name,
    'creator_name', v_creator_name,
    'status', v_t.status::text,
    'start_date', v_t.start_date,
    'created_at', v_t.created_at,
    'deleted_at', v_t.deleted_at,
    'delete_reason', v_t.delete_reason,
    'logo_url', v_t.logo_url,
    'events_count', v_events_count,
    'teams_count', v_teams_count,
    'registrations_count', v_registrations_count,
    'total_matches_count', v_total_matches_count,
    'confirmed_matches_count', v_confirmed_matches_count,
    'financial_entries_count', v_financial_entries_count,
    'awards_count', v_awards_count,
    'orphan_ghosts_count', v_orphan_ghosts_count,
    'can_hard_delete', v_can_hard_delete,
    'is_likely_junk', v_is_likely_junk,
    'block_hard_delete_reasons', to_jsonb(v_reasons)
  );
END;
$$;

-- 5. RPC 2: Atomic Hard Delete for Junk / Test Tournaments
CREATE OR REPLACE FUNCTION public.admin_hard_delete_junk_tournament(
  p_tournament_id UUID,
  p_reason TEXT DEFAULT NULL,
  p_cleanup_orphan_ghosts BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.tournaments%ROWTYPE;
  v_confirmed_matches_count INT := 0;
  v_financial_entries_count INT := 0;
  v_awards_count INT := 0;
  v_teams_count INT := 0;
  v_registrations_count INT := 0;
  v_total_matches_count INT := 0;
  v_candidate_ghost_ids UUID[] := ARRAY[]::UUID[];
  v_gid UUID;
  v_cleaned_ghosts INT := 0;
  v_clean_reason TEXT := COALESCE(NULLIF(TRIM(p_reason), ''), 'Super Admin xóa giải đấu rác');
  v_snapshot JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_t FROM public.tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  SELECT COUNT(*)::int INTO v_teams_count FROM public.teams WHERE tournament_id = p_tournament_id;
  SELECT COUNT(*)::int INTO v_registrations_count FROM public.registrations WHERE tournament_id = p_tournament_id;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE status::text = 'completed' OR is_confirmed = true)::int
  INTO v_total_matches_count, v_confirmed_matches_count
  FROM public.matches
  WHERE tournament_id = p_tournament_id;

  SELECT
    v_total_matches_count + COUNT(*)::int,
    v_confirmed_matches_count + COUNT(*) FILTER (WHERE status IN ('confirmed', 'walkover'))::int
  INTO v_total_matches_count, v_confirmed_matches_count
  FROM public.team_sub_matches
  WHERE tournament_id = p_tournament_id;

  v_financial_entries_count :=
    COALESCE((SELECT COUNT(*)::int FROM public.financial_ledger WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.gala_cost_splits WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_fund_ledger WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_finance_transactions WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_dues
        WHERE tournament_id = p_tournament_id
          AND (COALESCE(amount_paid, 0) > 0 OR LOWER(COALESCE(status, '')) IN ('paid', 'partial', 'settled'))
      ), 0);

  v_awards_count :=
    COALESCE((SELECT COUNT(*)::int FROM public.trophy_awards WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.club_trophies WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((SELECT COUNT(*)::int FROM public.player_badges WHERE tournament_id = p_tournament_id), 0)
    + COALESCE((
        SELECT COUNT(*)::int
        FROM public.title_awards ta
        WHERE ta.source_event_id = p_tournament_id::text
          OR ta.source_event_id IN (
            SELECT cat.id::text FROM public.categories cat WHERE cat.tournament_id = p_tournament_id
          )
      ), 0);

  IF v_confirmed_matches_count > 0 THEN
    RAISE EXCEPTION 'CANNOT_HARD_DELETE_HAS_CONFIRMED_MATCHES';
  END IF;
  IF v_financial_entries_count > 0 THEN
    RAISE EXCEPTION 'CANNOT_HARD_DELETE_HAS_FINANCIAL_RECORDS';
  END IF;
  IF v_awards_count > 0 THEN
    RAISE EXCEPTION 'CANNOT_HARD_DELETE_HAS_AWARDS';
  END IF;

  v_snapshot := jsonb_build_object(
    'tournament_name', v_t.name,
    'slug', v_t.slug,
    'club_id', v_t.club_id,
    'status', v_t.status::text,
    'teams_count', v_teams_count,
    'registrations_count', v_registrations_count,
    'total_matches_count', v_total_matches_count,
    'logo_url', v_t.logo_url
  );

  IF COALESCE(p_cleanup_orphan_ghosts, false) THEN
    SELECT COALESCE(array_agg(DISTINCT pid), ARRAY[]::UUID[])
    INTO v_candidate_ghost_ids
    FROM (
      SELECT tr.player_id AS pid
      FROM public.team_roster tr
      JOIN public.teams tm ON tm.id = tr.team_id
      WHERE tm.tournament_id = p_tournament_id AND tr.player_id IS NOT NULL
      UNION
      SELECT tp.player_id AS pid
      FROM public.team_players tp
      JOIN public.teams tm ON tm.id = tp.team_id
      WHERE tm.tournament_id = p_tournament_id AND tp.player_id IS NOT NULL
      UNION
      SELECT r.player_id AS pid
      FROM public.registrations r
      WHERE r.tournament_id = p_tournament_id AND r.player_id IS NOT NULL
      UNION
      SELECT r.partner_player_id AS pid
      FROM public.registrations r
      WHERE r.tournament_id = p_tournament_id AND r.partner_player_id IS NOT NULL
    ) cand
    JOIN public.players pl ON pl.id = cand.pid
    WHERE pl.profile_id IS NULL;
  END IF;

  -- Preserve historical audit logs (FK audit_logs.tournament_id has ON DELETE CASCADE)
  UPDATE public.audit_logs SET tournament_id = NULL WHERE tournament_id = p_tournament_id;

  -- Preserve community/history tables that reference tournaments via SET NULL
  UPDATE public.clubs SET hero_featured_tournament_id = NULL WHERE hero_featured_tournament_id = p_tournament_id;
  UPDATE public.club_posts SET tournament_id = NULL WHERE tournament_id = p_tournament_id;
  UPDATE public.club_chat_channels SET tournament_id = NULL WHERE tournament_id = p_tournament_id;
  UPDATE public.memory_albums SET tournament_id = NULL WHERE tournament_id = p_tournament_id;
  UPDATE public.hall_records SET tournament_id = NULL WHERE tournament_id = p_tournament_id;
  UPDATE public.club_pair_blacklists SET source_tournament_id = NULL WHERE source_tournament_id = p_tournament_id;
  UPDATE public.club_pair_blacklists
    SET source_category_id = NULL
    WHERE source_category_id IN (SELECT id FROM public.categories WHERE tournament_id = p_tournament_id);
  UPDATE public.club_attribution_events SET tournament_id = NULL WHERE tournament_id = p_tournament_id;
  UPDATE public.player_hidden_rating_ledger SET tournament_id = NULL WHERE tournament_id = p_tournament_id;
  UPDATE public.club_dues SET tournament_id = NULL, registration_id = NULL WHERE tournament_id = p_tournament_id;
  UPDATE public.club_finance_transactions SET tournament_id = NULL WHERE tournament_id = p_tournament_id;
  UPDATE public.club_fund_ledger SET tournament_id = NULL WHERE tournament_id = p_tournament_id;

  -- Delete tournament child rows strictly bottom-up (leaf -> parent)
  DELETE FROM public.match_score_revisions
  WHERE tournament_id = p_tournament_id
     OR match_id IN (SELECT id FROM public.matches WHERE tournament_id = p_tournament_id);

  DELETE FROM public.game_scores
  WHERE match_id IN (SELECT id FROM public.matches WHERE tournament_id = p_tournament_id);

  DELETE FROM public.idempotency_keys
  WHERE match_id IN (SELECT id FROM public.matches WHERE tournament_id = p_tournament_id);

  DELETE FROM public.match_substitutions WHERE tournament_id = p_tournament_id;
  DELETE FROM public.team_sub_matches WHERE tournament_id = p_tournament_id;
  DELETE FROM public.team_battle_legs WHERE tournament_id = p_tournament_id;
  DELETE FROM public.kings_court_rounds WHERE tournament_id = p_tournament_id;
  DELETE FROM public.matches WHERE tournament_id = p_tournament_id;

  DELETE FROM public.standings_snapshots WHERE tournament_id = p_tournament_id;
  DELETE FROM public.group_teams
  WHERE group_id IN (
    SELECT g.id FROM public.groups g
    JOIN public.categories c ON c.id = g.category_id
    WHERE c.tournament_id = p_tournament_id
  );
  DELETE FROM public.groups
  WHERE category_id IN (SELECT id FROM public.categories WHERE tournament_id = p_tournament_id);
  DELETE FROM public.admin_draw_presets WHERE tournament_id = p_tournament_id;
  DELETE FROM public.draws WHERE tournament_id = p_tournament_id;

  DELETE FROM public.referee_court_assignments WHERE tournament_id = p_tournament_id;
  DELETE FROM public.referee_tokens WHERE tournament_id = p_tournament_id;
  DELETE FROM public.tournament_player_claim_links WHERE tournament_id = p_tournament_id;
  DELETE FROM public.tournament_player_claims WHERE tournament_id = p_tournament_id;
  DELETE FROM public.tournament_staff_invites WHERE tournament_id = p_tournament_id;
  DELETE FROM public.tournament_staff WHERE tournament_id = p_tournament_id;
  DELETE FROM public.tournament_invitations WHERE tournament_id = p_tournament_id;
  DELETE FROM public.tournament_passes WHERE tournament_id = p_tournament_id;
  DELETE FROM public.tournament_sponsors WHERE tournament_id = p_tournament_id;
  DELETE FROM public.champion_votes WHERE tournament_id = p_tournament_id;
  DELETE FROM public.club_battle_rosters WHERE tournament_id = p_tournament_id;
  DELETE FROM public.rank_event_outbox WHERE tournament_id = p_tournament_id;

  DELETE FROM public.team_roster
  WHERE team_id IN (SELECT id FROM public.teams WHERE tournament_id = p_tournament_id);
  DELETE FROM public.team_players
  WHERE team_id IN (SELECT id FROM public.teams WHERE tournament_id = p_tournament_id);
  DELETE FROM public.registrations WHERE tournament_id = p_tournament_id;
  DELETE FROM public.teams WHERE tournament_id = p_tournament_id;
  DELETE FROM public.categories WHERE tournament_id = p_tournament_id;
  DELETE FROM public.courts WHERE tournament_id = p_tournament_id;
  DELETE FROM public.club_tournament_links WHERE tournament_id = p_tournament_id;

  DELETE FROM public.tournaments WHERE id = p_tournament_id;

  -- Safely clean orphan Ghost Players belonging ONLY to this deleted tournament
  IF COALESCE(p_cleanup_orphan_ghosts, false)
     AND COALESCE(array_length(v_candidate_ghost_ids, 1), 0) > 0 THEN
    FOREACH v_gid IN ARRAY v_candidate_ghost_ids LOOP
      IF EXISTS (SELECT 1 FROM public.players pl WHERE pl.id = v_gid AND pl.profile_id IS NULL)
         AND NOT EXISTS (SELECT 1 FROM public.team_roster tr WHERE tr.player_id = v_gid)
         AND NOT EXISTS (SELECT 1 FROM public.team_players tp WHERE tp.player_id = v_gid)
         AND NOT EXISTS (SELECT 1 FROM public.registrations r WHERE r.player_id = v_gid OR r.partner_player_id = v_gid)
         AND NOT EXISTS (SELECT 1 FROM public.club_fund_ledger cfl WHERE cfl.player_id = v_gid)
         AND NOT EXISTS (SELECT 1 FROM public.trophy_awards ta WHERE ta.player_id = v_gid)
         AND NOT EXISTS (SELECT 1 FROM public.title_awards tia WHERE tia.player_id = v_gid)
         AND NOT EXISTS (SELECT 1 FROM public.player_badges pb WHERE pb.player_id = v_gid) THEN
        BEGIN
          DELETE FROM public.players WHERE id = v_gid AND profile_id IS NULL;
          v_cleaned_ghosts := v_cleaned_ghosts + 1;
        EXCEPTION WHEN foreign_key_violation THEN
          NULL;
        END;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_t.club_id,
    NULL,
    auth.uid(),
    'super_admin_hard_delete_tournament',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'actor_role', 'platform_admin',
      'mode', 'hard_delete',
      'reason', v_clean_reason,
      'cleaned_ghosts_count', v_cleaned_ghosts,
      'old_value', v_snapshot
    )
  );

  RETURN jsonb_build_object(
    'deleted', true,
    'mode', 'hard_delete',
    'tournament_id', p_tournament_id,
    'tournament_name', v_t.name,
    'cleaned_ghosts_count', v_cleaned_ghosts,
    'logo_url', v_t.logo_url
  );
END;
$$;

-- 6. RPC 3: Soft Delete / Archive Tournament
CREATE OR REPLACE FUNCTION public.admin_archive_tournament(
  p_tournament_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.tournaments%ROWTYPE;
  v_now TIMESTAMPTZ := now();
  v_clean_reason TEXT := COALESCE(NULLIF(TRIM(p_reason), ''), 'Super Admin lưu trữ giải đấu');
  v_deactivated_tokens INT := 0;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_t FROM public.tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  UPDATE public.tournaments
  SET deleted_at = v_now,
      deleted_by = auth.uid(),
      delete_reason = v_clean_reason,
      updated_at = v_now
  WHERE id = p_tournament_id;

  UPDATE public.referee_tokens
  SET is_active = false
  WHERE tournament_id = p_tournament_id
    AND is_active = true;
  GET DIAGNOSTICS v_deactivated_tokens = ROW_COUNT;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_t.club_id,
    p_tournament_id,
    auth.uid(),
    'super_admin_archive_tournament',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'actor_role', 'platform_admin',
      'mode', 'archive',
      'tournament_name', v_t.name,
      'reason', v_clean_reason,
      'deactivated_referee_tokens', v_deactivated_tokens
    )
  );

  RETURN jsonb_build_object(
    'archived', true,
    'mode', 'archive',
    'tournament_id', p_tournament_id,
    'tournament_name', v_t.name,
    'deleted_at', v_now,
    'deactivated_referee_tokens', v_deactivated_tokens
  );
END;
$$;

-- 7. RPC 4: Restore Archived Tournament
CREATE OR REPLACE FUNCTION public.admin_restore_tournament(
  p_tournament_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.tournaments%ROWTYPE;
  v_clean_reason TEXT := COALESCE(NULLIF(TRIM(p_reason), ''), 'Super Admin khôi phục giải đấu');
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_t FROM public.tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  UPDATE public.tournaments
  SET deleted_at = NULL,
      deleted_by = NULL,
      delete_reason = NULL,
      updated_at = now()
  WHERE id = p_tournament_id;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_t.club_id,
    p_tournament_id,
    auth.uid(),
    'super_admin_restore_tournament',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'actor_role', 'platform_admin',
      'mode', 'restore',
      'tournament_name', v_t.name,
      'previous_delete_reason', v_t.delete_reason,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'restored', true,
    'tournament_id', p_tournament_id,
    'tournament_name', v_t.name
  );
END;
$$;

-- 8. RPC 5: Unified Tournament Cleanup List (All / Junk / Archived / Independent / Club)
CREATE OR REPLACE FUNCTION public.admin_list_tournaments_for_cleanup(
  p_filter TEXT DEFAULT 'all',
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 50,
  p_offset INT DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_filter TEXT := LOWER(COALESCE(NULLIF(TRIM(p_filter), ''), 'all'));
  v_search TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_limit INT := GREATEST(1, LEAST(COALESCE(p_limit, 50), 100));
  v_offset INT := GREATEST(0, COALESCE(p_offset, 0));
  v_items JSONB := '[]'::jsonb;
  v_total INT := 0;
  v_cnt_all INT := 0;
  v_cnt_junk INT := 0;
  v_cnt_archived INT := 0;
  v_cnt_independent INT := 0;
  v_cnt_club INT := 0;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  WITH enriched AS (
    SELECT
      t.id,
      t.name,
      t.slug,
      t.status::text AS status,
      t.start_date,
      t.end_date,
      t.start_time,
      t.location,
      t.venue_name,
      t.court_count,
      t.club_id,
      c.name AS club_name,
      c.slug AS club_slug,
      c.logo_url AS club_logo_url,
      t.organizer_type,
      t.organizer_name,
      t.logo_url,
      COALESCE(ap.display_name, ap.full_name, ap.name) AS creator_name,
      t.created_at,
      t.deleted_at,
      t.delete_reason,
      COALESCE((SELECT COUNT(*)::int FROM public.categories cat WHERE cat.tournament_id = t.id), 0) AS categories_count,
      COALESCE((SELECT COUNT(*)::int FROM public.teams tm WHERE tm.tournament_id = t.id), 0) AS teams_count,
      COALESCE((SELECT COUNT(*)::int FROM public.registrations r WHERE r.tournament_id = t.id), 0) AS registrations_count,
      (
        COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.team_sub_matches sm WHERE sm.tournament_id = t.id), 0)
      ) AS total_matches_count,
      COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id), 0) AS matches_count,
      (
        COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id AND (m.status::text = 'completed' OR m.is_confirmed = true)), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.team_sub_matches sm WHERE sm.tournament_id = t.id AND sm.status IN ('confirmed', 'walkover')), 0)
      ) AS confirmed_matches_count,
      (
        COALESCE((SELECT COUNT(*)::int FROM public.financial_ledger fl WHERE fl.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.gala_cost_splits gcs WHERE gcs.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.club_fund_ledger cfl WHERE cfl.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.club_finance_transactions cft WHERE cft.tournament_id = t.id), 0)
        + COALESCE((
            SELECT COUNT(*)::int FROM public.club_dues cd
            WHERE cd.tournament_id = t.id
              AND (COALESCE(cd.amount_paid, 0) > 0 OR LOWER(COALESCE(cd.status, '')) IN ('paid', 'partial', 'settled'))
          ), 0)
      ) AS financial_entries_count,
      (
        COALESCE((SELECT COUNT(*)::int FROM public.trophy_awards ta WHERE ta.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.club_trophies ct WHERE ct.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.player_badges pb WHERE pb.tournament_id = t.id), 0)
        + COALESCE((
            SELECT COUNT(*)::int FROM public.title_awards tia
            WHERE tia.source_event_id = t.id::text
               OR tia.source_event_id IN (SELECT cat.id::text FROM public.categories cat WHERE cat.tournament_id = t.id)
          ), 0)
      ) AS awards_count
    FROM public.tournaments t
    LEFT JOIN public.clubs c ON c.id = t.club_id
    LEFT JOIN public.profiles ap ON ap.id = t.created_by
  ),
  with_flags AS (
    SELECT
      e.*,
      (e.confirmed_matches_count = 0 AND e.financial_entries_count = 0 AND e.awards_count = 0) AS can_hard_delete,
      (
        e.confirmed_matches_count = 0
        AND e.financial_entries_count = 0
        AND e.awards_count = 0
        AND (
          e.teams_count <= 2
          OR e.total_matches_count = 0
          OR LOWER(e.name) ~ '(test|dry-run|nháp|nhap|demo|rác|rac|thử|thu)'
        )
      ) AS is_likely_junk
    FROM enriched e
  )
  SELECT
    COUNT(*) FILTER (WHERE deleted_at IS NULL)::int,
    COUNT(*) FILTER (WHERE deleted_at IS NULL AND is_likely_junk)::int,
    COUNT(*) FILTER (WHERE deleted_at IS NOT NULL)::int,
    COUNT(*) FILTER (WHERE deleted_at IS NULL AND club_id IS NULL)::int,
    COUNT(*) FILTER (WHERE deleted_at IS NULL AND club_id IS NOT NULL)::int
  INTO v_cnt_all, v_cnt_junk, v_cnt_archived, v_cnt_independent, v_cnt_club
  FROM with_flags;

  WITH enriched AS (
    SELECT
      t.id,
      t.name,
      t.slug,
      t.status::text AS status,
      t.start_date,
      t.end_date,
      t.start_time,
      t.location,
      t.venue_name,
      t.court_count,
      t.club_id,
      c.name AS club_name,
      c.slug AS club_slug,
      c.logo_url AS club_logo_url,
      t.organizer_type,
      t.organizer_name,
      t.logo_url,
      COALESCE(ap.display_name, ap.full_name, ap.name) AS creator_name,
      t.created_at,
      t.deleted_at,
      t.delete_reason,
      COALESCE((SELECT COUNT(*)::int FROM public.categories cat WHERE cat.tournament_id = t.id), 0) AS categories_count,
      COALESCE((SELECT COUNT(*)::int FROM public.teams tm WHERE tm.tournament_id = t.id), 0) AS teams_count,
      COALESCE((SELECT COUNT(*)::int FROM public.registrations r WHERE r.tournament_id = t.id), 0) AS registrations_count,
      (
        COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.team_sub_matches sm WHERE sm.tournament_id = t.id), 0)
      ) AS total_matches_count,
      COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id), 0) AS matches_count,
      (
        COALESCE((SELECT COUNT(*)::int FROM public.matches m WHERE m.tournament_id = t.id AND (m.status::text = 'completed' OR m.is_confirmed = true)), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.team_sub_matches sm WHERE sm.tournament_id = t.id AND sm.status IN ('confirmed', 'walkover')), 0)
      ) AS confirmed_matches_count,
      (
        COALESCE((SELECT COUNT(*)::int FROM public.financial_ledger fl WHERE fl.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.gala_cost_splits gcs WHERE gcs.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.club_fund_ledger cfl WHERE cfl.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.club_finance_transactions cft WHERE cft.tournament_id = t.id), 0)
        + COALESCE((
            SELECT COUNT(*)::int FROM public.club_dues cd
            WHERE cd.tournament_id = t.id
              AND (COALESCE(cd.amount_paid, 0) > 0 OR LOWER(COALESCE(cd.status, '')) IN ('paid', 'partial', 'settled'))
          ), 0)
      ) AS financial_entries_count,
      (
        COALESCE((SELECT COUNT(*)::int FROM public.trophy_awards ta WHERE ta.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.club_trophies ct WHERE ct.tournament_id = t.id), 0)
        + COALESCE((SELECT COUNT(*)::int FROM public.player_badges pb WHERE pb.tournament_id = t.id), 0)
        + COALESCE((
            SELECT COUNT(*)::int FROM public.title_awards tia
            WHERE tia.source_event_id = t.id::text
               OR tia.source_event_id IN (SELECT cat.id::text FROM public.categories cat WHERE cat.tournament_id = t.id)
          ), 0)
      ) AS awards_count
    FROM public.tournaments t
    LEFT JOIN public.clubs c ON c.id = t.club_id
    LEFT JOIN public.profiles ap ON ap.id = t.created_by
  ),
  with_flags AS (
    SELECT
      e.*,
      (e.confirmed_matches_count = 0 AND e.financial_entries_count = 0 AND e.awards_count = 0) AS can_hard_delete,
      (
        e.confirmed_matches_count = 0
        AND e.financial_entries_count = 0
        AND e.awards_count = 0
        AND (
          e.teams_count <= 2
          OR e.total_matches_count = 0
          OR LOWER(e.name) ~ '(test|dry-run|nháp|nhap|demo|rác|rac|thử|thu)'
        )
      ) AS is_likely_junk
    FROM enriched e
  ),
  filtered AS (
    SELECT *
    FROM with_flags wf
    WHERE
      (
        (v_filter = 'archived' AND wf.deleted_at IS NOT NULL)
        OR (
          v_filter <> 'archived'
          AND wf.deleted_at IS NULL
          AND (
            v_filter = 'all'
            OR (v_filter = 'junk' AND wf.is_likely_junk)
            OR (v_filter = 'independent' AND wf.club_id IS NULL)
            OR (v_filter = 'club' AND wf.club_id IS NOT NULL)
          )
        )
      )
      AND (
        v_search IS NULL
        OR wf.name ILIKE '%' || v_search || '%'
        OR wf.slug ILIKE '%' || v_search || '%'
        OR COALESCE(wf.organizer_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(wf.location, '') ILIKE '%' || v_search || '%'
        OR COALESCE(wf.club_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(wf.club_slug, '') ILIKE '%' || v_search || '%'
        OR COALESCE(wf.creator_name, '') ILIKE '%' || v_search || '%'
      )
  )
  SELECT
    COUNT(*)::int,
    COALESCE((
      SELECT jsonb_agg(to_jsonb(paged))
      FROM (
        SELECT *
        FROM filtered
        ORDER BY
          CASE WHEN v_filter = 'archived' THEN deleted_at END DESC NULLS LAST,
          CASE WHEN v_filter = 'junk' THEN is_likely_junk END DESC NULLS LAST,
          created_at DESC
        LIMIT v_limit OFFSET v_offset
      ) paged
    ), '[]'::jsonb)
  INTO v_total, v_items
  FROM filtered;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'counts', jsonb_build_object(
      'all', v_cnt_all,
      'junk', v_cnt_junk,
      'archived', v_cnt_archived,
      'independent', v_cnt_independent,
      'club', v_cnt_club
    )
  );
END;
$$;

-- 9. Strict execution grants
REVOKE ALL ON FUNCTION public.admin_inspect_tournament_delete_impact(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_inspect_tournament_delete_impact(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_hard_delete_junk_tournament(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_hard_delete_junk_tournament(UUID, TEXT, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_archive_tournament(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_archive_tournament(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_restore_tournament(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_restore_tournament(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_list_tournaments_for_cleanup(TEXT, TEXT, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_tournaments_for_cleanup(TEXT, TEXT, INT, INT) TO authenticated;

NOTIFY pgrst, 'reload schema';
