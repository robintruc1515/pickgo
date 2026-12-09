-- Migration 128: Dynamic Tournament Venue Change + Multi-Court Referee Assignments & Handoff
-- 100% Additive-Only, zero data loss, UUID audit_logs, Realtime-enabled.

-- 1. Extend public.tournaments for dynamic venue updates
ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS venue_id UUID REFERENCES public.pickleball_venues(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS venue_maps_url TEXT,
  ADD COLUMN IF NOT EXISTS venue_changed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS previous_location TEXT,
  ADD COLUMN IF NOT EXISTS venue_change_note TEXT;

ALTER TABLE public.tournaments REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'tournaments'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.tournaments;
  END IF;
END $$;

-- 2. RPC: update_tournament_venue
CREATE OR REPLACE FUNCTION public.update_tournament_venue(
  p_tournament_id     UUID,
  p_venue_name        TEXT,
  p_venue_id          UUID DEFAULT NULL,
  p_venue_maps_url    TEXT DEFAULT NULL,
  p_venue_change_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_tour RECORD;
  v_allowed BOOLEAN := false;
  v_clean_name TEXT := LEFT(TRIM(COALESCE(p_venue_name, '')), 160);
  v_clean_maps TEXT := NULLIF(LEFT(TRIM(COALESCE(p_venue_maps_url, '')), 500), '');
  v_clean_note TEXT := NULLIF(LEFT(TRIM(COALESCE(p_venue_change_note, '')), 240), '');
  v_prev_location TEXT;
  v_changed_at TIMESTAMPTZ := now();
  v_notify_ids UUID[] := '{}'::uuid[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_clean_name = '' THEN
    RAISE EXCEPTION 'INVALID_VENUE_NAME';
  END IF;

  IF v_clean_maps IS NOT NULL AND v_clean_maps !~* '^https?://' THEN
    RAISE EXCEPTION 'INVALID_MAPS_URL';
  END IF;

  SELECT id, club_id, location, venue_name, venue_address, venue_maps_url
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  v_allowed := (
    public.is_tournament_manager(p_tournament_id)
    OR public.is_tournament_scorer_or_manager(p_tournament_id)
    OR (v_tour.club_id IS NOT NULL AND public.is_club_staff(v_tour.club_id))
    OR public.is_platform_admin()
  );
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_prev_location := COALESCE(NULLIF(TRIM(v_tour.venue_name), ''), NULLIF(TRIM(v_tour.location), ''));

  UPDATE public.tournaments
  SET previous_location = v_prev_location,
      location = v_clean_name,
      venue_name = v_clean_name,
      venue_id = p_venue_id,
      venue_maps_url = v_clean_maps,
      venue_address = COALESCE(v_clean_maps, venue_address),
      venue_change_note = v_clean_note,
      venue_changed_at = v_changed_at,
      updated_at = v_changed_at
  WHERE id = p_tournament_id;

  IF p_venue_id IS NOT NULL THEN
    UPDATE public.pickleball_venues
    SET usage_count = COALESCE(usage_count, 0) + 1
    WHERE id = p_venue_id;
  END IF;

  -- Collect athletes, registrants & active club members for optional Web Push
  SELECT ARRAY(
    SELECT DISTINCT uid FROM (
      SELECT tr.profile_id AS uid
      FROM public.team_roster tr
      JOIN public.teams tm ON tm.id = tr.team_id
      WHERE tm.tournament_id = p_tournament_id
        AND tr.is_active = true
        AND tr.profile_id IS NOT NULL
      UNION
      SELECT p.profile_id AS uid
      FROM public.team_players tp
      JOIN public.teams tm ON tm.id = tp.team_id
      JOIN public.players p ON p.id = tp.player_id
      WHERE tm.tournament_id = p_tournament_id
        AND p.profile_id IS NOT NULL
      UNION
      SELECT r.user_id AS uid
      FROM public.registrations r
      WHERE r.tournament_id = p_tournament_id
        AND r.user_id IS NOT NULL
      UNION
      SELECT cm.user_id AS uid
      FROM public.club_members cm
      WHERE v_tour.club_id IS NOT NULL
        AND cm.club_id = v_tour.club_id
        AND cm.status = 'active'
    ) sub
    WHERE uid IS NOT NULL AND uid <> v_uid
  ) INTO v_notify_ids;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_tour.club_id,
    p_tournament_id,
    v_uid,
    'update_tournament_venue',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'previous_location', v_prev_location,
      'venue_name', v_clean_name,
      'venue_id', p_venue_id,
      'venue_maps_url', v_clean_maps,
      'venue_change_note', v_clean_note,
      'venue_changed_at', v_changed_at
    )
  );

  RETURN jsonb_build_object(
    'updated', true,
    'tournament_id', p_tournament_id,
    'previous_location', v_prev_location,
    'venue_name', v_clean_name,
    'venue_id', p_venue_id,
    'venue_maps_url', v_clean_maps,
    'venue_change_note', v_clean_note,
    'venue_changed_at', v_changed_at,
    'notify_user_ids', to_jsonb(COALESCE(v_notify_ids, '{}'::uuid[]))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_tournament_venue(UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_tournament_venue(UUID, TEXT, UUID, TEXT, TEXT) TO authenticated;

-- 3. Table: public.referee_court_assignments (1 referee session -> N courts)
CREATE TABLE IF NOT EXISTS public.referee_court_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  referee_session_id UUID NOT NULL REFERENCES public.referee_tokens(id) ON DELETE CASCADE,
  court_id UUID NOT NULL REFERENCES public.courts(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (referee_session_id, court_id)
);

CREATE INDEX IF NOT EXISTS idx_referee_court_assignments_session
  ON public.referee_court_assignments (tournament_id, referee_session_id);

CREATE INDEX IF NOT EXISTS idx_referee_court_assignments_court
  ON public.referee_court_assignments (tournament_id, court_id);

-- Backfill legacy 1-1 referee_tokens.court_id cleanly
INSERT INTO public.referee_court_assignments (tournament_id, referee_session_id, court_id)
SELECT rt.tournament_id, rt.id, rt.court_id
FROM public.referee_tokens rt
JOIN public.courts c ON c.id = rt.court_id
WHERE rt.court_id IS NOT NULL
ON CONFLICT (referee_session_id, court_id) DO NOTHING;

ALTER TABLE public.referee_court_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "referee_court_assignments_select" ON public.referee_court_assignments;
CREATE POLICY "referee_court_assignments_select"
  ON public.referee_court_assignments FOR SELECT
  USING (
    public.can_view_tournament(tournament_id)
    OR public.is_tournament_manager(tournament_id)
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS "referee_court_assignments_manage" ON public.referee_court_assignments;
CREATE POLICY "referee_court_assignments_manage"
  ON public.referee_court_assignments FOR ALL
  USING (
    public.is_tournament_manager(tournament_id)
    OR public.is_tournament_scorer_or_manager(tournament_id)
    OR public.is_platform_admin()
  )
  WITH CHECK (
    public.is_tournament_manager(tournament_id)
    OR public.is_tournament_scorer_or_manager(tournament_id)
    OR public.is_platform_admin()
  );

ALTER TABLE public.referee_court_assignments REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'referee_court_assignments'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.referee_court_assignments;
  END IF;
END $$;

-- 4. Upgrade verify_referee_token & add get_referee_session_courts
CREATE OR REPLACE FUNCTION public.verify_referee_token(p_token TEXT, p_pin TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref RECORD;
  v_assigned_ids UUID[] := '{}'::uuid[];
BEGIN
  SELECT * INTO v_ref
  FROM public.referee_tokens
  WHERE token = p_token
    AND pin = p_pin
    AND is_active = true
    AND (expires_at IS NULL OR expires_at > now());

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false);
  END IF;

  SELECT ARRAY(
    SELECT rca.court_id
    FROM public.referee_court_assignments rca
    JOIN public.courts c ON c.id = rca.court_id
    WHERE rca.referee_session_id = v_ref.id
    ORDER BY c.display_order ASC, rca.assigned_at ASC
  ) INTO v_assigned_ids;

  IF COALESCE(array_length(v_assigned_ids, 1), 0) = 0 AND v_ref.court_id IS NOT NULL THEN
    v_assigned_ids := ARRAY[v_ref.court_id];
  END IF;

  RETURN jsonb_build_object(
    'valid', true,
    'referee_session_id', v_ref.id,
    'tournament_id', v_ref.tournament_id,
    'label', v_ref.label,
    'court_id', COALESCE(v_assigned_ids[1], v_ref.court_id),
    'assigned_court_ids', to_jsonb(COALESCE(v_assigned_ids, '{}'::uuid[]))
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_referee_session_courts(
  p_token TEXT,
  p_pin   TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref RECORD;
  v_ids UUID[] := '{}'::uuid[];
  v_names TEXT[] := '{}'::text[];
BEGIN
  SELECT * INTO v_ref
  FROM public.referee_tokens
  WHERE token = p_token
    AND pin = p_pin
    AND is_active = true
    AND (expires_at IS NULL OR expires_at > now());

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false);
  END IF;

  SELECT
    COALESCE(array_agg(c.id ORDER BY c.display_order ASC, rca.assigned_at ASC), '{}'::uuid[]),
    COALESCE(array_agg(c.name ORDER BY c.display_order ASC, rca.assigned_at ASC), '{}'::text[])
  INTO v_ids, v_names
  FROM public.referee_court_assignments rca
  JOIN public.courts c ON c.id = rca.court_id
  WHERE rca.referee_session_id = v_ref.id;

  IF COALESCE(array_length(v_ids, 1), 0) = 0 AND v_ref.court_id IS NOT NULL THEN
    SELECT ARRAY[c.id], ARRAY[c.name]
    INTO v_ids, v_names
    FROM public.courts c
    WHERE c.id = v_ref.court_id;
  END IF;

  RETURN jsonb_build_object(
    'valid', true,
    'referee_session_id', v_ref.id,
    'tournament_id', v_ref.tournament_id,
    'label', v_ref.label,
    'assigned_court_ids', to_jsonb(COALESCE(v_ids, '{}'::uuid[])),
    'assigned_court_names', to_jsonb(COALESCE(v_names, '{}'::text[]))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_referee_session_courts(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_referee_session_courts(TEXT, TEXT) TO anon, authenticated;

-- 5. RPC: reassign_referee_courts (keep token/PIN intact, assign 0..N active courts)
CREATE OR REPLACE FUNCTION public.reassign_referee_courts(
  p_tournament_id      UUID,
  p_referee_session_id UUID,
  p_court_ids          UUID[],
  p_reason             TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_tour RECORD;
  v_ref RECORD;
  v_allowed BOOLEAN := false;
  v_clean_ids UUID[] := '{}'::uuid[];
  v_old_ids UUID[] := '{}'::uuid[];
  v_old_names TEXT[] := '{}'::text[];
  v_new_names TEXT[] := '{}'::text[];
  v_valid_cnt INTEGER := 0;
  v_clean_reason TEXT := NULLIF(LEFT(TRIM(COALESCE(p_reason, '')), 200), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, club_id INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  v_allowed := (
    public.is_tournament_manager(p_tournament_id)
    OR public.is_tournament_scorer_or_manager(p_tournament_id)
    OR (v_tour.club_id IS NOT NULL AND public.is_club_staff(v_tour.club_id))
    OR public.is_platform_admin()
  );
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT * INTO v_ref
  FROM public.referee_tokens
  WHERE id = p_referee_session_id
    AND tournament_id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REFEREE_SESSION_NOT_FOUND';
  END IF;

  -- Deduplicate requested court IDs while preserving order
  SELECT COALESCE(array_agg(cid ORDER BY first_ord), '{}'::uuid[])
  INTO v_clean_ids
  FROM (
    SELECT cid, MIN(ord) AS first_ord
    FROM unnest(COALESCE(p_court_ids, '{}'::uuid[])) WITH ORDINALITY AS t(cid, ord)
    WHERE cid IS NOT NULL
    GROUP BY cid
  ) dedup;

  IF COALESCE(array_length(v_clean_ids, 1), 0) > 0 THEN
    SELECT COUNT(*)::int INTO v_valid_cnt
    FROM public.courts c
    WHERE c.tournament_id = p_tournament_id
      AND c.id = ANY(v_clean_ids)
      AND c.is_active = true
      AND c.status IN ('active', 'available');

    IF v_valid_cnt <> array_length(v_clean_ids, 1) THEN
      RAISE EXCEPTION 'INVALID_OR_INACTIVE_COURT';
    END IF;
  END IF;

  SELECT
    COALESCE(array_agg(c.id ORDER BY c.display_order ASC), '{}'::uuid[]),
    COALESCE(array_agg(c.name ORDER BY c.display_order ASC), '{}'::text[])
  INTO v_old_ids, v_old_names
  FROM public.referee_court_assignments rca
  JOIN public.courts c ON c.id = rca.court_id
  WHERE rca.referee_session_id = p_referee_session_id;

  DELETE FROM public.referee_court_assignments
  WHERE referee_session_id = p_referee_session_id;

  IF COALESCE(array_length(v_clean_ids, 1), 0) > 0 THEN
    INSERT INTO public.referee_court_assignments (
      tournament_id, referee_session_id, court_id, assigned_by
    )
    SELECT p_tournament_id, p_referee_session_id, cid, v_uid
    FROM unnest(v_clean_ids) AS cid
    ON CONFLICT (referee_session_id, court_id) DO NOTHING;

    UPDATE public.referee_tokens
    SET court_id = v_clean_ids[1]
    WHERE id = p_referee_session_id;
  ELSE
    UPDATE public.referee_tokens
    SET court_id = NULL
    WHERE id = p_referee_session_id;
  END IF;

  SELECT COALESCE(array_agg(c.name ORDER BY c.display_order ASC), '{}'::text[])
  INTO v_new_names
  FROM public.referee_court_assignments rca
  JOIN public.courts c ON c.id = rca.court_id
  WHERE rca.referee_session_id = p_referee_session_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_tour.club_id,
    p_tournament_id,
    v_uid,
    'reassign_referee_courts',
    'referee_token',
    p_referee_session_id,
    jsonb_build_object(
      'referee_label', v_ref.label,
      'old_court_ids', to_jsonb(COALESCE(v_old_ids, '{}'::uuid[])),
      'old_court_names', to_jsonb(COALESCE(v_old_names, '{}'::text[])),
      'new_court_ids', to_jsonb(COALESCE(v_clean_ids, '{}'::uuid[])),
      'new_court_names', to_jsonb(COALESCE(v_new_names, '{}'::text[])),
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'reassigned', true,
    'referee_session_id', p_referee_session_id,
    'old_court_ids', to_jsonb(COALESCE(v_old_ids, '{}'::uuid[])),
    'new_court_ids', to_jsonb(COALESCE(v_clean_ids, '{}'::uuid[])),
    'new_court_names', to_jsonb(COALESCE(v_new_names, '{}'::text[]))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reassign_referee_courts(UUID, UUID, UUID[], TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reassign_referee_courts(UUID, UUID, UUID[], TEXT) TO authenticated;

-- 6. RPC: merge_referee_courts (handoff all courts from one referee to another)
CREATE OR REPLACE FUNCTION public.merge_referee_courts(
  p_tournament_id           UUID,
  p_from_referee_session_id UUID,
  p_to_referee_session_id   UUID,
  p_reason                  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_tour RECORD;
  v_from RECORD;
  v_to RECORD;
  v_allowed BOOLEAN := false;
  v_moved_ids UUID[] := '{}'::uuid[];
  v_to_final_ids UUID[] := '{}'::uuid[];
  v_to_final_names TEXT[] := '{}'::text[];
  v_clean_reason TEXT := NULLIF(LEFT(TRIM(COALESCE(p_reason, '')), 200), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_from_referee_session_id = p_to_referee_session_id THEN
    RAISE EXCEPTION 'CANNOT_MERGE_SAME_REFEREE';
  END IF;

  SELECT id, club_id INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  v_allowed := (
    public.is_tournament_manager(p_tournament_id)
    OR public.is_tournament_scorer_or_manager(p_tournament_id)
    OR (v_tour.club_id IS NOT NULL AND public.is_club_staff(v_tour.club_id))
    OR public.is_platform_admin()
  );
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT * INTO v_from
  FROM public.referee_tokens
  WHERE id = p_from_referee_session_id AND tournament_id = p_tournament_id
  FOR UPDATE;

  SELECT * INTO v_to
  FROM public.referee_tokens
  WHERE id = p_to_referee_session_id AND tournament_id = p_tournament_id
  FOR UPDATE;

  IF v_from.id IS NULL OR v_to.id IS NULL THEN
    RAISE EXCEPTION 'REFEREE_SESSION_NOT_FOUND';
  END IF;

  SELECT COALESCE(array_agg(court_id), '{}'::uuid[])
  INTO v_moved_ids
  FROM public.referee_court_assignments
  WHERE referee_session_id = p_from_referee_session_id;

  IF COALESCE(array_length(v_moved_ids, 1), 0) = 0 AND v_from.court_id IS NOT NULL THEN
    v_moved_ids := ARRAY[v_from.court_id];
  END IF;

  IF COALESCE(array_length(v_moved_ids, 1), 0) > 0 THEN
    INSERT INTO public.referee_court_assignments (
      tournament_id, referee_session_id, court_id, assigned_by
    )
    SELECT p_tournament_id, p_to_referee_session_id, cid, v_uid
    FROM unnest(v_moved_ids) AS cid
    ON CONFLICT (referee_session_id, court_id) DO NOTHING;
  END IF;

  DELETE FROM public.referee_court_assignments
  WHERE referee_session_id = p_from_referee_session_id;

  UPDATE public.referee_tokens
  SET court_id = NULL
  WHERE id = p_from_referee_session_id;

  SELECT
    COALESCE(array_agg(c.id ORDER BY c.display_order ASC), '{}'::uuid[]),
    COALESCE(array_agg(c.name ORDER BY c.display_order ASC), '{}'::text[])
  INTO v_to_final_ids, v_to_final_names
  FROM public.referee_court_assignments rca
  JOIN public.courts c ON c.id = rca.court_id
  WHERE rca.referee_session_id = p_to_referee_session_id;

  UPDATE public.referee_tokens
  SET court_id = v_to_final_ids[1]
  WHERE id = p_to_referee_session_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_tour.club_id,
    p_tournament_id,
    v_uid,
    'merge_referee_courts',
    'referee_token',
    p_to_referee_session_id,
    jsonb_build_object(
      'from_referee_id', p_from_referee_session_id,
      'from_label', v_from.label,
      'to_referee_id', p_to_referee_session_id,
      'to_label', v_to.label,
      'moved_court_ids', to_jsonb(COALESCE(v_moved_ids, '{}'::uuid[])),
      'final_court_ids', to_jsonb(COALESCE(v_to_final_ids, '{}'::uuid[])),
      'final_court_names', to_jsonb(COALESCE(v_to_final_names, '{}'::text[])),
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'merged', true,
    'from_referee_session_id', p_from_referee_session_id,
    'to_referee_session_id', p_to_referee_session_id,
    'moved_court_ids', to_jsonb(COALESCE(v_moved_ids, '{}'::uuid[])),
    'final_court_ids', to_jsonb(COALESCE(v_to_final_ids, '{}'::uuid[])),
    'final_court_names', to_jsonb(COALESCE(v_to_final_names, '{}'::text[]))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.merge_referee_courts(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_referee_courts(UUID, UUID, UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
