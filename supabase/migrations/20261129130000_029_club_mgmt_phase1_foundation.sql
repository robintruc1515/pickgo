-- ============================================================================
-- Migration 029: PICKGO CLUB MANAGEMENT v1.1 — PHASE 1 FOUNDATION
-- Additive-only: 7-Role RBAC, 7-Status Membership, Invitations, Admin
-- Notifications, Web Push Subscriptions, Storage Hardening, Safe Archival
-- ============================================================================

-- 1. Extend public.clubs
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS region TEXT,
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'VND',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS join_policy TEXT NOT NULL DEFAULT 'approval_required',
  ADD COLUMN IF NOT EXISTS require_dual_approval BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS finance_transparency_mode TEXT NOT NULL DEFAULT 'summary_only',
  ADD COLUMN IF NOT EXISTS founded_at DATE,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.clubs'::regclass AND conname = 'chk_clubs_status'
  ) THEN
    ALTER TABLE public.clubs
      ADD CONSTRAINT chk_clubs_status CHECK (status IN ('active', 'inactive', 'archived'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.clubs'::regclass AND conname = 'chk_clubs_join_policy'
  ) THEN
    ALTER TABLE public.clubs
      ADD CONSTRAINT chk_clubs_join_policy CHECK (join_policy IN ('open', 'approval_required', 'invite_only'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.clubs'::regclass AND conname = 'chk_clubs_finance_transparency_mode'
  ) THEN
    ALTER TABLE public.clubs
      ADD CONSTRAINT chk_clubs_finance_transparency_mode CHECK (finance_transparency_mode IN ('summary_only', 'full_ledger'));
  END IF;
END $$;

-- 2. Extend public.club_members (7 statuses + lifecycle columns)
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.club_members'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.club_members DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.club_members
  ADD CONSTRAINT chk_club_members_status
    CHECK (status IN ('invited', 'pending', 'active', 'suspended', 'left', 'rejected', 'blocked'));

ALTER TABLE public.club_members
  ADD COLUMN IF NOT EXISTS left_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS join_note TEXT,
  ADD COLUMN IF NOT EXISTS board_title TEXT;

-- 3. Audit logs source_ref (ADR-07)
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS source_ref TEXT;

-- 4. Multi-role RBAC table: public.club_membership_roles (ADR-03)
CREATE TABLE IF NOT EXISTS public.club_membership_roles (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id UUID NOT NULL REFERENCES public.club_members(id) ON DELETE CASCADE,
  club_id       UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  role_key      TEXT NOT NULL CHECK (
    role_key IN (
      'owner',
      'admin',
      'treasurer',
      'activity_organizer',
      'tournament_operator',
      'member',
      'viewer_auditor'
    )
  ),
  granted_by    UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  granted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_by    UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_at    TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_club_membership_roles_active
  ON public.club_membership_roles (membership_id, role_key)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_club_membership_roles_club_active
  ON public.club_membership_roles (club_id, role_key)
  WHERE revoked_at IS NULL;

ALTER TABLE public.club_membership_roles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_membership_roles_select_member" ON public.club_membership_roles;
CREATE POLICY "club_membership_roles_select_member"
  ON public.club_membership_roles FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

-- Backfill existing club_members roles into club_membership_roles (idempotent)
INSERT INTO public.club_membership_roles (membership_id, club_id, role_key, granted_at)
SELECT
  cm.id,
  cm.club_id,
  CASE
    WHEN cm.role::text IN ('owner', 'admin', 'member') THEN cm.role::text
    ELSE 'member'
  END,
  coalesce(cm.joined_at, now())
FROM public.club_members cm
WHERE cm.status = 'active'
  AND NOT EXISTS (
    SELECT 1 FROM public.club_membership_roles cmr
    WHERE cmr.membership_id = cm.id
      AND cmr.revoked_at IS NULL
  );

-- 5. Canonical 7-role RBAC helper: public.has_club_role(p_club_id, p_roles[])
CREATE OR REPLACE FUNCTION public.has_club_role(
  p_club_id UUID,
  p_roles   TEXT[]
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.user_id = auth.uid()
      AND cm.status = 'active'
      AND (
        -- Direct match via legacy role column (backwards compatible)
        cm.role::text = ANY(p_roles)
        -- Map legacy coordinator -> activity_organizer / tournament_operator
        OR (
          cm.role::text = 'coordinator'
          AND (
            'activity_organizer' = ANY(p_roles)
            OR 'tournament_operator' = ANY(p_roles)
          )
        )
        -- Multi-role match via club_membership_roles
        OR EXISTS (
          SELECT 1
          FROM public.club_membership_roles cmr
          WHERE cmr.membership_id = cm.id
            AND cmr.club_id = p_club_id
            AND cmr.revoked_at IS NULL
            AND cmr.role_key = ANY(p_roles)
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.has_club_role(UUID, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_club_role(UUID, TEXT[]) TO authenticated;

-- 6. Invitations table: public.club_invitations
CREATE TABLE IF NOT EXISTS public.club_invitations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id    UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  invited_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  max_uses   INT CHECK (max_uses IS NULL OR max_uses > 0),
  used_count INT NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired', 'exhausted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_invitations_club ON public.club_invitations (club_id, status);

ALTER TABLE public.club_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_invitations_select_staff" ON public.club_invitations;
CREATE POLICY "club_invitations_select_staff"
  ON public.club_invitations FOR SELECT TO authenticated
  USING (public.has_club_role(club_id, ARRAY['owner', 'admin']));

-- 7. Admin Notifications Action Center: public.club_admin_notifications
CREATE TABLE IF NOT EXISTS public.club_admin_notifications (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id           UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  recipient_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type              TEXT NOT NULL,
  title             TEXT NOT NULL,
  body              TEXT,
  entity_type       TEXT,
  entity_id         TEXT,
  is_read           BOOLEAN NOT NULL DEFAULT false,
  read_at           TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_admin_notifications_recipient
  ON public.club_admin_notifications (recipient_user_id, is_read, created_at DESC);

ALTER TABLE public.club_admin_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_admin_notifications_select_own" ON public.club_admin_notifications;
CREATE POLICY "club_admin_notifications_select_own"
  ON public.club_admin_notifications FOR SELECT TO authenticated
  USING (recipient_user_id = auth.uid());

DROP POLICY IF EXISTS "club_admin_notifications_update_own" ON public.club_admin_notifications;
CREATE POLICY "club_admin_notifications_update_own"
  ON public.club_admin_notifications FOR UPDATE TO authenticated
  USING (recipient_user_id = auth.uid())
  WITH CHECK (recipient_user_id = auth.uid());

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'club_admin_notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.club_admin_notifications;
  END IF;
END $$;

-- 8. Web Push Subscriptions: public.push_subscriptions
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "push_subscriptions_own_all" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_own_all"
  ON public.push_subscriptions FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 9. Harden Storage RLS for private-financials and club-media (Cross-tenant isolation)
DROP POLICY IF EXISTS "club_media_auth_all" ON storage.objects;
DROP POLICY IF EXISTS "private_financials_auth_all" ON storage.objects;

CREATE POLICY "club_media_member_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'club-media'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.is_club_member(((storage.foldername(name))[1])::uuid)
  );

CREATE POLICY "club_media_member_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'club-media'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.is_club_member(((storage.foldername(name))[1])::uuid)
  );

CREATE POLICY "club_media_owner_or_staff_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'club-media'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND (
      owner = auth.uid()
      OR public.has_club_role(((storage.foldername(name))[1])::uuid, ARRAY['owner', 'admin'])
    )
  );

CREATE POLICY "private_financials_finance_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'private-financials'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.has_club_role(
      ((storage.foldername(name))[1])::uuid,
      ARRAY['owner', 'admin', 'treasurer', 'viewer_auditor']
    )
  );

CREATE POLICY "private_financials_finance_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'private-financials'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.has_club_role(
      ((storage.foldername(name))[1])::uuid,
      ARRAY['owner', 'admin', 'treasurer']
    )
  );

