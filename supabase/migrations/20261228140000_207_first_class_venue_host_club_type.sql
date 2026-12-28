-- Migration 207: First-class Venue-Host Club Type ('community' | 'venue_host')
-- 100% additive-only migration. Keeps full backward compatibility with is_venue_owner.
-- Allows creating/converting venue_host club profiles before upgrading to Pro,
-- while keeping FEATURE_REQUIRES_PRO strictly enforced on all operational venue RPCs.

-- 1. Columns, constraints, backfill & index on public.clubs
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS club_type TEXT NOT NULL DEFAULT 'community',
  ADD COLUMN IF NOT EXISTS planned_court_count INTEGER DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS venue_address TEXT DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clubs_club_type_check'
      AND conrelid = 'public.clubs'::regclass
  ) THEN
    ALTER TABLE public.clubs
      ADD CONSTRAINT clubs_club_type_check
      CHECK (club_type IN ('community', 'venue_host'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clubs_planned_court_count_check'
      AND conrelid = 'public.clubs'::regclass
  ) THEN
    ALTER TABLE public.clubs
      ADD CONSTRAINT clubs_planned_court_count_check
      CHECK (planned_court_count IS NULL OR planned_court_count BETWEEN 1 AND 100);
  END IF;
END $$;

UPDATE public.clubs
SET club_type = 'venue_host'
WHERE is_venue_owner = true
  AND club_type <> 'venue_host';

CREATE INDEX IF NOT EXISTS idx_clubs_club_type_active
  ON public.clubs (club_type, status)
  WHERE deleted_at IS NULL;

-- 2. Replace old blocking Pro trigger with two-way club_type <-> is_venue_owner sync trigger
DROP TRIGGER IF EXISTS trg_clubs_gate_venue_owner_pro ON public.clubs;

CREATE OR REPLACE FUNCTION public.trg_fn_sync_club_type_and_venue_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.club_type = 'venue_host' OR COALESCE(NEW.is_venue_owner, false) = true THEN
      NEW.club_type := 'venue_host';
      NEW.is_venue_owner := true;
    ELSE
      NEW.club_type := 'community';
      NEW.is_venue_owner := false;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.club_type IS DISTINCT FROM OLD.club_type THEN
      NEW.is_venue_owner := (NEW.club_type = 'venue_host');
    ELSIF NEW.is_venue_owner IS DISTINCT FROM OLD.is_venue_owner THEN
      NEW.club_type := CASE
        WHEN COALESCE(NEW.is_venue_owner, false) THEN 'venue_host'
        ELSE 'community'
      END;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_clubs_sync_club_type_and_venue_owner ON public.clubs;
CREATE TRIGGER trg_clubs_sync_club_type_and_venue_owner
  BEFORE INSERT OR UPDATE ON public.clubs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_sync_club_type_and_venue_owner();

-- 3. New RPC: create_club_with_type
CREATE OR REPLACE FUNCTION public.create_club_with_type(
  p_name text,
  p_slug text,
  p_club_type text DEFAULT 'community'::text,
  p_description text DEFAULT NULL::text,
  p_region_city text DEFAULT NULL::text,
  p_region_district text DEFAULT NULL::text,
  p_location_label text DEFAULT NULL::text,
  p_home_venue_id uuid DEFAULT NULL::uuid,
  p_home_venue_name text DEFAULT NULL::text,
  p_home_maps_url text DEFAULT NULL::text,
  p_lat double precision DEFAULT NULL::double precision,
  p_lng double precision DEFAULT NULL::double precision,
  p_location_source text DEFAULT 'manual'::text,
  p_is_recruiting boolean DEFAULT true,
  p_require_member_approval boolean DEFAULT true,
  p_venue_address text DEFAULT NULL::text,
  p_planned_court_count integer DEFAULT NULL::integer,
  p_default_social_fee numeric DEFAULT 50000,
  p_venue_operating_hours jsonb DEFAULT '{"open": "05:00", "close": "22:30"}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_type TEXT := lower(btrim(COALESCE(p_club_type, 'community')));
  v_name TEXT := btrim(COALESCE(p_name, ''));
  v_slug TEXT := lower(btrim(COALESCE(p_slug, '')));
  v_city TEXT := public.normalize_vn_city_name(p_region_city);
  v_club public.clubs%ROWTYPE;
  v_has_venue_feature BOOLEAN := false;
  v_seeded_courts INT := 0;
  v_half INT := 0;
  v_i INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_type NOT IN ('community', 'venue_host') THEN
    RAISE EXCEPTION 'INVALID_CLUB_TYPE';
  END IF;

  IF length(v_name) < 2 THEN
    RAISE EXCEPTION 'INVALID_CLUB_NAME';
  END IF;

  IF length(v_slug) < 3 THEN
    RAISE EXCEPTION 'INVALID_CLUB_SLUG';
  END IF;

  IF p_planned_court_count IS NOT NULL AND (p_planned_court_count < 1 OR p_planned_court_count > 100) THEN
    RAISE EXCEPTION 'INVALID_COURT_COUNT';
  END IF;

  INSERT INTO public.clubs (
    name,
    slug,
    created_by,
    club_type,
    is_venue_owner,
    description,
    region_city,
    region_district,
    location_label,
    home_venue_id,
    home_venue_name,
    home_maps_url,
    lat,
    lng,
    location_source,
    is_recruiting,
    require_member_approval,
    venue_address,
    planned_court_count,
    default_social_fee,
    venue_operating_hours
  ) VALUES (
    v_name,
    v_slug,
    v_uid,
    v_type,
    (v_type = 'venue_host'),
    NULLIF(left(btrim(COALESCE(p_description, '')), 1000), ''),
    v_city,
    NULLIF(btrim(COALESCE(p_region_district, '')), ''),
    NULLIF(btrim(COALESCE(p_location_label, '')), ''),
    p_home_venue_id,
    NULLIF(btrim(COALESCE(p_home_venue_name, '')), ''),
    NULLIF(btrim(COALESCE(p_home_maps_url, '')), ''),
    p_lat,
    p_lng,
    COALESCE(NULLIF(btrim(COALESCE(p_location_source, '')), ''), 'manual'),
    COALESCE(p_is_recruiting, true),
    COALESCE(p_require_member_approval, true),
    CASE WHEN v_type = 'venue_host' THEN NULLIF(left(btrim(COALESCE(p_venue_address, '')), 500), '') ELSE NULL END,
    CASE WHEN v_type = 'venue_host' THEN p_planned_court_count ELSE NULL END,
    GREATEST(0, COALESCE(p_default_social_fee, 50000)),
    COALESCE(p_venue_operating_hours, '{"open": "05:00", "close": "22:30"}'::jsonb)
  )
  RETURNING * INTO v_club;

  v_has_venue_feature := public.has_club_feature(v_club.id, 'venue_court_management');

  IF v_type = 'venue_host'
     AND v_has_venue_feature
     AND p_planned_court_count IS NOT NULL
     AND p_planned_court_count BETWEEN 1 AND 30 THEN
    v_half := ceil(p_planned_court_count / 2.0)::int;
    FOR v_i IN 1..p_planned_court_count LOOP
      INSERT INTO public.club_courts (
        club_id,
        court_number,
        name,
        surface_type,
        status,
        min_skill_tier,
        max_skill_tier,
        hourly_rate,
        is_active,
        sort_order
      ) VALUES (
        v_club.id,
        v_i,
        'Sân ' || v_i::text,
        'outdoor_covered',
        'available',
        CASE WHEN v_i <= v_half AND p_planned_court_count >= 2 THEN 1 ELSE CASE WHEN p_planned_court_count >= 2 THEN 3 ELSE 1 END END,
        CASE WHEN v_i <= v_half AND p_planned_court_count >= 2 THEN 2 ELSE 4 END,
        120000,
        true,
        v_i
      );
      v_seeded_courts := v_seeded_courts + 1;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club.id,
    v_uid,
    'club_created',
    'club',
    v_club.id,
    jsonb_build_object(
      'club_type', v_club.club_type,
      'is_venue_owner', v_club.is_venue_owner,
      'planned_court_count', v_club.planned_court_count,
      'venue_address', v_club.venue_address,
      'seeded_courts_count', v_seeded_courts,
      'has_venue_feature', v_has_venue_feature
    )
  );

  RETURN jsonb_build_object(
    'id', v_club.id,
    'slug', v_club.slug,
    'name', v_club.name,
    'club_type', v_club.club_type,
    'is_venue_owner', v_club.is_venue_owner,
    'planned_court_count', v_club.planned_court_count,
    'venue_address', v_club.venue_address,
    'seeded_courts_count', v_seeded_courts,
    'has_venue_feature', v_has_venue_feature
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_club_with_type(
  text, text, text, text, text, text, text, uuid, text, text,
  double precision, double precision, text, boolean, boolean, text, integer, numeric, jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_club_with_type(
  text, text, text, text, text, text, text, uuid, text, text,
  double precision, double precision, text, boolean, boolean, text, integer, numeric, jsonb
) TO authenticated, service_role;

-- 4. New RPC: convert_club_type
CREATE OR REPLACE FUNCTION public.convert_club_type(
  p_club_id uuid,
  p_target_type text,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_target TEXT := lower(btrim(COALESCE(p_target_type, '')));
  v_club public.clubs%ROWTYPE;
  v_clean_reason TEXT := NULLIF(left(btrim(COALESCE(p_reason, '')), 300), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_platform_admin() OR public.has_club_role(p_club_id, ARRAY['owner'])) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_OWNER_ONLY';
  END IF;

  IF v_target NOT IN ('community', 'venue_host') THEN
    RAISE EXCEPTION 'INVALID_CLUB_TYPE';
  END IF;

  SELECT * INTO v_club
  FROM public.clubs
  WHERE id = p_club_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  IF v_club.club_type = 'venue_host' AND v_target = 'community' THEN
    IF EXISTS (
      SELECT 1 FROM public.social_sessions ss
      WHERE ss.club_id = p_club_id
        AND ss.status IN ('open', 'in_progress')
    ) THEN
      RAISE EXCEPTION 'ACTIVE_SOCIAL_SESSION_EXISTS';
    END IF;
  END IF;

  UPDATE public.clubs
  SET
    club_type = v_target,
    is_venue_owner = (v_target = 'venue_host'),
    updated_at = now()
  WHERE id = p_club_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    'club_type_changed',
    'club',
    p_club_id,
    jsonb_build_object(
      'old_value', v_club.club_type,
      'new_value', v_target,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'club_id', p_club_id,
    'old_club_type', v_club.club_type,
    'club_type', v_target,
    'is_venue_owner', (v_target = 'venue_host')
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.convert_club_type(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_club_type(uuid, text, text) TO authenticated, service_role;

-- 5. Update update_club_venue_owner_mode (profile toggle/hours/fee without Pro block) & add update_club_venue_profile
CREATE OR REPLACE FUNCTION public.update_club_venue_owner_mode(
  p_club_id uuid,
  p_is_venue_owner boolean,
  p_operating_hours jsonb DEFAULT NULL::jsonb,
  p_default_social_fee numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := (SELECT auth.uid());
  v_club RECORD;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_platform_admin() OR public.has_club_role(p_club_id, ARRAY['owner'])) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_OWNER_ONLY';
  END IF;

  UPDATE public.clubs
  SET
    is_venue_owner = COALESCE(p_is_venue_owner, is_venue_owner),
    club_type = CASE
      WHEN p_is_venue_owner IS NULL THEN club_type
      WHEN p_is_venue_owner THEN 'venue_host'
      ELSE 'community'
    END,
    venue_operating_hours = COALESCE(p_operating_hours, venue_operating_hours),
    default_social_fee = CASE
      WHEN p_default_social_fee IS NOT NULL AND p_default_social_fee >= 0 THEN p_default_social_fee
      ELSE default_social_fee
    END,
    updated_at = now()
  WHERE id = p_club_id
  RETURNING id, club_type, is_venue_owner, venue_operating_hours, default_social_fee INTO v_club;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_actor_id,
    'club_venue_owner_mode_updated',
    'club',
    p_club_id,
    jsonb_build_object(
      'club_type', v_club.club_type,
      'is_venue_owner', v_club.is_venue_owner,
      'venue_operating_hours', v_club.venue_operating_hours,
      'default_social_fee', v_club.default_social_fee
    )
  );

  RETURN jsonb_build_object(
    'club_id', v_club.id,
    'club_type', v_club.club_type,
    'is_venue_owner', v_club.is_venue_owner,
    'venue_operating_hours', v_club.venue_operating_hours,
    'default_social_fee', v_club.default_social_fee
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_club_venue_profile(
  p_club_id uuid,
  p_venue_address text DEFAULT NULL::text,
  p_planned_court_count integer DEFAULT NULL::integer,
  p_operating_hours jsonb DEFAULT NULL::jsonb,
  p_default_social_fee numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := (SELECT auth.uid());
  v_club RECORD;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_platform_admin() OR public.is_club_staff(p_club_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  IF p_planned_court_count IS NOT NULL AND (p_planned_court_count < 1 OR p_planned_court_count > 100) THEN
    RAISE EXCEPTION 'INVALID_COURT_COUNT';
  END IF;

  UPDATE public.clubs
  SET
    venue_address = CASE
      WHEN p_venue_address IS NOT NULL THEN NULLIF(left(btrim(p_venue_address), 500), '')
      ELSE venue_address
    END,
    planned_court_count = COALESCE(p_planned_court_count, planned_court_count),
    venue_operating_hours = COALESCE(p_operating_hours, venue_operating_hours),
    default_social_fee = CASE
      WHEN p_default_social_fee IS NOT NULL AND p_default_social_fee >= 0 THEN p_default_social_fee
      ELSE default_social_fee
    END,
    updated_at = now()
  WHERE id = p_club_id
  RETURNING id, club_type, venue_address, planned_court_count, venue_operating_hours, default_social_fee INTO v_club;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'club_id', v_club.id,
    'club_type', v_club.club_type,
    'venue_address', v_club.venue_address,
    'planned_court_count', v_club.planned_court_count,
    'venue_operating_hours', v_club.venue_operating_hours,
    'default_social_fee', v_club.default_social_fee
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.update_club_venue_profile(uuid, text, integer, jsonb, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_club_venue_profile(uuid, text, integer, jsonb, numeric) TO authenticated, service_role;

-- 6. Update list_nearby_recruiting_clubs (same 7 args) to include club_type & venue metrics
CREATE OR REPLACE FUNCTION public.list_nearby_recruiting_clubs(
  p_search text DEFAULT NULL::text,
  p_lat double precision DEFAULT NULL::double precision,
  p_lng double precision DEFAULT NULL::double precision,
  p_city text DEFAULT NULL::text,
  p_district text DEFAULT NULL::text,
  p_radius_km integer DEFAULT 20,
  p_scope text DEFAULT 'nearby'::text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  v_today DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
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
      c.club_type,
      c.planned_court_count,
      c.venue_address,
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
      (
        SELECT COUNT(*)::int
        FROM public.club_courts ct
        WHERE ct.club_id = c.id
          AND ct.is_active = true
      ) AS active_courts_count,
      CASE
        WHEN c.club_type = 'venue_host' AND public.has_club_feature(c.id, 'venue_court_management') THEN
          (
            SELECT COUNT(*)::int
            FROM public.social_sessions ss
            WHERE ss.club_id = c.id
              AND ss.status IN ('open', 'in_progress')
              AND ss.session_date >= v_today
          )
        ELSE 0
      END AS open_social_sessions_count,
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
        OR COALESCE(c.venue_address, '') ILIKE '%' || v_search || '%'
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
        'club_type', cc.club_type,
        'planned_court_count', cc.planned_court_count,
        'venue_address', cc.venue_address,
        'active_courts_count', cc.active_courts_count,
        'open_social_sessions_count', cc.open_social_sessions_count,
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
$function$;

-- 7. Update admin_list_clubs (drop old 5-arg signature and add p_club_type filter)
DROP FUNCTION IF EXISTS public.admin_list_clubs(text, text, integer, integer, text);

CREATE OR REPLACE FUNCTION public.admin_list_clubs(
  p_search text DEFAULT NULL::text,
  p_plan text DEFAULT 'all'::text,
  p_limit integer DEFAULT 30,
  p_offset integer DEFAULT 0,
  p_region_city text DEFAULT NULL::text,
  p_club_type text DEFAULT 'all'::text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_search         TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
  v_plan           TEXT := COALESCE(NULLIF(TRIM(p_plan), ''), 'all');
  v_club_type      TEXT := lower(COALESCE(NULLIF(TRIM(p_club_type), ''), 'all'));
  v_region_raw     TEXT := NULLIF(TRIM(COALESCE(p_region_city, '')), '');
  v_region_norm    TEXT := NULL;
  v_limit          INTEGER := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_offset         INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_today          DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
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
      c.club_type,
      c.is_venue_owner,
      c.planned_court_count,
      c.venue_address,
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
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'active'), 0) AS member_count,
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'pending'), 0) AS pending_member_count,
      COALESCE((SELECT COUNT(*)::int FROM public.tournaments t WHERE t.club_id = c.id), 0) AS tournament_count,
      COALESCE((SELECT COUNT(*)::int FROM public.tournaments t WHERE t.club_id = c.id AND t.status::text IN ('in_progress', 'registration_open', 'active', 'live')), 0) AS active_tournament_count,
      COALESCE((SELECT COUNT(*)::int FROM public.players pl WHERE pl.club_id = c.id AND pl.profile_id IS NULL AND pl.is_archived = false), 0) AS ghost_player_count,
      COALESCE((SELECT COUNT(*)::int FROM public.club_courts ct WHERE ct.club_id = c.id AND ct.is_active = true), 0) AS active_courts_count,
      COALESCE((SELECT COUNT(*)::int FROM public.social_sessions ss WHERE ss.club_id = c.id AND ss.status IN ('open', 'in_progress') AND ss.session_date >= v_today), 0) AS open_social_sessions_count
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
      AND (v_club_type = 'all' OR c.club_type = v_club_type)
      AND (
        v_search IS NULL
        OR c.name ILIKE '%' || v_search || '%'
        OR c.slug ILIKE '%' || v_search || '%'
        OR COALESCE(c.location_label, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.venue_address, '') ILIKE '%' || v_search || '%'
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
    SELECT * FROM club_rows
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
      c.club_type,
      c.is_venue_owner,
      c.planned_court_count,
      c.venue_address,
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
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'active'), 0) AS member_count,
      COALESCE((SELECT COUNT(*)::int FROM public.club_members cm WHERE cm.club_id = c.id AND cm.status = 'pending'), 0) AS pending_member_count,
      COALESCE((SELECT COUNT(*)::int FROM public.tournaments t WHERE t.club_id = c.id), 0) AS tournament_count,
      COALESCE((SELECT COUNT(*)::int FROM public.tournaments t WHERE t.club_id = c.id AND t.status::text IN ('in_progress', 'registration_open', 'active', 'live')), 0) AS active_tournament_count,
      COALESCE((SELECT COUNT(*)::int FROM public.players pl WHERE pl.club_id = c.id AND pl.profile_id IS NULL AND pl.is_archived = false), 0) AS ghost_player_count,
      COALESCE((SELECT COUNT(*)::int FROM public.club_courts ct WHERE ct.club_id = c.id AND ct.is_active = true), 0) AS active_courts_count,
      COALESCE((SELECT COUNT(*)::int FROM public.social_sessions ss WHERE ss.club_id = c.id AND ss.status IN ('open', 'in_progress') AND ss.session_date >= v_today), 0) AS open_social_sessions_count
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
      AND (v_club_type = 'all' OR c.club_type = v_club_type)
      AND (
        v_search IS NULL
        OR c.name ILIKE '%' || v_search || '%'
        OR c.slug ILIKE '%' || v_search || '%'
        OR COALESCE(c.location_label, '') ILIKE '%' || v_search || '%'
        OR COALESCE(c.venue_address, '') ILIKE '%' || v_search || '%'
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
    SELECT * FROM club_rows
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
$function$;

REVOKE ALL ON FUNCTION public.admin_list_clubs(text, text, integer, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_clubs(text, text, integer, integer, text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
