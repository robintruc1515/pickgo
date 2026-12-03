-- ============================================================================
-- Migration 079: PickGo Hidden Skill Engine
-- - 4 Metallic Racket Tiers (tier_1..tier_4) with ±15 hysteresis
-- - Server-only hidden MMR + reliability + APPEND-ONLY ledger (zero client read)
-- - Public-safe projections: player_skill_badges, club_top_tier_honors, skill_promotion_notifications
-- - Backfill RPC recompute_hidden_skill_from_verified_matches()
-- - Onboarding RPC set_initial_hidden_skill_tier(p_tier_code)
-- - Server-side pairing RPC generate_balanced_pairs_for_club(p_club_id, p_player_ids)
-- ============================================================================

-- 1. Policy versions table (SERVER-ONLY)
CREATE TABLE IF NOT EXISTS public.skill_tier_policy_versions (
  version INT PRIMARY KEY,
  is_active BOOLEAN NOT NULL DEFAULT false,
  config JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.skill_tier_policy_versions (version, is_active, config)
VALUES (
  1,
  true,
  jsonb_build_object(
    'ghost_default_mmr', 1000,
    'hysteresis_buffer', 15,
    'doubles_weights', jsonb_build_object('high', 0.4, 'low', 0.6),
    'min_club_top_matches', 3,
    'tiers', jsonb_build_array(
      jsonb_build_object('code', 'tier_1', 'name', 'Vợt Đồng', 'order', 1, 'start_mmr', 880, 'max_exclusive', 920),
      jsonb_build_object('code', 'tier_2', 'name', 'Vợt Bạc', 'order', 2, 'start_mmr', 960, 'min_inclusive', 920, 'max_exclusive', 1000),
      jsonb_build_object('code', 'tier_3', 'name', 'Vợt Vàng', 'order', 3, 'start_mmr', 1040, 'min_inclusive', 1000, 'max_exclusive', 1080),
      jsonb_build_object('code', 'tier_4', 'name', 'Vợt Bạch Kim', 'order', 4, 'start_mmr', 1100, 'min_inclusive', 1080)
    )
  )
)
ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.skill_tier_policy_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.skill_tier_policy_versions FROM anon, authenticated;

-- 2. Player hidden ratings table (SERVER-ONLY)
CREATE TABLE IF NOT EXISTS public.player_hidden_ratings (
  player_id UUID PRIMARY KEY REFERENCES public.players(id) ON DELETE CASCADE,
  club_id UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  policy_version INT NOT NULL DEFAULT 1 REFERENCES public.skill_tier_policy_versions(version),
  hidden_mmr NUMERIC(8,2) NOT NULL DEFAULT 1000.00,
  reliability_score NUMERIC(5,2) NOT NULL DEFAULT 1.00,
  current_tier TEXT NOT NULL DEFAULT 'tier_3' CHECK (current_tier IN ('tier_1','tier_2','tier_3','tier_4')),
  verified_matches_count INT NOT NULL DEFAULT 0,
  distinct_peers_count INT NOT NULL DEFAULT 0,
  last_match_at TIMESTAMPTZ,
  initial_tier_source TEXT NOT NULL DEFAULT 'ghost_default' CHECK (initial_tier_source IN ('ghost_default','onboarding_self_select')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_player_hidden_ratings_club_rank
  ON public.player_hidden_ratings (club_id, hidden_mmr DESC, reliability_score DESC, verified_matches_count DESC, player_id ASC);
CREATE INDEX IF NOT EXISTS idx_player_hidden_ratings_profile
  ON public.player_hidden_ratings (profile_id) WHERE profile_id IS NOT NULL;

ALTER TABLE public.player_hidden_ratings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.player_hidden_ratings FROM anon, authenticated;

-- 3. Append-only rating ledger (SERVER-ONLY)
CREATE TABLE IF NOT EXISTS public.player_hidden_rating_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  match_id UUID REFERENCES public.matches(id) ON DELETE SET NULL,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  club_id UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  policy_version INT NOT NULL DEFAULT 1,
  mmr_before NUMERIC(8,2) NOT NULL,
  mmr_after NUMERIC(8,2) NOT NULL,
  mmr_delta NUMERIC(8,2) NOT NULL,
  tier_before TEXT NOT NULL,
  tier_after TEXT NOT NULL,
  k_factor INT NOT NULL,
  match_weight_m NUMERIC(4,2) NOT NULL,
  event_type TEXT NOT NULL DEFAULT 'match_verified',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hidden_rating_ledger_player_time
  ON public.player_hidden_rating_ledger (player_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hidden_rating_ledger_match
  ON public.player_hidden_rating_ledger (match_id) WHERE match_id IS NOT NULL;

ALTER TABLE public.player_hidden_rating_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.player_hidden_rating_ledger FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_hidden_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('pickgo.allow_recompute', true) = 'true' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'player_hidden_rating_ledger is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_hidden_ledger_mutation ON public.player_hidden_rating_ledger;
CREATE TRIGGER trg_prevent_hidden_ledger_mutation
  BEFORE UPDATE OR DELETE ON public.player_hidden_rating_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_hidden_ledger_mutation();

-- 4. Public-safe projection: player_skill_badges (NO MMR / reliability / delta)
CREATE TABLE IF NOT EXISTS public.player_skill_badges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id UUID UNIQUE REFERENCES public.players(id) ON DELETE CASCADE,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  club_id UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  tier_code TEXT NOT NULL CHECK (tier_code IN ('tier_1','tier_2','tier_3','tier_4')),
  tier_name TEXT NOT NULL,
  tier_order SMALLINT NOT NULL CHECK (tier_order BETWEEN 1 AND 4),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_player_skill_badges_profile_solo
  ON public.player_skill_badges (profile_id)
  WHERE player_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_player_skill_badges_profile
  ON public.player_skill_badges (profile_id) WHERE profile_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_player_skill_badges_club_tier
  ON public.player_skill_badges (club_id, tier_code);

ALTER TABLE public.player_skill_badges ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.player_skill_badges FROM anon, authenticated;
GRANT SELECT ON public.player_skill_badges TO anon, authenticated;

DROP POLICY IF EXISTS "Public read player_skill_badges" ON public.player_skill_badges;
CREATE POLICY "Public read player_skill_badges"
  ON public.player_skill_badges
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- 5. Public-safe projection: club_top_tier_honors (Top 1-2-3 per club)
CREATE TABLE IF NOT EXISTS public.club_top_tier_honors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  top_rank SMALLINT NOT NULL CHECK (top_rank BETWEEN 1 AND 3),
  title_label TEXT NOT NULL,
  tier_code TEXT NOT NULL CHECK (tier_code IN ('tier_1','tier_2','tier_3','tier_4')),
  tier_name TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, top_rank),
  UNIQUE (club_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_club_top_tier_honors_profile
  ON public.club_top_tier_honors (profile_id) WHERE profile_id IS NOT NULL;

ALTER TABLE public.club_top_tier_honors ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.club_top_tier_honors FROM anon, authenticated;
GRANT SELECT ON public.club_top_tier_honors TO anon, authenticated;

DROP POLICY IF EXISTS "Public read club_top_tier_honors" ON public.club_top_tier_honors;
CREATE POLICY "Public read club_top_tier_honors"
  ON public.club_top_tier_honors
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- 6. Promotion notifications (only upgrades & Top 3 entry; silent on downgrade)
CREATE TABLE IF NOT EXISTS public.skill_promotion_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  club_id UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  notification_type TEXT NOT NULL CHECK (notification_type IN ('tier_upgrade', 'club_top_entry')),
  new_tier_code TEXT NOT NULL CHECK (new_tier_code IN ('tier_1','tier_2','tier_3','tier_4')),
  new_tier_name TEXT NOT NULL,
  top_rank SMALLINT CHECK (top_rank BETWEEN 1 AND 3),
  title_label TEXT,
  celebrated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_skill_promo_notif_user_unseen
  ON public.skill_promotion_notifications (user_id, created_at DESC)
  WHERE celebrated_at IS NULL;

ALTER TABLE public.skill_promotion_notifications ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, DELETE, TRUNCATE ON public.skill_promotion_notifications FROM anon, authenticated;
REVOKE ALL ON public.skill_promotion_notifications FROM anon;
GRANT SELECT, UPDATE (celebrated_at) ON public.skill_promotion_notifications TO authenticated;

DROP POLICY IF EXISTS "Users read own skill promotions" ON public.skill_promotion_notifications;
CREATE POLICY "Users read own skill promotions"
  ON public.skill_promotion_notifications
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users mark own skill promotions celebrated" ON public.skill_promotion_notifications;
CREATE POLICY "Users mark own skill promotions celebrated"
  ON public.skill_promotion_notifications
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 7. Pure SQL Helper Functions
-- ============================================================================

CREATE OR REPLACE FUNCTION public._hidden_skill_tier_name(p_tier TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_tier
    WHEN 'tier_1' THEN 'Vợt Đồng'
    WHEN 'tier_2' THEN 'Vợt Bạc'
    WHEN 'tier_3' THEN 'Vợt Vàng'
    WHEN 'tier_4' THEN 'Vợt Bạch Kim'
    ELSE 'Vợt Vàng'
  END;
$$;

CREATE OR REPLACE FUNCTION public._hidden_skill_tier_order(p_tier TEXT)
RETURNS SMALLINT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_tier
    WHEN 'tier_1' THEN 1::SMALLINT
    WHEN 'tier_2' THEN 2::SMALLINT
    WHEN 'tier_3' THEN 3::SMALLINT
    WHEN 'tier_4' THEN 4::SMALLINT
    ELSE 3::SMALLINT
  END;
$$;

CREATE OR REPLACE FUNCTION public._hidden_skill_start_mmr(p_tier TEXT)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_tier
    WHEN 'tier_1' THEN 880.00
    WHEN 'tier_2' THEN 960.00
    WHEN 'tier_3' THEN 1040.00
    WHEN 'tier_4' THEN 1100.00
    ELSE 1000.00
  END;
$$;

CREATE OR REPLACE FUNCTION public._hidden_skill_eval_hysteresis(
  p_current_tier TEXT,
  p_new_mmr NUMERIC
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_tier TEXT := COALESCE(p_current_tier, 'tier_3');
BEGIN
  -- Upgrades with ±15 hysteresis
  IF v_tier = 'tier_1' AND p_new_mmr >= 935 THEN v_tier := 'tier_2'; END IF;
  IF v_tier = 'tier_2' AND p_new_mmr >= 1015 THEN v_tier := 'tier_3'; END IF;
  IF v_tier = 'tier_3' AND p_new_mmr >= 1095 THEN v_tier := 'tier_4'; END IF;

  -- Downgrades with ±15 hysteresis
  IF v_tier = 'tier_4' AND p_new_mmr < 1065 THEN v_tier := 'tier_3'; END IF;
  IF v_tier = 'tier_3' AND p_new_mmr < 985 THEN v_tier := 'tier_2'; END IF;
  IF v_tier = 'tier_2' AND p_new_mmr < 905 THEN v_tier := 'tier_1'; END IF;

  RETURN v_tier;
END;
$$;

CREATE OR REPLACE FUNCTION public._hidden_skill_club_top_label(p_rank INT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_rank
    WHEN 1 THEN 'Đỉnh Bảng CLB'
    WHEN 2 THEN 'Nhì Bảng CLB'
    WHEN 3 THEN 'Top 3 Bảng CLB'
    ELSE 'Top 3 Bảng CLB'
  END;
$$;

-- Refresh Top 1-2-3 honors for a single club
CREATE OR REPLACE FUNCTION public._hidden_skill_refresh_club_top(
  p_club_id UUID,
  p_emit_notifications BOOLEAN DEFAULT false
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_top UUID[];
  v_rec RECORD;
  v_rank INT := 0;
BEGIN
  IF p_club_id IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(array_agg(player_id), ARRAY[]::UUID[])
  INTO v_old_top
  FROM public.club_top_tier_honors
  WHERE club_id = p_club_id;

  DELETE FROM public.club_top_tier_honors
  WHERE club_id = p_club_id;

  FOR v_rec IN
    SELECT
      r.player_id,
      r.profile_id,
      r.current_tier
    FROM public.player_hidden_ratings r
    WHERE r.club_id = p_club_id
      AND r.verified_matches_count >= 3
    ORDER BY
      r.hidden_mmr DESC,
      r.reliability_score DESC,
      r.verified_matches_count DESC,
      r.player_id ASC
    LIMIT 3
  LOOP
    v_rank := v_rank + 1;
    INSERT INTO public.club_top_tier_honors (
      club_id,
      player_id,
      profile_id,
      top_rank,
      title_label,
      tier_code,
      tier_name,
      updated_at
    )
    VALUES (
      p_club_id,
      v_rec.player_id,
      v_rec.profile_id,
      v_rank,
      public._hidden_skill_club_top_label(v_rank),
      v_rec.current_tier,
      public._hidden_skill_tier_name(v_rec.current_tier),
      now()
    );

    IF p_emit_notifications
       AND v_rec.profile_id IS NOT NULL
       AND NOT (v_rec.player_id = ANY(v_old_top)) THEN
      INSERT INTO public.skill_promotion_notifications (
        user_id,
        club_id,
        notification_type,
        new_tier_code,
        new_tier_name,
        top_rank,
        title_label
      )
      VALUES (
        v_rec.profile_id,
        p_club_id,
        'club_top_entry',
        v_rec.current_tier,
        public._hidden_skill_tier_name(v_rec.current_tier),
        v_rank,
        public._hidden_skill_club_top_label(v_rank)
      );
    END IF;
  END LOOP;
END;
$$;

-- ============================================================================
-- 8. Core Match Application & Chronological Backfill RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public._hidden_skill_apply_match_internal(
  p_match_id UUID,
  p_event_type TEXT DEFAULT 'match_verified',
  p_emit_notifications BOOLEAN DEFAULT true
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_m RECORD;
  v_t1_players UUID[];
  v_t2_players UUID[];
  v_all_players UUID[];
  v_pid UUID;
  v_p_row RECORD;
  v_r1 NUMERIC;
  v_r2 NUMERIC;
  v_expected_1 NUMERIC;
  v_expected_2 NUMERIC;
  v_pts1 NUMERIC := 0;
  v_pts2 NUMERIC := 0;
  v_total_pts NUMERIC := 0;
  v_s_adj1 NUMERIC;
  v_s_adj2 NUMERIC;
  v_weight_m NUMERIC := 1.0;
  v_margin_cap NUMERIC := 1.0;
  v_winner_side INT;
  v_stronger_side INT;
  v_k INT;
  v_mmr_before NUMERIC;
  v_mmr_after NUMERIC;
  v_delta NUMERIC;
  v_tier_before TEXT;
  v_tier_after TEXT;
  v_rel NUMERIC;
  v_matches_12m INT;
  v_peers INT;
  v_days_since NUMERIC;
  v_match_ts TIMESTAMPTZ;
BEGIN
  SELECT
    m.id,
    m.tournament_id,
    m.team1_id,
    m.team2_id,
    m.winner_id,
    m.status,
    COALESCE(m.walkover, false) AS walkover,
    m.bracket_round,
    COALESCE(m.completed_at, m.created_at) AS match_ts,
    t.club_id,
    t.tier_key,
    c.format AS category_format
  INTO v_m
  FROM public.matches m
  JOIN public.tournaments t ON t.id = m.tournament_id
  LEFT JOIN public.categories c ON c.id = m.category_id
  WHERE m.id = p_match_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Only completed non-walkover matches with clear winner
  IF v_m.status::TEXT <> 'completed' OR v_m.walkover OR v_m.winner_id IS NULL THEN
    RETURN false;
  END IF;

  -- Ignore water matches explicitly if tagged
  IF LOWER(COALESCE(v_m.tier_key, '')) IN ('water_match', 'keo_nuoc', 'casual') THEN
    RETURN false;
  END IF;

  IF v_m.winner_id = v_m.team1_id THEN
    v_winner_side := 1;
  ELSIF v_m.winner_id = v_m.team2_id THEN
    v_winner_side := 2;
  ELSE
    RETURN false;
  END IF;

  v_match_ts := v_m.match_ts;

  -- Match weight M
  IF v_m.bracket_round IS NOT NULL AND v_m.bracket_round >= 3 THEN
    v_weight_m := 1.20;
  ELSIF v_m.bracket_round IS NOT NULL AND v_m.bracket_round >= 1 THEN
    v_weight_m := 1.15;
  ELSIF UPPER(COALESCE(v_m.tier_key, '')) = 'L3' THEN
    v_weight_m := 1.20;
  ELSIF UPPER(COALESCE(v_m.tier_key, '')) = 'L2' THEN
    v_weight_m := 1.05;
  ELSE
    v_weight_m := 1.00;
  END IF;

  -- Resolve active players for team1 & team2 from team_roster
  SELECT COALESCE(array_agg(tr.player_id ORDER BY tr.created_at, tr.id), ARRAY[]::UUID[])
  INTO v_t1_players
  FROM public.team_roster tr
  WHERE tr.team_id = v_m.team1_id AND tr.is_active = true AND tr.player_id IS NOT NULL;

  SELECT COALESCE(array_agg(tr.player_id ORDER BY tr.created_at, tr.id), ARRAY[]::UUID[])
  INTO v_t2_players
  FROM public.team_roster tr
  WHERE tr.team_id = v_m.team2_id AND tr.is_active = true AND tr.player_id IS NOT NULL;

  IF cardinality(v_t1_players) = 0 OR cardinality(v_t2_players) = 0 THEN
    RETURN false;
  END IF;

  v_all_players := v_t1_players || v_t2_players;

  -- Ensure every participant has a hidden rating row (Ghost default = 1000 / tier_3)
  FOREACH v_pid IN ARRAY v_all_players
  LOOP
    SELECT id, club_id, profile_id INTO v_p_row FROM public.players WHERE id = v_pid;
    IF FOUND THEN
      INSERT INTO public.player_hidden_ratings (
        player_id, club_id, profile_id, policy_version, hidden_mmr, reliability_score, current_tier, initial_tier_source
      )
      VALUES (
        v_p_row.id,
        COALESCE(v_p_row.club_id, v_m.club_id),
        v_p_row.profile_id,
        1,
        1000.00,
        1.00,
        'tier_3',
        'ghost_default'
      )
      ON CONFLICT (player_id) DO UPDATE SET
        profile_id = COALESCE(public.player_hidden_ratings.profile_id, EXCLUDED.profile_id),
        club_id = COALESCE(public.player_hidden_ratings.club_id, EXCLUDED.club_id);
    END IF;
  END LOOP;

  -- Compute Team 1 and Team 2 strength (0.4 * max + 0.6 * min for doubles)
  IF cardinality(v_t1_players) >= 2 THEN
    SELECT 0.4 * GREATEST(a.hidden_mmr, b.hidden_mmr) + 0.6 * LEAST(a.hidden_mmr, b.hidden_mmr)
    INTO v_r1
    FROM public.player_hidden_ratings a, public.player_hidden_ratings b
    WHERE a.player_id = v_t1_players[1] AND b.player_id = v_t1_players[2];
  ELSE
    SELECT hidden_mmr INTO v_r1 FROM public.player_hidden_ratings WHERE player_id = v_t1_players[1];
  END IF;

  IF cardinality(v_t2_players) >= 2 THEN
    SELECT 0.4 * GREATEST(a.hidden_mmr, b.hidden_mmr) + 0.6 * LEAST(a.hidden_mmr, b.hidden_mmr)
    INTO v_r2
    FROM public.player_hidden_ratings a, public.player_hidden_ratings b
    WHERE a.player_id = v_t2_players[1] AND b.player_id = v_t2_players[2];
  ELSE
    SELECT hidden_mmr INTO v_r2 FROM public.player_hidden_ratings WHERE player_id = v_t2_players[1];
  END IF;

  v_expected_1 := 1.0 / (1.0 + POWER(10.0, (v_r2 - v_r1) / 400.0));
  v_expected_2 := 1.0 - v_expected_1;

  -- Score ratio from game_scores
  SELECT COALESCE(SUM(team1_score), 0), COALESCE(SUM(team2_score), 0)
  INTO v_pts1, v_pts2
  FROM public.game_scores
  WHERE match_id = p_match_id;

  v_total_pts := GREATEST(0, v_pts1) + GREATEST(0, v_pts2);
  IF v_total_pts > 0 THEN
    v_s_adj1 := 0.7 * (CASE WHEN v_winner_side = 1 THEN 1.0 ELSE 0.0 END) + 0.3 * (GREATEST(0, v_pts1) / v_total_pts);
    v_s_adj2 := 0.7 * (CASE WHEN v_winner_side = 2 THEN 1.0 ELSE 0.0 END) + 0.3 * (GREATEST(0, v_pts2) / v_total_pts);
  ELSE
    v_s_adj1 := CASE WHEN v_winner_side = 1 THEN 1.0 ELSE 0.0 END;
    v_s_adj2 := CASE WHEN v_winner_side = 2 THEN 1.0 ELSE 0.0 END;
  END IF;

  v_stronger_side := CASE WHEN v_r1 >= v_r2 THEN 1 ELSE 2 END;
  IF ABS(v_r1 - v_r2) > 350 AND v_winner_side = v_stronger_side THEN
    v_margin_cap := 0.50;
  END IF;

  -- Update each player on Team 1 and Team 2
  FOREACH v_pid IN ARRAY v_all_players
  LOOP
    SELECT
      hidden_mmr,
      reliability_score,
      current_tier,
      verified_matches_count,
      distinct_peers_count,
      last_match_at,
      profile_id,
      club_id
    INTO v_p_row
    FROM public.player_hidden_ratings
    WHERE player_id = v_pid;

    v_mmr_before := v_p_row.hidden_mmr;
    v_tier_before := v_p_row.current_tier;
    v_rel := COALESCE(v_p_row.reliability_score, 1.0);

    IF v_rel < 40 THEN v_k := 40;
    ELSIF v_rel < 75 THEN v_k := 24;
    ELSE v_k := 16;
    END IF;

    IF v_pid = ANY(v_t1_players) THEN
      v_delta := v_k * v_weight_m * v_margin_cap * (v_s_adj1 - v_expected_1);
      IF v_winner_side = 1 THEN v_delta := GREATEST(1.00, v_delta);
      ELSE v_delta := LEAST(-1.00, v_delta);
      END IF;
    ELSE
      v_delta := v_k * v_weight_m * v_margin_cap * (v_s_adj2 - v_expected_2);
      IF v_winner_side = 2 THEN v_delta := GREATEST(1.00, v_delta);
      ELSE v_delta := LEAST(-1.00, v_delta);
      END IF;
    END IF;

    v_delta := ROUND(v_delta, 2);
    v_mmr_after := GREATEST(400.00, ROUND(v_mmr_before + v_delta, 2));
    v_tier_after := public._hidden_skill_eval_hysteresis(v_tier_before, v_mmr_after);

    -- Update reliability metrics
    v_matches_12m := v_p_row.verified_matches_count + 1;
    v_peers := LEAST(15, v_p_row.distinct_peers_count + GREATEST(1, cardinality(v_all_players) - 1));
    v_days_since := CASE
      WHEN v_p_row.last_match_at IS NULL THEN 0
      ELSE GREATEST(0, EXTRACT(EPOCH FROM (v_match_ts - v_p_row.last_match_at)) / 86400.0)
    END;

    v_rel := ROUND(
      LEAST(
        100.0,
        GREATEST(
          1.0,
          40.0 * LEAST(1.0, v_matches_12m / 25.0)
          + 40.0 * LEAST(1.0, v_peers / 15.0)
          + 20.0 * (CASE WHEN v_days_since <= 30 THEN 1.0 ELSE GREATEST(0.2, 1.0 - FLOOR((v_days_since - 30) / 30.0) * 0.2) END)
        )
      ),
      2
    );

    UPDATE public.player_hidden_ratings
    SET
      hidden_mmr = v_mmr_after,
      reliability_score = v_rel,
      current_tier = v_tier_after,
      verified_matches_count = v_p_row.verified_matches_count + 1,
      distinct_peers_count = v_peers,
      last_match_at = GREATEST(COALESCE(v_p_row.last_match_at, v_match_ts), v_match_ts),
      updated_at = now()
    WHERE player_id = v_pid;

    INSERT INTO public.player_hidden_rating_ledger (
      player_id, match_id, tournament_id, club_id, policy_version,
      mmr_before, mmr_after, mmr_delta, tier_before, tier_after,
      k_factor, match_weight_m, event_type
    )
    VALUES (
      v_pid, p_match_id, v_m.tournament_id, COALESCE(v_p_row.club_id, v_m.club_id), 1,
      v_mmr_before, v_mmr_after, v_delta, v_tier_before, v_tier_after,
      v_k, v_weight_m, p_event_type
    );

    -- Sync public-safe badge
    INSERT INTO public.player_skill_badges (
      player_id, profile_id, club_id, tier_code, tier_name, tier_order, updated_at
    )
    VALUES (
      v_pid,
      v_p_row.profile_id,
      COALESCE(v_p_row.club_id, v_m.club_id),
      v_tier_after,
      public._hidden_skill_tier_name(v_tier_after),
      public._hidden_skill_tier_order(v_tier_after),
      now()
    )
    ON CONFLICT (player_id) DO UPDATE SET
      profile_id = COALESCE(EXCLUDED.profile_id, public.player_skill_badges.profile_id),
      club_id = COALESCE(EXCLUDED.club_id, public.player_skill_badges.club_id),
      tier_code = EXCLUDED.tier_code,
      tier_name = EXCLUDED.tier_name,
      tier_order = EXCLUDED.tier_order,
      updated_at = now();

    -- Notify ONLY on tier UPGRADE (silent on downgrade)
    IF p_emit_notifications
       AND v_p_row.profile_id IS NOT NULL
       AND public._hidden_skill_tier_order(v_tier_after) > public._hidden_skill_tier_order(v_tier_before) THEN
      INSERT INTO public.skill_promotion_notifications (
        user_id, club_id, notification_type, new_tier_code, new_tier_name
      )
      VALUES (
        v_p_row.profile_id,
        COALESCE(v_p_row.club_id, v_m.club_id),
        'tier_upgrade',
        v_tier_after,
        public._hidden_skill_tier_name(v_tier_after)
      );
    END IF;
  END LOOP;

  RETURN true;
END;
$$;

-- Full chronological backfill / recompute RPC
CREATE OR REPLACE FUNCTION public.recompute_hidden_skill_from_verified_matches()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_m_rec RECORD;
  v_c_rec RECORD;
  v_processed INT := 0;
BEGIN
  PERFORM set_config('pickgo.allow_recompute', 'true', true);

  -- Reset ledger & match-derived ratings cleanly while preserving onboarding initial_tier_source
  DELETE FROM public.player_hidden_rating_ledger;
  DELETE FROM public.club_top_tier_honors;

  UPDATE public.player_hidden_ratings
  SET
    hidden_mmr = CASE
      WHEN initial_tier_source = 'onboarding_self_select' THEN public._hidden_skill_start_mmr(current_tier)
      ELSE 1000.00
    END,
    reliability_score = 1.00,
    current_tier = CASE
      WHEN initial_tier_source = 'onboarding_self_select' THEN current_tier
      ELSE 'tier_3'
    END,
    verified_matches_count = 0,
    distinct_peers_count = 0,
    last_match_at = NULL,
    updated_at = now();

  -- Seed all existing players that don't yet have a hidden rating row
  INSERT INTO public.player_hidden_ratings (
    player_id, club_id, profile_id, policy_version, hidden_mmr, reliability_score, current_tier, initial_tier_source
  )
  SELECT
    p.id,
    p.club_id,
    p.profile_id,
    1,
    1000.00,
    1.00,
    'tier_3',
    'ghost_default'
  FROM public.players p
  ON CONFLICT (player_id) DO NOTHING;

  -- Replay all verified/completed matches chronologically
  FOR v_m_rec IN
    SELECT m.id
    FROM public.matches m
    WHERE m.status::TEXT = 'completed'
      AND COALESCE(m.walkover, false) = false
      AND m.winner_id IS NOT NULL
    ORDER BY
      COALESCE(m.completed_at, m.created_at) ASC,
      COALESCE(m.round, 0) ASC,
      COALESCE(m.match_index, 0) ASC,
      m.id ASC
  LOOP
    IF public._hidden_skill_apply_match_internal(v_m_rec.id, 'backfill_replay', false) THEN
      v_processed := v_processed + 1;
    END IF;
  END LOOP;

  -- Ensure every player has a public-safe badge row
  INSERT INTO public.player_skill_badges (
    player_id, profile_id, club_id, tier_code, tier_name, tier_order, updated_at
  )
  SELECT
    r.player_id,
    r.profile_id,
    r.club_id,
    r.current_tier,
    public._hidden_skill_tier_name(r.current_tier),
    public._hidden_skill_tier_order(r.current_tier),
    now()
  FROM public.player_hidden_ratings r
  ON CONFLICT (player_id) DO UPDATE SET
    profile_id = COALESCE(EXCLUDED.profile_id, public.player_skill_badges.profile_id),
    club_id = COALESCE(EXCLUDED.club_id, public.player_skill_badges.club_id),
    tier_code = EXCLUDED.tier_code,
    tier_name = EXCLUDED.tier_name,
    tier_order = EXCLUDED.tier_order,
    updated_at = now();

  -- Refresh Top 1-2-3 per club
  FOR v_c_rec IN SELECT DISTINCT club_id FROM public.player_hidden_ratings WHERE club_id IS NOT NULL
  LOOP
    PERFORM public._hidden_skill_refresh_club_top(v_c_rec.club_id, false);
  END LOOP;

  PERFORM set_config('pickgo.allow_recompute', 'false', true);

  RETURN jsonb_build_object(
    'processed_matches', v_processed,
    'players_rated', (SELECT count(*) FROM public.player_hidden_ratings),
    'club_top_honors', (SELECT count(*) FROM public.club_top_tier_honors)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.recompute_hidden_skill_from_verified_matches() FROM PUBLIC, anon, authenticated;

-- Trigger on matches completion
CREATE OR REPLACE FUNCTION public._trg_on_match_completed_skill()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club_id UUID;
BEGIN
  IF NEW.status::TEXT = 'completed' AND COALESCE(NEW.walkover, false) = false AND NEW.winner_id IS NOT NULL THEN
    -- Avoid double-applying if already logged in ledger
    IF NOT EXISTS (SELECT 1 FROM public.player_hidden_rating_ledger WHERE match_id = NEW.id) THEN
      IF public._hidden_skill_apply_match_internal(NEW.id, 'match_verified', true) THEN
        SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = NEW.tournament_id;
        PERFORM public._hidden_skill_refresh_club_top(v_club_id, true);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_match_completed_hidden_skill ON public.matches;
CREATE TRIGGER trg_match_completed_hidden_skill
  AFTER INSERT OR UPDATE OF status, winner_id ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public._trg_on_match_completed_skill();

-- Trigger on score revision -> full clean recompute
CREATE OR REPLACE FUNCTION public._trg_on_match_score_revision_skill()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.recompute_hidden_skill_from_verified_matches();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_match_score_revision_hidden_skill ON public.match_score_revisions;
CREATE TRIGGER trg_match_score_revision_hidden_skill
  AFTER INSERT ON public.match_score_revisions
  FOR EACH ROW
  EXECUTE FUNCTION public._trg_on_match_score_revision_skill();

-- ============================================================================
-- 9. Onboarding RPC (4 Metallic Rackets)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_initial_hidden_skill_tier(p_tier_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_start_mmr NUMERIC;
  v_tier_name TEXT;
  v_tier_order SMALLINT;
  v_updated_players INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_tier_code NOT IN ('tier_1','tier_2','tier_3','tier_4') THEN
    RAISE EXCEPTION 'Invalid tier_code: %', p_tier_code;
  END IF;

  v_start_mmr := public._hidden_skill_start_mmr(p_tier_code);
  v_tier_name := public._hidden_skill_tier_name(p_tier_code);
  v_tier_order := public._hidden_skill_tier_order(p_tier_code);

  -- Update existing player_hidden_ratings for this profile ONLY when 0 verified matches
  UPDATE public.player_hidden_ratings r
  SET
    hidden_mmr = v_start_mmr,
    current_tier = p_tier_code,
    initial_tier_source = 'onboarding_self_select',
    updated_at = now()
  WHERE r.profile_id = v_uid
    AND r.verified_matches_count = 0;

  GET DIAGNOSTICS v_updated_players = ROW_COUNT;

  -- Sync player_skill_badges for any linked players with 0 verified matches
  UPDATE public.player_skill_badges b
  SET
    tier_code = p_tier_code,
    tier_name = v_tier_name,
    tier_order = v_tier_order,
    updated_at = now()
  FROM public.player_hidden_ratings r
  WHERE b.player_id = r.player_id
    AND r.profile_id = v_uid
    AND r.verified_matches_count = 0;

  -- Also upsert profile-level solo badge if user has no linked player rows yet
  IF NOT EXISTS (SELECT 1 FROM public.player_skill_badges WHERE profile_id = v_uid) THEN
    INSERT INTO public.player_skill_badges (
      player_id, profile_id, club_id, tier_code, tier_name, tier_order, updated_at
    )
    VALUES (
      NULL, v_uid, NULL, p_tier_code, v_tier_name, v_tier_order, now()
    )
    ON CONFLICT (profile_id) WHERE player_id IS NULL DO UPDATE SET
      tier_code = EXCLUDED.tier_code,
      tier_name = EXCLUDED.tier_name,
      tier_order = EXCLUDED.tier_order,
      updated_at = now();
  END IF;

  -- Audit log (no raw MMR leaked in client response)
  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_uid,
    'set_initial_hidden_skill_tier',
    'profile',
    v_uid,
    jsonb_build_object('tier_code', p_tier_code, 'tier_name', v_tier_name, 'updated_players', v_updated_players)
  );

  RETURN jsonb_build_object(
    'tier_code', p_tier_code,
    'tier_name', v_tier_name,
    'tier_order', v_tier_order
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_initial_hidden_skill_tier(TEXT) TO authenticated;

-- ============================================================================
-- 10. Server-Side Balanced Doubles Pairing RPC (Zero MMR Leaked!)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.generate_balanced_pairs_for_club(
  p_club_id UUID,
  p_player_ids UUID[]
)
RETURNS TABLE (
  pair_index INT,
  player_a_id UUID,
  player_a_name TEXT,
  tier_a_code TEXT,
  tier_a_name TEXT,
  player_b_id UUID,
  player_b_name TEXT,
  tier_b_code TEXT,
  tier_b_name TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_count INT;
  v_ordered RECORD;
  v_ids UUID[] := ARRAY[]::UUID[];
  v_names TEXT[] := ARRAY[]::TEXT[];
  v_tiers TEXT[] := ARRAY[]::TEXT[];
  v_i INT;
  v_pairs INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.club_members cm
    WHERE cm.club_id = p_club_id AND cm.user_id = v_uid AND cm.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Only active club members can generate club pairs';
  END IF;

  FOR v_ordered IN
    SELECT
      p.id,
      p.name,
      COALESCE(r.hidden_mmr, 1000.00) AS mmr,
      COALESCE(r.current_tier, 'tier_3') AS tier_code
    FROM public.players p
    LEFT JOIN public.player_hidden_ratings r ON r.player_id = p.id
    WHERE p.id = ANY(p_player_ids)
      AND (p.club_id = p_club_id OR p.club_id IS NULL)
    ORDER BY COALESCE(r.hidden_mmr, 1000.00) DESC, p.id ASC
  LOOP
    v_ids := v_ids || v_ordered.id;
    v_names := v_names || v_ordered.name;
    v_tiers := v_tiers || v_ordered.tier_code;
  END LOOP;

  v_count := COALESCE(cardinality(v_ids), 0);
  v_pairs := v_count / 2;

  FOR v_i IN 1..v_pairs LOOP
    pair_index := v_i;
    player_a_id := v_ids[v_i];
    player_a_name := v_names[v_i];
    tier_a_code := v_tiers[v_i];
    tier_a_name := public._hidden_skill_tier_name(v_tiers[v_i]);
    player_b_id := v_ids[v_count - v_i + 1];
    player_b_name := v_names[v_count - v_i + 1];
    tier_b_code := v_tiers[v_count - v_i + 1];
    tier_b_name := public._hidden_skill_tier_name(v_tiers[v_count - v_i + 1]);
    RETURN NEXT;
  END LOOP;
END;
$$;

GRANT EXECUTE ON FUNCTION public.generate_balanced_pairs_for_club(UUID, UUID[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
