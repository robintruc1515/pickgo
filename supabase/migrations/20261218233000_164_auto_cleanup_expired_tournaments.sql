-- Migration 164: 2-Stage Daily Auto-Cleanup for Expired Unplayed Tournaments
-- Additive-only migration. Protects active, completed, financial, award, and future real tournaments.

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS auto_cleanup_exempt BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_tournaments_expired_cleanup
  ON public.tournaments (start_date, status)
  WHERE deleted_at IS NULL AND auto_cleanup_exempt = false;

-- 1. Shared internal atomic hard-delete helper (used by both Super Admin & automated 2nd-stage purge)
CREATE OR REPLACE FUNCTION public._hard_delete_junk_tournament_core(
  p_tournament_id UUID,
  p_actor_user_id UUID DEFAULT NULL,
  p_action TEXT DEFAULT 'super_admin_hard_delete_tournament',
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
  v_active_matches_count INT := 0;
  v_financial_entries_count INT := 0;
  v_awards_count INT := 0;
  v_teams_count INT := 0;
  v_registrations_count INT := 0;
  v_total_matches_count INT := 0;
  v_candidate_ghost_ids UUID[] := ARRAY[]::UUID[];
  v_gid UUID;
  v_cleaned_ghosts INT := 0;
  v_clean_reason TEXT := COALESCE(NULLIF(TRIM(p_reason), ''), 'Xóa giải đấu rác');
  v_actor_role TEXT := CASE WHEN p_actor_user_id IS NULL THEN 'system_cron' ELSE 'platform_admin' END;
  v_snapshot JSONB;
BEGIN
  SELECT * INTO v_t FROM public.tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  SELECT COUNT(*)::int INTO v_teams_count FROM public.teams WHERE tournament_id = p_tournament_id;
  SELECT COUNT(*)::int INTO v_registrations_count FROM public.registrations WHERE tournament_id = p_tournament_id;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE status::text = 'completed' OR is_confirmed = true)::int,
    COUNT(*) FILTER (WHERE status::text IN ('in_progress', 'submitted', 'walkover'))::int
  INTO v_total_matches_count, v_confirmed_matches_count, v_active_matches_count
  FROM public.matches
  WHERE tournament_id = p_tournament_id;

  SELECT
    v_total_matches_count + COUNT(*)::int,
    v_confirmed_matches_count + COUNT(*) FILTER (WHERE status IN ('confirmed', 'walkover'))::int,
    v_active_matches_count + COUNT(*) FILTER (WHERE status IN ('in_progress', 'submitted'))::int
  INTO v_total_matches_count, v_confirmed_matches_count, v_active_matches_count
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

  IF v_confirmed_matches_count > 0 OR v_active_matches_count > 0 THEN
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
    'start_date', v_t.start_date,
    'end_date', v_t.end_date,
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

  -- Preserve audit logs by detaching tournament_id before cascade delete
  UPDATE public.audit_logs SET tournament_id = NULL WHERE tournament_id = p_tournament_id;

  -- Preserve community/history tables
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

  -- Bottom-up child deletes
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
    p_actor_user_id,
    COALESCE(NULLIF(TRIM(p_action), ''), 'super_admin_hard_delete_tournament'),
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'actor_role', v_actor_role,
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

-- 2. Refactor Super Admin hard-delete wrapper to reuse _hard_delete_junk_tournament_core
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
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  RETURN public._hard_delete_junk_tournament_core(
    p_tournament_id,
    auth.uid(),
    'super_admin_hard_delete_tournament',
    COALESCE(NULLIF(TRIM(p_reason), ''), 'Super Admin xóa giải đấu rác'),
    COALESCE(p_cleanup_orphan_ghosts, false)
  );
END;
$$;

