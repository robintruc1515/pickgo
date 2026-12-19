-- Migration 170: Scale Reference Rankings to Top 500 & Add Vietnam 3-Region / 34-Province Taxonomy
-- 100% additive-only; preserves all locked avatars, ranking history, and internal club leaderboards.

-- 1. Vietnam 34 Provinces / Municipalities (3 Regions) Table
CREATE TABLE IF NOT EXISTS public.vn_provinces (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  region_code TEXT NOT NULL CHECK (region_code IN ('north', 'central', 'south')),
  region_name TEXT NOT NULL,
  aliases TEXT[] NOT NULL DEFAULT '{}'::text[],
  display_order INTEGER NOT NULL DEFAULT 100
);

ALTER TABLE public.vn_provinces ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vn_provinces_select_public ON public.vn_provinces;
CREATE POLICY vn_provinces_select_public ON public.vn_provinces
  FOR SELECT
  USING (true);

GRANT SELECT ON public.vn_provinces TO anon, authenticated;
GRANT ALL ON public.vn_provinces TO service_role;

-- Seed all 34 provinces (15 North + 11 Central + 8 South) with merged pre-2025 aliases & major cities
INSERT INTO public.vn_provinces (code, name, region_code, region_name, aliases, display_order)
VALUES
  -- Miền Bắc (15)
  ('ha-noi', 'Hà Nội', 'north', 'Miền Bắc', ARRAY['ha noi', 'hanoi', 'hn', 'thu do'], 1),
  ('hai-phong', 'Hải Phòng', 'north', 'Miền Bắc', ARRAY['hai phong', 'haiphong', 'hai duong', 'hải dương'], 2),
  ('quang-ninh', 'Quảng Ninh', 'north', 'Miền Bắc', ARRAY['quang ninh', 'ha long', 'hạ long'], 3),
  ('bac-ninh', 'Bắc Ninh', 'north', 'Miền Bắc', ARRAY['bac ninh', 'bac giang', 'bắc giang'], 4),
  ('hung-yen', 'Hưng Yên', 'north', 'Miền Bắc', ARRAY['hung yen', 'thai binh', 'thái bình'], 5),
  ('ninh-binh', 'Ninh Bình', 'north', 'Miền Bắc', ARRAY['ninh binh', 'ha nam', 'hà nam', 'nam dinh', 'nam định'], 6),
  ('phu-tho', 'Phú Thọ', 'north', 'Miền Bắc', ARRAY['phu tho', 'vinh phuc', 'vĩnh phúc', 'hoa binh', 'hòa bình'], 7),
  ('thai-nguyen', 'Thái Nguyên', 'north', 'Miền Bắc', ARRAY['thai nguyen', 'bac kan', 'bắc kạn'], 8),
  ('tuyen-quang', 'Tuyên Quang', 'north', 'Miền Bắc', ARRAY['tuyen quang', 'ha giang', 'hà giang'], 9),
  ('lao-cai', 'Lào Cai', 'north', 'Miền Bắc', ARRAY['lao cai', 'yen bai', 'yên bái'], 10),
  ('cao-bang', 'Cao Bằng', 'north', 'Miền Bắc', ARRAY['cao bang'], 11),
  ('lang-son', 'Lạng Sơn', 'north', 'Miền Bắc', ARRAY['lang son'], 12),
  ('son-la', 'Sơn La', 'north', 'Miền Bắc', ARRAY['son la'], 13),
  ('dien-bien', 'Điện Biên', 'north', 'Miền Bắc', ARRAY['dien bien'], 14),
  ('lai-chau', 'Lai Châu', 'north', 'Miền Bắc', ARRAY['lai chau'], 15),

  -- Miền Trung (11)
  ('thanh-hoa', 'Thanh Hóa', 'central', 'Miền Trung', ARRAY['thanh hoa'], 16),
  ('nghe-an', 'Nghệ An', 'central', 'Miền Trung', ARRAY['nghe an', 'vinh'], 17),
  ('ha-tinh', 'Hà Tĩnh', 'central', 'Miền Trung', ARRAY['ha tinh'], 18),
  ('quang-tri', 'Quảng Trị', 'central', 'Miền Trung', ARRAY['quang tri', 'quang binh', 'quảng bình', 'dong hoi', 'đồng hới'], 19),
  ('hue', 'Huế', 'central', 'Miền Trung', ARRAY['hue', 'thua thien hue', 'thừa thiên huế', 'tp hue'], 20),
  ('da-nang', 'Đà Nẵng', 'central', 'Miền Trung', ARRAY['da nang', 'danang', 'dn', 'quang nam', 'quảng nam', 'hoi an', 'hội an', 'tam ky', 'tam kỳ'], 21),
  ('quang-ngai', 'Quảng Ngãi', 'central', 'Miền Trung', ARRAY['quang ngai', 'kon tum'], 22),
  ('gia-lai', 'Gia Lai', 'central', 'Miền Trung', ARRAY['gia lai', 'binh dinh', 'bình định', 'quy nhon', 'quy nhơn', 'pleiku'], 23),
  ('dak-lak', 'Đắk Lắk', 'central', 'Miền Trung', ARRAY['dak lak', 'phu yen', 'phú yên', 'buon ma thuot', 'buôn ma thuột', 'tuy hoa', 'tuy hòa'], 24),
  ('khanh-hoa', 'Khánh Hòa', 'central', 'Miền Trung', ARRAY['khanh hoa', 'ninh thuan', 'ninh thuận', 'nha trang', 'phan rang'], 25),
  ('lam-dong', 'Lâm Đồng', 'central', 'Miền Trung', ARRAY['lam dong', 'dak nong', 'đắk nông', 'binh thuan', 'bình thuận', 'da lat', 'đà lạt', 'phan thiet', 'phan thiết'], 26),

  -- Miền Nam (8)
  ('ho-chi-minh', 'TP. Hồ Chí Minh', 'south', 'Miền Nam', ARRAY['ho chi minh', 'hcm', 'hcmc', 'tphcm', 'tp hcm', 'sai gon', 'saigon', 'binh duong', 'bình dương', 'ba ria vung tau', 'bà rịa vũng tàu', 'ba ria', 'vung tau', 'vũng tàu', 'thu duc', 'thủ đức'], 27),
  ('dong-nai', 'Đồng Nai', 'south', 'Miền Nam', ARRAY['dong nai', 'binh phuoc', 'bình phước', 'bien hoa', 'biên hòa'], 28),
  ('tay-ninh', 'Tây Ninh', 'south', 'Miền Nam', ARRAY['tay ninh', 'long an'], 29),
  ('can-tho', 'Cần Thơ', 'south', 'Miền Nam', ARRAY['can tho', 'soc trang', 'sóc trăng', 'hau giang', 'hậu giang'], 30),
  ('dong-thap', 'Đồng Tháp', 'south', 'Miền Nam', ARRAY['dong thap', 'tien giang', 'tiền giang', 'my tho', 'mỹ tho'], 31),
  ('vinh-long', 'Vĩnh Long', 'south', 'Miền Nam', ARRAY['vinh long', 'ben tre', 'bến tre', 'tra vinh', 'trà vinh'], 32),
  ('an-giang', 'An Giang', 'south', 'Miền Nam', ARRAY['an giang', 'kien giang', 'kiên giang', 'phu quoc', 'phú quốc', 'rach gia', 'rạch giá'], 33),
  ('ca-mau', 'Cà Mau', 'south', 'Miền Nam', ARRAY['ca mau', 'bac lieu', 'bạc liêu'], 34)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  region_code = EXCLUDED.region_code,
  region_name = EXCLUDED.region_name,
  aliases = EXCLUDED.aliases,
  display_order = EXCLUDED.display_order;

