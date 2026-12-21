-- ============================================================================
-- Migration 174: Club Google Maps Home Court Location Pinning
-- 100% additive-only. Adds home_maps_url & home_venue_name to public.clubs,
-- allows location_source = 'google_maps', upgrades update_club_location RPC
-- with strict RBAC + UUID audit_logs, and returns home_venue_name /
-- home_maps_url from list_nearby_recruiting_clubs & admin_list_clubs.
-- ============================================================================

-- 1. Extend public.clubs
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS home_maps_url TEXT,
  ADD COLUMN IF NOT EXISTS home_venue_name TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clubs_location_source_check'
      AND conrelid = 'public.clubs'::regclass
  ) THEN
    ALTER TABLE public.clubs DROP CONSTRAINT clubs_location_source_check;
  END IF;

  ALTER TABLE public.clubs
    ADD CONSTRAINT clubs_location_source_check
    CHECK (location_source IN ('gps', 'google_maps', 'venue', 'region_centroid', 'manual'));
END $$;

-- 2. Upgrade update_club_location RPC (hard RBAC + UUID audit_logs)
DROP FUNCTION IF EXISTS public.update_club_location(UUID, TEXT, TEXT, TEXT, UUID, DOUBLE PRECISION, DOUBLE PRECISION, TEXT);

