-- Migration 028: Ensure recruiting clubs RPCs, accurate member_count, explicit grants, and PostgREST schema cache reload

ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_recruiting BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS location_label TEXT,
  ADD COLUMN IF NOT EXISTS recruiting_note TEXT;

CREATE INDEX IF NOT EXISTS idx_clubs_recruiting_active
  ON public.clubs (is_recruiting, created_at DESC)
  WHERE deleted_at IS NULL;

-- 1. list_recruiting_clubs(p_search TEXT DEFAULT NULL)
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
      FROM (
        SELECT cm_cnt.user_id
        FROM public.club_members cm_cnt
        WHERE cm_cnt.club_id = c.id
          AND cm_cnt.status = 'active'
        UNION
        SELECT c.created_by AS user_id
        WHERE c.created_by IS NOT NULL
      ) active_users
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

REVOKE ALL ON FUNCTION public.list_recruiting_clubs(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_recruiting_clubs(TEXT) TO authenticated;

-- 2. request_join_club(p_club_id UUID, p_note TEXT DEFAULT NULL)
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

REVOKE ALL ON FUNCTION public.request_join_club(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_join_club(UUID, TEXT) TO authenticated;

-- 3. cancel_join_club_request(p_club_id UUID)
CREATE OR REPLACE FUNCTION public.cancel_join_club_request(
  p_club_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    auth.uid()::text,
    jsonb_build_object('cancelled', true)
  );

  RETURN jsonb_build_object('cancelled', true, 'club_id', p_club_id);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_join_club_request(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_join_club_request(UUID) TO authenticated;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
