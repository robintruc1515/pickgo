-- ============================================================================
-- Migration 014: Club Options, Granular Permissions, Member Management (All/Admins/Blocked),
-- Pending Approval Queue & Invite Links (/join/[invite_code])
-- Safe additive migration: no DROP TABLE, no TRUNCATE.
-- ============================================================================

-- 1. Extend public.clubs
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS chat_wallpaper_url TEXT,
  ADD COLUMN IF NOT EXISTS invite_code TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS invite_link_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS require_member_approval BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{
    "edit_club_info": "staff_only",
    "send_messages": "all_members",
    "pin_messages": "staff_only",
    "create_polls": "all_members",
    "create_activities": "staff_only",
    "create_posts": "all_members",
    "invite_members": "all_members"
  }'::jsonb;

-- Populate invite_code for existing clubs
UPDATE public.clubs
SET invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
WHERE invite_code IS NULL;

CREATE OR REPLACE FUNCTION public.fn_clubs_default_invite_code()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.invite_code IS NULL OR trim(NEW.invite_code) = '' THEN
    NEW.invite_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clubs_default_invite_code ON public.clubs;
CREATE TRIGGER trg_clubs_default_invite_code
  BEFORE INSERT ON public.clubs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_clubs_default_invite_code();

-- 2. Extend public.club_members
ALTER TABLE public.club_members
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'pending', 'blocked', 'left')),
  ADD COLUMN IF NOT EXISTS invited_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS blocked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS blocked_reason TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_club_members_club_status
  ON public.club_members (club_id, status);

