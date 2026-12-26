-- ============================================================================
-- Migration 203: SOS Thiếu Chân Gấp & Bảng Tìm Partner Đánh Giải
-- Additive-only | Zero PII | Zero hidden_mmr | Canonical dm_threads
-- ============================================================================

-- 1. SOS Fill-in Requests
CREATE TABLE IF NOT EXISTS public.court_sos_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  club_id UUID NULL REFERENCES public.clubs(id) ON DELETE SET NULL,
  venue_name TEXT NOT NULL,
  venue_address TEXT NULL,
  province TEXT NULL,
  lat DOUBLE PRECISION NULL,
  lng DOUBLE PRECISION NULL,
  play_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NULL,
  needed_slots SMALLINT NOT NULL CHECK (needed_slots BETWEEN 1 AND 8),
  filled_slots SMALLINT NOT NULL DEFAULT 0 CHECK (filled_slots >= 0),
  skill_tier_min SMALLINT NULL CHECK (skill_tier_min BETWEEN 1 AND 4),
  skill_tier_max SMALLINT NULL CHECK (skill_tier_max BETWEEN 1 AND 4),
  fee_share_vnd INTEGER NOT NULL DEFAULT 0 CHECK (fee_share_vnd >= 0),
  note TEXT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'filled', 'cancelled', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_court_sos_requests_open_expires
  ON public.court_sos_requests (status, expires_at DESC)
  WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_court_sos_requests_creator
  ON public.court_sos_requests (creator_user_id, status);

CREATE TABLE IF NOT EXISTS public.court_sos_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.court_sos_requests(id) ON DELETE CASCADE,
  responder_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  responder_display_name TEXT NULL,
  skill_tier SMALLINT NULL CHECK (skill_tier BETWEEN 1 AND 4),
  message TEXT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn')),
  dm_thread_id UUID NULL REFERENCES public.dm_threads(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (request_id, responder_user_id)
);

CREATE INDEX IF NOT EXISTS idx_court_sos_responses_request
  ON public.court_sos_responses (request_id, status);

