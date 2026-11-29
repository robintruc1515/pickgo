-- ============================================================================
-- Migration 034: Fix entity_id UUID vs TEXT mismatch in club RPCs
-- ============================================================================
-- Root cause:
--   public.audit_logs.entity_id is of type UUID, but:
--     1. public.request_join_club passed auth.uid()::text
--     2. public.cancel_join_club_request passed auth.uid()::text
--     3. public.update_club_settings passed p_club_id::text
--   Additive fix using CREATE OR REPLACE FUNCTION without altering older migrations.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.request_join_club(
  p_club_id uuid,
  p_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_club        RECORD;
  v_existing    RECORD;
  v_next_status TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, name, is_recruiting, require_member_approval
  INTO v_club
  FROM public.clubs
  WHERE id = p_club_id
    AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  IF NOT v_club.is_recruiting THEN
    RAISE EXCEPTION 'CLUB_NOT_RECRUITING';
  END IF;

  SELECT id, status
  INTO v_existing
  FROM public.club_members
  WHERE club_id = v_club.id
    AND user_id = auth.uid()
  FOR UPDATE;

  v_next_status := CASE WHEN v_club.require_member_approval THEN 'pending' ELSE 'active' END;

  IF FOUND THEN
    IF v_existing.status = 'blocked' THEN
      RAISE EXCEPTION 'USER_BLOCKED_FROM_CLUB';
    ELSIF v_existing.status = 'active' THEN
      RETURN jsonb_build_object('status', 'active', 'club_id', v_club.id, 'already_member', true);
    ELSIF v_existing.status = 'pending' THEN
      RETURN jsonb_build_object('status', 'pending', 'club_id', v_club.id, 'already_pending', true);
    ELSE
      UPDATE public.club_members
      SET status = v_next_status,
          role = 'member',
          joined_at = now(),
          updated_at = now()
      WHERE id = v_existing.id;
    END IF;
  ELSE
    INSERT INTO public.club_members (club_id, user_id, role, status)
    VALUES (v_club.id, auth.uid(), 'member', v_next_status);
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club.id,
    auth.uid(),
    'request_join_club',
    'club_members',
    auth.uid(),
    jsonb_build_object(
      'status', v_next_status,
      'note', nullif(trim(coalesce(p_note, '')), '')
    )
  );

  RETURN jsonb_build_object('status', v_next_status, 'club_id', v_club.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_join_club_request(
  p_club_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_deleted_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  DELETE FROM public.club_members
  WHERE club_id = p_club_id
    AND user_id = auth.uid()
    AND status = 'pending'
  RETURNING id INTO v_deleted_id;

  IF v_deleted_id IS NULL THEN
    RETURN jsonb_build_object('cancelled', false, 'club_id', p_club_id);
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'cancel_join_club_request',
    'club_members',
    auth.uid(),
    jsonb_build_object('cancelled', true, 'membership_id', v_deleted_id)
  );

  RETURN jsonb_build_object('cancelled', true, 'club_id', p_club_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_club_settings(
  p_club_id uuid,
  p_permissions jsonb DEFAULT NULL::jsonb,
  p_invite_link_enabled boolean DEFAULT NULL::boolean,
  p_require_member_approval boolean DEFAULT NULL::boolean,
  p_chat_wallpaper_url text DEFAULT NULL::text,
  p_description text DEFAULT NULL::text,
  p_name text DEFAULT NULL::text,
  p_logo_url text DEFAULT NULL::text,
  p_is_recruiting boolean DEFAULT NULL::boolean,
  p_location_label text DEFAULT NULL::text,
  p_recruiting_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_is_staff boolean;
BEGIN
  v_is_staff := public.is_club_staff(p_club_id);

  IF (p_permissions IS NOT NULL OR p_invite_link_enabled IS NOT NULL OR p_require_member_approval IS NOT NULL OR p_is_recruiting IS NOT NULL)
    AND NOT v_is_staff THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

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
    is_recruiting           = coalesce(p_is_recruiting, is_recruiting),
    location_label          = CASE WHEN p_location_label IS NULL THEN location_label ELSE nullif(trim(p_location_label), '') END,
    recruiting_note         = CASE WHEN p_recruiting_note IS NULL THEN recruiting_note ELSE nullif(trim(p_recruiting_note), '') END,
    updated_at              = now()
  WHERE id = p_club_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'update_club_settings',
    'clubs',
    p_club_id,
    jsonb_build_object(
      'permissions_changed', p_permissions IS NOT NULL,
      'invite_link_enabled', p_invite_link_enabled,
      'require_member_approval', p_require_member_approval,
      'is_recruiting', p_is_recruiting
    )
  );

  RETURN jsonb_build_object('success', true);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.request_join_club(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_join_club_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_club_settings(uuid, jsonb, boolean, boolean, text, text, text, text, boolean, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