-- 2. Scale target_top_n on external_ranking_sources up to 500 (max 1000)
ALTER TABLE public.external_ranking_sources
  DROP CONSTRAINT IF EXISTS external_ranking_sources_target_top_n_check;

ALTER TABLE public.external_ranking_sources
  ADD CONSTRAINT external_ranking_sources_target_top_n_check
  CHECK (target_top_n BETWEEN 10 AND 1000);

UPDATE public.external_ranking_sources
SET target_top_n = 500
WHERE source_key IN ('dupr_vietnam', 'pvna_vietnam', 'ppa_asia', 'ppa_world', 'dupr_world');

-- 3. Add Vietnam geo columns to external_pro_players and external_ranking_entries
ALTER TABLE public.external_pro_players
  ADD COLUMN IF NOT EXISTS vn_province_code TEXT REFERENCES public.vn_provinces(code) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS vn_region_code TEXT CHECK (vn_region_code IN ('north', 'central', 'south')),
  ADD COLUMN IF NOT EXISTS location_locked BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.external_ranking_entries
  ADD COLUMN IF NOT EXISTS vn_province_code TEXT REFERENCES public.vn_provinces(code) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS vn_region_code TEXT CHECK (vn_region_code IN ('north', 'central', 'south'));

CREATE INDEX IF NOT EXISTS idx_ext_entries_vn_region
  ON public.external_ranking_entries (snapshot_id, vn_region_code, rank ASC);

CREATE INDEX IF NOT EXISTS idx_ext_entries_vn_province
  ON public.external_ranking_entries (snapshot_id, vn_province_code, rank ASC);

CREATE INDEX IF NOT EXISTS idx_ext_pro_players_vn_province
  ON public.external_pro_players (vn_province_code)
  WHERE vn_province_code IS NOT NULL;