CREATE OR REPLACE FUNCTION public.update_club_location(
  p_club_id UUID,
  p_region_city TEXT DEFAULT NULL,
  p_region_district TEXT DEFAULT NULL,
  p_location_label TEXT DEFAULT NULL,
  p_home_venue_id UUID DEFAULT NULL,
  p_home_venue_name TEXT DEFAULT NULL,
  p_home_maps_url TEXT DEFAULT NULL,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_location_source TEXT DEFAULT 'google_maps'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_allowed BOOLEAN := false;
  v_city TEXT := public.normalize_vn_city_name(p_region_city);
  v_district TEXT := NULLIF(trim(COALESCE(p_region_district, '')), '');
  v_label TEXT := NULLIF(trim(COALESCE(p_location_label, '')), '');
  v_venue_name TEXT := NULLIF(trim(COALESCE(p_home_venue_name, '')), '');
  v_maps_url TEXT := NULLIF(trim(COALESCE(p_home_maps_url, '')), '');
  v_lat DOUBLE PRECISION := p_lat;
  v_lng DOUBLE PRECISION := p_lng;
  v_source TEXT := lower(trim(COALESCE(p_location_source, 'google_maps')));
  v_venue public.pickleball_venues%ROWTYPE;
  v_old_club public.clubs%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  v_is_allowed := public.is_platform_admin() OR EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.user_id = v_uid
      AND cm.status = 'active'
      AND cm.role::text IN ('owner', 'admin')
  );

  IF NOT v_is_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_old_club
  FROM public.clubs
  WHERE id = p_club_id;

  IF v_old_club.id IS NULL THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  IF p_home_venue_id IS NOT NULL THEN
    SELECT * INTO v_venue
    FROM public.pickleball_venues
    WHERE id = p_home_venue_id;

    IF v_venue.id IS NOT NULL THEN
      IF v_city IS NULL THEN
        v_city := public.normalize_vn_city_name(v_venue.city);
      END IF;
      IF v_district IS NULL THEN
        v_district := NULLIF(trim(COALESCE(v_venue.district, '')), '');
      END IF;
      IF v_lat IS NULL THEN
        v_lat := v_venue.lat;
      END IF;
      IF v_lng IS NULL THEN
        v_lng := v_venue.lng;
      END IF;
      IF v_venue_name IS NULL THEN
        v_venue_name := NULLIF(trim(COALESCE(v_venue.name, '')), '');
      END IF;
      IF v_source = 'manual' THEN
        v_source := 'venue';
      END IF;
    END IF;
  END IF;

  IF v_lat IS NOT NULL AND (v_lat < -90 OR v_lat > 90) THEN
    RAISE EXCEPTION 'INVALID_LATITUDE';
  END IF;
  IF v_lng IS NOT NULL AND (v_lng < -180 OR v_lng > 180) THEN
    RAISE EXCEPTION 'INVALID_LONGITUDE';
  END IF;

  IF v_maps_url IS NOT NULL AND v_maps_url !~* '^https://' THEN
    RAISE EXCEPTION 'INVALID_MAPS_URL';
  END IF;

  IF v_maps_url IS NULL AND v_lat IS NOT NULL AND v_lng IS NOT NULL THEN
    v_maps_url := 'https://www.google.com/maps/search/?api=1&query=' || ROUND(v_lat::numeric, 6)::text || ',' || ROUND(v_lng::numeric, 6)::text;
  END IF;

  IF v_source NOT IN ('gps', 'google_maps', 'venue', 'region_centroid', 'manual') THEN
    v_source := 'manual';
  END IF;

  IF v_label IS NULL THEN
    IF v_venue_name IS NOT NULL AND v_district IS NOT NULL AND v_city IS NOT NULL THEN
      v_label := v_venue_name || ' • ' || v_district || ', ' || v_city;
    ELSIF v_venue_name IS NOT NULL AND v_city IS NOT NULL THEN
      v_label := v_venue_name || ' • ' || v_city;
    ELSIF v_district IS NOT NULL AND v_city IS NOT NULL THEN
      v_label := v_district || ', ' || v_city;
    ELSE
      v_label := COALESCE(v_venue_name, v_city);
    END IF;
  END IF;

  UPDATE public.clubs
  SET
    region_city = v_city,
    region_district = v_district,
    location_label = COALESCE(v_label, location_label),
    home_venue_id = p_home_venue_id,
    home_venue_name = v_venue_name,
    home_maps_url = v_maps_url,
    lat = v_lat,
    lng = v_lng,
    location_source = v_source,
    updated_at = now()
  WHERE id = p_club_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    'club_location_updated',
    'club',
    p_club_id,
    jsonb_build_object(
      'old_lat', v_old_club.lat,
      'old_lng', v_old_club.lng,
      'old_home_maps_url', v_old_club.home_maps_url,
      'old_home_venue_name', v_old_club.home_venue_name,
      'new_lat', v_lat,
      'new_lng', v_lng,
      'new_home_maps_url', v_maps_url,
      'new_home_venue_name', v_venue_name,
      'region_city', v_city,
      'region_district', v_district,
      'location_label', v_label,
      'home_venue_id', p_home_venue_id,
      'location_source', v_source
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'club_id', p_club_id,
    'region_city', v_city,
    'region_district', v_district,
    'location_label', v_label,
    'home_venue_id', p_home_venue_id,
    'home_venue_name', v_venue_name,
    'home_maps_url', v_maps_url,
    'lat', v_lat,
    'lng', v_lng,
    'location_source', v_source,
    'has_geo_pin', (v_lat IS NOT NULL AND v_lng IS NOT NULL)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_club_location(UUID, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_club_location(UUID, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT) TO authenticated;

-- 3. Update list_nearby_recruiting_clubs to return home_venue_name & home_maps_url
CREATE OR REPLACE FUNCTION public.list_nearby_recruiting_clubs(
  p_search TEXT DEFAULT NULL,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_city TEXT DEFAULT NULL,
  p_district TEXT DEFAULT NULL,
  p_radius_km INTEGER DEFAULT 20,
  p_scope TEXT DEFAULT 'nearby'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_active_club_count INTEGER := 0;
  v_is_admin BOOLEAN := false;
  v_is_new_user BOOLEAN := true;
  v_pref public.user_location_preferences%ROWTYPE;
  v_has_pref BOOLEAN := false;
  v_lat DOUBLE PRECISION := p_lat;
  v_lng DOUBLE PRECISION := p_lng;
  v_city TEXT := public.normalize_vn_city_name(p_city);
  v_district TEXT := NULLIF(trim(COALESCE(p_district, '')), '');
  v_search TEXT := NULLIF(trim(COALESCE(p_search, '')), '');
  v_effective_mode TEXT := 'none';
  v_effective_scope TEXT := 'nearby';
  v_effective_radius INTEGER := 20;
  v_admin_bypass BOOLEAN := false;
  v_clubs JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT COUNT(*)::int
  INTO v_active_club_count
  FROM public.club_members cm
  WHERE cm.user_id = v_uid
    AND cm.status = 'active';

  v_is_admin := public.is_platform_admin();
  v_admin_bypass := public.is_platform_admin_club_bypass();
  v_is_new_user := (v_active_club_count = 0 AND NOT v_is_admin);

  SELECT * INTO v_pref
  FROM public.user_location_preferences
  WHERE user_id = v_uid;
  v_has_pref := FOUND;

  IF (v_lat IS NULL OR v_lng IS NULL) AND v_city IS NULL AND v_has_pref THEN
    IF v_pref.location_mode = 'gps' AND v_pref.lat IS NOT NULL AND v_pref.lng IS NOT NULL THEN
      v_lat := v_pref.lat;
      v_lng := v_pref.lng;
      v_city := public.normalize_vn_city_name(v_pref.home_city);
      v_district := NULLIF(trim(COALESCE(v_pref.home_district, '')), '');
    ELSIF v_pref.home_city IS NOT NULL THEN
      v_lat := NULL;
      v_lng := NULL;
      v_city := public.normalize_vn_city_name(v_pref.home_city);
      v_district := NULLIF(trim(COALESCE(v_pref.home_district, '')), '');
    END IF;
  ELSIF (v_lat IS NULL OR v_lng IS NULL) AND v_city IS NOT NULL THEN
    v_lat := NULL;
    v_lng := NULL;
  END IF;

  IF v_is_new_user THEN
    v_effective_scope := 'nearby';
    v_effective_radius := LEAST(
      GREATEST(
        COALESCE(
          p_radius_km,
          CASE WHEN v_has_pref THEN v_pref.preferred_radius_km ELSE NULL END,
          20
        ),
        5
      ),
      30
    );

    IF (v_lat IS NULL OR v_lng IS NULL) AND v_city IS NULL THEN
      RETURN jsonb_build_object(
        'is_new_user', true,
        'location_required', true,
        'effective_mode', 'none',
        'effective_scope', 'nearby',
        'effective_radius_km', v_effective_radius,
        'effective_city', NULL,
        'effective_district', NULL,
        'clubs', '[]'::jsonb
      );
    END IF;

    IF v_lat IS NOT NULL AND v_lng IS NOT NULL THEN
      v_effective_mode := 'gps';
    ELSE
      v_effective_mode := 'region';
    END IF;
  ELSE
    v_effective_scope := CASE
      WHEN lower(trim(COALESCE(p_scope, 'nearby'))) = 'all' THEN 'all'
      ELSE 'nearby'
    END;
    v_effective_radius := LEAST(
      GREATEST(
        COALESCE(
          p_radius_km,
          CASE WHEN v_has_pref THEN v_pref.preferred_radius_km ELSE NULL END,
          20
        ),
        5
      ),
      50
    );

    IF v_effective_scope = 'all' THEN
      v_effective_mode := 'all';
    ELSIF v_lat IS NOT NULL AND v_lng IS NOT NULL THEN
      v_effective_mode := 'gps';
    ELSIF v_city IS NOT NULL THEN
      v_effective_mode := 'region';
    ELSE
      v_effective_mode := 'all';
    END IF;
  END IF;

  WITH club_candidates AS (
    SELECT
      c.id,
      c.slug,
      c.name,
      c.logo_url,
      c.description,
      c.location_label,
      public.normalize_vn_city_name(c.region_city) AS region_city,
      c.region_district,
      c.home_venue_name,
      COALESCE(
        NULLIF(trim(c.home_maps_url), ''),
        CASE
          WHEN c.lat IS NOT NULL AND c.lng IS NOT NULL
            THEN 'https://www.google.com/maps/search/?api=1&query=' || ROUND(c.lat::numeric, 6)::text || ',' || ROUND(c.lng::numeric, 6)::text
          ELSE NULL
        END
      ) AS home_maps_url,
      c.recruiting_note,
      c.require_member_approval,
      c.created_at,
      (
        SELECT COUNT(*)::bigint
        FROM public.club_members cm_cnt
        WHERE cm_cnt.club_id = c.id
          AND cm_cnt.status = 'active'
      ) AS member_count,
      cm_me.status AS my_status,
      cm_me.role::text AS my_role,
      CASE
        WHEN v_lat IS NOT NULL AND v_lng IS NOT NULL AND c.lat IS NOT NULL AND c.lng IS NOT NULL
          THEN ROUND(public.haversine_distance_km(v_lat, v_lng, c.lat, c.lng)::numeric, 1)::double precision
        ELSE NULL
      END AS distance_km,
      (c.lat IS NOT NULL AND c.lng IS NOT NULL) AS has_geo_pin,
      CASE
        WHEN v_district IS NOT NULL
          AND c.region_district IS NOT NULL
          AND lower(trim(c.region_district)) = lower(trim(v_district))
          THEN 0
        ELSE 1
      END AS district_rank
    FROM public.clubs c
    LEFT JOIN public.club_members cm_me
      ON cm_me.club_id = c.id
     AND cm_me.user_id = v_uid
    WHERE c.deleted_at IS NULL
      AND COALESCE(c.status, 'active') <> 'archived'
      AND (cm_me.status IS NULL OR cm_me.status <> 'blocked')
      AND EXISTS (
        SELECT 1
        FROM public.club_members cm_has
        WHERE cm_has.club_id = c.id
          AND cm_has.status = 'active'
      )
      AND (
        v_search IS NULL
        OR c.name ILIKE '%' || v_search || '%'
        OR COALESCE(c.location_label, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.home_venue_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.region_city, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.region_district, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.recruiting_note, '') ILIKE '%' || v_search || '%'
      )
      AND (
        CASE
          WHEN v_is_new_user THEN
            c.is_recruiting = true
            AND (
              (
                v_effective_mode = 'gps'
                AND c.lat IS NOT NULL
                AND c.lng IS NOT NULL
                AND public.haversine_distance_km(v_lat, v_lng, c.lat, c.lng) <= v_effective_radius
              )
              OR (
                v_effective_mode = 'region'
                AND lower(trim(COALESCE(public.normalize_vn_city_name(c.region_city), ''))) = lower(trim(v_city))
              )
            )
          ELSE
            (
              cm_me.status IN ('active', 'pending')
              OR (
                (c.is_recruiting = true OR v_admin_bypass)
                AND (
                  v_effective_mode = 'all'
                  OR (
                    v_effective_mode = 'gps'
                    AND c.lat IS NOT NULL
                    AND c.lng IS NOT NULL
                    AND public.haversine_distance_km(v_lat, v_lng, c.lat, c.lng) <= v_effective_radius
                  )
                  OR (
                    v_effective_mode = 'region'
                    AND lower(trim(COALESCE(public.normalize_vn_city_name(c.region_city), ''))) = lower(trim(v_city))
                  )
                )
              )
            )
        END
      )
    ORDER BY
      CASE WHEN cm_me.status = 'pending' THEN 0 ELSE 1 END,
      distance_km ASC NULLS LAST,
      district_rank ASC,
      member_count DESC,
      c.created_at DESC
    LIMIT 60
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', cc.id,
        'slug', cc.slug,
        'name', cc.name,
        'logo_url', cc.logo_url,
        'description', cc.description,
        'location_label', cc.location_label,
        'region_city', cc.region_city,
        'region_district', cc.region_district,
        'home_venue_name', cc.home_venue_name,
        'home_maps_url', cc.home_maps_url,
        'recruiting_note', cc.recruiting_note,
        'require_member_approval', cc.require_member_approval,
        'member_count', cc.member_count,
        'my_status', cc.my_status,
        'my_role', cc.my_role,
        'distance_km', cc.distance_km,
        'has_geo_pin', cc.has_geo_pin
      )
    ),
    '[]'::jsonb
  )
  INTO v_clubs
  FROM club_candidates cc;

  RETURN jsonb_build_object(
    'is_new_user', v_is_new_user,
    'location_required', false,
    'effective_mode', v_effective_mode,
    'effective_scope', v_effective_scope,
    'effective_radius_km', v_effective_radius,
    'effective_city', v_city,
    'effective_district', v_district,
    'clubs', v_clubs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.list_nearby_recruiting_clubs(TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nearby_recruiting_clubs(TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, INTEGER, TEXT) TO authenticated;

-- 4. Update admin_list_clubs to return home_venue_name & home_maps_url
CREATE OR REPLACE FUNCTION public.admin_list_clubs(
  p_search TEXT DEFAULT NULL,
  p_plan TEXT DEFAULT 'all',
  p_limit INTEGER DEFAULT 30,
  p_offset INTEGER DEFAULT 0,
  p_region_city TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_search         TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_plan           TEXT := COALESCE(NULLIF(TRIM(p_plan), ''), 'all');
  v_region_raw     TEXT := NULLIF(TRIM(COALESCE(p_region_city, '')), '');
  v_region_norm    TEXT := NULL;
  v_limit          INTEGER := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_offset         INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_total          INTEGER := 0;
  v_archived_count INTEGER := 0;
  v_items          JSONB;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF v_region_raw IS NOT NULL AND v_region_raw <> 'all' AND v_region_raw <> '__unlocated__' THEN
    v_region_norm := lower(trim(COALESCE(public.normalize_vn_city_name(v_region_raw), v_region_raw)));
  END IF;

  SELECT COUNT(*)::int
  INTO v_archived_count
  FROM public.clubs c
  WHERE c.deleted_at IS NOT NULL
     OR COALESCE(c.status, 'active') = 'archived';

  WITH club_rows AS (
    SELECT
      c.id,
      c.name,
      c.slug,
      c.logo_url,
      c.created_at,
      c.created_by,
      c.deleted_at,
      c.archived_at,
      COALESCE(c.status, 'active') AS club_status,
      c.location_label,
      public.normalize_vn_city_name(c.region_city) AS region_city,
      c.region_district,
      c.home_venue_id,
      c.home_venue_name,
      c.home_maps_url,
      c.lat,
      c.lng,
      c.location_source,
      (c.lat IS NOT NULL AND c.lng IS NOT NULL) AS has_geo_pin,
      COALESCE(NULLIF(TRIM(op.display_name), ''), NULLIF(TRIM(op.full_name), ''), NULLIF(TRIM(op.name), ''), 'Chủ CLB') AS owner_name,
      au.email AS owner_email,
      CASE
        WHEN cs.plan = 'club_pro' AND cs.status = 'active' THEN 'club_pro'
        ELSE 'free'
      END AS plan,
      COALESCE(cs.status, 'active') AS subscription_status,
      cs.expires_at,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'active'
      ), 0) AS member_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'pending'
      ), 0) AS pending_member_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
      ), 0) AS tournament_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
          AND t.status::text IN ('in_progress', 'registration_open', 'active', 'live')
      ), 0) AS active_tournament_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.players pl
        WHERE pl.club_id = c.id AND pl.profile_id IS NULL AND pl.is_archived = false
      ), 0) AS ghost_player_count
    FROM public.clubs c
    LEFT JOIN public.profiles op ON op.id = c.created_by
    LEFT JOIN auth.users au ON au.id = c.created_by
    LEFT JOIN LATERAL (
      SELECT s.plan, s.status, s.expires_at
      FROM public.club_subscriptions s
      WHERE s.club_id = c.id
      ORDER BY s.created_at DESC
      LIMIT 1
    ) cs ON true
    WHERE (
      CASE
        WHEN v_plan = 'archived' THEN (c.deleted_at IS NOT NULL OR COALESCE(c.status, 'active') = 'archived')
        ELSE (c.deleted_at IS NULL AND COALESCE(c.status, 'active') <> 'archived')
      END
    )
      AND (
        v_search IS NULL
        OR c.name ILIKE '%' || v_search || '%'
        OR c.slug ILIKE '%' || v_search || '%'
        OR COALESCE(c.location_label, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.home_venue_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.region_city, '') ILIKE '%' || v_search || '%'
        OR COALESCE(op.display_name, op.full_name, op.name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(au.email, '') ILIKE '%' || v_search || '%'
      )
      AND (
        v_region_raw IS NULL
        OR v_region_raw = 'all'
        OR (v_region_raw = '__unlocated__' AND (c.lat IS NULL OR c.lng IS NULL))
        OR (
          v_region_norm IS NOT NULL
          AND lower(trim(COALESCE(public.normalize_vn_city_name(c.region_city), ''))) = v_region_norm
        )
      )
  ),
  filtered AS (
    SELECT *
    FROM club_rows
    WHERE v_plan IN ('all', 'archived') OR plan = v_plan
  )
  SELECT COUNT(*)::int INTO v_total FROM filtered;

  WITH club_rows AS (
    SELECT
      c.id,
      c.name,
      c.slug,
      c.logo_url,
      c.created_at,
      c.created_by,
      c.deleted_at,
      c.archived_at,
      COALESCE(c.status, 'active') AS club_status,
      c.location_label,
      public.normalize_vn_city_name(c.region_city) AS region_city,
      c.region_district,
      c.home_venue_id,
      c.home_venue_name,
      c.home_maps_url,
      c.lat,
      c.lng,
      c.location_source,
      (c.lat IS NOT NULL AND c.lng IS NOT NULL) AS has_geo_pin,
      COALESCE(NULLIF(TRIM(op.display_name), ''), NULLIF(TRIM(op.full_name), ''), NULLIF(TRIM(op.name), ''), 'Chủ CLB') AS owner_name,
      au.email AS owner_email,
      CASE
        WHEN cs.plan = 'club_pro' AND cs.status = 'active' THEN 'club_pro'
        ELSE 'free'
      END AS plan,
      COALESCE(cs.status, 'active') AS subscription_status,
      cs.expires_at,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'active'
      ), 0) AS member_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.club_members cm
        WHERE cm.club_id = c.id AND cm.status = 'pending'
      ), 0) AS pending_member_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
      ), 0) AS tournament_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.tournaments t
        WHERE t.club_id = c.id
          AND t.status::text IN ('in_progress', 'registration_open', 'active', 'live')
      ), 0) AS active_tournament_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM public.players pl
        WHERE pl.club_id = c.id AND pl.profile_id IS NULL AND pl.is_archived = false
      ), 0) AS ghost_player_count
    FROM public.clubs c
    LEFT JOIN public.profiles op ON op.id = c.created_by
    LEFT JOIN auth.users au ON au.id = c.created_by
    LEFT JOIN LATERAL (
      SELECT s.plan, s.status, s.expires_at
      FROM public.club_subscriptions s
      WHERE s.club_id = c.id
      ORDER BY s.created_at DESC
      LIMIT 1
    ) cs ON true
    WHERE (
      CASE
        WHEN v_plan = 'archived' THEN (c.deleted_at IS NOT NULL OR COALESCE(c.status, 'active') = 'archived')
        ELSE (c.deleted_at IS NULL AND COALESCE(c.status, 'active') <> 'archived')
      END
    )
      AND (
        v_search IS NULL
        OR c.name ILIKE '%' || v_search || '%'
        OR c.slug ILIKE '%' || v_search || '%'
        OR COALESCE(c.location_label, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.home_venue_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.region_city, '') ILIKE '%' || v_search || '%'
        OR COALESCE(op.display_name, op.full_name, op.name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(au.email, '') ILIKE '%' || v_search || '%'
      )
      AND (
        v_region_raw IS NULL
        OR v_region_raw = 'all'
        OR (v_region_raw = '__unlocated__' AND (c.lat IS NULL OR c.lng IS NULL))
        OR (
          v_region_norm IS NOT NULL
          AND lower(trim(COALESCE(public.normalize_vn_city_name(c.region_city), ''))) = v_region_norm
        )
      )
  ),
  filtered AS (
    SELECT *
    FROM club_rows
    WHERE v_plan IN ('all', 'archived') OR plan = v_plan
    ORDER BY
      CASE WHEN v_plan = 'archived' THEN COALESCE(deleted_at, archived_at, created_at) END DESC NULLS LAST,
      member_count DESC,
      tournament_count DESC,
      created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(filtered)), '[]'::jsonb)
  INTO v_items
  FROM filtered;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'archived_count', v_archived_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_clubs(TEXT, TEXT, INTEGER, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_clubs(TEXT, TEXT, INTEGER, INTEGER, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
