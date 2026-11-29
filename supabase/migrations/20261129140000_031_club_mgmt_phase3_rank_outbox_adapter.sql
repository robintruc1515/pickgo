-- ============================================================================
-- Migration 031: PICKGO CLUB MANAGEMENT v1.1 — PHASE 3 RANK OUTBOX ADAPTER
-- Additive-only: Remove RSVP-based XP trigger, create canonical
-- club_event_outbox & club_processed_events, emit verified attendance &
-- membership events atomically, and process idempotently.
-- ============================================================================

-- 1. Remove non-compliant RSVP -> Outbox trigger (XP must NEVER come from RSVP/no-show)
DROP TRIGGER IF EXISTS trg_outbox_attendance_verified ON public.club_activity_rsvps;
DROP FUNCTION IF EXISTS public.trg_fn_outbox_attendance_verified();

-- 2. Canonical Outbox & Processed Events tables (Spec v1.1 Section 6 Event Envelope)
CREATE TABLE IF NOT EXISTS public.club_event_outbox (
  event_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type      TEXT NOT NULL CHECK (
    event_type IN (
      'club.activity.attendance_verified',
      'club.finance.transaction_posted',
      'club.finance.transaction_reversed',
      'club.membership.approved'
    )
  ),
  event_version   INT NOT NULL DEFAULT 1,
  occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  club_id         UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  aggregate_type  TEXT NOT NULL,
  aggregate_id    UUID NOT NULL,
  actor_id        UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  source_system   TEXT NOT NULL DEFAULT 'pickgo_club',
  idempotency_key TEXT NOT NULL UNIQUE,
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'processed', 'failed')),
  retry_count     INT NOT NULL DEFAULT 0,
  last_error      TEXT,
  processed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_event_outbox_pending
  ON public.club_event_outbox (status, occurred_at ASC)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_club_event_outbox_club
  ON public.club_event_outbox (club_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.club_processed_events (
  event_id        UUID NOT NULL REFERENCES public.club_event_outbox(event_id) ON DELETE CASCADE,
  subscriber_name TEXT NOT NULL,
  processed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, subscriber_name)
);

ALTER TABLE public.club_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_processed_events ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.club_event_outbox FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.club_processed_events FROM anon, authenticated;

DROP POLICY IF EXISTS "club_event_outbox_select_staff" ON public.club_event_outbox;
CREATE POLICY "club_event_outbox_select_staff"
  ON public.club_event_outbox FOR SELECT TO authenticated
  USING (public.has_club_role(club_id, ARRAY['owner', 'admin', 'viewer_auditor']));

DROP POLICY IF EXISTS "club_processed_events_select_staff" ON public.club_processed_events;
CREATE POLICY "club_processed_events_select_staff"
  ON public.club_processed_events FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.club_event_outbox o
      WHERE o.event_id = club_processed_events.event_id
        AND public.has_club_role(o.club_id, ARRAY['owner', 'admin', 'viewer_auditor'])
    )
  );

-- 3. Update close_activity_attendance to emit club.activity.attendance_verified atomically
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
  v_att            RECORD;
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

  -- Emit club.activity.attendance_verified into club_event_outbox inside the SAME transaction
  FOR v_att IN
    SELECT id, membership_id, player_id, user_id, version
    FROM public.activity_attendance
    WHERE activity_id = p_activity_id
      AND status = 'verified'
  LOOP
    INSERT INTO public.club_event_outbox (
      event_type,
      event_version,
      club_id,
      aggregate_type,
      aggregate_id,
      actor_id,
      source_system,
      idempotency_key,
      payload
    )
    VALUES (
      'club.activity.attendance_verified',
      1,
      v_act.club_id,
      'activity_attendance',
      v_att.id,
      auth.uid(),
      'pickgo_club',
      'club:' || v_act.club_id::text || ':attendance:' || v_att.id::text || ':v' || v_att.version::text,
      jsonb_build_object(
        'activity_id', p_activity_id,
        'attendance_id', v_att.id,
        'membership_id', v_att.membership_id,
        'player_id', v_att.player_id,
        'user_id', v_att.user_id
      )
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END LOOP;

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

-- 4. Update approve_or_reject_club_membership to emit club.membership.approved atomically
CREATE OR REPLACE FUNCTION public.approve_or_reject_club_membership(
  p_club_id        UUID,
  p_target_user_id UUID,
  p_decision       TEXT,
  p_reason         TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_membership  RECORD;
  v_next_status TEXT;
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

  SELECT id, status INTO v_membership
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
      event_type,
      event_version,
      club_id,
      aggregate_type,
      aggregate_id,
      actor_id,
      source_system,
      idempotency_key,
      payload
    )
    VALUES (
      'club.membership.approved',
      1,
      p_club_id,
      'club_members',
      v_membership.id,
      auth.uid(),
      'pickgo_club',
      'club:' || p_club_id::text || ':membership:' || v_membership.id::text || ':approved:v1',
      jsonb_build_object('membership_id', v_membership.id, 'user_id', p_target_user_id)
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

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
$$;

REVOKE ALL ON FUNCTION public.approve_or_reject_club_membership(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_or_reject_club_membership(UUID, UUID, TEXT, TEXT) TO authenticated;

-- 5. Idempotent Club Outbox Batch Worker (bridges to Rank Core if present)
CREATE OR REPLACE FUNCTION public.process_club_outbox_batch(
  p_limit INT DEFAULT 25
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_evt            RECORD;
  v_processed      INT := 0;
  v_uid            UUID;
  v_has_rank_fn    BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  v_has_rank_fn := to_regprocedure('public.apply_rank_xp_delta(uuid,uuid,text,integer,uuid,text,jsonb)') IS NOT NULL;

  FOR v_evt IN
    SELECT *
    FROM public.club_event_outbox
    WHERE status IN ('pending', 'failed')
    ORDER BY occurred_at ASC
    LIMIT greatest(1, least(coalesce(p_limit, 25), 100))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.club_event_outbox SET status = 'processing' WHERE event_id = v_evt.event_id;

    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM public.club_processed_events
        WHERE event_id = v_evt.event_id AND subscriber_name = 'pickgo_rank_adapter'
      ) THEN
        IF v_evt.event_type = 'club.activity.attendance_verified' AND v_has_rank_fn THEN
          v_uid := NULLIF(v_evt.payload ->> 'user_id', '')::uuid;
          IF v_uid IS NOT NULL THEN
            PERFORM public.apply_rank_xp_delta(
              v_uid,
              v_evt.club_id,
              'activity',
              15,
              v_evt.event_id,
              v_evt.idempotency_key,
              v_evt.payload
            );
          END IF;
        END IF;

        INSERT INTO public.club_processed_events (event_id, subscriber_name)
        VALUES (v_evt.event_id, 'pickgo_rank_adapter')
        ON CONFLICT DO NOTHING;
      END IF;

      UPDATE public.club_event_outbox
      SET status = 'processed', processed_at = now(), last_error = NULL
      WHERE event_id = v_evt.event_id;
      v_processed := v_processed + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.club_event_outbox
      SET status = 'failed', retry_count = retry_count + 1, last_error = SQLERRM
      WHERE event_id = v_evt.event_id;
    END;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'processed_count', v_processed);
END;
$$;

REVOKE ALL ON FUNCTION public.process_club_outbox_batch(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_club_outbox_batch(INT) TO authenticated;

NOTIFY pgrst, 'reload schema';