-- 3. Harden membership helpers to require status = 'active'
CREATE OR REPLACE FUNCTION public.is_club_member(p_club_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.club_members
    WHERE club_id = p_club_id
      AND user_id = auth.uid()
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_club_admin(p_club_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.club_members
    WHERE club_id = p_club_id
      AND user_id = auth.uid()
      AND status = 'active'
      AND role IN ('owner', 'admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_club_staff(p_club_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT public.is_club_admin(p_club_id);
$$;

-- Update v_club_member_profiles to show only active members
CREATE OR REPLACE VIEW public.v_club_member_profiles
WITH (security_invoker = true) AS
SELECT
  cm.club_id,
  cm.user_id,
  cm.role,
  cm.joined_at,
  coalesce(nullif(trim(p.display_name), ''), nullif(trim(p.name), ''), 'Thành viên') AS display_name,
  p.full_name,
  p.avatar_url,
  p.cover_url,
  p.bio,
  p.gender,
  p.dominant_hand,
  p.play_style
FROM public.club_members cm
JOIN public.profiles p ON p.id = cm.user_id
WHERE cm.status = 'active';

-- Allow active members to see other active members in club_members, and staff to see all (pending/blocked)
DROP POLICY IF EXISTS "club_members_select_member" ON public.club_members;
CREATE POLICY "club_members_select_member"
  ON public.club_members FOR SELECT
  USING (
    user_id = auth.uid()
    OR (status = 'active' AND public.is_club_member(club_id))
    OR public.is_club_staff(club_id)
  );

-- 4. Granular Permission Checker
CREATE OR REPLACE FUNCTION public.club_has_permission(
  p_club_id  UUID,
  p_perm_key TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_perm_val TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_club_member(p_club_id) THEN
    RETURN false;
  END IF;

  IF public.is_club_staff(p_club_id) THEN
    RETURN true;
  END IF;

  SELECT permissions ->> p_perm_key INTO v_perm_val
  FROM public.clubs
  WHERE id = p_club_id;

  RETURN coalesce(v_perm_val, 'staff_only') = 'all_members';
END;
$$;

GRANT EXECUTE ON FUNCTION public.club_has_permission(UUID, TEXT) TO authenticated;

-- Enforce permissions at RLS level for chat, pins, polls, activities, posts
DROP POLICY IF EXISTS "chat_messages_insert" ON public.club_chat_messages;
CREATE POLICY "chat_messages_insert"
  ON public.club_chat_messages FOR INSERT
  WITH CHECK (
    sender_user_id = auth.uid()
    AND public.club_has_permission(club_id, 'send_messages')
  );

DROP POLICY IF EXISTS "chat_pins_insert_staff" ON public.club_chat_pins;
CREATE POLICY "chat_pins_insert_staff"
  ON public.club_chat_pins FOR INSERT TO authenticated
  WITH CHECK (
    pinned_by = auth.uid()
    AND public.club_has_permission(club_id, 'pin_messages')
  );

DROP POLICY IF EXISTS "club_polls_insert_member" ON public.club_polls;
CREATE POLICY "club_polls_insert_member"
  ON public.club_polls FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND public.club_has_permission(club_id, 'create_polls')
  );

DROP POLICY IF EXISTS "club_activities_write" ON public.club_activities;
CREATE POLICY "club_activities_select_member_insert_perm"
  ON public.club_activities FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND public.club_has_permission(club_id, 'create_activities')
  );
CREATE POLICY "club_activities_update_delete_staff"
  ON public.club_activities FOR UPDATE TO authenticated
  USING (public.is_club_staff(club_id));
CREATE POLICY "club_activities_delete_staff"
  ON public.club_activities FOR DELETE TO authenticated
  USING (public.is_club_staff(club_id));

DROP POLICY IF EXISTS "club_posts_insert" ON public.club_posts;
CREATE POLICY "club_posts_insert"
  ON public.club_posts FOR INSERT TO authenticated
  WITH CHECK (
    author_user_id = auth.uid()
    AND public.club_has_permission(club_id, 'create_posts')
  );

-- 5. RPCs (SECURITY DEFINER + audit_logs)

-- 5.1. Public invite preview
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

-- 5.2. Join club via invite code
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
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT * INTO v_club
  FROM public.clubs
  WHERE upper(invite_code) = upper(trim(p_invite_code))
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITE_CODE_NOT_FOUND';
  END IF;

  IF NOT v_club.invite_link_enabled THEN
    RAISE EXCEPTION 'INVITE_LINK_DISABLED';
  END IF;

  SELECT * INTO v_existing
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
    END IF;
  END IF;

  v_next_status := CASE WHEN v_club.require_member_approval THEN 'pending' ELSE 'active' END;

  INSERT INTO public.club_members (club_id, user_id, role, status, updated_at)
  VALUES (v_club.id, auth.uid(), 'member', v_next_status, now())
  ON CONFLICT (club_id, user_id)
  DO UPDATE SET status = v_next_status, updated_at = now();

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club.id,
    auth.uid(),
    'join_by_invite_link',
    'club_members',
    auth.uid()::text,
    jsonb_build_object('status', v_next_status)
  );

  RETURN jsonb_build_object('status', v_next_status, 'club_id', v_club.id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.join_club_by_invite_code(TEXT) TO authenticated;

-- 5.3. Approve or reject pending member
CREATE OR REPLACE FUNCTION public.approve_or_reject_member(
  p_club_id UUID,
  p_user_id UUID,
  p_action  TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_club_staff(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  IF p_action = 'approve' THEN
    UPDATE public.club_members
    SET status = 'active', approved_by = auth.uid(), updated_at = now()
    WHERE club_id = p_club_id AND user_id = p_user_id AND status = 'pending';
  ELSE
    UPDATE public.club_members
    SET status = 'left', updated_at = now()
    WHERE club_id = p_club_id AND user_id = p_user_id AND status = 'pending';
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'member_' || p_action,
    'club_members',
    p_user_id::text,
    jsonb_build_object('action', p_action)
  );

  RETURN jsonb_build_object('success', true, 'action', p_action);
END;
$$;

GRANT EXECUTE ON FUNCTION public.approve_or_reject_member(UUID, UUID, TEXT) TO authenticated;

-- 5.4. Set member role (owner only can promote/demote admin)
CREATE OR REPLACE FUNCTION public.set_club_member_role(
  p_club_id        UUID,
  p_target_user_id UUID,
  p_new_role       public.club_role
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_role  public.club_role;
  v_target_role public.club_role;
BEGIN
  SELECT role INTO v_actor_role
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = auth.uid() AND status = 'active';

  IF v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'FORBIDDEN_OWNER_ONLY';
  END IF;

  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'USE_TRANSFER_OWNERSHIP_RPC';
  END IF;

  SELECT role INTO v_target_role
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = p_target_user_id AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'CANNOT_DEMOTE_OWNER';
  END IF;

  UPDATE public.club_members
  SET role = p_new_role, updated_at = now()
  WHERE club_id = p_club_id AND user_id = p_target_user_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'set_member_role',
    'club_members',
    p_target_user_id::text,
    jsonb_build_object('old_role', v_target_role, 'new_role', p_new_role)
  );

  RETURN jsonb_build_object('success', true, 'role', p_new_role);
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_club_member_role(UUID, UUID, public.club_role) TO authenticated;

-- 5.5. Transfer club ownership
CREATE OR REPLACE FUNCTION public.transfer_club_ownership(
  p_club_id      UUID,
  p_new_owner_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_role  public.club_role;
  v_target_role public.club_role;
BEGIN
  IF p_new_owner_id = auth.uid() THEN
    RAISE EXCEPTION 'ALREADY_OWNER';
  END IF;

  SELECT role INTO v_actor_role
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = auth.uid() AND status = 'active'
  FOR UPDATE;

  IF v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'FORBIDDEN_OWNER_ONLY';
  END IF;

  SELECT role INTO v_target_role
  FROM public.club_members
  WHERE club_id = p_club_id AND user_id = p_new_owner_id AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TARGET_NOT_ACTIVE_MEMBER';
  END IF;

  UPDATE public.club_members
  SET role = 'owner', updated_at = now()
  WHERE club_id = p_club_id AND user_id = p_new_owner_id;

  UPDATE public.club_members
  SET role = 'admin', updated_at = now()
  WHERE club_id = p_club_id AND user_id = auth.uid();

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'transfer_ownership',
    'clubs',
    p_club_id::text,
    jsonb_build_object('from_user_id', auth.uid(), 'to_user_id', p_new_owner_id)
  );

  RETURN jsonb_build_object('success', true, 'new_owner_id', p_new_owner_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.transfer_club_ownership(UUID, UUID) TO authenticated;

-- 5.6. Block or unblock member
CREATE OR REPLACE FUNCTION public.block_or_unblock_member(
  p_club_id        UUID,
  p_target_user_id UUID,
  p_block          BOOLEAN,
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
BEGIN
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
    RAISE EXCEPTION 'CANNOT_BLOCK_OWNER';
  END IF;

  IF v_target_role = 'admin' AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'ONLY_OWNER_CAN_BLOCK_ADMIN';
  END IF;

  IF p_block THEN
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
    CASE WHEN p_block THEN 'block_member' ELSE 'unblock_member' END,
    'club_members',
    p_target_user_id::text,
    jsonb_build_object('reason', p_reason)
  );

  RETURN jsonb_build_object('success', true, 'blocked', p_block);
END;
$$;

GRANT EXECUTE ON FUNCTION public.block_or_unblock_member(UUID, UUID, BOOLEAN, TEXT) TO authenticated;

-- 5.7. Regenerate invite code
CREATE OR REPLACE FUNCTION public.regenerate_club_invite_code(p_club_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_code TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_club_staff(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

  v_new_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  UPDATE public.clubs
  SET invite_code = v_new_code, updated_at = now()
  WHERE id = p_club_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'regenerate_invite_code',
    'clubs',
    p_club_id::text,
    jsonb_build_object('invite_code', v_new_code)
  );

  RETURN v_new_code;
END;
$$;

GRANT EXECUTE ON FUNCTION public.regenerate_club_invite_code(UUID) TO authenticated;

-- 5.8. Update club settings & info
CREATE OR REPLACE FUNCTION public.update_club_settings(
  p_club_id                 UUID,
  p_permissions             JSONB DEFAULT NULL,
  p_invite_link_enabled     BOOLEAN DEFAULT NULL,
  p_require_member_approval BOOLEAN DEFAULT NULL,
  p_chat_wallpaper_url      TEXT DEFAULT NULL,
  p_description             TEXT DEFAULT NULL,
  p_name                    TEXT DEFAULT NULL,
  p_logo_url                TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_staff boolean;
BEGIN
  v_is_staff := public.is_club_staff(p_club_id);

  -- Changing governance settings requires staff
  IF (p_permissions IS NOT NULL OR p_invite_link_enabled IS NOT NULL OR p_require_member_approval IS NOT NULL)
     AND NOT v_is_staff THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

  -- Editing info/wallpaper requires edit_club_info permission
  IF NOT v_is_staff AND NOT public.club_has_permission(p_club_id, 'edit_club_info') THEN
    RAISE EXCEPTION 'FORBIDDEN_EDIT_CLUB_INFO';
  END IF;

  UPDATE public.clubs
  SET
    permissions             = coalesce(p_permissions, permissions),
    invite_link_enabled     = coalesce(p_invite_link_enabled, invite_link_enabled),
    require_member_approval = coalesce(p_require_member_approval, require_member_approval),
    chat_wallpaper_url      = coalesce(p_chat_wallpaper_url, chat_wallpaper_url),
    description             = coalesce(p_description, description),
    name                    = coalesce(nullif(trim(p_name), ''), name),
    logo_url                = coalesce(p_logo_url, logo_url),
    updated_at              = now()
  WHERE id = p_club_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'update_club_settings',
    'clubs',
    p_club_id::text,
    jsonb_build_object(
      'permissions_changed', p_permissions IS NOT NULL,
      'invite_link_enabled', p_invite_link_enabled,
      'require_member_approval', p_require_member_approval
    )
  );

  RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_club_settings(UUID, JSONB, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, TEXT) TO authenticated;
