-- ============================================================================
-- Migration 036: PickGo Club Management v1.1 (Appendix C)
-- Unlimited Multi-Club, Membership History Episodes, Club Attribution & Leaderboard
-- ============================================================================
-- Additive-only migration (ADR-08 Option A: keep uq_club_members(club_id, user_id)
-- and record full episode snapshots in club_membership_history).
-- ============================================================================

-- 1. Extend clubs & club_members & club_membership_history (additive)
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS is_leaderboard_public BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.club_members
  ADD COLUMN IF NOT EXISTS membership_episode INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.club_membership_history
  ADD COLUMN IF NOT EXISTS membership_id UUID REFERENCES public.club_members(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS episode INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS revoked_roles_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_club_membership_history_club_user
  ON public.club_membership_history (club_id, user_id, episode DESC);

ALTER TABLE public.club_membership_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_membership_history_select" ON public.club_membership_history;
CREATE POLICY "club_membership_history_select"
  ON public.club_membership_history FOR SELECT
  USING (
    auth.uid() = user_id
    OR public.has_club_role(club_id, ARRAY['owner', 'admin', 'viewer_auditor'])
  );

-- 2. RPC: leave_club(p_club_id, p_reason)
CREATE OR REPLACE FUNCTION public.leave_club(
  p_club_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid              UUID := auth.uid();
  v_mem              RECORD;
  v_other_owners     INTEGER := 0;
  v_other_actives    INTEGER := 0;
  v_revoked_roles    JSONB := '[]'::jsonb;
  v_now              TIMESTAMPTZ := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, club_id, user_id, role, functional_role, status, joined_at, membership_episode
  INTO v_mem
  FROM public.club_members
  WHERE club_id = p_club_id
    AND user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND';
  END IF;

  IF v_mem.status <> 'active' THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_ACTIVE';
  END IF;

  -- Count other active members & owners
  SELECT
    COUNT(*) FILTER (WHERE user_id <> v_uid AND status = 'active'),
    COUNT(*) FILTER (WHERE user_id <> v_uid AND status = 'active' AND role = 'owner')
  INTO v_other_actives, v_other_owners
  FROM public.club_members
  WHERE club_id = p_club_id;

  IF v_mem.role = 'owner' AND v_other_actives > 0 AND v_other_owners = 0 THEN
    RAISE EXCEPTION 'SOLE_OWNER_MUST_TRANSFER_BEFORE_LEAVE';
  END IF;

  -- Snapshot active roles before revoking
  SELECT COALESCE(jsonb_agg(role_key ORDER BY role_key), '[]'::jsonb)
  INTO v_revoked_roles
  FROM public.club_membership_roles
  WHERE membership_id = v_mem.id
    AND revoked_at IS NULL;

  -- Revoke all active multi-roles
  UPDATE public.club_membership_roles
  SET revoked_at = v_now,
      revoked_by = v_uid
  WHERE membership_id = v_mem.id
    AND revoked_at IS NULL;

  -- Mark membership as left (never hard-delete; preserve all attendance, finance, tournament records)
  UPDATE public.club_members
  SET status = 'left',
      left_at = v_now,
      updated_at = v_now
  WHERE id = v_mem.id;

  -- Record immutable history episode
  INSERT INTO public.club_membership_history (
    club_id, user_id, membership_id, episode, role, functional_role,
    joined_at, left_at, reason, revoked_roles_snapshot
  )
  VALUES (
    p_club_id, v_uid, v_mem.id, COALESCE(v_mem.membership_episode, 1),
    v_mem.role::text, v_mem.functional_role,
    v_mem.joined_at, v_now, nullif(trim(coalesce(p_reason, '')), ''), v_revoked_roles
  );

  -- Audit log
  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    'leave_club',
    'club_members',
    v_mem.id,
    jsonb_build_object(
      'episode', COALESCE(v_mem.membership_episode, 1),
      'revoked_roles', v_revoked_roles,
      'reason', nullif(trim(coalesce(p_reason, '')), '')
    )
  );

  RETURN jsonb_build_object(
    'left', true,
    'club_id', p_club_id,
    'membership_id', v_mem.id,
    'episode', COALESCE(v_mem.membership_episode, 1),
    'left_at', v_now
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.leave_club(UUID, TEXT) TO authenticated;

-- Update request_join_club so re-joining after 'left' increments membership_episode and NEVER restores old role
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
  v_mem_id      UUID;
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
      RAISE EXCEPTION 'USER_BLOCKED_FROM_CLUB';
    ELSIF v_existing.status = 'active' THEN
      RETURN jsonb_build_object('status', 'active', 'club_id', v_club.id, 'already_member', true);
    ELSIF v_existing.status = 'pending' THEN
      RETURN jsonb_build_object('status', 'pending', 'club_id', v_club.id, 'already_pending', true);
    ELSE
      -- Re-joining after 'left' / 'rejected': increment episode, reset to 'member', clear left_at
      UPDATE public.club_members
      SET status = v_next_status,
          role = 'member',
          functional_role = 'member',
          joined_at = now(),
          left_at = NULL,
          membership_episode = CASE WHEN v_existing.status = 'left' THEN COALESCE(v_existing.membership_episode, 1) + 1 ELSE COALESCE(v_existing.membership_episode, 1) END,
          updated_at = now()
      WHERE id = v_existing.id
      RETURNING id INTO v_mem_id;
    END IF;
  ELSE
    INSERT INTO public.club_members (club_id, user_id, role, status, membership_episode)
    VALUES (v_club.id, auth.uid(), 'member', v_next_status, 1)
    RETURNING id INTO v_mem_id;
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
      'note', nullif(trim(coalesce(p_note, '')), '')
    )
  );

  RETURN jsonb_build_object('status', v_next_status, 'club_id', v_club.id, 'membership_id', v_mem_id);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.request_join_club(uuid, text) TO authenticated;

