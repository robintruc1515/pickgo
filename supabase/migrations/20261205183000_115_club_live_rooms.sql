-- Migration 115: Club Cheer Livestream Rooms (club_live_rooms + club_live_room_messages + RLS + 3 atomic RPCs)
-- 100% Additive-Only, strict club_only RLS via public.is_club_member(club_id).

CREATE TABLE IF NOT EXISTS public.club_live_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  host_user_id UUID NOT NULL REFERENCES public.profiles(id),
  co_scorer_user_id UUID REFERENCES public.profiles(id),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) > 0 AND char_length(title) <= 160),
  external_tournament_name TEXT,
  stream_source_type TEXT NOT NULL DEFAULT 'youtube'
    CHECK (stream_source_type IN ('youtube', 'facebook', 'custom', 'native')),
  stream_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live'
    CHECK (status IN ('live', 'ended')),
  scoreboard_enabled BOOLEAN NOT NULL DEFAULT true,
  scoreboard_state JSONB NOT NULL DEFAULT '{"team_a_name": "Đội nhà", "team_b_name": "Đối thủ", "score_a": 0, "score_b": 0, "set_label": "Set 1", "note": ""}'::jsonb,
  viewer_peak_count INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_live_room_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.club_live_rooms(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES public.profiles(id),
  content TEXT NOT NULL CHECK (char_length(btrim(content)) > 0 AND char_length(content) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_live_rooms_club_status_started
  ON public.club_live_rooms (club_id, status, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_club_live_room_messages_room_created
  ON public.club_live_room_messages (room_id, created_at ASC);

-- Ensure Realtime publication covers both tables idempotently
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'club_live_rooms'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.club_live_rooms;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'club_live_room_messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.club_live_room_messages;
    END IF;
  END IF;
END $$;

-- Strict club_only Row-Level Security
ALTER TABLE public.club_live_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_live_room_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS club_live_rooms_select_member ON public.club_live_rooms;
CREATE POLICY club_live_rooms_select_member
  ON public.club_live_rooms
  FOR SELECT
  TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS club_live_room_messages_select_member ON public.club_live_room_messages;
CREATE POLICY club_live_room_messages_select_member
  ON public.club_live_room_messages
  FOR SELECT
  TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS club_live_room_messages_insert_member ON public.club_live_room_messages;
CREATE POLICY club_live_room_messages_insert_member
  ON public.club_live_room_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_club_member(club_id)
    AND sender_user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.club_live_rooms r
      WHERE r.id = room_id
        AND r.club_id = club_live_room_messages.club_id
    )
  );

-- Internal helper to sanitize scoreboard JSONB
CREATE OR REPLACE FUNCTION public._normalize_club_live_scoreboard(p_raw JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'team_a_name', COALESCE(NULLIF(BTRIM(p_raw->>'team_a_name'), ''), 'Đội nhà'),
    'team_b_name', COALESCE(NULLIF(BTRIM(p_raw->>'team_b_name'), ''), 'Đối thủ'),
    'score_a', GREATEST(0, COALESCE(
      CASE WHEN (p_raw->>'score_a') ~ '^-?[0-9]+$' THEN (p_raw->>'score_a')::integer END,
      0
    )),
    'score_b', GREATEST(0, COALESCE(
      CASE WHEN (p_raw->>'score_b') ~ '^-?[0-9]+$' THEN (p_raw->>'score_b')::integer END,
      0
    )),
    'set_label', COALESCE(NULLIF(BTRIM(p_raw->>'set_label'), ''), 'Set 1'),
    'note', COALESCE(LEFT(BTRIM(p_raw->>'note'), 160), '')
  );
$$;

REVOKE ALL ON FUNCTION public._normalize_club_live_scoreboard(JSONB) FROM PUBLIC;

-- 1. RPC: create_club_live_room
CREATE OR REPLACE FUNCTION public.create_club_live_room(
  p_club_id UUID,
  p_title TEXT,
  p_external_tournament_name TEXT DEFAULT NULL,
  p_stream_url TEXT DEFAULT '',
  p_stream_source_type TEXT DEFAULT 'youtube',
  p_scoreboard_enabled BOOLEAN DEFAULT true,
  p_scoreboard_state JSONB DEFAULT '{}'::jsonb,
  p_co_scorer_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_title TEXT := NULLIF(LEFT(BTRIM(COALESCE(p_title, '')), 160), '');
  v_ext_name TEXT := NULLIF(LEFT(BTRIM(COALESCE(p_external_tournament_name, '')), 140), '');
  v_url TEXT := NULLIF(BTRIM(COALESCE(p_stream_url, '')), '');
  v_source_type TEXT;
  v_co_scorer UUID := NULL;
  v_scoreboard JSONB;
  v_room_id UUID;
  v_notify_ids UUID[];
BEGIN
  IF v_uid IS NULL OR NOT public.is_club_member(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF v_title IS NULL THEN
    RAISE EXCEPTION 'TITLE_REQUIRED';
  END IF;

  IF v_url IS NULL OR v_url !~* '^https?://' THEN
    RAISE EXCEPTION 'INVALID_STREAM_URL';
  END IF;

  IF p_stream_source_type IN ('youtube', 'facebook', 'custom', 'native') THEN
    v_source_type := p_stream_source_type;
  ELSIF v_url ~* '(^https?://([a-z0-9-]+\.)*(youtube\.com|youtu\.be)/)' THEN
    v_source_type := 'youtube';
  ELSIF v_url ~* '(^https?://([a-z0-9-]+\.)*(facebook\.com|fb\.watch)/)' THEN
    v_source_type := 'facebook';
  ELSE
    v_source_type := 'custom';
  END IF;

  IF p_co_scorer_user_id IS NOT NULL AND p_co_scorer_user_id <> v_uid THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.club_id = p_club_id
        AND cm.user_id = p_co_scorer_user_id
        AND cm.status = 'active'
    ) THEN
      RAISE EXCEPTION 'CO_SCORER_NOT_CLUB_MEMBER';
    END IF;
    v_co_scorer := p_co_scorer_user_id;
  END IF;

  v_scoreboard := public._normalize_club_live_scoreboard(COALESCE(p_scoreboard_state, '{}'::jsonb));

  INSERT INTO public.club_live_rooms (
    club_id,
    host_user_id,
    co_scorer_user_id,
    title,
    external_tournament_name,
    stream_source_type,
    stream_url,
    status,
    scoreboard_enabled,
    scoreboard_state
  )
  VALUES (
    p_club_id,
    v_uid,
    v_co_scorer,
    v_title,
    v_ext_name,
    v_source_type,
    v_url,
    'live',
    COALESCE(p_scoreboard_enabled, true),
    v_scoreboard
  )
  RETURNING id INTO v_room_id;

  SELECT COALESCE(array_agg(cm.user_id), ARRAY[]::UUID[])
  INTO v_notify_ids
  FROM public.club_members cm
  WHERE cm.club_id = p_club_id
    AND cm.status = 'active'
    AND cm.user_id <> v_uid;

  RETURN jsonb_build_object(
    'room_id', v_room_id,
    'club_id', p_club_id,
    'host_user_id', v_uid,
    'co_scorer_user_id', v_co_scorer,
    'status', 'live',
    'title', v_title,
    'external_tournament_name', v_ext_name,
    'stream_source_type', v_source_type,
    'stream_url', v_url,
    'scoreboard_enabled', COALESCE(p_scoreboard_enabled, true),
    'scoreboard_state', v_scoreboard,
    'notify_user_ids', to_jsonb(v_notify_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_club_live_room(UUID, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_club_live_room(UUID, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID) TO authenticated;

-- 2. RPC: update_club_live_scoreboard
CREATE OR REPLACE FUNCTION public.update_club_live_scoreboard(
  p_room_id UUID,
  p_scoreboard_state JSONB,
  p_stream_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room RECORD;
  v_url TEXT;
  v_source_type TEXT;
  v_scoreboard JSONB;
  v_updated_at TIMESTAMPTZ;
BEGIN
  SELECT *
  INTO v_room
  FROM public.club_live_rooms
  WHERE id = p_room_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LIVE_ROOM_NOT_FOUND';
  END IF;

  IF v_uid IS NULL OR NOT (
    v_uid = v_room.host_user_id
    OR v_uid = v_room.co_scorer_user_id
    OR public.is_club_staff(v_room.club_id)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_LIVE_ROOM_SCORER_ONLY';
  END IF;

  v_scoreboard := public._normalize_club_live_scoreboard(COALESCE(p_scoreboard_state, v_room.scoreboard_state));

  v_url := NULLIF(BTRIM(COALESCE(p_stream_url, '')), '');
  IF v_url IS NOT NULL THEN
    IF v_url !~* '^https?://' THEN
      RAISE EXCEPTION 'INVALID_STREAM_URL';
    END IF;
    IF v_url ~* '(^https?://([a-z0-9-]+\.)*(youtube\.com|youtu\.be)/)' THEN
      v_source_type := 'youtube';
    ELSIF v_url ~* '(^https?://([a-z0-9-]+\.)*(facebook\.com|fb\.watch)/)' THEN
      v_source_type := 'facebook';
    ELSE
      v_source_type := 'custom';
    END IF;
  ELSE
    v_url := v_room.stream_url;
    v_source_type := v_room.stream_source_type;
  END IF;

  UPDATE public.club_live_rooms
  SET
    scoreboard_state = v_scoreboard,
    stream_url = v_url,
    stream_source_type = v_source_type,
    updated_at = now()
  WHERE id = p_room_id
  RETURNING updated_at INTO v_updated_at;

  RETURN jsonb_build_object(
    'room_id', p_room_id,
    'club_id', v_room.club_id,
    'scoreboard_state', v_scoreboard,
    'stream_url', v_url,
    'stream_source_type', v_source_type,
    'updated_at', v_updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_club_live_scoreboard(UUID, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_club_live_scoreboard(UUID, JSONB, TEXT) TO authenticated;

-- 3. RPC: end_club_live_room
CREATE OR REPLACE FUNCTION public.end_club_live_room(
  p_room_id UUID,
  p_viewer_peak_count INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room RECORD;
  v_ended_at TIMESTAMPTZ;
  v_peak INTEGER;
BEGIN
  SELECT *
  INTO v_room
  FROM public.club_live_rooms
  WHERE id = p_room_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LIVE_ROOM_NOT_FOUND';
  END IF;

  IF v_uid IS NULL OR NOT (
    v_uid = v_room.host_user_id
    OR public.is_club_staff(v_room.club_id)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_LIVE_ROOM_HOST_OR_ADMIN';
  END IF;

  UPDATE public.club_live_rooms
  SET
    status = 'ended',
    ended_at = COALESCE(ended_at, now()),
    viewer_peak_count = GREATEST(viewer_peak_count, COALESCE(p_viewer_peak_count, 0)),
    updated_at = now()
  WHERE id = p_room_id
  RETURNING ended_at, viewer_peak_count INTO v_ended_at, v_peak;

  RETURN jsonb_build_object(
    'room_id', p_room_id,
    'club_id', v_room.club_id,
    'status', 'ended',
    'ended_at', v_ended_at,
    'viewer_peak_count', v_peak
  );
END;
$$;

REVOKE ALL ON FUNCTION public.end_club_live_room(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_club_live_room(UUID, INTEGER) TO authenticated;

NOTIFY pgrst, 'reload schema';