-- 4. Upgrade publish_external_ranking_snapshot (cap 500/1000 + persistent VN geo inheritance)
CREATE OR REPLACE FUNCTION public.publish_external_ranking_snapshot(
  p_source_key TEXT,
  p_category_key TEXT,
  p_as_of_date DATE,
  p_source_url TEXT,
  p_entries JSONB,
  p_sync_trigger TEXT DEFAULT 'cron',
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src public.external_ranking_sources%ROWTYPE;
  v_prev_snapshot_id UUID;
  v_new_snapshot_id UUID;
  v_entries_count INT := 0;
  v_max_entries INT := 500;
  v_trigger TEXT := COALESCE(NULLIF(TRIM(p_sync_trigger), ''), 'cron');
  v_as_of DATE := COALESCE(p_as_of_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_actor UUID := auth.uid();
  v_elem JSONB;
  v_rank INT;
  v_player_name TEXT;
  v_player_norm TEXT;
  v_country TEXT;
  v_club_region TEXT;
  v_score NUMERIC(10, 3);
  v_profile_url TEXT;
  v_incoming_avatar_url TEXT;
  v_incoming_avatar_source TEXT;
  v_effective_avatar_url TEXT;
  v_incoming_prov_code TEXT;
  v_incoming_region_code TEXT;
  v_effective_prov_code TEXT;
  v_effective_region_code TEXT;
  v_extra_meta JSONB;
  v_pro public.external_pro_players%ROWTYPE;
  v_prev_rank INT;
  v_prev_score NUMERIC(10, 3);
  v_rank_delta INT;
  v_score_delta NUMERIC(10, 3);
  v_is_new BOOLEAN;
  v_seen_ranks INT[] := '{}'::int[];
  v_seen_norms TEXT[] := '{}'::text[];
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_src FROM public.external_ranking_sources WHERE source_key = p_source_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EXTERNAL_RANKING_SOURCE_NOT_FOUND';
  END IF;

  v_max_entries := GREATEST(500, LEAST(COALESCE(v_src.target_top_n, 500), 1000));

  IF p_category_key NOT IN (
    'overall_men', 'overall_women', 'singles_men', 'singles_women', 'doubles_men', 'doubles_women', 'mixed_doubles'
  ) THEN
    RAISE EXCEPTION 'INVALID_EXTERNAL_RANKING_CATEGORY';
  END IF;

  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) < 3 THEN
    RAISE EXCEPTION 'INVALID_SNAPSHOT_TOO_FEW_ENTRIES';
  END IF;

  IF v_trigger NOT IN ('cron', 'manual_sync', 'manual_import', 'seed') THEN
    v_trigger := 'manual_import';
  END IF;

  SELECT snap.id
  INTO v_prev_snapshot_id
  FROM public.external_ranking_snapshots snap
  WHERE snap.source_key = p_source_key
    AND snap.category_key = p_category_key
    AND snap.status = 'published'
  ORDER BY snap.as_of_date DESC, snap.synced_at DESC
  LIMIT 1;

  IF v_prev_snapshot_id IS NOT NULL THEN
    UPDATE public.external_ranking_snapshots
    SET status = 'superseded'
    WHERE source_key = p_source_key
      AND category_key = p_category_key
      AND status = 'published';
  END IF;

  INSERT INTO public.external_ranking_snapshots (
    source_key, category_key, as_of_date, source_url, status,
    entries_count, sync_trigger, synced_by, synced_at, note
  )
  VALUES (
    p_source_key, p_category_key, v_as_of,
    COALESCE(NULLIF(TRIM(p_source_url), ''), v_src.source_url),
    'published', 0, v_trigger, v_actor, now(), p_note
  )
  RETURNING id INTO v_new_snapshot_id;

  v_incoming_avatar_source := CASE v_src.system_code
    WHEN 'ppa' THEN 'ppa_official'
    WHEN 'dupr' THEN 'dupr_official'
    WHEN 'pvna' THEN 'pvna_official'
    ELSE 'profile_og'
  END;

  FOR v_elem IN
    SELECT elem
    FROM jsonb_array_elements(p_entries) AS elem
    WHERE (elem->>'rank') ~ '^\d+$'
    ORDER BY (elem->>'rank')::int ASC
    LIMIT 1000
  LOOP
    EXIT WHEN v_entries_count >= v_max_entries;

    v_rank := (v_elem->>'rank')::int;
    v_player_name := btrim(COALESCE(v_elem->>'player_name', ''));
    IF v_player_name = '' OR v_rank IS NULL OR v_rank < 1 THEN CONTINUE; END IF;

    v_player_norm := COALESCE(
      NULLIF(btrim(v_elem->>'player_name_normalized'), ''),
      public.normalize_ranking_player_name(v_player_name)
    );
    IF v_player_norm = '' THEN CONTINUE; END IF;

    IF v_rank = ANY(v_seen_ranks) OR v_player_norm = ANY(v_seen_norms) THEN CONTINUE; END IF;
    v_seen_ranks := array_append(v_seen_ranks, v_rank);
    v_seen_norms := array_append(v_seen_norms, v_player_norm);

    v_country := UPPER(COALESCE(NULLIF(btrim(v_elem->>'country_code'), ''), CASE WHEN v_src.region_scope = 'vietnam' THEN 'VN' ELSE 'US' END));
    v_club_region := NULLIF(btrim(COALESCE(v_elem->>'club_or_region', '')), '');
    v_score := (v_elem->>'score_value')::numeric(10, 3);
    v_profile_url := NULLIF(btrim(COALESCE(v_elem->>'profile_url', '')), '');
    v_incoming_avatar_url := NULLIF(btrim(COALESCE(v_elem->>'avatar_url', '')), '');
    v_extra_meta := CASE WHEN jsonb_typeof(v_elem->'extra_meta') = 'object' THEN v_elem->'extra_meta' ELSE '{}'::jsonb END;

    -- Validate incoming vn_province_code against public.vn_provinces
    v_incoming_prov_code := NULL;
    v_incoming_region_code := NULL;
    IF NULLIF(btrim(COALESCE(v_elem->>'vn_province_code', '')), '') IS NOT NULL THEN
      SELECT vp.code, vp.region_code
      INTO v_incoming_prov_code, v_incoming_region_code
      FROM public.vn_provinces vp
      WHERE vp.code = LOWER(btrim(v_elem->>'vn_province_code'))
      LIMIT 1;
    END IF;

    SELECT *
    INTO v_pro
    FROM public.external_pro_players p
    WHERE p.name_normalized = v_player_norm
       OR v_player_norm = ANY(p.aliases)
    ORDER BY (p.name_normalized = v_player_norm) DESC, p.created_at ASC
    LIMIT 1;

    IF NOT FOUND THEN
      INSERT INTO public.external_pro_players (
        canonical_name, name_normalized, aliases, country_code,
        avatar_url, avatar_source, avatar_updated_at, profile_links,
        vn_province_code, vn_region_code
      )
      VALUES (
        v_player_name, v_player_norm, ARRAY[v_player_norm], v_country,
        v_incoming_avatar_url,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN v_incoming_avatar_source ELSE NULL END,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN now() ELSE NULL END,
        CASE WHEN v_profile_url IS NOT NULL THEN jsonb_build_object(v_src.system_code, v_profile_url) ELSE '{}'::jsonb END,
        v_incoming_prov_code, v_incoming_region_code
      )
      ON CONFLICT (name_normalized) DO UPDATE SET updated_at = now()
      RETURNING * INTO v_pro;
    ELSE
      UPDATE public.external_pro_players
      SET avatar_url = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL THEN v_incoming_avatar_url
            ELSE avatar_url
          END,
          avatar_source = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL
              THEN COALESCE(NULLIF(btrim(v_elem->>'avatar_source'), ''), v_incoming_avatar_source)
            ELSE avatar_source
          END,
          avatar_updated_at = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL THEN now()
            ELSE avatar_updated_at
          END,
          profile_links = CASE
            WHEN v_profile_url IS NOT NULL THEN jsonb_set(COALESCE(profile_links, '{}'::jsonb), ARRAY[v_src.system_code], to_jsonb(v_profile_url), true)
            ELSE profile_links
          END,
          vn_province_code = CASE
            WHEN v_pro.location_locked = false AND v_incoming_prov_code IS NOT NULL THEN v_incoming_prov_code
            ELSE vn_province_code
          END,
          vn_region_code = CASE
            WHEN v_pro.location_locked = false AND v_incoming_prov_code IS NOT NULL THEN v_incoming_region_code
            ELSE vn_region_code
          END,
          updated_at = now()
      WHERE id = v_pro.id
      RETURNING * INTO v_pro;
    END IF;

    v_effective_avatar_url := CASE
      WHEN v_pro.avatar_locked AND v_pro.avatar_url IS NOT NULL THEN v_pro.avatar_url
      ELSE COALESCE(v_incoming_avatar_url, v_pro.avatar_url)
    END;

    v_effective_prov_code := CASE
      WHEN v_pro.location_locked AND v_pro.vn_province_code IS NOT NULL THEN v_pro.vn_province_code
      ELSE COALESCE(v_incoming_prov_code, v_pro.vn_province_code)
    END;
    v_effective_region_code := CASE
      WHEN v_pro.location_locked AND v_pro.vn_region_code IS NOT NULL THEN v_pro.vn_region_code
      ELSE COALESCE(v_incoming_region_code, v_pro.vn_region_code)
    END;

    v_prev_rank := NULL;
    v_prev_score := NULL;
    IF v_prev_snapshot_id IS NOT NULL THEN
      SELECT pe.rank, pe.score_value
      INTO v_prev_rank, v_prev_score
      FROM public.external_ranking_entries pe
      WHERE pe.snapshot_id = v_prev_snapshot_id
        AND (pe.pro_player_id = v_pro.id OR pe.player_name_normalized = v_player_norm)
      ORDER BY (pe.pro_player_id = v_pro.id) DESC, (pe.country_code = v_country) DESC, pe.rank ASC
      LIMIT 1;
    END IF;

    IF v_prev_rank IS NOT NULL THEN
      v_rank_delta := v_prev_rank - v_rank;
      v_score_delta := v_score - v_prev_score;
      v_is_new := false;
    ELSE
      v_rank_delta := NULL;
      v_score_delta := NULL;
      v_is_new := (v_prev_snapshot_id IS NOT NULL);
    END IF;

    INSERT INTO public.external_ranking_entries (
      snapshot_id, pro_player_id, rank, prev_rank, rank_delta, is_new_entry,
      player_name, player_name_normalized, country_code, club_or_region,
      score_value, score_delta, profile_url, avatar_url,
      vn_province_code, vn_region_code, extra_meta
    )
    VALUES (
      v_new_snapshot_id, v_pro.id, v_rank, v_prev_rank, v_rank_delta, v_is_new,
      v_player_name, v_player_norm, v_country, v_club_region,
      v_score, v_score_delta, v_profile_url, v_effective_avatar_url,
      v_effective_prov_code, v_effective_region_code, v_extra_meta
    );

    v_entries_count := v_entries_count + 1;
  END LOOP;

  IF v_entries_count < 3 THEN
    RAISE EXCEPTION 'INVALID_SNAPSHOT_TOO_FEW_ENTRIES';
  END IF;

  UPDATE public.external_ranking_snapshots
  SET entries_count = v_entries_count
  WHERE id = v_new_snapshot_id;

  UPDATE public.external_ranking_sources
  SET last_synced_at = now(), last_status = 'success', last_error = NULL, updated_at = now()
  WHERE source_key = p_source_key;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    NULL, NULL, v_actor, 'publish_external_ranking', 'external_ranking_snapshot', v_new_snapshot_id,
    jsonb_build_object(
      'actor_role', CASE WHEN v_actor IS NULL THEN 'system_cron' ELSE 'platform_admin' END,
      'source_key', p_source_key,
      'category_key', p_category_key,
      'as_of_date', v_as_of,
      'entries_count', v_entries_count,
      'sync_trigger', v_trigger,
      'prev_snapshot_id', v_prev_snapshot_id,
      'note', p_note
    )
  );

  RETURN jsonb_build_object(
    'snapshot_id', v_new_snapshot_id,
    'source_key', p_source_key,
    'category_key', p_category_key,
    'as_of_date', v_as_of,
    'entries_count', v_entries_count,
    'prev_snapshot_id', v_prev_snapshot_id
  );
