-- ============================================================================
-- Migration 030: PICKGO CLUB MANAGEMENT v1.1 — PHASE 2 ACTIVITY & ATTENDANCE
-- Additive-only: 7-state Activity lifecycle, RSVP Registration hardening,
-- Separate activity_attendance table, Short-lived QR check-in, Lock & Amend
-- ============================================================================

-- 1. Extend public.club_activities
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.club_activities'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.club_activities DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.club_activities
  ADD CONSTRAINT chk_club_activities_status
    CHECK (status IN (
      'draft',
      'published',
      'open',
      'registration_open',
      'closed',
      'registration_closed',
      'in_progress',
      'completed',
      'cancelled'
    ));

ALTER TABLE public.club_activities
  ADD COLUMN IF NOT EXISTS registration_open_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS registration_close_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attendance_locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attendance_locked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS organizer_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS qr_nonce TEXT,
  ADD COLUMN IF NOT EXISTS qr_expires_at TIMESTAMPTZ;

-- Allow activity_organizer to update/delete activities as well as owner/admin
DROP POLICY IF EXISTS "club_activities_update_delete_staff" ON public.club_activities;
CREATE POLICY "club_activities_update_delete_staff"
  ON public.club_activities FOR UPDATE TO authenticated
  USING (public.has_club_role(club_id, ARRAY['owner', 'admin', 'activity_organizer']));

DROP POLICY IF EXISTS "club_activities_delete_staff" ON public.club_activities;
CREATE POLICY "club_activities_delete_staff"
  ON public.club_activities FOR DELETE TO authenticated
  USING (public.has_club_role(club_id, ARRAY['owner', 'admin', 'activity_organizer']));

-- 2. Extend public.club_activity_rsvps (Registration) & fix cross-member write gap
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.club_activity_rsvps'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.club_activity_rsvps DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.club_activity_rsvps
  ADD CONSTRAINT chk_club_activity_rsvps_status
    CHECK (status IN (
      'registered',
      'going',
      'waitlisted',
      'waitlist',
      'cancelled',
      'declined',
      'checked_in',
      'no_show'
    ));

ALTER TABLE public.club_activity_rsvps
  ADD COLUMN IF NOT EXISTS membership_id UUID REFERENCES public.club_members(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS registered_at TIMESTAMPTZ NOT NULL DEFAULT now();

DROP POLICY IF EXISTS "club_activity_rsvps_policy" ON public.club_activity_rsvps;

CREATE POLICY "club_activity_rsvps_select_member"
  ON public.club_activity_rsvps FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.club_activities a
      WHERE a.id = activity_id AND public.is_club_member(a.club_id)
    )
  );

CREATE POLICY "club_activity_rsvps_insert_own_or_organizer"
  ON public.club_activity_rsvps FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.club_activities a
      WHERE a.id = activity_id
        AND (
          (user_id = auth.uid() AND public.is_club_member(a.club_id))
          OR public.has_club_role(a.club_id, ARRAY['owner', 'admin', 'activity_organizer'])
        )
    )
  );

CREATE POLICY "club_activity_rsvps_update_own_or_organizer"
  ON public.club_activity_rsvps FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.club_activities a
      WHERE a.id = activity_id
        AND (
          user_id = auth.uid()
          OR public.has_club_role(a.club_id, ARRAY['owner', 'admin', 'activity_organizer'])
        )
    )
  );

CREATE POLICY "club_activity_rsvps_delete_own_or_organizer"
  ON public.club_activity_rsvps FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.club_activities a
      WHERE a.id = activity_id
        AND (
          user_id = auth.uid()
          OR public.has_club_role(a.club_id, ARRAY['owner', 'admin', 'activity_organizer'])
        )
    )
  );

