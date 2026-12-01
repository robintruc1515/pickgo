-- ============================================================================
-- Migration 054: Cross-Season Top-3 Pair Blacklist (Additive-Only, Idempotent)
-- ============================================================================
-- 1. public.club_pair_blacklists (canonical player_a_id < player_b_id)
-- 2. public.draws (versioned constrained partner draw audit & live reveal)
-- 3. Additive columns on public.categories (draw_rules) & public.registrations
-- 4. RLS policies + SECURITY DEFINER RPCs + BEFORE INSERT/UPDATE guard trigger
-- 5. Idempotent backfill of 18 Top-3 pairs for CLB Gáy Sớm (Mùa 1 -> Mùa 6)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Table: public.club_pair_blacklists
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.club_pair_blacklists (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id               UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  series_key            TEXT NOT NULL,
  player_a_id           UUID NOT NULL REFERENCES public.players(id) ON DELETE RESTRICT,
  player_b_id           UUID NOT NULL REFERENCES public.players(id) ON DELETE RESTRICT,
  source_tournament_id  UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  source_category_id    UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  source_season_label   TEXT NOT NULL,
  source_season_order   INTEGER NOT NULL DEFAULT 1,
  source_rank           INTEGER NOT NULL CHECK (source_rank >= 1),
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'waived', 'expired')),
  waived_by             UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  waived_at             TIMESTAMPTZ,
  waive_reason          TEXT,
  created_by            UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_blacklist_pair_order CHECK (player_a_id < player_b_id),
  CONSTRAINT uq_club_series_pair UNIQUE (club_id, series_key, player_a_id, player_b_id)
);

CREATE INDEX IF NOT EXISTS idx_club_pair_blacklists_lookup
  ON public.club_pair_blacklists(club_id, series_key, status);

CREATE INDEX IF NOT EXISTS idx_club_pair_blacklists_players
  ON public.club_pair_blacklists(player_a_id, player_b_id);

DROP TRIGGER IF EXISTS trg_club_pair_blacklists_updated_at ON public.club_pair_blacklists;
CREATE TRIGGER trg_club_pair_blacklists_updated_at
  BEFORE UPDATE ON public.club_pair_blacklists
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.club_pair_blacklists ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS club_pair_blacklists_select_member ON public.club_pair_blacklists;
CREATE POLICY club_pair_blacklists_select_member
  ON public.club_pair_blacklists
  FOR SELECT
  USING (public.is_club_member(club_id));

