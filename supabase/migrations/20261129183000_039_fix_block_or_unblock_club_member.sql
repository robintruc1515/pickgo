-- ============================================================================
-- Migration 039: Add missing public.block_or_unblock_club_member RPC +
--                ensure blocked_at/left_at/blocked_by/blocked_reason & reload schema
-- ============================================================================

ALTER TABLE public.club_members
  ADD COLUMN IF NOT EXISTS left_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS blocked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS blocked_reason TEXT;

ALTER TABLE public.club_members
  DROP CONSTRAINT IF EXISTS chk_club_members_status;

ALTER TABLE public.club_members
  ADD CONSTRAINT chk_club_members_status
  CHECK (status IN ('invited', 'pending', 'active', 'suspended', 'left', 'rejected', 'blocked'));

CREATE OR REPLACE FUNCTION public.block_or_unblock_club_member(
  p_club_id UUID,
  p_target_user_id UUID,
  p_action TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor_id       UUID := auth.uid();
  v_actor          RECORD;
  v_target         RECORD;
  v_now            TIMESTAMPTZ := now();
  v_clean_reason   TEXT := nullif(trim(coalesce(p_reason, '')), '');
  v_revoked_roles  JSONB := '[]'::jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_action NOT IN ('remove', 'block', 'unblock') THEN
    RAISE EXCEPTION 'INVALID_ACTION: %', p_action;
  END IF;

  IF p_target_user_id = v_actor_id THEN
    RAISE EXCEPTION 'Không thể tự mời ra hoặc tự chặn chính mình.';
  END IF;

  SELECT id, role, status
  INTO v_actor
  FROM public.club_members
  WHERE club_id = p_club_id
    AND user_id = v_actor_id
    AND status = 'active'
  LIMIT 1;

  IF NOT FOUND OR (v_actor.role NOT IN ('owner', 'admin') AND NOT public.has_club_role(p_club_id, ARRAY['owner', 'admin'])) THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

  SELECT id, club_id, user_id, role, functional_role, status, joined_at, left_at, membership_episode
  INTO v_target
  FROM public.club_members
  WHERE club_id = p_club_id
    AND user_id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND';
  END IF;

  IF v_target.role = 'owner' THEN
    RAISE EXCEPTION 'Không thể mời ra hoặc chặn Chủ CLB.';
  END IF;

  IF v_actor.role = 'admin' AND v_target.role IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Phó nhóm (Admin) không có quyền mời ra hoặc chặn Chủ CLB / Admin khác.';
  END IF;

  IF p_action IN ('remove', 'block') THEN
    SELECT COALESCE(jsonb_agg(role_key ORDER BY role_key), '[]'::jsonb)
    INTO v_revoked_roles
    FROM public.club_membership_roles
    WHERE membership_id = v_target.id
      AND revoked_at IS NULL;

    UPDATE public.club_membership_roles
    SET revoked_at = v_now,
        revoked_by = v_actor_id
    WHERE membership_id = v_target.id
      AND revoked_at IS NULL;
  END IF;

  IF p_action = 'remove' THEN
    UPDATE public.club_members
    SET status = 'left',
        left_at = v_now,
        role = 'member',
        functional_role = 'member',
        updated_at = v_now
    WHERE id = v_target.id;

    INSERT INTO public.club_membership_history (
      club_id, user_id, membership_id, episode, event_type, role, functional_role,
      joined_at, left_at, reason, revoked_roles_snapshot
    )
    VALUES (
      p_club_id, p_target_user_id, v_target.id, COALESCE(v_target.membership_episode, 1), 'left',
      v_target.role::text, v_target.functional_role,
      v_target.joined_at, v_now, v_clean_reason, v_revoked_roles
    );
  ELSIF p_action = 'block' THEN
    UPDATE public.club_members
    SET status = 'blocked',
        left_at = COALESCE(v_target.left_at, v_now),
        role = 'member',
        functional_role = 'member',
        blocked_by = v_actor_id,
        blocked_at = v_now,
        blocked_reason = v_clean_reason,
        updated_at = v_now
    WHERE id = v_target.id;

    INSERT INTO public.club_membership_history (
      club_id, user_id, membership_id, episode, event_type, role, functional_role,
      joined_at, left_at, reason, revoked_roles_snapshot
    )
    VALUES (
      p_club_id, p_target_user_id, v_target.id, COALESCE(v_target.membership_episode, 1), 'blocked',
      v_target.role::text, v_target.functional_role,
      v_target.joined_at, COALESCE(v_target.left_at, v_now), v_clean_reason, v_revoked_roles
    );
  ELSE
    -- 'unblock': allow future invite/rejoin as 'left', do not restore old roles
    UPDATE public.club_members
    SET status = 'left',
        blocked_by = NULL,
        blocked_at = NULL,
        blocked_reason = NULL,
        updated_at = v_now
    WHERE id = v_target.id;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_actor_id,
    'club_member_' || p_action,
    'club_members',
    v_target.id,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'action', p_action,
      'reason', v_clean_reason,
      'revoked_roles', v_revoked_roles
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'action', p_action,
    'club_id', p_club_id,
    'target_user_id', p_target_user_id,
    'membership_id', v_target.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.block_or_unblock_club_member(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.block_or_unblock_club_member(UUID, UUID, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