END;
$$;

-- 5. Drop old 7-arg signature & create 9-arg get_public_external_ranking supporting VN region/province + local_rank
DROP FUNCTION IF EXISTS public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION public.get_public_external_ranking(
  p_source_key TEXT,
  p_category_key TEXT,
  p_search TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0,
  p_rank_min INTEGER DEFAULT NULL,
  p_rank_max INTEGER DEFAULT NULL,
  p_vn_region TEXT DEFAULT NULL,
  p_vn_province_code TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_source JSONB;
  v_target_top_n INT := 500;
  v_snapshot public.external_ranking_snapshots%ROWTYPE;
  v_search_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_search)), '');
  v_limit INT := GREATEST(1, LEAST(COALESCE(p_limit, 50), 100));
  v_offset INT := GREATEST(0, COALESCE(p_offset, 0));
  v_rank_min INT := CASE WHEN p_rank_min IS NOT NULL AND p_rank_min >= 1 THEN p_rank_min ELSE NULL END;
  v_rank_max INT := CASE WHEN p_rank_max IS NOT NULL AND p_rank_max >= 1 THEN p_rank_max ELSE NULL END;
  v_vn_region TEXT := CASE
    WHEN LOWER(btrim(COALESCE(p_vn_region, ''))) IN ('north', 'central', 'south')
      THEN LOWER(btrim(p_vn_region))
    ELSE NULL
  END;
  v_vn_province TEXT := NULLIF(LOWER(btrim(COALESCE(p_vn_province_code, ''))), '');
  v_has_geo_filter BOOLEAN := (v_vn_region IS NOT NULL OR v_vn_province IS NOT NULL);
  v_snapshot_total INT := 0;
  v_filtered_total INT := 0;
  v_entries JSONB := '[]'::jsonb;
