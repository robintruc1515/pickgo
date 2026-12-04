-- ============================================================================
-- Migration 099: Owner-only Club Join Policy Toggle (Need Approval vs Open Join)
-- 100% Additive & Idempotent
-- ============================================================================

-- 1. Ensure require_member_approval exists on public.clubs
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS require_member_approval BOOLEAN NOT NULL DEFAULT true;

-- 2. Dedicated Owner-only RPC: update_club_join_policy
CREATE OR REPLACE FUNCTION public.update_club_join_policy(
  p_club_id                  UUID,
  p_require_approval         BOOLEAN,
  p_approve_existing_pending BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_owner       BOOLEAN := false;
  v_pending        RECORD;
  v_approved_count INT := 0;
  v_event_type     TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.user_id = auth.uid()
      AND cm.status = 'active'
      AND (
        cm.role::text = 'owner'
        OR EXISTS (
          SELECT 1
          FROM public.club_membership_roles cmr
          WHERE cmr.membership_id = cm.id
            AND cmr.club_id = p_club_id
            AND cmr.role_key = 'owner'
            AND cmr.revoked_at IS NULL
        )
      )
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    RAISE EXCEPTION 'FORBIDDEN_OWNER_ONLY';
  END IF;

  UPDATE public.clubs
  SET
    require_member_approval = p_require_approval,
    updated_at              = now()
  WHERE id = p_club_id
    AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  IF p_require_approval = false AND COALESCE(p_approve_existing_pending, false) = true THEN
    FOR v_pending IN
      SELECT id, user_id, joined_at, membership_episode
      FROM public.club_members
      WHERE club_id = p_club_id
        AND status = 'pending'
      FOR UPDATE
    LOOP
      v_event_type := CASE
        WHEN COALESCE(v_pending.membership_episode, 1) > 1 THEN 'rejoined'
        ELSE 'joined'
      END;

      UPDATE public.club_members
      SET
        status          = 'active',
        role            = 'member',
        functional_role = 'member',
        joined_at       = now(),
        left_at         = NULL,
        approved_by     = auth.uid(),
        updated_at      = now()
      WHERE id = v_pending.id;

      INSERT INTO public.club_membership_roles (membership_id, club_id, role_key, granted_by)
      VALUES (v_pending.id, p_club_id, 'member', auth.uid())
      ON CONFLICT (membership_id, role_key) WHERE revoked_at IS NULL
      DO NOTHING;

      INSERT INTO public.club_membership_history (
        club_id, user_id, membership_id, episode, event_type, role, functional_role,
        joined_at, left_at, reason
      )
      VALUES (
        p_club_id,
        v_pending.user_id,
        v_pending.id,
        COALESCE(v_pending.membership_episode, 1),
        v_event_type,
        'member',
        'member',
        now(),
        NULL,
        'auto_approved_open_join_policy'
      );

      UPDATE public.club_admin_notifications
      SET is_read = true, read_at = now()
      WHERE club_id = p_club_id
        AND entity_type = 'club_members'
        AND entity_id = v_pending.id::text
        AND is_read = false;

      v_approved_count := v_approved_count + 1;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    auth.uid(),
    'update_club_join_policy',
    'clubs',
    p_club_id,
    jsonb_build_object(
      'require_member_approval', p_require_approval,
      'approve_existing_pending', COALESCE(p_approve_existing_pending, false),
      'approved_pending_count', v_approved_count
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'club_id', p_club_id,
    'require_member_approval', p_require_approval,
    'approved_pending_count', v_approved_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_club_join_policy(UUID, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_club_join_policy(UUID, BOOLEAN, BOOLEAN) TO authenticated;

-- 3. Harden update_club_settings so only Owner can mutate p_require_member_approval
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
  v_is_owner boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_require_member_approval IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.club_id = p_club_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
        AND (
          cm.role::text = 'owner'
          OR EXISTS (
            SELECT 1
            FROM public.club_membership_roles cmr
            WHERE cmr.membership_id = cm.id
              AND cmr.club_id = p_club_id
              AND cmr.role_key = 'owner'
              AND cmr.revoked_at IS NULL
          )
        )
    ) INTO v_is_owner;

    IF NOT v_is_owner THEN
      RAISE EXCEPTION 'FORBIDDEN_OWNER_ONLY';
    END IF;
  END IF;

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

REVOKE ALL ON FUNCTION public.update_club_settings(uuid, jsonb, boolean, boolean, text, text, text, text, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_club_settings(uuid, jsonb, boolean, boolean, text, text, text, text, boolean, text, text) TO authenticated;

-- 4. Synchronize request_join_club with require_member_approval & strict blocked/rejoin handling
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
  v_club         RECORD;
  v_existing     RECORD;
  v_next_status  TEXT;
  v_mem_id       UUID;
  v_episode      INT;
  v_event_type   TEXT;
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

  SELECT id, status, membership_episode
  INTO v_existing
  FROM public.club_members
  WHERE club_id = v_club.id
    AND user_id = auth.uid()
  FOR UPDATE;

  v_next_status := CASE WHEN v_club.require_member_approval THEN 'pending' ELSE 'active' END;

  IF FOUND THEN
    IF v_existing.status = 'blocked' THEN
      RAISE EXCEPTION 'CLUB_MEMBER_BLOCKED';
    ELSIF v_existing.status = 'active' THEN
      RETURN jsonb_build_object('status', 'active', 'club_id', v_club.id, 'already_member', true);
    ELSIF v_existing.status = 'pending' THEN
      IF NOT v_club.require_member_approval THEN
        v_episode := COALESCE(v_existing.membership_episode, 1);
        UPDATE public.club_members
        SET status          = 'active',
            role            = 'member',
            functional_role = 'member',
            joined_at       = now(),
            left_at         = NULL,
            updated_at      = now()
        WHERE id = v_existing.id
        RETURNING id INTO v_mem_id;

        v_next_status := 'active';
        v_event_type := CASE WHEN v_episode > 1 THEN 'rejoined' ELSE 'joined' END;
      ELSE
        RETURN jsonb_build_object('status', 'pending', 'club_id', v_club.id, 'already_pending', true);
      END IF;
    ELSE
      -- Re-joining after 'left' / 'rejected': increment episode if previously 'left', NEVER restore old role
      v_episode := CASE
        WHEN v_existing.status = 'left' THEN COALESCE(v_existing.membership_episode, 1) + 1
        ELSE COALESCE(v_existing.membership_episode, 1)
      END;
      UPDATE public.club_members
      SET status             = v_next_status,
          role               = 'member',
          functional_role    = 'member',
          joined_at          = now(),
          left_at            = NULL,
          membership_episode = v_episode,
          updated_at         = now()
      WHERE id = v_existing.id
      RETURNING id INTO v_mem_id;

      v_event_type := CASE WHEN v_episode > 1 THEN 'rejoined' ELSE 'joined' END;
    END IF;
  ELSE
    v_episode := 1;
    v_event_type := 'joined';
    INSERT INTO public.club_members (club_id, user_id, role, functional_role, status, membership_episode, joined_at)
    VALUES (v_club.id, auth.uid(), 'member', 'member', v_next_status, v_episode, now())
    RETURNING id INTO v_mem_id;
  END IF;

  IF v_next_status = 'active' THEN
    INSERT INTO public.club_membership_roles (membership_id, club_id, role_key, granted_by)
    VALUES (v_mem_id, v_club.id, 'member', auth.uid())
    ON CONFLICT (membership_id, role_key) WHERE revoked_at IS NULL
    DO NOTHING;

    INSERT INTO public.club_membership_history (
      club_id, user_id, membership_id, episode, event_type, role, functional_role,
      joined_at, left_at, reason
    )
    VALUES (
      v_club.id,
      auth.uid(),
      v_mem_id,
      v_episode,
      v_event_type,
      'member',
      'member',
      now(),
      NULL,
      nullif(trim(coalesce(p_note, '')), '')
    );
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club.id,
    auth.uid(),
    'request_join_club',
    'club_members',
    v_mem_id,
    jsonb_build_object(
      'status', v_next_status,
      'require_member_approval', v_club.require_member_approval,
      'note', nullif(trim(coalesce(p_note, '')), '')
    )
  );

  RETURN jsonb_build_object('status', v_next_status, 'club_id', v_club.id, 'membership_id', v_mem_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.request_join_club(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_join_club(uuid, text) TO authenticated;

-- 5. Synchronize join_club_by_invite_code with require_member_approval, UUID audit log & strict blocked/rejoin handling
CREATE OR REPLACE FUNCTION public.join_club_by_invite_code(p_invite_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club        RECORD;
  v_existing    RECORD;
  v_next_status TEXT;
  v_mem_id      UUID;
  v_episode     INT;
  v_event_type  TEXT;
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

  SELECT id, status, membership_episode
  INTO v_existing
  FROM public.club_members
  WHERE club_id = v_club.id
    AND user_id = auth.uid()
  FOR UPDATE;

  v_next_status := CASE WHEN v_club.require_member_approval THEN 'pending' ELSE 'active' END;

  IF FOUND THEN
    IF v_existing.status = 'blocked' THEN
      RAISE EXCEPTION 'CLUB_MEMBER_BLOCKED';
    ELSIF v_existing.status = 'active' THEN
      RETURN jsonb_build_object('status', 'active', 'club_id', v_club.id, 'already_member', true);
    ELSIF v_existing.status = 'pending' THEN
      IF NOT v_club.require_member_approval THEN
        v_episode := COALESCE(v_existing.membership_episode, 1);
        UPDATE public.club_members
        SET status          = 'active',
            role            = 'member',
            functional_role = 'member',
            joined_at       = now(),
            left_at         = NULL,
            updated_at      = now()
        WHERE id = v_existing.id
        RETURNING id INTO v_mem_id;

        v_next_status := 'active';
        v_event_type := CASE WHEN v_episode > 1 THEN 'rejoined' ELSE 'joined' END;
      ELSE
        RETURN jsonb_build_object('status', 'pending', 'club_id', v_club.id, 'already_pending', true);
      END IF;
    ELSE
      v_episode := CASE
        WHEN v_existing.status = 'left' THEN COALESCE(v_existing.membership_episode, 1) + 1
        ELSE COALESCE(v_existing.membership_episode, 1)
      END;
      UPDATE public.club_members
      SET status             = v_next_status,
          role               = 'member',
          functional_role    = 'member',
          joined_at          = now(),
          left_at            = NULL,
          membership_episode = v_episode,
          updated_at         = now()
      WHERE id = v_existing.id
      RETURNING id INTO v_mem_id;

      v_event_type := CASE WHEN v_episode > 1 THEN 'rejoined' ELSE 'joined' END;
    END IF;
  ELSE
    v_episode := 1;
    v_event_type := 'joined';
    INSERT INTO public.club_members (club_id, user_id, role, functional_role, status, membership_episode, joined_at)
    VALUES (v_club.id, auth.uid(), 'member', 'member', v_next_status, v_episode, now())
    RETURNING id INTO v_mem_id;
  END IF;

  IF v_next_status = 'active' THEN
    INSERT INTO public.club_membership_roles (membership_id, club_id, role_key, granted_by)
    VALUES (v_mem_id, v_club.id, 'member', auth.uid())
    ON CONFLICT (membership_id, role_key) WHERE revoked_at IS NULL
    DO NOTHING;

    INSERT INTO public.club_membership_history (
      club_id, user_id, membership_id, episode, event_type, role, functional_role,
      joined_at, left_at, reason
    )
    VALUES (
      v_club.id,
      auth.uid(),
      v_mem_id,
      v_episode,
      v_event_type,
      'member',
      'member',
      now(),
      NULL,
      'join_by_invite_link'
    );
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club.id,
    auth.uid(),
    'join_by_invite_link',
    'club_members',
    v_mem_id,
    jsonb_build_object(
      'status', v_next_status,
      'require_member_approval', v_club.require_member_approval
    )
  );

  RETURN jsonb_build_object('status', v_next_status, 'club_id', v_club.id, 'membership_id', v_mem_id);
END;
$$;

REVOKE ALL ON FUNCTION public.join_club_by_invite_code(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_club_by_invite_code(TEXT) TO authenticated;

-- 6. Ensure list_recruiting_clubs returns require_member_approval and excludes archived clubs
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
    AND COALESCE(c.status, 'active') <> 'archived'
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

NOTIFY pgrst, 'reload schema';
