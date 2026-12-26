-- ============================================================================
-- Migration 204: Google Play Store Compliance
--   1. Profile soft-delete flags (`is_deleted`, `deleted_at`)
--   2. Relax NO ACTION / RESTRICT historical creator FKs to ON DELETE SET NULL
--      so `auth.admin.deleteUser()` succeeds without breaking match/club history
--   3. RPC `public.anonymize_and_delete_my_account(p_reason TEXT)`
--   4. Table `public.ugc_reports` + RPC `public.submit_ugc_report(...)`
-- Additive-only | Zero data loss | Preserves historical standings
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;

-- Relax historical NO ACTION / RESTRICT FKs to ON DELETE SET NULL
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('public.admin_draw_presets', 'created_by', 'admin_draw_presets_created_by_fkey', 'public.profiles(id)'),
      ('public.admin_draw_presets', 'updated_by', 'admin_draw_presets_updated_by_fkey', 'public.profiles(id)'),
      ('public.club_finance_transactions', 'created_by', 'club_finance_transactions_created_by_fkey', 'public.profiles(id)'),
      ('public.club_fund_ledger', 'recorded_by', 'club_fund_ledger_recorded_by_fkey', 'public.profiles(id)'),
      ('public.club_fund_reconciliations', 'reconciled_by', 'club_fund_reconciliations_reconciled_by_fkey', 'public.profiles(id)'),
      ('public.club_live_room_messages', 'sender_user_id', 'club_live_room_messages_sender_user_id_fkey', 'public.profiles(id)'),
      ('public.club_live_rooms', 'host_user_id', 'club_live_rooms_host_user_id_fkey', 'public.profiles(id)'),
      ('public.club_live_rooms', 'co_scorer_user_id', 'club_live_rooms_co_scorer_user_id_fkey', 'public.profiles(id)'),
      ('public.clubs', 'created_by', 'clubs_created_by_fkey', 'public.profiles(id)'),
      ('public.scar_matches', 'confirmed_by', 'scar_matches_confirmed_by_fkey', 'public.profiles(id)'),
      ('public.scar_matches', 'submitted_by', 'scar_matches_submitted_by_fkey', 'public.profiles(id)'),
      ('public.scar_sessions', 'created_by', 'scar_sessions_created_by_fkey', 'public.profiles(id)'),
      ('public.social_court_matches', 'created_by', 'social_court_matches_created_by_fkey', 'public.profiles(id)'),
      ('public.social_sessions', 'created_by', 'social_sessions_created_by_fkey', 'public.profiles(id)'),
      ('public.tournament_player_claim_links', 'created_by', 'tournament_player_claim_links_created_by_fkey', 'public.profiles(id)'),
      ('public.tournament_player_claim_links', 'claimed_by', 'tournament_player_claim_links_claimed_by_fkey', 'public.profiles(id)'),
      ('public.tournament_player_claims', 'reviewed_by', 'tournament_player_claims_reviewed_by_fkey', 'public.profiles(id)'),
      ('public.tournaments', 'created_by', 'tournaments_created_by_fkey', 'public.profiles(id)'),
      ('public.water_matches', 'created_by', 'water_matches_created_by_fkey', 'public.profiles(id)')
    ) AS t(tbl, col, con_name, ref_target)
  LOOP
    EXECUTE format('ALTER TABLE %s ALTER COLUMN %I DROP NOT NULL', r.tbl, r.col);
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', r.tbl, r.con_name);
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s ON DELETE SET NULL',
      r.tbl, r.con_name, r.col, r.ref_target
    );
  END LOOP;
END $$;

