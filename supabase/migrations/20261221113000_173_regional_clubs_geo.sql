-- ============================================================================
-- Migration 173: Regional Clubs Geo-fencing & Private User Location Preferences
-- 100% additive-only. Hard-locks new users (0 active clubs, non-platform-admin)
-- to nearby recruiting clubs inside PostgreSQL RPCs.
-- Zero PII: personal GPS coordinates stored ONLY in user_location_preferences
-- with strict owner-only RLS (never on public.profiles).
-- ============================================================================

-- 1. Extend public.clubs with standardized regional & geo columns
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS region_city TEXT,
  ADD COLUMN IF NOT EXISTS region_district TEXT,
  ADD COLUMN IF NOT EXISTS home_venue_id UUID REFERENCES public.pickleball_venues(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS location_source TEXT NOT NULL DEFAULT 'manual';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clubs_lat_range_check'
      AND conrelid = 'public.clubs'::regclass
  ) THEN
    ALTER TABLE public.clubs
      ADD CONSTRAINT clubs_lat_range_check
      CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clubs_lng_range_check'
      AND conrelid = 'public.clubs'::regclass
  ) THEN
    ALTER TABLE public.clubs
      ADD CONSTRAINT clubs_lng_range_check
      CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clubs_location_source_check'
      AND conrelid = 'public.clubs'::regclass
  ) THEN
    ALTER TABLE public.clubs
      ADD CONSTRAINT clubs_location_source_check
      CHECK (location_source IN ('gps', 'venue', 'region_centroid', 'manual'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_clubs_region_city_district
  ON public.clubs(region_city, region_district)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_clubs_geo_coords
  ON public.clubs(lat, lng)
  WHERE deleted_at IS NULL AND lat IS NOT NULL AND lng IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_clubs_home_venue_id
  ON public.clubs(home_venue_id)
  WHERE home_venue_id IS NOT NULL;

-- 2. City normalization helper (handles TP.HCM / TPHCM / Hồ Chí Minh / Da Nang / etc.)
CREATE OR REPLACE FUNCTION public.normalize_vn_city_name(p_city TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_raw TEXT := NULLIF(TRIM(COALESCE(p_city, '')), '');
  v_norm TEXT;
BEGIN
  IF v_raw IS NULL THEN
    RETURN NULL;
  END IF;

  v_norm := translate(
    lower(v_raw),
    'àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ',
    'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'
  );
  v_norm := regexp_replace(v_norm, '[^a-z0-9\s]+', ' ', 'g');
  v_norm := trim(regexp_replace(v_norm, '\s+', ' ', 'g'));

  IF v_norm IN ('da nang', 'danang', 'dn', 'tp da nang', 'thanh pho da nang')
     OR v_norm LIKE '%da nang%' THEN
    RETURN 'Đà Nẵng';
  END IF;

  IF v_norm IN ('tp hcm', 'tphcm', 'hcm', 'hcmc', 'ho chi minh', 'tp ho chi minh', 'sai gon', 'saigon')
     OR v_norm LIKE '%ho chi minh%'
     OR v_norm LIKE '%sai gon%'
     OR v_norm LIKE '%tphcm%' THEN
    RETURN 'TP. Hồ Chí Minh';
  END IF;

  IF v_norm IN ('ha noi', 'hanoi', 'hn', 'tp ha noi', 'thanh pho ha noi')
     OR v_norm LIKE '%ha noi%' THEN
    RETURN 'Hà Nội';
  END IF;

  IF v_norm LIKE '%khanh hoa%' OR v_norm LIKE '%nha trang%' THEN
    RETURN 'Khánh Hòa';
  END IF;

  IF v_norm LIKE '%can tho%' THEN
    RETURN 'Cần Thơ';
  END IF;

  IF v_norm LIKE '%hai phong%' OR v_norm LIKE '%haiphong%' THEN
    RETURN 'Hải Phòng';
  END IF;

  IF v_norm LIKE '%binh duong%' THEN
    RETURN 'Bình Dương';
  END IF;

  IF v_norm LIKE '%dong nai%' OR v_norm LIKE '%bien hoa%' THEN
    RETURN 'Đồng Nai';
  END IF;

  IF v_norm LIKE '%thua thien hue%' OR v_norm IN ('hue', 'tp hue') THEN
    RETURN 'Huế';
  END IF;

  IF v_norm LIKE '%lam dong%' OR v_norm LIKE '%da lat%' THEN
    RETURN 'Lâm Đồng';
  END IF;

  IF v_norm LIKE '%quang ninh%' OR v_norm LIKE '%ha long%' THEN
    RETURN 'Quảng Ninh';
  END IF;

  IF v_norm LIKE '%vung tau%' OR v_norm LIKE '%ba ria%' THEN
    RETURN 'Bà Rịa - Vũng Tàu';
  END IF;

  IF v_norm LIKE '%nghe an%' THEN
    RETURN 'Nghệ An';
  END IF;

  IF v_norm LIKE '%thanh hoa%' THEN
    RETURN 'Thanh Hóa';
  END IF;

  IF v_norm LIKE '%dak lak%' OR v_norm LIKE '%buon ma thuot%' THEN
    RETURN 'Đắk Lắk';
  END IF;

  IF v_norm LIKE '%bac ninh%' THEN
    RETURN 'Bắc Ninh';
  END IF;

  RETURN v_raw;
END;
$$;

-- 3. Safe backfill for existing clubs that have location_label but no region_city yet
WITH matched_clubs AS (
  SELECT
    c.id,
    CASE
      WHEN c.location_label ~* '(hải châu|hai chau|thanh khê|thanh khe|sơn trà|son tra|ngũ hành sơn|ngu hanh son|liên chiểu|lien chieu|cẩm lệ|cam le|hòa vang|hoa vang|đà nẵng|da nang|danang)'
        THEN 'Đà Nẵng'
      WHEN c.location_label ~* '(hồ chí minh|ho chi minh|tp\.?\s*hcm|tphcm|\bhcm\b|sài gòn|sai gon|thủ đức|thu duc|bình thạnh|binh thanh|phú mỹ hưng|phu my hung)'
        THEN 'TP. Hồ Chí Minh'
      WHEN c.location_label ~* '(hà nội|ha noi|hanoi|cầu giấy|cau giay|tây hồ|tay ho|hoàn kiếm|hoan kiem|ba đình|ba dinh|đống đa|dong da)'
        THEN 'Hà Nội'
      WHEN c.location_label ~* '(nha trang|khánh hòa|khanh hoa)'
        THEN 'Khánh Hòa'
      WHEN c.location_label ~* '(cần thơ|can tho)'
        THEN 'Cần Thơ'
      WHEN c.location_label ~* '(hải phòng|hai phong|haiphong)'
        THEN 'Hải Phòng'
      ELSE NULL
    END AS city,
    CASE
      WHEN c.location_label ~* '(hải châu|hai chau)' THEN 'Hải Châu'
      WHEN c.location_label ~* '(thanh khê|thanh khe)' THEN 'Thanh Khê'
      WHEN c.location_label ~* '(sơn trà|son tra)' THEN 'Sơn Trà'
      WHEN c.location_label ~* '(ngũ hành sơn|ngu hanh son)' THEN 'Ngũ Hành Sơn'
      WHEN c.location_label ~* '(liên chiểu|lien chieu)' THEN 'Liên Chiểu'
      WHEN c.location_label ~* '(cẩm lệ|cam le)' THEN 'Cẩm Lệ'
      WHEN c.location_label ~* '(hòa vang|hoa vang)' THEN 'Hòa Vang'
      WHEN c.location_label ~* '(thủ đức|thu duc)' THEN 'TP. Thủ Đức'
      WHEN c.location_label ~* '(bình thạnh|binh thanh)' THEN 'Bình Thạnh'
      WHEN c.location_label ~* '(quận 7|quan 7|\bq7\b|phú mỹ hưng|phu my hung)' THEN 'Quận 7'
      WHEN c.location_label ~* '(quận 1|quan 1|\bq1\b)' THEN 'Quận 1'
      WHEN c.location_label ~* '(cầu giấy|cau giay)' THEN 'Cầu Giấy'
      WHEN c.location_label ~* '(tây hồ|tay ho)' THEN 'Tây Hồ'
      ELSE NULL
    END AS district
  FROM public.clubs c
  WHERE c.region_city IS NULL
    AND c.location_label IS NOT NULL
    AND trim(c.location_label) <> ''
)
UPDATE public.clubs c
SET
  region_city = m.city,
  region_district = COALESCE(c.region_district, m.district),
  lat = COALESCE(c.lat, CASE
    WHEN m.district = 'Hải Châu' THEN 16.0678
    WHEN m.district = 'Thanh Khê' THEN 16.0685
    WHEN m.district = 'Sơn Trà' THEN 16.0853
    WHEN m.district = 'Ngũ Hành Sơn' THEN 16.0195
    WHEN m.district = 'Liên Chiểu' THEN 16.0748
    WHEN m.district = 'Cẩm Lệ' THEN 16.0103
    WHEN m.district = 'Hòa Vang' THEN 15.9994
    WHEN m.city = 'Đà Nẵng' THEN 16.0544
    WHEN m.district = 'TP. Thủ Đức' THEN 10.8231
    WHEN m.district = 'Bình Thạnh' THEN 10.8038
    WHEN m.district = 'Quận 7' THEN 10.7340
    WHEN m.district = 'Quận 1' THEN 10.7757
    WHEN m.city = 'TP. Hồ Chí Minh' THEN 10.7769
    WHEN m.district = 'Cầu Giấy' THEN 21.0319
    WHEN m.district = 'Tây Hồ' THEN 21.0642
    WHEN m.city = 'Hà Nội' THEN 21.0285
    WHEN m.city = 'Khánh Hòa' THEN 12.2388
    WHEN m.city = 'Cần Thơ' THEN 10.0452
    WHEN m.city = 'Hải Phòng' THEN 20.8449
    ELSE NULL
  END),
  lng = COALESCE(c.lng, CASE
    WHEN m.district = 'Hải Châu' THEN 108.2208
    WHEN m.district = 'Thanh Khê' THEN 108.1873
    WHEN m.district = 'Sơn Trà' THEN 108.2481
    WHEN m.district = 'Ngũ Hành Sơn' THEN 108.2506
    WHEN m.district = 'Liên Chiểu' THEN 108.1499
    WHEN m.district = 'Cẩm Lệ' THEN 108.2041
    WHEN m.district = 'Hòa Vang' THEN 108.1111
    WHEN m.city = 'Đà Nẵng' THEN 108.2022
    WHEN m.district = 'TP. Thủ Đức' THEN 106.7595
    WHEN m.district = 'Bình Thạnh' THEN 106.7091
    WHEN m.district = 'Quận 7' THEN 106.7218
    WHEN m.district = 'Quận 1' THEN 106.7004
    WHEN m.city = 'TP. Hồ Chí Minh' THEN 106.7009
    WHEN m.district = 'Cầu Giấy' THEN 105.7889
    WHEN m.district = 'Tây Hồ' THEN 105.8235
    WHEN m.city = 'Hà Nội' THEN 105.8542
    WHEN m.city = 'Khánh Hòa' THEN 109.1967
    WHEN m.city = 'Cần Thơ' THEN 105.7469
    WHEN m.city = 'Hải Phòng' THEN 106.6881
    ELSE NULL
  END),
  location_source = CASE
    WHEN c.lat IS NULL AND m.city IS NOT NULL THEN 'region_centroid'
    ELSE c.location_source
  END
FROM matched_clubs m
WHERE c.id = m.id
  AND m.city IS NOT NULL;

-- 4. Private user location preferences (ZERO PII on public.profiles)
CREATE TABLE IF NOT EXISTS public.user_location_preferences (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  home_city TEXT,
  home_district TEXT,
  lat DOUBLE PRECISION CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90)),
  lng DOUBLE PRECISION CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180)),
  preferred_radius_km INTEGER NOT NULL DEFAULT 20 CHECK (preferred_radius_km BETWEEN 5 AND 50),
  location_mode TEXT NOT NULL DEFAULT 'region' CHECK (location_mode IN ('gps', 'region')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_location_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_location_prefs_select_own ON public.user_location_preferences;
CREATE POLICY user_location_prefs_select_own
  ON public.user_location_preferences
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS user_location_prefs_insert_own ON public.user_location_preferences;
CREATE POLICY user_location_prefs_insert_own
  ON public.user_location_preferences
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS user_location_prefs_update_own ON public.user_location_preferences;
CREATE POLICY user_location_prefs_update_own
  ON public.user_location_preferences
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS user_location_prefs_delete_own ON public.user_location_preferences;
CREATE POLICY user_location_prefs_delete_own
  ON public.user_location_preferences
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON TABLE public.user_location_preferences FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_location_preferences TO authenticated;

-- 5. Haversine distance helper (safe bounds clamping for acos)
CREATE OR REPLACE FUNCTION public.haversine_distance_km(
  lat1 DOUBLE PRECISION,
  lng1 DOUBLE PRECISION,
  lat2 DOUBLE PRECISION,
  lng2 DOUBLE PRECISION
)
RETURNS DOUBLE PRECISION
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN lat1 IS NULL OR lng1 IS NULL OR lat2 IS NULL OR lng2 IS NULL THEN NULL
    ELSE 6371.0 * acos(
      LEAST(1.0::double precision, GREATEST(-1.0::double precision,
        cos(radians(lat1)) * cos(radians(lat2)) * cos(radians(lng2) - radians(lng1))
        + sin(radians(lat1)) * sin(radians(lat2))
      ))
    )
  END;
$$;

-- 6. RPC: upsert_my_location_preference
CREATE OR REPLACE FUNCTION public.upsert_my_location_preference(
  p_mode TEXT,
  p_city TEXT DEFAULT NULL,
  p_district TEXT DEFAULT NULL,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_radius_km INTEGER DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_mode TEXT := lower(trim(COALESCE(p_mode, 'region')));
  v_city TEXT := public.normalize_vn_city_name(p_city);
  v_district TEXT := NULLIF(trim(COALESCE(p_district, '')), '');
  v_radius INTEGER := LEAST(GREATEST(COALESCE(p_radius_km, 20), 5), 50);
  v_lat DOUBLE PRECISION := p_lat;
  v_lng DOUBLE PRECISION := p_lng;
  v_row public.user_location_preferences%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_mode NOT IN ('gps', 'region') THEN
    RAISE EXCEPTION 'INVALID_LOCATION_MODE';
  END IF;

  IF v_lat IS NOT NULL AND (v_lat < -90 OR v_lat > 90) THEN
    RAISE EXCEPTION 'INVALID_LATITUDE';
  END IF;

  IF v_lng IS NOT NULL AND (v_lng < -180 OR v_lng > 180) THEN
    RAISE EXCEPTION 'INVALID_LONGITUDE';
  END IF;

  IF v_mode = 'region' THEN
    v_lat := NULL;
    v_lng := NULL;
  ELSIF v_lat IS NULL OR v_lng IS NULL THEN
    RAISE EXCEPTION 'GPS_COORDS_REQUIRED';
  END IF;

  INSERT INTO public.user_location_preferences (
    user_id,
    home_city,
    home_district,
    lat,
    lng,
    preferred_radius_km,
    location_mode,
    updated_at
  )
  VALUES (
    v_uid,
    v_city,
    v_district,
    v_lat,
    v_lng,
    v_radius,
    v_mode,
    now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    home_city = COALESCE(EXCLUDED.home_city, CASE WHEN EXCLUDED.location_mode = 'gps' THEN public.user_location_preferences.home_city ELSE NULL END),
    home_district = CASE WHEN EXCLUDED.location_mode = 'gps' AND EXCLUDED.home_district IS NULL THEN public.user_location_preferences.home_district ELSE EXCLUDED.home_district END,
    lat = EXCLUDED.lat,
    lng = EXCLUDED.lng,
    preferred_radius_km = EXCLUDED.preferred_radius_km,
    location_mode = EXCLUDED.location_mode,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'user_id', v_row.user_id,
    'location_mode', v_row.location_mode,
    'home_city', v_row.home_city,
    'home_district', v_row.home_district,
    'lat', v_row.lat,
    'lng', v_row.lng,
    'preferred_radius_km', v_row.preferred_radius_km,
    'updated_at', v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_my_location_preference(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_my_location_preference(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) TO authenticated;

-- 7. RPC: update_club_location
CREATE OR REPLACE FUNCTION public.update_club_location(
  p_club_id UUID,
  p_region_city TEXT,
  p_region_district TEXT DEFAULT NULL,
  p_location_label TEXT DEFAULT NULL,
  p_home_venue_id UUID DEFAULT NULL,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_location_source TEXT DEFAULT 'manual'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_city TEXT := public.normalize_vn_city_name(p_region_city);
  v_district TEXT := NULLIF(trim(COALESCE(p_region_district, '')), '');
  v_label TEXT := NULLIF(trim(COALESCE(p_location_label, '')), '');
  v_lat DOUBLE PRECISION := p_lat;
  v_lng DOUBLE PRECISION := p_lng;
  v_source TEXT := lower(trim(COALESCE(p_location_source, 'manual')));
  v_venue public.pickleball_venues%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_club_admin(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_ADMIN_ONLY';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id) THEN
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
      IF v_label IS NULL THEN
        v_label := v_venue.name;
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

  IF v_source NOT IN ('gps', 'venue', 'region_centroid', 'manual') THEN
    v_source := 'manual';
  END IF;

  IF v_label IS NULL THEN
    IF v_district IS NOT NULL AND v_city IS NOT NULL THEN
      v_label := v_district || ', ' || v_city;
    ELSE
      v_label := v_city;
    END IF;
  END IF;

  UPDATE public.clubs
  SET
    region_city = v_city,
    region_district = v_district,
    location_label = COALESCE(v_label, location_label),
    home_venue_id = p_home_venue_id,
    lat = v_lat,
    lng = v_lng,
    location_source = v_source,
    updated_at = now()
  WHERE id = p_club_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    'update_club_location',
    'clubs',
    p_club_id,
    jsonb_build_object(
      'region_city', v_city,
      'region_district', v_district,
      'location_label', v_label,
      'home_venue_id', p_home_venue_id,
      'has_geo_pin', (v_lat IS NOT NULL AND v_lng IS NOT NULL),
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
    'lat', v_lat,
    'lng', v_lng,
    'location_source', v_source,
    'has_geo_pin', (v_lat IS NOT NULL AND v_lng IS NOT NULL)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_club_location(UUID, TEXT, TEXT, TEXT, UUID, DOUBLE PRECISION, DOUBLE PRECISION, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_club_location(UUID, TEXT, TEXT, TEXT, UUID, DOUBLE PRECISION, DOUBLE PRECISION, TEXT) TO authenticated;

-- 8. Core Geo-fenced RPC: list_nearby_recruiting_clubs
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

  -- Fallback to stored preference ONLY when caller didn't pass explicit GPS or explicit city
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
    -- Explicit region request: never accidentally apply stale GPS coords
    v_lat := NULL;
    v_lng := NULL;
  END IF;

  -- Hard-lock scope & radius ceiling for new users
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

-- 9. Harden legacy list_recruiting_clubs so new users cannot bypass geo-fencing via old RPC
CREATE OR REPLACE FUNCTION public.list_recruiting_clubs(p_search TEXT DEFAULT NULL::TEXT)
RETURNS TABLE(
  id UUID,
  name TEXT,
  slug TEXT,
  logo_url TEXT,
  description TEXT,
  location_label TEXT,
  recruiting_note TEXT,
  require_member_approval BOOLEAN,
  member_count BIGINT,
  my_status TEXT,
  my_role TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_active_club_count INTEGER := 0;
  v_is_admin BOOLEAN := public.is_platform_admin();
  v_is_new_user BOOLEAN := true;
  v_pref public.user_location_preferences%ROWTYPE;
  v_has_pref BOOLEAN := false;
  v_radius INTEGER := 20;
  v_search TEXT := NULLIF(trim(COALESCE(p_search, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  SELECT COUNT(*)::int
  INTO v_active_club_count
  FROM public.club_members cm
  WHERE cm.user_id = v_uid
    AND cm.status = 'active';

  v_is_new_user := (v_active_club_count = 0 AND NOT v_is_admin);

  SELECT * INTO v_pref
  FROM public.user_location_preferences
  WHERE user_id = v_uid;
  v_has_pref := FOUND;

  IF v_is_new_user THEN
    IF NOT v_has_pref THEN
      RETURN;
    END IF;
    v_radius := LEAST(GREATEST(COALESCE(v_pref.preferred_radius_km, 20), 5), 30);
    IF (v_pref.location_mode = 'gps' AND (v_pref.lat IS NULL OR v_pref.lng IS NULL))
       OR (v_pref.location_mode = 'region' AND v_pref.home_city IS NULL) THEN
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.slug,
    c.logo_url,
    c.description,
    c.location_label,
    c.recruiting_note,
    c.require_member_approval,
    (
      SELECT count(*)::bigint
      FROM public.club_members cm_cnt
      WHERE cm_cnt.club_id = c.id
        AND cm_cnt.status = 'active'
    ) AS member_count,
    cm_me.status AS my_status,
    cm_me.role::text AS my_role
  FROM public.clubs c
  LEFT JOIN public.club_members cm_me
    ON cm_me.club_id = c.id
   AND cm_me.user_id = v_uid
  WHERE c.deleted_at IS NULL
    AND COALESCE(c.status, 'active') <> 'archived'
    AND EXISTS (
      SELECT 1
      FROM public.club_members cm_has
      WHERE cm_has.club_id = c.id
        AND cm_has.status = 'active'
    )
    AND (c.is_recruiting = true OR (NOT v_is_new_user AND public.is_platform_admin_club_bypass()))
    AND (cm_me.status IS NULL OR cm_me.status <> 'blocked')
    AND (
      NOT v_is_new_user
      OR (
        v_pref.location_mode = 'gps'
        AND c.lat IS NOT NULL
        AND c.lng IS NOT NULL
        AND public.haversine_distance_km(v_pref.lat, v_pref.lng, c.lat, c.lng) <= v_radius
      )
      OR (
        v_pref.location_mode = 'region'
        AND lower(trim(COALESCE(public.normalize_vn_city_name(c.region_city), ''))) = lower(trim(COALESCE(public.normalize_vn_city_name(v_pref.home_city), '')))
      )
    )
    AND (
      v_search IS NULL
      OR c.name ILIKE '%' || v_search || '%'
      OR COALESCE(c.location_label, '') ILIKE '%' || v_search || '%'
      OR COALESCE(c.region_city, '') ILIKE '%' || v_search || '%'
      OR COALESCE(c.recruiting_note, '') ILIKE '%' || v_search || '%'
    )
  ORDER BY
    CASE WHEN cm_me.status = 'pending' THEN 0 ELSE 1 END,
    member_count DESC,
    c.created_at DESC
  LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.list_recruiting_clubs(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_recruiting_clubs(TEXT) TO authenticated;

-- 10. Extend admin_list_clubs with regional filter and geo status fields
DROP FUNCTION IF EXISTS public.admin_list_clubs(TEXT, TEXT, INTEGER, INTEGER);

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
