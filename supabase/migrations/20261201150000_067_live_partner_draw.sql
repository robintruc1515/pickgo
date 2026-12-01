-- ============================================================================
-- Migration 067: Synchronized Live Partner Draw (Additive-Only, Idempotent)
-- ============================================================================
-- 1. Extend public.draws for Live Lobby / Reveal / Publish & 2-pace sync
-- 2. Extend public.teams with is_fixed_pair flag
-- 3. Enable Realtime publication on public.draws safely
-- 4. Create 4 SECURITY DEFINER RPCs (Zero PII on public draw room state):
--    - public.open_event_draw_lobby
--    - public.commit_live_draw_snapshot
--    - public.publish_live_draw_teams
--    - public.get_public_draw_room_state
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Extend public.draws (Additive-Only)
-- ---------------------------------------------------------------------------
ALTER TABLE public.draws
  ADD COLUMN IF NOT EXISTS draw_mode TEXT NOT NULL DEFAULT 'mixed_random',
  ADD COLUMN IF NOT EXISTS reveal_status TEXT NOT NULL DEFAULT 'idle',
  ADD COLUMN IF NOT EXISTS reveal_pace TEXT NOT NULL DEFAULT 'dramatic_9_5s',
  ADD COLUMN IF NOT EXISTS reveal_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS redraw_reason TEXT,
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS fixed_pairs_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS reserve_players_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_draws_draw_mode'
  ) THEN
    ALTER TABLE public.draws
      ADD CONSTRAINT chk_draws_draw_mode
      CHECK (draw_mode IN ('mixed_random', 'open_random', 'balanced_tier'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_draws_reveal_status'
  ) THEN
    ALTER TABLE public.draws
      ADD CONSTRAINT chk_draws_reveal_status
      CHECK (reveal_status IN ('idle', 'lobby', 'revealing', 'published'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_draws_reveal_pace'
  ) THEN
    ALTER TABLE public.draws
      ADD CONSTRAINT chk_draws_reveal_pace
      CHECK (reveal_pace IN ('dramatic_9_5s', 'fast_5s'));
  END IF;
END;
$$;

-- Sync existing rows safely: align version with version_number and keep only latest active per category
UPDATE public.draws
SET version = version_number
WHERE version IS DISTINCT FROM version_number;

WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY category_id ORDER BY version_number DESC, created_at DESC) AS rn
  FROM public.draws
)
UPDATE public.draws d
SET is_active = (r.rn = 1),
    reveal_status = CASE
      WHEN d.reveal_status = 'idle' AND jsonb_array_length(COALESCE(d.result_snapshot, '[]'::jsonb)) > 0
      THEN 'published'
      ELSE d.reveal_status
    END
FROM ranked r
WHERE d.id = r.id;

CREATE INDEX IF NOT EXISTS idx_draws_category_active
  ON public.draws (category_id, is_active)
  WHERE is_active = true;

