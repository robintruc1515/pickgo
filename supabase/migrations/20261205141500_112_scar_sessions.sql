-- Migration 112: "Gạ Kèo Kiếm Sẹo" — Isolated group social sessions, self-pairing, live scar board, and scar-based cost splitting
-- 100% ADDITIVE-ONLY, completely isolated from official `matches`, `game_scores`, `member_ranks`, and `v_player_career_stats`.

-- 1. Allow inter-club / friend-only players (club_id nullable)
ALTER TABLE public.players ALTER COLUMN club_id DROP NOT NULL;

-- 2. Four isolated tables: scar_sessions, scar_session_participants, scar_matches, scar_match_participants
CREATE TABLE IF NOT EXISTS public.scar_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID REFERENCES public.clubs(id) ON DELETE SET NULL,
  invite_code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  min_players INTEGER NOT NULL DEFAULT 6 CHECK (min_players >= 4),
  scoring_rules JSONB NOT NULL DEFAULT '{"best_of_sets": 1, "target_score": 11, "win_by_two": false, "rally_scoring": false, "scoring_mode": "side_out"}'::jsonb,
  status TEXT NOT NULL DEFAULT 'inviting' CHECK (status IN ('inviting', 'in_progress', 'settling', 'completed', 'cancelled')),
  expense_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_vnd >= 0),
  base_fee_vnd INTEGER NOT NULL DEFAULT 0 CHECK (base_fee_vnd >= 0),
  cost_per_scar_vnd INTEGER NOT NULL DEFAULT 0 CHECK (cost_per_scar_vnd >= 0),
  rounding_mode TEXT NOT NULL DEFAULT 'host_absorbs' CHECK (rounding_mode IN ('host_absorbs', 'max_scar_player', 'club_fund')),
  host_payment_info JSONB,
  version INTEGER NOT NULL DEFAULT 1,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scar_session_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.scar_sessions(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE RESTRICT,
  invite_source TEXT NOT NULL DEFAULT 'club' CHECK (invite_source IN ('host', 'friend', 'club', 'link', 'guest')),
  rsvp_status TEXT NOT NULL DEFAULT 'invited' CHECK (rsvp_status IN ('invited', 'accepted', 'declined', 'checked_in')),
  total_scars INTEGER NOT NULL DEFAULT 0 CHECK (total_scars >= 0),
  amount_due_vnd INTEGER NOT NULL DEFAULT 0 CHECK (amount_due_vnd >= 0),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'paid', 'waived')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, player_id)
);