BEGIN
  SELECT to_jsonb(src), src.target_top_n
  INTO v_source, v_target_top_n
  FROM (
    SELECT
      s.source_key, s.display_name, s.system_code, s.region_scope,
      s.metric_type, s.metric_label, s.source_url, s.sync_mode,
      s.supported_categories, s.methodology_vi, s.is_active,
      s.display_order, s.target_top_n, s.last_synced_at, s.last_status, s.last_error
    FROM public.external_ranking_sources s
    WHERE s.source_key = p_source_key
      AND (s.is_active = true OR public.is_platform_admin())
    LIMIT 1
  ) src;

  IF v_source IS NULL THEN
    RETURN jsonb_build_object(
      'source', NULL, 'snapshot', NULL, 'target_top_n', 500,
      'total_entries_count', 0, 'filtered_total_count', 0, 'total_entries', 0,
      'entries', '[]'::jsonb
    );
  END IF;

  SELECT *
  INTO v_snapshot
  FROM public.external_ranking_snapshots snap
  WHERE snap.source_key = p_source_key
    AND snap.category_key = p_category_key
    AND snap.status = 'published'
  ORDER BY snap.as_of_date DESC, snap.synced_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'source', v_source, 'snapshot', NULL, 'target_top_n', COALESCE(v_target_top_n, 500),
      'total_entries_count', 0, 'filtered_total_count', 0, 'total_entries', 0,
      'entries', '[]'::jsonb
    );
  END IF;

  SELECT COUNT(*)::int
  INTO v_snapshot_total
  FROM public.external_ranking_entries e
  WHERE e.snapshot_id = v_snapshot.id;

  SELECT COUNT(*)::int
  INTO v_filtered_total
  FROM public.external_ranking_entries e
  LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
  LEFT JOIN public.vn_provinces vp ON vp.code = COALESCE(p.vn_province_code, e.vn_province_code)
  WHERE e.snapshot_id = v_snapshot.id
    AND (v_rank_min IS NULL OR e.rank >= v_rank_min)
    AND (v_rank_max IS NULL OR e.rank <= v_rank_max)
    AND (v_vn_region IS NULL OR COALESCE(vp.region_code, p.vn_region_code, e.vn_region_code) = v_vn_region)
    AND (v_vn_province IS NULL OR COALESCE(p.vn_province_code, e.vn_province_code) = v_vn_province)
    AND (
      v_search_norm IS NULL
      OR e.player_name_normalized LIKE '%' || v_search_norm || '%'
      OR public.normalize_ranking_player_name(e.club_or_region) LIKE '%' || v_search_norm || '%'
      OR public.normalize_ranking_player_name(vp.name) LIKE '%' || v_search_norm || '%'
      OR (p.id IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p.aliases) AS al WHERE al LIKE '%' || v_search_norm || '%'))
    );

  WITH matched AS (
    SELECT
      e.id, e.snapshot_id, e.pro_player_id, e.rank,
      CASE WHEN v_has_geo_filter THEN ROW_NUMBER() OVER (ORDER BY e.rank ASC)::int ELSE NULL END AS local_rank,
      e.prev_rank, e.rank_delta, e.is_new_entry, e.player_name, e.player_name_normalized,
      e.country_code, e.club_or_region, e.score_value, e.score_delta, e.profile_url,
      COALESCE(p.avatar_url, e.avatar_url) AS avatar_url,
      COALESCE(p.vn_province_code, e.vn_province_code) AS vn_province_code,
      COALESCE(vp.region_code, p.vn_region_code, e.vn_region_code) AS vn_region_code,
      vp.name AS vn_province_name,
      vp.region_name AS vn_region_name,
      e.extra_meta
    FROM public.external_ranking_entries e
    LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
    LEFT JOIN public.vn_provinces vp ON vp.code = COALESCE(p.vn_province_code, e.vn_province_code)
    WHERE e.snapshot_id = v_snapshot.id
      AND (v_rank_min IS NULL OR e.rank >= v_rank_min)
      AND (v_rank_max IS NULL OR e.rank <= v_rank_max)
      AND (v_vn_region IS NULL OR COALESCE(vp.region_code, p.vn_region_code, e.vn_region_code) = v_vn_region)
      AND (v_vn_province IS NULL OR COALESCE(p.vn_province_code, e.vn_province_code) = v_vn_province)
      AND (
        v_search_norm IS NULL
        OR e.player_name_normalized LIKE '%' || v_search_norm || '%'
        OR public.normalize_ranking_player_name(e.club_or_region) LIKE '%' || v_search_norm || '%'
        OR public.normalize_ranking_player_name(vp.name) LIKE '%' || v_search_norm || '%'
        OR (p.id IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p.aliases) AS al WHERE al LIKE '%' || v_search_norm || '%'))
      )
    ORDER BY e.rank ASC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(matched)), '[]'::jsonb)
  INTO v_entries
  FROM matched;

  RETURN jsonb_build_object(
    'source', v_source,
    'snapshot', jsonb_build_object(
      'id', v_snapshot.id,
      'source_key', v_snapshot.source_key,
      'category_key', v_snapshot.category_key,
      'as_of_date', v_snapshot.as_of_date,
      'source_url', v_snapshot.source_url,
      'status', v_snapshot.status,
      'entries_count', v_snapshot.entries_count,
      'sync_trigger', v_snapshot.sync_trigger,
      'synced_at', v_snapshot.synced_at,
      'note', v_snapshot.note
    ),
    'target_top_n', COALESCE(v_target_top_n, 500),
    'total_entries_count', v_snapshot_total,
    'filtered_total_count', v_filtered_total,
    'total_entries', v_filtered_total,
    'entries', v_entries
  );