-- ---------------------------------------------------------------------------
-- 2. Extend public.teams with is_fixed_pair
-- ---------------------------------------------------------------------------
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS is_fixed_pair BOOLEAN NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- 3. Ensure public.draws is in supabase_realtime publication
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'draws'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.draws;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. RPC 1: public.open_event_draw_lobby
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.open_event_draw_lobby(
  p_event_id UUID,
  p_draw_mode TEXT,
  p_reveal_pace TEXT,
  p_fixed_pairs JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_existing RECORD;
  v_next_version INTEGER;
  v_draw_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_draw_mode NOT IN ('mixed_random', 'open_random', 'balanced_tier') THEN
    RAISE EXCEPTION 'INVALID_DRAW_MODE';
  END IF;

  IF p_reveal_pace NOT IN ('dramatic_9_5s', 'fast_5s') THEN
    RAISE EXCEPTION 'INVALID_REVEAL_PACE';
  END IF;

  SELECT c.id, c.tournament_id, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  -- Reuse active idle/lobby draft if present; otherwise deactivate old & create new lobby version
  SELECT id, version, version_number
  INTO v_existing
  FROM public.draws
  WHERE category_id = p_event_id
    AND is_active = true
    AND reveal_status IN ('idle', 'lobby')
  ORDER BY version_number DESC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.draws
    SET draw_mode = p_draw_mode,
        reveal_pace = p_reveal_pace,
        reveal_status = 'lobby',
        reveal_started_at = NULL,
        fixed_pairs_snapshot = COALESCE(p_fixed_pairs, '[]'::jsonb)
    WHERE id = v_existing.id
    RETURNING id, version INTO v_draw_id, v_next_version;
  ELSE
    SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_next_version
    FROM public.draws
    WHERE category_id = p_event_id;

    UPDATE public.draws
    SET is_active = false
    WHERE category_id = p_event_id AND is_active = true;

    INSERT INTO public.draws (
      club_id,
      tournament_id,
      category_id,
      version_number,
      version,
      rng_seed,
      draw_mode,
      reveal_status,
      reveal_pace,
      reveal_started_at,
      is_active,
      fixed_pairs_snapshot,
      locked_entries_snapshot,
      result_snapshot,
      created_by
    )
    VALUES (
      v_cat.club_id,
      v_cat.tournament_id,
      p_event_id,
      v_next_version,
      v_next_version,
      'LOBBY-PENDING',
      p_draw_mode,
      'lobby',
      p_reveal_pace,
      NULL,
      true,
      COALESCE(p_fixed_pairs, '[]'::jsonb),
      '[]'::jsonb,
      '[]'::jsonb,
      auth.uid()
    )
    RETURNING id INTO v_draw_id;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    auth.uid(),
    'open_live_draw_lobby',
    'draws',
    v_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'version', v_next_version,
      'draw_mode', p_draw_mode,
      'reveal_pace', p_reveal_pace,
      'fixed_pair_count', jsonb_array_length(COALESCE(p_fixed_pairs, '[]'::jsonb))
    )
  );

  RETURN jsonb_build_object(
    'id', v_draw_id,
    'event_id', p_event_id,
    'version', v_next_version,
    'draw_mode', p_draw_mode,
    'reveal_pace', p_reveal_pace,
    'reveal_status', 'lobby'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.open_event_draw_lobby(UUID, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.open_event_draw_lobby(UUID, TEXT, TEXT, JSONB) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. RPC 2: public.commit_live_draw_snapshot
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.commit_live_draw_snapshot(
  p_event_id UUID,
  p_draw_mode TEXT,
  p_reveal_pace TEXT,
  p_rng_seed TEXT,
  p_snapshot JSONB,
  p_redraw_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_has_prior_reveal BOOLEAN;
  v_clean_reason TEXT;
  v_lobby_id UUID;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_started_at TIMESTAMPTZ := now();
  v_teams_json JSONB;
  v_fixed_json JSONB;
  v_reserve_json JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_draw_mode NOT IN ('mixed_random', 'open_random', 'balanced_tier') THEN
    RAISE EXCEPTION 'INVALID_DRAW_MODE';
  END IF;

  IF p_reveal_pace NOT IN ('dramatic_9_5s', 'fast_5s') THEN
    RAISE EXCEPTION 'INVALID_REVEAL_PACE';
  END IF;

  IF NULLIF(TRIM(COALESCE(p_rng_seed, '')), '') IS NULL THEN
    RAISE EXCEPTION 'RNG_SEED_REQUIRED';
  END IF;

  SELECT c.id, c.tournament_id, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.draws
    WHERE category_id = p_event_id
      AND reveal_status IN ('revealing', 'published')
  )
  INTO v_has_prior_reveal;

  v_clean_reason := NULLIF(TRIM(COALESCE(p_redraw_reason, '')), '');

  IF v_has_prior_reveal AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REDRAW_REASON_REQUIRED';
  END IF;

  v_teams_json := CASE
    WHEN jsonb_typeof(p_snapshot) = 'object' AND p_snapshot ? 'teams' THEN p_snapshot->'teams'
    WHEN jsonb_typeof(p_snapshot) = 'array' THEN p_snapshot
    ELSE '[]'::jsonb
  END;

  v_fixed_json := CASE
    WHEN jsonb_typeof(p_snapshot) = 'object' AND p_snapshot ? 'fixedPairs' THEN p_snapshot->'fixedPairs'
    ELSE '[]'::jsonb
  END;

  v_reserve_json := CASE
    WHEN jsonb_typeof(p_snapshot) = 'object' AND p_snapshot ? 'reservePlayers' THEN p_snapshot->'reservePlayers'
    ELSE '[]'::jsonb
  END;

  -- Check if there is an active lobby draft row we can atomically promote
  SELECT id, version_number
  INTO v_lobby_id, v_next_version
  FROM public.draws
  WHERE category_id = p_event_id
    AND is_active = true
    AND reveal_status = 'lobby'
  ORDER BY version_number DESC
  LIMIT 1;

  IF v_lobby_id IS NOT NULL THEN
    UPDATE public.draws
    SET draw_mode = p_draw_mode,
        reveal_pace = p_reveal_pace,
        rng_seed = TRIM(p_rng_seed),
        reveal_status = 'revealing',
        reveal_started_at = v_started_at,
        redraw_reason = v_clean_reason,
        reason = v_clean_reason,
        result_snapshot = v_teams_json,
        locked_entries_snapshot = COALESCE(p_snapshot, '{}'::jsonb),
        fixed_pairs_snapshot = v_fixed_json,
        reserve_players_snapshot = v_reserve_json,
        created_by = auth.uid()
    WHERE id = v_lobby_id
    RETURNING id, version INTO v_draw_id, v_next_version;
  ELSE
    SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_next_version
    FROM public.draws
    WHERE category_id = p_event_id;

    UPDATE public.draws
    SET is_active = false
    WHERE category_id = p_event_id AND is_active = true;

    INSERT INTO public.draws (
      club_id,
      tournament_id,
      category_id,
      version_number,
      version,
      rng_seed,
      draw_mode,
      reveal_status,
      reveal_pace,
      reveal_started_at,
      redraw_reason,
      reason,
      is_active,
      locked_entries_snapshot,
      result_snapshot,
      fixed_pairs_snapshot,
      reserve_players_snapshot,
      created_by
    )
    VALUES (
      v_cat.club_id,
      v_cat.tournament_id,
      p_event_id,
      v_next_version,
      v_next_version,
      TRIM(p_rng_seed),
      p_draw_mode,
      'revealing',
      p_reveal_pace,
      v_started_at,
      v_clean_reason,
      v_clean_reason,
      true,
      COALESCE(p_snapshot, '{}'::jsonb),
      v_teams_json,
      v_fixed_json,
      v_reserve_json,
      auth.uid()
    )
    RETURNING id INTO v_draw_id;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    auth.uid(),
    CASE WHEN v_has_prior_reveal THEN 'redraw_live_partner_draw' ELSE 'execute_live_partner_draw' END,
    'draws',
    v_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'version', v_next_version,
      'draw_mode', p_draw_mode,
      'reveal_pace', p_reveal_pace,
      'rng_seed', TRIM(p_rng_seed),
      'redraw_reason', v_clean_reason,
      'team_count', jsonb_array_length(v_teams_json)
    )
  );

  RETURN jsonb_build_object(
    'id', v_draw_id,
    'version', v_next_version,
    'rng_seed', TRIM(p_rng_seed),
    'draw_mode', p_draw_mode,
    'reveal_pace', p_reveal_pace,
    'reveal_status', 'revealing',
    'reveal_started_at', v_started_at,
    'redraw_reason', v_clean_reason,
    'snapshot', COALESCE(p_snapshot, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.commit_live_draw_snapshot(UUID, TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.commit_live_draw_snapshot(UUID, TEXT, TEXT, TEXT, JSONB, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. RPC 3: public.publish_live_draw_teams
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_live_draw_teams(
  p_event_id UUID,
  p_draw_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_draw RECORD;
  v_teams_json JSONB;
  v_pair JSONB;
  v_team_id UUID;
  v_p1 UUID;
  v_p2 UUID;
  v_p1_name TEXT;
  v_p2_name TEXT;
  v_p1_profile UUID;
  v_p2_profile UUID;
  v_p1_gender public.gender_type;
  v_p2_gender public.gender_type;
  v_team_name TEXT;
  v_is_fixed BOOLEAN;
  v_inserted_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT c.id, c.tournament_id, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  SELECT id, version, rng_seed, reveal_status, result_snapshot, locked_entries_snapshot
  INTO v_draw
  FROM public.draws
  WHERE id = p_draw_id
    AND category_id = p_event_id
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACTIVE_DRAW_NOT_FOUND';
  END IF;

  -- Idempotency guard: if already published and teams exist, return existing count
  IF v_draw.reveal_status = 'published' THEN
    SELECT COUNT(*)::integer INTO v_inserted_count
    FROM public.teams
    WHERE category_id = p_event_id;

    IF v_inserted_count > 0 THEN
      RETURN jsonb_build_object(
        'draw_id', p_draw_id,
        'version', v_draw.version,
        'teams_count', v_inserted_count,
        'reveal_status', 'published',
        'idempotent', true
      );
    END IF;
  END IF;

  v_teams_json := CASE
    WHEN jsonb_typeof(v_draw.result_snapshot) = 'array' AND jsonb_array_length(v_draw.result_snapshot) > 0
      THEN v_draw.result_snapshot
    WHEN jsonb_typeof(v_draw.locked_entries_snapshot) = 'object' AND v_draw.locked_entries_snapshot ? 'teams'
      THEN v_draw.locked_entries_snapshot->'teams'
    ELSE '[]'::jsonb
  END;

  -- Idempotent sync to public.teams & public.team_roster when no matches have started
  IF NOT EXISTS (
    SELECT 1 FROM public.matches
    WHERE category_id = p_event_id
      AND status IN ('completed', 'walkover', 'in_progress')
  ) THEN
    DELETE FROM public.matches WHERE category_id = p_event_id;
    DELETE FROM public.groups WHERE category_id = p_event_id;
    DELETE FROM public.teams WHERE category_id = p_event_id;

    FOR v_pair IN SELECT * FROM jsonb_array_elements(v_teams_json)
    LOOP
      v_p1 := NULLIF(COALESCE(v_pair->'playerA'->>'id', v_pair->>'playerAId', ''), '')::uuid;
      v_p2 := NULLIF(COALESCE(v_pair->'playerB'->>'id', v_pair->>'playerBId', ''), '')::uuid;
      v_p1_name := NULLIF(TRIM(COALESCE(v_pair->'playerA'->>'displayName', v_pair->>'playerAName', '')), '');
      v_p2_name := NULLIF(TRIM(COALESCE(v_pair->'playerB'->>'displayName', v_pair->>'playerBName', '')), '');
      v_is_fixed := COALESCE((v_pair->>'isFixedPair')::boolean, (v_pair->>'isFixed')::boolean, false);

      v_p1_profile := NULL;
      v_p1_gender := NULL;
      IF v_p1 IS NOT NULL THEN
        SELECT COALESCE(v_p1_name, p.name), p.profile_id, p.gender
        INTO v_p1_name, v_p1_profile, v_p1_gender
        FROM public.players p
        WHERE p.id = v_p1;
      END IF;

      v_p2_profile := NULL;
      v_p2_gender := NULL;
      IF v_p2 IS NOT NULL THEN
        SELECT COALESCE(v_p2_name, p.name), p.profile_id, p.gender
        INTO v_p2_name, v_p2_profile, v_p2_gender
        FROM public.players p
        WHERE p.id = v_p2;
      END IF;

      v_team_name := COALESCE(
        NULLIF(TRIM(COALESCE(v_pair->>'teamName', '')), ''),
        CONCAT_WS(' – ', COALESCE(v_p1_name, 'VĐV 1'), COALESCE(v_p2_name, 'VĐV 2'))
      );

      INSERT INTO public.teams (tournament_id, category_id, name, is_fixed_pair)
      VALUES (v_cat.tournament_id, p_event_id, v_team_name, v_is_fixed)
      RETURNING id INTO v_team_id;

      v_inserted_count := v_inserted_count + 1;

      IF v_p1 IS NOT NULL THEN
        INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, is_active)
        VALUES (v_team_id, v_p1, v_p1_profile, COALESCE(v_p1_name, 'VĐV 1'), v_p1_gender, true)
        ON CONFLICT DO NOTHING;
      END IF;

      IF v_p2 IS NOT NULL THEN
        INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, is_active)
        VALUES (v_team_id, v_p2, v_p2_profile, COALESCE(v_p2_name, 'VĐV 2'), v_p2_gender, true)
        ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.draws
  SET reveal_status = 'published'
  WHERE id = p_draw_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    auth.uid(),
    'publish_live_draw_teams',
    'draws',
    p_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'version', v_draw.version,
      'rng_seed', v_draw.rng_seed,
      'teams_count', v_inserted_count
    )
  );

  RETURN jsonb_build_object(
    'draw_id', p_draw_id,
    'version', v_draw.version,
    'teams_count', v_inserted_count,
    'reveal_status', 'published'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_live_draw_teams(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.publish_live_draw_teams(UUID, UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. RPC 4: public.get_public_draw_room_state (Zero PII — anon + authenticated)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_draw_room_state(
  p_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event RECORD;
  v_draw RECORD;
  v_players JSONB;
  v_has_approved_regs BOOLEAN;
BEGIN
  SELECT
    c.id AS event_id,
    c.name AS event_name,
    c.type::text AS event_type,
    c.format::text AS event_format,
    c.draw_rules,
    t.id AS tournament_id,
    t.name AS tournament_name,
    t.slug AS tournament_slug,
    t.status::text AS tournament_status,
    t.club_id,
    cl.name AS club_name,
    cl.slug AS club_slug
  INTO v_event
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  LEFT JOIN public.clubs cl ON cl.id = t.club_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    d.id,
    d.version,
    d.draw_mode,
    d.reveal_status,
    d.reveal_pace,
    d.reveal_started_at,
    d.rng_seed,
    d.redraw_reason,
    d.fixed_pairs_snapshot,
    d.reserve_players_snapshot,
    d.result_snapshot,
    d.locked_entries_snapshot
  INTO v_draw
  FROM public.draws d
  WHERE d.category_id = p_event_id
    AND d.is_active = true
  ORDER BY d.version_number DESC, d.created_at DESC
  LIMIT 1;

  -- Check if approved registrations with player_id exist for this category
  SELECT EXISTS (
    SELECT 1
    FROM public.registrations r
    WHERE r.category_id = p_event_id
      AND r.status = 'approved'
      AND (r.player_id IS NOT NULL OR r.partner_player_id IS NOT NULL)
  )
  INTO v_has_approved_regs;

  IF v_has_approved_regs THEN
    WITH reg_player_ids AS (
      SELECT DISTINCT pid AS player_id
      FROM (
        SELECT r.player_id AS pid FROM public.registrations r
        WHERE r.category_id = p_event_id AND r.status = 'approved' AND r.player_id IS NOT NULL
        UNION
        SELECT r.partner_player_id AS pid FROM public.registrations r
        WHERE r.category_id = p_event_id AND r.status = 'approved' AND r.partner_player_id IS NOT NULL
      ) u
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'player_id', p.id,
          'user_id', p.profile_id,
          'display_name', COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name),
          'gender', p.gender::text,
          'avatar_url', pr.avatar_url,
          'skill_tier', COALESCE(p.skill_tier, 'intermediate'),
          'pvna_rating', p.pvna_rating,
          'active_frame_key', paf.asset_key
        )
        ORDER BY COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name) ASC
      ),
      '[]'::jsonb
    )
    INTO v_players
    FROM reg_player_ids rp
    JOIN public.players p ON p.id = rp.player_id
    LEFT JOIN public.profiles pr ON pr.id = p.profile_id
    LEFT JOIN public.player_active_frame paf ON paf.user_id = p.profile_id;
  ELSIF v_event.club_id IS NOT NULL THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'player_id', p.id,
          'user_id', p.profile_id,
          'display_name', COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name),
          'gender', p.gender::text,
          'avatar_url', pr.avatar_url,
          'skill_tier', COALESCE(p.skill_tier, 'intermediate'),
          'pvna_rating', p.pvna_rating,
          'active_frame_key', paf.asset_key
        )
        ORDER BY COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name) ASC
      ),
      '[]'::jsonb
    )
    INTO v_players
    FROM public.players p
    LEFT JOIN public.profiles pr ON pr.id = p.profile_id
    LEFT JOIN public.player_active_frame paf ON paf.user_id = p.profile_id
    WHERE p.club_id = v_event.club_id;
  ELSE
    WITH roster_player_ids AS (
      SELECT DISTINCT tr.player_id
      FROM public.teams tm
      JOIN public.team_roster tr ON tr.team_id = tm.id
      WHERE tm.category_id = p_event_id
        AND tr.player_id IS NOT NULL
        AND tr.is_active = true
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'player_id', p.id,
          'user_id', p.profile_id,
          'display_name', COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name),
          'gender', p.gender::text,
          'avatar_url', pr.avatar_url,
          'skill_tier', COALESCE(p.skill_tier, 'intermediate'),
          'pvna_rating', p.pvna_rating,
          'active_frame_key', paf.asset_key
        )
        ORDER BY COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name) ASC
      ),
      '[]'::jsonb
    )
    INTO v_players
    FROM roster_player_ids rp
    JOIN public.players p ON p.id = rp.player_id
    LEFT JOIN public.profiles pr ON pr.id = p.profile_id
    LEFT JOIN public.player_active_frame paf ON paf.user_id = p.profile_id;
  END IF;

  RETURN jsonb_build_object(
    'event', jsonb_build_object(
      'event_id', v_event.event_id,
      'event_name', v_event.event_name,
      'event_type', v_event.event_type,
      'event_format', v_event.event_format,
      'tournament_id', v_event.tournament_id,
      'tournament_name', v_event.tournament_name,
      'tournament_slug', v_event.tournament_slug,
      'tournament_status', v_event.tournament_status,
      'club_id', v_event.club_id,
      'club_name', v_event.club_name,
      'club_slug', v_event.club_slug,
      'draw_rules', v_event.draw_rules
    ),
    'draw', CASE
      WHEN v_draw.id IS NULL THEN NULL
      ELSE jsonb_build_object(
        'id', v_draw.id,
        'version', v_draw.version,
        'draw_mode', v_draw.draw_mode,
        'reveal_status', v_draw.reveal_status,
        'reveal_pace', v_draw.reveal_pace,
        'reveal_started_at', v_draw.reveal_started_at,
        'rng_seed', v_draw.rng_seed,
        'redraw_reason', v_draw.redraw_reason,
        'fixed_pairs', COALESCE(v_draw.fixed_pairs_snapshot, '[]'::jsonb),
        'reserve_players', COALESCE(v_draw.reserve_players_snapshot, '[]'::jsonb),
        'snapshot', CASE
          WHEN jsonb_typeof(v_draw.locked_entries_snapshot) = 'object'
               AND v_draw.locked_entries_snapshot ? 'teams'
            THEN v_draw.locked_entries_snapshot
          ELSE jsonb_build_object('teams', COALESCE(v_draw.result_snapshot, '[]'::jsonb))
        END
      )
    END,
    'players', COALESCE(v_players, '[]'::jsonb),
    'fixed_pairs', COALESCE(v_draw.fixed_pairs_snapshot, '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_draw_room_state(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_draw_room_state(UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