-- 3. Create separate public.activity_attendance table (ADR-02 & ADR-04)
CREATE TABLE IF NOT EXISTS public.activity_attendance (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id           UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  activity_id       UUID NOT NULL REFERENCES public.club_activities(id) ON DELETE CASCADE,
  membership_id     UUID REFERENCES public.club_members(id) ON DELETE SET NULL,
  player_id         UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  user_id           UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  status            TEXT NOT NULL DEFAULT 'checked_in'
    CHECK (status IN ('checked_in', 'verified', 'no_show', 'revoked')),
  source            TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('qr', 'manual')),
  checked_in_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_in_by     UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  qr_token_nonce    TEXT,
  verified_at       TIMESTAMPTZ,
  version           INT NOT NULL DEFAULT 1,
  correction_reason TEXT,
  UNIQUE (activity_id, player_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_activity_attendance_membership
  ON public.activity_attendance (activity_id, membership_id)
  WHERE membership_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_activity_attendance_club_activity
  ON public.activity_attendance (club_id, activity_id, status);

ALTER TABLE public.activity_attendance ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "activity_attendance_select_member" ON public.activity_attendance;
CREATE POLICY "activity_attendance_select_member"
  ON public.activity_attendance FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

-- 4. Phase 2 RPCs
CREATE OR REPLACE FUNCTION public.generate_activity_qr_token(
  p_activity_id UUID,
  p_ttl_minutes INT DEFAULT 15
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club_id    UUID;
  v_nonce      TEXT;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT club_id INTO v_club_id
  FROM public.club_activities
  WHERE id = p_activity_id;

  IF v_club_id IS NULL THEN
    RAISE EXCEPTION 'ACTIVITY_NOT_FOUND';
  END IF;

  IF NOT public.has_club_role(v_club_id, ARRAY['owner', 'admin', 'activity_organizer']) THEN
    RAISE EXCEPTION 'FORBIDDEN_ORGANIZER_ONLY';
  END IF;

  v_nonce := replace(gen_random_uuid()::text, '-', '');
  v_expires_at := now() + make_interval(mins => greatest(1, least(coalesce(p_ttl_minutes, 15), 120)));

  UPDATE public.club_activities
  SET qr_nonce = v_nonce, qr_expires_at = v_expires_at
  WHERE id = p_activity_id;

  RETURN jsonb_build_object(
    'activity_id', p_activity_id,
    'qr_nonce', v_nonce,
    'expires_at', v_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.generate_activity_qr_token(UUID, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_activity_qr_token(UUID, INT) TO authenticated;

CREATE OR REPLACE FUNCTION public.check_in_activity_qr(
  p_activity_id UUID,
  p_qr_nonce    TEXT,
  p_player_id   UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_act           RECORD;
  v_membership_id UUID;
  v_player_id     UUID;
  v_att_id        UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, club_id, status, attendance_locked_at, qr_nonce, qr_expires_at
  INTO v_act
  FROM public.club_activities
  WHERE id = p_activity_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACTIVITY_NOT_FOUND';
  END IF;

  IF v_act.status = 'cancelled' THEN
    RAISE EXCEPTION 'ACTIVITY_CANCELLED';
  END IF;

  IF v_act.attendance_locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'ATTENDANCE_LOCKED';
  END IF;

  IF v_act.qr_nonce IS NULL OR v_act.qr_nonce <> trim(coalesce(p_qr_nonce, '')) THEN
    RAISE EXCEPTION 'INVALID_QR_TOKEN';
  END IF;

  IF v_act.qr_expires_at IS NULL OR v_act.qr_expires_at < now() THEN
    RAISE EXCEPTION 'QR_TOKEN_EXPIRED';
  END IF;

  SELECT id INTO v_membership_id
  FROM public.club_members
  WHERE club_id = v_act.club_id AND user_id = auth.uid() AND status = 'active'
  LIMIT 1;

  IF v_membership_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTIVE_MEMBER_ONLY';
  END IF;

  IF p_player_id IS NOT NULL THEN
    v_player_id := p_player_id;
  ELSE
    SELECT id INTO v_player_id
    FROM public.players
    WHERE user_id = auth.uid()
    LIMIT 1;
  END IF;

  IF v_player_id IS NULL THEN
    RAISE EXCEPTION 'PLAYER_PROFILE_NOT_FOUND';
  END IF;

  INSERT INTO public.activity_attendance (
    club_id, activity_id, membership_id, player_id, user_id,
    status, source, checked_in_by, qr_token_nonce
  )
  VALUES (
    v_act.club_id, p_activity_id, v_membership_id, v_player_id, auth.uid(),
    'checked_in', 'qr', auth.uid(), v_act.qr_nonce
  )
  RETURNING id INTO v_att_id;

  RETURN jsonb_build_object(
    'success', true,
    'attendance_id', v_att_id,
    'status', 'checked_in'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_in_activity_qr(UUID, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_in_activity_qr(UUID, TEXT, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.check_in_activity_manual(
  p_activity_id   UUID,
  p_player_id     UUID,
  p_membership_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_act     RECORD;
  v_user_id UUID;
  v_att_id  UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, club_id, status, attendance_locked_at
  INTO v_act
  FROM public.club_activities
  WHERE id = p_activity_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACTIVITY_NOT_FOUND';
  END IF;

  IF NOT public.has_club_role(v_act.club_id, ARRAY['owner', 'admin', 'activity_organizer']) THEN
    RAISE EXCEPTION 'FORBIDDEN_ORGANIZER_ONLY';
  END IF;

  IF v_act.attendance_locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'ATTENDANCE_LOCKED';
  END IF;

  SELECT user_id INTO v_user_id FROM public.players WHERE id = p_player_id;

  INSERT INTO public.activity_attendance (
    club_id, activity_id, membership_id, player_id, user_id,
    status, source, checked_in_by
  )
  VALUES (
    v_act.club_id, p_activity_id, p_membership_id, p_player_id, v_user_id,
    'checked_in', 'manual', auth.uid()
  )
  ON CONFLICT (activity_id, player_id)
  DO UPDATE SET
    status = 'checked_in',
    source = 'manual',
    checked_in_by = auth.uid(),
    checked_in_at = now()
  RETURNING id INTO v_att_id;

  RETURN jsonb_build_object('success', true, 'attendance_id', v_att_id, 'status', 'checked_in');
END;
$$;

REVOKE ALL ON FUNCTION public.check_in_activity_manual(UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_in_activity_manual(UUID, UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.close_activity_attendance(
  p_activity_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_act            RECORD;
  v_verified_count INT := 0;
  v_no_show_count  INT := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, club_id, status, attendance_locked_at
  INTO v_act
  FROM public.club_activities
  WHERE id = p_activity_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACTIVITY_NOT_FOUND';
  END IF;

  IF NOT public.has_club_role(v_act.club_id, ARRAY['owner', 'admin', 'activity_organizer']) THEN
    RAISE EXCEPTION 'FORBIDDEN_ORGANIZER_ONLY';
  END IF;

  IF v_act.attendance_locked_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'already_locked', true);
  END IF;

  UPDATE public.club_activities
  SET
    status = 'completed',
    attendance_locked_at = now(),
    attendance_locked_by = auth.uid()
  WHERE id = p_activity_id;

  UPDATE public.activity_attendance
  SET status = 'verified', verified_at = now()
  WHERE activity_id = p_activity_id
    AND status = 'checked_in';
  GET DIAGNOSTICS v_verified_count = ROW_COUNT;

  UPDATE public.club_activity_rsvps r
  SET status = 'no_show', updated_at = now()
  WHERE r.activity_id = p_activity_id
    AND r.status IN ('going', 'registered')
    AND NOT EXISTS (
      SELECT 1 FROM public.activity_attendance aa
      WHERE aa.activity_id = p_activity_id
        AND aa.player_id = r.player_id
        AND aa.status IN ('checked_in', 'verified')
    );
  GET DIAGNOSTICS v_no_show_count = ROW_COUNT;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_act.club_id,
    auth.uid(),
    'close_activity_attendance',
    'club_activities',
    p_activity_id,
    jsonb_build_object('verified_count', v_verified_count, 'no_show_count', v_no_show_count)
  );

  RETURN jsonb_build_object(
    'success', true,
    'verified_count', v_verified_count,
    'no_show_count', v_no_show_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.close_activity_attendance(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_activity_attendance(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.amend_locked_attendance(
  p_attendance_id UUID,
  p_new_status    TEXT,
  p_reason        TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_att RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF trim(coalesce(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  IF p_new_status NOT IN ('verified', 'no_show', 'revoked') THEN
    RAISE EXCEPTION 'INVALID_ATTENDANCE_STATUS';
  END IF;

  SELECT * INTO v_att
  FROM public.activity_attendance
  WHERE id = p_attendance_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ATTENDANCE_NOT_FOUND';
  END IF;

  IF NOT public.has_club_role(v_att.club_id, ARRAY['owner', 'admin', 'activity_organizer']) THEN
    RAISE EXCEPTION 'FORBIDDEN_ORGANIZER_ONLY';
  END IF;

  UPDATE public.activity_attendance
  SET
    status = p_new_status,
    version = version + 1,
    correction_reason = trim(p_reason),
    verified_at = CASE WHEN p_new_status = 'verified' THEN coalesce(verified_at, now()) ELSE verified_at END
  WHERE id = p_attendance_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_att.club_id,
    auth.uid(),
    'amend_locked_attendance',
    'activity_attendance',
    p_attendance_id,
    jsonb_build_object(
      'old_status', v_att.status,
      'new_status', p_new_status,
      'reason', trim(p_reason),
      'version', v_att.version + 1
    )
  );

  RETURN jsonb_build_object('success', true, 'version', v_att.version + 1, 'status', p_new_status);
END;
$$;

REVOKE ALL ON FUNCTION public.amend_locked_attendance(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.amend_locked_attendance(UUID, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