-- 3. 2-Stage Daily Auto-Cleanup for Expired Unplayed Tournaments
CREATE OR REPLACE FUNCTION public.auto_cleanup_expired_tournaments(
  p_archive_grace_days INT DEFAULT 3,
  p_purge_after_days INT DEFAULT 7,
  p_dry_run BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_grace_days INT := GREATEST(COALESCE(p_archive_grace_days, 3), 1);
  v_purge_days INT := GREATEST(COALESCE(p_purge_after_days, 7), 1);
  v_cutoff_date DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - v_grace_days;
  v_purge_before TIMESTAMPTZ := now() - make_interval(days => v_purge_days);
  v_dry_run BOOLEAN := COALESCE(p_dry_run, false);

  v_to_archive_count INT := 0;
  v_archived_count INT := 0;
  v_archived_list JSONB := '[]'::jsonb;

  v_to_purge_count INT := 0;
  v_purged_count INT := 0;
  v_purged_list JSONB := '[]'::jsonb;

  v_skipped_reasons JSONB := '[]'::jsonb;

  rec RECORD;
  v_teams_count INT;
  v_active_or_done_matches INT;
  v_financial_cnt INT;
  v_awards_cnt INT;
  v_locked_id UUID;
  v_archive_reason TEXT := 'auto_expired_after_' || v_grace_days || '_days';
  v_purge_reason TEXT := 'Tự động xóa vĩnh viễn giải quá hạn sau ' || v_purge_days || ' ngày lưu trữ';
BEGIN
  -- STAGE 1: AUTO-ARCHIVE EXPIRED UNPLAYED TOURNAMENTS (deleted_at IS NULL)
  FOR rec IN
    SELECT
      t.id,
      t.name,
      t.slug,
      t.club_id,
      c.name AS club_name,
      t.status::text AS status,
      t.start_date,
      t.end_date
    FROM public.tournaments t
    LEFT JOIN public.clubs c ON c.id = t.club_id
    WHERE t.deleted_at IS NULL
      AND t.auto_cleanup_exempt = false
      AND COALESCE(t.end_date, t.start_date) IS NOT NULL
      AND COALESCE(t.end_date, t.start_date) < v_cutoff_date
      AND t.status::text NOT IN ('in_progress', 'completed', 'archived')
    ORDER BY COALESCE(t.end_date, t.start_date) ASC, t.created_at ASC
  LOOP
    SELECT
      COALESCE((
        SELECT COUNT(*)::int FROM public.matches m
        WHERE m.tournament_id = rec.id
          AND (m.status::text IN ('in_progress', 'submitted', 'completed', 'walkover') OR m.is_confirmed = true)
      ), 0)
      + COALESCE((
        SELECT COUNT(*)::int FROM public.team_sub_matches sm
        WHERE sm.tournament_id = rec.id
          AND sm.status IN ('in_progress', 'submitted', 'confirmed', 'walkover')
      ), 0)
    INTO v_active_or_done_matches;

    IF v_active_or_done_matches > 0 THEN
      v_skipped_reasons := v_skipped_reasons || jsonb_build_object(
        'id', rec.id,
        'name', rec.name,
        'start_date', rec.start_date,
        'reason', format('Được bảo vệ: có %s trận đang đấu/đã chốt', v_active_or_done_matches)
      );
      CONTINUE;
    END IF;

    v_financial_cnt :=
      COALESCE((SELECT COUNT(*)::int FROM public.financial_ledger WHERE tournament_id = rec.id), 0)
      + COALESCE((SELECT COUNT(*)::int FROM public.gala_cost_splits WHERE tournament_id = rec.id), 0)
      + COALESCE((SELECT COUNT(*)::int FROM public.club_fund_ledger WHERE tournament_id = rec.id), 0)
      + COALESCE((SELECT COUNT(*)::int FROM public.club_finance_transactions WHERE tournament_id = rec.id), 0)
      + COALESCE((
          SELECT COUNT(*)::int FROM public.club_dues
          WHERE tournament_id = rec.id
            AND (COALESCE(amount_paid, 0) > 0 OR LOWER(COALESCE(status, '')) IN ('paid', 'partial', 'settled'))
        ), 0);

    IF v_financial_cnt > 0 THEN
      v_skipped_reasons := v_skipped_reasons || jsonb_build_object(
        'id', rec.id,
        'name', rec.name,
        'start_date', rec.start_date,
        'reason', format('Được bảo vệ: có %s bản ghi sổ quỹ/lệ phí', v_financial_cnt)
      );
      CONTINUE;
    END IF;

    v_awards_cnt :=
      COALESCE((SELECT COUNT(*)::int FROM public.trophy_awards WHERE tournament_id = rec.id), 0)
      + COALESCE((SELECT COUNT(*)::int FROM public.club_trophies WHERE tournament_id = rec.id), 0)
      + COALESCE((SELECT COUNT(*)::int FROM public.player_badges WHERE tournament_id = rec.id), 0)
      + COALESCE((
          SELECT COUNT(*)::int FROM public.title_awards ta
          WHERE ta.source_event_id = rec.id::text
             OR ta.source_event_id IN (SELECT cat.id::text FROM public.categories cat WHERE cat.tournament_id = rec.id)
        ), 0);

    IF v_awards_cnt > 0 THEN
      v_skipped_reasons := v_skipped_reasons || jsonb_build_object(
        'id', rec.id,
        'name', rec.name,
        'start_date', rec.start_date,
        'reason', format('Được bảo vệ: có %s cúp/danh hiệu', v_awards_cnt)
      );
      CONTINUE;
    END IF;

    SELECT COUNT(*)::int INTO v_teams_count FROM public.teams WHERE tournament_id = rec.id;

    v_to_archive_count := v_to_archive_count + 1;
    v_archived_list := v_archived_list || jsonb_build_object(
      'id', rec.id,
      'name', rec.name,
      'slug', rec.slug,
      'club_name', rec.club_name,
      'start_date', rec.start_date,
      'end_date', rec.end_date,
      'status', rec.status,
      'teams_count', v_teams_count
    );

    IF NOT v_dry_run THEN
      SELECT id INTO v_locked_id
      FROM public.tournaments
      WHERE id = rec.id AND deleted_at IS NULL
      FOR UPDATE SKIP LOCKED;

      IF v_locked_id IS NOT NULL THEN
        UPDATE public.tournaments
        SET deleted_at = now(),
            deleted_by = NULL,
            delete_reason = v_archive_reason,
            updated_at = now()
        WHERE id = rec.id;

        UPDATE public.referee_tokens
        SET is_active = false
        WHERE tournament_id = rec.id AND is_active = true;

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
          rec.club_id,
          rec.id,
          NULL,
          'auto_archive_expired_tournament',
          'tournament',
          rec.id,
          jsonb_build_object(
            'actor_role', 'system_cron',
            'mode', 'auto_archive',
            'reason', v_archive_reason,
            'old_value', jsonb_build_object(
              'name', rec.name,
              'start_date', rec.start_date,
              'end_date', rec.end_date,
              'status', rec.status,
              'teams_count', v_teams_count
            )
          )
        );

        v_archived_count := v_archived_count + 1;
      END IF;
    END IF;
  END LOOP;

  -- STAGE 2: AUTO-PURGE AUTO-EXPIRED TOURNAMENTS AFTER N DAYS IN ARCHIVE
  FOR rec IN
    SELECT
      t.id,
      t.name,
      t.slug,
      c.name AS club_name,
      t.start_date,
      t.deleted_at,
      t.delete_reason
    FROM public.tournaments t
    LEFT JOIN public.clubs c ON c.id = t.club_id
    WHERE t.deleted_at IS NOT NULL
      AND t.delete_reason LIKE 'auto_expired_%'
      AND t.deleted_at < v_purge_before
      AND t.auto_cleanup_exempt = false
    ORDER BY t.deleted_at ASC
  LOOP
    v_to_purge_count := v_to_purge_count + 1;
    v_purged_list := v_purged_list || jsonb_build_object(
      'id', rec.id,
      'name', rec.name,
      'slug', rec.slug,
      'club_name', rec.club_name,
      'start_date', rec.start_date,
      'deleted_at', rec.deleted_at,
      'delete_reason', rec.delete_reason
    );

    IF NOT v_dry_run THEN
      BEGIN
        PERFORM public._hard_delete_junk_tournament_core(
          rec.id,
          NULL,
          'auto_purge_expired_tournament',
          v_purge_reason,
          true
        );
        v_purged_count := v_purged_count + 1;
      EXCEPTION WHEN OTHERS THEN
        v_skipped_reasons := v_skipped_reasons || jsonb_build_object(
          'id', rec.id,
          'name', rec.name,
          'start_date', rec.start_date,
          'reason', format('Không thể tự xóa hẳn: %s', SQLERRM)
        );
      END;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'dry_run', v_dry_run,
    'cutoff_date', v_cutoff_date,
    'purge_before', v_purge_before,
    'archive_grace_days', v_grace_days,
    'purge_after_days', v_purge_days,
    'to_archive_count', v_to_archive_count,
    'archived_count', v_archived_count,
    'archived_tournaments', v_archived_list,
    'to_purge_count', v_to_purge_count,
    'purged_count', v_purged_count,
    'purged_tournaments', v_purged_list,
    'skipped_reasons', v_skipped_reasons
  );
