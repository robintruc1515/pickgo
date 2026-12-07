-- ============================================================================
-- Migration 120: Full-Stack 5-Layer Security Audit Remediation (Gói 1)
-- ============================================================================
-- 100% additive-only migration (no DROP TABLE, no TRUNCATE, no edits to prior
-- migrations). Remediates database, RLS, RPC, and Storage findings:
--   - SEC-01 (Critical): Block privilege self-escalation on public.profiles
--   - SEC-02 (High):     Disable & revoke unapproved claim_ghost_player_profile;
--                        add safe request_ghost_player_claim_review notification RPC
--   - SEC-04 (High):     Revoke PUBLIC, anon, authenticated EXECUTE on all internal _* helpers
--   - SEC-05 (Medium):   Restrict find_ghost_players_by_phone to active club members & revoke anon
--   - SEC-07 (Medium):   Enforce club_only tenant boundaries in get_club_legends_podiums,
--                        trophy_awards_select, achievement_evidence_storage_select,
--                        and public_assets_insert_auth
--   - SEC-09 (Low):      Enforce NULL on legacy public.profiles.phone column
-- ============================================================================

-- ============================================================================
-- 1. SEC-01 & SEC-09: Guard Privileged Columns & Legacy Phone on public.profiles
-- ============================================================================

-- Ensure legacy profiles.phone stays NULL (user phone PII lives exclusively in profile_private_contacts)
UPDATE public.profiles
SET phone = NULL
WHERE phone IS NOT NULL;

-- Ensure anon role has zero write privileges on public.profiles
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.profiles FROM anon;

-- Tighten profiles_update_own to authenticated only, non-suspended, strict auth.uid() match
DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (
    id = (SELECT auth.uid())
    AND COALESCE(is_suspended, false) = false
  )
  WITH CHECK (
    id = (SELECT auth.uid())
    AND COALESCE(is_suspended, false) = false
  );

-- IMPORTANT: SECURITY INVOKER is intentional here so current_user reflects the role
-- executing the INSERT/UPDATE ('authenticated'/'anon' via PostgREST vs 'postgres'
-- inside audited SECURITY DEFINER admin RPCs or 'service_role').
CREATE OR REPLACE FUNCTION public.trg_fn_guard_profiles_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- SEC-09: Never persist PII phone in public.profiles.phone
  NEW.phone := NULL;

  -- Trusted server / SECURITY DEFINER contexts (admin_set_platform_admin,
  -- admin_toggle_user_suspension, set_super_admin_club_bypass,
  -- admin_merge_duplicate_phone_profiles, handle_new_user, service_role)
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_platform_admin := false;
    NEW.is_suspended := false;
    NEW.suspended_reason := NULL;
    NEW.suspended_at := NULL;
    NEW.super_admin_club_bypass_enabled := false;
    NEW.merged_into_user_id := NULL;
    NEW.merged_at := NULL;
    NEW.merged_by := NULL;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.is_platform_admin IS DISTINCT FROM OLD.is_platform_admin
       OR NEW.is_suspended IS DISTINCT FROM OLD.is_suspended
       OR NEW.suspended_reason IS DISTINCT FROM OLD.suspended_reason
       OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
       OR NEW.super_admin_club_bypass_enabled IS DISTINCT FROM OLD.super_admin_club_bypass_enabled
       OR NEW.merged_into_user_id IS DISTINCT FROM OLD.merged_into_user_id
       OR NEW.merged_at IS DISTINCT FROM OLD.merged_at
       OR NEW.merged_by IS DISTINCT FROM OLD.merged_by
    THEN
      RAISE EXCEPTION 'FORBIDDEN_PRIVILEGED_PROFILE_FIELD: Không được phép chỉnh sửa trực tiếp trường phân quyền hệ thống.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profiles_privileged_columns ON public.profiles;
CREATE TRIGGER trg_guard_profiles_privileged_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_guard_profiles_privileged_columns();