-- 3. Self-delete & anonymization RPC
CREATE OR REPLACE FUNCTION public.anonymize_and_delete_my_account(
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_sole_clubs TEXT[];
  v_players_count INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  -- Guard: cannot delete if sole active owner of an active club
  SELECT array_agg(c.name ORDER BY c.name)
  INTO v_sole_clubs
  FROM public.club_members cm
  JOIN public.clubs c ON c.id = cm.club_id
  WHERE cm.user_id = v_uid
    AND cm.role = 'owner'
    AND cm.status = 'active'
    AND c.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.club_members cm2
      WHERE cm2.club_id = cm.club_id
        AND cm2.role = 'owner'
        AND cm2.status = 'active'
        AND cm2.user_id <> v_uid
    );

  IF v_sole_clubs IS NOT NULL AND cardinality(v_sole_clubs) > 0 THEN
    RAISE EXCEPTION 'TRANSFER_CLUB_OWNERSHIP_FIRST: %', array_to_string(v_sole_clubs, ', ')
      USING ERRCODE = 'P0001';
  END IF;

  -- Purge private PII & active notifications / location / open listings
  DELETE FROM public.profile_private_contacts WHERE user_id = v_uid;
  DELETE FROM public.push_subscriptions WHERE user_id = v_uid;
  DELETE FROM public.user_location_preferences WHERE user_id = v_uid;

  UPDATE public.court_sos_requests
  SET status = 'cancelled', updated_at = now()
  WHERE creator_user_id = v_uid AND status = 'open';

  UPDATE public.tournament_partner_listings
  SET status = 'closed', updated_at = now()
  WHERE user_id = v_uid AND status = 'open';

  -- Anonymize players while preserving player_id for historical standings/matches
  UPDATE public.players
  SET profile_id = NULL,
      name = 'VĐV đã xóa tài khoản',
      phone = NULL,
      notes = NULL,
      updated_at = now()
  WHERE profile_id = v_uid;
  GET DIAGNOSTICS v_players_count = ROW_COUNT;

  -- Anonymize profile row before auth user removal
  UPDATE public.profiles
  SET display_name = 'Tài khoản đã xóa',
      name = 'Tài khoản đã xóa',
      full_name = NULL,
      bio = NULL,
      phone = NULL,
      avatar_url = NULL,
      cover_url = NULL,
      is_deleted = true,
      deleted_at = now(),
      updated_at = now()
  WHERE id = v_uid;

  -- Audit log (entity_id is UUID)
  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_uid,
    'self_account_deleted',
    'account',
    v_uid,
    jsonb_build_object(
      'reason', NULLIF(left(trim(COALESCE(p_reason, '')), 300), ''),
      'anonymized_players', v_players_count
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'anonymized_players', v_players_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.anonymize_and_delete_my_account(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.anonymize_and_delete_my_account(TEXT) TO authenticated;

-- 4. UGC Reports table & RPC
CREATE TABLE IF NOT EXISTS public.ugc_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('club_post', 'club_chat_message', 'club_story', 'court_sos_request', 'user')),
  target_id UUID NOT NULL,
  reported_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  details TEXT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'resolved', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ugc_reports_status_created
  ON public.ugc_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ugc_reports_reporter_target
  ON public.ugc_reports (reporter_user_id, target_type, target_id);

ALTER TABLE public.ugc_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ugc_reports_select_own_or_admin ON public.ugc_reports;
CREATE POLICY ugc_reports_select_own_or_admin ON public.ugc_reports
  FOR SELECT USING (
    reporter_user_id = auth.uid()
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS ugc_reports_update_admin ON public.ugc_reports;
CREATE POLICY ugc_reports_update_admin ON public.ugc_reports
  FOR UPDATE USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE OR REPLACE FUNCTION public.submit_ugc_report(
  p_target_type TEXT,
  p_target_id UUID,
  p_reported_user_id UUID DEFAULT NULL,
  p_reason TEXT DEFAULT 'inappropriate',
  p_details TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_report_id UUID;
  v_admin_uid UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_target_type NOT IN ('club_post', 'club_chat_message', 'club_story', 'court_sos_request', 'user') THEN
    RAISE EXCEPTION 'INVALID_TARGET_TYPE' USING ERRCODE = '22023';
  END IF;

  IF p_target_type = 'user' AND p_reported_user_id = v_uid THEN
    RAISE EXCEPTION 'CANNOT_REPORT_SELF' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_report_id
  FROM public.ugc_reports
  WHERE reporter_user_id = v_uid
    AND target_type = p_target_type
    AND target_id = p_target_id
    AND status = 'open'
  LIMIT 1;

  IF v_report_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'report_id', v_report_id, 'duplicate', true);
  END IF;

  INSERT INTO public.ugc_reports (
    reporter_user_id, target_type, target_id, reported_user_id, reason, details, status
  ) VALUES (
    v_uid, p_target_type, p_target_id, p_reported_user_id,
    left(COALESCE(NULLIF(trim(p_reason), ''), 'inappropriate'), 80),
    NULLIF(left(trim(COALESCE(p_details, '')), 500), ''),
    'open'
  )
  RETURNING id INTO v_report_id;

  -- Notify Super Admins for 24h moderation SLA
  FOR v_admin_uid IN
    SELECT DISTINCT p.id FROM public.profiles p
    WHERE p.is_platform_admin = true AND p.id <> v_uid
  LOOP
    INSERT INTO public.user_notifications (
      recipient_user_id, actor_user_id, type, category,
      entity_type, entity_id, title, body, target_url, metadata
    ) VALUES (
      v_admin_uid, v_uid, 'system', 'social',
      'ugc_report', v_report_id,
      '🚩 Báo cáo nội dung mới cần xử lý (24h)',
      'Loại: ' || p_target_type || ' • Lý do: ' || left(COALESCE(p_reason, 'inappropriate'), 60),
      '/admin',
      jsonb_build_object('report_id', v_report_id, 'target_type', p_target_type, 'target_id', p_target_id)
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'report_id', v_report_id, 'duplicate', false);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_ugc_report(TEXT, UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_ugc_report(TEXT, UUID, UUID, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
