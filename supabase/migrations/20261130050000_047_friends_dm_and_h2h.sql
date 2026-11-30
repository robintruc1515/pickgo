-- Migration 047: Two-Way Friendships + 1-1 Direct Messages (DM & Requests) + Player H2H Summary
-- 100% additive-only. Server-authoritative RPCs with Zero PII.

-- 1. Two-way Friendships
CREATE TABLE IF NOT EXISTS public.user_friendships (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_b_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requester_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'blocked')),
  blocked_by   UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  responded_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_friendships_canonical_order CHECK (user_a_id < user_b_id),
  CONSTRAINT user_friendships_unique_pair UNIQUE (user_a_id, user_b_id)
);

CREATE INDEX IF NOT EXISTS idx_user_friendships_a ON public.user_friendships (user_a_id, status);
CREATE INDEX IF NOT EXISTS idx_user_friendships_b ON public.user_friendships (user_b_id, status);

ALTER TABLE public.user_friendships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_friendships_select_own" ON public.user_friendships;
CREATE POLICY "user_friendships_select_own"
  ON public.user_friendships FOR SELECT TO authenticated
  USING (auth.uid() = user_a_id OR auth.uid() = user_b_id);

-- Friendship RPCs
CREATE OR REPLACE FUNCTION public.get_friendship_status(
  p_other_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_a UUID;
  v_b UUID;
  v_row RECORD;
BEGIN
  IF v_me IS NULL OR p_other_user_id IS NULL OR v_me = p_other_user_id THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;
  v_a := LEAST(v_me, p_other_user_id);
  v_b := GREATEST(v_me, p_other_user_id);
  SELECT id, status, requester_id, blocked_by
  INTO v_row
  FROM public.user_friendships
  WHERE user_a_id = v_a AND user_b_id = v_b;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;

  RETURN jsonb_build_object(
    'friendship_id', v_row.id,
    'status', v_row.status,
    'requester_id', v_row.requester_id,
    'blocked_by', v_row.blocked_by
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.send_friend_request(
  p_target_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_a UUID;
  v_b UUID;
  v_existing RECORD;
  v_id UUID;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_target_user_id IS NULL OR v_me = p_target_user_id THEN
    RAISE EXCEPTION 'CANNOT_FRIEND_SELF';
  END IF;

  v_a := LEAST(v_me, p_target_user_id);
  v_b := GREATEST(v_me, p_target_user_id);

  SELECT * INTO v_existing FROM public.user_friendships WHERE user_a_id = v_a AND user_b_id = v_b FOR UPDATE;
  IF FOUND THEN
    IF v_existing.status = 'blocked' THEN
      RAISE EXCEPTION 'USER_BLOCKED';
    ELSIF v_existing.status = 'accepted' THEN
      RETURN jsonb_build_object('friendship_id', v_existing.id, 'status', 'accepted');
    ELSIF v_existing.status = 'pending' AND v_existing.requester_id <> v_me THEN
      -- Mutual request: auto-accept!
      UPDATE public.user_friendships
      SET status = 'accepted', responded_at = now(), updated_at = now()
      WHERE id = v_existing.id;
      RETURN jsonb_build_object('friendship_id', v_existing.id, 'status', 'accepted');
    ELSE
      UPDATE public.user_friendships
      SET requester_id = v_me, status = 'pending', responded_at = NULL, updated_at = now()
      WHERE id = v_existing.id;
      RETURN jsonb_build_object('friendship_id', v_existing.id, 'status', 'pending');
    END IF;
  END IF;

  INSERT INTO public.user_friendships (user_a_id, user_b_id, requester_id, status)
  VALUES (v_a, v_b, v_me, 'pending')
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('friendship_id', v_id, 'status', 'pending');
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_friend_request(
  p_target_user_id UUID,
  p_accept BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_a UUID;
  v_b UUID;
  v_row RECORD;
  v_next TEXT;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  v_a := LEAST(v_me, p_target_user_id);
  v_b := GREATEST(v_me, p_target_user_id);

  SELECT * INTO v_row FROM public.user_friendships WHERE user_a_id = v_a AND user_b_id = v_b FOR UPDATE;
  IF NOT FOUND OR v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'FRIEND_REQUEST_NOT_FOUND';
  END IF;

  IF v_row.requester_id = v_me THEN
    RAISE EXCEPTION 'FORBIDDEN_SELF_ACCEPT_FRIEND';
  END IF;

  v_next := CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END;
  UPDATE public.user_friendships
  SET status = v_next, responded_at = now(), updated_at = now()
  WHERE id = v_row.id;

  -- Also promote any pending DM request thread to active when accepted
  IF p_accept THEN
    UPDATE public.dm_threads
    SET status = 'active'
    WHERE user_a_id = v_a AND user_b_id = v_b AND status = 'request';
  END IF;

  RETURN jsonb_build_object('friendship_id', v_row.id, 'status', v_next);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_or_unfriend(
  p_target_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_a UUID;
  v_b UUID;
  v_row RECORD;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  v_a := LEAST(v_me, p_target_user_id);
  v_b := GREATEST(v_me, p_target_user_id);

  SELECT * INTO v_row FROM public.user_friendships WHERE user_a_id = v_a AND user_b_id = v_b FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;

  IF v_row.status = 'blocked' THEN
    RAISE EXCEPTION 'CANNOT_UNFRIEND_BLOCKED';
  END IF;

  IF v_row.status = 'pending' AND v_row.requester_id <> v_me THEN
    RAISE EXCEPTION 'FORBIDDEN_CANCEL_OTHERS_REQUEST';
  END IF;

  DELETE FROM public.user_friendships WHERE id = v_row.id;
  RETURN jsonb_build_object('status', 'none');
END;
$$;

CREATE OR REPLACE FUNCTION public.block_or_unblock_user(
  p_target_user_id UUID,
  p_block BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_a UUID;
  v_b UUID;
  v_row RECORD;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_target_user_id IS NULL OR v_me = p_target_user_id THEN
    RAISE EXCEPTION 'CANNOT_BLOCK_SELF';
  END IF;
  v_a := LEAST(v_me, p_target_user_id);
  v_b := GREATEST(v_me, p_target_user_id);

  IF p_block THEN
    INSERT INTO public.user_friendships (user_a_id, user_b_id, requester_id, status, blocked_by, responded_at)
    VALUES (v_a, v_b, v_me, 'blocked', v_me, now())
    ON CONFLICT (user_a_id, user_b_id) DO UPDATE
    SET status = 'blocked', blocked_by = v_me, responded_at = now(), updated_at = now();

    UPDATE public.dm_threads
    SET status = 'blocked'
    WHERE user_a_id = v_a AND user_b_id = v_b;

    RETURN jsonb_build_object('status', 'blocked', 'blocked_by', v_me);
  ELSE
    SELECT * INTO v_row FROM public.user_friendships WHERE user_a_id = v_a AND user_b_id = v_b FOR UPDATE;
    IF FOUND AND v_row.status = 'blocked' AND v_row.blocked_by = v_me THEN
      DELETE FROM public.user_friendships WHERE id = v_row.id;
    END IF;
    RETURN jsonb_build_object('status', 'none');
  END IF;
END;
$$;

-- 2. Direct Messages 1-1 (DM & Message Requests)
CREATE TABLE IF NOT EXISTS public.dm_threads (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a_id            UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_b_id            UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status               TEXT NOT NULL DEFAULT 'request' CHECK (status IN ('active', 'request', 'declined', 'blocked')),
  initiated_by         UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_message_at      TIMESTAMPTZ,
  last_message_preview TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT dm_threads_canonical_order CHECK (user_a_id < user_b_id),
  CONSTRAINT dm_threads_unique_pair UNIQUE (user_a_id, user_b_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_threads_a ON public.dm_threads (user_a_id, last_message_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_dm_threads_b ON public.dm_threads (user_b_id, last_message_at DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS public.dm_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id  UUID NOT NULL REFERENCES public.dm_threads(id) ON DELETE CASCADE,
  sender_id  UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content    TEXT NOT NULL CHECK (char_length(trim(content)) > 0),
  is_read    BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dm_messages_thread ON public.dm_messages (thread_id, created_at ASC);

ALTER TABLE public.dm_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dm_threads_select_own" ON public.dm_threads;
CREATE POLICY "dm_threads_select_own"
  ON public.dm_threads FOR SELECT TO authenticated
  USING (auth.uid() = user_a_id OR auth.uid() = user_b_id);

DROP POLICY IF EXISTS "dm_messages_select_own" ON public.dm_messages;
CREATE POLICY "dm_messages_select_own"
  ON public.dm_messages FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.dm_threads t
      WHERE t.id = dm_messages.thread_id
        AND (t.user_a_id = auth.uid() OR t.user_b_id = auth.uid())
    )
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'dm_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_messages;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_or_create_dm_thread(
  p_other_user_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_a UUID;
  v_b UUID;
  v_is_friend BOOLEAN := false;
  v_is_blocked BOOLEAN := false;
  v_thread_id UUID;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_other_user_id IS NULL OR v_me = p_other_user_id THEN
    RAISE EXCEPTION 'CANNOT_DM_SELF';
  END IF;

  v_a := LEAST(v_me, p_other_user_id);
  v_b := GREATEST(v_me, p_other_user_id);

  SELECT
    (status = 'accepted'),
    (status = 'blocked')
  INTO v_is_friend, v_is_blocked
  FROM public.user_friendships
  WHERE user_a_id = v_a AND user_b_id = v_b;

  IF COALESCE(v_is_blocked, false) THEN
    RAISE EXCEPTION 'USER_BLOCKED';
  END IF;

  SELECT id INTO v_thread_id FROM public.dm_threads WHERE user_a_id = v_a AND user_b_id = v_b;
  IF FOUND THEN
    RETURN v_thread_id;
  END IF;

  INSERT INTO public.dm_threads (user_a_id, user_b_id, status, initiated_by)
  VALUES (v_a, v_b, CASE WHEN COALESCE(v_is_friend, false) THEN 'active' ELSE 'request' END, v_me)
  RETURNING id INTO v_thread_id;

  RETURN v_thread_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.send_dm_message(
  p_thread_id UUID,
  p_content TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_thread RECORD;
  v_msg_id UUID;
  v_clean TEXT := TRIM(COALESCE(p_content, ''));
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_clean = '' THEN RAISE EXCEPTION 'EMPTY_MESSAGE'; END IF;

  SELECT * INTO v_thread FROM public.dm_threads WHERE id = p_thread_id FOR UPDATE;
  IF NOT FOUND OR (v_thread.user_a_id <> v_me AND v_thread.user_b_id <> v_me) THEN
    RAISE EXCEPTION 'FORBIDDEN_DM_THREAD';
  END IF;

  IF v_thread.status IN ('blocked', 'declined') THEN
    RAISE EXCEPTION 'DM_THREAD_CLOSED';
  END IF;

  INSERT INTO public.dm_messages (thread_id, sender_id, content)
  VALUES (p_thread_id, v_me, v_clean)
  RETURNING id INTO v_msg_id;

  UPDATE public.dm_threads
  SET last_message_at = now(),
      last_message_preview = LEFT(v_clean, 120)
  WHERE id = p_thread_id;

  RETURN v_msg_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_dm_request(
  p_thread_id UUID,
  p_accept BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_thread RECORD;
  v_next TEXT;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_thread FROM public.dm_threads WHERE id = p_thread_id FOR UPDATE;
  IF NOT FOUND OR (v_thread.user_a_id <> v_me AND v_thread.user_b_id <> v_me) THEN
    RAISE EXCEPTION 'FORBIDDEN_DM_THREAD';
  END IF;
  IF v_thread.initiated_by = v_me THEN
    RAISE EXCEPTION 'FORBIDDEN_SELF_ACCEPT_DM';
  END IF;

  v_next := CASE WHEN p_accept THEN 'active' ELSE 'declined' END;
  UPDATE public.dm_threads SET status = v_next WHERE id = p_thread_id;
  RETURN jsonb_build_object('thread_id', p_thread_id, 'status', v_next);
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_dm_thread_read(
  p_thread_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
BEGIN
  IF v_me IS NULL THEN RETURN; END IF;
  UPDATE public.dm_messages m
  SET is_read = true
  FROM public.dm_threads t
  WHERE m.thread_id = p_thread_id
    AND t.id = m.thread_id
    AND (t.user_a_id = v_me OR t.user_b_id = v_me)
    AND m.sender_id <> v_me
    AND m.is_read = false;
END;
$$;

-- 3. Player H2H & Co-op (Teammate) Summary RPC (Zero PII)
CREATE OR REPLACE FUNCTION public.get_player_h2h_summary(
  p_target_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_my_pids UUID[];
  v_target_pids UUID[];
  v_h2h_total INTEGER := 0;
  v_my_wins INTEGER := 0;
  v_target_wins INTEGER := 0;
  v_coop_total INTEGER := 0;
  v_coop_wins INTEGER := 0;
  v_recent JSONB := '[]'::jsonb;
BEGIN
  IF v_me IS NULL OR p_target_user_id IS NULL OR v_me = p_target_user_id THEN
    RETURN jsonb_build_object(
      'h2h_matches', 0, 'my_wins', 0, 'target_wins', 0,
      'coop_matches', 0, 'coop_wins', 0, 'recent_h2h', '[]'::jsonb
    );
  END IF;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_my_pids
  FROM public.players WHERE profile_id = v_me;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_target_pids
  FROM public.players WHERE profile_id = p_target_user_id;

  IF array_length(v_my_pids, 1) IS NULL OR array_length(v_target_pids, 1) IS NULL THEN
    RETURN jsonb_build_object(
      'h2h_matches', 0, 'my_wins', 0, 'target_wins', 0,
      'coop_matches', 0, 'coop_wins', 0, 'recent_h2h', '[]'::jsonb
    );
  END IF;

  WITH my_teams AS (
    SELECT DISTINCT team_id FROM public.team_players WHERE player_id = ANY(v_my_pids)
  ),
  target_teams AS (
    SELECT DISTINCT team_id FROM public.team_players WHERE player_id = ANY(v_target_pids)
  ),
  h2h_matches AS (
    SELECT
      m.id,
      m.completed_at,
      t.name AS tournament_name,
      CASE
        WHEN EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team1_id) THEN m.team1_id
        ELSE m.team2_id
      END AS my_team_id,
      m.winner_id
    FROM public.matches m
    LEFT JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.winner_id IS NOT NULL
      AND (
        (EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team1_id)
         AND EXISTS (SELECT 1 FROM target_teams tt WHERE tt.team_id = m.team2_id))
        OR
        (EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team2_id)
         AND EXISTS (SELECT 1 FROM target_teams tt WHERE tt.team_id = m.team1_id))
      )
  )
  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE winner_id = my_team_id)::int,
    COUNT(*) FILTER (WHERE winner_id <> my_team_id)::int
  INTO v_h2h_total, v_my_wins, v_target_wins
  FROM h2h_matches;

  WITH shared_teams AS (
    SELECT tp1.team_id
    FROM public.team_players tp1
    JOIN public.team_players tp2 ON tp2.team_id = tp1.team_id
    WHERE tp1.player_id = ANY(v_my_pids)
      AND tp2.player_id = ANY(v_target_pids)
  )
  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE m.winner_id IN (m.team1_id, m.team2_id) AND EXISTS (SELECT 1 FROM shared_teams st WHERE st.team_id = m.winner_id))::int
  INTO v_coop_total, v_coop_wins
  FROM public.matches m
  WHERE m.winner_id IS NOT NULL
    AND (
      EXISTS (SELECT 1 FROM shared_teams st WHERE st.team_id = m.team1_id)
      OR EXISTS (SELECT 1 FROM shared_teams st WHERE st.team_id = m.team2_id)
    );

  WITH my_teams AS (
    SELECT DISTINCT team_id FROM public.team_players WHERE player_id = ANY(v_my_pids)
  ),
  target_teams AS (
    SELECT DISTINCT team_id FROM public.team_players WHERE player_id = ANY(v_target_pids)
  ),
  recent_rows AS (
    SELECT
      m.id AS match_id,
      t.name AS tournament_name,
      m.completed_at,
      (m.winner_id = CASE
        WHEN EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team1_id) THEN m.team1_id
        ELSE m.team2_id
      END) AS won_by_me
    FROM public.matches m
    LEFT JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.winner_id IS NOT NULL
      AND (
        (EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team1_id)
         AND EXISTS (SELECT 1 FROM target_teams tt WHERE tt.team_id = m.team2_id))
        OR
        (EXISTS (SELECT 1 FROM my_teams mt WHERE mt.team_id = m.team2_id)
         AND EXISTS (SELECT 1 FROM target_teams tt WHERE tt.team_id = m.team1_id))
      )
    ORDER BY m.completed_at DESC NULLS LAST
    LIMIT 5
  )
  SELECT COALESCE(jsonb_agg(row_to_json(recent_rows)), '[]'::jsonb)
  INTO v_recent
  FROM recent_rows;

  RETURN jsonb_build_object(
    'h2h_matches', v_h2h_total,
    'my_wins', v_my_wins,
    'target_wins', v_target_wins,
    'coop_matches', v_coop_total,
    'coop_wins', v_coop_wins,
    'recent_h2h', v_recent
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_friendship_status(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_friendship_status(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.send_friend_request(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_friend_request(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.respond_friend_request(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_friend_request(UUID, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.cancel_or_unfriend(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_or_unfriend(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.block_or_unblock_user(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.block_or_unblock_user(UUID, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.get_or_create_dm_thread(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_dm_thread(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.send_dm_message(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_dm_message(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.respond_dm_request(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_dm_request(UUID, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.mark_dm_thread_read(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_dm_thread_read(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.get_player_h2h_summary(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_player_h2h_summary(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