END;
$$;

-- 6. New public RPC: Vietnam 3-region & 34-province geo distribution summary
CREATE OR REPLACE FUNCTION public.get_vn_ranking_geo_summary(
  p_source_key TEXT,
  p_category_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_snapshot_id UUID;
  v_total INT := 0;
  v_north INT := 0;
  v_central INT := 0;
  v_south INT := 0;
  v_unassigned INT := 0;
  v_provinces JSONB := '[]'::jsonb;
BEGIN
  SELECT snap.id
  INTO v_snapshot_id
  FROM public.external_ranking_snapshots snap
  WHERE snap.source_key = p_source_key
    AND snap.category_key = p_category_key
    AND snap.status = 'published'
  ORDER BY snap.as_of_date DESC, snap.synced_at DESC
  LIMIT 1;

  IF v_snapshot_id IS NOT NULL THEN
    WITH resolved AS (
      SELECT
        e.rank,
        e.player_name,
        COALESCE(p.vn_province_code, e.vn_province_code) AS prov_code,
        COALESCE(vp.region_code, p.vn_region_code, e.vn_region_code) AS reg_code
      FROM public.external_ranking_entries e
      LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
      LEFT JOIN public.vn_provinces vp ON vp.code = COALESCE(p.vn_province_code, e.vn_province_code)
      WHERE e.snapshot_id = v_snapshot_id
    )
    SELECT
      COUNT(*)::int,
      COUNT(*) FILTER (WHERE reg_code = 'north')::int,
      COUNT(*) FILTER (WHERE reg_code = 'central')::int,
      COUNT(*) FILTER (WHERE reg_code = 'south')::int,
      COUNT(*) FILTER (WHERE reg_code IS NULL)::int
    INTO v_total, v_north, v_central, v_south, v_unassigned
    FROM resolved;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
  INTO v_provinces
  FROM (
    SELECT
      vp.code,
      vp.name,
      vp.region_code,
      vp.region_name,
      vp.aliases,
      COALESCE(agg.player_count, 0)::int AS player_count,
      agg.top_player_name,
      agg.top_player_rank
    FROM public.vn_provinces vp
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::int AS player_count,
        (ARRAY_AGG(e.player_name ORDER BY e.rank ASC))[1] AS top_player_name,
        MIN(e.rank)::int AS top_player_rank
      FROM public.external_ranking_entries e
      LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
      WHERE e.snapshot_id = v_snapshot_id
        AND COALESCE(p.vn_province_code, e.vn_province_code) = vp.code
    ) agg ON v_snapshot_id IS NOT NULL
    ORDER BY COALESCE(agg.player_count, 0) DESC, vp.display_order ASC
  ) row_data;

  RETURN jsonb_build_object(
    'source_key', p_source_key,
    'category_key', p_category_key,
    'total_entries', v_total,
    'regions', jsonb_build_object(
      'north', v_north,
      'central', v_central,
      'south', v_south,
      'unassigned', v_unassigned
    ),
    'provinces', v_provinces
  );