END;
$$;

-- 4. Super Admin manual trigger wrapper (Dry-run preview or execute)
CREATE OR REPLACE FUNCTION public.admin_run_expired_tournament_cleanup(
  p_archive_grace_days INT DEFAULT 3,
  p_purge_after_days INT DEFAULT 7,
  p_dry_run BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  RETURN public.auto_cleanup_expired_tournaments(
    p_archive_grace_days,
    p_purge_after_days,
    COALESCE(p_dry_run, true)
  );
END;
$$;

-- 5. Update admin_restore_tournament to exempt auto-expired restored tournaments from next night sweep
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
  v_was_auto_expired BOOLEAN := false;
  v_next_exempt BOOLEAN := false;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_t FROM public.tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  v_was_auto_expired := COALESCE(v_t.delete_reason, '') LIKE 'auto_expired_%';
  v_next_exempt := CASE WHEN v_was_auto_expired THEN true ELSE COALESCE(v_t.auto_cleanup_exempt, false) END;

  UPDATE public.tournaments
  SET deleted_at = NULL,
      deleted_by = NULL,
      delete_reason = NULL,
      auto_cleanup_exempt = v_next_exempt,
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
      'was_auto_expired', v_was_auto_expired,
      'auto_cleanup_exempt', v_next_exempt,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'restored', true,
    'tournament_id', p_tournament_id,
    'tournament_name', v_t.name,
    'was_auto_expired', v_was_auto_expired,
    'auto_cleanup_exempt', v_next_exempt
  );