CREATE POLICY "private_financials_owner_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'private-financials'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.has_club_role(((storage.foldername(name))[1])::uuid, ARRAY['owner'])
  );

-- 10. Phase 1 RPCs
CREATE OR REPLACE FUNCTION public.assign_club_role(
  p_club_id        UUID,
  p_target_user_id UUID,
  p_role_key       TEXT,
  p_board_title    TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_membership_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_role_key NOT IN ('owner', 'admin', 'treasurer', 'activity_organizer', 'tournament_operator', 'member', 'viewer_auditor') THEN
    RAISE EXCEPTION 'INVALID_ROLE_KEY';
  END IF;

  IF p_role_key IN ('owner', 'admin') AND NOT public.has_club_role(p_club_id, ARRAY['owner']) THEN
    RAISE EXCEPTION 'FORBIDDEN_OWNER_ONLY';
  END IF;

  IF NOT public.has_club_role(p_club_id, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

  SELECT id INTO v_membership_id
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = p_target_user_id AND status = 'active'
  LIMIT 1;

  IF v_membership_id IS NULL THEN
    RAISE EXCEPTION 'ACTIVE_MEMBERSHIP_NOT_FOUND';
  END IF;

  INSERT INTO public.club_membership_roles (membership_id, club_id, role_key, granted_by)
  VALUES (v_membership_id, p_club_id, p_role_key, auth.uid())
  ON CONFLICT (membership_id, role_key) WHERE revoked_at IS NULL
  DO NOTHING;

  IF p_board_title IS NOT NULL THEN
    UPDATE public.club_members
    SET board_title = nullif(trim(p_board_title), ''), updated_at = now()
    WHERE id = v_membership_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'assign_club_role',
    'club_membership_roles',
    v_membership_id,
    jsonb_build_object('target_user_id', p_target_user_id, 'role_key', p_role_key, 'board_title', p_board_title)
  );

  RETURN jsonb_build_object('success', true, 'membership_id', v_membership_id, 'role_key', p_role_key);
END;
$$;

REVOKE ALL ON FUNCTION public.assign_club_role(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_club_role(UUID, UUID, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_club_role(
  p_club_id        UUID,
  p_target_user_id UUID,
  p_role_key       TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_membership_id UUID;
  v_owner_count   INT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_role_key IN ('owner', 'admin') AND NOT public.has_club_role(p_club_id, ARRAY['owner']) THEN
    RAISE EXCEPTION 'FORBIDDEN_OWNER_ONLY';
  END IF;

  IF NOT public.has_club_role(p_club_id, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

  SELECT id INTO v_membership_id
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = p_target_user_id
  LIMIT 1;

  IF v_membership_id IS NULL THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND';
  END IF;

  IF p_role_key = 'owner' THEN
    SELECT count(*) INTO v_owner_count
    FROM public.club_membership_roles
    WHERE club_id = p_club_id AND role_key = 'owner' AND revoked_at IS NULL;

    IF v_owner_count <= 1 THEN
      RAISE EXCEPTION 'CANNOT_REVOKE_LAST_OWNER';
    END IF;
  END IF;

  UPDATE public.club_membership_roles
  SET revoked_by = auth.uid(), revoked_at = now()
  WHERE membership_id = v_membership_id
    AND role_key = p_role_key
    AND revoked_at IS NULL;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'revoke_club_role',
    'club_membership_roles',
    v_membership_id,
    jsonb_build_object('target_user_id', p_target_user_id, 'role_key', p_role_key)
  );

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_club_role(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_club_role(UUID, UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_or_reject_club_membership(
  p_club_id        UUID,
  p_target_user_id UUID,
  p_decision       TEXT,
  p_reason         TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_membership RECORD;
  v_next_status TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.has_club_role(p_club_id, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected', 'suspended') THEN
    RAISE EXCEPTION 'INVALID_DECISION';
  END IF;

  SELECT id, status INTO v_membership
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND';
  END IF;

  v_next_status := CASE p_decision
    WHEN 'approved' THEN 'active'
    WHEN 'rejected' THEN 'rejected'
    ELSE 'suspended'
  END;

  UPDATE public.club_members
  SET
    status = v_next_status,
    approved_by = CASE WHEN p_decision = 'approved' THEN auth.uid() ELSE approved_by END,
    blocked_reason = CASE WHEN p_decision IN ('rejected', 'suspended') THEN nullif(trim(coalesce(p_reason, '')), '') ELSE blocked_reason END,
    updated_at = now()
  WHERE id = v_membership.id;

  IF p_decision = 'approved' THEN
    INSERT INTO public.club_membership_roles (membership_id, club_id, role_key, granted_by)
    VALUES (v_membership.id, p_club_id, 'member', auth.uid())
    ON CONFLICT (membership_id, role_key) WHERE revoked_at IS NULL
    DO NOTHING;
  END IF;

  UPDATE public.club_admin_notifications
  SET is_read = true, read_at = now()
  WHERE club_id = p_club_id
    AND entity_type = 'club_members'
    AND entity_id = v_membership.id::text
    AND is_read = false;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'membership_' || p_decision,
    'club_members',
    v_membership.id,
    jsonb_build_object('target_user_id', p_target_user_id, 'status', v_next_status, 'reason', p_reason)
  );

  RETURN jsonb_build_object('success', true, 'status', v_next_status, 'membership_id', v_membership.id);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_or_reject_club_membership(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_or_reject_club_membership(UUID, UUID, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.archive_club_safely(
  p_club_id UUID,
  p_reason  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.has_club_role(p_club_id, ARRAY['owner']) THEN
    RAISE EXCEPTION 'FORBIDDEN_OWNER_ONLY';
  END IF;

  UPDATE public.clubs
  SET
    status = 'archived',
    is_recruiting = false,
    invite_link_enabled = false,
    archived_at = now(),
    updated_at = now()
  WHERE id = p_club_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'archive_club_safely',
    'clubs',
    p_club_id,
    jsonb_build_object('reason', nullif(trim(coalesce(p_reason, '')), ''))
  );

  RETURN jsonb_build_object('success', true, 'status', 'archived');
END;
$$;

REVOKE ALL ON FUNCTION public.archive_club_safely(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_club_safely(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
