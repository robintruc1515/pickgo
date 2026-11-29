-- ============================================================================
-- Migration 025: Club Admin Soft Delete, Invite by Email, and Member Removal
-- 100% Additive & Idempotent
-- ============================================================================

-- 1. Soft-delete columns on public.clubs
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_clubs_deleted_at ON public.clubs (deleted_at) WHERE deleted_at IS NULL;

-- 2. Hide soft-deleted clubs from public SELECT RLS
DROP POLICY IF EXISTS "clubs_select_public" ON public.clubs;
CREATE POLICY "clubs_select_public"
  ON public.clubs FOR SELECT
  USING (deleted_at IS NULL);

-- 3. Update get_club_invite_preview to exclude deleted clubs
CREATE OR REPLACE FUNCTION public.get_club_invite_preview(p_invite_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_club RECORD;
  v_member_count INT;
  v_my_status TEXT;
BEGIN
  SELECT id, name, slug, logo_url, description, invite_link_enabled, require_member_approval
  INTO v_club
  FROM public.clubs
  WHERE upper(invite_code) = upper(trim(p_invite_code))
    AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT count(*)::int INTO v_member_count
  FROM public.club_members
  WHERE club_id = v_club.id AND status = 'active';

  IF auth.uid() IS NOT NULL THEN
    SELECT status INTO v_my_status
    FROM public.club_members
    WHERE club_id = v_club.id AND user_id = auth.uid();
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'club', jsonb_build_object(
      'id', v_club.id,
      'name', v_club.name,
      'slug', v_club.slug,
      'logo_url', v_club.logo_url,
      'description', v_club.description,
      'invite_link_enabled', v_club.invite_link_enabled,
      'require_member_approval', v_club.require_member_approval,
      'member_count', v_member_count
    ),
    'my_status', v_my_status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_club_invite_preview(TEXT) TO anon, authenticated;

-- 4. Update join_club_by_invite_code to reject deleted clubs
CREATE OR REPLACE FUNCTION public.join_club_by_invite_code(p_invite_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club RECORD;
  v_existing RECORD;
  v_next_status TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, name, invite_link_enabled, require_member_approval
  INTO v_club
  FROM public.clubs
  WHERE upper(invite_code) = upper(trim(p_invite_code))
    AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITE_CODE_NOT_FOUND';
  END IF;

  IF NOT v_club.invite_link_enabled THEN
    RAISE EXCEPTION 'INVITE_LINK_DISABLED';
  END IF;

  SELECT id, status INTO v_existing
  FROM public.club_members
  WHERE club_id = v_club.id AND user_id = auth.uid()
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.status = 'blocked' THEN
      RAISE EXCEPTION 'USER_BLOCKED_FROM_CLUB';
    ELSIF v_existing.status = 'active' THEN
      RETURN jsonb_build_object('status', 'active', 'club_id', v_club.id, 'already_member', true);
    ELSIF v_existing.status = 'pending' THEN
      RETURN jsonb_build_object('status', 'pending', 'club_id', v_club.id, 'already_pending', true);
    ELSE
      v_next_status := CASE WHEN v_club.require_member_approval THEN 'pending' ELSE 'active' END;
      UPDATE public.club_members
      SET status = v_next_status, role = 'member', joined_at = now(), updated_at = now()
      WHERE id = v_existing.id;
      RETURN jsonb_build_object('status', v_next_status, 'club_id', v_club.id);
    END IF;
  END IF;

  v_next_status := CASE WHEN v_club.require_member_approval THEN 'pending' ELSE 'active' END;

  INSERT INTO public.club_members (club_id, user_id, role, status)
  VALUES (v_club.id, auth.uid(), 'member', v_next_status);

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club.id,
    auth.uid(),
    'join_by_invite',
    'club_members',
    auth.uid()::text,
    jsonb_build_object('status', v_next_status)
  );

  RETURN jsonb_build_object('status', v_next_status, 'club_id', v_club.id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.join_club_by_invite_code(TEXT) TO authenticated;

-- 5. Add member directly by target user_id (staff or permitted member)
CREATE OR REPLACE FUNCTION public.add_club_member_by_invite(
  p_club_id        UUID,
  p_target_user_id UUID,
  p_role           public.club_role DEFAULT 'member'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_role public.club_role;
  v_existing   RECORD;
  v_assigned   public.club_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  SELECT role INTO v_actor_role
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = auth.uid() AND status = 'active';

  IF v_actor_role IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  IF v_actor_role NOT IN ('owner', 'admin')
     AND NOT public.club_has_permission(p_club_id, auth.uid(), 'invite_members') THEN
    RAISE EXCEPTION 'FORBIDDEN_INVITE_NOT_ALLOWED';
  END IF;

  -- Only owner can assign admin; never assign owner here
  v_assigned := CASE
    WHEN p_role = 'admin' AND v_actor_role = 'owner' THEN 'admin'::public.club_role
    ELSE 'member'::public.club_role
  END;

  SELECT id, status INTO v_existing
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = p_target_user_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.status = 'blocked' THEN
      RAISE EXCEPTION 'USER_BLOCKED_FROM_CLUB';
    ELSIF v_existing.status = 'active' THEN
      RETURN jsonb_build_object('status', 'already_member', 'user_id', p_target_user_id);
    ELSE
      UPDATE public.club_members
      SET status = 'active', role = v_assigned, joined_at = now(), updated_at = now()
      WHERE id = v_existing.id;
    END IF;
  ELSE
    INSERT INTO public.club_members (club_id, user_id, role, status)
    VALUES (p_club_id, p_target_user_id, v_assigned, 'active');
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'invite_member',
    'club_members',
    p_target_user_id::text,
    jsonb_build_object('role', v_assigned)
  );

  RETURN jsonb_build_object('status', 'added', 'user_id', p_target_user_id, 'role', v_assigned);
END;
$$;

GRANT EXECUTE ON FUNCTION public.add_club_member_by_invite(UUID, UUID, public.club_role) TO authenticated;

-- 6. Invite club member by email (resolves auth.users server-side; returns USER_NOT_FOUND if absent)
CREATE OR REPLACE FUNCTION public.invite_club_member_by_email(
  p_club_id UUID,
  p_email   TEXT,
  p_role    public.club_role DEFAULT 'member'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_target_user_id UUID;
  v_display_name   TEXT;
  v_res            JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT u.id, p.name
  INTO v_target_user_id, v_display_name
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE lower(trim(u.email)) = lower(trim(p_email))
  LIMIT 1;

  IF v_target_user_id IS NULL THEN
    RETURN jsonb_build_object('status', 'USER_NOT_FOUND');
  END IF;

  v_res := public.add_club_member_by_invite(p_club_id, v_target_user_id, p_role);
  RETURN v_res || jsonb_build_object('display_name', COALESCE(v_display_name, trim(p_email)));
END;
$$;

GRANT EXECUTE ON FUNCTION public.invite_club_member_by_email(UUID, TEXT, public.club_role) TO authenticated;

-- 7. Remove / Block / Unblock club member (preserves players & match history on remove)
CREATE OR REPLACE FUNCTION public.block_or_unblock_club_member(
  p_club_id        UUID,
  p_target_user_id UUID,
  p_action         TEXT,
  p_reason         TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_role  public.club_role;
  v_target_role public.club_role;
  v_action      TEXT := lower(trim(p_action));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'CANNOT_ACTION_SELF';
  END IF;

  IF v_action NOT IN ('remove', 'block', 'unblock') THEN
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  SELECT role INTO v_actor_role
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = auth.uid() AND status = 'active';

  IF v_actor_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

  SELECT role INTO v_target_role
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'CANNOT_REMOVE_OR_BLOCK_OWNER';
  END IF;

  IF v_target_role = 'admin' AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'ONLY_OWNER_CAN_MANAGE_ADMIN';
  END IF;

  IF v_action = 'remove' THEN
    UPDATE public.club_members
    SET status = 'left',
        role = 'member',
        blocked_by = NULL,
        blocked_reason = p_reason,
        updated_at = now()
    WHERE club_id = p_club_id AND user_id = p_target_user_id;
  ELSIF v_action = 'block' THEN
    UPDATE public.club_members
    SET status = 'blocked',
        role = 'member',
        blocked_by = auth.uid(),
        blocked_reason = p_reason,
        updated_at = now()
    WHERE club_id = p_club_id AND user_id = p_target_user_id;
  ELSE
    UPDATE public.club_members
    SET status = 'active',
        blocked_by = NULL,
        blocked_reason = NULL,
        updated_at = now()
    WHERE club_id = p_club_id AND user_id = p_target_user_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    v_action || '_member',
    'club_members',
    p_target_user_id::text,
    jsonb_build_object('reason', p_reason, 'previous_role', v_target_role)
  );

  RETURN jsonb_build_object('success', true, 'action', v_action);
END;
$$;

GRANT EXECUTE ON FUNCTION public.block_or_unblock_club_member(UUID, UUID, TEXT, TEXT) TO authenticated;

-- 8. Safe Soft Delete Club (Owner only, exact name match, no in_progress tournaments)
CREATE OR REPLACE FUNCTION public.delete_club_safely(
  p_club_id      UUID,
  p_confirm_name TEXT,
  p_reason       TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_role public.club_role;
  v_club       RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT role INTO v_actor_role
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = auth.uid() AND status = 'active';

  IF v_actor_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'FORBIDDEN_OWNER_ONLY';
  END IF;

  SELECT id, name, deleted_at INTO v_club
  FROM public.clubs
  WHERE id = p_club_id
  FOR UPDATE;

  IF NOT FOUND OR v_club.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  IF trim(COALESCE(p_confirm_name, '')) <> trim(v_club.name) THEN
    RAISE EXCEPTION 'CONFIRM_NAME_MISMATCH';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tournaments
    WHERE club_id = p_club_id AND status = 'in_progress'
  ) THEN
    RAISE EXCEPTION 'ACTIVE_TOURNAMENT_EXISTS: Vui lòng hoàn tất hoặc đóng giải đang diễn ra trước khi xóa CLB';
  END IF;

  UPDATE public.clubs
  SET deleted_at = now(),
      deleted_by = auth.uid(),
      invite_link_enabled = false,
      updated_at = now()
  WHERE id = p_club_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'delete_club_safely',
    'clubs',
    p_club_id::text,
    jsonb_build_object('club_name', v_club.name, 'reason', p_reason)
  );

  RETURN jsonb_build_object('success', true, 'club_id', p_club_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_club_safely(UUID, TEXT, TEXT) TO authenticated;