-- ---------------------------------------------------------------------------
-- 2. Table: public.draws (Versioned Partner Draw Snapshots)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.draws (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id                 UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id           UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  category_id             UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  version_number          INTEGER NOT NULL DEFAULT 1,
  rng_seed                TEXT NOT NULL,
  locked_entries_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  result_snapshot         JSONB NOT NULL DEFAULT '[]'::jsonb,
  blacklist_snapshot      JSONB NOT NULL DEFAULT '[]'::jsonb,
  waived_pair_ids         UUID[] NOT NULL DEFAULT '{}'::uuid[],
  relaxed_season_orders   INTEGER[] NOT NULL DEFAULT '{}'::integer[],
  relaxed_pairs           JSONB NOT NULL DEFAULT '[]'::jsonb,
  reason                  TEXT,
  created_by              UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT uq_draws_category_version UNIQUE (category_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_draws_category_latest
  ON public.draws(category_id, version_number DESC);

ALTER TABLE public.draws ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS draws_select_public ON public.draws;
CREATE POLICY draws_select_public
  ON public.draws
  FOR SELECT
  USING (true);

-- ---------------------------------------------------------------------------
-- 3. Additive columns on public.categories & public.registrations
-- ---------------------------------------------------------------------------
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS draw_rules JSONB NOT NULL DEFAULT '{
    "team_formation_mode": "random_draw",
    "enforce_blacklist": false,
    "blacklist_series_key": null,
    "blacklist_top_n": 3,
    "blacklist_scope": "permanent",
    "blacklist_last_n_seasons": null,
    "deadlock_fallback_policy": "block_and_ask"
  }'::jsonb;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS player_id UUID REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS partner_player_id UUID REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS blacklist_review_flag TEXT NOT NULL DEFAULT 'clear';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_registrations_blacklist_review_flag'
  ) THEN
    ALTER TABLE public.registrations
      ADD CONSTRAINT chk_registrations_blacklist_review_flag
      CHECK (blacklist_review_flag IN ('clear', 'fuzzy_warning', 'waived'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_registrations_category_status
  ON public.registrations(category_id, status);

-- ---------------------------------------------------------------------------
-- 4. RPC: get_event_blacklist_public (Zero PII — safe for /register & /live)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_event_blacklist_public(
  p_category_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_series_key TEXT;
  v_blacklist JSONB := '[]'::jsonb;
  v_players JSONB := '[]'::jsonb;
BEGIN
  SELECT c.id, c.tournament_id, c.draw_rules, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_category_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'category_id', p_category_id,
      'club_id', NULL,
      'draw_rules', '{}'::jsonb,
      'blacklist', '[]'::jsonb,
      'players', '[]'::jsonb
    );
  END IF;

  v_series_key := NULLIF(TRIM(COALESCE(v_cat.draw_rules->>'blacklist_series_key', '')), '');

  IF v_cat.club_id IS NOT NULL AND v_series_key IS NOT NULL THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', b.id,
          'player_a_id', b.player_a_id,
          'player_a_name', COALESCE(pa.name, 'VĐV'),
          'player_b_id', b.player_b_id,
          'player_b_name', COALESCE(pb.name, 'VĐV'),
          'source_season_label', b.source_season_label,
          'source_season_order', b.source_season_order,
          'source_rank', b.source_rank,
          'status', b.status
        )
        ORDER BY b.source_season_order DESC, b.source_rank ASC, b.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_blacklist
    FROM public.club_pair_blacklists b
    LEFT JOIN public.players pa ON pa.id = b.player_a_id
    LEFT JOIN public.players pb ON pb.id = b.player_b_id
    WHERE b.club_id = v_cat.club_id
      AND b.series_key = v_series_key
      AND b.status IN ('active', 'waived');
  END IF;

  IF v_cat.club_id IS NOT NULL THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'profile_id', p.profile_id,
          'name', p.name,
          'gender', p.gender,
          'avatar_url', pr.avatar_url
        )
        ORDER BY p.name ASC
      ),
      '[]'::jsonb
    )
    INTO v_players
    FROM public.players p
    LEFT JOIN public.profiles pr ON pr.id = p.profile_id
    WHERE p.club_id = v_cat.club_id;
  END IF;

  RETURN jsonb_build_object(
    'category_id', v_cat.id,
    'club_id', v_cat.club_id,
    'draw_rules', COALESCE(v_cat.draw_rules, '{}'::jsonb),
    'blacklist', v_blacklist,
    'players', v_players
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_event_blacklist_public(UUID) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. RPC: check_pair_blacklist_for_event
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_pair_blacklist_for_event(
  p_category_id UUID,
  p_player_a_id UUID,
  p_player_b_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_enforce BOOLEAN;
  v_series_key TEXT;
  v_scope TEXT;
  v_last_n INTEGER;
  v_max_order INTEGER;
  v_a UUID;
  v_b UUID;
  v_hit RECORD;
BEGIN
  IF p_category_id IS NULL OR p_player_a_id IS NULL OR p_player_b_id IS NULL THEN
    RETURN jsonb_build_object('blocked', false, 'status', 'clear');
  END IF;

  SELECT c.id, c.draw_rules, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_category_id;

  IF NOT FOUND OR v_cat.club_id IS NULL THEN
    RETURN jsonb_build_object('blocked', false, 'status', 'clear');
  END IF;

  v_enforce := COALESCE((v_cat.draw_rules->>'enforce_blacklist')::boolean, false);
  v_series_key := NULLIF(TRIM(COALESCE(v_cat.draw_rules->>'blacklist_series_key', '')), '');

  IF NOT v_enforce OR v_series_key IS NULL THEN
    RETURN jsonb_build_object('blocked', false, 'status', 'clear');
  END IF;

  v_a := LEAST(p_player_a_id, p_player_b_id);
  v_b := GREATEST(p_player_a_id, p_player_b_id);
  v_scope := COALESCE(v_cat.draw_rules->>'blacklist_scope', 'permanent');
  v_last_n := NULLIF(v_cat.draw_rules->>'blacklist_last_n_seasons', '')::integer;

  SELECT b.id, b.status, b.source_season_label, b.source_season_order, b.source_rank
  INTO v_hit
  FROM public.club_pair_blacklists b
  WHERE b.club_id = v_cat.club_id
    AND b.series_key = v_series_key
    AND b.player_a_id = v_a
    AND b.player_b_id = v_b
    AND b.status IN ('active', 'waived')
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('blocked', false, 'status', 'clear');
  END IF;

  IF v_scope = 'last_n_seasons' AND v_last_n IS NOT NULL AND v_last_n > 0 THEN
    SELECT COALESCE(MAX(source_season_order), 0)
    INTO v_max_order
    FROM public.club_pair_blacklists
    WHERE club_id = v_cat.club_id
      AND series_key = v_series_key;

    IF v_hit.source_season_order <= (v_max_order - v_last_n) THEN
      RETURN jsonb_build_object('blocked', false, 'status', 'expired');
    END IF;
  END IF;

  IF v_hit.status = 'waived' THEN
    RETURN jsonb_build_object(
      'blocked', false,
      'status', 'waived',
      'blacklist_id', v_hit.id,
      'source_season_label', v_hit.source_season_label,
      'source_season_order', v_hit.source_season_order,
      'source_rank', v_hit.source_rank
    );
  END IF;

  RETURN jsonb_build_object(
    'blocked', true,
    'status', 'active',
    'blacklist_id', v_hit.id,
    'source_season_label', v_hit.source_season_label,
    'source_season_order', v_hit.source_season_order,
    'source_rank', v_hit.source_rank
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_pair_blacklist_for_event(UUID, UUID, UUID) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Trigger Guard on public.registrations (Server-Authoritative Block)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_registration_blacklist_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_draw_rules JSONB;
  v_mode TEXT;
  v_check JSONB;
BEGIN
  IF NEW.category_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT draw_rules INTO v_draw_rules
  FROM public.categories
  WHERE id = NEW.category_id;

  IF v_draw_rules IS NULL THEN
    RETURN NEW;
  END IF;

  v_mode := COALESCE(v_draw_rules->>'team_formation_mode', 'random_draw');

  -- Only enforce clearing partner if enforce_blacklist is true AND mode is explicitly random_draw
  -- (Preserves 100% backwards compatibility for legacy categories that never configured draw_rules)
  IF v_mode = 'random_draw' AND COALESCE((v_draw_rules->>'enforce_blacklist')::boolean, false) THEN
    NEW.partner_player_id := NULL;
    NEW.partner_name := NULL;
    NEW.partner_phone := NULL;
    NEW.blacklist_review_flag := 'clear';
    RETURN NEW;
  END IF;

  IF NEW.partner_player_id IS NOT NULL THEN
    IF NEW.player_id IS NOT NULL AND NEW.player_id = NEW.partner_player_id THEN
      RAISE EXCEPTION 'SELF_PARTNER_NOT_ALLOWED';
    END IF;

    IF NEW.player_id IS NOT NULL THEN
      v_check := public.check_pair_blacklist_for_event(
        NEW.category_id,
        NEW.player_id,
        NEW.partner_player_id
      );

      IF COALESCE((v_check->>'blocked')::boolean, false) THEN
        RAISE EXCEPTION 'PAIR_BLACKLISTED:%:%',
          COALESCE(v_check->>'source_season_label', 'Mùa trước'),
          COALESCE(v_check->>'source_rank', '3');
      END IF;

      IF (v_check->>'status') = 'waived' THEN
        NEW.blacklist_review_flag := 'waived';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_registrations_blacklist_guard ON public.registrations;
CREATE TRIGGER trg_registrations_blacklist_guard
  BEFORE INSERT OR UPDATE ON public.registrations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_registration_blacklist_guard();

-- ---------------------------------------------------------------------------
-- 7. RPC: sync_season_top_blacklist
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_season_top_blacklist(
  p_tournament_id UUID,
  p_series_key TEXT DEFAULT NULL,
  p_top_n INTEGER DEFAULT 3
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour RECORD;
  v_series TEXT;
  v_season_label TEXT;
  v_season_order INTEGER;
  v_cat RECORD;
  v_team RECORD;
  v_p1 UUID;
  v_p2 UUID;
  v_a UUID;
  v_b UUID;
  v_inserted INTEGER := 0;
  v_skipped INTEGER := 0;
  v_win_pts INTEGER;
BEGIN
  SELECT t.id, t.club_id, t.name, t.slug, t.status
  INTO v_tour
  FROM public.tournaments t
  WHERE t.id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  IF v_tour.club_id IS NULL THEN
    RAISE EXCEPTION 'CLUB_REQUIRED_FOR_BLACKLIST';
  END IF;

  IF NOT public.is_club_staff(v_tour.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  IF v_tour.status <> 'completed' THEN
    RAISE EXCEPTION 'SEASON_NOT_VERIFIED';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.matches
    WHERE tournament_id = p_tournament_id
      AND status IN ('in_progress', 'scheduled')
  ) THEN
    RAISE EXCEPTION 'SEASON_NOT_VERIFIED';
  END IF;

  SELECT * INTO v_cat
  FROM public.categories
  WHERE tournament_id = p_tournament_id
  ORDER BY created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORY_NOT_FOUND';
  END IF;

  v_series := COALESCE(
    NULLIF(TRIM(p_series_key), ''),
    NULLIF(TRIM(COALESCE(v_cat.draw_rules->>'blacklist_series_key', '')), ''),
    regexp_replace(v_tour.slug, '-season-[0-9]+$', '')
  );

  SELECT COALESCE(MAX(source_season_order), 0) + 1
  INTO v_season_order
  FROM public.club_pair_blacklists
  WHERE club_id = v_tour.club_id
    AND series_key = v_series;

  IF v_tour.slug ~ '-season-([0-9]+)$' THEN
    v_season_order := (regexp_match(v_tour.slug, '-season-([0-9]+)$'))[1]::integer;
    v_season_label := 'Mùa ' || v_season_order::text;
  ELSE
    v_season_label := v_tour.name;
  END IF;

  v_win_pts := COALESCE(
    (v_cat.scoring_rules->>'win_points')::integer,
    (v_cat.scoring_rules->>'winPoints')::integer,
    1
  );

  FOR v_team IN
    WITH match_scores AS (
      SELECT
        m.id AS match_id,
        m.team1_id,
        m.team2_id,
        m.winner_id,
        COALESCE(SUM(gs.team1_score), 0) AS t1_pts,
        COALESCE(SUM(gs.team2_score), 0) AS t2_pts
      FROM public.matches m
      LEFT JOIN public.game_scores gs ON gs.match_id = m.id
      WHERE m.category_id = v_cat.id
        AND m.status IN ('completed', 'walkover')
      GROUP BY m.id, m.team1_id, m.team2_id, m.winner_id
    ),
    team_stats AS (
      SELECT
        tm.id AS team_id,
        tm.name AS team_name,
        SUM(CASE WHEN ms.winner_id = tm.id THEN v_win_pts ELSE 0 END) AS ranking_points,
        SUM(
          CASE
            WHEN ms.team1_id = tm.id THEN ms.t1_pts - ms.t2_pts
            WHEN ms.team2_id = tm.id THEN ms.t2_pts - ms.t1_pts
            ELSE 0
          END
        ) AS point_diff,
        SUM(
          CASE
            WHEN ms.team1_id = tm.id THEN ms.t1_pts
            WHEN ms.team2_id = tm.id THEN ms.t2_pts
            ELSE 0
          END
        ) AS points_for
      FROM public.teams tm
      LEFT JOIN match_scores ms ON ms.team1_id = tm.id OR ms.team2_id = tm.id
      WHERE tm.category_id = v_cat.id
        AND NOT tm.withdrawn
      GROUP BY tm.id, tm.name
    ),
    ranked AS (
      SELECT
        team_id,
        team_name,
        ROW_NUMBER() OVER (
          ORDER BY ranking_points DESC, point_diff DESC, points_for DESC, team_name ASC
        ) AS rk
      FROM team_stats
    )
    SELECT team_id, team_name, rk
    FROM ranked
    WHERE rk <= GREATEST(1, COALESCE(p_top_n, 3))
    ORDER BY rk ASC
  LOOP
    SELECT MIN(player_id::text)::uuid, MAX(player_id::text)::uuid
    INTO v_p1, v_p2
    FROM public.team_roster
    WHERE team_id = v_team.team_id;

    IF v_p1 IS NOT NULL AND v_p2 IS NOT NULL AND v_p1 <> v_p2 THEN
      v_a := LEAST(v_p1, v_p2);
      v_b := GREATEST(v_p1, v_p2);

      INSERT INTO public.club_pair_blacklists (
        club_id,
        series_key,
        player_a_id,
        player_b_id,
        source_tournament_id,
        source_category_id,
        source_season_label,
        source_season_order,
        source_rank,
        status,
        created_by
      )
      VALUES (
        v_tour.club_id,
        v_series,
        v_a,
        v_b,
        v_tour.id,
        v_cat.id,
        v_season_label,
        v_season_order,
        v_team.rk,
        'active',
        auth.uid()
      )
      ON CONFLICT (club_id, series_key, player_a_id, player_b_id) DO NOTHING;

      IF FOUND THEN
        v_inserted := v_inserted + 1;
      ELSE
        v_skipped := v_skipped + 1;
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_tour.club_id,
    v_tour.id,
    auth.uid(),
    'sync_season_top_blacklist',
    'club_pair_blacklists',
    v_tour.id,
    jsonb_build_object(
      'series_key', v_series,
      'season_label', v_season_label,
      'season_order', v_season_order,
      'top_n', p_top_n,
      'inserted', v_inserted,
      'skipped', v_skipped
    )
  );

  RETURN jsonb_build_object(
    'series_key', v_series,
    'season_label', v_season_label,
    'inserted', v_inserted,
    'skipped', v_skipped
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.sync_season_top_blacklist(UUID, TEXT, INTEGER) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. RPC: set_blacklist_pair_status (waived / active + audit_logs)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_blacklist_pair_status(
  p_blacklist_id UUID,
  p_status TEXT,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
  v_reason TEXT := NULLIF(TRIM(COALESCE(p_reason, '')), '');
BEGIN
  IF p_status NOT IN ('active', 'waived') THEN
    RAISE EXCEPTION 'INVALID_BLACKLIST_STATUS';
  END IF;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  SELECT * INTO v_row
  FROM public.club_pair_blacklists
  WHERE id = p_blacklist_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BLACKLIST_ENTRY_NOT_FOUND';
  END IF;

  IF NOT public.is_club_staff(v_row.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  UPDATE public.club_pair_blacklists
  SET
    status = p_status,
    waived_by = CASE WHEN p_status = 'waived' THEN auth.uid() ELSE NULL END,
    waived_at = CASE WHEN p_status = 'waived' THEN now() ELSE NULL END,
    waive_reason = CASE WHEN p_status = 'waived' THEN v_reason ELSE NULL END
  WHERE id = p_blacklist_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_row.club_id,
    v_row.source_tournament_id,
    auth.uid(),
    CASE WHEN p_status = 'waived' THEN 'waive_blacklist_pair' ELSE 'restore_blacklist_pair' END,
    'club_pair_blacklists',
    p_blacklist_id,
    jsonb_build_object(
      'old_status', v_row.status,
      'new_status', p_status,
      'reason', v_reason,
      'series_key', v_row.series_key,
      'player_a_id', v_row.player_a_id,
      'player_b_id', v_row.player_b_id,
      'source_season_label', v_row.source_season_label
    )
  );

  RETURN jsonb_build_object(
    'id', p_blacklist_id,
    'status', p_status,
    'reason', v_reason
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_blacklist_pair_status(UUID, TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 9. RPC: commit_constrained_partner_draw (Atomic Versioned Draw + Teams)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.commit_constrained_partner_draw(
  p_category_id UUID,
  p_rng_seed TEXT,
  p_locked_entries_snapshot JSONB,
  p_result_snapshot JSONB,
  p_blacklist_snapshot JSONB DEFAULT '[]'::jsonb,
  p_waived_pair_ids UUID[] DEFAULT '{}'::uuid[],
  p_relaxed_season_orders INTEGER[] DEFAULT '{}'::integer[],
  p_relaxed_pairs JSONB DEFAULT '[]'::jsonb,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_pair JSONB;
  v_team_id UUID;
  v_p1 UUID;
  v_p2 UUID;
  v_team_name TEXT;
BEGIN
  SELECT c.id, c.tournament_id, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_category_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORY_NOT_FOUND';
  END IF;

  IF NOT public.is_tournament_manager(v_cat.tournament_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_MANAGER_ONLY';
  END IF;

  SELECT COALESCE(MAX(version_number), 0) + 1
  INTO v_next_version
  FROM public.draws
  WHERE category_id = p_category_id;

  IF v_next_version > 1 AND NULLIF(TRIM(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  INSERT INTO public.draws (
    club_id,
    tournament_id,
    category_id,
    version_number,
    rng_seed,
    locked_entries_snapshot,
    result_snapshot,
    blacklist_snapshot,
    waived_pair_ids,
    relaxed_season_orders,
    relaxed_pairs,
    reason,
    created_by
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    p_category_id,
    v_next_version,
    p_rng_seed,
    COALESCE(p_locked_entries_snapshot, '[]'::jsonb),
    COALESCE(p_result_snapshot, '[]'::jsonb),
    COALESCE(p_blacklist_snapshot, '[]'::jsonb),
    COALESCE(p_waived_pair_ids, '{}'::uuid[]),
    COALESCE(p_relaxed_season_orders, '{}'::integer[]),
    COALESCE(p_relaxed_pairs, '[]'::jsonb),
    NULLIF(TRIM(COALESCE(p_reason, '')), ''),
    auth.uid()
  )
  RETURNING id INTO v_draw_id;

  -- Replace teams only if no completed matches exist for this category yet
  IF NOT EXISTS (
    SELECT 1 FROM public.matches
    WHERE category_id = p_category_id
      AND status IN ('completed', 'walkover', 'in_progress')
  ) THEN
    DELETE FROM public.matches WHERE category_id = p_category_id;
    DELETE FROM public.groups WHERE category_id = p_category_id;
    DELETE FROM public.teams WHERE category_id = p_category_id;

    FOR v_pair IN SELECT * FROM jsonb_array_elements(COALESCE(p_result_snapshot, '[]'::jsonb))
    LOOP
      v_p1 := NULLIF(v_pair->>'playerAId', '')::uuid;
      v_p2 := NULLIF(v_pair->>'playerBId', '')::uuid;
      v_team_name := COALESCE(
        NULLIF(TRIM(v_pair->>'teamName'), ''),
        CONCAT_WS('–', v_pair->>'playerAName', v_pair->>'playerBName')
      );

      INSERT INTO public.teams (tournament_id, category_id, name)
      VALUES (v_cat.tournament_id, p_category_id, v_team_name)
      RETURNING id INTO v_team_id;

      IF v_p1 IS NOT NULL THEN
        INSERT INTO public.team_roster (team_id, player_id)
        VALUES (v_team_id, v_p1)
        ON CONFLICT DO NOTHING;
      END IF;
      IF v_p2 IS NOT NULL THEN
        INSERT INTO public.team_roster (team_id, player_id)
        VALUES (v_team_id, v_p2)
        ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    auth.uid(),
    'commit_constrained_partner_draw',
    'draws',
    v_draw_id,
    jsonb_build_object(
      'category_id', p_category_id,
      'version_number', v_next_version,
      'rng_seed', p_rng_seed,
      'pair_count', jsonb_array_length(COALESCE(p_result_snapshot, '[]'::jsonb)),
      'relaxed_season_orders', COALESCE(p_relaxed_season_orders, '{}'::integer[]),
      'waived_count', COALESCE(array_length(p_waived_pair_ids, 1), 0),
      'reason', NULLIF(TRIM(COALESCE(p_reason, '')), '')
    )
  );

  RETURN jsonb_build_object(
    'draw_id', v_draw_id,
    'version_number', v_next_version,
    'rng_seed', p_rng_seed
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.commit_constrained_partner_draw(
  UUID, TEXT, JSONB, JSONB, JSONB, UUID[], INTEGER[], JSONB, TEXT
) TO authenticated;

-- ---------------------------------------------------------------------------
-- 10. Idempotent Backfill: 18 Top-3 pairs for CLB Gáy Sớm (Mùa 1 -> Mùa 6)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_seed RECORD;
  v_tour RECORD;
  v_cat_id UUID;
  v_team_id UUID;
  v_p1 UUID;
  v_p2 UUID;
BEGIN
  -- Update draw_rules on the 6 historical Gáy Sớm categories to bind series_key
  UPDATE public.categories c
  SET draw_rules = COALESCE(c.draw_rules, '{}'::jsonb) || jsonb_build_object(
    'team_formation_mode', 'random_draw',
    'enforce_blacklist', true,
    'blacklist_series_key', 'gay-som-round-robin',
    'blacklist_top_n', 3,
    'blacklist_scope', 'permanent',
    'deadlock_fallback_policy', 'block_and_ask'
  )
  FROM public.tournaments t
  WHERE c.tournament_id = t.id
    AND t.slug IN (
      'gay-som-round-robin-season-1',
      'gay-som-round-robin-season-2',
      'gay-som-round-robin-season-3',
      'gay-som-round-robin-season-4',
      'gay-som-round-robin-season-5',
      'gay-som-round-robin-season-6'
    );

  FOR v_seed IN
    SELECT * FROM (VALUES
      ('gay-som-round-robin-season-1', 'Mùa 1', 1, 1, 'Quyết–Lan'),
      ('gay-som-round-robin-season-1', 'Mùa 1', 1, 2, 'Chiến–Thương'),
      ('gay-som-round-robin-season-1', 'Mùa 1', 1, 3, 'Hưng–Thảo'),
      ('gay-som-round-robin-season-2', 'Mùa 2', 2, 1, 'Hưng–Huê'),
      ('gay-som-round-robin-season-2', 'Mùa 2', 2, 2, 'Đức–Xinh'),
      ('gay-som-round-robin-season-2', 'Mùa 2', 2, 3, 'Chiến–Thảo'),
      ('gay-som-round-robin-season-3', 'Mùa 3', 3, 1, 'Chiến–Lan'),
      ('gay-som-round-robin-season-3', 'Mùa 3', 3, 2, 'Trúc–Thương'),
      ('gay-som-round-robin-season-3', 'Mùa 3', 3, 3, 'Đức–Mận'),
      ('gay-som-round-robin-season-4', 'Mùa 4', 4, 1, 'Huy–Lan'),
      ('gay-som-round-robin-season-4', 'Mùa 4', 4, 2, 'Quyết–Xinh'),
      ('gay-som-round-robin-season-4', 'Mùa 4', 4, 3, 'Chiến–Hiền'),
      ('gay-som-round-robin-season-5', 'Mùa 5', 5, 1, 'Khánh–Thương'),
      ('gay-som-round-robin-season-5', 'Mùa 5', 5, 2, 'Hưng–Diệu'),
      ('gay-som-round-robin-season-5', 'Mùa 5', 5, 3, 'Lan–Hiền'),
      ('gay-som-round-robin-season-6', 'Mùa 6', 6, 1, 'Quyết–Hiền'),
      ('gay-som-round-robin-season-6', 'Mùa 6', 6, 2, 'Chiến–Diệu'),
      ('gay-som-round-robin-season-6', 'Mùa 6', 6, 3, 'Hưng–Xinh')
    ) AS s(slug, season_label, season_order, rk, team_name)
  LOOP
    SELECT id, club_id INTO v_tour
    FROM public.tournaments
    WHERE slug = v_seed.slug
    LIMIT 1;

    IF NOT FOUND OR v_tour.club_id IS NULL THEN
      CONTINUE;
    END IF;

    SELECT id INTO v_cat_id
    FROM public.categories
    WHERE tournament_id = v_tour.id
    ORDER BY created_at ASC
    LIMIT 1;

    SELECT id INTO v_team_id
    FROM public.teams
    WHERE tournament_id = v_tour.id
      AND name = v_seed.team_name
    LIMIT 1;

    IF v_team_id IS NULL THEN
      CONTINUE;
    END IF;

    SELECT MIN(player_id::text)::uuid, MAX(player_id::text)::uuid
    INTO v_p1, v_p2
    FROM public.team_roster
    WHERE team_id = v_team_id;

    IF v_p1 IS NOT NULL AND v_p2 IS NOT NULL AND v_p1 <> v_p2 THEN
      INSERT INTO public.club_pair_blacklists (
        club_id,
        series_key,
        player_a_id,
        player_b_id,
        source_tournament_id,
        source_category_id,
        source_season_label,
        source_season_order,
        source_rank,
        status
      )
      VALUES (
        v_tour.club_id,
        'gay-som-round-robin',
        LEAST(v_p1, v_p2),
        GREATEST(v_p1, v_p2),
        v_tour.id,
        v_cat_id,
        v_seed.season_label,
        v_seed.season_order,
        v_seed.rk,
        'active'
      )
      ON CONFLICT (club_id, series_key, player_a_id, player_b_id) DO NOTHING;
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