CREATE TABLE IF NOT EXISTS public.scar_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.scar_sessions(id) ON DELETE CASCADE,
  match_number INTEGER NOT NULL,
  match_format TEXT NOT NULL DEFAULT 'doubles' CHECK (match_format IN ('singles', 'doubles')),
  sets JSONB NOT NULL DEFAULT '[]'::jsonb,
  winner_side TEXT CHECK (winner_side IN ('a', 'b')),
  scar_value INTEGER NOT NULL DEFAULT 1 CHECK (scar_value >= 1),
  status TEXT NOT NULL DEFAULT 'playing' CHECK (status IN ('playing', 'pending_confirm', 'completed', 'cancelled')),
  live_state JSONB,
  submitted_by UUID REFERENCES public.profiles(id),
  confirmed_by UUID REFERENCES public.profiles(id),
  confirmed_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  played_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scar_match_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scar_match_id UUID NOT NULL REFERENCES public.scar_matches(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE RESTRICT,
  side TEXT NOT NULL CHECK (side IN ('a', 'b')),
  is_winner BOOLEAN NOT NULL DEFAULT false,
  scars_earned INTEGER NOT NULL DEFAULT 0 CHECK (scars_earned >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (scar_match_id, player_id)
);

-- 3. Indexes
CREATE INDEX IF NOT EXISTS idx_scar_sessions_club_scheduled ON public.scar_sessions(club_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_scar_sessions_created_by_scheduled ON public.scar_sessions(created_by, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_scar_session_participants_player ON public.scar_session_participants(player_id);
CREATE INDEX IF NOT EXISTS idx_scar_session_participants_session ON public.scar_session_participants(session_id);
CREATE INDEX IF NOT EXISTS idx_scar_matches_session_num ON public.scar_matches(session_id, match_number);
CREATE INDEX IF NOT EXISTS idx_scar_match_participants_player ON public.scar_match_participants(player_id);
CREATE INDEX IF NOT EXISTS idx_scar_match_participants_match ON public.scar_match_participants(scar_match_id);

-- 4. Non-recursive RLS helper & policies
CREATE OR REPLACE FUNCTION public.can_access_scar_session(p_session_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
BEGIN
  IF v_uid IS NULL OR p_session_id IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_platform_admin() THEN
    RETURN true;
  END IF;

  SELECT id, club_id, created_by
  INTO v_session
  FROM public.scar_sessions
  WHERE id = p_session_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_session.created_by = v_uid THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.scar_session_participants sp
    JOIN public.players pl ON pl.id = sp.player_id
    WHERE sp.session_id = p_session_id
      AND pl.profile_id = v_uid
  ) THEN
    RETURN true;
  END IF;

  IF v_session.club_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = v_session.club_id
      AND cm.user_id = v_uid
      AND cm.status = 'active'
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

ALTER TABLE public.scar_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scar_session_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scar_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scar_match_participants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS scar_sessions_select ON public.scar_sessions;
CREATE POLICY scar_sessions_select ON public.scar_sessions
  FOR SELECT TO authenticated
  USING (public.can_access_scar_session(id));

DROP POLICY IF EXISTS scar_session_participants_select ON public.scar_session_participants;
CREATE POLICY scar_session_participants_select ON public.scar_session_participants
  FOR SELECT TO authenticated
  USING (public.can_access_scar_session(session_id));

DROP POLICY IF EXISTS scar_matches_select ON public.scar_matches;
CREATE POLICY scar_matches_select ON public.scar_matches
  FOR SELECT TO authenticated
  USING (public.can_access_scar_session(session_id));

DROP POLICY IF EXISTS scar_match_participants_select ON public.scar_match_participants;
CREATE POLICY scar_match_participants_select ON public.scar_match_participants
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.scar_matches sm
      WHERE sm.id = scar_match_participants.scar_match_id
        AND public.can_access_scar_session(sm.session_id)
    )
  );

-- 5. Helper: ensure player row for a user (reusing club player first, then global player, else creating)
CREATE OR REPLACE FUNCTION public.ensure_scar_player_for_user(
  p_user_id UUID,
  p_club_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_player_id UUID;
  v_name TEXT;
  v_gender public.gender_type;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'USER_ID_REQUIRED';
  END IF;

  IF p_club_id IS NOT NULL THEN
    SELECT id INTO v_player_id
    FROM public.players
    WHERE profile_id = p_user_id AND club_id = p_club_id
    ORDER BY created_at ASC
    LIMIT 1;
    IF v_player_id IS NOT NULL THEN
      RETURN v_player_id;
    END IF;
  END IF;

  SELECT id INTO v_player_id
  FROM public.players
  WHERE profile_id = p_user_id
  ORDER BY (CASE WHEN club_id IS NULL THEN 0 ELSE 1 END), created_at ASC
  LIMIT 1;

  IF v_player_id IS NOT NULL THEN
    RETURN v_player_id;
  END IF;

  SELECT COALESCE(NULLIF(trim(display_name), ''), NULLIF(trim(name), ''), NULLIF(trim(full_name), ''), 'Thành viên PickGo'),
         gender
  INTO v_name, v_gender
  FROM public.profiles
  WHERE id = p_user_id;

  INSERT INTO public.players (club_id, profile_id, name, gender)
  VALUES (p_club_id, p_user_id, COALESCE(v_name, 'Thành viên PickGo'), v_gender)
  RETURNING id INTO v_player_id;

  RETURN v_player_id;
END;
$$;

-- Helper: recompute total_scars accurately for a session
CREATE OR REPLACE FUNCTION public.recompute_scar_session_totals(p_session_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.scar_session_participants ssp
  SET total_scars = COALESCE((
    SELECT SUM(smp.scars_earned)::INTEGER
    FROM public.scar_match_participants smp
    JOIN public.scar_matches sm ON sm.id = smp.scar_match_id
    WHERE sm.session_id = p_session_id
      AND sm.status = 'completed'
      AND smp.player_id = ssp.player_id
  ), 0)
  WHERE ssp.session_id = p_session_id;
END;
$$;

-- 6. RPC 1: create_scar_session
CREATE OR REPLACE FUNCTION public.create_scar_session(
  p_title TEXT,
  p_club_id UUID DEFAULT NULL,
  p_location TEXT DEFAULT NULL,
  p_scheduled_at TIMESTAMPTZ DEFAULT now(),
  p_min_players INTEGER DEFAULT 6,
  p_scoring_rules JSONB DEFAULT '{"best_of_sets": 1, "target_score": 11, "win_by_two": false, "rally_scoring": false, "scoring_mode": "side_out"}'::jsonb,
  p_invited_player_ids UUID[] DEFAULT '{}'::UUID[],
  p_invited_user_ids UUID[] DEFAULT '{}'::UUID[],
  p_invite_sources JSONB DEFAULT '{}'::jsonb,
  p_guest_names TEXT[] DEFAULT '{}'::TEXT[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session_id UUID;
  v_invite_code TEXT;
  v_host_player_id UUID;
  v_pid UUID;
  v_target_uid UUID;
  v_guest_name TEXT;
  v_source TEXT;
  v_participant_count INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_title IS NULL OR length(trim(p_title)) = 0 THEN
    RAISE EXCEPTION 'TITLE_REQUIRED';
  END IF;

  IF p_club_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.club_members
    WHERE club_id = p_club_id AND user_id = v_uid AND status = 'active'
  ) AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_CLUB_MEMBER';
  END IF;

  LOOP
    v_invite_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.scar_sessions WHERE invite_code = v_invite_code);
  END LOOP;

  INSERT INTO public.scar_sessions (
    club_id,
    invite_code,
    title,
    location,
    scheduled_at,
    min_players,
    scoring_rules,
    status,
    created_by
  ) VALUES (
    p_club_id,
    v_invite_code,
    trim(p_title),
    NULLIF(trim(COALESCE(p_location, '')), ''),
    COALESCE(p_scheduled_at, now()),
    GREATEST(4, COALESCE(p_min_players, 6)),
    COALESCE(p_scoring_rules, '{"best_of_sets": 1, "target_score": 11, "win_by_two": false, "rally_scoring": false, "scoring_mode": "side_out"}'::jsonb),
    'inviting',
    v_uid
  )
  RETURNING id INTO v_session_id;

  v_host_player_id := public.ensure_scar_player_for_user(v_uid, p_club_id);

  INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
  VALUES (v_session_id, v_host_player_id, 'host', 'checked_in')
  ON CONFLICT (session_id, player_id) DO NOTHING;

  -- Invited club/existing player_ids
  IF p_invited_player_ids IS NOT NULL THEN
    FOREACH v_pid IN ARRAY p_invited_player_ids LOOP
      IF v_pid IS NULL OR v_pid = v_host_player_id THEN
        CONTINUE;
      END IF;
      v_source := COALESCE(NULLIF(p_invite_sources ->> v_pid::text, ''), 'club');
      IF v_source NOT IN ('host', 'friend', 'club', 'link', 'guest') THEN
        v_source := 'club';
      END IF;
      INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
      VALUES (v_session_id, v_pid, v_source, 'invited')
      ON CONFLICT (session_id, player_id) DO NOTHING;
    END LOOP;
  END IF;

  -- Invited friends/users by user_id
  IF p_invited_user_ids IS NOT NULL THEN
    FOREACH v_target_uid IN ARRAY p_invited_user_ids LOOP
      IF v_target_uid IS NULL OR v_target_uid = v_uid THEN
        CONTINUE;
      END IF;
      v_pid := public.ensure_scar_player_for_user(v_target_uid, p_club_id);
      v_source := COALESCE(NULLIF(p_invite_sources ->> v_target_uid::text, ''), 'friend');
      IF v_source NOT IN ('host', 'friend', 'club', 'link', 'guest') THEN
        v_source := 'friend';
      END IF;
      INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
      VALUES (v_session_id, v_pid, v_source, 'invited')
      ON CONFLICT (session_id, player_id) DO NOTHING;
    END LOOP;
  END IF;

  -- Quick Ghost Players (profile_id = NULL)
  IF p_guest_names IS NOT NULL THEN
    FOREACH v_guest_name IN ARRAY p_guest_names LOOP
      IF v_guest_name IS NULL OR length(trim(v_guest_name)) = 0 THEN
        CONTINUE;
      END IF;
      INSERT INTO public.players (club_id, profile_id, name, notes)
      VALUES (p_club_id, NULL, trim(v_guest_name), 'Khách giao lưu Kiếm Sẹo')
      RETURNING id INTO v_pid;

      INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
      VALUES (v_session_id, v_pid, 'guest', 'checked_in')
      ON CONFLICT (session_id, player_id) DO NOTHING;
    END LOOP;
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_participant_count
  FROM public.scar_session_participants
  WHERE session_id = v_session_id;

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'invite_code', v_invite_code,
    'host_player_id', v_host_player_id,
    'participant_count', v_participant_count
  );
END;
$$;

-- 7. RPC 2: respond_scar_invite (RSVP or join via invite link)
CREATE OR REPLACE FUNCTION public.respond_scar_invite(
  p_session_id UUID DEFAULT NULL,
  p_rsvp_status TEXT DEFAULT 'accepted',
  p_invite_code TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_player_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_rsvp_status NOT IN ('invited', 'accepted', 'declined', 'checked_in') THEN
    RAISE EXCEPTION 'INVALID_RSVP_STATUS';
  END IF;

  IF p_session_id IS NOT NULL THEN
    SELECT id, club_id, status INTO v_session FROM public.scar_sessions WHERE id = p_session_id;
  ELSIF p_invite_code IS NOT NULL THEN
    SELECT id, club_id, status INTO v_session FROM public.scar_sessions WHERE upper(invite_code) = upper(trim(p_invite_code));
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_SESSION_NOT_FOUND';
  END IF;

  IF v_session.status = 'cancelled' THEN
    RAISE EXCEPTION 'SCAR_SESSION_CANCELLED';
  END IF;

  -- Check if user already has a participant row in this session
  SELECT ssp.player_id INTO v_player_id
  FROM public.scar_session_participants ssp
  JOIN public.players pl ON pl.id = ssp.player_id
  WHERE ssp.session_id = v_session.id
    AND pl.profile_id = v_uid
  LIMIT 1;

  IF v_player_id IS NULL THEN
    v_player_id := public.ensure_scar_player_for_user(v_uid, v_session.club_id);
    INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
    VALUES (v_session.id, v_player_id, CASE WHEN p_invite_code IS NOT NULL THEN 'link' ELSE 'club' END, p_rsvp_status)
    ON CONFLICT (session_id, player_id) DO UPDATE
      SET rsvp_status = EXCLUDED.rsvp_status;
  ELSE
    UPDATE public.scar_session_participants
    SET rsvp_status = p_rsvp_status
    WHERE session_id = v_session.id
      AND player_id = v_player_id;
  END IF;

  RETURN jsonb_build_object(
    'session_id', v_session.id,
    'player_id', v_player_id,
    'rsvp_status', p_rsvp_status
  );
END;
$$;

-- Helper RPC to add participants / Ghost Players to an existing session
CREATE OR REPLACE FUNCTION public.add_scar_session_participants(
  p_session_id UUID,
  p_user_ids UUID[] DEFAULT '{}'::UUID[],
  p_player_ids UUID[] DEFAULT '{}'::UUID[],
  p_guest_names TEXT[] DEFAULT '{}'::TEXT[],
  p_source TEXT DEFAULT 'club'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_pid UUID;
  v_target_uid UUID;
  v_guest_name TEXT;
  v_added INTEGER := 0;
  v_safe_source TEXT;
BEGIN
  IF v_uid IS NULL OR NOT public.can_access_scar_session(p_session_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT id, club_id, status INTO v_session FROM public.scar_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_SESSION_NOT_FOUND';
  END IF;

  v_safe_source := CASE WHEN p_source IN ('host', 'friend', 'club', 'link', 'guest') THEN p_source ELSE 'club' END;

  IF p_player_ids IS NOT NULL THEN
    FOREACH v_pid IN ARRAY p_player_ids LOOP
      IF v_pid IS NULL THEN CONTINUE; END IF;
      INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
      VALUES (p_session_id, v_pid, v_safe_source, 'invited')
      ON CONFLICT (session_id, player_id) DO NOTHING;
      IF FOUND THEN v_added := v_added + 1; END IF;
    END LOOP;
  END IF;

  IF p_user_ids IS NOT NULL THEN
    FOREACH v_target_uid IN ARRAY p_user_ids LOOP
      IF v_target_uid IS NULL THEN CONTINUE; END IF;
      v_pid := public.ensure_scar_player_for_user(v_target_uid, v_session.club_id);
      INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
      VALUES (p_session_id, v_pid, 'friend', 'invited')
      ON CONFLICT (session_id, player_id) DO NOTHING;
      IF FOUND THEN v_added := v_added + 1; END IF;
    END LOOP;
  END IF;

  IF p_guest_names IS NOT NULL THEN
    FOREACH v_guest_name IN ARRAY p_guest_names LOOP
      IF v_guest_name IS NULL OR length(trim(v_guest_name)) = 0 THEN CONTINUE; END IF;
      INSERT INTO public.players (club_id, profile_id, name, notes)
      VALUES (v_session.club_id, NULL, trim(v_guest_name), 'Khách giao lưu Kiếm Sẹo')
      RETURNING id INTO v_pid;

      INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
      VALUES (p_session_id, v_pid, 'guest', 'checked_in')
      ON CONFLICT (session_id, player_id) DO NOTHING;
      v_added := v_added + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('added_count', v_added);
END;
$$;

-- Helper RPC to update RSVP / check-in status for a participant (Host or self)
CREATE OR REPLACE FUNCTION public.update_scar_participant_rsvp(
  p_session_id UUID,
  p_player_id UUID,
  p_rsvp_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_target_profile UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_rsvp_status NOT IN ('invited', 'accepted', 'declined', 'checked_in') THEN
    RAISE EXCEPTION 'INVALID_RSVP_STATUS';
  END IF;

  SELECT id, created_by INTO v_session FROM public.scar_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_SESSION_NOT_FOUND';
  END IF;

  SELECT profile_id INTO v_target_profile FROM public.players WHERE id = p_player_id;

  IF v_session.created_by <> v_uid AND v_target_profile IS DISTINCT FROM v_uid AND NOT public.is_platform_admin() THEN
    -- Allow any checked-in/accepted participant to check in a Ghost player (profile_id IS NULL)
    IF v_target_profile IS NOT NULL OR NOT public.can_access_scar_session(p_session_id) THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
  END IF;

  UPDATE public.scar_session_participants
  SET rsvp_status = p_rsvp_status
  WHERE session_id = p_session_id AND player_id = p_player_id;

  RETURN jsonb_build_object('player_id', p_player_id, 'rsvp_status', p_rsvp_status);
END;
$$;

-- Helper RPC to create a self-paired match inside a scar session
CREATE OR REPLACE FUNCTION public.create_scar_match(
  p_session_id UUID,
  p_match_format TEXT,
  p_side_a_player_ids UUID[],
  p_side_b_player_ids UUID[],
  p_scar_value INTEGER DEFAULT 1,
  p_sets JSONB DEFAULT '[]'::jsonb,
  p_winner_side TEXT DEFAULT NULL,
  p_quick_submit BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_next_num INTEGER;
  v_match_id UUID;
  v_pid UUID;
  v_expected_len INTEGER;
  v_result JSONB;
BEGIN
  IF v_uid IS NULL OR NOT public.can_access_scar_session(p_session_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT id, status INTO v_session
  FROM public.scar_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_SESSION_NOT_FOUND';
  END IF;

  IF v_session.status IN ('cancelled', 'completed') THEN
    RAISE EXCEPTION 'SCAR_SESSION_CLOSED';
  END IF;

  IF p_match_format NOT IN ('singles', 'doubles') THEN
    RAISE EXCEPTION 'INVALID_MATCH_FORMAT';
  END IF;

  v_expected_len := CASE WHEN p_match_format = 'singles' THEN 1 ELSE 2 END;
  IF COALESCE(array_length(p_side_a_player_ids, 1), 0) <> v_expected_len
     OR COALESCE(array_length(p_side_b_player_ids, 1), 0) <> v_expected_len THEN
    RAISE EXCEPTION 'INVALID_TEAM_PLAYER_COUNT';
  END IF;

  -- Check disjointness between Side A and Side B
  IF EXISTS (
    SELECT 1 FROM unnest(p_side_a_player_ids) a
    JOIN unnest(p_side_b_player_ids) b ON a = b
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_PLAYER_ACROSS_TEAMS';
  END IF;

  -- Ensure all selected players belong to session and auto-mark checked_in
  FOREACH v_pid IN ARRAY (p_side_a_player_ids || p_side_b_player_ids) LOOP
    INSERT INTO public.scar_session_participants (session_id, player_id, invite_source, rsvp_status)
    VALUES (p_session_id, v_pid, 'club', 'checked_in')
    ON CONFLICT (session_id, player_id) DO UPDATE
      SET rsvp_status = 'checked_in';
  END LOOP;

  SELECT COALESCE(MAX(match_number), 0) + 1 INTO v_next_num
  FROM public.scar_matches
  WHERE session_id = p_session_id;

  INSERT INTO public.scar_matches (
    session_id,
    match_number,
    match_format,
    sets,
    scar_value,
    status
  ) VALUES (
    p_session_id,
    v_next_num,
    p_match_format,
    COALESCE(p_sets, '[]'::jsonb),
    GREATEST(1, COALESCE(p_scar_value, 1)),
    'playing'
  )
  RETURNING id INTO v_match_id;

  FOREACH v_pid IN ARRAY p_side_a_player_ids LOOP
    INSERT INTO public.scar_match_participants (scar_match_id, player_id, side)
    VALUES (v_match_id, v_pid, 'a');
  END LOOP;

  FOREACH v_pid IN ARRAY p_side_b_player_ids LOOP
    INSERT INTO public.scar_match_participants (scar_match_id, player_id, side)
    VALUES (v_match_id, v_pid, 'b');
  END LOOP;

  IF v_session.status = 'inviting' THEN
    UPDATE public.scar_sessions
    SET status = 'in_progress', updated_at = now()
    WHERE id = p_session_id;
  END IF;

  IF p_quick_submit AND p_winner_side IN ('a', 'b') THEN
    v_result := public.confirm_scar_match_score(
      v_match_id,
      1,
      COALESCE(p_sets, '[]'::jsonb),
      p_winner_side,
      'submit',
      NULL
    );
    RETURN jsonb_build_object(
      'match_id', v_match_id,
      'match_number', v_next_num,
      'status', v_result ->> 'status',
      'version', (v_result ->> 'version')::integer
    );
  END IF;

  RETURN jsonb_build_object(
    'match_id', v_match_id,
    'match_number', v_next_num,
    'status', 'playing',
    'version', 1
  );
END;
$$;

-- 8. RPC 3: confirm_scar_match_score (Optimistic locking + atomic scar tally)
CREATE OR REPLACE FUNCTION public.confirm_scar_match_score(
  p_match_id UUID,
  p_expected_version INTEGER,
  p_sets JSONB,
  p_winner_side TEXT,
  p_action TEXT,
  p_live_state JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_session_creator UUID;
  v_loser_side TEXT;
  v_is_host BOOLEAN := false;
  v_submitter_on_loser_side BOOLEAN := false;
  v_loser_has_account BOOLEAN := false;
  v_final_status TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_action NOT IN ('update_live', 'submit', 'confirm') THEN
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  SELECT sm.*, ss.created_by AS session_created_by
  INTO v_match
  FROM public.scar_matches sm
  JOIN public.scar_sessions ss ON ss.id = sm.session_id
  WHERE sm.id = p_match_id
  FOR UPDATE OF sm;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_MATCH_NOT_FOUND';
  END IF;

  IF NOT public.can_access_scar_session(v_match.session_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_match.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  v_session_creator := v_match.session_created_by;
  v_is_host := (v_session_creator = v_uid) OR public.is_platform_admin();

  IF p_action = 'update_live' THEN
    UPDATE public.scar_matches
    SET sets = COALESCE(p_sets, sets),
        live_state = COALESCE(p_live_state, live_state),
        version = version + 1
    WHERE id = p_match_id;

    RETURN jsonb_build_object(
      'match_id', p_match_id,
      'status', v_match.status,
      'version', v_match.version + 1
    );
  END IF;

  IF p_winner_side NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'INVALID_WINNER_SIDE';
  END IF;

  v_loser_side := CASE WHEN p_winner_side = 'a' THEN 'b' ELSE 'a' END;

  SELECT EXISTS (
    SELECT 1
    FROM public.scar_match_participants smp
    JOIN public.players pl ON pl.id = smp.player_id
    WHERE smp.scar_match_id = p_match_id
      AND smp.side = v_loser_side
      AND pl.profile_id = v_uid
  ) INTO v_submitter_on_loser_side;

  SELECT EXISTS (
    SELECT 1
    FROM public.scar_match_participants smp
    JOIN public.players pl ON pl.id = smp.player_id
    WHERE smp.scar_match_id = p_match_id
      AND smp.side = v_loser_side
      AND pl.profile_id IS NOT NULL
  ) INTO v_loser_has_account;

  IF p_action = 'submit' THEN
    -- Instant completion if losing player submits OR Host submits for Ghost-only losing team
    IF v_submitter_on_loser_side OR (v_is_host AND NOT v_loser_has_account) THEN
      v_final_status := 'completed';
    ELSE
      v_final_status := 'pending_confirm';
    END IF;

    UPDATE public.scar_matches
    SET sets = COALESCE(p_sets, '[]'::jsonb),
        winner_side = p_winner_side,
        live_state = COALESCE(p_live_state, live_state),
        submitted_by = v_uid,
        confirmed_by = CASE WHEN v_final_status = 'completed' THEN v_uid ELSE NULL END,
        confirmed_at = CASE WHEN v_final_status = 'completed' THEN now() ELSE NULL END,
        status = v_final_status,
        version = version + 1
    WHERE id = p_match_id;
  ELSE
    -- p_action = 'confirm'
    IF NOT v_submitter_on_loser_side AND NOT v_is_host THEN
      RAISE EXCEPTION 'ONLY_LOSER_OR_HOST_CAN_CONFIRM';
    END IF;
    v_final_status := 'completed';

    UPDATE public.scar_matches
    SET sets = COALESCE(p_sets, sets),
        winner_side = COALESCE(p_winner_side, winner_side),
        live_state = COALESCE(p_live_state, live_state),
        confirmed_by = v_uid,
        confirmed_at = now(),
        status = 'completed',
        version = version + 1
    WHERE id = p_match_id;
  END IF;

  IF v_final_status = 'completed' THEN
    UPDATE public.scar_match_participants
    SET is_winner = (side = p_winner_side),
        scars_earned = CASE WHEN side = p_winner_side THEN 0 ELSE v_match.scar_value END
    WHERE scar_match_id = p_match_id;

    PERFORM public.recompute_scar_session_totals(v_match.session_id);
  END IF;

  RETURN jsonb_build_object(
    'match_id', p_match_id,
    'status', v_final_status,
    'winner_side', p_winner_side,
    'version', v_match.version + 1
  );
END;
$$;

-- 9. RPC 4: settle_scar_session
CREATE OR REPLACE FUNCTION public.settle_scar_session(
  p_session_id UUID,
  p_expense_items JSONB,
  p_total_cost_vnd INTEGER,
  p_base_fee_vnd INTEGER,
  p_cost_per_scar_vnd INTEGER,
  p_rounding_mode TEXT,
  p_splits JSONB,
  p_host_payment_info JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_item JSONB;
  v_pid UUID;
  v_amount INTEGER;
  v_unpaid_count INTEGER;
  v_next_status TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, created_by INTO v_session
  FROM public.scar_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_SESSION_NOT_FOUND';
  END IF;

  IF v_session.created_by <> v_uid AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'ONLY_HOST_CAN_SETTLE';
  END IF;

  IF p_rounding_mode NOT IN ('host_absorbs', 'max_scar_player', 'club_fund') THEN
    RAISE EXCEPTION 'INVALID_ROUNDING_MODE';
  END IF;

  -- Ensure totals are freshly synchronized before saving cost breakdown
  PERFORM public.recompute_scar_session_totals(p_session_id);

  UPDATE public.scar_sessions
  SET expense_items = COALESCE(p_expense_items, '[]'::jsonb),
      total_cost_vnd = GREATEST(0, COALESCE(p_total_cost_vnd, 0)),
      base_fee_vnd = GREATEST(0, COALESCE(p_base_fee_vnd, 0)),
      cost_per_scar_vnd = GREATEST(0, COALESCE(p_cost_per_scar_vnd, 0)),
      rounding_mode = p_rounding_mode,
      host_payment_info = COALESCE(p_host_payment_info, host_payment_info),
      version = version + 1,
      updated_at = now()
  WHERE id = p_session_id;

  IF p_splits IS NOT NULL AND jsonb_typeof(p_splits) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_splits) LOOP
      v_pid := (v_item ->> 'player_id')::uuid;
      v_amount := GREATEST(0, COALESCE((v_item ->> 'amount_due_vnd')::integer, 0));

      UPDATE public.scar_session_participants
      SET amount_due_vnd = v_amount,
          payment_status = CASE
            WHEN v_amount = 0 THEN 'waived'
            WHEN payment_status = 'paid' THEN 'paid'
            ELSE 'unpaid'
          END,
          paid_at = CASE
            WHEN v_amount = 0 THEN now()
            WHEN payment_status = 'paid' THEN paid_at
            ELSE NULL
          END
      WHERE session_id = p_session_id
        AND player_id = v_pid;
    END LOOP;
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_unpaid_count
  FROM public.scar_session_participants
  WHERE session_id = p_session_id
    AND payment_status = 'unpaid'
    AND amount_due_vnd > 0;

  v_next_status := CASE WHEN v_unpaid_count = 0 THEN 'completed' ELSE 'settling' END;

  UPDATE public.scar_sessions
  SET status = v_next_status,
      updated_at = now()
  WHERE id = p_session_id;

  RETURN jsonb_build_object(
    'session_id', p_session_id,
    'status', v_next_status,
    'unpaid_count', v_unpaid_count
  );
END;
$$;

-- Host tick paid/unpaid for participant
CREATE OR REPLACE FUNCTION public.mark_scar_participant_paid(
  p_session_id UUID,
  p_player_id UUID,
  p_payment_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session RECORD;
  v_unpaid_count INTEGER;
  v_next_status TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_payment_status NOT IN ('unpaid', 'paid', 'waived') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_STATUS';
  END IF;

  SELECT id, created_by, status INTO v_session
  FROM public.scar_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SCAR_SESSION_NOT_FOUND';
  END IF;

  IF v_session.created_by <> v_uid AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'ONLY_HOST_CAN_MARK_PAID';
  END IF;

  UPDATE public.scar_session_participants
  SET payment_status = p_payment_status,
      paid_at = CASE WHEN p_payment_status IN ('paid', 'waived') THEN now() ELSE NULL END
  WHERE session_id = p_session_id
    AND player_id = p_player_id;

  SELECT COUNT(*)::INTEGER INTO v_unpaid_count
  FROM public.scar_session_participants
  WHERE session_id = p_session_id
    AND payment_status = 'unpaid'
    AND amount_due_vnd > 0;

  v_next_status := CASE
    WHEN v_session.status IN ('settling', 'completed') AND v_unpaid_count = 0 THEN 'completed'
    WHEN v_session.status = 'completed' AND v_unpaid_count > 0 THEN 'settling'
    ELSE v_session.status
  END;

  UPDATE public.scar_sessions
  SET status = v_next_status,
      updated_at = now()
  WHERE id = p_session_id;

  RETURN jsonb_build_object(
    'session_id', p_session_id,
    'session_status', v_next_status,
    'payment_status', p_payment_status,
    'unpaid_count', v_unpaid_count
  );
END;
$$;

-- Invite link preview RPC
CREATE OR REPLACE FUNCTION public.get_scar_session_by_invite_code(p_invite_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session RECORD;
  v_host_name TEXT;
  v_club_name TEXT;
  v_accepted_count INTEGER;
  v_total_invited INTEGER;
BEGIN
  IF p_invite_code IS NULL OR length(trim(p_invite_code)) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT ss.* INTO v_session
  FROM public.scar_sessions ss
  WHERE upper(ss.invite_code) = upper(trim(p_invite_code))
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(NULLIF(display_name, ''), NULLIF(name, ''), 'Host PickGo')
  INTO v_host_name
  FROM public.profiles WHERE id = v_session.created_by;

  IF v_session.club_id IS NOT NULL THEN
    SELECT name INTO v_club_name FROM public.clubs WHERE id = v_session.club_id;
  END IF;

  SELECT COUNT(*) FILTER (WHERE rsvp_status IN ('accepted', 'checked_in'))::INTEGER,
         COUNT(*)::INTEGER
  INTO v_accepted_count, v_total_invited
  FROM public.scar_session_participants
  WHERE session_id = v_session.id;

  RETURN jsonb_build_object(
    'id', v_session.id,
    'invite_code', v_session.invite_code,
    'title', v_session.title,
    'location', v_session.location,
    'scheduled_at', v_session.scheduled_at,
    'min_players', v_session.min_players,
    'status', v_session.status,
    'club_id', v_session.club_id,
    'club_name', v_club_name,
    'host_name', COALESCE(v_host_name, 'Host PickGo'),
    'accepted_count', COALESCE(v_accepted_count, 0),
    'total_invited', COALESCE(v_total_invited, 0)
  );
END;
$$;

-- Profile stats RPC (isolated from matches & v_player_career_stats)
CREATE OR REPLACE FUNCTION public.get_player_scar_stats(
  p_user_id UUID DEFAULT NULL,
  p_player_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_target_user_id UUID := p_user_id;
  v_player_ids UUID[];
  v_total_sessions INTEGER := 0;
  v_matches_won INTEGER := 0;
  v_matches_lost INTEGER := 0;
  v_total_scars INTEGER := 0;
  v_undefeated_sessions INTEGER := 0;
  v_recent_sessions JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_target_user_id IS NULL AND p_player_id IS NOT NULL THEN
    SELECT profile_id INTO v_target_user_id FROM public.players WHERE id = p_player_id;
  END IF;

  IF v_target_user_id IS NOT NULL THEN
    SELECT ARRAY_AGG(id) INTO v_player_ids
    FROM public.players
    WHERE profile_id = v_target_user_id;
  ELSIF p_player_id IS NOT NULL THEN
    v_player_ids := ARRAY[p_player_id];
  ELSE
    SELECT ARRAY_AGG(id) INTO v_player_ids
    FROM public.players
    WHERE profile_id = v_uid;
  END IF;

  IF v_player_ids IS NULL OR array_length(v_player_ids, 1) IS NULL THEN
    RETURN jsonb_build_object(
      'total_sessions', 0,
      'matches_won', 0,
      'matches_lost', 0,
      'win_rate_pct', 0,
      'total_scars', 0,
      'undefeated_sessions_count', 0,
      'recent_sessions', '[]'::jsonb
    );
  END IF;

  SELECT
    COUNT(DISTINCT ssp.session_id)::INTEGER,
    COALESCE(SUM(ssp.total_scars), 0)::INTEGER,
    COUNT(DISTINCT ssp.session_id) FILTER (
      WHERE ssp.total_scars = 0
        AND ss.status IN ('settling', 'completed')
        AND EXISTS (
          SELECT 1 FROM public.scar_match_participants smp
          JOIN public.scar_matches sm ON sm.id = smp.scar_match_id
          WHERE sm.session_id = ss.id
            AND sm.status = 'completed'
            AND smp.player_id = ANY(v_player_ids)
        )
    )::INTEGER
  INTO v_total_sessions, v_total_scars, v_undefeated_sessions
  FROM public.scar_session_participants ssp
  JOIN public.scar_sessions ss ON ss.id = ssp.session_id
  WHERE ssp.player_id = ANY(v_player_ids)
    AND ss.status <> 'cancelled'
    AND ssp.rsvp_status IN ('accepted', 'checked_in');

  SELECT
    COUNT(*) FILTER (WHERE smp.is_winner = true)::INTEGER,
    COUNT(*) FILTER (WHERE smp.is_winner = false)::INTEGER
  INTO v_matches_won, v_matches_lost
  FROM public.scar_match_participants smp
  JOIN public.scar_matches sm ON sm.id = smp.scar_match_id
  WHERE smp.player_id = ANY(v_player_ids)
    AND sm.status = 'completed';

  SELECT COALESCE(jsonb_agg(sub ORDER BY sub.scheduled_at DESC), '[]'::jsonb)
  INTO v_recent_sessions
  FROM (
    SELECT
      ss.id AS session_id,
      ss.title,
      ss.location,
      ss.scheduled_at,
      ss.status,
      ss.total_cost_vnd,
      MAX(ssp.total_scars)::INTEGER AS my_scars,
      MAX(ssp.amount_due_vnd)::INTEGER AS my_amount_due_vnd,
      BOOL_OR(ssp.payment_status IN ('paid', 'waived')) AS is_settled_for_me,
      (SELECT COUNT(*)::INTEGER FROM public.scar_matches sm WHERE sm.session_id = ss.id AND sm.status = 'completed') AS completed_matches_count,
      (
        SELECT COUNT(*)::INTEGER
        FROM public.scar_match_participants smp
        JOIN public.scar_matches sm ON sm.id = smp.scar_match_id
        WHERE sm.session_id = ss.id AND sm.status = 'completed' AND smp.player_id = ANY(v_player_ids) AND smp.is_winner = true
      ) AS my_wins,
      (
        SELECT COUNT(*)::INTEGER
        FROM public.scar_match_participants smp
        JOIN public.scar_matches sm ON sm.id = smp.scar_match_id
        WHERE sm.session_id = ss.id AND sm.status = 'completed' AND smp.player_id = ANY(v_player_ids) AND smp.is_winner = false
      ) AS my_losses
    FROM public.scar_session_participants ssp
    JOIN public.scar_sessions ss ON ss.id = ssp.session_id
    WHERE ssp.player_id = ANY(v_player_ids)
      AND ss.status <> 'cancelled'
      AND ssp.rsvp_status IN ('accepted', 'checked_in')
    GROUP BY ss.id, ss.title, ss.location, ss.scheduled_at, ss.status, ss.total_cost_vnd
    ORDER BY ss.scheduled_at DESC
    LIMIT 15
  ) sub;

  RETURN jsonb_build_object(
    'total_sessions', COALESCE(v_total_sessions, 0),
    'matches_won', COALESCE(v_matches_won, 0),
    'matches_lost', COALESCE(v_matches_lost, 0),
    'win_rate_pct', CASE WHEN (v_matches_won + v_matches_lost) > 0 THEN ROUND((v_matches_won::numeric * 100) / (v_matches_won + v_matches_lost))::INTEGER ELSE 0 END,
    'total_scars', COALESCE(v_total_scars, 0),
    'undefeated_sessions_count', COALESCE(v_undefeated_sessions, 0),
    'recent_sessions', v_recent_sessions
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_access_scar_session(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_scar_player_for_user(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_scar_session(TEXT, UUID, TEXT, TIMESTAMPTZ, INTEGER, JSONB, UUID[], UUID[], JSONB, TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_scar_invite(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_scar_session_participants(UUID, UUID[], UUID[], TEXT[], TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_scar_participant_rsvp(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_scar_match(UUID, TEXT, UUID[], UUID[], INTEGER, JSONB, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_scar_match_score(UUID, INTEGER, JSONB, TEXT, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_scar_session(UUID, JSONB, INTEGER, INTEGER, INTEGER, TEXT, JSONB, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_scar_participant_paid(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_scar_session_by_invite_code(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_player_scar_stats(UUID, UUID) TO authenticated;

-- 10. Enable Supabase Realtime for all 4 scar_* tables safely
DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['scar_sessions', 'scar_session_participants', 'scar_matches', 'scar_match_participants'] LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', v_tbl);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
