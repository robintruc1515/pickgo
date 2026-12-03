-- ============================================================================
-- Migration 086: Invite Tournament BTC Organizers by Vietnamese Phone Number
-- - normalize_vn_phone(TEXT)
-- - tournament_staff_invites table + RLS + unique pending index
-- - RPCs: invite_tournament_organizer_by_phone, revoke_tournament_btc_invite,
--         get_tournament_btc_invites, accept_tournament_btc_invite,
--         get_public_btc_invite_preview
-- ============================================================================

-- 1. Vietnamese phone normalizer (03/05/07/08/09 + 8 digits)
CREATE OR REPLACE FUNCTION public.normalize_vn_phone(p_raw TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_clean TEXT;
BEGIN
  v_clean := regexp_replace(trim(COALESCE(p_raw, '')), '[^0-9+]', '', 'g');
  IF v_clean = '' THEN
    RETURN NULL;
  END IF;

  IF v_clean LIKE '+84%' THEN
    v_clean := '0' || substring(v_clean FROM 4);
  ELSIF v_clean LIKE '84%' AND length(v_clean) >= 11 THEN
    v_clean := '0' || substring(v_clean FROM 3);
  END IF;

  IF v_clean ~ '^0(3|5|7|8|9)[0-9]{8}$' THEN
    RETURN v_clean;
  END IF;

  RETURN NULL;
END;
$$;

-- 2. Pending invites table
CREATE TABLE IF NOT EXISTS public.tournament_staff_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  phone_normalized TEXT NOT NULL,
  invitee_name TEXT,
  role TEXT NOT NULL DEFAULT 'coordinator' CHECK (role IN ('director', 'coordinator', 'scorer')),
  invite_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  invited_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  accepted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_staff_invites_unique_pending
  ON public.tournament_staff_invites (tournament_id, phone_normalized)
  WHERE status = 'pending';

ALTER TABLE public.tournament_staff_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Organizers manage tournament_staff_invites" ON public.tournament_staff_invites;
CREATE POLICY "Organizers manage tournament_staff_invites"
  ON public.tournament_staff_invites
  FOR ALL
  TO authenticated
  USING (public.is_tournament_manager(tournament_id))
  WITH CHECK (public.is_tournament_manager(tournament_id));

-- 3. RPC: invite_tournament_organizer_by_phone
CREATE OR REPLACE FUNCTION public.invite_tournament_organizer_by_phone(
  p_tournament_id UUID,
  p_phone TEXT,
  p_role TEXT DEFAULT 'coordinator',
  p_invitee_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tour RECORD;
  v_phone TEXT;
  v_existing_uid UUID := NULL;
  v_display_name TEXT;
  v_token TEXT;
  v_invite_id UUID;
BEGIN
  IF v_uid IS NULL OR NOT public.is_tournament_manager(p_tournament_id) THEN
    RAISE EXCEPTION 'Chỉ Trưởng BTC hoặc Quản trị CLB mới có quyền mời thành viên BTC.';
  END IF;

  IF p_role NOT IN ('director', 'coordinator', 'scorer') THEN
    RAISE EXCEPTION 'Vai trò không hợp lệ: %', p_role;
  END IF;

  v_phone := public.normalize_vn_phone(p_phone);
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'Số điện thoại không hợp lệ (cần đúng 10 số Việt Nam, đầu 03/05/07/08/09).';
  END IF;

  SELECT id, club_id, name INTO v_tour FROM public.tournaments WHERE id = p_tournament_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy giải đấu.';
  END IF;

  -- Match existing user across profile_private_contacts, profiles, auth.users
  SELECT ppc.user_id INTO v_existing_uid
  FROM public.profile_private_contacts ppc
  WHERE public.normalize_vn_phone(ppc.phone_number) = v_phone
  LIMIT 1;

  IF v_existing_uid IS NULL THEN
    SELECT pr.id INTO v_existing_uid
    FROM public.profiles pr
    WHERE public.normalize_vn_phone(pr.phone) = v_phone
    LIMIT 1;
  END IF;

  IF v_existing_uid IS NULL THEN
    SELECT au.id INTO v_existing_uid
    FROM auth.users au
    WHERE public.normalize_vn_phone(au.phone) = v_phone
    LIMIT 1;
  END IF;

  IF v_existing_uid IS NOT NULL THEN
    INSERT INTO public.tournament_staff (tournament_id, user_id, role, assigned_by, is_active, updated_at)
    VALUES (p_tournament_id, v_existing_uid, p_role, v_uid, true, now())
    ON CONFLICT (tournament_id, user_id)
    WHERE user_id IS NOT NULL AND is_active = true AND role IN ('director', 'coordinator', 'scorer')
    DO UPDATE SET role = EXCLUDED.role, updated_at = now();

    SELECT COALESCE(display_name, name, 'Thành viên PickGo')
    INTO v_display_name
    FROM public.profiles WHERE id = v_existing_uid;

    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (v_tour.club_id, p_tournament_id, v_uid, 'invite_tournament_organizer_by_phone', 'tournament_staff', v_existing_uid,
      jsonb_build_object('mode', 'instant_assigned', 'role', p_role));

    RETURN jsonb_build_object(
      'status', 'instant_assigned',
      'user_id', v_existing_uid,
      'display_name', v_display_name,
      'role', p_role
    );
  END IF;

  -- User not registered yet -> create/refresh pending invite
  v_token := replace(gen_random_uuid()::text, '-', '');

  INSERT INTO public.tournament_staff_invites (
    tournament_id, phone_normalized, invitee_name, role, invite_token, status, invited_by, expires_at, updated_at
  )
  VALUES (
    p_tournament_id,
    v_phone,
    NULLIF(TRIM(COALESCE(p_invitee_name, '')), ''),
    p_role,
    v_token,
    'pending',
    v_uid,
    now() + interval '7 days',
    now()
  )
  ON CONFLICT (tournament_id, phone_normalized) WHERE status = 'pending'
  DO UPDATE SET
    role = EXCLUDED.role,
    invitee_name = COALESCE(EXCLUDED.invitee_name, public.tournament_staff_invites.invitee_name),
    invite_token = EXCLUDED.invite_token,
    expires_at = EXCLUDED.expires_at,
    updated_at = now()
  RETURNING id INTO v_invite_id;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (v_tour.club_id, p_tournament_id, v_uid, 'invite_tournament_organizer_by_phone', 'tournament_staff_invites', v_invite_id,
    jsonb_build_object('mode', 'pending_invite', 'role', p_role));

  RETURN jsonb_build_object(
    'status', 'pending_invite',
    'invite_id', v_invite_id,
    'invite_token', v_token,
    'phone_normalized', v_phone,
    'role', p_role
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.invite_tournament_organizer_by_phone(UUID, TEXT, TEXT, TEXT) TO authenticated;

-- 4. RPC: get_tournament_btc_invites
CREATE OR REPLACE FUNCTION public.get_tournament_btc_invites(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_tournament_scorer_or_manager(p_tournament_id) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', i.id,
      'phone_normalized', i.phone_normalized,
      'invitee_name', i.invitee_name,
      'role', i.role,
      'invite_token', i.invite_token,
      'expires_at', i.expires_at,
      'created_at', i.created_at
    ) ORDER BY i.created_at DESC)
    FROM public.tournament_staff_invites i
    WHERE i.tournament_id = p_tournament_id
      AND i.status = 'pending'
      AND i.expires_at > now()
  ), '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_tournament_btc_invites(UUID) TO authenticated;

-- 5. RPC: revoke_tournament_btc_invite
CREATE OR REPLACE FUNCTION public.revoke_tournament_btc_invite(p_invite_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv RECORD;
BEGIN
  SELECT * INTO v_inv FROM public.tournament_staff_invites WHERE id = p_invite_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy lời mời.';
  END IF;

  IF auth.uid() IS NULL OR NOT public.is_tournament_manager(v_inv.tournament_id) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  UPDATE public.tournament_staff_invites
  SET status = 'revoked', updated_at = now()
  WHERE id = p_invite_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.revoke_tournament_btc_invite(UUID) TO authenticated;

-- 6. RPC: get_public_btc_invite_preview (Zero PII - no phone number returned)
CREATE OR REPLACE FUNCTION public.get_public_btc_invite_preview(p_invite_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
BEGIN
  SELECT
    i.status,
    i.role,
    i.expires_at,
    i.tournament_id,
    t.name AS tournament_name,
    c.name AS club_name
  INTO v_rec
  FROM public.tournament_staff_invites i
  JOIN public.tournaments t ON t.id = i.tournament_id
  LEFT JOIN public.clubs c ON c.id = t.club_id
  WHERE i.invite_token = p_invite_token;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'status', CASE WHEN v_rec.status = 'pending' AND v_rec.expires_at <= now() THEN 'expired' ELSE v_rec.status END,
    'role', v_rec.role,
    'tournament_id', v_rec.tournament_id,
    'tournament_name', v_rec.tournament_name,
    'club_name', v_rec.club_name,
    'expires_at', v_rec.expires_at
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_btc_invite_preview(TEXT) TO anon, authenticated;

-- 7. RPC: accept_tournament_btc_invite
CREATE OR REPLACE FUNCTION public.accept_tournament_btc_invite(p_invite_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_inv RECORD;
  v_tour RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Vui lòng đăng nhập để nhận lời mời BTC.';
  END IF;

  SELECT * INTO v_inv
  FROM public.tournament_staff_invites
  WHERE invite_token = p_invite_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lời mời không tồn tại.';
  END IF;

  IF v_inv.status <> 'pending' OR v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'Lời mời đã hết hạn hoặc không còn hiệu lực.';
  END IF;

  SELECT id, club_id, name INTO v_tour FROM public.tournaments WHERE id = v_inv.tournament_id;

  INSERT INTO public.tournament_staff (tournament_id, user_id, role, assigned_by, is_active, updated_at)
  VALUES (v_inv.tournament_id, v_uid, v_inv.role, v_inv.invited_by, true, now())
  ON CONFLICT (tournament_id, user_id)
  WHERE user_id IS NOT NULL AND is_active = true AND role IN ('director', 'coordinator', 'scorer')
  DO UPDATE SET role = EXCLUDED.role, updated_at = now();

  UPDATE public.tournament_staff_invites
  SET status = 'accepted', accepted_by = v_uid, updated_at = now()
  WHERE id = v_inv.id;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (v_tour.club_id, v_inv.tournament_id, v_uid, 'accept_tournament_btc_invite', 'tournament_staff_invites', v_inv.id,
    jsonb_build_object('role', v_inv.role));

  RETURN jsonb_build_object(
    'ok', true,
    'tournament_id', v_inv.tournament_id,
    'tournament_name', v_tour.name,
    'role', v_inv.role
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.accept_tournament_btc_invite(TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
