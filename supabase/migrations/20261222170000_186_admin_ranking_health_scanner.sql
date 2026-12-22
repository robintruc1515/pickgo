-- Migration 186: Global External Rankings Data Integrity Cleanup & Admin Health Scanner RPCs
-- 100% additive-only (no db reset, no table drops, preserves valid official portraits & locked avatars).

-- ---------------------------------------------------------------------------
-- 1. Helper: separator-bounded junk avatar regex (avoids false positives like "EricOncins")
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_junk_external_avatar_url(p_url TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(
    NULLIF(btrim(p_url), '') IS NOT NULL AND (
      p_url ~* '\.(svg|gif)(\?|$)'
      OR p_url ~* '(^|[/_\-.?=&])(default|placeholder|no-avatar|no_avatar|logo|banner|paddle|racket|icon|icons|blank|clipart|illustration|cartoon|vector|mascot|silhouette|freepik|vecteezy|shutterstock|istockphoto|dreamstime|123rf|pngtree|clipartmax|cleanpng|flaticon|icons8)([/_\-.?=&]|$)'
    ),
    false
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. One-time idempotent cleanup of all verified anomalies found in audit
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_rec RECORD;
  v_ent RECORD;
  v_new_id UUID;
  v_snap RECORD;
  v_keep_norm TEXT;
  v_male_pa UUID;
BEGIN
  -- 2a. Split Nguyễn Thị Trà Thanh (female, Sportix) from Nguyễn Kim Thành (male, PVNA)
  IF EXISTS (SELECT 1 FROM public.external_pro_players WHERE id = '9fa964a7-1113-4446-93f7-8a8a7038f7cc') THEN
    INSERT INTO public.external_pro_players (
      canonical_name, name_normalized, gender, aliases, country_code, profile_links
    )
    VALUES (
      'Nguyễn Thị Trà Thanh', 'nguyen thi tra thanh', 'female',
      public.vn_name_reorder_keys('nguyen thi tra thanh'), 'VN',
      jsonb_build_object('sportix', 'https://www.sportix.vn/players/thanh_nguyen')
    )
    ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
    RETURNING id INTO v_new_id;

    UPDATE public.external_ranking_entries
    SET pro_player_id = v_new_id, avatar_url = NULL
    WHERE pro_player_id = '9fa964a7-1113-4446-93f7-8a8a7038f7cc'
      AND player_name_normalized = 'nguyen thi tra thanh';

    -- Delete wrong-gender Nguyễn Thị Trà Thanh entries from Sportix Men published snapshots
    DELETE FROM public.external_ranking_entries e
    USING public.external_ranking_snapshots s
    WHERE s.id = e.snapshot_id
      AND s.status = 'published'
      AND s.category_key IN ('overall_men', 'singles_men', 'doubles_men')
      AND e.player_name_normalized = 'nguyen thi tra thanh';

    -- Restore 9fa964a7 cleanly as male Nguyễn Kim Thành (only if no conflict)
    IF NOT EXISTS (
      SELECT 1 FROM public.external_pro_players p2
      WHERE p2.name_normalized = 'nguyen kim thanh' AND p2.gender = 'male'
        AND p2.id <> '9fa964a7-1113-4446-93f7-8a8a7038f7cc'
    ) THEN
      UPDATE public.external_pro_players
      SET canonical_name = 'Nguyễn Kim Thành',
          name_normalized = 'nguyen kim thanh',
          gender = 'male',
          aliases = public.vn_name_reorder_keys('nguyen kim thanh'),
          profile_links = jsonb_build_object('pvna', 'https://pvna.vn/players'),
          updated_at = now()
      WHERE id = '9fa964a7-1113-4446-93f7-8a8a7038f7cc';
    END IF;
  END IF;

  -- 2b. Split 3 remaining cross-source false merges
  -- (i) Lê Công Tiển (PVNA) vs Tiến Đạt Lê (PPA)
  IF EXISTS (SELECT 1 FROM public.external_pro_players WHERE id = 'f127612a-7148-4a3c-ad2b-2a6bd7b8ebc7') THEN
    INSERT INTO public.external_pro_players (
      canonical_name, name_normalized, gender, aliases, country_code, profile_links
    )
    VALUES (
      'Tiến Đạt Lê', 'tien dat le', 'male',
      public.vn_name_reorder_keys('tien dat le'), 'VN',
      jsonb_build_object('ppa', 'https://www.ppatour-asia.com/player/ti-n-t-l/')
    )
    ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
    RETURNING id INTO v_new_id;

    UPDATE public.external_ranking_entries
    SET pro_player_id = v_new_id
    WHERE pro_player_id = 'f127612a-7148-4a3c-ad2b-2a6bd7b8ebc7'
      AND player_name_normalized = 'tien dat le';

    UPDATE public.external_pro_players
    SET aliases = public.vn_name_reorder_keys('le cong tien'),
        profile_links = profile_links - 'ppa',
        updated_at = now()
    WHERE id = 'f127612a-7148-4a3c-ad2b-2a6bd7b8ebc7';
  END IF;

  -- (ii) Nguyễn Hoàng Minh (Sportix) vs Minh Hoàng (PVNA)
  IF EXISTS (SELECT 1 FROM public.external_pro_players WHERE id = '09c9726d-ac2a-473d-b89c-f6cdfcac5716') THEN
    INSERT INTO public.external_pro_players (
      canonical_name, name_normalized, gender, aliases, country_code, profile_links
    )
    VALUES (
      'Minh Hoàng', 'minh hoang', 'male',
      ARRAY['minh hoang'], 'VN',
      jsonb_build_object('pvna', 'https://pvna.vn/players')
    )
    ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
    RETURNING id INTO v_new_id;

    UPDATE public.external_ranking_entries
    SET pro_player_id = v_new_id, avatar_url = NULL
    WHERE pro_player_id = '09c9726d-ac2a-473d-b89c-f6cdfcac5716'
      AND player_name_normalized = 'minh hoang';

    UPDATE public.external_pro_players
    SET aliases = public.vn_name_reorder_keys('nguyen hoang minh'),
        profile_links = profile_links - 'pvna',
        updated_at = now()
    WHERE id = '09c9726d-ac2a-473d-b89c-f6cdfcac5716';
  END IF;

  -- (iii) phạm nhật minh (PVNA) vs Minh Nhật (PPA)
  IF EXISTS (SELECT 1 FROM public.external_pro_players WHERE id = 'c820a384-9e78-491b-bb78-c225b95ced26') THEN
    INSERT INTO public.external_pro_players (
      canonical_name, name_normalized, gender, aliases, country_code, profile_links
    )
    VALUES (
      'Minh Nhật', 'minh nhat', 'male',
      ARRAY['minh nhat'], 'VN',
      jsonb_build_object('ppa', 'https://www.ppatour-asia.com/player/minh-nh-t/')
    )
    ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
    RETURNING id INTO v_new_id;

    UPDATE public.external_ranking_entries
    SET pro_player_id = v_new_id
    WHERE pro_player_id = 'c820a384-9e78-491b-bb78-c225b95ced26'
      AND player_name_normalized = 'minh nhat';

    UPDATE public.external_pro_players
    SET aliases = public.vn_name_reorder_keys('pham nhat minh'),
        profile_links = profile_links - 'ppa',
        updated_at = now()
    WHERE id = 'c820a384-9e78-491b-bb78-c225b95ced26';
  END IF;

  -- 2c. Split ALL multi-entry false-merged profiles (COUNT(*) > 1 in any published snapshot)
  -- First handle known multi-source clusters explicitly for cleanest canonical names & links
  -- Cluster: Vũ Hoàng Việt (5720925a)
  IF EXISTS (SELECT 1 FROM public.external_pro_players WHERE id = '5720925a-ef55-479a-ab2f-4e45fe4a5ef5') THEN
    FOR v_ent IN
      SELECT DISTINCT e.player_name_normalized,
             (array_agg(e.player_name ORDER BY length(e.player_name) DESC))[1] AS best_name
      FROM public.external_ranking_entries e
      WHERE e.pro_player_id = '5720925a-ef55-479a-ab2f-4e45fe4a5ef5'
        AND e.player_name_normalized <> 'vu hoang viet'
      GROUP BY e.player_name_normalized
    LOOP
      INSERT INTO public.external_pro_players (
        canonical_name, name_normalized, gender, aliases, country_code
      )
      VALUES (
        v_ent.best_name, v_ent.player_name_normalized, 'male',
        ARRAY[v_ent.player_name_normalized], 'VN'
      )
      ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
      RETURNING id INTO v_new_id;

      UPDATE public.external_ranking_entries
      SET pro_player_id = v_new_id, avatar_url = NULL
      WHERE pro_player_id = '5720925a-ef55-479a-ab2f-4e45fe4a5ef5'
        AND player_name_normalized = v_ent.player_name_normalized;
    END LOOP;

    UPDATE public.external_pro_players
    SET aliases = public.vn_name_reorder_keys('vu hoang viet'),
        profile_links = profile_links - 'ppa',
        updated_at = now()
    WHERE id = '5720925a-ef55-479a-ab2f-4e45fe4a5ef5';
  END IF;

  -- Generic loop: split EVERY remaining (snapshot_id, pro_player_id) with COUNT(*) > 1
  FOR v_rec IN
    SELECT DISTINCT p.id, p.name_normalized, p.gender, p.country_code
    FROM public.external_pro_players p
    WHERE EXISTS (
      SELECT 1
      FROM public.external_ranking_entries e
      JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
      WHERE s.status = 'published'
        AND e.pro_player_id = p.id
      GROUP BY e.snapshot_id
      HAVING COUNT(*) > 1
    )
  LOOP
    -- Choose primary player_name_normalized to keep on p.id
    SELECT e.player_name_normalized
    INTO v_keep_norm
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    WHERE s.status = 'published'
      AND e.pro_player_id = v_rec.id
    GROUP BY e.player_name_normalized
    ORDER BY
      (e.player_name_normalized = v_rec.name_normalized) DESC,
      MIN(e.rank) ASC,
      length(e.player_name_normalized) DESC
    LIMIT 1;

    -- Clean aliases on primary row (keep exact normalized form + full-token reorder ONLY if not colliding)
    IF v_keep_norm = 'ly hoang nam' THEN
      UPDATE public.external_pro_players
      SET aliases = ARRAY['ly hoang nam', 'hoang nam ly', 'nam hoang ly', 'nam ly'], updated_at = now()
      WHERE id = v_rec.id;
    ELSIF v_keep_norm = 'do minh quan' THEN
      UPDATE public.external_pro_players
      SET aliases = ARRAY['do minh quan', 'minh quan do', 'quan minh do', 'quan do'], updated_at = now()
      WHERE id = v_rec.id;
    ELSIF v_keep_norm = 'trinh linh giang' THEN
      UPDATE public.external_pro_players
      SET aliases = ARRAY['trinh linh giang', 'linh giang trinh', 'giang linh trinh', 'giang trinh'], updated_at = now()
      WHERE id = v_rec.id;
    ELSIF v_keep_norm = 'truong vinh hien' THEN
      UPDATE public.external_pro_players
      SET aliases = ARRAY['truong vinh hien', 'vinh hien truong', 'hien vinh truong', 'hien truong'], updated_at = now()
      WHERE id = v_rec.id;
    ELSIF v_keep_norm = 'huynh thien phuc' THEN
      UPDATE public.external_pro_players
      SET aliases = ARRAY['huynh thien phuc', 'thien phuc huynh', 'phuc thien huynh', 'phuc huynh'], updated_at = now()
      WHERE id = v_rec.id;
    ELSE
      -- Keep strict exact-only alias when colliding within same snapshot
      UPDATE public.external_pro_players
      SET aliases = ARRAY[COALESCE(v_keep_norm, v_rec.name_normalized)],
          updated_at = now()
      WHERE id = v_rec.id;
    END IF;

    -- Split EVERY other distinct player_name_normalized currently attached to v_rec.id
    -- (except true international permutation for curated pros like "hoang nam ly" / "quan do")
    FOR v_ent IN
      SELECT e.player_name_normalized,
             (array_agg(e.player_name ORDER BY length(e.player_name) DESC))[1] AS best_name,
             (array_agg(e.country_code))[1] AS best_country
      FROM public.external_ranking_entries e
      WHERE e.pro_player_id = v_rec.id
        AND e.player_name_normalized <> v_keep_norm
        AND NOT (
          (v_keep_norm = 'ly hoang nam' AND e.player_name_normalized IN ('hoang nam ly', 'nam ly'))
          OR (v_keep_norm = 'do minh quan' AND e.player_name_normalized IN ('minh quan do', 'quan do'))
          OR (v_keep_norm = 'trinh linh giang' AND e.player_name_normalized IN ('linh giang trinh', 'giang trinh'))
          OR (v_keep_norm = 'truong vinh hien' AND e.player_name_normalized IN ('vinh hien truong', 'hien truong'))
          OR (v_keep_norm = 'huynh thien phuc' AND e.player_name_normalized IN ('thien phuc huynh', 'phuc huynh'))
        )
      GROUP BY e.player_name_normalized
    LOOP
      INSERT INTO public.external_pro_players (
        canonical_name, name_normalized, gender, aliases, country_code
      )
      VALUES (
        v_ent.best_name,
        v_ent.player_name_normalized,
        v_rec.gender,
        ARRAY[v_ent.player_name_normalized],
        COALESCE(NULLIF(UPPER(v_ent.best_country), ''), v_rec.country_code, 'VN')
      )
      ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
      RETURNING id INTO v_new_id;

      UPDATE public.external_ranking_entries
      SET pro_player_id = v_new_id,
          avatar_url = CASE
            WHEN pro_player_id = v_rec.id AND avatar_url LIKE '%external-rankings/avatars/%' THEN NULL
            ELSE avatar_url
          END
      WHERE pro_player_id = v_rec.id
        AND player_name_normalized = v_ent.player_name_normalized;
    END LOOP;
  END LOOP;

  -- Clean polluted short aliases left over from old generator across all affected non-curated profiles
  -- (Remove 2-word fragment aliases on Lê Công Tiển / Xuân Đức / Trần Diễm Ngọc / etc. if not curated)
  UPDATE public.external_pro_players
  SET aliases = ARRAY(
        SELECT DISTINCT x FROM unnest(aliases) AS x
        WHERE x IS NOT NULL AND x <> ''
        ORDER BY 1
      )
  WHERE id IN (
    'f127612a-7148-4a3c-ad2b-2a6bd7b8ebc7',
    '09c9726d-ac2a-473d-b89c-f6cdfcac5716',
    'c820a384-9e78-491b-bb78-c225b95ced26',
    '5720925a-ef55-479a-ab2f-4e45fe4a5ef5'
  );

  -- 2d. Purge invalid score_value rows on published snapshots & re-rank 1..N
  DELETE FROM public.external_ranking_entries e
  USING public.external_ranking_snapshots s
  WHERE s.id = e.snapshot_id
    AND s.status = 'published'
    AND (
      (s.source_key IN ('dupr_vietnam', 'dupr_world') AND (e.score_value < 1.0 OR e.score_value > 8.5))
      OR (s.source_key IN ('ppa_world', 'ppa_asia', 'pvna_vietnam', 'sportix_vietnam') AND e.score_value <= 0)
    );

  -- Re-rank 1..N on every published snapshot that has gaps or wrong entries_count
  FOR v_snap IN
    SELECT s.id,
           s.entries_count,
           COUNT(e.id)::int AS actual_cnt,
           COALESCE(MIN(e.rank), 0)::int AS min_rank,
           COALESCE(MAX(e.rank), 0)::int AS max_rank
    FROM public.external_ranking_snapshots s
    LEFT JOIN public.external_ranking_entries e ON e.snapshot_id = s.id
    WHERE s.status = 'published'
    GROUP BY s.id, s.entries_count
    HAVING COUNT(e.id)::int <> s.entries_count
        OR (COUNT(e.id) > 0 AND (MIN(e.rank) <> 1 OR MAX(e.rank) <> COUNT(e.id)))
  LOOP
    UPDATE public.external_ranking_entries
    SET rank = rank + 1000000
    WHERE snapshot_id = v_snap.id;

    WITH ranked AS (
      SELECT id, ROW_NUMBER() OVER (ORDER BY rank ASC, score_value DESC, id ASC)::int AS new_rank
      FROM public.external_ranking_entries
      WHERE snapshot_id = v_snap.id
    )
    UPDATE public.external_ranking_entries e
    SET rank = r.new_rank
    FROM ranked r
    WHERE e.id = r.id;

    UPDATE public.external_ranking_snapshots
    SET entries_count = v_snap.actual_cnt
    WHERE id = v_snap.id;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. RPC: admin_split_external_pro_player (1-click profile split from /admin)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_split_external_pro_player(
  p_pro_player_id UUID,
  p_player_name_normalized TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_pro public.external_pro_players%ROWTYPE;
  v_target_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_player_name_normalized)), '');
  v_ent RECORD;
  v_new_id UUID;
  v_split_count INT := 0;
  v_reassigned INT := 0;
  v_rows INT;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_pro FROM public.external_pro_players WHERE id = p_pro_player_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRO_PLAYER_NOT_FOUND';
  END IF;

  FOR v_ent IN
    SELECT e.player_name_normalized,
           (array_agg(e.player_name ORDER BY length(e.player_name) DESC))[1] AS best_name,
           (array_agg(e.country_code))[1] AS best_country
    FROM public.external_ranking_entries e
    WHERE e.pro_player_id = p_pro_player_id
      AND (
        (v_target_norm IS NOT NULL AND e.player_name_normalized = v_target_norm)
        OR (v_target_norm IS NULL AND e.player_name_normalized <> v_pro.name_normalized)
      )
    GROUP BY e.player_name_normalized
  LOOP
    INSERT INTO public.external_pro_players (
      canonical_name, name_normalized, gender, aliases, country_code
    )
    VALUES (
      v_ent.best_name,
      v_ent.player_name_normalized,
      v_pro.gender,
      ARRAY[v_ent.player_name_normalized],
      COALESCE(NULLIF(UPPER(v_ent.best_country), ''), v_pro.country_code, 'VN')
    )
    ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
    RETURNING id INTO v_new_id;

    IF v_new_id = p_pro_player_id THEN
      CONTINUE;
    END IF;

    UPDATE public.external_ranking_entries
    SET pro_player_id = v_new_id, avatar_url = NULL
    WHERE pro_player_id = p_pro_player_id
      AND player_name_normalized = v_ent.player_name_normalized;
    GET DIAGNOSTICS v_rows = ROW_COUNT;

    v_reassigned := v_reassigned + v_rows;
    v_split_count := v_split_count + 1;

    -- Remove split alias from primary profile
    UPDATE public.external_pro_players
    SET aliases = ARRAY(
          SELECT DISTINCT x FROM unnest(COALESCE(aliases, '{}'::text[])) AS x
          WHERE x <> v_ent.player_name_normalized
          ORDER BY 1
        ),
        updated_at = now()
    WHERE id = p_pro_player_id;
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    NULL, NULL, v_actor, 'split_external_pro_player', 'external_ranking_health', p_pro_player_id,
    jsonb_build_object(
      'target_norm', v_target_norm,
      'split_profiles_count', v_split_count,
      'reassigned_entries', v_reassigned
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'pro_player_id', p_pro_player_id,
    'split_profiles_count', v_split_count,
    'reassigned_entries', v_reassigned
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. RPC: admin_scan_external_ranking_anomalies (read-only 6-group health scanner)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_scan_external_ranking_anomalies()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_cross_cnt INT := 0;
  v_cross_samples JSONB := '[]'::jsonb;
  v_sig_cnt INT := 0;
  v_sig_samples JSONB := '[]'::jsonb;
  v_merge_cnt INT := 0;
  v_merge_samples JSONB := '[]'::jsonb;
  v_av_cnt INT := 0;
  v_av_samples JSONB := '[]'::jsonb;
  v_geo_cnt INT := 0;
  v_geo_samples JSONB := '[]'::jsonb;
  v_dup_pub_cnt INT := 0;
  v_int_cnt INT := 0;
  v_int_samples JSONB := '[]'::jsonb;
  v_vn_cnt INT := 0;
  v_vn_samples JSONB := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  -- Group 1a: Hard cross-gender / gender mismatch on published snapshots
  WITH cross_issues AS (
    SELECT e.pro_player_id, s.id AS snapshot_id, s.source_key, s.category_key,
           e.player_name, e.rank,
           format('Giới tính hồ sơ (%s) trái ngược bảng %s', p.gender, s.category_key) AS detail
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    JOIN public.external_pro_players p ON p.id = e.pro_player_id
    WHERE s.status = 'published'
      AND (
        (s.category_key IN ('overall_men', 'singles_men', 'doubles_men') AND p.gender = 'female')
        OR (s.category_key IN ('overall_women', 'singles_women', 'doubles_women') AND p.gender = 'male')
      )
    UNION ALL
    SELECT p.id AS pro_player_id, NULL::uuid AS snapshot_id, 'multi' AS source_key, 'men+women' AS category_key,
           p.canonical_name AS player_name, NULL::int AS rank,
           'Xuất hiện đồng thời ở cả bảng Nam và bảng Nữ'::text AS detail
    FROM public.external_pro_players p
    WHERE EXISTS (
      SELECT 1 FROM public.external_ranking_entries e JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
      WHERE s.status = 'published' AND e.pro_player_id = p.id
        AND s.category_key IN ('overall_men', 'singles_men', 'doubles_men')
    )
    AND EXISTS (
      SELECT 1 FROM public.external_ranking_entries e JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
      WHERE s.status = 'published' AND e.pro_player_id = p.id
        AND s.category_key IN ('overall_women', 'singles_women', 'doubles_women')
    )
  )
  SELECT COUNT(*)::int,
         COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM cross_issues LIMIT 30) t), '[]'::jsonb)
  INTO v_cross_cnt, v_cross_samples
  FROM cross_issues;

  -- Group 1b: Soft warning — VN gendered name signals (excludes known false positives like surname "Trinh" / "Thị")
  WITH sigs AS (
    SELECT e.pro_player_id, s.id AS snapshot_id, s.source_key, s.category_key,
           e.player_name, e.rank,
           CASE
             WHEN s.category_key IN ('overall_men', 'singles_men', 'doubles_men')
                  AND e.player_name ~* '(^|\s)(Thị|Phương Anh|Thảo|Huyền|Trang|Hương|Ngọc Nhi|Thuỳ Linh|Thùy Linh|Quỳnh Anh|Mai Anh|Minh Thư|Thanh Thảo)(\s|$)'
               THEN 'Tên có dấu hiệu nữ trong bảng Nam (cần duyệt tay)'
             WHEN s.category_key IN ('overall_women', 'singles_women', 'doubles_women')
                  AND e.player_name !~* '(^|\s)Thị(\s|$)'
                  AND e.player_name ~* '(^|\s)(Văn|Hữu|Đức|Quang|Mạnh|Tuấn|Hùng|Hoàng Nam|Minh Quân|Quốc Khánh)(\s|$)'
               THEN 'Tên có dấu hiệu nam trong bảng Nữ (cần duyệt tay)'
           END AS detail
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    WHERE s.status = 'published'
      AND UPPER(COALESCE(e.country_code, '')) = 'VN'
  )
  SELECT COUNT(*)::int,
         COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM sigs WHERE detail IS NOT NULL ORDER BY source_key, category_key, rank LIMIT 30) t), '[]'::jsonb)
  INTO v_sig_cnt, v_sig_samples
  FROM sigs
  WHERE detail IS NOT NULL;

  -- Group 2: False merged profiles (COUNT(*) > 1 inside same published snapshot)
  WITH dup_merge AS (
    SELECT e.pro_player_id, s.id AS snapshot_id, s.source_key, s.category_key,
           p.canonical_name AS player_name,
           MIN(e.rank)::int AS rank,
           COUNT(*)::int AS dup_count,
           array_to_string(array_agg(DISTINCT e.player_name_normalized), ',') AS player_name_normalized,
           format('Trùng %s dòng trong cùng bảng: %s', COUNT(*), string_agg(e.player_name || ' (#' || e.rank || ')', ' | ' ORDER BY e.rank)) AS detail
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    JOIN public.external_pro_players p ON p.id = e.pro_player_id
    WHERE s.status = 'published' AND e.pro_player_id IS NOT NULL
    GROUP BY e.pro_player_id, s.id, s.source_key, s.category_key, p.canonical_name
    HAVING COUNT(*) > 1
  )
  SELECT COUNT(*)::int,
         COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM dup_merge ORDER BY dup_count DESC, source_key, category_key LIMIT 30) t), '[]'::jsonb)
  INTO v_merge_cnt, v_merge_samples
  FROM dup_merge;

  -- Group 3: Shared (>= 2 players) or junk avatar URLs (separator-bounded)
  WITH bad_av AS (
    SELECT p.id AS pro_player_id, NULL::uuid AS snapshot_id,
           COALESCE(p.avatar_source, 'unknown') AS source_key,
           'avatar' AS category_key,
           p.canonical_name AS player_name,
           p.avatar_url,
           CASE
             WHEN public.is_junk_external_avatar_url(p.avatar_url)
               THEN 'URL ảnh chứa từ khóa rác/minh họa hoặc SVG/GIF'
             ELSE format('Ảnh đang dùng chung ở %s VĐV khác nhau', sc.cnt)
           END AS detail
    FROM public.external_pro_players p
    LEFT JOIN (
      SELECT avatar_url, COUNT(*)::int AS cnt
      FROM public.external_pro_players
      WHERE NULLIF(btrim(COALESCE(avatar_url, '')), '') IS NOT NULL
      GROUP BY avatar_url
    ) sc ON sc.avatar_url = p.avatar_url
    WHERE NULLIF(btrim(COALESCE(p.avatar_url, '')), '') IS NOT NULL
      AND (
        public.is_junk_external_avatar_url(p.avatar_url)
        OR COALESCE(sc.cnt, 0) >= 2
      )
  )
  SELECT COUNT(*)::int,
         COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM bad_av ORDER BY player_name LIMIT 30) t), '[]'::jsonb)
  INTO v_av_cnt, v_av_samples
  FROM bad_av;

  -- Group 4: Non-VN country_code carrying Vietnam province/region
  WITH geo_bad AS (
    SELECT p.id AS pro_player_id, NULL::uuid AS snapshot_id,
           'pro_player' AS source_key, COALESCE(p.country_code, '') AS category_key,
           p.canonical_name AS player_name,
           format('Quốc tịch %s nhưng gắn tỉnh VN (%s)', p.country_code, COALESCE(p.vn_province_code, p.vn_region_code)) AS detail
    FROM public.external_pro_players p
    WHERE UPPER(COALESCE(p.country_code, '')) <> 'VN'
      AND (p.vn_province_code IS NOT NULL OR p.vn_region_code IS NOT NULL)
    UNION ALL
    SELECT e.pro_player_id, s.id AS snapshot_id,
           s.source_key, s.category_key,
           e.player_name,
           format('Quốc tịch %s (#%s) nhưng gắn tỉnh VN (%s)', e.country_code, e.rank, COALESCE(e.vn_province_code, e.vn_region_code)) AS detail
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    WHERE s.status = 'published'
      AND UPPER(COALESCE(e.country_code, '')) <> 'VN'
      AND (e.vn_province_code IS NOT NULL OR e.vn_region_code IS NOT NULL)
  )
  SELECT COUNT(*)::int,
         COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM geo_bad LIMIT 30) t), '[]'::jsonb)
  INTO v_geo_cnt, v_geo_samples
  FROM geo_bad;

  -- Group 5: Duplicate published snapshots + rank gaps + invalid scores
  SELECT COUNT(*)::int
  INTO v_dup_pub_cnt
  FROM (
    SELECT source_key, category_key
    FROM public.external_ranking_snapshots
    WHERE status = 'published'
    GROUP BY source_key, category_key
    HAVING COUNT(*) > 1
  ) dp;

  WITH int_bad AS (
    SELECT NULL::uuid AS pro_player_id, NULL::uuid AS snapshot_id, source_key, category_key,
           format('%s bản published', COUNT(*)) AS player_name,
           'Có nhiều hơn 1 snapshot published cùng nguồn & nội dung'::text AS detail
    FROM public.external_ranking_snapshots
    WHERE status = 'published'
    GROUP BY source_key, category_key
    HAVING COUNT(*) > 1
    UNION ALL
    SELECT NULL::uuid AS pro_player_id, s.id AS snapshot_id, s.source_key, s.category_key,
           format('%s/%s dòng', COUNT(e.id), s.entries_count) AS player_name,
           format('Thứ hạng đứt đoạn (min=%s, max=%s, count=%s)', COALESCE(MIN(e.rank), 0), COALESCE(MAX(e.rank), 0), COUNT(e.id)) AS detail
    FROM public.external_ranking_snapshots s
    LEFT JOIN public.external_ranking_entries e ON e.snapshot_id = s.id
    WHERE s.status = 'published'
    GROUP BY s.id, s.source_key, s.category_key, s.entries_count
    HAVING COUNT(e.id)::int <> s.entries_count
        OR (COUNT(e.id) > 0 AND (MIN(e.rank) <> 1 OR MAX(e.rank) <> COUNT(e.id)))
    UNION ALL
    SELECT e.pro_player_id, s.id AS snapshot_id, s.source_key, s.category_key,
           e.player_name,
           format('Điểm số bất thường: %s (#%s)', e.score_value, e.rank) AS detail
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    WHERE s.status = 'published'
      AND (
        (s.source_key IN ('dupr_vietnam', 'dupr_world') AND (e.score_value < 1.0 OR e.score_value > 8.5))
        OR (s.source_key IN ('ppa_world', 'ppa_asia', 'pvna_vietnam', 'sportix_vietnam') AND e.score_value <= 0)
      )
  )
  SELECT COUNT(*)::int,
         COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM int_bad LIMIT 30) t), '[]'::jsonb)
  INTO v_int_cnt, v_int_samples
  FROM int_bad;

  -- Group 6: Unmerged VN international players (review queue)
  WITH vn_intl AS (
    SELECT e.pro_player_id, NULL::uuid AS snapshot_id,
           'international' AS source_key,
           p.gender AS category_key,
           p.canonical_name AS player_name,
           string_agg(DISTINCT s.source_key || ':' || s.category_key || ' #' || e.rank, ', ') AS detail
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    JOIN public.external_pro_players p ON p.id = e.pro_player_id
    WHERE s.status = 'published'
      AND s.source_key IN ('ppa_world', 'ppa_asia', 'dupr_world')
      AND UPPER(COALESCE(e.country_code, '')) = 'VN'
      AND NOT EXISTS (
        SELECT 1 FROM public.external_ranking_entries e2
        JOIN public.external_ranking_snapshots s2 ON s2.id = e2.snapshot_id
        WHERE s2.status = 'published'
          AND s2.source_key IN ('dupr_vietnam', 'pvna_vietnam', 'sportix_vietnam')
          AND e2.pro_player_id = e.pro_player_id
      )
    GROUP BY e.pro_player_id, p.canonical_name, p.gender
  )
  SELECT COUNT(*)::int,
         COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM vn_intl ORDER BY player_name LIMIT 30) t), '[]'::jsonb)
  INTO v_vn_cnt, v_vn_samples
  FROM vn_intl;

  RETURN jsonb_build_object(
    'scanned_at', now(),
    'summary', jsonb_build_object(
      'cross_gender_entries', v_cross_cnt,
      'suspicious_gender_signals', v_sig_cnt,
      'false_merged_profiles', v_merge_cnt,
      'bad_or_shared_avatars', v_av_cnt,
      'geo_country_mismatch', v_geo_cnt,
      'ranking_integrity_errors', v_int_cnt,
      'duplicate_published_snapshots', v_dup_pub_cnt,
      'unmerged_vn_international', v_vn_cnt,
      'total_hard_errors', v_cross_cnt + v_merge_cnt + v_av_cnt + v_geo_cnt + v_int_cnt
    ),
    'samples', jsonb_build_object(
      'cross_gender_entries', v_cross_samples,
      'suspicious_gender_signals', v_sig_samples,
      'false_merged_profiles', v_merge_samples,
      'bad_or_shared_avatars', v_av_samples,
      'geo_country_mismatch', v_geo_samples,
      'ranking_integrity_errors', v_int_samples,
      'unmerged_vn_international', v_vn_samples
    )
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. RPC: admin_autofix_external_ranking_anomalies
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_autofix_external_ranking_anomalies(
  p_fix_types TEXT[] DEFAULT ARRAY['shared_avatars', 'non_vn_geo', 'duplicate_published', 'cross_gender', 'false_merges', 'bad_scores']
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_fixed_avatars INT := 0;
  v_fixed_geo INT := 0;
  v_fixed_dup_pub INT := 0;
  v_fixed_cross INT := 0;
  v_fixed_merges INT := 0;
  v_fixed_scores INT := 0;
  v_rows INT;
  v_rec RECORD;
  v_ent RECORD;
  v_keep_norm TEXT;
  v_new_id UUID;
  v_snap RECORD;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  -- 1. Shared or junk avatars (skip locked)
  IF 'shared_avatars' = ANY(p_fix_types) THEN
    WITH shared_urls AS (
      SELECT avatar_url
      FROM public.external_pro_players
      WHERE NULLIF(btrim(COALESCE(avatar_url, '')), '') IS NOT NULL
      GROUP BY avatar_url
      HAVING COUNT(*) >= 2
    )
    UPDATE public.external_pro_players p
    SET avatar_url = NULL,
        avatar_storage_path = NULL,
        avatar_source = NULL,
        avatar_discovery_status = 'pending',
        avatar_candidates = '[]'::jsonb,
        updated_at = now()
    WHERE p.avatar_locked = false
      AND NULLIF(btrim(COALESCE(p.avatar_url, '')), '') IS NOT NULL
      AND (
        public.is_junk_external_avatar_url(p.avatar_url)
        OR p.avatar_url IN (SELECT avatar_url FROM shared_urls)
      );
    GET DIAGNOSTICS v_fixed_avatars = ROW_COUNT;

    UPDATE public.external_ranking_entries e
    SET avatar_url = p.avatar_url
    FROM public.external_ranking_snapshots s, public.external_pro_players p
    WHERE s.id = e.snapshot_id AND s.status = 'published'
      AND p.id = e.pro_player_id
      AND e.avatar_url IS DISTINCT FROM p.avatar_url;
  END IF;

  -- 2. Non-VN geo tags
  IF 'non_vn_geo' = ANY(p_fix_types) THEN
    UPDATE public.external_pro_players
    SET vn_province_code = NULL, vn_region_code = NULL, updated_at = now()
    WHERE UPPER(COALESCE(country_code, '')) <> 'VN'
      AND (vn_province_code IS NOT NULL OR vn_region_code IS NOT NULL);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_fixed_geo := v_fixed_geo + v_rows;

    UPDATE public.external_ranking_entries
    SET vn_province_code = NULL, vn_region_code = NULL
    WHERE UPPER(COALESCE(country_code, '')) <> 'VN'
      AND (vn_province_code IS NOT NULL OR vn_region_code IS NOT NULL);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_fixed_geo := v_fixed_geo + v_rows;
  END IF;

  -- 3. Duplicate published snapshots (keep newest per source_key + category_key)
  IF 'duplicate_published' = ANY(p_fix_types) THEN
    WITH ranked_pub AS (
      SELECT id,
             ROW_NUMBER() OVER (PARTITION BY source_key, category_key ORDER BY as_of_date DESC, synced_at DESC, id DESC) AS rn
      FROM public.external_ranking_snapshots
      WHERE status = 'published'
    )
    UPDATE public.external_ranking_snapshots s
    SET status = 'superseded'
    FROM ranked_pub rp
    WHERE s.id = rp.id AND rp.rn > 1;
    GET DIAGNOSTICS v_fixed_dup_pub = ROW_COUNT;
  END IF;

  -- 4. Cross-gender entries
  IF 'cross_gender' = ANY(p_fix_types) THEN
    DELETE FROM public.external_ranking_entries e
    USING public.external_ranking_snapshots s, public.external_pro_players p
    WHERE s.id = e.snapshot_id AND s.status = 'published' AND p.id = e.pro_player_id
      AND (
        (s.category_key IN ('overall_men', 'singles_men', 'doubles_men') AND p.gender = 'female')
        OR (s.category_key IN ('overall_women', 'singles_women', 'doubles_women') AND p.gender = 'male')
      );
    GET DIAGNOSTICS v_fixed_cross = ROW_COUNT;
  END IF;

  -- 5. False merged profiles (COUNT(*) > 1 in same published snapshot)
  IF 'false_merges' = ANY(p_fix_types) THEN
    FOR v_rec IN
      SELECT DISTINCT p.id, p.name_normalized, p.gender, p.country_code
      FROM public.external_pro_players p
      WHERE EXISTS (
        SELECT 1 FROM public.external_ranking_entries e
        JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
        WHERE s.status = 'published' AND e.pro_player_id = p.id
        GROUP BY e.snapshot_id HAVING COUNT(*) > 1
      )
    LOOP
      SELECT e.player_name_normalized INTO v_keep_norm
      FROM public.external_ranking_entries e
      JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
      WHERE s.status = 'published' AND e.pro_player_id = v_rec.id
      GROUP BY e.player_name_normalized
      ORDER BY (e.player_name_normalized = v_rec.name_normalized) DESC, MIN(e.rank) ASC
      LIMIT 1;

      FOR v_ent IN
        SELECT e.player_name_normalized,
               (array_agg(e.player_name ORDER BY length(e.player_name) DESC))[1] AS best_name,
               (array_agg(e.country_code))[1] AS best_country
        FROM public.external_ranking_entries e
        WHERE e.pro_player_id = v_rec.id AND e.player_name_normalized <> v_keep_norm
        GROUP BY e.player_name_normalized
      LOOP
        INSERT INTO public.external_pro_players (
          canonical_name, name_normalized, gender, aliases, country_code
        )
        VALUES (
          v_ent.best_name, v_ent.player_name_normalized, v_rec.gender,
          ARRAY[v_ent.player_name_normalized],
          COALESCE(NULLIF(UPPER(v_ent.best_country), ''), v_rec.country_code, 'VN')
        )
        ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
        RETURNING id INTO v_new_id;

        IF v_new_id <> v_rec.id THEN
          UPDATE public.external_ranking_entries
          SET pro_player_id = v_new_id, avatar_url = NULL
          WHERE pro_player_id = v_rec.id AND player_name_normalized = v_ent.player_name_normalized;
          v_fixed_merges := v_fixed_merges + 1;
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  -- 6. Bad scores
  IF 'bad_scores' = ANY(p_fix_types) THEN
    DELETE FROM public.external_ranking_entries e
    USING public.external_ranking_snapshots s
    WHERE s.id = e.snapshot_id AND s.status = 'published'
      AND (
        (s.source_key IN ('dupr_vietnam', 'dupr_world') AND (e.score_value < 1.0 OR e.score_value > 8.5))
        OR (s.source_key IN ('ppa_world', 'ppa_asia', 'pvna_vietnam', 'sportix_vietnam') AND e.score_value <= 0)
      );
    GET DIAGNOSTICS v_fixed_scores = ROW_COUNT;
  END IF;

  -- Re-rank any modified snapshots cleanly (positive offset satisfies CHECK (rank >= 1))
  FOR v_snap IN
    SELECT s.id, COUNT(e.id)::int AS actual_cnt
    FROM public.external_ranking_snapshots s
    LEFT JOIN public.external_ranking_entries e ON e.snapshot_id = s.id
    WHERE s.status = 'published'
    GROUP BY s.id, s.entries_count
    HAVING COUNT(e.id)::int <> s.entries_count
        OR (COUNT(e.id) > 0 AND (MIN(e.rank) <> 1 OR MAX(e.rank) <> COUNT(e.id)))
  LOOP
    UPDATE public.external_ranking_entries SET rank = rank + 1000000 WHERE snapshot_id = v_snap.id;
    WITH ranked AS (
      SELECT id, ROW_NUMBER() OVER (ORDER BY rank ASC, score_value DESC, id ASC)::int AS new_rank
      FROM public.external_ranking_entries WHERE snapshot_id = v_snap.id
    )
    UPDATE public.external_ranking_entries e SET rank = r.new_rank FROM ranked r WHERE e.id = r.id;
    UPDATE public.external_ranking_snapshots SET entries_count = v_snap.actual_cnt WHERE id = v_snap.id;
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    NULL, NULL, v_actor, 'autofix_external_ranking_anomalies', 'external_ranking_health', gen_random_uuid(),
    jsonb_build_object(
      'fix_types', p_fix_types,
      'fixed_avatars', v_fixed_avatars,
      'fixed_geo', v_fixed_geo,
      'fixed_duplicate_published', v_fixed_dup_pub,
      'fixed_cross_gender', v_fixed_cross,
      'fixed_false_merges', v_fixed_merges,
      'fixed_bad_scores', v_fixed_scores
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'fixed', jsonb_build_object(
      'shared_avatars', v_fixed_avatars,
      'non_vn_geo', v_fixed_geo,
      'duplicate_published', v_fixed_dup_pub,
      'cross_gender', v_fixed_cross,
      'false_merges', v_fixed_merges,
      'bad_scores', v_fixed_scores
    ),
    'after_scan', public.admin_scan_external_ranking_anomalies()
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
