-- =============================================================================
-- Migration 191: Venue-Host Club Management (Cụm sân, Ca Xé Vé Social & Xếp sân)
-- 100% Additive-Only — Zero hidden_mmr leak, strict RLS, atomic FOR UPDATE RPCs
-- =============================================================================

-- 1. Extend club feature entitlements to include 'venue_court_management'
CREATE OR REPLACE FUNCTION public._is_valid_club_feature_key(p_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT p_key = ANY (ARRAY[
    'social_feed_chat',
    'basic_tournaments',
    'club_finance_pro',
    'board_tasks_advanced_roles',
    'tournament_pro_ops',
    'club_live_rooms',
    'club_leaderboard_balanced_pairs',
    'awards_titles_custom',
    'dropin_open_play',
    'memory_vault_extended',
    'venue_court_management'
  ]);
$function$;

UPDATE public.club_plan_configs
SET features = jsonb_set(
  COALESCE(features, '{}'::jsonb),
  '{venue_court_management}',
  CASE WHEN plan_code = 'free' THEN 'false'::jsonb ELSE 'true'::jsonb END,
  true
);

-- 2. Additive Venue-Owner columns on public.clubs
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS is_venue_owner BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS venue_operating_hours JSONB NOT NULL DEFAULT '{"open":"05:00","close":"22:30"}'::jsonb,
  ADD COLUMN IF NOT EXISTS default_social_fee NUMERIC(12,0) NOT NULL DEFAULT 50000;

-- 3. Venue-Host authorization helper (owner / admin / coordinator / activity_organizer / super admin)
CREATE OR REPLACE FUNCTION public.is_club_venue_host(p_club_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_platform_admin()
    OR public.has_club_role(p_club_id, ARRAY['owner', 'admin', 'coordinator', 'activity_organizer']);
$$;

GRANT EXECUTE ON FUNCTION public.is_club_venue_host(uuid) TO authenticated;

-- 4. Table 1: Physical club courts (public.club_courts)
CREATE TABLE IF NOT EXISTS public.club_courts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  court_number INTEGER NOT NULL,
  name TEXT NOT NULL,
  surface_type TEXT NOT NULL DEFAULT 'outdoor_covered'
    CHECK (surface_type IN ('indoor', 'outdoor_covered', 'outdoor_open')),
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'occupied', 'reserved_private', 'maintenance')),
  min_skill_tier INTEGER NOT NULL DEFAULT 1
    CHECK (min_skill_tier BETWEEN 1 AND 4),
  max_skill_tier INTEGER NOT NULL DEFAULT 4
    CHECK (max_skill_tier BETWEEN 1 AND 4 AND max_skill_tier >= min_skill_tier),
  hourly_rate NUMERIC(12,0) NOT NULL DEFAULT 0,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_club_courts_club_number UNIQUE (club_id, court_number)
);

CREATE INDEX IF NOT EXISTS idx_club_courts_club_sort
  ON public.club_courts (club_id, sort_order, court_number);

-- 5. Table 2: Social open-play sessions (public.social_sessions)
CREATE TABLE IF NOT EXISTS public.social_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  session_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  max_players INTEGER NOT NULL DEFAULT 24 CHECK (max_players >= 4),
  member_fee NUMERIC(12,0) NOT NULL DEFAULT 50000,
  guest_fee NUMERIC(12,0) NOT NULL DEFAULT 70000,
  allow_public_dropin BOOLEAN NOT NULL DEFAULT true,
  public_slug TEXT UNIQUE NOT NULL,
  matching_mode TEXT NOT NULL DEFAULT 'tier_courts'
    CHECK (matching_mode IN ('tier_courts', 'balanced_mix', 'open_queue')),
  rotation_rule TEXT NOT NULL DEFAULT 'four_out'
    CHECK (rotation_rule IN ('four_out', 'winner_stays_cap2', 'winner_split_cap2')),
  target_score INTEGER NOT NULL DEFAULT 11
    CHECK (target_score IN (11, 15, 21)),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('draft', 'open', 'in_progress', 'completed', 'cancelled')),
  active_court_ids UUID[] NOT NULL DEFAULT '{}',
  court_tier_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_social_sessions_club_date
  ON public.social_sessions (club_id, session_date DESC, status);

-- 6. Table 3: Players in a social session (public.social_session_entries)
CREATE TABLE IF NOT EXISTS public.social_session_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.social_sessions(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL,
  gender TEXT CHECK (gender IN ('male', 'female', 'other')),
  is_guest BOOLEAN NOT NULL DEFAULT false,
  skill_tier INTEGER NOT NULL DEFAULT 2 CHECK (skill_tier BETWEEN 1 AND 4),
  checkin_status TEXT NOT NULL DEFAULT 'registered'
    CHECK (checkin_status IN ('registered', 'checked_in', 'playing', 'resting', 'left', 'waitlist', 'cancelled')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'pending_review', 'paid', 'waived')),
  fee_amount NUMERIC(12,0) NOT NULL DEFAULT 0,
  games_played INTEGER NOT NULL DEFAULT 0,
  consecutive_wins INTEGER NOT NULL DEFAULT 0,
  queue_joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_match_ended_at TIMESTAMPTZ,
  checked_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_social_entries_session_user
  ON public.social_session_entries (session_id, user_id)
  WHERE user_id IS NOT NULL AND checkin_status <> 'cancelled';

CREATE INDEX IF NOT EXISTS idx_social_entries_queue
  ON public.social_session_entries (session_id, checkin_status, games_played, queue_joined_at);