-- 2. Tournament Partner Listings (references public.categories)
CREATE TABLE IF NOT EXISTS public.tournament_partner_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  player_id UUID NULL REFERENCES public.players(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL,
  gender TEXT NULL CHECK (gender IN ('male', 'female', 'other')),
  skill_tier_code TEXT NULL,
  skill_tier_name TEXT NULL,
  pvna_rating NUMERIC NULL,
  note TEXT NULL,
  preferred_partner_gender TEXT NULL CHECK (preferred_partner_gender IN ('male', 'female', 'any')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paired', 'closed')),
  paired_with_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (category_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_listings_tournament_cat
  ON public.tournament_partner_listings (tournament_id, category_id, status);

CREATE TABLE IF NOT EXISTS public.tournament_partner_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id UUID NOT NULL REFERENCES public.tournament_partner_listings(id) ON DELETE CASCADE,
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  receiver_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message TEXT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  dm_thread_id UUID NULL REFERENCES public.dm_threads(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (listing_id, sender_user_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_invites_receiver
  ON public.tournament_partner_invites (receiver_user_id, status);
CREATE INDEX IF NOT EXISTS idx_partner_invites_sender
  ON public.tournament_partner_invites (sender_user_id, status);

-- 3. RLS Policies
ALTER TABLE public.court_sos_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.court_sos_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_partner_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_partner_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS court_sos_requests_select_public ON public.court_sos_requests;
CREATE POLICY court_sos_requests_select_public ON public.court_sos_requests
  FOR SELECT USING (
    (status = 'open' AND expires_at > now())
    OR creator_user_id = auth.uid()
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS court_sos_responses_select_parties ON public.court_sos_responses;
CREATE POLICY court_sos_responses_select_parties ON public.court_sos_responses
  FOR SELECT USING (
    responder_user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.court_sos_requests r
      WHERE r.id = court_sos_responses.request_id
        AND r.creator_user_id = auth.uid()
    )
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS partner_listings_select_public ON public.tournament_partner_listings;
CREATE POLICY partner_listings_select_public ON public.tournament_partner_listings
  FOR SELECT USING (
    status = 'open'
    OR user_id = auth.uid()
    OR paired_with_user_id = auth.uid()
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS partner_invites_select_parties ON public.tournament_partner_invites;
CREATE POLICY partner_invites_select_parties ON public.tournament_partner_invites
  FOR SELECT USING (
    sender_user_id = auth.uid()
    OR receiver_user_id = auth.uid()
    OR public.is_platform_admin()
  );

-- Internal helper: canonical DM thread upsert (never touches auth rules directly)
CREATE OR REPLACE FUNCTION public._ensure_active_dm_thread(p_user_1 UUID, p_user_2 UUID, p_preview TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a UUID;
  v_b UUID;
  v_thread_id UUID;
BEGIN
  IF p_user_1 IS NULL OR p_user_2 IS NULL OR p_user_1 = p_user_2 THEN
    RETURN NULL;
  END IF;
  IF p_user_1 < p_user_2 THEN
    v_a := p_user_1;
    v_b := p_user_2;
  ELSE
    v_a := p_user_2;
    v_b := p_user_1;
  END IF;

  INSERT INTO public.dm_threads (user_a_id, user_b_id, status, initiated_by, last_message_at, last_message_preview)
  VALUES (v_a, v_b, 'active', p_user_1, now(), left(COALESCE(p_preview, 'Đã kết nối qua PickGo'), 140))
  ON CONFLICT (user_a_id, user_b_id) DO UPDATE
    SET status = CASE WHEN dm_threads.status = 'blocked' THEN dm_threads.status ELSE 'active' END,
        last_message_at = now(),
        last_message_preview = COALESCE(NULLIF(left(EXCLUDED.last_message_preview, 140), ''), dm_threads.last_message_preview)
  RETURNING id INTO v_thread_id;

  RETURN v_thread_id;
END;
$$;
REVOKE ALL ON FUNCTION public._ensure_active_dm_thread(UUID, UUID, TEXT) FROM PUBLIC;

-- 4. SOS RPCs
CREATE OR REPLACE FUNCTION public.create_court_sos_request(
  p_venue_name TEXT,
  p_venue_address TEXT DEFAULT NULL,
  p_province TEXT DEFAULT NULL,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_play_date DATE DEFAULT NULL,
  p_start_time TIME DEFAULT NULL,
  p_end_time TIME DEFAULT NULL,
  p_needed_slots SMALLINT DEFAULT 1,
  p_skill_tier_min SMALLINT DEFAULT 1,
  p_skill_tier_max SMALLINT DEFAULT 4,
  p_fee_share_vnd INTEGER DEFAULT 0,
  p_note TEXT DEFAULT NULL,
  p_club_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_active_count INTEGER;
  v_play_date DATE;
  v_start_time TIME;
  v_expires_at TIMESTAMPTZ;
  v_row public.court_sos_requests;
  v_tier_min SMALLINT;
  v_tier_max SMALLINT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NULLIF(trim(COALESCE(p_venue_name, '')), '') IS NULL THEN
    RAISE EXCEPTION 'VENUE_NAME_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF p_needed_slots IS NULL OR p_needed_slots < 1 OR p_needed_slots > 8 THEN
    RAISE EXCEPTION 'INVALID_NEEDED_SLOTS' USING ERRCODE = '22023';
  END IF;

  -- Enforce max 3 active open SOS requests per user
  SELECT count(*)::int INTO v_active_count
  FROM public.court_sos_requests
  WHERE creator_user_id = v_uid
    AND status = 'open'
    AND expires_at > now();

  IF v_active_count >= 3 THEN
    RAISE EXCEPTION 'SOS_ACTIVE_LIMIT_REACHED' USING ERRCODE = 'P0001';
  END IF;

  v_play_date := COALESCE(p_play_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_start_time := COALESCE(p_start_time, TIME '18:00');
  v_tier_min := LEAST(GREATEST(COALESCE(p_skill_tier_min, 1), 1), 4);
  v_tier_max := LEAST(GREATEST(COALESCE(p_skill_tier_max, 4), v_tier_min), 4);

  IF p_end_time IS NOT NULL THEN
    v_expires_at := ((v_play_date + p_end_time) AT TIME ZONE 'Asia/Ho_Chi_Minh');
    IF v_expires_at <= ((v_play_date + v_start_time) AT TIME ZONE 'Asia/Ho_Chi_Minh') THEN
      v_expires_at := v_expires_at + interval '1 day';
    END IF;
  ELSE
    v_expires_at := ((v_play_date + v_start_time) AT TIME ZONE 'Asia/Ho_Chi_Minh') + interval '2 hours';
  END IF;

  IF v_expires_at <= now() THEN
    v_expires_at := now() + interval '2 hours';
  END IF;

  INSERT INTO public.court_sos_requests (
    creator_user_id, club_id, venue_name, venue_address, province,
    lat, lng, play_date, start_time, end_time, needed_slots,
    skill_tier_min, skill_tier_max, fee_share_vnd, note, status, expires_at
  ) VALUES (
    v_uid, p_club_id, left(trim(p_venue_name), 120),
    NULLIF(left(trim(COALESCE(p_venue_address, '')), 200), ''),
    NULLIF(left(trim(COALESCE(p_province, '')), 80), ''),
    p_lat, p_lng, v_play_date, v_start_time, p_end_time, p_needed_slots,
    v_tier_min, v_tier_max, GREATEST(COALESCE(p_fee_share_vnd, 0), 0),
    NULLIF(left(trim(COALESCE(p_note, '')), 400), ''),
    'open', v_expires_at
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.list_nearby_court_sos(
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_radius_km DOUBLE PRECISION DEFAULT 25,
  p_province TEXT DEFAULT NULL,
  p_skill_tier SMALLINT DEFAULT NULL,
  p_limit INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_items JSONB;
  v_total_open INTEGER := 0;
BEGIN
  SELECT count(*)::int INTO v_total_open
  FROM public.court_sos_requests r
  WHERE r.status = 'open' AND r.expires_at > now();

  WITH scored AS (
    SELECT
      r.id,
      r.creator_user_id,
      r.club_id,
      r.venue_name,
      r.venue_address,
      r.province,
      r.lat,
      r.lng,
      r.play_date,
      to_char(r.start_time, 'HH24:MI') AS start_time,
      CASE WHEN r.end_time IS NOT NULL THEN to_char(r.end_time, 'HH24:MI') ELSE NULL END AS end_time,
      r.needed_slots,
      r.filled_slots,
      GREATEST(r.needed_slots - r.filled_slots, 0)::int AS spots_left,
      r.skill_tier_min,
      r.skill_tier_max,
      r.fee_share_vnd,
      r.note,
      r.status,
      r.expires_at,
      r.created_at,
      COALESCE(NULLIF(trim(pr.display_name), ''), NULLIF(trim(pr.name), ''), 'Người chơi') AS creator_name,
      pr.avatar_url AS creator_avatar_url,
      c.name AS club_name,
      CASE
        WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL AND r.lat IS NOT NULL AND r.lng IS NOT NULL THEN
          round((
            6371 * acos(
              LEAST(1.0, GREATEST(-1.0,
                cos(radians(p_lat)) * cos(radians(r.lat)) * cos(radians(r.lng) - radians(p_lng))
                + sin(radians(p_lat)) * sin(radians(r.lat))
              ))
            )
          )::numeric, 1)::double precision
        ELSE NULL
      END AS distance_km,
      (SELECT count(*)::int FROM public.court_sos_responses sr WHERE sr.request_id = r.id AND sr.status = 'pending') AS pending_responses_count,
      CASE WHEN v_uid IS NOT NULL THEN (
        SELECT sr.status FROM public.court_sos_responses sr
        WHERE sr.request_id = r.id AND sr.responder_user_id = v_uid
        LIMIT 1
      ) ELSE NULL END AS my_response_status,
      CASE WHEN v_uid IS NOT NULL THEN (
        SELECT sr.dm_thread_id FROM public.court_sos_responses sr
        WHERE sr.request_id = r.id AND sr.responder_user_id = v_uid
        LIMIT 1
      ) ELSE NULL END AS my_dm_thread_id
    FROM public.court_sos_requests r
    LEFT JOIN public.profiles pr ON pr.id = r.creator_user_id
    LEFT JOIN public.clubs c ON c.id = r.club_id
    WHERE r.status = 'open'
      AND r.expires_at > now()
      AND (
        p_province IS NULL OR trim(p_province) = ''
        OR r.province ILIKE ('%' || trim(p_province) || '%')
        OR r.venue_address ILIKE ('%' || trim(p_province) || '%')
      )
      AND (
        p_skill_tier IS NULL
        OR (COALESCE(r.skill_tier_min, 1) <= p_skill_tier AND COALESCE(r.skill_tier_max, 4) >= p_skill_tier)
      )
  ),
  filtered AS (
    SELECT * FROM scored
    WHERE distance_km IS NULL
       OR p_radius_km IS NULL
       OR distance_km <= p_radius_km
    ORDER BY
      CASE WHEN distance_km IS NOT NULL THEN 0 ELSE 1 END,
      distance_km ASC NULLS LAST,
      play_date ASC,
      start_time ASC,
      created_at DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 60)
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', f.id,
      'is_mine', (v_uid IS NOT NULL AND f.creator_user_id = v_uid),
      'club_id', f.club_id,
      'club_name', f.club_name,
      'venue_name', f.venue_name,
      'venue_address', f.venue_address,
      'province', f.province,
      'play_date', f.play_date,
      'start_time', f.start_time,
      'end_time', f.end_time,
      'needed_slots', f.needed_slots,
      'filled_slots', f.filled_slots,
      'spots_left', f.spots_left,
      'skill_tier_min', f.skill_tier_min,
      'skill_tier_max', f.skill_tier_max,
      'fee_share_vnd', f.fee_share_vnd,
      'note', f.note,
      'status', f.status,
      'expires_at', f.expires_at,
      'creator_name', f.creator_name,
      'creator_avatar_url', f.creator_avatar_url,
      'distance_km', f.distance_km,
      'pending_responses_count', f.pending_responses_count,
      'my_response_status', f.my_response_status,
      'my_dm_thread_id', f.my_dm_thread_id,
      'responses', CASE
        WHEN v_uid IS NOT NULL AND f.creator_user_id = v_uid THEN (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'id', sr.id,
              'display_name', COALESCE(NULLIF(trim(sp.display_name), ''), NULLIF(trim(sp.name), ''), sr.responder_display_name, 'Người chơi'),
              'avatar_url', sp.avatar_url,
              'skill_tier', sr.skill_tier,
              'message', sr.message,
              'status', sr.status,
              'dm_thread_id', sr.dm_thread_id,
              'created_at', sr.created_at
            ) ORDER BY sr.created_at DESC
          ), '[]'::jsonb)
          FROM public.court_sos_responses sr
          LEFT JOIN public.profiles sp ON sp.id = sr.responder_user_id
          WHERE sr.request_id = f.id
        )
        ELSE '[]'::jsonb
      END
    )
  ), '[]'::jsonb)
  INTO v_items
  FROM filtered f;

  RETURN jsonb_build_object(
    'total_open', v_total_open,
    'items', v_items
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_court_sos(
  p_request_id UUID,
  p_message TEXT DEFAULT NULL,
  p_skill_tier SMALLINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_req public.court_sos_requests;
  v_display_name TEXT;
  v_resp public.court_sos_responses;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_req FROM public.court_sos_requests WHERE id = p_request_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SOS_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.creator_user_id = v_uid THEN
    RAISE EXCEPTION 'CANNOT_RESPOND_OWN_SOS' USING ERRCODE = '22023';
  END IF;
  IF v_req.status <> 'open' OR v_req.expires_at <= now() THEN
    RAISE EXCEPTION 'SOS_EXPIRED_OR_CLOSED' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(NULLIF(trim(display_name), ''), NULLIF(trim(name), ''), 'Người chơi')
  INTO v_display_name
  FROM public.profiles
  WHERE id = v_uid;

  INSERT INTO public.court_sos_responses (
    request_id, responder_user_id, responder_display_name, skill_tier, message, status
  ) VALUES (
    p_request_id, v_uid, v_display_name,
    CASE WHEN p_skill_tier BETWEEN 1 AND 4 THEN p_skill_tier ELSE NULL END,
    NULLIF(left(trim(COALESCE(p_message, '')), 300), ''),
    'pending'
  )
  ON CONFLICT (request_id, responder_user_id) DO UPDATE
    SET skill_tier = COALESCE(EXCLUDED.skill_tier, court_sos_responses.skill_tier),
        message = COALESCE(EXCLUDED.message, court_sos_responses.message),
        status = CASE WHEN court_sos_responses.status = 'accepted' THEN 'accepted' ELSE 'pending' END,
        updated_at = now()
  RETURNING * INTO v_resp;

  INSERT INTO public.user_notifications (
    recipient_user_id, actor_user_id, club_id, type, category,
    entity_type, entity_id, title, body, target_url, metadata
  ) VALUES (
    v_req.creator_user_id, v_uid, v_req.club_id, 'system', 'social',
    'court_sos_request', v_req.id,
    '🆘 Có người xin vào slot thiếu chân!',
    v_display_name || ' vừa đăng ký slot tại ' || v_req.venue_name,
    '/explore?tab=sos',
    jsonb_build_object('sos_request_id', v_req.id, 'response_id', v_resp.id)
  );

  RETURN jsonb_build_object(
    'response', to_jsonb(v_resp),
    'notify_user_id', v_req.creator_user_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.review_court_sos_response(
  p_response_id UUID,
  p_decision TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_resp public.court_sos_responses;
  v_req public.court_sos_requests;
  v_dm_thread_id UUID := NULL;
  v_new_filled INTEGER;
  v_new_status TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_decision NOT IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'INVALID_DECISION' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_resp FROM public.court_sos_responses WHERE id = p_response_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESPONSE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_req FROM public.court_sos_requests WHERE id = v_resp.request_id FOR UPDATE;
  IF v_req.creator_user_id <> v_uid AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF p_decision = 'accepted' AND v_resp.status <> 'accepted' THEN
    IF v_req.status <> 'open' OR v_req.expires_at <= now() THEN
      RAISE EXCEPTION 'SOS_EXPIRED_OR_CLOSED' USING ERRCODE = 'P0001';
    END IF;
    v_dm_thread_id := public._ensure_active_dm_thread(
      v_uid,
      v_resp.responder_user_id,
      'Đã chốt slot SOS tại ' || v_req.venue_name
    );
    v_new_filled := v_req.filled_slots + 1;
    v_new_status := CASE WHEN v_new_filled >= v_req.needed_slots THEN 'filled' ELSE 'open' END;

    UPDATE public.court_sos_requests
    SET filled_slots = v_new_filled, status = v_new_status, updated_at = now()
    WHERE id = v_req.id;

    UPDATE public.court_sos_responses
    SET status = 'accepted', dm_thread_id = v_dm_thread_id, updated_at = now()
    WHERE id = v_resp.id
    RETURNING * INTO v_resp;

    INSERT INTO public.user_notifications (
      recipient_user_id, actor_user_id, club_id, type, category,
      entity_type, entity_id, title, body, target_url, metadata
    ) VALUES (
      v_resp.responder_user_id, v_uid, v_req.club_id, 'system', 'social',
      'court_sos_request', v_req.id,
      '✅ Đã nhận slot thiếu chân!',
      'Chủ sân đã duyệt slot tại ' || v_req.venue_name || '. Nhấn để nhắn tin hẹn sân.',
      COALESCE('/messages?thread=' || v_dm_thread_id::text, '/explore?tab=sos'),
      jsonb_build_object('sos_request_id', v_req.id, 'dm_thread_id', v_dm_thread_id)
    );
  ELSIF p_decision = 'declined' THEN
    UPDATE public.court_sos_responses
    SET status = 'declined', updated_at = now()
    WHERE id = v_resp.id
    RETURNING * INTO v_resp;
  END IF;

  RETURN jsonb_build_object(
    'response', to_jsonb(v_resp),
    'dm_thread_id', v_dm_thread_id,
    'notify_user_id', v_resp.responder_user_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_court_sos_request(p_request_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_req public.court_sos_requests;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_req FROM public.court_sos_requests WHERE id = p_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SOS_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.creator_user_id <> v_uid AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  UPDATE public.court_sos_requests
  SET status = 'cancelled', updated_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_req;

  RETURN to_jsonb(v_req);
END;
$$;

-- 5. Tournament Partner Finder RPCs
CREATE OR REPLACE FUNCTION public.upsert_tournament_partner_listing(
  p_tournament_id UUID,
  p_category_id UUID,
  p_note TEXT DEFAULT NULL,
  p_preferred_partner_gender TEXT DEFAULT 'any',
  p_status TEXT DEFAULT 'open'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_cat RECORD;
  v_pairing_mode TEXT;
  v_team_formation TEXT;
  v_display_name TEXT;
  v_gender TEXT;
  v_player_id UUID;
  v_pvna_rating NUMERIC;
  v_tier_code TEXT;
  v_tier_name TEXT;
  v_row public.tournament_partner_listings;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT id, tournament_id, type::text AS type_text, format::text AS format_text, draw_rules
  INTO v_cat
  FROM public.categories
  WHERE id = p_category_id AND tournament_id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_pairing_mode := lower(COALESCE(v_cat.draw_rules->>'pairing_mode', ''));
  v_team_formation := lower(COALESCE(v_cat.draw_rules->>'team_formation_mode', ''));

  IF v_cat.type_text NOT IN ('mens_doubles', 'womens_doubles', 'mixed_doubles')
     OR v_cat.format_text = 'random_partner_8'
     OR v_pairing_mode LIKE 'random_partner%'
     OR v_team_formation LIKE 'random_partner%' THEN
    RAISE EXCEPTION 'CATEGORY_NOT_ELIGIBLE_FOR_PARTNER_FINDER' USING ERRCODE = '22023';
  END IF;

  SELECT
    COALESCE(NULLIF(trim(display_name), ''), NULLIF(trim(name), ''), 'VĐV PickGo'),
    gender::text
  INTO v_display_name, v_gender
  FROM public.profiles
  WHERE id = v_uid;

  SELECT pl.id, COALESCE(pl.pvna_doubles_rating, pl.pvna_rating)
  INTO v_player_id, v_pvna_rating
  FROM public.players pl
  WHERE pl.profile_id = v_uid
  ORDER BY pl.pvna_verified_at DESC NULLS LAST, pl.updated_at DESC NULLS LAST
  LIMIT 1;

  SELECT sb.tier_code, sb.tier_name
  INTO v_tier_code, v_tier_name
  FROM public.player_skill_badges sb
  WHERE sb.profile_id = v_uid OR (v_player_id IS NOT NULL AND sb.player_id = v_player_id)
  ORDER BY sb.tier_order DESC NULLS LAST, sb.updated_at DESC NULLS LAST
  LIMIT 1;

  INSERT INTO public.tournament_partner_listings (
    tournament_id, category_id, user_id, player_id, display_name, gender,
    skill_tier_code, skill_tier_name, pvna_rating, note, preferred_partner_gender, status
  ) VALUES (
    p_tournament_id, p_category_id, v_uid, v_player_id, COALESCE(v_display_name, 'VĐV PickGo'),
    CASE WHEN v_gender IN ('male', 'female', 'other') THEN v_gender ELSE NULL END,
    v_tier_code, v_tier_name, v_pvna_rating,
    NULLIF(left(trim(COALESCE(p_note, '')), 300), ''),
    CASE WHEN p_preferred_partner_gender IN ('male', 'female', 'any') THEN p_preferred_partner_gender ELSE 'any' END,
    CASE WHEN p_status IN ('open', 'closed') THEN p_status ELSE 'open' END
  )
  ON CONFLICT (category_id, user_id) DO UPDATE
    SET player_id = COALESCE(EXCLUDED.player_id, tournament_partner_listings.player_id),
        display_name = EXCLUDED.display_name,
        gender = EXCLUDED.gender,
        skill_tier_code = COALESCE(EXCLUDED.skill_tier_code, tournament_partner_listings.skill_tier_code),
        skill_tier_name = COALESCE(EXCLUDED.skill_tier_name, tournament_partner_listings.skill_tier_name),
        pvna_rating = COALESCE(EXCLUDED.pvna_rating, tournament_partner_listings.pvna_rating),
        note = EXCLUDED.note,
        preferred_partner_gender = EXCLUDED.preferred_partner_gender,
        status = EXCLUDED.status,
        updated_at = now()
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.list_tournament_partner_listings(
  p_tournament_id UUID,
  p_category_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_listings JSONB;
  v_my_listing JSONB := NULL;
  v_my_invites JSONB := '[]'::jsonb;
  v_my_rating NUMERIC := NULL;
BEGIN
  IF v_uid IS NOT NULL THEN
    SELECT COALESCE(pl.pvna_doubles_rating, pl.pvna_rating)
    INTO v_my_rating
    FROM public.players pl
    WHERE pl.profile_id = v_uid
    ORDER BY pl.pvna_verified_at DESC NULLS LAST, pl.updated_at DESC NULLS LAST
    LIMIT 1;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'tournament_id', l.tournament_id,
      'category_id', l.category_id,
      'is_mine', (v_uid IS NOT NULL AND l.user_id = v_uid),
      'player_id', l.player_id,
      'display_name', COALESCE(NULLIF(trim(pr.display_name), ''), l.display_name),
      'avatar_url', pr.avatar_url,
      'gender', l.gender,
      'skill_tier_code', l.skill_tier_code,
      'skill_tier_name', l.skill_tier_name,
      'pvna_rating', l.pvna_rating,
      'note', l.note,
      'preferred_partner_gender', l.preferred_partner_gender,
      'status', l.status,
      'created_at', l.created_at,
      'matches_played', COALESCE(cs.matches_played, 0),
      'win_rate', COALESCE(cs.win_rate, 0),
      'tournaments_played', COALESCE(cs.tournaments_played, 0),
      'my_invite_status', CASE WHEN v_uid IS NOT NULL THEN (
        SELECT inv.status FROM public.tournament_partner_invites inv
        WHERE inv.listing_id = l.id AND inv.sender_user_id = v_uid
        LIMIT 1
      ) ELSE NULL END
    ) ORDER BY l.created_at DESC
  ), '[]'::jsonb)
  INTO v_listings
  FROM public.tournament_partner_listings l
  LEFT JOIN public.profiles pr ON pr.id = l.user_id
  LEFT JOIN public.v_player_career_stats cs ON cs.player_id = l.player_id
  WHERE l.tournament_id = p_tournament_id
    AND l.category_id = p_category_id
    AND l.status = 'open';

  IF v_uid IS NOT NULL THEN
    SELECT to_jsonb(l)
    INTO v_my_listing
    FROM public.tournament_partner_listings l
    WHERE l.category_id = p_category_id AND l.user_id = v_uid
    LIMIT 1;

    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', inv.id,
        'listing_id', inv.listing_id,
        'direction', CASE WHEN inv.receiver_user_id = v_uid THEN 'incoming' ELSE 'outgoing' END,
        'peer_display_name', COALESCE(NULLIF(trim(pp.display_name), ''), NULLIF(trim(pp.name), ''), 'VĐV PickGo'),
        'peer_avatar_url', pp.avatar_url,
        'peer_player_id', (SELECT pl.id FROM public.players pl WHERE pl.profile_id = pp.id ORDER BY pl.updated_at DESC NULLS LAST LIMIT 1),
        'message', inv.message,
        'status', inv.status,
        'dm_thread_id', inv.dm_thread_id,
        'created_at', inv.created_at
      ) ORDER BY inv.created_at DESC
    ), '[]'::jsonb)
    INTO v_my_invites
    FROM public.tournament_partner_invites inv
    LEFT JOIN public.profiles pp
      ON pp.id = CASE WHEN inv.receiver_user_id = v_uid THEN inv.sender_user_id ELSE inv.receiver_user_id END
    WHERE inv.category_id = p_category_id
      AND (inv.receiver_user_id = v_uid OR inv.sender_user_id = v_uid);
  END IF;

  RETURN jsonb_build_object(
    'my_pvna_rating', v_my_rating,
    'listings', v_listings,
    'my_listing', v_my_listing,
    'my_invites', v_my_invites
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.send_tournament_partner_invite(
  p_listing_id UUID,
  p_message TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_listing public.tournament_partner_listings;
  v_sender_name TEXT;
  v_tour_name TEXT;
  v_tour_slug TEXT;
  v_inv public.tournament_partner_invites;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_listing FROM public.tournament_partner_listings WHERE id = p_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LISTING_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_listing.user_id = v_uid THEN
    RAISE EXCEPTION 'CANNOT_INVITE_SELF' USING ERRCODE = '22023';
  END IF;
  IF v_listing.status <> 'open' THEN
    RAISE EXCEPTION 'LISTING_NOT_OPEN' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(NULLIF(trim(display_name), ''), NULLIF(trim(name), ''), 'VĐV PickGo')
  INTO v_sender_name FROM public.profiles WHERE id = v_uid;

  SELECT name, slug INTO v_tour_name, v_tour_slug FROM public.tournaments WHERE id = v_listing.tournament_id;

  INSERT INTO public.tournament_partner_invites (
    listing_id, tournament_id, category_id, sender_user_id, receiver_user_id, message, status
  ) VALUES (
    v_listing.id, v_listing.tournament_id, v_listing.category_id, v_uid, v_listing.user_id,
    NULLIF(left(trim(COALESCE(p_message, '')), 300), ''),
    'pending'
  )
  ON CONFLICT (listing_id, sender_user_id) DO UPDATE
    SET message = COALESCE(EXCLUDED.message, tournament_partner_invites.message),
        status = CASE WHEN tournament_partner_invites.status = 'accepted' THEN 'accepted' ELSE 'pending' END,
        updated_at = now()
  RETURNING * INTO v_inv;

  INSERT INTO public.user_notifications (
    recipient_user_id, actor_user_id, type, category,
    entity_type, entity_id, title, body, target_url, metadata
  ) VALUES (
    v_listing.user_id, v_uid, 'tournament_invite', 'tournament',
    'tournament_partner_invite', v_inv.id,
    '🤝 Lời mời ghép cặp đánh giải!',
    v_sender_name || ' muốn ghép đôi cùng bạn tại ' || COALESCE(v_tour_name, 'giải đấu'),
    COALESCE('/register/' || v_tour_slug, '/tournaments'),
    jsonb_build_object('tournament_id', v_listing.tournament_id, 'category_id', v_listing.category_id, 'invite_id', v_inv.id)
  );

  RETURN jsonb_build_object(
    'invite', to_jsonb(v_inv),
    'notify_user_id', v_listing.user_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_tournament_partner_invite(
  p_invite_id UUID,
  p_decision TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_inv public.tournament_partner_invites;
  v_dm_thread_id UUID := NULL;
  v_tour_slug TEXT;
  v_tour_name TEXT;
  v_sender_name TEXT;
  v_sender_player_id UUID;
  v_receiver_name TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_decision NOT IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'INVALID_DECISION' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_inv FROM public.tournament_partner_invites WHERE id = p_invite_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_inv.receiver_user_id <> v_uid AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT name, slug INTO v_tour_name, v_tour_slug FROM public.tournaments WHERE id = v_inv.tournament_id;
  SELECT COALESCE(NULLIF(trim(display_name), ''), NULLIF(trim(name), ''), 'VĐV PickGo')
  INTO v_sender_name FROM public.profiles WHERE id = v_inv.sender_user_id;
  SELECT COALESCE(NULLIF(trim(display_name), ''), NULLIF(trim(name), ''), 'VĐV PickGo')
  INTO v_receiver_name FROM public.profiles WHERE id = v_inv.receiver_user_id;
  SELECT id INTO v_sender_player_id FROM public.players WHERE profile_id = v_inv.sender_user_id ORDER BY updated_at DESC NULLS LAST LIMIT 1;

  IF p_decision = 'accepted' THEN
    v_dm_thread_id := public._ensure_active_dm_thread(
      v_uid,
      v_inv.sender_user_id,
      'Đã ghép cặp đánh giải ' || COALESCE(v_tour_name, '')
    );

    UPDATE public.tournament_partner_invites
    SET status = 'accepted', dm_thread_id = v_dm_thread_id, updated_at = now()
    WHERE id = v_inv.id
    RETURNING * INTO v_inv;

    UPDATE public.tournament_partner_listings
    SET status = 'paired', paired_with_user_id = v_inv.sender_user_id, updated_at = now()
    WHERE id = v_inv.listing_id;

    INSERT INTO public.user_notifications (
      recipient_user_id, actor_user_id, type, category,
      entity_type, entity_id, title, body, target_url, metadata
    ) VALUES (
      v_inv.sender_user_id, v_uid, 'tournament_invite', 'tournament',
      'tournament_partner_invite', v_inv.id,
      '🎉 Đã đồng ý ghép cặp!',
      v_receiver_name || ' đã đồng ý đánh cặp tại ' || COALESCE(v_tour_name, 'giải đấu') || '. Điền phiếu đăng ký ngay!',
      COALESCE('/register/' || v_tour_slug || '?partnerName=' || replace(v_receiver_name, ' ', '+'), '/tournaments'),
      jsonb_build_object('tournament_id', v_inv.tournament_id, 'category_id', v_inv.category_id, 'dm_thread_id', v_dm_thread_id)
    );
  ELSE
    UPDATE public.tournament_partner_invites
    SET status = 'declined', updated_at = now()
    WHERE id = v_inv.id
    RETURNING * INTO v_inv;
  END IF;

  RETURN jsonb_build_object(
    'invite', to_jsonb(v_inv),
    'dm_thread_id', v_dm_thread_id,
    'peer_display_name', v_sender_name,
    'peer_player_id', v_sender_player_id,
    'notify_user_id', v_inv.sender_user_id
  );
END;
$$;

-- 6. Grants
REVOKE ALL ON FUNCTION public.create_court_sos_request(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DATE, TIME, TIME, SMALLINT, SMALLINT, SMALLINT, INTEGER, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_court_sos_request(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DATE, TIME, TIME, SMALLINT, SMALLINT, SMALLINT, INTEGER, TEXT, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.list_nearby_court_sos(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, SMALLINT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_nearby_court_sos(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, SMALLINT, INTEGER) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.respond_to_court_sos(UUID, TEXT, SMALLINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_to_court_sos(UUID, TEXT, SMALLINT) TO authenticated;

REVOKE ALL ON FUNCTION public.review_court_sos_response(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_court_sos_response(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.cancel_court_sos_request(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_court_sos_request(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.upsert_tournament_partner_listing(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_tournament_partner_listing(UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.list_tournament_partner_listings(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_tournament_partner_listings(UUID, UUID) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.send_tournament_partner_invite(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_tournament_partner_invite(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.respond_tournament_partner_invite(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_tournament_partner_invite(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