-- ============================================================================
-- 2. SEC-02: Disable Unapproved claim_ghost_player_profile & Add Review Request RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.claim_ghost_player_profile(
  p_club_id   UUID,
  p_player_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'DEPRECATED_USE_GHOST_CLAIM_REQUEST: Để bảo vệ lịch sử thi đấu, việc liên kết hồ sơ VĐV cần Quản trị viên phê duyệt.'
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_ghost_player_profile(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- Safe non-mutating request RPC: notifies Club Owners/Admins without modifying players.profile_id
CREATE OR REPLACE FUNCTION public.request_ghost_player_claim_review(
  p_club_id   UUID,
  p_player_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid        UUID := auth.uid();
  v_player     RECORD;
  v_actor_name TEXT := 'Thành viên mới';
  v_staff      RECORD;
  v_notified   INT := 0;
BEGIN
  IF v_uid IS NULL OR NOT public.is_club_member(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_CLUB_MEMBER'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.id, p.club_id, p.name, p.profile_id, c.name AS club_name
  INTO v_player
  FROM public.players p
  JOIN public.clubs c ON c.id = p.club_id
  WHERE p.id = p_player_id
    AND p.club_id = p_club_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;

  IF v_player.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_CLAIMED';
  END IF;

  SELECT COALESCE(
    NULLIF(TRIM(pr.display_name), ''),
    NULLIF(TRIM(pr.full_name), ''),
    NULLIF(TRIM(pr.name), ''),
    'Thành viên mới'
  )
  INTO v_actor_name
  FROM public.profiles pr
  WHERE pr.id = v_uid;

  FOR v_staff IN
    SELECT cm.user_id
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.status = 'active'
      AND cm.role IN ('owner', 'admin')
      AND cm.user_id <> v_uid
  LOOP
    PERFORM public.upsert_grouped_notification(
      v_staff.user_id,
      v_uid,
      p_club_id,
      'ghost_claim_request',
      'club',
      'player',
      p_player_id,
      'ghost-claim:' || p_player_id::text || ':' || v_uid::text,
      format('🔗 %s đề nghị liên kết hồ sơ VĐV "%s"', v_actor_name, v_player.name),
      format('CLB %s • Vui lòng kiểm tra và nhờ Quản trị viên hệ thống/BTC xác nhận gộp hồ sơ.', v_player.club_name),
      '/clubs/' || p_club_id::text || '/members',
      jsonb_build_object(
        'club_id', p_club_id,
        'ghost_player_id', p_player_id,
        'ghost_player_name', v_player.name,
        'requester_user_id', v_uid
      )
    );
    v_notified := v_notified + 1;
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    p_club_id,
    v_uid,
    'request_ghost_player_claim_review',
    'player',
    p_player_id,
    jsonb_build_object(
      'ghost_player_name', v_player.name,
      'notified_staff_count', v_notified
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'status', 'pending_review',
    'player_id', p_player_id,
    'notified_staff_count', v_notified
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_ghost_player_claim_review(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_ghost_player_claim_review(UUID, UUID) TO authenticated;

-- ============================================================================
-- 3. SEC-04: Revoke Direct Client Execution on All Internal _* Helper Functions
-- ============================================================================

REVOKE ALL ON FUNCTION public._build_overlay_match_json(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._build_overlay_match_json(UUID) TO service_role;

REVOKE ALL ON FUNCTION public._can_view_player_form_stats(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._can_view_player_form_stats(UUID, UUID) TO service_role;

REVOKE ALL ON FUNCTION public._hidden_skill_apply_match_internal(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hidden_skill_apply_match_internal(UUID, TEXT, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public._hidden_skill_club_top_label(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hidden_skill_club_top_label(INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public._hidden_skill_eval_hysteresis(TEXT, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hidden_skill_eval_hysteresis(TEXT, NUMERIC) TO service_role;

REVOKE ALL ON FUNCTION public._hidden_skill_refresh_club_top(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hidden_skill_refresh_club_top(UUID, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public._hidden_skill_start_mmr(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hidden_skill_start_mmr(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public._hidden_skill_tier_name(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hidden_skill_tier_name(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public._hidden_skill_tier_order(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hidden_skill_tier_order(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public._normalize_club_live_scoreboard(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._normalize_club_live_scoreboard(JSONB) TO service_role;

REVOKE ALL ON FUNCTION public._sync_club_h2h_and_partnerships(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._sync_club_h2h_and_partnerships(UUID) TO service_role;

REVOKE ALL ON FUNCTION public._sync_missing_trophy_awards_from_club_trophies(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._sync_missing_trophy_awards_from_club_trophies(UUID, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public._sync_tournament_club_honors(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._sync_tournament_club_honors(UUID, TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION public._sync_tournament_rank_xp(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._sync_tournament_rank_xp(UUID) TO service_role;

REVOKE ALL ON FUNCTION public._water_compute_winner(JSONB, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._water_compute_winner(JSONB, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public._water_default_live_state(TEXT, JSONB, UUID[], UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._water_default_live_state(TEXT, JSONB, UUID[], UUID[]) TO service_role;

REVOKE ALL ON FUNCTION public._water_normalize_live_state(JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._water_normalize_live_state(JSONB, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public._water_normalize_scoring_rules(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._water_normalize_scoring_rules(JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.upsert_grouped_notification(UUID, UUID, UUID, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_grouped_notification(UUID, UUID, UUID, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;

-- ============================================================================
-- 4. SEC-05: Restrict find_ghost_players_by_phone to Active Club Members Only
-- ============================================================================

CREATE OR REPLACE FUNCTION public.find_ghost_players_by_phone(p_phone TEXT)
RETURNS TABLE (
  id UUID,
  club_id UUID,
  name TEXT,
  club_name TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_digits TEXT;
  v_last9 TEXT;
BEGIN
  IF v_caller_id IS NULL THEN
    RETURN;
  END IF;

  v_digits := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
  IF length(v_digits) < 9 THEN
    RETURN;
  END IF;

  v_last9 := right(v_digits, 9);

  RETURN QUERY
  SELECT
    p.id,
    p.club_id,
    p.name,
    c.name AS club_name
  FROM public.players p
  JOIN public.clubs c ON c.id = p.club_id
  JOIN public.club_members cm
    ON cm.club_id = p.club_id
   AND cm.user_id = v_caller_id
   AND cm.status = 'active'
  WHERE p.profile_id IS NULL
    AND p.phone IS NOT NULL
    AND length(regexp_replace(p.phone, '\D', '', 'g')) >= 9
    AND right(regexp_replace(p.phone, '\D', '', 'g'), 9) = v_last9
  LIMIT 5;
END;
$$;

REVOKE ALL ON FUNCTION public.find_ghost_players_by_phone(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_ghost_players_by_phone(TEXT) TO authenticated;

-- ============================================================================
-- 5. SEC-07: Enforce club_only Tenant Boundaries Across RPC, RLS & Storage
-- ============================================================================

-- 5A. Enforce active club membership (or platform admin bypass) in get_club_legends_podiums
CREATE OR REPLACE FUNCTION public.get_club_legends_podiums(
  p_club_id UUID
)
RETURNS TABLE (
  player_id UUID,
  user_id UUID,
  podium_seasons_count INT,
  gold_count INT,
  silver_count INT,
  bronze_count INT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  IF NOT (
    public.is_club_member(p_club_id)
    OR public.is_platform_admin_club_bypass()
    OR public.is_super_admin()
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH dedup AS (
    SELECT DISTINCT
      vp.player_id,
      vp.user_id,
      vp.tournament_id,
      vp.rank
    FROM public.v_player_tournament_podiums vp
    WHERE vp.club_id = p_club_id
      AND vp.rank IN (1, 2, 3)
  )
  SELECT
    d.player_id,
    MAX(d.user_id::text)::uuid AS user_id,
    COUNT(DISTINCT d.tournament_id)::INT AS podium_seasons_count,
    COUNT(*) FILTER (WHERE d.rank = 1)::INT AS gold_count,
    COUNT(*) FILTER (WHERE d.rank = 2)::INT AS silver_count,
    COUNT(*) FILTER (WHERE d.rank = 3)::INT AS bronze_count
  FROM dedup d
  GROUP BY d.player_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_club_legends_podiums(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_club_legends_podiums(UUID) TO authenticated, service_role;

-- 5B. Align trophy_awards_select with title_awards_select: enforce club_id match on club_only trophies
DROP POLICY IF EXISTS "trophy_awards_select" ON public.trophy_awards;
CREATE POLICY "trophy_awards_select"
  ON public.trophy_awards FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.is_platform_admin_club_bypass()
    OR EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = trophy_awards.player_id AND p.profile_id = (SELECT auth.uid())
    )
    OR (
      trophy_awards.status = 'granted'
      AND EXISTS (
        SELECT 1
        FROM public.players p
        JOIN public.profiles pr ON pr.id = p.profile_id
        WHERE p.id = trophy_awards.player_id
          AND (
            (
              pr.trophy_cabinet_visibility = 'public'
              AND trophy_awards.visibility IN ('inherit', 'public')
            )
            OR (
              trophy_awards.visibility IN ('inherit', 'club_only', 'public')
              AND pr.trophy_cabinet_visibility IN ('club_only', 'public')
              AND EXISTS (
                SELECT 1
                FROM public.club_members cm_owner
                JOIN public.club_members cm_viewer ON cm_viewer.club_id = cm_owner.club_id
                WHERE cm_owner.user_id = p.profile_id
                  AND cm_owner.status = 'active'
                  AND cm_viewer.user_id = (SELECT auth.uid())
                  AND cm_viewer.status = 'active'
                  AND (trophy_awards.club_id IS NULL OR trophy_awards.club_id = cm_owner.club_id)
              )
            )
          )
      )
    )
  );

-- 5C. Enforce active club membership for club_only objects in achievement-evidence bucket
DROP POLICY IF EXISTS "achievement_evidence_storage_select" ON storage.objects;
CREATE POLICY "achievement_evidence_storage_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'achievement-evidence'
    AND (
      owner = (SELECT auth.uid())
      OR public.is_platform_admin()
      OR EXISTS (
        SELECT 1
        FROM public.achievement_evidence ae
        LEFT JOIN public.external_achievements ea ON ea.id = ae.achievement_id
        LEFT JOIN public.players p ON p.id = ea.player_id
        WHERE ae.storage_path = storage.objects.name
          AND (
            ae.uploaded_by = (SELECT auth.uid())
            OR ae.visibility = 'public'
            OR p.profile_id = (SELECT auth.uid())
            OR (
              ae.visibility = 'club_only'
              AND p.club_id IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM public.club_members cm
                WHERE cm.club_id = p.club_id
                  AND cm.user_id = (SELECT auth.uid())
                  AND cm.status = 'active'
              )
            )
            OR (
              p.club_id IS NOT NULL
              AND public.has_club_permission(p.club_id, 'verify_achievement')
            )
          )
      )
    )
  );

-- 5D. Lock personal uploads in public-assets to the caller's own UID folder
DROP POLICY IF EXISTS public_assets_insert_auth ON storage.objects;
CREATE POLICY public_assets_insert_auth ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'public-assets'
    AND (
      public.is_platform_admin()
      OR (
        (storage.foldername(name))[1] IN ('avatars', 'covers', 'profiles')
        AND (storage.foldername(name))[2] = ((SELECT auth.uid()))::text
      )
    )
  );

-- ============================================================================
-- 6. Audit Log & PostgREST Schema Cache Reload
-- ============================================================================

INSERT INTO public.audit_logs (
  club_id,
  actor_id,
  action,
  entity_type,
  entity_id,
  details
)
VALUES (
  NULL,
  NULL,
  'security_audit_remediation_120',
  'system_migration',
  '00000000-0000-0000-0000-000000000120'::uuid,
  jsonb_build_object(
    'remediated_findings', jsonb_build_array('SEC-01', 'SEC-02', 'SEC-04', 'SEC-05', 'SEC-07', 'SEC-09'),
    'migration', '20261207113000_120_security_audit_remediation.sql'
  )
);

NOTIFY pgrst, 'reload schema';