-- 7. Table 4: Court matches within a social session (public.social_court_matches)
CREATE TABLE IF NOT EXISTS public.social_court_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.social_sessions(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  court_id UUID NOT NULL REFERENCES public.club_courts(id) ON DELETE RESTRICT,
  round_number INTEGER NOT NULL DEFAULT 1,
  team_a_entry_ids UUID[] NOT NULL,
  team_b_entry_ids UUID[] NOT NULL,
  score_a INTEGER,
  score_b INTEGER,
  winner_side TEXT CHECK (winner_side IN ('a', 'b')),
  status TEXT NOT NULL DEFAULT 'calling'
    CHECK (status IN ('calling', 'playing', 'completed', 'cancelled')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_social_court_matches_session_court
  ON public.social_court_matches (session_id, court_id, status);

-- 8. Row Level Security (strict read for club members / super admin; writes via RPC only)
ALTER TABLE public.club_courts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_session_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_court_matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_courts_select_member" ON public.club_courts;
CREATE POLICY "club_courts_select_member" ON public.club_courts
  FOR SELECT TO authenticated
  USING (public.is_club_member(club_id) OR public.is_platform_admin());

DROP POLICY IF EXISTS "social_sessions_select_member" ON public.social_sessions;
CREATE POLICY "social_sessions_select_member" ON public.social_sessions
  FOR SELECT TO authenticated
  USING (public.is_club_member(club_id) OR public.is_platform_admin());

DROP POLICY IF EXISTS "social_entries_select_member" ON public.social_session_entries;
CREATE POLICY "social_entries_select_member" ON public.social_session_entries
  FOR SELECT TO authenticated
  USING (public.is_club_member(club_id) OR public.is_platform_admin() OR user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "social_matches_select_member" ON public.social_court_matches;
CREATE POLICY "social_matches_select_member" ON public.social_court_matches
  FOR SELECT TO authenticated
  USING (public.is_club_member(club_id) OR public.is_platform_admin());

REVOKE INSERT, UPDATE, DELETE ON TABLE public.club_courts FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.social_sessions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.social_session_entries FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.social_court_matches FROM anon, authenticated;

-- 9. Realtime publication (idempotent)
DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['club_courts', 'social_sessions', 'social_session_entries', 'social_court_matches']
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END $$;

-- 10. Helper to resolve public metal-paddle tier (1..4) WITHOUT touching hidden_mmr
CREATE OR REPLACE FUNCTION public._resolve_player_public_tier_order(
  p_club_id UUID,
  p_user_id UUID DEFAULT NULL,
  p_player_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT b.tier_order::integer
      FROM public.player_skill_badges b
      WHERE b.club_id = p_club_id
        AND (
          (p_player_id IS NOT NULL AND b.player_id = p_player_id)
          OR (p_user_id IS NOT NULL AND b.profile_id = p_user_id)
        )
        AND b.tier_order BETWEEN 1 AND 4
      ORDER BY b.updated_at DESC
      LIMIT 1
    ),
    (
      SELECT b.tier_order::integer
      FROM public.player_skill_badges b
      WHERE (
          (p_player_id IS NOT NULL AND b.player_id = p_player_id)
          OR (p_user_id IS NOT NULL AND b.profile_id = p_user_id)
        )
        AND b.tier_order BETWEEN 1 AND 4
      ORDER BY b.updated_at DESC
      LIMIT 1
    ),
    2
  );
$$;

-- 11. RPC: Toggle Venue-Owner mode on club (owner or platform admin only)
CREATE OR REPLACE FUNCTION public.update_club_venue_owner_mode(
  p_club_id UUID,
  p_is_venue_owner BOOLEAN,
  p_operating_hours JSONB DEFAULT NULL,
  p_default_social_fee NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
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
    venue_operating_hours = COALESCE(p_operating_hours, venue_operating_hours),
    default_social_fee = CASE
      WHEN p_default_social_fee IS NOT NULL AND p_default_social_fee >= 0 THEN p_default_social_fee
      ELSE default_social_fee
    END,
    updated_at = now()
  WHERE id = p_club_id
  RETURNING id, is_venue_owner, venue_operating_hours, default_social_fee
  INTO v_club;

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
      'is_venue_owner', v_club.is_venue_owner,
      'venue_operating_hours', v_club.venue_operating_hours,
      'default_social_fee', v_club.default_social_fee
    )
  );

  RETURN jsonb_build_object(
    'club_id', v_club.id,
    'is_venue_owner', v_club.is_venue_owner,
    'venue_operating_hours', v_club.venue_operating_hours,
    'default_social_fee', v_club.default_social_fee
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_club_venue_owner_mode(UUID, BOOLEAN, JSONB, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_club_venue_owner_mode(UUID, BOOLEAN, JSONB, NUMERIC) TO authenticated;

-- 12. RPC 1a: upsert_club_court
CREATE OR REPLACE FUNCTION public.upsert_club_court(
  p_club_id UUID,
  p_court_id UUID DEFAULT NULL,
  p_court_number INTEGER DEFAULT NULL,
  p_name TEXT DEFAULT NULL,
  p_surface_type TEXT DEFAULT 'outdoor_covered',
  p_min_skill_tier INTEGER DEFAULT 1,
  p_max_skill_tier INTEGER DEFAULT 4,
  p_hourly_rate NUMERIC DEFAULT 0,
  p_notes TEXT DEFAULT NULL,
  p_is_active BOOLEAN DEFAULT true,
  p_sort_order INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_row public.club_courts%ROWTYPE;
  v_num INTEGER;
  v_name TEXT;
  v_min INTEGER := LEAST(GREATEST(COALESCE(p_min_skill_tier, 1), 1), 4);
  v_max INTEGER := LEAST(GREATEST(COALESCE(p_max_skill_tier, 4), 1), 4);
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_venue_host(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  IF v_max < v_min THEN
    RAISE EXCEPTION 'INVALID_SKILL_TIER_RANGE';
  END IF;

  IF p_surface_type NOT IN ('indoor', 'outdoor_covered', 'outdoor_open') THEN
    RAISE EXCEPTION 'INVALID_SURFACE_TYPE';
  END IF;

  IF p_court_id IS NOT NULL THEN
    SELECT * INTO v_row
    FROM public.club_courts
    WHERE id = p_court_id AND club_id = p_club_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'COURT_NOT_FOUND';
    END IF;

    UPDATE public.club_courts
    SET
      court_number = COALESCE(p_court_number, court_number),
      name = COALESCE(NULLIF(btrim(p_name), ''), name),
      surface_type = COALESCE(p_surface_type, surface_type),
      min_skill_tier = v_min,
      max_skill_tier = v_max,
      hourly_rate = GREATEST(COALESCE(p_hourly_rate, hourly_rate), 0),
      notes = CASE WHEN p_notes IS NOT NULL THEN NULLIF(btrim(p_notes), '') ELSE notes END,
      is_active = COALESCE(p_is_active, is_active),
      sort_order = COALESCE(p_sort_order, sort_order),
      updated_at = now()
    WHERE id = p_court_id
    RETURNING * INTO v_row;
  ELSE
    IF p_court_number IS NOT NULL AND p_court_number > 0 THEN
      v_num := p_court_number;
    ELSE
      SELECT COALESCE(MAX(court_number), 0) + 1 INTO v_num
      FROM public.club_courts
      WHERE club_id = p_club_id;
    END IF;

    v_name := COALESCE(NULLIF(btrim(p_name), ''), 'Sân ' || v_num::text);

    INSERT INTO public.club_courts (
      club_id, court_number, name, surface_type, status,
      min_skill_tier, max_skill_tier, hourly_rate, notes, is_active, sort_order
    )
    VALUES (
      p_club_id, v_num, v_name, p_surface_type, 'available',
      v_min, v_max, GREATEST(COALESCE(p_hourly_rate, 0), 0),
      NULLIF(btrim(COALESCE(p_notes, '')), ''), COALESCE(p_is_active, true),
      COALESCE(p_sort_order, v_num)
    )
    ON CONFLICT (club_id, court_number) DO UPDATE SET
      name = EXCLUDED.name,
      surface_type = EXCLUDED.surface_type,
      min_skill_tier = EXCLUDED.min_skill_tier,
      max_skill_tier = EXCLUDED.max_skill_tier,
      hourly_rate = EXCLUDED.hourly_rate,
      notes = EXCLUDED.notes,
      is_active = EXCLUDED.is_active,
      sort_order = EXCLUDED.sort_order,
      updated_at = now()
    RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_actor_id,
    'club_court_upserted',
    'club_court',
    v_row.id,
    jsonb_build_object(
      'court_number', v_row.court_number,
      'name', v_row.name,
      'min_skill_tier', v_row.min_skill_tier,
      'max_skill_tier', v_row.max_skill_tier,
      'status', v_row.status,
      'is_active', v_row.is_active
    )
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_club_court(UUID, UUID, INTEGER, TEXT, TEXT, INTEGER, INTEGER, NUMERIC, TEXT, BOOLEAN, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_club_court(UUID, UUID, INTEGER, TEXT, TEXT, INTEGER, INTEGER, NUMERIC, TEXT, BOOLEAN, INTEGER) TO authenticated;

-- 13. RPC 1b: toggle_club_court_status
CREATE OR REPLACE FUNCTION public.toggle_club_court_status(
  p_court_id UUID,
  p_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_row public.club_courts%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_status NOT IN ('available', 'occupied', 'reserved_private', 'maintenance') THEN
    RAISE EXCEPTION 'INVALID_COURT_STATUS';
  END IF;

  SELECT * INTO v_row FROM public.club_courts WHERE id = p_court_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COURT_NOT_FOUND';
  END IF;

  IF NOT public.is_club_venue_host(v_row.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  UPDATE public.club_courts
  SET status = p_status, updated_at = now()
  WHERE id = p_court_id
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_row.club_id,
    v_actor_id,
    'club_court_status_changed',
    'club_court',
    v_row.id,
    jsonb_build_object('court_number', v_row.court_number, 'status', v_row.status)
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_club_court_status(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_club_court_status(UUID, TEXT) TO authenticated;

-- 14. RPC 2: create_social_session
CREATE OR REPLACE FUNCTION public.create_social_session(
  p_club_id UUID,
  p_title TEXT,
  p_session_date DATE,
  p_start_time TIME,
  p_end_time TIME,
  p_max_players INTEGER DEFAULT 24,
  p_member_fee NUMERIC DEFAULT 50000,
  p_guest_fee NUMERIC DEFAULT 70000,
  p_allow_public_dropin BOOLEAN DEFAULT true,
  p_matching_mode TEXT DEFAULT 'tier_courts',
  p_rotation_rule TEXT DEFAULT 'four_out',
  p_target_score INTEGER DEFAULT 11,
  p_active_court_ids UUID[] DEFAULT '{}',
  p_court_tier_overrides JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_club_slug TEXT;
  v_slug TEXT;
  v_row public.social_sessions%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_venue_host(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  IF btrim(COALESCE(p_title, '')) = '' THEN
    RAISE EXCEPTION 'TITLE_REQUIRED';
  END IF;

  SELECT slug INTO v_club_slug FROM public.clubs WHERE id = p_club_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  v_slug := left(regexp_replace(lower(COALESCE(v_club_slug, 'pickgo')), '[^a-z0-9]+', '-', 'g'), 28)
    || '-' || to_char(p_session_date, 'MMDD')
    || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  INSERT INTO public.social_sessions (
    club_id, title, session_date, start_time, end_time,
    max_players, member_fee, guest_fee, allow_public_dropin,
    public_slug, matching_mode, rotation_rule, target_score,
    status, active_court_ids, court_tier_overrides, created_by
  )
  VALUES (
    p_club_id,
    btrim(p_title),
    p_session_date,
    p_start_time,
    p_end_time,
    GREATEST(COALESCE(p_max_players, 24), 4),
    GREATEST(COALESCE(p_member_fee, 50000), 0),
    GREATEST(COALESCE(p_guest_fee, 70000), 0),
    COALESCE(p_allow_public_dropin, true),
    v_slug,
    COALESCE(NULLIF(p_matching_mode, ''), 'tier_courts'),
    COALESCE(NULLIF(p_rotation_rule, ''), 'four_out'),
    CASE WHEN p_target_score IN (11, 15, 21) THEN p_target_score ELSE 11 END,
    'open',
    COALESCE(p_active_court_ids, '{}'),
    COALESCE(p_court_tier_overrides, '{}'::jsonb),
    v_actor_id
  )
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_actor_id,
    'social_session_created',
    'social_session',
    v_row.id,
    jsonb_build_object(
      'title', v_row.title,
      'session_date', v_row.session_date,
      'matching_mode', v_row.matching_mode,
      'rotation_rule', v_row.rotation_rule,
      'public_slug', v_row.public_slug
    )
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_social_session(UUID, TEXT, DATE, TIME, TIME, INTEGER, NUMERIC, NUMERIC, BOOLEAN, TEXT, TEXT, INTEGER, UUID[], JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_social_session(UUID, TEXT, DATE, TIME, TIME, INTEGER, NUMERIC, NUMERIC, BOOLEAN, TEXT, TEXT, INTEGER, UUID[], JSONB) TO authenticated;

-- 15. RPC: update_social_session_settings (mode / rotation / overrides / status)
CREATE OR REPLACE FUNCTION public.update_social_session_settings(
  p_session_id UUID,
  p_matching_mode TEXT DEFAULT NULL,
  p_rotation_rule TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_active_court_ids UUID[] DEFAULT NULL,
  p_court_tier_overrides JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_row public.social_sessions%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_row FROM public.social_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF NOT public.is_club_venue_host(v_row.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  UPDATE public.social_sessions
  SET
    matching_mode = COALESCE(NULLIF(p_matching_mode, ''), matching_mode),
    rotation_rule = COALESCE(NULLIF(p_rotation_rule, ''), rotation_rule),
    status = COALESCE(NULLIF(p_status, ''), status),
    active_court_ids = COALESCE(p_active_court_ids, active_court_ids),
    court_tier_overrides = COALESCE(p_court_tier_overrides, court_tier_overrides),
    updated_at = now()
  WHERE id = p_session_id
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_row.club_id,
    v_actor_id,
    'social_session_updated',
    'social_session',
    v_row.id,
    jsonb_build_object(
      'matching_mode', v_row.matching_mode,
      'rotation_rule', v_row.rotation_rule,
      'status', v_row.status
    )
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.update_social_session_settings(UUID, TEXT, TEXT, TEXT, UUID[], JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_social_session_settings(UUID, TEXT, TEXT, TEXT, UUID[], JSONB) TO authenticated;

-- 16. RPC 3a: join_or_add_social_entry (member 1-tap OR host counter add)
CREATE OR REPLACE FUNCTION public.join_or_add_social_entry(
  p_session_id UUID,
  p_user_id UUID DEFAULT NULL,
  p_player_id UUID DEFAULT NULL,
  p_display_name TEXT DEFAULT NULL,
  p_gender TEXT DEFAULT NULL,
  p_is_guest BOOLEAN DEFAULT false,
  p_skill_tier INTEGER DEFAULT NULL,
  p_auto_checkin BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_session public.social_sessions%ROWTYPE;
  v_is_host BOOLEAN;
  v_target_user_id UUID;
  v_target_player_id UUID := p_player_id;
  v_name TEXT;
  v_gender TEXT;
  v_is_guest BOOLEAN := COALESCE(p_is_guest, false);
  v_tier INTEGER;
  v_active_count INTEGER;
  v_status TEXT;
  v_fee NUMERIC(12,0);
  v_existing public.social_session_entries%ROWTYPE;
  v_row public.social_session_entries%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF v_session.status NOT IN ('draft', 'open', 'in_progress') THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  v_is_host := public.is_club_venue_host(v_session.club_id);

  IF v_is_guest THEN
    IF NOT v_is_host THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
    v_target_user_id := NULL;
  ELSE
    v_target_user_id := COALESCE(p_user_id, v_actor_id);
    IF v_target_user_id <> v_actor_id AND NOT v_is_host THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
    IF NOT v_is_host AND NOT public.is_club_member(v_session.club_id) AND NOT v_session.allow_public_dropin THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
    END IF;
  END IF;

  -- Check duplicate active entry for linked user
  IF v_target_user_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.social_session_entries
    WHERE session_id = p_session_id
      AND user_id = v_target_user_id
      AND checkin_status <> 'cancelled'
    LIMIT 1;
    IF FOUND THEN
      RETURN to_jsonb(v_existing);
    END IF;
  END IF;

  -- Resolve display name & gender
  v_name := NULLIF(btrim(COALESCE(p_display_name, '')), '');
  v_gender := NULLIF(lower(btrim(COALESCE(p_gender, ''))), '');
  IF v_gender NOT IN ('male', 'female', 'other') THEN
    v_gender := NULL;
  END IF;

  IF v_target_user_id IS NOT NULL THEN
    SELECT
      COALESCE(v_name, NULLIF(btrim(display_name), ''), NULLIF(btrim(full_name), ''), 'Thành viên'),
      COALESCE(v_gender, CASE WHEN gender::text IN ('male', 'female', 'other') THEN gender::text ELSE NULL END)
    INTO v_name, v_gender
    FROM public.profiles
    WHERE id = v_target_user_id;

    IF v_target_player_id IS NULL THEN
      SELECT id INTO v_target_player_id
      FROM public.players
      WHERE club_id = v_session.club_id AND profile_id = v_target_user_id
      LIMIT 1;
    END IF;

    -- Non-member authenticated drop-in counts as guest fee
    IF NOT public.is_club_member(v_session.club_id) THEN
      v_is_guest := true;
    END IF;
  END IF;

  v_name := COALESCE(v_name, 'Khách mới');

  -- Auto-resolve public metal-paddle tier from player_skill_badges (NEVER reads hidden_mmr)
  IF p_skill_tier IS NOT NULL AND p_skill_tier BETWEEN 1 AND 4 THEN
    v_tier := p_skill_tier;
  ELSE
    v_tier := public._resolve_player_public_tier_order(v_session.club_id, v_target_user_id, v_target_player_id);
  END IF;

  SELECT count(*)::integer INTO v_active_count
  FROM public.social_session_entries
  WHERE session_id = p_session_id
    AND checkin_status NOT IN ('cancelled', 'left', 'waitlist');

  IF v_is_host AND p_auto_checkin THEN
    v_status := 'checked_in';
  ELSIF v_active_count >= v_session.max_players THEN
    v_status := 'waitlist';
  ELSE
    v_status := 'registered';
  END IF;

  v_fee := CASE WHEN v_is_guest THEN v_session.guest_fee ELSE v_session.member_fee END;

  INSERT INTO public.social_session_entries (
    session_id, club_id, player_id, user_id, display_name, gender,
    is_guest, skill_tier, checkin_status, payment_status, fee_amount,
    checked_in_at, queue_joined_at
  )
  VALUES (
    p_session_id, v_session.club_id, v_target_player_id, v_target_user_id, v_name, v_gender,
    v_is_guest, v_tier, v_status, 'unpaid', v_fee,
    CASE WHEN v_status = 'checked_in' THEN now() ELSE NULL END,
    now()
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.join_or_add_social_entry(UUID, UUID, UUID, TEXT, TEXT, BOOLEAN, INTEGER, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_or_add_social_entry(UUID, UUID, UUID, TEXT, TEXT, BOOLEAN, INTEGER, BOOLEAN) TO authenticated;

-- 17. RPC 3b: public_dropin_join_social_session (anon or auth guest via /social/[slug])
CREATE OR REPLACE FUNCTION public.public_dropin_join_social_session(
  p_public_slug TEXT,
  p_display_name TEXT,
  p_gender TEXT DEFAULT NULL,
  p_skill_tier INTEGER DEFAULT 2
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.social_sessions%ROWTYPE;
  v_clean_name TEXT := btrim(COALESCE(p_display_name, ''));
  v_gender TEXT := NULLIF(lower(btrim(COALESCE(p_gender, ''))), '');
  v_tier INTEGER := LEAST(GREATEST(COALESCE(p_skill_tier, 2), 1), 4);
  v_active_count INTEGER;
  v_status TEXT;
  v_row public.social_session_entries%ROWTYPE;
  v_uid UUID := auth.uid();
BEGIN
  IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 80 THEN
    RAISE EXCEPTION 'INVALID_DISPLAY_NAME';
  END IF;

  IF v_gender NOT IN ('male', 'female', 'other') THEN
    v_gender := NULL;
  END IF;

  SELECT * INTO v_session
  FROM public.social_sessions
  WHERE public_slug = p_public_slug
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF NOT v_session.allow_public_dropin OR v_session.status NOT IN ('open', 'in_progress') THEN
    RAISE EXCEPTION 'PUBLIC_DROPIN_DISABLED';
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT * INTO v_row
    FROM public.social_session_entries
    WHERE session_id = v_session.id AND user_id = v_uid AND checkin_status <> 'cancelled'
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'entry_id', v_row.id,
        'display_name', v_row.display_name,
        'skill_tier', v_row.skill_tier,
        'checkin_status', v_row.checkin_status,
        'fee_amount', v_row.fee_amount,
        'already_joined', true
      );
    END IF;
  END IF;

  SELECT count(*)::integer INTO v_active_count
  FROM public.social_session_entries
  WHERE session_id = v_session.id
    AND checkin_status NOT IN ('cancelled', 'left', 'waitlist');

  v_status := CASE WHEN v_active_count >= v_session.max_players THEN 'waitlist' ELSE 'registered' END;

  INSERT INTO public.social_session_entries (
    session_id, club_id, user_id, display_name, gender,
    is_guest, skill_tier, checkin_status, payment_status, fee_amount, queue_joined_at
  )
  VALUES (
    v_session.id, v_session.club_id, v_uid, v_clean_name, v_gender,
    true, v_tier, v_status, 'unpaid', v_session.guest_fee, now()
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'entry_id', v_row.id,
    'display_name', v_row.display_name,
    'skill_tier', v_row.skill_tier,
    'checkin_status', v_row.checkin_status,
    'fee_amount', v_row.fee_amount,
    'already_joined', false
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.public_dropin_join_social_session(TEXT, TEXT, TEXT, INTEGER) TO anon, authenticated;

-- 18. RPC 4: update_social_entry_status (check-in / paid / resting / temp tier / left)
CREATE OR REPLACE FUNCTION public.update_social_entry_status(
  p_entry_id UUID,
  p_checkin_status TEXT DEFAULT NULL,
  p_payment_status TEXT DEFAULT NULL,
  p_skill_tier INTEGER DEFAULT NULL,
  p_fee_amount NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_entry public.social_session_entries%ROWTYPE;
  v_is_host BOOLEAN;
  v_old_payment TEXT;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTRY_NOT_FOUND';
  END IF;

  v_is_host := public.is_club_venue_host(v_entry.club_id);
  v_old_payment := v_entry.payment_status;

  IF NOT v_is_host THEN
    -- Self can only cancel own registration or toggle resting <-> checked_in
    IF v_entry.user_id IS DISTINCT FROM v_actor_id THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
    IF p_payment_status IS NOT NULL OR p_skill_tier IS NOT NULL OR p_fee_amount IS NOT NULL THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
    IF p_checkin_status NOT IN ('cancelled', 'resting', 'checked_in') THEN
      RAISE EXCEPTION 'FORBIDDEN_STATUS_TRANSITION';
    END IF;
  END IF;

  UPDATE public.social_session_entries
  SET
    checkin_status = COALESCE(NULLIF(p_checkin_status, ''), checkin_status),
    payment_status = COALESCE(NULLIF(p_payment_status, ''), payment_status),
    skill_tier = CASE WHEN p_skill_tier BETWEEN 1 AND 4 THEN p_skill_tier ELSE skill_tier END,
    fee_amount = CASE WHEN p_fee_amount IS NOT NULL AND p_fee_amount >= 0 THEN p_fee_amount ELSE fee_amount END,
    checked_in_at = CASE
      WHEN p_checkin_status = 'checked_in' AND checked_in_at IS NULL THEN now()
      ELSE checked_in_at
    END,
    queue_joined_at = CASE
      WHEN p_checkin_status = 'checked_in' AND checkin_status IN ('registered', 'resting', 'waitlist') THEN now()
      ELSE queue_joined_at
    END
  WHERE id = p_entry_id
  RETURNING * INTO v_entry;

  IF v_is_host AND p_payment_status = 'paid' AND v_old_payment IS DISTINCT FROM 'paid' THEN
    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      v_entry.club_id,
      v_actor_id,
      'social_entry_payment_confirmed',
      'social_session_entry',
      v_entry.id,
      jsonb_build_object(
        'session_id', v_entry.session_id,
        'display_name', v_entry.display_name,
        'fee_amount', v_entry.fee_amount,
        'is_guest', v_entry.is_guest
      )
    );
  END IF;

  RETURN to_jsonb(v_entry);
END;
$$;

REVOKE ALL ON FUNCTION public.update_social_entry_status(UUID, TEXT, TEXT, INTEGER, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_social_entry_status(UUID, TEXT, TEXT, INTEGER, NUMERIC) TO authenticated;

-- 19. RPC 5: assign_social_court_match (FOR UPDATE lock preventing double-booking)
CREATE OR REPLACE FUNCTION public.assign_social_court_match(
  p_session_id UUID,
  p_court_id UUID,
  p_team_a_entry_ids UUID[],
  p_team_b_entry_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_session public.social_sessions%ROWTYPE;
  v_court public.club_courts%ROWTYPE;
  v_all_ids UUID[];
  v_distinct_count INTEGER;
  v_playing_count INTEGER;
  v_active_match_count INTEGER;
  v_round_number INTEGER;
  v_match public.social_court_matches%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF NOT public.is_club_venue_host(v_session.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  IF array_length(p_team_a_entry_ids, 1) IS DISTINCT FROM 2
     OR array_length(p_team_b_entry_ids, 1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'INVALID_TEAM_SIZE_MUST_BE_2V2';
  END IF;

  v_all_ids := p_team_a_entry_ids || p_team_b_entry_ids;
  SELECT count(DISTINCT x)::integer INTO v_distinct_count FROM unnest(v_all_ids) AS x;
  IF v_distinct_count <> 4 THEN
    RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_MATCH';
  END IF;

  -- Lock court row
  SELECT * INTO v_court
  FROM public.club_courts
  WHERE id = p_court_id AND club_id = v_session.club_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_court.is_active THEN
    RAISE EXCEPTION 'COURT_NOT_AVAILABLE';
  END IF;

  IF v_court.status IN ('maintenance', 'reserved_private', 'occupied') THEN
    RAISE EXCEPTION 'COURT_BUSY_OR_MAINTENANCE';
  END IF;

  SELECT count(*)::integer INTO v_active_match_count
  FROM public.social_court_matches
  WHERE session_id = p_session_id
    AND court_id = p_court_id
    AND status IN ('calling', 'playing');
  IF v_active_match_count > 0 THEN
    RAISE EXCEPTION 'COURT_HAS_ACTIVE_MATCH';
  END IF;

  -- Lock all 4 entries and verify none are already playing on another court
  PERFORM 1
  FROM public.social_session_entries
  WHERE id = ANY(v_all_ids)
    AND session_id = p_session_id
  FOR UPDATE;

  SELECT count(*)::integer INTO v_playing_count
  FROM public.social_session_entries
  WHERE id = ANY(v_all_ids)
    AND session_id = p_session_id
    AND checkin_status = 'playing';
  IF v_playing_count > 0 THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_PLAYING';
  END IF;

  SELECT count(*)::integer INTO v_playing_count
  FROM public.social_session_entries
  WHERE id = ANY(v_all_ids)
    AND session_id = p_session_id;
  IF v_playing_count <> 4 THEN
    RAISE EXCEPTION 'ENTRY_NOT_IN_SESSION';
  END IF;

  SELECT COALESCE(MAX(round_number), 0) + 1 INTO v_round_number
  FROM public.social_court_matches
  WHERE session_id = p_session_id;

  INSERT INTO public.social_court_matches (
    session_id, club_id, court_id, round_number,
    team_a_entry_ids, team_b_entry_ids, status, started_at, created_by
  )
  VALUES (
    p_session_id, v_session.club_id, p_court_id, v_round_number,
    p_team_a_entry_ids, p_team_b_entry_ids, 'playing', now(), v_actor_id
  )
  RETURNING * INTO v_match;

  UPDATE public.social_session_entries
  SET checkin_status = 'playing'
  WHERE id = ANY(v_all_ids) AND session_id = p_session_id;

  UPDATE public.club_courts
  SET status = 'occupied', updated_at = now()
  WHERE id = p_court_id;

  IF v_session.status = 'open' THEN
    UPDATE public.social_sessions
    SET status = 'in_progress', updated_at = now()
    WHERE id = p_session_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_session.club_id,
    v_actor_id,
    'social_court_match_assigned',
    'social_court_match',
    v_match.id,
    jsonb_build_object(
      'session_id', p_session_id,
      'court_id', p_court_id,
      'court_name', v_court.name,
      'round_number', v_round_number
    )
  );

  RETURN to_jsonb(v_match);
END;
$$;

REVOKE ALL ON FUNCTION public.assign_social_court_match(UUID, UUID, UUID[], UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_social_court_match(UUID, UUID, UUID[], UUID[]) TO authenticated;

-- 20. RPC 6: complete_social_court_match (ISOLATED from hidden_mmr / Rank Core!)
CREATE OR REPLACE FUNCTION public.complete_social_court_match(
  p_match_id UUID,
  p_score_a INTEGER DEFAULT NULL,
  p_score_b INTEGER DEFAULT NULL,
  p_winner_side TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_match public.social_court_matches%ROWTYPE;
  v_session public.social_sessions%ROWTYPE;
  v_all_ids UUID[];
  v_winner TEXT := NULLIF(lower(btrim(COALESCE(p_winner_side, ''))), '');
  v_winner_ids UUID[] := '{}';
  v_loser_ids UUID[] := '{}';
  v_stay_ids UUID[] := '{}';
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_match FROM public.social_court_matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND';
  END IF;

  IF NOT public.is_club_venue_host(v_match.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  IF v_match.status IN ('completed', 'cancelled') THEN
    RETURN to_jsonb(v_match);
  END IF;

  SELECT * INTO v_session FROM public.social_sessions WHERE id = v_match.session_id;

  IF v_winner IS NULL AND p_score_a IS NOT NULL AND p_score_b IS NOT NULL AND p_score_a <> p_score_b THEN
    v_winner := CASE WHEN p_score_a > p_score_b THEN 'a' ELSE 'b' END;
  END IF;

  IF v_winner IS NOT NULL AND v_winner NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'INVALID_WINNER_SIDE';
  END IF;

  v_all_ids := v_match.team_a_entry_ids || v_match.team_b_entry_ids;

  UPDATE public.social_court_matches
  SET
    score_a = p_score_a,
    score_b = p_score_b,
    winner_side = v_winner,
    status = 'completed',
    ended_at = now()
  WHERE id = p_match_id
  RETURNING * INTO v_match;

  IF v_winner = 'a' THEN
    v_winner_ids := v_match.team_a_entry_ids;
    v_loser_ids := v_match.team_b_entry_ids;
  ELSIF v_winner = 'b' THEN
    v_winner_ids := v_match.team_b_entry_ids;
    v_loser_ids := v_match.team_a_entry_ids;
  END IF;

  -- Return all 4 players to waiting queue, increment games_played (ZERO Rank Core / hidden_mmr writes!)
  UPDATE public.social_session_entries
  SET
    checkin_status = 'checked_in',
    games_played = games_played + 1,
    consecutive_wins = CASE
      WHEN v_winner IS NOT NULL AND id = ANY(v_winner_ids) THEN consecutive_wins + 1
      ELSE 0
    END,
    last_match_ended_at = now(),
    queue_joined_at = now()
  WHERE id = ANY(v_all_ids) AND session_id = v_match.session_id;

  UPDATE public.club_courts
  SET status = 'available', updated_at = now()
  WHERE id = v_match.court_id;

  -- Winner stays suggestion (cap 2 consecutive wins)
  IF v_winner IS NOT NULL AND v_session.rotation_rule IN ('winner_stays_cap2', 'winner_split_cap2') THEN
    SELECT COALESCE(array_agg(id), '{}') INTO v_stay_ids
    FROM public.social_session_entries
    WHERE id = ANY(v_winner_ids)
      AND consecutive_wins < 2;
  END IF;

  RETURN jsonb_build_object(
    'match', to_jsonb(v_match),
    'stay_suggestion_entry_ids', to_jsonb(v_stay_ids),
    'rotation_rule', v_session.rotation_rule
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_social_court_match(UUID, INTEGER, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_social_court_match(UUID, INTEGER, INTEGER, TEXT) TO authenticated;

-- 21. RPC: Public PII-free Board (for TV screen & /social/[public_slug] drop-in page)
CREATE OR REPLACE FUNCTION public.get_public_social_session_board(
  p_public_slug TEXT DEFAULT NULL,
  p_session_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.social_sessions%ROWTYPE;
  v_club RECORD;
  v_courts JSONB := '[]'::jsonb;
  v_entries JSONB := '[]'::jsonb;
  v_matches JSONB := '[]'::jsonb;
  v_payment_channel JSONB := NULL;
BEGIN
  IF p_session_id IS NOT NULL THEN
    SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id;
  ELSIF p_public_slug IS NOT NULL THEN
    SELECT * INTO v_session FROM public.social_sessions WHERE public_slug = p_public_slug;
  END IF;

  IF v_session.id IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  -- Only expose publicly when public drop-in enabled, or caller is club member / admin
  IF NOT v_session.allow_public_dropin AND NOT (public.is_club_member(v_session.club_id) OR public.is_platform_admin()) THEN
    RETURN jsonb_build_object('found', false, 'reason', 'PRIVATE_SESSION');
  END IF;

  SELECT id, name, slug, logo_url, location_label, home_venue_name
  INTO v_club
  FROM public.clubs
  WHERE id = v_session.club_id;

  SELECT jsonb_build_object(
    'channel_type', c.channel_type,
    'bank_name', c.label,
    'decoded_bank_bin', c.decoded_bank_bin,
    'decoded_account_no', c.decoded_account_no,
    'account_name', c.account_holder_name,
    'qr_image_url', c.original_qr_storage_path
  )
  INTO v_payment_channel
  FROM public.club_payment_channels c
  WHERE c.club_id = v_session.club_id
    AND c.is_active = true
  ORDER BY c.is_default DESC, c.created_at ASC
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'court_number', c.court_number,
      'name', c.name,
      'surface_type', c.surface_type,
      'status', c.status,
      'min_skill_tier', COALESCE((v_session.court_tier_overrides->(c.id::text)->>'min_tier')::int, c.min_skill_tier),
      'max_skill_tier', COALESCE((v_session.court_tier_overrides->(c.id::text)->>'max_tier')::int, c.max_skill_tier),
      'override_label', v_session.court_tier_overrides->(c.id::text)->>'label',
      'is_active', c.is_active,
      'sort_order', c.sort_order
    ) ORDER BY c.sort_order, c.court_number
  ), '[]'::jsonb)
  INTO v_courts
  FROM public.club_courts c
  WHERE c.club_id = v_session.club_id
    AND c.is_active = true
    AND (
      array_length(v_session.active_court_ids, 1) IS NULL
      OR c.id = ANY(v_session.active_court_ids)
    );

  -- STRICT ZERO-PII: no phone, email, or hidden_mmr
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', e.id,
      'user_id', e.user_id,
      'display_name', e.display_name,
      'gender', e.gender,
      'is_guest', e.is_guest,
      'skill_tier', e.skill_tier,
      'checkin_status', e.checkin_status,
      'games_played', e.games_played,
      'consecutive_wins', e.consecutive_wins,
      'queue_joined_at', e.queue_joined_at,
      'last_match_ended_at', e.last_match_ended_at
    ) ORDER BY e.games_played ASC, e.queue_joined_at ASC
  ), '[]'::jsonb)
  INTO v_entries
  FROM public.social_session_entries e
  WHERE e.session_id = v_session.id
    AND e.checkin_status NOT IN ('cancelled', 'left');

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'court_id', m.court_id,
      'round_number', m.round_number,
      'team_a_entry_ids', m.team_a_entry_ids,
      'team_b_entry_ids', m.team_b_entry_ids,
      'score_a', m.score_a,
      'score_b', m.score_b,
      'winner_side', m.winner_side,
      'status', m.status,
      'started_at', m.started_at,
      'ended_at', m.ended_at
    ) ORDER BY m.started_at DESC
  ), '[]'::jsonb)
  INTO v_matches
  FROM public.social_court_matches m
  WHERE m.session_id = v_session.id
    AND m.status IN ('calling', 'playing', 'completed');

  RETURN jsonb_build_object(
    'found', true,
    'club', jsonb_build_object(
      'id', v_club.id,
      'name', v_club.name,
      'slug', v_club.slug,
      'logo_url', v_club.logo_url,
      'location_label', COALESCE(v_club.home_venue_name, v_club.location_label)
    ),
    'payment_channel', v_payment_channel,
    'session', jsonb_build_object(
      'id', v_session.id,
      'club_id', v_session.club_id,
      'title', v_session.title,
      'session_date', v_session.session_date,
      'start_time', v_session.start_time,
      'end_time', v_session.end_time,
      'max_players', v_session.max_players,
      'member_fee', v_session.member_fee,
      'guest_fee', v_session.guest_fee,
      'allow_public_dropin', v_session.allow_public_dropin,
      'public_slug', v_session.public_slug,
      'matching_mode', v_session.matching_mode,
      'rotation_rule', v_session.rotation_rule,
      'target_score', v_session.target_score,
      'status', v_session.status
    ),
    'courts', v_courts,
    'entries', v_entries,
    'matches', v_matches
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_social_session_board(TEXT, UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
