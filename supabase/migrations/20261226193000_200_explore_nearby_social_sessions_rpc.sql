-- Migration 200: Explore Nearby Open Social Play Sessions Marketplace (/explore)
-- Additive-Only, Zero PII, strictly gated to active Club Pro (venue_court_management = true).

CREATE INDEX IF NOT EXISTS idx_social_sessions_public_explore
  ON public.social_sessions (session_date, status, start_time)
  WHERE allow_public_dropin = true;

CREATE OR REPLACE FUNCTION public.get_nearby_open_social_sessions(
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_radius_km INTEGER DEFAULT 20,
  p_province TEXT DEFAULT NULL,
  p_day_filter TEXT DEFAULT 'all',
  p_time_slot TEXT DEFAULT 'all',
  p_skill_tier INTEGER DEFAULT NULL,
  p_only_available BOOLEAN DEFAULT true,
  p_limit INTEGER DEFAULT 30,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_radius INTEGER := LEAST(50, GREATEST(1, COALESCE(p_radius_km, 20)));
  v_limit INTEGER := LEAST(60, GREATEST(1, COALESCE(p_limit, 30)));
  v_offset INTEGER := GREATEST(0, COALESCE(p_offset, 0));
  v_province_norm TEXT := NULLIF(lower(trim(COALESCE(p_province, ''))), '');
  v_has_gps BOOLEAN := (p_lat IS NOT NULL AND p_lng IS NOT NULL);
  v_items JSONB := '[]'::jsonb;
BEGIN
  WITH base AS (
    SELECT
      s.id AS session_id,
      s.public_slug,
      s.title,
      s.session_date,
      s.start_time,
      s.end_time,
      s.max_players,
      s.member_fee,
      s.guest_fee,
      s.matching_mode,
      s.division_mode,
      s.rating_system,
      s.active_court_ids,
      s.status,
      c.id AS club_id,
      c.name AS club_name,
      c.slug AS club_slug,
      c.logo_url AS club_avatar_url,
      COALESCE(NULLIF(trim(c.home_venue_name), ''), NULLIF(trim(v.name), ''), c.name) AS venue_name,
      COALESCE(NULLIF(trim(v.address), ''), NULLIF(trim(c.location_label), ''), NULLIF(trim(c.region_district), '')) AS venue_address,
      COALESCE(NULLIF(trim(c.region_city), ''), NULLIF(trim(v.city), ''), NULLIF(trim(c.region), '')) AS province,
      COALESCE(c.lat, v.lat) AS target_lat,
      COALESCE(c.lng, v.lng) AS target_lng,
      (
        SELECT COUNT(*)::INT
        FROM public.social_session_entries e
        WHERE e.session_id = s.id
          AND e.checkin_status NOT IN ('cancelled', 'no_show', 'left')
      ) AS registered_count,
      (
        SELECT jsonb_build_object(
          'courts_count', COUNT(*)::INT,
          'min_tier', MIN(cc.min_skill_tier),
          'max_tier', MAX(cc.max_skill_tier),
          'min_rating', MIN(cc.min_rating),
          'max_rating', MAX(cc.max_rating)
        )
        FROM public.club_courts cc
        WHERE cc.club_id = s.club_id
          AND cc.is_active = true
          AND (
            cardinality(COALESCE(s.active_court_ids, ARRAY[]::UUID[])) = 0
            OR cc.id = ANY(s.active_court_ids)
          )
      ) AS courts_summary
    FROM public.social_sessions s
    JOIN public.clubs c ON c.id = s.club_id
    LEFT JOIN public.pickleball_venues v ON v.id = c.home_venue_id
    WHERE s.allow_public_dropin = true
      AND s.status IN ('open', 'in_progress')
      AND s.session_date >= v_today
      AND c.deleted_at IS NULL
      AND COALESCE(c.status, 'active') <> 'archived'
      AND public.has_club_feature(s.club_id, 'venue_court_management') = true
      AND (
        p_day_filter IS NULL OR p_day_filter = 'all'
        OR (p_day_filter = 'today' AND s.session_date = v_today)
        OR (p_day_filter = 'tomorrow' AND s.session_date = v_today + 1)
        OR (p_day_filter = 'week' AND s.session_date <= v_today + 7)
      )
      AND (
        p_time_slot IS NULL OR p_time_slot = 'all'
        OR (p_time_slot = 'morning' AND s.start_time < TIME '11:00:00')
        OR (p_time_slot = 'afternoon' AND s.start_time >= TIME '11:00:00' AND s.start_time < TIME '17:00:00')
        OR (p_time_slot = 'evening' AND s.start_time >= TIME '17:00:00')
      )
  ),
  with_dist AS (
    SELECT
      b.*,
      GREATEST(0, b.max_players - b.registered_count)::INT AS spots_left,
      CASE
        WHEN v_has_gps AND b.target_lat IS NOT NULL AND b.target_lng IS NOT NULL THEN
          round(
            (6371.0 * 2.0 * asin(
              sqrt(
                LEAST(1.0, GREATEST(0.0,
                  power(sin(radians((b.target_lat - p_lat) / 2.0)), 2) +
                  cos(radians(p_lat)) * cos(radians(b.target_lat)) *
                  power(sin(radians((b.target_lng - p_lng) / 2.0)), 2)
                ))
              )
            ))::numeric,
            1
          )::DOUBLE PRECISION
        ELSE NULL
      END AS distance_km
    FROM base b
  ),
  filtered AS (
    SELECT *
    FROM with_dist wd
    WHERE (NOT COALESCE(p_only_available, true) OR wd.spots_left > 0)
      AND (
        v_province_norm IS NULL
        OR lower(COALESCE(wd.province, '')) LIKE '%' || v_province_norm || '%'
        OR lower(COALESCE(wd.venue_address, '')) LIKE '%' || v_province_norm || '%'
      )
      AND (
        NOT v_has_gps
        OR wd.distance_km IS NULL
        OR wd.distance_km <= v_radius
      )
      AND (
        p_skill_tier IS NULL
        OR (
          p_skill_tier >= COALESCE((wd.courts_summary->>'min_tier')::INT, 1)
          AND p_skill_tier <= COALESCE((wd.courts_summary->>'max_tier')::INT, 4)
        )
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY session_date ASC, start_time ASC, distance_km ASC NULLS LAST, club_name ASC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'session_id', p.session_id,
        'public_slug', p.public_slug,
        'title', p.title,
        'session_date', p.session_date,
        'start_time', to_char(p.start_time, 'HH24:MI'),
        'end_time', to_char(p.end_time, 'HH24:MI'),
        'max_players', p.max_players,
        'registered_count', p.registered_count,
        'spots_left', p.spots_left,
        'member_fee', p.member_fee,
        'guest_fee', p.guest_fee,
        'matching_mode', p.matching_mode,
        'division_mode', p.division_mode,
        'rating_system', p.rating_system,
        'status', p.status,
        'club_id', p.club_id,
        'club_name', p.club_name,
        'club_slug', p.club_slug,
        'club_avatar_url', p.club_avatar_url,
        'venue_name', p.venue_name,
        'venue_address', p.venue_address,
        'province', p.province,
        'distance_km', p.distance_km,
        'courts_summary', COALESCE(p.courts_summary, jsonb_build_object('courts_count', 0, 'min_tier', 1, 'max_tier', 4))
      )
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM paged p;

  RETURN jsonb_build_object(
    'today', v_today,
    'radius_km', v_radius,
    'has_gps', v_has_gps,
    'sessions', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_nearby_open_social_sessions(DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, TEXT, TEXT, TEXT, INTEGER, BOOLEAN, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_nearby_open_social_sessions(DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, TEXT, TEXT, TEXT, INTEGER, BOOLEAN, INTEGER, INTEGER) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
