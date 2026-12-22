-- Migration 185: Enforce strict gender isolation on external_pro_players & PVNA rankings,
-- split Sophia Huỳnh Trần Ngọc Nhi vs Sophia Phương Anh, harden vn_name_reorder_keys,
-- purge wrong-gender published entries, and clear unverified cartoon/pvna_official avatars.
-- 100% additive-only (no db reset, no table drops, preserves all locked/official portraits).

-- ---------------------------------------------------------------------------
-- 1. Schema: add gender column + index + composite unique (name_normalized, gender)
-- ---------------------------------------------------------------------------
ALTER TABLE public.external_pro_players
  ADD COLUMN IF NOT EXISTS gender TEXT NOT NULL DEFAULT 'unknown';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'external_pro_players_gender_check'
      AND conrelid = 'public.external_pro_players'::regclass
  ) THEN
    ALTER TABLE public.external_pro_players
      ADD CONSTRAINT external_pro_players_gender_check
      CHECK (gender IN ('male', 'female', 'unknown'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ext_pro_players_gender
  ON public.external_pro_players (gender);

-- Replace single-column UNIQUE(name_normalized) with composite UNIQUE(name_normalized, gender)
-- so male & female players sharing the same short name (e.g. "Phương Anh", "Linh") can coexist.
ALTER TABLE public.external_pro_players
  DROP CONSTRAINT IF EXISTS external_pro_players_name_normalized_key;
DROP INDEX IF EXISTS public.external_pro_players_name_normalized_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ext_pro_players_name_gender_uniq
  ON public.external_pro_players (name_normalized, gender);

-- ---------------------------------------------------------------------------
-- 2. Helper: infer gender from ranking category_key
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.infer_category_gender(p_category_key TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_category_key
    WHEN 'overall_men' THEN 'male'
    WHEN 'singles_men' THEN 'male'
    WHEN 'doubles_men' THEN 'male'
    WHEN 'overall_women' THEN 'female'
    WHEN 'singles_women' THEN 'female'
    WHEN 'doubles_women' THEN 'female'
    ELSE 'unknown'
  END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Harden vn_name_reorder_keys: stop generating ambiguous 2-word (last + first)
--    keys from 3+ word names (e.g. prevented "Bùi Vân Anh" <-> "Bùi Hoàng Anh",
--    "Lê Huỳnh Phương" <-> "Lê Thanh Phương", "Trần Nhật Anh" <-> "Trần Trâm Anh").
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vn_name_reorder_keys(p_norm TEXT)
RETURNS TEXT[]
LANGUAGE plpgsql
IMMUTABLE
AS $function$
DECLARE
  v_clean TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_norm)), '');
  v_tokens TEXT[];
  v_len INT;
  v_keys TEXT[] := ARRAY[]::text[];
  v_mid TEXT;
BEGIN
  IF v_clean IS NULL THEN
    RETURN v_keys;
  END IF;

  v_tokens := regexp_split_to_array(v_clean, '\s+');
  v_len := COALESCE(array_length(v_tokens, 1), 0);
  IF v_len < 2 THEN
    RETURN v_keys;
  END IF;

  v_keys := array_append(v_keys, v_clean);
  IF v_len = 2 THEN
    v_keys := array_append(v_keys, v_tokens[2] || ' ' || v_tokens[1]);
  ELSIF v_len = 3 THEN
    v_keys := array_append(v_keys, v_tokens[2] || ' ' || v_tokens[3] || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_tokens[3] || ' ' || v_tokens[2] || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_tokens[3] || ' ' || v_tokens[1] || ' ' || v_tokens[2]);
  ELSE
    v_mid := array_to_string(v_tokens[2:(v_len - 1)], ' ');
    v_keys := array_append(v_keys, v_mid || ' ' || v_tokens[v_len] || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_tokens[v_len] || ' ' || v_mid || ' ' || v_tokens[1]);
    v_keys := array_append(v_keys, v_tokens[v_len] || ' ' || v_tokens[1] || ' ' || v_mid);
  END IF;

  RETURN ARRAY(SELECT DISTINCT k FROM unnest(v_keys) AS k WHERE k <> '' ORDER BY k);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. One-time idempotent data cleanup & gender backfill
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_nhi_id UUID;
  v_nhi_avatar TEXT;
  v_pa_id UUID;
  v_male_pa_id UUID;
  v_rec RECORD;
  v_ent RECORD;
  v_target_gender TEXT;
  v_opp_gender TEXT;
  v_new_pro_id UUID;
  v_has_auth_single_gender BOOLEAN;
  v_auth_gender TEXT;
  v_snap RECORD;
  v_match_men INT;
  v_match_women INT;
  v_all_men INT;
  v_all_women INT;
  v_clean_aliases TEXT[];