END;
$$;

-- 7. Update admin_get_external_ranking_coverage to include geo_tagged_count
CREATE OR REPLACE FUNCTION public.admin_get_external_ranking_coverage()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      s.source_key,
      s.display_name,
      s.region_scope,
      s.metric_type,
      s.is_active,
      cat.category_key,
      s.target_top_n,
      COALESCE(agg.published_entries_count, 0)::int AS published_entries_count,
      COALESCE(agg.avatars_filled_count, 0)::int AS avatars_filled_count,
      COALESCE(agg.geo_tagged_count, 0)::int AS geo_tagged_count,
      GREATEST(s.target_top_n - COALESCE(agg.published_entries_count, 0)::int, 0)::int AS missing_to_target,
      snap.as_of_date,
      snap.synced_at,
      s.last_status,
      s.last_error
    FROM public.external_ranking_sources s
    CROSS JOIN LATERAL unnest(s.supported_categories) WITH ORDINALITY AS cat(category_key, cat_ord)
    LEFT JOIN LATERAL (
      SELECT sn.id, sn.as_of_date, sn.synced_at
      FROM public.external_ranking_snapshots sn
      WHERE sn.source_key = s.source_key
        AND sn.category_key = cat.category_key
        AND sn.status = 'published'
      ORDER BY sn.as_of_date DESC, sn.synced_at DESC
      LIMIT 1
    ) snap ON true
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::int AS published_entries_count,
        COUNT(*) FILTER (
          WHERE NULLIF(btrim(COALESCE(p.avatar_url, e.avatar_url, '')), '') IS NOT NULL
        )::int AS avatars_filled_count,
        COUNT(*) FILTER (
          WHERE COALESCE(p.vn_province_code, e.vn_province_code) IS NOT NULL
        )::int AS geo_tagged_count
      FROM public.external_ranking_entries e
      LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
      WHERE e.snapshot_id = snap.id
    ) agg ON snap.id IS NOT NULL
    ORDER BY s.display_order ASC, cat.cat_ord ASC
  ) row_data;

  RETURN jsonb_build_object('items', v_items);
END;
$$;