-- 3. Club Attribution Events (prevents double-counting across multiple clubs / independent tournaments)
CREATE TABLE IF NOT EXISTS public.club_attribution_events (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system     TEXT NOT NULL,
  source_event_id   TEXT NOT NULL,
  club_id           UUID REFERENCES public.clubs(id) ON DELETE SET NULL,
  tournament_id     UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  activity_id       UUID REFERENCES public.club_activities(id) ON DELETE SET NULL,
  user_id           UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  player_id         UUID REFERENCES public.players(id) ON DELETE SET NULL,
  points_awarded    INTEGER NOT NULL DEFAULT 0,
  wins_delta        INTEGER NOT NULL DEFAULT 0,
  matches_delta     INTEGER NOT NULL DEFAULT 0,
  attendance_delta  INTEGER NOT NULL DEFAULT 0,
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_system, source_event_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_club_attribution_club_occurred
  ON public.club_attribution_events (club_id, occurred_at DESC)
  WHERE club_id IS NOT NULL;

ALTER TABLE public.club_attribution_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_attribution_events_select" ON public.club_attribution_events;
CREATE POLICY "club_attribution_events_select"
  ON public.club_attribution_events FOR SELECT
  USING (
    (club_id IS NOT NULL AND public.is_club_member(club_id))
    OR auth.uid() = user_id
  );

-- 4. Club Leaderboard Periods & Entries (Separate per-club projection; rebuildable)
CREATE TABLE IF NOT EXISTS public.club_leaderboard_periods (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id     UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  period_type TEXT NOT NULL CHECK (period_type IN ('monthly', 'season', 'all_time')),
  period_key  TEXT NOT NULL,
  label       TEXT NOT NULL,
  starts_at   TIMESTAMPTZ,
  ends_at     TIMESTAMPTZ,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, period_type, period_key)
);

ALTER TABLE public.club_leaderboard_periods ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_leaderboard_periods_select" ON public.club_leaderboard_periods;
CREATE POLICY "club_leaderboard_periods_select"
  ON public.club_leaderboard_periods FOR SELECT
  USING (
    public.is_club_member(club_id)
    OR EXISTS (SELECT 1 FROM public.clubs c WHERE c.id = club_id AND c.is_leaderboard_public = true)
  );