END;
$$;

-- 6. Strict function privileges
REVOKE ALL ON FUNCTION public._hard_delete_junk_tournament_core(UUID, UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hard_delete_junk_tournament_core(UUID, UUID, TEXT, TEXT, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public.auto_cleanup_expired_tournaments(INT, INT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_cleanup_expired_tournaments(INT, INT, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public.admin_run_expired_tournament_cleanup(INT, INT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_run_expired_tournament_cleanup(INT, INT, BOOLEAN) TO authenticated;

-- 7. Schedule daily 03:00 AM GMT+7 (20:00 UTC) pg_cron job idempotently when pg_cron is permitted
DO $$
DECLARE
  v_existing_job_id BIGINT;
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron not enabled here: %', SQLERRM;
    RETURN;
  END;

  IF to_regclass('cron.job') IS NOT NULL THEN
    FOR v_existing_job_id IN
      SELECT jobid FROM cron.job WHERE jobname = 'pickgo_daily_cleanup_expired_tournaments'
    LOOP
      PERFORM cron.unschedule(v_existing_job_id);
    END LOOP;

    PERFORM cron.schedule(
      'pickgo_daily_cleanup_expired_tournaments',
      '0 20 * * *',
      $cron$SELECT public.auto_cleanup_expired_tournaments(3, 7, false);$cron$
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not schedule pg_cron job: %', SQLERRM;
END $$;

NOTIFY pgrst, 'reload schema';