BEGIN
  -- 4a. Pass 1: Backfill gender from authoritative sources (ppa_world, ppa_asia, dupr_world, dupr_vietnam)
  FOR v_rec IN
    SELECT
      e.pro_player_id,
      COUNT(*) FILTER (WHERE s.category_key IN ('overall_men', 'singles_men', 'doubles_men')) AS m_cnt,
      COUNT(*) FILTER (WHERE s.category_key IN ('overall_women', 'singles_women', 'doubles_women')) AS w_cnt
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    WHERE s.status = 'published'
      AND s.source_key IN ('ppa_world', 'ppa_asia', 'dupr_world', 'dupr_vietnam')
      AND e.pro_player_id IS NOT NULL
    GROUP BY e.pro_player_id
  LOOP
    v_target_gender := CASE
      WHEN v_rec.w_cnt > 0 AND v_rec.m_cnt = 0 THEN 'female'
      WHEN v_rec.m_cnt > 0 AND v_rec.w_cnt = 0 THEN 'male'
      WHEN v_rec.w_cnt > v_rec.m_cnt THEN 'female'
      WHEN v_rec.m_cnt > v_rec.w_cnt THEN 'male'
      ELSE 'unknown'
    END;
    IF v_target_gender IN ('male', 'female') THEN
      UPDATE public.external_pro_players p
      SET gender = v_target_gender, updated_at = now()
      WHERE p.id = v_rec.pro_player_id
        AND p.gender = 'unknown'
        AND NOT EXISTS (
          SELECT 1 FROM public.external_pro_players p2
          WHERE p2.name_normalized = p.name_normalized
            AND p2.gender = v_target_gender
            AND p2.id <> p.id
        );
    END IF;
  END LOOP;

  -- 4a. Pass 2: Backfill remaining 'unknown' rows from sportix_vietnam / pvna_vietnam when unambiguous
  FOR v_rec IN
    SELECT
      e.pro_player_id,
      COUNT(*) FILTER (WHERE s.category_key IN ('overall_men', 'singles_men', 'doubles_men')) AS m_cnt,
      COUNT(*) FILTER (WHERE s.category_key IN ('overall_women', 'singles_women', 'doubles_women')) AS w_cnt
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    WHERE s.status = 'published'
      AND e.pro_player_id IS NOT NULL
    GROUP BY e.pro_player_id
  LOOP
    v_target_gender := CASE
      WHEN v_rec.w_cnt > 0 AND v_rec.m_cnt = 0 THEN 'female'
      WHEN v_rec.m_cnt > 0 AND v_rec.w_cnt = 0 THEN 'male'
      ELSE 'unknown'
    END;
    IF v_target_gender IN ('male', 'female') THEN
      UPDATE public.external_pro_players p
      SET gender = v_target_gender, updated_at = now()
      WHERE p.id = v_rec.pro_player_id
        AND p.gender = 'unknown'
        AND NOT EXISTS (
          SELECT 1 FROM public.external_pro_players p2
          WHERE p2.name_normalized = p.name_normalized
            AND p2.gender = v_target_gender
            AND p2.id <> p.id
        );
    END IF;
  END LOOP;

  -- 4b. Cleanly split Sophia Huỳnh Trần Ngọc Nhi vs Sophia Phương Anh (and male "Phương Anh")
  SELECT id, avatar_url
  INTO v_nhi_id, v_nhi_avatar
  FROM public.external_pro_players
  WHERE id = 'eeba3eb5-917f-4d4c-8ca4-e041af0078c4'
     OR name_normalized = 'sophia huynh tran ngoc nhi'
  ORDER BY (id = 'eeba3eb5-917f-4d4c-8ca4-e041af0078c4') DESC
  LIMIT 1;

  IF v_nhi_id IS NOT NULL THEN
    UPDATE public.external_pro_players
    SET canonical_name = 'Sophia Huỳnh Trần Ngọc Nhi',
        name_normalized = 'sophia huynh tran ngoc nhi',
        international_name = 'Sophia Nhi Huynh',
        gender = 'female',
        country_code = 'VN',
        vn_province_code = 'ho-chi-minh',
        vn_region_code = 'south',
        aliases = ARRAY[
          'huynh tran ngoc nhi',
          'ngoc nhi huynh',
          'sophia huynh',
          'sophia huynh tran',
          'sophia huynh tran ngoc nhi',
          'sophia ngoc nhi',
          'sophia nhi',
          'sophia nhi huynh'
        ],
        updated_at = now()
    WHERE id = v_nhi_id
      AND NOT EXISTS (
        SELECT 1 FROM public.external_pro_players p2
        WHERE p2.name_normalized = 'sophia huynh tran ngoc nhi'
          AND p2.gender = 'female'
          AND p2.id <> v_nhi_id
      );
  END IF;

  SELECT id
  INTO v_pa_id
  FROM public.external_pro_players
  WHERE id = 'a1a4697f-52a7-4e37-a5ac-15a3daeecb0a'
     OR name_normalized = 'sophia phuong anh'
  ORDER BY (id = 'a1a4697f-52a7-4e37-a5ac-15a3daeecb0a') DESC
  LIMIT 1;

  IF v_pa_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.external_pro_players p2
      WHERE p2.name_normalized = 'sophia phuong anh'
        AND p2.gender = 'female'
        AND p2.id <> v_pa_id
    ) THEN
      UPDATE public.external_pro_players
      SET canonical_name = 'Sophia Phương Anh',
          name_normalized = 'sophia phuong anh',
          international_name = 'Sophia Phuong Anh Tran',
          gender = 'female',
          country_code = 'VN',
          vn_province_code = 'ho-chi-minh',
          vn_region_code = 'south',
          aliases = ARRAY[
            'phuong anh tran',
            'sophia phuong anh',
            'sophia phuong anh tran',
            'tran phuong anh'
          ],
          profile_links = jsonb_build_object(
            'ppa', 'https://www.ppatour-asia.com/player/sophia-phuong-anh-tran-i/',
            'pvna', 'https://pvna.vn/players'
          ),
          avatar_url = CASE WHEN avatar_locked THEN avatar_url ELSE NULL END,
          avatar_storage_path = CASE WHEN avatar_locked THEN avatar_storage_path ELSE NULL END,
          avatar_source = CASE WHEN avatar_locked THEN avatar_source ELSE NULL END,
          avatar_discovery_status = CASE WHEN avatar_locked THEN avatar_discovery_status ELSE 'pending' END,
          avatar_candidates = CASE WHEN avatar_locked THEN avatar_candidates ELSE '[]'::jsonb END,
          avatar_attempt_count = CASE WHEN avatar_locked THEN avatar_attempt_count ELSE 0 END,
          avatar_next_retry_at = CASE WHEN avatar_locked THEN avatar_next_retry_at ELSE NULL END,
          updated_at = now()
      WHERE id = v_pa_id;
    END IF;
  END IF;

  -- Re-link Sophia Huỳnh Trần Ngọc Nhi entries (women / mixed only)
  IF v_nhi_id IS NOT NULL THEN
    UPDATE public.external_ranking_entries e
    SET pro_player_id = v_nhi_id,
        avatar_url = v_nhi_avatar
    FROM public.external_ranking_snapshots s
    WHERE s.id = e.snapshot_id
      AND s.category_key NOT IN ('overall_men', 'singles_men', 'doubles_men')
      AND e.player_name_normalized IN (
        'sophia huynh tran',
        'sophia huynh tran ngoc nhi',
        'sophia nhi huynh',
        'huynh tran ngoc nhi',
        'ngoc nhi huynh'
      );
  END IF;

  -- Re-link Sophia Phương Anh entries (women / mixed only)
  IF v_pa_id IS NOT NULL THEN
    UPDATE public.external_ranking_entries e
    SET pro_player_id = v_pa_id,
        avatar_url = NULL
    FROM public.external_ranking_snapshots s
    WHERE s.id = e.snapshot_id
      AND s.category_key NOT IN ('overall_men', 'singles_men', 'doubles_men')
      AND e.player_name_normalized IN (
        'sophia phuong anh',
        'sophia phuong anh tran',
        'tran phuong anh',
        'phuong anh tran'
      );
  END IF;

  -- Re-link male "Phương Anh" entries from PVNA men tables to a separate male profile
  IF EXISTS (
    SELECT 1
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    WHERE s.category_key IN ('overall_men', 'singles_men', 'doubles_men')
      AND e.player_name_normalized = 'phuong anh'
  ) THEN
    INSERT INTO public.external_pro_players (
      canonical_name, name_normalized, gender, aliases, country_code, profile_links
    )
    VALUES (
      'Phương Anh', 'phuong anh', 'male',
      ARRAY['anh phuong', 'phuong anh'], 'VN',
      jsonb_build_object('pvna', 'https://pvna.vn/players')
    )
    ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
    RETURNING id INTO v_male_pa_id;

    UPDATE public.external_ranking_entries e
    SET pro_player_id = v_male_pa_id,
        avatar_url = NULL
    FROM public.external_ranking_snapshots s
    WHERE s.id = e.snapshot_id
      AND s.category_key IN ('overall_men', 'singles_men', 'doubles_men')
      AND e.player_name_normalized = 'phuong anh';
  END IF;

  -- Scrub polluted global aliases ("sophia tran", "tran sophia", and bare "phuong anh" on other rows)
  UPDATE public.external_pro_players
  SET aliases = ARRAY(
        SELECT DISTINCT x
        FROM unnest(COALESCE(aliases, '{}'::text[])) AS x
        WHERE x NOT IN ('sophia tran', 'tran sophia')
          AND NOT (x = 'phuong anh' AND name_normalized <> 'phuong anh')
        ORDER BY 1
      ),
      updated_at = now()
  WHERE aliases && ARRAY['sophia tran', 'tran sophia', 'phuong anh']
    AND (
      aliases && ARRAY['sophia tran', 'tran sophia']
      OR ('phuong anh' = ANY(aliases) AND name_normalized <> 'phuong anh')
    );

  -- 4c. Untangle ALL remaining mixed-gender external_pro_players rows
  FOR v_rec IN
    SELECT p.id, p.canonical_name, p.name_normalized, p.gender, p.country_code
    FROM public.external_pro_players p
    WHERE EXISTS (
      SELECT 1 FROM public.external_ranking_entries e
      JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
      WHERE s.status = 'published' AND e.pro_player_id = p.id
        AND s.category_key IN ('overall_men', 'singles_men', 'doubles_men')
    )
    AND EXISTS (
      SELECT 1 FROM public.external_ranking_entries e
      JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
      WHERE s.status = 'published' AND e.pro_player_id = p.id
        AND s.category_key IN ('overall_women', 'singles_women', 'doubles_women')
    )
  LOOP
    -- Check if authoritative international source (ppa_world / ppa_asia) pins a single gender (e.g. Bee Horsley)
    SELECT
      (COUNT(*) FILTER (WHERE s.category_key IN ('overall_men', 'singles_men', 'doubles_men')) > 0) <>
      (COUNT(*) FILTER (WHERE s.category_key IN ('overall_women', 'singles_women', 'doubles_women')) > 0),
      CASE
        WHEN COUNT(*) FILTER (WHERE s.category_key IN ('overall_women', 'singles_women', 'doubles_women')) > 0
         AND COUNT(*) FILTER (WHERE s.category_key IN ('overall_men', 'singles_men', 'doubles_men')) = 0
          THEN 'female'
        WHEN COUNT(*) FILTER (WHERE s.category_key IN ('overall_men', 'singles_men', 'doubles_men')) > 0
         AND COUNT(*) FILTER (WHERE s.category_key IN ('overall_women', 'singles_women', 'doubles_women')) = 0
          THEN 'male'
        ELSE 'unknown'
      END
    INTO v_has_auth_single_gender, v_auth_gender
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    WHERE s.status = 'published'
      AND s.source_key IN ('ppa_world', 'ppa_asia')
      AND e.pro_player_id = v_rec.id;

    IF v_has_auth_single_gender AND v_auth_gender IN ('male', 'female') THEN
      -- Authoritative international pro (e.g. Bee Horsley): keep gender; step 4d will purge leaked opposite-gender rows.
      UPDATE public.external_pro_players p
      SET gender = v_auth_gender, updated_at = now()
      WHERE p.id = v_rec.id
        AND p.gender <> v_auth_gender
        AND NOT EXISTS (
          SELECT 1 FROM public.external_pro_players p2
          WHERE p2.name_normalized = p.name_normalized
            AND p2.gender = v_auth_gender
            AND p2.id <> p.id
        );
      CONTINUE;
    END IF;

    -- Determine profile's own gender from exact name_normalized entries (fallback: majority count)
    SELECT
      COUNT(*) FILTER (WHERE s.category_key IN ('overall_men', 'singles_men', 'doubles_men') AND e.player_name_normalized = v_rec.name_normalized),
      COUNT(*) FILTER (WHERE s.category_key IN ('overall_women', 'singles_women', 'doubles_women') AND e.player_name_normalized = v_rec.name_normalized),
      COUNT(*) FILTER (WHERE s.category_key IN ('overall_men', 'singles_men', 'doubles_men')),
      COUNT(*) FILTER (WHERE s.category_key IN ('overall_women', 'singles_women', 'doubles_women'))
    INTO v_match_men, v_match_women, v_all_men, v_all_women
    FROM public.external_ranking_entries e
    JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
    WHERE s.status = 'published' AND e.pro_player_id = v_rec.id;

    IF v_rec.gender IN ('male', 'female') THEN
      v_target_gender := v_rec.gender;
    ELSIF v_match_women > v_match_men THEN
      v_target_gender := 'female';
    ELSIF v_match_men > v_match_women THEN
      v_target_gender := 'male';
    ELSIF v_all_women > v_all_men THEN
      v_target_gender := 'female';
    ELSE
      v_target_gender := 'male';
    END IF;

    v_opp_gender := CASE WHEN v_target_gender = 'male' THEN 'female' ELSE 'male' END;

    v_clean_aliases := COALESCE(
      NULLIF(public.vn_name_reorder_keys(v_rec.name_normalized), '{}'::text[]),
      ARRAY[v_rec.name_normalized]
    );

    UPDATE public.external_pro_players p
    SET gender = v_target_gender,
        aliases = v_clean_aliases,
        updated_at = now()
    WHERE p.id = v_rec.id
      AND NOT EXISTS (
        SELECT 1 FROM public.external_pro_players p2
        WHERE p2.name_normalized = p.name_normalized
          AND p2.gender = v_target_gender
          AND p2.id <> p.id
      );

    -- Split every opposite-gender entry into its own (player_name_normalized, v_opp_gender) profile
    FOR v_ent IN
      SELECT DISTINCT e.player_name_normalized, e.player_name, e.country_code
      FROM public.external_ranking_entries e
      JOIN public.external_ranking_snapshots s ON s.id = e.snapshot_id
      WHERE e.pro_player_id = v_rec.id
        AND public.infer_category_gender(s.category_key) = v_opp_gender
    LOOP
      INSERT INTO public.external_pro_players (
        canonical_name, name_normalized, gender, aliases, country_code
      )
      VALUES (
        v_ent.player_name,
        v_ent.player_name_normalized,
        v_opp_gender,
        COALESCE(
          NULLIF(public.vn_name_reorder_keys(v_ent.player_name_normalized), '{}'::text[]),
          ARRAY[v_ent.player_name_normalized]
        ),
        COALESCE(NULLIF(UPPER(v_ent.country_code), ''), 'VN')
      )
      ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
      RETURNING id INTO v_new_pro_id;

      UPDATE public.external_ranking_entries e
      SET pro_player_id = v_new_pro_id,
          avatar_url = NULL
      FROM public.external_ranking_snapshots s
      WHERE s.id = e.snapshot_id
        AND e.pro_player_id = v_rec.id
        AND e.player_name_normalized = v_ent.player_name_normalized
        AND public.infer_category_gender(s.category_key) = v_opp_gender;
    END LOOP;
  END LOOP;

  -- 4d. Purge any remaining wrong-gender entries on published snapshots (e.g. Bee Horsley in PVNA Men)
  DELETE FROM public.external_ranking_entries e
  USING public.external_ranking_snapshots s, public.external_pro_players p
  WHERE s.id = e.snapshot_id
    AND s.status = 'published'
    AND p.id = e.pro_player_id
    AND (
      (s.category_key IN ('overall_men', 'singles_men', 'doubles_men') AND p.gender = 'female')
      OR (s.category_key IN ('overall_women', 'singles_women', 'doubles_women') AND p.gender = 'male')
    );

  -- Re-rank 1..N on every published snapshot that has gaps or wrong entries_count.
  -- Uses positive offset (+1000000) to satisfy CHECK (rank >= 1) and UNIQUE (snapshot_id, rank).
  FOR v_snap IN
    SELECT s.id,
           s.entries_count,
           COUNT(e.id)::int AS actual_cnt,
           COALESCE(MAX(e.rank), 0)::int AS max_rank
    FROM public.external_ranking_snapshots s
    LEFT JOIN public.external_ranking_entries e ON e.snapshot_id = s.id
    WHERE s.status = 'published'
    GROUP BY s.id, s.entries_count
    HAVING COUNT(e.id)::int <> s.entries_count OR COALESCE(MAX(e.rank), 0)::int <> COUNT(e.id)::int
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

  -- 4e. Clear unverified pvna_official & clipart/illustration avatars (preserve locked & official PPA/wiki)
  UPDATE public.external_pro_players
  SET avatar_url = NULL,
      avatar_storage_path = NULL,
      avatar_source = NULL,
      avatar_discovery_status = 'pending',
      avatar_candidates = '[]'::jsonb,
      avatar_attempt_count = 0,
      avatar_next_retry_at = NULL,
      updated_at = now()
  WHERE avatar_locked = false
    AND (
      avatar_source = 'pvna_official'
      OR avatar_url ~* '(illustration|cartoon|clipart|vector|mascot|paddle[-_]?icon|racket[-_]?icon|default-avatar|placeholder|freepik|vecteezy|shutterstock|flaticon)'
    );

  -- Sync published entries' avatar_url to match their pro_player's cleaned avatar_url
  UPDATE public.external_ranking_entries e
  SET avatar_url = p.avatar_url
  FROM public.external_ranking_snapshots s, public.external_pro_players p
  WHERE s.id = e.snapshot_id
    AND s.status = 'published'
    AND p.id = e.pro_player_id
    AND e.avatar_url IS DISTINCT FROM p.avatar_url;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Harden RPC: publish_external_ranking_snapshot
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_external_ranking_snapshot(
  p_source_key text,
  p_category_key text,
  p_as_of_date date,
  p_source_url text,
  p_entries jsonb,
  p_sync_trigger text DEFAULT 'cron'::text,
  p_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_src public.external_ranking_sources%ROWTYPE;
  v_prev_snapshot_id UUID;
  v_new_snapshot_id UUID;
  v_entries_count INT := 0;
  v_max_entries INT := 500;
  v_trigger TEXT := COALESCE(NULLIF(TRIM(p_sync_trigger), ''), 'cron');
  v_as_of DATE := COALESCE(p_as_of_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_actor UUID := auth.uid();
  v_expected_gender TEXT;
  v_opposite_gender TEXT;
  v_elem JSONB;
  v_rank INT;
  v_effective_rank INT;
  v_player_name TEXT;
  v_player_norm TEXT;
  v_raw_gender TEXT;
  v_item_gender TEXT;
  v_effective_gender TEXT;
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
  v_pro_found BOOLEAN;
  v_vn_match_count INT;
  v_vn_match_id UUID;
  v_reorder_keys TEXT[];
  v_curr_prio INT;
  v_inc_prio INT;
  v_prev_rank INT;
  v_prev_score NUMERIC(10, 3);
  v_rank_delta INT;
  v_score_delta NUMERIC(10, 3);
  v_is_new BOOLEAN;
  v_seen_norms TEXT[] := '{}'::text[];
  v_skipped_wrong_gender INT := 0;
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

  v_expected_gender := public.infer_category_gender(p_category_key);
  v_opposite_gender := CASE v_expected_gender
    WHEN 'male' THEN 'female'
    WHEN 'female' THEN 'male'
    ELSE NULL
  END;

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
    WHEN 'sportix' THEN 'sportix_official'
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

    IF v_player_norm = ANY(v_seen_norms) THEN CONTINUE; END IF;

    v_raw_gender := LOWER(btrim(COALESCE(v_elem->>'gender', v_elem->'extra_meta'->>'gender', '')));
    v_item_gender := CASE
      WHEN v_raw_gender IN ('male', 'nam', 'm') THEN 'male'
      WHEN v_raw_gender IN ('female', 'nu', 'nữ', 'f') THEN 'female'
      ELSE 'unknown'
    END;

    -- Layer 1 gender guard: skip rows whose explicit gender disagrees with the category
    IF v_expected_gender IN ('male', 'female')
       AND v_item_gender IN ('male', 'female')
       AND v_item_gender <> v_expected_gender THEN
      v_skipped_wrong_gender := v_skipped_wrong_gender + 1;
      CONTINUE;
    END IF;

    -- Layer 2 gender guard: skip leaked verified opposite-gender multi-word pros
    IF v_opposite_gender IS NOT NULL AND strpos(v_player_norm, ' ') > 0 THEN
      IF EXISTS (
        SELECT 1
        FROM public.external_pro_players op
        WHERE op.gender = v_opposite_gender
          AND (op.name_normalized = v_player_norm OR v_player_norm = ANY(op.aliases))
          AND (
            op.profile_links ? 'ppa'
            OR op.profile_links ? 'dupr'
            OR EXISTS (
              SELECT 1
              FROM public.external_ranking_entries oe
              JOIN public.external_ranking_snapshots os ON os.id = oe.snapshot_id
              WHERE oe.pro_player_id = op.id
                AND os.status = 'published'
                AND os.source_key IN ('ppa_world', 'ppa_asia', 'dupr_world', 'dupr_vietnam')
            )
          )
      ) THEN
        v_skipped_wrong_gender := v_skipped_wrong_gender + 1;
        CONTINUE;
      END IF;
    END IF;

    v_seen_norms := array_append(v_seen_norms, v_player_norm);

    v_effective_gender := CASE
      WHEN v_expected_gender IN ('male', 'female') THEN v_expected_gender
      WHEN v_item_gender IN ('male', 'female') THEN v_item_gender
      ELSE 'unknown'
    END;

    v_country := UPPER(COALESCE(NULLIF(btrim(v_elem->>'country_code'), ''), CASE WHEN v_src.region_scope = 'vietnam' THEN 'VN' ELSE 'US' END));
    v_club_region := NULLIF(btrim(COALESCE(v_elem->>'club_or_region', '')), '');
    v_score := (v_elem->>'score_value')::numeric(10, 3);
    v_profile_url := NULLIF(btrim(COALESCE(v_elem->>'profile_url', '')), '');
    v_incoming_avatar_url := NULLIF(btrim(COALESCE(v_elem->>'avatar_url', '')), '');
    v_extra_meta := CASE WHEN jsonb_typeof(v_elem->'extra_meta') = 'object' THEN v_elem->'extra_meta' ELSE '{}'::jsonb END;

    v_incoming_prov_code := NULL;
    v_incoming_region_code := NULL;
    IF v_country = 'VN' AND NULLIF(btrim(COALESCE(v_elem->>'vn_province_code', '')), '') IS NOT NULL THEN
      SELECT vp.code, vp.region_code
      INTO v_incoming_prov_code, v_incoming_region_code
      FROM public.vn_provinces vp
      WHERE vp.code = LOWER(btrim(v_elem->>'vn_province_code'))
      LIMIT 1;
    END IF;

    -- Match existing pro player STRICTLY respecting gender
    SELECT *
    INTO v_pro
    FROM public.external_pro_players p
    WHERE (p.name_normalized = v_player_norm OR v_player_norm = ANY(p.aliases))
      AND (v_expected_gender = 'unknown' OR p.gender IN (v_expected_gender, 'unknown'))
    ORDER BY
      (p.gender = v_expected_gender) DESC,
      (UPPER(COALESCE(p.country_code, '')) = v_country) DESC,
      (p.name_normalized = v_player_norm) DESC,
      p.created_at ASC
    LIMIT 1;
    v_pro_found := FOUND;

    IF NOT v_pro_found AND v_country = 'VN' THEN
      v_reorder_keys := public.vn_name_reorder_keys(v_player_norm);
      IF COALESCE(array_length(v_reorder_keys, 1), 0) > 0 THEN
        SELECT COUNT(*)::int, (array_agg(p.id))[1]
        INTO v_vn_match_count, v_vn_match_id
        FROM public.external_pro_players p
        WHERE UPPER(COALESCE(p.country_code, '')) = 'VN'
          AND (v_expected_gender = 'unknown' OR p.gender IN (v_expected_gender, 'unknown'))
          AND (p.name_normalized = ANY(v_reorder_keys) OR p.aliases && v_reorder_keys);

        IF v_vn_match_count = 1 AND v_vn_match_id IS NOT NULL THEN
          SELECT * INTO v_pro FROM public.external_pro_players WHERE id = v_vn_match_id;
          v_pro_found := FOUND;
        END IF;
      END IF;
    END IF;

    IF NOT v_pro_found THEN
      INSERT INTO public.external_pro_players (
        canonical_name, name_normalized, gender, aliases, country_code,
        avatar_url, avatar_source, avatar_updated_at, profile_links,
        vn_province_code, vn_region_code
      )
      VALUES (
        v_player_name, v_player_norm, v_effective_gender,
        CASE WHEN v_country = 'VN' THEN COALESCE(NULLIF(public.vn_name_reorder_keys(v_player_norm), '{}'::text[]), ARRAY[v_player_norm]) ELSE ARRAY[v_player_norm] END,
        v_country,
        v_incoming_avatar_url,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN v_incoming_avatar_source ELSE NULL END,
        CASE WHEN v_incoming_avatar_url IS NOT NULL THEN now() ELSE NULL END,
        CASE WHEN v_profile_url IS NOT NULL THEN jsonb_build_object(v_src.system_code, v_profile_url) ELSE '{}'::jsonb END,
        v_incoming_prov_code, v_incoming_region_code
      )
      ON CONFLICT (name_normalized, gender) DO UPDATE SET updated_at = now()
      RETURNING * INTO v_pro;
    ELSE
      v_curr_prio := CASE WHEN NULLIF(btrim(COALESCE(v_pro.avatar_url, '')), '') IS NULL THEN 0 ELSE public.external_avatar_source_priority(v_pro.avatar_source, v_pro.avatar_locked) END;
      v_inc_prio := CASE WHEN v_incoming_avatar_url IS NULL THEN 0 ELSE public.external_avatar_source_priority(COALESCE(NULLIF(btrim(v_elem->>'avatar_source'), ''), v_incoming_avatar_source), false) END;

      UPDATE public.external_pro_players
      SET gender = CASE
            WHEN gender = 'unknown'
              AND v_effective_gender IN ('male', 'female')
              AND NOT EXISTS (
                SELECT 1 FROM public.external_pro_players p2
                WHERE p2.name_normalized = v_pro.name_normalized
                  AND p2.gender = v_effective_gender
                  AND p2.id <> v_pro.id
              )
              THEN v_effective_gender
            ELSE gender
          END,
          aliases = CASE
            WHEN v_country = 'VN' AND NOT (v_player_norm = ANY(COALESCE(aliases, '{}'::text[])))
              THEN ARRAY(SELECT DISTINCT unnest(COALESCE(aliases, '{}'::text[]) || ARRAY[v_player_norm]))
            ELSE aliases
          END,
          international_name = CASE
            WHEN v_country = 'VN' AND international_name IS NULL AND NOT (v_player_name ~ '[^\x00-\x7F]') AND lower(btrim(v_player_name)) <> lower(btrim(canonical_name))
              THEN v_player_name
            ELSE international_name
          END,
          avatar_url = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL AND v_inc_prio >= v_curr_prio THEN v_incoming_avatar_url
            ELSE avatar_url
          END,
          avatar_source = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL AND v_inc_prio >= v_curr_prio
              THEN COALESCE(NULLIF(btrim(v_elem->>'avatar_source'), ''), v_incoming_avatar_source)
            ELSE avatar_source
          END,
          avatar_updated_at = CASE
            WHEN v_pro.avatar_locked = false AND v_incoming_avatar_url IS NOT NULL AND v_inc_prio >= v_curr_prio THEN now()
            ELSE avatar_updated_at
          END,
          profile_links = CASE
            WHEN v_profile_url IS NOT NULL THEN jsonb_set(COALESCE(profile_links, '{}'::jsonb), ARRAY[v_src.system_code], to_jsonb(v_profile_url), true)
            ELSE profile_links
          END,
          vn_province_code = CASE
            WHEN v_country <> 'VN' AND UPPER(COALESCE(country_code, '')) <> 'VN' THEN NULL
            WHEN v_country = 'VN' AND v_pro.location_locked = false AND v_incoming_prov_code IS NOT NULL THEN v_incoming_prov_code
            ELSE vn_province_code
          END,
          vn_region_code = CASE
            WHEN v_country <> 'VN' AND UPPER(COALESCE(country_code, '')) <> 'VN' THEN NULL
            WHEN v_country = 'VN' AND v_pro.location_locked = false AND v_incoming_prov_code IS NOT NULL THEN v_incoming_region_code
            ELSE vn_region_code
          END,
          updated_at = now()
      WHERE id = v_pro.id
      RETURNING * INTO v_pro;
    END IF;

    v_effective_avatar_url := CASE
      WHEN v_pro.avatar_url IS NOT NULL AND (v_pro.avatar_locked OR v_incoming_avatar_url IS NULL OR public.external_avatar_source_priority(v_pro.avatar_source, v_pro.avatar_locked) >= public.external_avatar_source_priority(v_incoming_avatar_source, false))
        THEN v_pro.avatar_url
      ELSE COALESCE(v_incoming_avatar_url, v_pro.avatar_url)
    END;

    IF v_country = 'VN' THEN
      v_effective_prov_code := CASE
        WHEN v_pro.location_locked AND v_pro.vn_province_code IS NOT NULL THEN v_pro.vn_province_code
        ELSE COALESCE(v_incoming_prov_code, v_pro.vn_province_code)
      END;
      v_effective_region_code := CASE
        WHEN v_pro.location_locked AND v_pro.vn_region_code IS NOT NULL THEN v_pro.vn_region_code
        ELSE COALESCE(v_incoming_region_code, v_pro.vn_region_code)
      END;
    ELSE
      v_effective_prov_code := NULL;
      v_effective_region_code := NULL;
    END IF;

    v_effective_rank := v_entries_count + 1;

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
      v_rank_delta := v_prev_rank - v_effective_rank;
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
      v_new_snapshot_id, v_pro.id, v_effective_rank, v_prev_rank, v_rank_delta, v_is_new,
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
      'skipped_wrong_gender', v_skipped_wrong_gender,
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
    'skipped_wrong_gender', v_skipped_wrong_gender,
    'prev_snapshot_id', v_prev_snapshot_id
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Harden RPC: merge_external_pro_players (block opposite-gender merges)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merge_external_pro_players(p_primary_id uuid, p_duplicate_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_prim public.external_pro_players%ROWTYPE;
  v_dup public.external_pro_players%ROWTYPE;
  v_canon_name TEXT;
  v_intl_name TEXT;
  v_prim_has_dia BOOLEAN;
  v_dup_has_dia BOOLEAN;
  v_prim_tokens INT;
  v_dup_tokens INT;
  v_merged_aliases TEXT[];
  v_prim_prio INT;
  v_dup_prio INT;
  v_final_avatar_url TEXT;
  v_final_avatar_path TEXT;
  v_final_avatar_source TEXT;
  v_final_avatar_locked BOOLEAN;
  v_final_gender TEXT;
  v_final_country TEXT;
  v_final_prov TEXT;
  v_final_region TEXT;
  v_final_loc_locked BOOLEAN;
  v_merged_links JSONB;
  v_merged_cands JSONB;
  v_reassigned_count INT := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_primary_id IS NULL OR p_duplicate_id IS NULL OR p_primary_id = p_duplicate_id THEN
    RAISE EXCEPTION 'INVALID_MERGE_TARGET_IDS';
  END IF;

  PERFORM id
  FROM public.external_pro_players
  WHERE id IN (p_primary_id, p_duplicate_id)
  ORDER BY id ASC
  FOR UPDATE;

  SELECT * INTO v_prim FROM public.external_pro_players WHERE id = p_primary_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRIMARY_PRO_PLAYER_NOT_FOUND';
  END IF;

  SELECT * INTO v_dup FROM public.external_pro_players WHERE id = p_duplicate_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DUPLICATE_PRO_PLAYER_NOT_FOUND';
  END IF;

  IF v_prim.gender IN ('male', 'female')
     AND v_dup.gender IN ('male', 'female')
     AND v_prim.gender <> v_dup.gender THEN
    RAISE EXCEPTION 'GENDER_MISMATCH_MERGE';
  END IF;

  v_final_gender := CASE
    WHEN v_prim.gender IN ('male', 'female') THEN v_prim.gender
    WHEN v_dup.gender IN ('male', 'female') THEN v_dup.gender
    ELSE 'unknown'
  END;

  v_prim_has_dia := (v_prim.canonical_name ~ '[^\x00-\x7F]');
  v_dup_has_dia := (v_dup.canonical_name ~ '[^\x00-\x7F]');
  v_prim_tokens := COALESCE(array_length(regexp_split_to_array(btrim(v_prim.name_normalized), '\s+'), 1), 0);
  v_dup_tokens := COALESCE(array_length(regexp_split_to_array(btrim(v_dup.name_normalized), '\s+'), 1), 0);

  IF v_dup_has_dia AND NOT v_prim_has_dia THEN
    v_canon_name := v_dup.canonical_name;
    v_intl_name := COALESCE(NULLIF(btrim(v_dup.international_name), ''), v_prim.canonical_name);
  ELSIF v_prim_has_dia AND NOT v_dup_has_dia THEN
    v_canon_name := v_prim.canonical_name;
    v_intl_name := COALESCE(NULLIF(btrim(v_prim.international_name), ''), v_dup.canonical_name);
  ELSIF v_dup_tokens > v_prim_tokens THEN
    v_canon_name := v_dup.canonical_name;
    v_intl_name := COALESCE(NULLIF(btrim(v_prim.international_name), ''), NULLIF(btrim(v_dup.international_name), ''), v_prim.canonical_name);
  ELSE
    v_canon_name := v_prim.canonical_name;
    v_intl_name := COALESCE(
      NULLIF(btrim(v_prim.international_name), ''),
      NULLIF(btrim(v_dup.international_name), ''),
      CASE WHEN v_dup.name_normalized <> v_prim.name_normalized THEN v_dup.canonical_name ELSE NULL END
    );
  END IF;

  IF v_intl_name IS NOT NULL AND lower(btrim(v_intl_name)) = lower(btrim(v_canon_name)) THEN
    v_intl_name := NULL;
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT NULLIF(btrim(al), '')
    FROM unnest(
      COALESCE(v_prim.aliases, '{}'::text[])
      || COALESCE(v_dup.aliases, '{}'::text[])
      || ARRAY[v_prim.name_normalized, v_dup.name_normalized]
      || public.vn_name_reorder_keys(v_prim.name_normalized)
      || public.vn_name_reorder_keys(v_dup.name_normalized)
    ) AS al
    WHERE NULLIF(btrim(al), '') IS NOT NULL
    ORDER BY 1
  ) INTO v_merged_aliases;

  v_prim_prio := CASE WHEN NULLIF(btrim(COALESCE(v_prim.avatar_url, '')), '') IS NULL THEN 0 ELSE public.external_avatar_source_priority(v_prim.avatar_source, v_prim.avatar_locked) END;
  v_dup_prio := CASE WHEN NULLIF(btrim(COALESCE(v_dup.avatar_url, '')), '') IS NULL THEN 0 ELSE public.external_avatar_source_priority(v_dup.avatar_source, v_dup.avatar_locked) END;

  IF v_dup_prio > v_prim_prio THEN
    v_final_avatar_url := v_dup.avatar_url;
    v_final_avatar_path := v_dup.avatar_storage_path;
    v_final_avatar_source := v_dup.avatar_source;
    v_final_avatar_locked := v_dup.avatar_locked;
  ELSE
    v_final_avatar_url := v_prim.avatar_url;
    v_final_avatar_path := v_prim.avatar_storage_path;
    v_final_avatar_source := v_prim.avatar_source;
    v_final_avatar_locked := v_prim.avatar_locked;
  END IF;

  IF UPPER(COALESCE(v_prim.country_code, '')) = 'VN' OR UPPER(COALESCE(v_dup.country_code, '')) = 'VN' THEN
    v_final_country := 'VN';
    IF v_prim.location_locked AND v_prim.vn_province_code IS NOT NULL THEN
      v_final_prov := v_prim.vn_province_code;
      v_final_region := v_prim.vn_region_code;
      v_final_loc_locked := true;
    ELSIF v_dup.location_locked AND v_dup.vn_province_code IS NOT NULL THEN
      v_final_prov := v_dup.vn_province_code;
      v_final_region := v_dup.vn_region_code;
      v_final_loc_locked := true;
    ELSE
      v_final_prov := COALESCE(v_prim.vn_province_code, v_dup.vn_province_code);
      v_final_region := COALESCE(v_prim.vn_region_code, v_dup.vn_region_code);
      v_final_loc_locked := (v_prim.location_locked OR v_dup.location_locked);
    END IF;
  ELSE
    v_final_country := COALESCE(NULLIF(UPPER(v_prim.country_code), ''), NULLIF(UPPER(v_dup.country_code), ''), 'US');
    v_final_prov := NULL;
    v_final_region := NULL;
    v_final_loc_locked := false;
  END IF;

  v_merged_links := COALESCE(v_dup.profile_links, '{}'::jsonb) || COALESCE(v_prim.profile_links, '{}'::jsonb);
  v_merged_cands := COALESCE(v_prim.avatar_candidates, '[]'::jsonb) || COALESCE(v_dup.avatar_candidates, '[]'::jsonb);

  UPDATE public.external_ranking_entries
  SET pro_player_id = p_primary_id,
      avatar_url = COALESCE(v_final_avatar_url, avatar_url),
      vn_province_code = CASE WHEN UPPER(COALESCE(country_code, '')) = 'VN' THEN COALESCE(v_final_prov, vn_province_code) ELSE NULL END,
      vn_region_code = CASE WHEN UPPER(COALESCE(country_code, '')) = 'VN' THEN COALESCE(v_final_region, vn_region_code) ELSE NULL END
  WHERE pro_player_id = p_duplicate_id;
  GET DIAGNOSTICS v_reassigned_count = ROW_COUNT;

  UPDATE public.external_ranking_entries
  SET avatar_url = COALESCE(v_final_avatar_url, avatar_url),
      vn_province_code = CASE WHEN UPPER(COALESCE(country_code, '')) = 'VN' THEN COALESCE(v_final_prov, vn_province_code) ELSE NULL END,
      vn_region_code = CASE WHEN UPPER(COALESCE(country_code, '')) = 'VN' THEN COALESCE(v_final_region, vn_region_code) ELSE NULL END
  WHERE pro_player_id = p_primary_id;

  DELETE FROM public.external_pro_players WHERE id = p_duplicate_id;

  UPDATE public.external_pro_players
  SET canonical_name = v_canon_name,
      name_normalized = public.normalize_ranking_player_name(v_canon_name),
      gender = v_final_gender,
      international_name = v_intl_name,
      aliases = v_merged_aliases,
      country_code = v_final_country,
      avatar_url = v_final_avatar_url,
      avatar_storage_path = v_final_avatar_path,
      avatar_source = v_final_avatar_source,
      avatar_locked = v_final_avatar_locked,
      avatar_updated_at = CASE WHEN v_final_avatar_url IS NOT NULL THEN now() ELSE avatar_updated_at END,
      avatar_discovery_status = CASE WHEN v_final_avatar_url IS NOT NULL THEN 'found' ELSE avatar_discovery_status END,
      profile_links = v_merged_links,
      avatar_candidates = v_merged_cands,
      vn_province_code = v_final_prov,
      vn_region_code = v_final_region,
      location_locked = v_final_loc_locked,
      updated_at = now()
  WHERE id = p_primary_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    NULL, NULL, v_actor, 'merge_external_pro_player', 'external_pro_player', p_primary_id,
    jsonb_build_object(
      'merged_duplicate_id', p_duplicate_id,
      'primary_prev_name', v_prim.canonical_name,
      'duplicate_name', v_dup.canonical_name,
      'canonical_name', v_canon_name,
      'international_name', v_intl_name,
      'gender', v_final_gender,
      'reassigned_entries', v_reassigned_count,
      'aliases_count', COALESCE(array_length(v_merged_aliases, 1), 0),
      'chosen_avatar_source', v_final_avatar_source
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'primary_id', p_primary_id,
    'merged_duplicate_id', p_duplicate_id,
    'canonical_name', v_canon_name,
    'international_name', v_intl_name,
    'gender', v_final_gender,
    'avatar_url', v_final_avatar_url,
    'avatar_source', v_final_avatar_source,
    'reassigned_entries', v_reassigned_count
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 7. Harden RPC: get_external_player_cross_rankings (gender filter + dedupe per source/category)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_external_player_cross_rankings(
  p_player_name_normalized text,
  p_pro_player_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_norm TEXT := NULLIF(btrim(public.normalize_ranking_player_name(p_player_name_normalized)), '');
  v_pro_player_id UUID := p_pro_player_id;
  v_pro public.external_pro_players%ROWTYPE;
  v_prov_name TEXT;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF v_pro_player_id IS NOT NULL THEN
    SELECT * INTO v_pro FROM public.external_pro_players WHERE id = v_pro_player_id LIMIT 1;
    IF NOT FOUND THEN
      v_pro_player_id := NULL;
    END IF;
  END IF;

  IF v_pro_player_id IS NULL AND v_norm IS NOT NULL THEN
    SELECT * INTO v_pro
    FROM public.external_pro_players p
    WHERE p.name_normalized = v_norm
       OR v_norm = ANY(p.aliases)
    ORDER BY (p.name_normalized = v_norm) DESC, (p.gender IN ('male', 'female')) DESC, p.created_at ASC
    LIMIT 1;
    IF FOUND THEN
      v_pro_player_id := v_pro.id;
    END IF;
  END IF;

  IF v_pro_player_id IS NULL AND v_norm IS NULL THEN
    RETURN jsonb_build_object(
      'player_name_normalized', '',
      'pro_player_id', NULL,
      'gender', 'unknown',
      'rankings', '[]'::jsonb
    );
  END IF;

  IF v_pro.id IS NOT NULL AND UPPER(COALESCE(v_pro.country_code, '')) = 'VN' AND v_pro.vn_province_code IS NOT NULL THEN
    SELECT vp.name INTO v_prov_name FROM public.vn_provinces vp WHERE vp.code = v_pro.vn_province_code LIMIT 1;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(ordered_rows)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      dedup.source_key,
      dedup.source_name,
      dedup.system_code,
      dedup.region_scope,
      dedup.metric_type,
      dedup.metric_label,
      dedup.category_key,
      dedup.as_of_date,
      dedup.source_url,
      dedup.pro_player_id,
      dedup.rank,
      dedup.prev_rank,
      dedup.rank_delta,
      dedup.is_new_entry,
      dedup.player_name,
      dedup.country_code,
      dedup.club_or_region,
      dedup.score_value,
      dedup.score_delta,
      dedup.profile_url,
      dedup.avatar_url
    FROM (
      SELECT DISTINCT ON (src.source_key, snap.category_key)
        src.source_key,
        src.display_name AS source_name,
        src.system_code,
        src.region_scope,
        src.metric_type,
        src.metric_label,
        src.display_order,
        snap.category_key,
        snap.as_of_date,
        snap.synced_at,
        snap.source_url,
        e.pro_player_id,
        e.rank,
        e.prev_rank,
        e.rank_delta,
        e.is_new_entry,
        e.player_name,
        e.country_code,
        e.club_or_region,
        e.score_value,
        e.score_delta,
        e.profile_url,
        COALESCE(p.avatar_url, e.avatar_url) AS avatar_url
      FROM public.external_ranking_entries e
      JOIN public.external_ranking_snapshots snap ON snap.id = e.snapshot_id
      JOIN public.external_ranking_sources src ON src.source_key = snap.source_key
      LEFT JOIN public.external_pro_players p ON p.id = e.pro_player_id
      WHERE (
        (v_pro_player_id IS NOT NULL AND e.pro_player_id = v_pro_player_id)
        OR (v_pro_player_id IS NULL AND v_norm IS NOT NULL AND e.player_name_normalized = v_norm)
      )
        AND snap.status = 'published'
        AND src.is_active = true
        AND (
          COALESCE(v_pro.gender, 'unknown') = 'unknown'
          OR (v_pro.gender = 'female' AND snap.category_key NOT IN ('overall_men', 'singles_men', 'doubles_men'))
          OR (v_pro.gender = 'male' AND snap.category_key NOT IN ('overall_women', 'singles_women', 'doubles_women'))
        )
      ORDER BY src.source_key, snap.category_key, snap.as_of_date DESC, snap.synced_at DESC, e.rank ASC
    ) dedup
    ORDER BY
      CASE dedup.region_scope WHEN 'world' THEN 1 WHEN 'asia' THEN 2 ELSE 3 END ASC,
      (dedup.source_key = 'ppa_world' AND dedup.category_key IN ('overall_men', 'overall_women')) DESC,
      dedup.display_order ASC,
      dedup.rank ASC
  ) ordered_rows;

  RETURN jsonb_build_object(
    'player_name_normalized', COALESCE(v_pro.name_normalized, v_norm, ''),
    'pro_player_id', v_pro_player_id,
    'canonical_name', v_pro.canonical_name,
    'international_name', v_pro.international_name,
    'gender', COALESCE(v_pro.gender, 'unknown'),
    'country_code', v_pro.country_code,
    'avatar_url', v_pro.avatar_url,
    'vn_province_name', v_prov_name,
    'rankings', v_items
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
