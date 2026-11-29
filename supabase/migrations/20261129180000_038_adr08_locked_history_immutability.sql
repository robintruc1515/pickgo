-- ============================================================================
-- Migration 038: Phase E1 — ADR-08 LOCKED Membership History Immutability
-- ============================================================================
-- 1. Add event_type to club_membership_history ('joined', 'left', 'rejoined',
--    'suspended', 'rejected', 'blocked', 'role_granted', 'role_revoked').
-- 2. Lock club_membership_history as strictly append-only:
--    REVOKE UPDATE, DELETE, TRUNCATE FROM anon, authenticated + immutable trigger.
-- 3. Update leave_club to reset club_members.role = 'member' immediately on
--    leave and log event_type = 'left'.
-- 4. Update approve_or_reject_club_membership to log lifecycle events into
--    club_membership_history.
-- ============================================================================

ALTER TABLE public.club_membership_history
  ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL DEFAULT 'left'
    CHECK (event_type IN (
      'joined',
      'left',
      'rejoined',
      'suspended',
      'rejected',
      'blocked',
      'role_granted',
      'role_revoked'
    ));

REVOKE UPDATE, DELETE, TRUNCATE ON public.club_membership_history FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_fn_club_membership_history_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'club_membership_history is append-only and cannot be updated or deleted';
END;
$$;

DROP TRIGGER IF EXISTS trg_club_membership_history_immutable ON public.club_membership_history;
CREATE TRIGGER trg_club_membership_history_immutable
  BEFORE UPDATE OR DELETE ON public.club_membership_history
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_club_membership_history_immutable();

-- Update leave_club: reset role = 'member' immediately on leave + event_type = 'left'
CREATE OR REPLACE FUNCTION public.leave_club(
  p_club_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid              UUID := auth.uid();
  v_mem              RECORD;
  v_other_owners     INTEGER := 0;
  v_other_actives    INTEGER := 0;
  v_revoked_roles    JSONB := '[]'::jsonb;
  v_now              TIMESTAMPTZ := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, club_id, user_id, role, functional_role, status, joined_at, membership_episode
  INTO v_mem
  FROM public.club_members
  WHERE club_id = p_club_id
    AND user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND';
  END IF;

  IF v_mem.status <> 'active' THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_ACTIVE';
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE user_id <> v_uid AND status = 'active'),
    COUNT(*) FILTER (WHERE user_id <> v_uid AND status = 'active' AND role = 'owner')
  INTO v_other_actives, v_other_owners
  FROM public.club_members
  WHERE club_id = p_club_id;

  IF v_mem.role = 'owner' AND v_other_actives > 0 AND v_other_owners = 0 THEN
    RAISE EXCEPTION 'SOLE_OWNER_MUST_TRANSFER_BEFORE_LEAVE';
  END IF;

  SELECT COALESCE(jsonb_agg(role_key ORDER BY role_key), '[]'::jsonb)
  INTO v_revoked_roles
  FROM public.club_membership_roles
  WHERE membership_id = v_mem.id
    AND revoked_at IS NULL;

  UPDATE public.club_membership_roles
  SET revoked_at = v_now,
      revoked_by = v_uid
  WHERE membership_id = v_mem.id
    AND revoked_at IS NULL;

  -- ADR-08 LOCKED: set status = 'left', left_at, and reset role = 'member'
  UPDATE public.club_members
  SET status = 'left',
      role = 'member',
      functional_role = 'member',
      left_at = v_now,
      updated_at = v_now
  WHERE id = v_mem.id;

  INSERT INTO public.club_membership_history (
    club_id, user_id, membership_id, episode, event_type, role, functional_role,
    joined_at, left_at, reason, revoked_roles_snapshot
  )
  VALUES (
    p_club_id, v_uid, v_mem.id, COALESCE(v_mem.membership_episode, 1), 'left',
    v_mem.role::text, v_mem.functional_role,
    v_mem.joined_at, v_now, nullif(trim(coalesce(p_reason, '')), ''), v_revoked_roles
  );

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    'leave_club',
    'club_members',
    v_mem.id,
    jsonb_build_object(
      'episode', COALESCE(v_mem.membership_episode, 1),
      'revoked_roles', v_revoked_roles,
      'reason', nullif(trim(coalesce(p_reason, '')), '')
    )
  );

  RETURN jsonb_build_object(
    'left', true,
    'club_id', p_club_id,
    'membership_id', v_mem.id,
    'episode', COALESCE(v_mem.membership_episode, 1),
    'left_at', v_now
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.leave_club(UUID, TEXT) TO authenticated;

-- Update approve_or_reject_club_membership to also append lifecycle event to club_membership_history
CREATE OR REPLACE FUNCTION public.approve_or_reject_club_membership(
  p_club_id uuid,
  p_target_user_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_membership  RECORD;
  v_next_status TEXT;
  v_event_type  TEXT;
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

  SELECT id, status, role, functional_role, joined_at, membership_episode
  INTO v_membership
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

  v_event_type := CASE
    WHEN p_decision = 'approved' AND COALESCE(v_membership.membership_episode, 1) > 1 THEN 'rejoined'
    WHEN p_decision = 'approved' THEN 'joined'
    WHEN p_decision = 'rejected' THEN 'rejected'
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

    INSERT INTO public.club_event_outbox (
      event_type, event_version, club_id, aggregate_type, aggregate_id,
      actor_id, source_system, idempotency_key, payload
    )
    VALUES (
      'club.membership.approved', 1, p_club_id, 'club_members', v_membership.id,
      auth.uid(), 'pickgo_club',
      'club:' || p_club_id::text || ':membership:' || v_membership.id::text || ':approved:v' || COALESCE(v_membership.membership_episode, 1)::text,
      jsonb_build_object('membership_id', v_membership.id, 'user_id', p_target_user_id, 'episode', COALESCE(v_membership.membership_episode, 1))
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  INSERT INTO public.club_membership_history (
    club_id, user_id, membership_id, episode, event_type, role, functional_role,
    joined_at, left_at, reason
  )
  VALUES (
    p_club_id,
    p_target_user_id,
    v_membership.id,
    COALESCE(v_membership.membership_episode, 1),
    v_event_type,
    COALESCE(v_membership.role::text, 'member'),
    COALESCE(v_membership.functional_role, 'member'),
    COALESCE(v_membership.joined_at, now()),
    NULL,
    nullif(trim(coalesce(p_reason, '')), '')
  );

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
$function$;

GRANT EXECUTE ON FUNCTION public.approve_or_reject_club_membership(uuid, uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