-- 8. Update admin_list_external_pro_players to expose vn_province_code, vn_region_code, location_locked
CREATE OR REPLACE FUNCTION public.admin_list_external_pro_players(
  p_filter TEXT DEFAULT 'missing',
  p_search TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 100,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_filter TEXT := COALESCE(NULLIF(LOWER(TRIM(p_filter)), ''), 'missing');
  v_search_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_search)), '');
  v_limit INT := GREATEST(1, LEAST(COALESCE(p_limit, 100), 200));
  v_offset INT := GREATEST(0, COALESCE(p_offset, 0));
  v_total INT := 0;
  v_missing_count INT := 0;
  v_with_avatar_count INT := 0;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;
  SELECT
    COUNT(*) FILTER (WHERE NULLIF(btrim(COALESCE(avatar_url, '')), '') IS NULL)::int,
    COUNT(*) FILTER (WHERE NULLIF(btrim(COALESCE(avatar_url, '')), '') IS NOT NULL)::int
  INTO v_missing_count, v_with_avatar_count
  FROM public.external_pro_players;

  WITH ranked AS (
    SELECT
      p.id, p.canonical_name, p.name_normalized, p.aliases, p.country_code,
      p.avatar_url, p.avatar_storage_path, p.avatar_source, p.avatar_locked, p.avatar_updated_at,
      p.avatar_candidates, p.avatar_discovery_status, p.avatar_last_attempt_at,
      p.avatar_attempt_count, p.avatar_next_retry_at,
      p.vn_province_code, p.vn_region_code, p.location_locked,
      p.profile_links,
      MIN(e.rank) FILTER (WHERE snap.status = 'published') AS best_rank,
      COUNT(e.id) FILTER (WHERE snap.status = 'published')::int AS appearances_count,
      ARRAY_REMOVE(ARRAY_AGG(DISTINCT src.region_scope) FILTER (WHERE snap.status = 'published'), NULL) AS region_scopes,
      (SELECT src2.display_name FROM public.external_ranking_entries e2 JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id JOIN public.external_ranking_sources src2 ON src2.source_key = s2.source_key WHERE e2.pro_player_id = p.id AND s2.status = 'published' ORDER BY e2.rank ASC, s2.as_of_date DESC LIMIT 1) AS top_source_name,
      (SELECT e2.club_or_region FROM public.external_ranking_entries e2 JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id WHERE e2.pro_player_id = p.id AND s2.status = 'published' ORDER BY (e2.club_or_region IS NOT NULL) DESC, e2.rank ASC LIMIT 1) AS top_club_or_region
    FROM public.external_pro_players p
    LEFT JOIN public.external_ranking_entries e ON e.pro_player_id = p.id
    LEFT JOIN public.external_ranking_snapshots snap ON snap.id = e.snapshot_id
    LEFT JOIN public.external_ranking_sources src ON src.source_key = snap.source_key
    GROUP BY p.id
  ),
  filtered AS (
    SELECT * FROM ranked r
    WHERE (v_filter = 'all' OR (v_filter = 'missing' AND NULLIF(btrim(COALESCE(r.avatar_url, '')), '') IS NULL) OR (v_filter IN ('vietnam', 'asia', 'world') AND v_filter = ANY(COALESCE(r.region_scopes, '{}'::text[]))))
      AND (v_search_norm IS NULL OR r.name_normalized LIKE '%' || v_search_norm || '%' OR EXISTS (SELECT 1 FROM unnest(r.aliases) AS al WHERE al LIKE '%' || v_search_norm || '%'))
  )
  SELECT COUNT(*)::int INTO v_total FROM filtered;

  WITH ranked AS (
    SELECT
      p.id, p.canonical_name, p.name_normalized, p.aliases, p.country_code,
      p.avatar_url, p.avatar_storage_path, p.avatar_source, p.avatar_locked, p.avatar_updated_at,
      p.avatar_candidates, p.avatar_discovery_status, p.avatar_last_attempt_at,
      p.avatar_attempt_count, p.avatar_next_retry_at,
      p.vn_province_code, p.vn_region_code, p.location_locked,
      p.profile_links,
      MIN(e.rank) FILTER (WHERE snap.status = 'published') AS best_rank,
      COUNT(e.id) FILTER (WHERE snap.status = 'published')::int AS appearances_count,
      ARRAY_REMOVE(ARRAY_AGG(DISTINCT src.region_scope) FILTER (WHERE snap.status = 'published'), NULL) AS region_scopes,
      (SELECT src2.display_name FROM public.external_ranking_entries e2 JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id JOIN public.external_ranking_sources src2 ON src2.source_key = s2.source_key WHERE e2.pro_player_id = p.id AND s2.status = 'published' ORDER BY e2.rank ASC, s2.as_of_date DESC LIMIT 1) AS top_source_name,
      (SELECT e2.club_or_region FROM public.external_ranking_entries e2 JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id WHERE e2.pro_player_id = p.id AND s2.status = 'published' ORDER BY (e2.club_or_region IS NOT NULL) DESC, e2.rank ASC LIMIT 1) AS top_club_or_region
    FROM public.external_pro_players p
    LEFT JOIN public.external_ranking_entries e ON e.pro_player_id = p.id
    LEFT JOIN public.external_ranking_snapshots snap ON snap.id = e.snapshot_id
    LEFT JOIN public.external_ranking_sources src ON src.source_key = snap.source_key
    GROUP BY p.id
  ),
  filtered AS (
    SELECT * FROM ranked r
    WHERE (v_filter = 'all' OR (v_filter = 'missing' AND NULLIF(btrim(COALESCE(r.avatar_url, '')), '') IS NULL) OR (v_filter IN ('vietnam', 'asia', 'world') AND v_filter = ANY(COALESCE(r.region_scopes, '{}'::text[]))))
      AND (v_search_norm IS NULL OR r.name_normalized LIKE '%' || v_search_norm || '%' OR EXISTS (SELECT 1 FROM unnest(r.aliases) AS al WHERE al LIKE '%' || v_search_norm || '%'))
  ),
  paged AS (
    SELECT * FROM filtered
    ORDER BY (NULLIF(btrim(COALESCE(avatar_url, '')), '') IS NULL) DESC, best_rank ASC NULLS LAST, appearances_count DESC, canonical_name ASC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(paged)), '[]'::jsonb) INTO v_items FROM paged;

  RETURN jsonb_build_object('total', v_total, 'missing_count', v_missing_count, 'with_avatar_count', v_with_avatar_count, 'items', v_items);
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_external_ranking(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_vn_ranking_geo_summary(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_vn_ranking_geo_summary(TEXT, TEXT) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_get_external_ranking_coverage() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_external_ranking_coverage() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_external_pro_players(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_external_pro_players(TEXT, TEXT, INTEGER, INTEGER) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
