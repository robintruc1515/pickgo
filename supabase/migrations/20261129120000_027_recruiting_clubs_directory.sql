-- Migration 027: Recruiting Clubs Directory & Quick-Join RPCs (Additive-only)
-- 1. Add public recruiting metadata columns to clubs
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS is_recruiting BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS location_label TEXT,
  ADD COLUMN IF NOT EXISTS recruiting_note TEXT;

CREATE INDEX IF NOT EXISTS idx_clubs_recruiting_active
  ON public.clubs (is_recruiting, created_at DESC)
  WHERE deleted_at IS NULL;

-- 2. Public-safe directory of recruiting clubs (Zero PII)
CREATE OR REPLACE FUNCTION public.list_recruiting_clubs(
  p_search TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  slug TEXT,
  logo_url TEXT,
  description TEXT,
  location_label TEXT,
  recruiting_note TEXT,
  require_member_approval BOOLEAN,
  member_count BIGINT,
  my_status TEXT,
  my_role TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id,
    c.name,
    c.slug,
    c.logo_url,
    c.description,
    c.location_label,
    c.recruiting_note,
    c.require_member_approval,
    (
      SELECT count(*)::bigint
      FROM public.club_members cm_cnt
      WHERE cm_cnt.club_id = c.id
        AND cm_cnt.status = 'active'
    ) AS member_count,
    cm_me.status AS my_status,
    cm_me.role::text AS my_role
  FROM public.clubs c
  LEFT JOIN public.club_members cm_me
    ON cm_me.club_id = c.id
   AND cm_me.user_id = auth.uid()
  WHERE c.deleted_at IS NULL
    AND c.is_recruiting = true
    AND (cm_me.status IS NULL OR cm_me.status <> 'blocked')
    AND (
      p_search IS NULL
      OR trim(p_search) = ''
      OR c.name ILIKE '%' || trim(p_search) || '%'
      OR coalesce(c.location_label, '') ILIKE '%' || trim(p_search) || '%'
      OR coalesce(c.recruiting_note, '') ILIKE '%' || trim(p_search) || '%'
    )
  ORDER BY
    CASE WHEN cm_me.status = 'pending' THEN 0 ELSE 1 END,
    member_count DESC,
    c.created_at DESC
  LIMIT 50;
$$;

GRANT EXECUTE ON FUNCTION public.list_recruiting_clubs(TEXT) TO authenticated;

-- 3. Quick-join or submit join request to a recruiting club
CREATE OR REPLACE FUNCTION public.request_join_club(
  p_club_id UUID,
  p_note    TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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

  SELECT id, status INTO v_existing
  FROM public.club_members
  WHERE club_id = v_club.id AND user_id = auth.uid()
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
      SET status = v_next_status, role = 'member', joined_at = now(), updated_at = now()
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
    auth.uid()::text,
    jsonb_build_object(
      'status', v_next_status,
      'note', nullif(trim(coalesce(p_note, '')), '')
    )
  );

  RETURN jsonb_build_object('status', v_next_status, 'club_id', v_club.id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.request_join_club(UUID, TEXT) TO authenticated;

-- 4. Cancel a pending join request
CREATE OR REPLACE FUNCTION public.cancel_join_club_request(
  p_club_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  UPDATE public.club_members
  SET status = 'left', updated_at = now()
  WHERE club_id = p_club_id
    AND user_id = auth.uid()
    AND status = 'pending'
  RETURNING id INTO v_updated_id;

  IF v_updated_id IS NULL THEN
    RETURN jsonb_build_object('cancelled', false, 'club_id', p_club_id);
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'cancel_join_club_request',
    'club_members',
    auth.uid()::text,
    jsonb_build_object('cancelled', true)
  );

  RETURN jsonb_build_object('cancelled', true, 'club_id', p_club_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.cancel_join_club_request(UUID) TO authenticated;

-- 5. Extend update_club_settings with recruiting & location fields
DROP FUNCTION IF EXISTS public.update_club_settings(UUID, JSONB, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.update_club_settings(
  p_club_id                 UUID,
  p_permissions             JSONB DEFAULT NULL,
  p_invite_link_enabled     BOOLEAN DEFAULT NULL,
  p_require_member_approval BOOLEAN DEFAULT NULL,
  p_chat_wallpaper_url      TEXT DEFAULT NULL,
  p_description             TEXT DEFAULT NULL,
  p_name                    TEXT DEFAULT NULL,
  p_logo_url                TEXT DEFAULT NULL,
  p_is_recruiting           BOOLEAN DEFAULT NULL,
  p_location_label          TEXT DEFAULT NULL,
  p_recruiting_note         TEXT DEFAULT NULL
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
    p_club_id::text,
    jsonb_build_object(
      'permissions_changed', p_permissions IS NOT NULL,
      'invite_link_enabled', p_invite_link_enabled,
      'require_member_approval', p_require_member_approval,
      'is_recruiting', p_is_recruiting
    )
  );

  RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_club_settings(UUID, JSONB, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT) TO authenticated;