CREATE TABLE IF NOT EXISTS public.club_leaderboard_entries (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id          UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  period_id        UUID NOT NULL REFERENCES public.club_leaderboard_periods(id) ON DELETE CASCADE,
  user_id          UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  player_id        UUID REFERENCES public.players(id) ON DELETE CASCADE,
  display_name     TEXT NOT NULL,
  rank_position    INTEGER NOT NULL DEFAULT 0,
  club_points      INTEGER NOT NULL DEFAULT 0,
  attendance_count INTEGER NOT NULL DEFAULT 0,
  matches_played   INTEGER NOT NULL DEFAULT 0,
  matches_won      INTEGER NOT NULL DEFAULT 0,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (period_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_club_leaderboard_entries_rank
  ON public.club_leaderboard_entries (club_id, period_id, club_points DESC, matches_won DESC);

ALTER TABLE public.club_leaderboard_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_leaderboard_entries_select" ON public.club_leaderboard_entries;
CREATE POLICY "club_leaderboard_entries_select"
  ON public.club_leaderboard_entries FOR SELECT
  USING (
    public.is_club_member(club_id)
    OR EXISTS (SELECT 1 FROM public.clubs c WHERE c.id = club_id AND c.is_leaderboard_public = true)
  );

-- 5. RPC: rebuild_club_leaderboard(p_club_id, p_period_type)
CREATE OR REPLACE FUNCTION public.rebuild_club_leaderboard(
  p_club_id UUID,
  p_period_type TEXT DEFAULT 'all_time'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_period_key  TEXT;
  v_label       TEXT;
  v_starts_at   TIMESTAMPTZ := NULL;
  v_ends_at     TIMESTAMPTZ := NULL;
  v_period_id   UUID;
  v_count       INTEGER := 0;
BEGIN
  IF p_period_type NOT IN ('monthly', 'season', 'all_time') THEN
    RAISE EXCEPTION 'INVALID_PERIOD_TYPE';
  END IF;

  IF p_period_type = 'monthly' THEN
    v_period_key := to_char(now(), 'YYYY-MM');
    v_label := 'Tháng ' || to_char(now(), 'MM/YYYY');
    v_starts_at := date_trunc('month', now());
    v_ends_at := v_starts_at + interval '1 month';
  ELSIF p_period_type = 'season' THEN
    v_period_key := to_char(now(), 'YYYY') || '-Q' || to_char(now(), 'Q');
    v_label := 'Mùa ' || v_period_key;
    v_starts_at := date_trunc('quarter', now());
    v_ends_at := v_starts_at + interval '3 months';
  ELSE
    v_period_key := 'all-time';
    v_label := 'Toàn thời gian';
  END IF;

  INSERT INTO public.club_leaderboard_periods (club_id, period_type, period_key, label, starts_at, ends_at)
  VALUES (p_club_id, p_period_type, v_period_key, v_label, v_starts_at, v_ends_at)
  ON CONFLICT (club_id, period_type, period_key)
  DO UPDATE SET label = EXCLUDED.label
  RETURNING id INTO v_period_id;

  DELETE FROM public.club_leaderboard_entries
  WHERE period_id = v_period_id;

  WITH agg AS (
    SELECT
      e.user_id,
      MAX(e.player_id::text)::uuid AS player_id,
      COALESCE(MAX(p.display_name), MAX(p.name), 'Thành viên') AS display_name,
      COALESCE(SUM(e.points_awarded), 0)::INTEGER AS club_points,
      COALESCE(SUM(e.attendance_delta), 0)::INTEGER AS attendance_count,
      COALESCE(SUM(e.matches_delta), 0)::INTEGER AS matches_played,
      COALESCE(SUM(e.wins_delta), 0)::INTEGER AS matches_won
    FROM public.club_attribution_events e
    LEFT JOIN public.profiles p ON p.id = e.user_id
    WHERE e.club_id = p_club_id
      AND e.user_id IS NOT NULL
      AND (v_starts_at IS NULL OR e.occurred_at >= v_starts_at)
      AND (v_ends_at IS NULL OR e.occurred_at < v_ends_at)
    GROUP BY e.user_id
  ),
  ranked AS (
    SELECT
      *,
      ROW_NUMBER() OVER (ORDER BY club_points DESC, matches_won DESC, attendance_count DESC)::INTEGER AS rk
    FROM agg
  )
  INSERT INTO public.club_leaderboard_entries (
    club_id, period_id, user_id, player_id, display_name,
    rank_position, club_points, attendance_count, matches_played, matches_won, updated_at
  )
  SELECT
    p_club_id, v_period_id, user_id, player_id, display_name,
    rk, club_points, attendance_count, matches_played, matches_won, now()
  FROM ranked;

  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'club_id', p_club_id,
    'period_id', v_period_id,
    'period_type', p_period_type,
    'entries_count', v_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rebuild_club_leaderboard(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
