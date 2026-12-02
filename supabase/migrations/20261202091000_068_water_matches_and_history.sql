-- ============================================================================
-- Migration 068: Water Matches ("Kèo Nước") & Casual Play History
-- ============================================================================
-- Strictly isolated from public.matches / standings_snapshots / v_player_career_stats / MMR.
-- 100% additive-only, idempotent, RLS + Optimistic Locking + Atomic RPCs.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables & Indexes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.water_matches (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id               UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  activity_id           UUID REFERENCES public.club_activities(id) ON DELETE SET NULL,
  session_id            UUID NOT NULL DEFAULT gen_random_uuid(),
  parent_match_id       UUID REFERENCES public.water_matches(id) ON DELETE SET NULL,
  session_game_number   INTEGER NOT NULL DEFAULT 1 CHECK (session_game_number >= 1),

  court_label           TEXT,
  match_format          TEXT NOT NULL DEFAULT 'doubles' CHECK (match_format IN ('singles', 'doubles')),

  scoring_rules         JSONB NOT NULL DEFAULT '{
    "best_of_sets": 1,
    "target_score": 11,
    "win_by_two": false
  }'::jsonb,

  drink_rule            JSONB NOT NULL DEFAULT '{
    "loser_pays_for": ["winner", "referee"],
    "item_label": "Nước tự chọn",
    "drink_count": 3,
    "estimated_cost_vnd": 0
  }'::jsonb,

  status                TEXT NOT NULL DEFAULT 'playing' CHECK (status IN (
    'open', 'playing', 'pending_confirm', 'completed', 'cancelled'
  )),
  sets                  JSONB NOT NULL DEFAULT '[{"set_number": 1, "score_a": 0, "score_b": 0}]'::jsonb,
  winner_side           TEXT CHECK (winner_side IN ('a', 'b')),
  submitted_by_side     TEXT CHECK (submitted_by_side IN ('a', 'b', 'referee')),
  submitted_by_user_id  UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  confirmed_by          UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  confirmed_at          TIMESTAMPTZ,

  treat_status          TEXT NOT NULL DEFAULT 'pending' CHECK (treat_status IN (
    'pending', 'settled', 'waived'
  )),
  treat_settled_at      TIMESTAMPTZ,
  treat_settled_by      UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  treat_proof_path      TEXT,
  note                  TEXT,

  version               INTEGER NOT NULL DEFAULT 1,
  created_by            UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  played_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.water_match_participants (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  water_match_id    UUID NOT NULL REFERENCES public.water_matches(id) ON DELETE CASCADE,
  player_id         UUID NOT NULL REFERENCES public.players(id) ON DELETE RESTRICT,
  role              TEXT NOT NULL CHECK (role IN ('team_a', 'team_b', 'referee')),
  treat_received_at TIMESTAMPTZ,
  treat_received_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (water_match_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_water_matches_club_played
  ON public.water_matches(club_id, played_at DESC);
CREATE INDEX IF NOT EXISTS idx_water_matches_club_treat_pending
  ON public.water_matches(club_id, played_at DESC)
  WHERE status = 'completed' AND treat_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_water_matches_activity
  ON public.water_matches(activity_id) WHERE activity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_water_matches_session
  ON public.water_matches(session_id, session_game_number ASC);
CREATE INDEX IF NOT EXISTS idx_water_participants_player
  ON public.water_match_participants(player_id, role);
CREATE INDEX IF NOT EXISTS idx_water_participants_match
  ON public.water_match_participants(water_match_id);

DROP TRIGGER IF EXISTS trg_water_matches_updated_at ON public.water_matches;
CREATE TRIGGER trg_water_matches_updated_at
  BEFORE UPDATE ON public.water_matches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. RLS & Grants
-- ---------------------------------------------------------------------------
ALTER TABLE public.water_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.water_match_participants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS water_matches_select_member ON public.water_matches;
CREATE POLICY water_matches_select_member
  ON public.water_matches
  FOR SELECT
  TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS water_matches_staff_all ON public.water_matches;
CREATE POLICY water_matches_staff_all
  ON public.water_matches
  FOR ALL
  TO authenticated
  USING (public.is_club_staff(club_id))
  WITH CHECK (public.is_club_staff(club_id));

DROP POLICY IF EXISTS water_participants_select_member ON public.water_match_participants;
CREATE POLICY water_participants_select_member
  ON public.water_match_participants
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.water_matches wm
      WHERE wm.id = water_match_id
        AND public.is_club_member(wm.club_id)
    )
  );

DROP POLICY IF EXISTS water_participants_staff_all ON public.water_match_participants;
CREATE POLICY water_participants_staff_all
  ON public.water_match_participants
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.water_matches wm
      WHERE wm.id = water_match_id
        AND public.is_club_staff(wm.club_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.water_matches wm
      WHERE wm.id = water_match_id
        AND public.is_club_staff(wm.club_id)
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Enable Realtime Publication
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'water_matches'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.water_matches;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'water_match_participants'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.water_match_participants;
    END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Allow 'water_match_card' on club_posts & club_chat_messages (Additive-Only)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_con text;
BEGIN
  SELECT conname INTO v_con
  FROM pg_constraint
  WHERE conrelid = 'public.club_posts'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%post_type%';
  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.club_posts DROP CONSTRAINT %I', v_con);
  END IF;
END $$;

ALTER TABLE public.club_posts
  ADD CONSTRAINT club_posts_post_type_check
  CHECK (post_type IN (
    'post', 'announcement', 'poll', 'tournament_recap',
    'auto_highlight', 'tournament_invite', 'partner_finder',
    'water_match_card'
  ));

DO $$
DECLARE
  v_con text;
BEGIN
  SELECT conname INTO v_con
  FROM pg_constraint
  WHERE conrelid = 'public.club_chat_messages'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%message_type%';
  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.club_chat_messages DROP CONSTRAINT %I', v_con);
  END IF;
END $$;

ALTER TABLE public.club_chat_messages
  ADD CONSTRAINT club_chat_messages_message_type_check
  CHECK (message_type IN (
    'text', 'image', 'match_card', 'standings_card', 'fund_qr_card', 'system',
    'water_match_card'
  ));

-- ---------------------------------------------------------------------------
-- 5. Monthly Club Fun Stats View (security_invoker = true)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_club_water_monthly_stats
WITH (security_invoker = true) AS
WITH completed_matches AS (
  SELECT
    wm.id AS match_id,
    wm.club_id,
    to_char(wm.played_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') AS month_key,
    wm.winner_side,
    COALESCE((wm.drink_rule->>'drink_count')::numeric, 0) AS drink_count,
    COALESCE(wm.drink_rule->'loser_pays_for', '["winner","referee"]'::jsonb) AS pays_for,
    (
      SELECT COUNT(*)
      FROM public.water_match_participants l
      WHERE l.water_match_id = wm.id
        AND l.role = CASE WHEN wm.winner_side = 'a' THEN 'team_b' ELSE 'team_a' END
    ) AS loser_count
  FROM public.water_matches wm
  WHERE wm.status = 'completed'
    AND wm.winner_side IN ('a', 'b')
)
SELECT
  cm.club_id,
  cm.month_key,
  wmp.player_id,
  COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name) AS display_name,
  p.profile_id AS user_id,
  pr.avatar_url,
  COUNT(*) FILTER (WHERE wmp.role IN ('team_a', 'team_b'))::integer AS played,
  COUNT(*) FILTER (
    WHERE (wmp.role = 'team_a' AND cm.winner_side = 'a')
       OR (wmp.role = 'team_b' AND cm.winner_side = 'b')
  )::integer AS wins,
  COUNT(*) FILTER (
    WHERE (wmp.role = 'team_a' AND cm.winner_side = 'b')
       OR (wmp.role = 'team_b' AND cm.winner_side = 'a')
  )::integer AS losses,
  COUNT(*) FILTER (
    WHERE (
      ((wmp.role = 'team_a' AND cm.winner_side = 'a') OR (wmp.role = 'team_b' AND cm.winner_side = 'b'))
      AND cm.pays_for ? 'winner'
    ) OR (
      wmp.role = 'referee' AND cm.pays_for ? 'referee'
    )
  )::integer AS drinks_won,
  ROUND(
    COALESCE(SUM(
      CASE
        WHEN ((wmp.role = 'team_a' AND cm.winner_side = 'b') OR (wmp.role = 'team_b' AND cm.winner_side = 'a'))
             AND cm.loser_count > 0
        THEN cm.drink_count / cm.loser_count
        ELSE 0
      END
    ), 0),
    1
  ) AS drinks_treated,
  COUNT(*) FILTER (WHERE wmp.role = 'referee')::integer AS ref_matches
FROM completed_matches cm
JOIN public.water_match_participants wmp ON wmp.water_match_id = cm.match_id
JOIN public.players p ON p.id = wmp.player_id
LEFT JOIN public.profiles pr ON pr.id = p.profile_id
GROUP BY cm.club_id, cm.month_key, wmp.player_id,
         COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name),
         p.profile_id, pr.avatar_url;

GRANT SELECT ON public.v_club_water_monthly_stats TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Helper function: compute winner_side from sets JSONB
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._water_compute_winner(
  p_sets JSONB,
  p_best_of_sets INTEGER DEFAULT 1
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_set JSONB;
  v_sa INTEGER;
  v_sb INTEGER;
  v_wins_a INTEGER := 0;
  v_wins_b INTEGER := 0;
BEGIN
  IF p_sets IS NULL OR jsonb_typeof(p_sets) <> 'array' OR jsonb_array_length(p_sets) = 0 THEN
    RETURN NULL;
  END IF;

  IF COALESCE(p_best_of_sets, 1) <= 1 THEN
    v_set := p_sets->0;
    v_sa := COALESCE((v_set->>'score_a')::integer, 0);
    v_sb := COALESCE((v_set->>'score_b')::integer, 0);
    IF v_sa = v_sb THEN
      RETURN NULL;
    END IF;
    RETURN CASE WHEN v_sa > v_sb THEN 'a' ELSE 'b' END;
  END IF;

  FOR v_set IN SELECT * FROM jsonb_array_elements(p_sets)
  LOOP
    v_sa := COALESCE((v_set->>'score_a')::integer, 0);
    v_sb := COALESCE((v_set->>'score_b')::integer, 0);
    IF v_sa > v_sb THEN
      v_wins_a := v_wins_a + 1;
    ELSIF v_sb > v_sa THEN
      v_wins_b := v_wins_b + 1;
    END IF;
  END LOOP;

  IF v_wins_a = v_wins_b THEN
    RETURN NULL;
  END IF;
  RETURN CASE WHEN v_wins_a > v_wins_b THEN 'a' ELSE 'b' END;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. RPC 1: public.create_water_match
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_water_match(
  p_club_id UUID,
  p_team_a_player_ids UUID[],
  p_team_b_player_ids UUID[],
  p_referee_player_id UUID DEFAULT NULL,
  p_activity_id UUID DEFAULT NULL,
  p_parent_match_id UUID DEFAULT NULL,
  p_match_format TEXT DEFAULT 'doubles',
  p_court_label TEXT DEFAULT 'Sân 1',
  p_scoring_rules JSONB DEFAULT NULL,
  p_drink_rule JSONB DEFAULT NULL,
  p_initial_sets JSONB DEFAULT NULL,
  p_quick_finish BOOLEAN DEFAULT false,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_expected_team_size INTEGER;
  v_all_player_ids UUID[];
  v_session_id UUID := gen_random_uuid();
  v_game_number INTEGER := 1;
  v_parent RECORD;
  v_rules JSONB;
  v_drink JSONB;
  v_pays_for JSONB;
  v_drink_count INTEGER;
  v_sets JSONB;
  v_winner_side TEXT := NULL;
  v_status TEXT := 'playing';
  v_submitted_by_side TEXT := NULL;
  v_submitted_by_user UUID := NULL;
  v_confirmed_by UUID := NULL;
  v_confirmed_at TIMESTAMPTZ := NULL;
  v_best_of INTEGER := 1;
  v_match_id UUID;
  v_pid UUID;
  v_valid_count INTEGER;
  v_caller_pids UUID[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_member(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF p_match_format NOT IN ('singles', 'doubles') THEN
    RAISE EXCEPTION 'INVALID_MATCH_FORMAT';
  END IF;

  v_expected_team_size := CASE WHEN p_match_format = 'doubles' THEN 2 ELSE 1 END;

  IF COALESCE(array_length(p_team_a_player_ids, 1), 0) <> v_expected_team_size
     OR COALESCE(array_length(p_team_b_player_ids, 1), 0) <> v_expected_team_size THEN
    RAISE EXCEPTION 'INVALID_TEAM_PLAYER_COUNT';
  END IF;

  v_all_player_ids := p_team_a_player_ids || p_team_b_player_ids;
  IF p_referee_player_id IS NOT NULL THEN
    v_all_player_ids := array_append(v_all_player_ids, p_referee_player_id);
  END IF;

  -- Check all participants are unique & belong to this club
  IF (SELECT COUNT(DISTINCT x) FROM unnest(v_all_player_ids) AS x) <> array_length(v_all_player_ids, 1) THEN
    RAISE EXCEPTION 'DUPLICATE_PARTICIPANT_IN_MATCH';
  END IF;

  SELECT COUNT(*)::integer INTO v_valid_count
  FROM public.players p
  WHERE p.club_id = p_club_id
    AND p.id = ANY(v_all_player_ids);

  IF v_valid_count <> array_length(v_all_player_ids, 1) THEN
    RAISE EXCEPTION 'INVALID_CLUB_PLAYER';
  END IF;

  -- Link session if this is a "Gỡ kèo" rematch
  IF p_parent_match_id IS NOT NULL THEN
    SELECT id, club_id, session_id INTO v_parent
    FROM public.water_matches
    WHERE id = p_parent_match_id AND club_id = p_club_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
    END IF;

    v_session_id := v_parent.session_id;
    SELECT COALESCE(MAX(session_game_number), 0) + 1
    INTO v_game_number
    FROM public.water_matches
    WHERE session_id = v_session_id;
  END IF;

  v_rules := jsonb_build_object(
    'best_of_sets', COALESCE((p_scoring_rules->>'best_of_sets')::integer, 1),
    'target_score', COALESCE((p_scoring_rules->>'target_score')::integer, 11),
    'win_by_two', COALESCE((p_scoring_rules->>'win_by_two')::boolean, false)
  );
  v_best_of := COALESCE((v_rules->>'best_of_sets')::integer, 1);

  v_pays_for := COALESCE(p_drink_rule->'loser_pays_for', '["winner","referee"]'::jsonb);
  v_drink_count := COALESCE(
    NULLIF((p_drink_rule->>'drink_count')::integer, 0),
    (CASE WHEN v_pays_for ? 'winner' THEN v_expected_team_size ELSE 0 END)
    + (CASE WHEN p_referee_player_id IS NOT NULL AND v_pays_for ? 'referee' THEN 1 ELSE 0 END)
  );

  v_drink := jsonb_build_object(
    'loser_pays_for', v_pays_for,
    'item_label', COALESCE(NULLIF(TRIM(COALESCE(p_drink_rule->>'item_label', '')), ''), 'Nước tự chọn'),
    'drink_count', v_drink_count,
    'estimated_cost_vnd', COALESCE((p_drink_rule->>'estimated_cost_vnd')::numeric, 0)
  );

  v_sets := CASE
    WHEN p_initial_sets IS NOT NULL AND jsonb_typeof(p_initial_sets) = 'array' AND jsonb_array_length(p_initial_sets) > 0
      THEN p_initial_sets
    ELSE '[{"set_number": 1, "score_a": 0, "score_b": 0}]'::jsonb
  END;

  IF p_quick_finish THEN
    v_winner_side := public._water_compute_winner(v_sets, v_best_of);
    IF v_winner_side IS NULL THEN
      RAISE EXCEPTION 'TIED_SCORE_NOT_ALLOWED';
    END IF;

    IF p_referee_player_id IS NOT NULL OR public.is_club_staff(p_club_id) THEN
      v_status := 'completed';
      v_confirmed_by := v_uid;
      v_confirmed_at := now();
      v_submitted_by_side := CASE WHEN p_referee_player_id IS NOT NULL THEN 'referee' ELSE NULL END;
      v_submitted_by_user := v_uid;
    ELSE
      SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_caller_pids
      FROM public.players WHERE club_id = p_club_id AND profile_id = v_uid;

      IF p_team_a_player_ids && v_caller_pids THEN
        v_submitted_by_side := 'a';
      ELSIF p_team_b_player_ids && v_caller_pids THEN
        v_submitted_by_side := 'b';
      ELSE
        v_submitted_by_side := 'a';
      END IF;
      v_submitted_by_user := v_uid;
      v_status := 'pending_confirm';
    END IF;
  END IF;

  INSERT INTO public.water_matches (
    club_id, activity_id, session_id, parent_match_id, session_game_number,
    court_label, match_format, scoring_rules, drink_rule,
    status, sets, winner_side, submitted_by_side, submitted_by_user_id,
    confirmed_by, confirmed_at, note, created_by, played_at
  )
  VALUES (
    p_club_id,
    p_activity_id,
    v_session_id,
    p_parent_match_id,
    v_game_number,
    NULLIF(TRIM(COALESCE(p_court_label, '')), ''),
    p_match_format,
    v_rules,
    v_drink,
    v_status,
    v_sets,
    v_winner_side,
    v_submitted_by_side,
    v_submitted_by_user,
    v_confirmed_by,
    v_confirmed_at,
    NULLIF(TRIM(COALESCE(p_note, '')), ''),
    v_uid,
    now()
  )
  RETURNING id INTO v_match_id;

  FOREACH v_pid IN ARRAY p_team_a_player_ids LOOP
    INSERT INTO public.water_match_participants (water_match_id, player_id, role)
    VALUES (v_match_id, v_pid, 'team_a');
  END LOOP;

  FOREACH v_pid IN ARRAY p_team_b_player_ids LOOP
    INSERT INTO public.water_match_participants (water_match_id, player_id, role)
    VALUES (v_match_id, v_pid, 'team_b');
  END LOOP;

  IF p_referee_player_id IS NOT NULL THEN
    INSERT INTO public.water_match_participants (water_match_id, player_id, role)
    VALUES (v_match_id, p_referee_player_id, 'referee');
  END IF;

  INSERT INTO public.audit_logs (
    club_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    p_club_id,
    v_uid,
    CASE WHEN p_parent_match_id IS NOT NULL THEN 'create_water_rematch' ELSE 'create_water_match' END,
    'water_matches',
    v_match_id,
    jsonb_build_object(
      'session_id', v_session_id,
      'game_number', v_game_number,
      'match_format', p_match_format,
      'status', v_status,
      'drink_count', v_drink_count
    )
  );

  RETURN jsonb_build_object(
    'id', v_match_id,
    'club_id', p_club_id,
    'session_id', v_session_id,
    'session_game_number', v_game_number,
    'status', v_status,
    'winner_side', v_winner_side,
    'version', 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_water_match(UUID, UUID[], UUID[], UUID, UUID, UUID, TEXT, TEXT, JSONB, JSONB, JSONB, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_water_match(UUID, UUID[], UUID[], UUID, UUID, UUID, TEXT, TEXT, JSONB, JSONB, JSONB, BOOLEAN, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. RPC 2: public.update_water_match_score (Optimistic Locking)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_water_match_score(
  p_match_id UUID,
  p_sets JSONB,
  p_expected_version INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_next_version INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_match
  FROM public.water_matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_FOUND';
  END IF;

  IF NOT public.is_club_member(v_match.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF v_match.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'WATER_MATCH_ALREADY_FINALIZED';
  END IF;

  IF p_expected_version IS NOT NULL AND v_match.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT:%', v_match.version;
  END IF;

  IF p_sets IS NULL OR jsonb_typeof(p_sets) <> 'array' OR jsonb_array_length(p_sets) = 0 THEN
    RAISE EXCEPTION 'INVALID_SETS_PAYLOAD';
  END IF;

  UPDATE public.water_matches
  SET sets = p_sets,
      status = CASE WHEN status = 'open' THEN 'playing' ELSE status END,
      version = version + 1,
      updated_at = now()
  WHERE id = p_match_id
  RETURNING version INTO v_next_version;

  RETURN jsonb_build_object(
    'id', p_match_id,
    'sets', p_sets,
    'version', v_next_version,
    'status', v_match.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_water_match_score(UUID, JSONB, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_water_match_score(UUID, JSONB, INTEGER) TO authenticated;

-- ---------------------------------------------------------------------------
-- 9. RPC 3: public.submit_or_confirm_water_match
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_or_confirm_water_match(
  p_match_id UUID,
  p_action TEXT, -- 'submit' | 'confirm' | 'cancel'
  p_sets JSONB DEFAULT NULL,
  p_expected_version INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_sets JSONB;
  v_best_of INTEGER;
  v_winner_side TEXT;
  v_has_referee BOOLEAN;
  v_caller_pids UUID[];
  v_in_a BOOLEAN := false;
  v_in_b BOOLEAN := false;
  v_is_ref_user BOOLEAN := false;
  v_next_status TEXT;
  v_sub_side TEXT := NULL;
  v_next_version INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_action NOT IN ('submit', 'confirm', 'cancel') THEN
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  SELECT * INTO v_match
  FROM public.water_matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_FOUND';
  END IF;

  IF NOT public.is_club_member(v_match.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF p_expected_version IS NOT NULL AND v_match.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT:%', v_match.version;
  END IF;

  IF p_action = 'cancel' THEN
    IF v_match.status = 'completed' AND NOT public.is_club_staff(v_match.club_id) THEN
      RAISE EXCEPTION 'FORBIDDEN_CANCEL_COMPLETED';
    END IF;
    UPDATE public.water_matches
    SET status = 'cancelled',
        version = version + 1,
        updated_at = now()
    WHERE id = p_match_id
    RETURNING version INTO v_next_version;

    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (v_match.club_id, v_uid, 'cancel_water_match', 'water_matches', p_match_id, '{}'::jsonb);

    RETURN jsonb_build_object('id', p_match_id, 'status', 'cancelled', 'version', v_next_version);
  END IF;

  v_sets := COALESCE(p_sets, v_match.sets);
  v_best_of := COALESCE((v_match.scoring_rules->>'best_of_sets')::integer, 1);
  v_winner_side := public._water_compute_winner(v_sets, v_best_of);

  IF v_winner_side IS NULL THEN
    RAISE EXCEPTION 'TIED_SCORE_NOT_ALLOWED';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.water_match_participants
    WHERE water_match_id = p_match_id AND role = 'referee'
  ) INTO v_has_referee;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_caller_pids
  FROM public.players WHERE club_id = v_match.club_id AND profile_id = v_uid;

  SELECT EXISTS (
    SELECT 1 FROM public.water_match_participants
    WHERE water_match_id = p_match_id AND role = 'team_a' AND player_id = ANY(v_caller_pids)
  ) INTO v_in_a;

  SELECT EXISTS (
    SELECT 1 FROM public.water_match_participants
    WHERE water_match_id = p_match_id AND role = 'team_b' AND player_id = ANY(v_caller_pids)
  ) INTO v_in_b;

  SELECT EXISTS (
    SELECT 1 FROM public.water_match_participants
    WHERE water_match_id = p_match_id AND role = 'referee' AND player_id = ANY(v_caller_pids)
  ) INTO v_is_ref_user;

  IF p_action = 'submit' THEN
    IF v_has_referee OR v_is_ref_user OR public.is_club_staff(v_match.club_id) THEN
      v_next_status := 'completed';
      v_sub_side := CASE WHEN v_has_referee THEN 'referee' WHEN v_in_a THEN 'a' WHEN v_in_b THEN 'b' ELSE NULL END;

      UPDATE public.water_matches
      SET sets = v_sets,
          winner_side = v_winner_side,
          status = v_next_status,
          submitted_by_side = v_sub_side,
          submitted_by_user_id = v_uid,
          confirmed_by = v_uid,
          confirmed_at = now(),
          played_at = now(),
          version = version + 1,
          updated_at = now()
      WHERE id = p_match_id
      RETURNING version INTO v_next_version;
    ELSE
      v_next_status := 'pending_confirm';
      v_sub_side := CASE WHEN v_in_b THEN 'b' ELSE 'a' END;

      UPDATE public.water_matches
      SET sets = v_sets,
          winner_side = v_winner_side,
          status = v_next_status,
          submitted_by_side = v_sub_side,
          submitted_by_user_id = v_uid,
          played_at = now(),
          version = version + 1,
          updated_at = now()
      WHERE id = p_match_id
      RETURNING version INTO v_next_version;
    END IF;
  ELSE
    -- p_action = 'confirm'
    IF v_match.status <> 'pending_confirm' AND v_match.status <> 'playing' THEN
      RAISE EXCEPTION 'INVALID_CONFIRM_STATUS:%', v_match.status;
    END IF;

    v_next_status := 'completed';
    UPDATE public.water_matches
    SET sets = v_sets,
        winner_side = v_winner_side,
        status = 'completed',
        confirmed_by = v_uid,
        confirmed_at = now(),
        version = version + 1,
        updated_at = now()
    WHERE id = p_match_id
    RETURNING version INTO v_next_version;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_match.club_id,
    v_uid,
    CASE WHEN v_next_status = 'completed' THEN 'complete_water_match' ELSE 'submit_water_match_score' END,
    'water_matches',
    p_match_id,
    jsonb_build_object(
      'winner_side', v_winner_side,
      'sets', v_sets,
      'status', v_next_status
    )
  );

  RETURN jsonb_build_object(
    'id', p_match_id,
    'status', v_next_status,
    'winner_side', v_winner_side,
    'sets', v_sets,
    'version', v_next_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_or_confirm_water_match(UUID, TEXT, JSONB, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_or_confirm_water_match(UUID, TEXT, JSONB, INTEGER) TO authenticated;

-- ---------------------------------------------------------------------------
-- 10. RPC 4: public.toggle_water_recipient_received
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.toggle_water_recipient_received(
  p_match_id UUID,
  p_participant_id UUID DEFAULT NULL,
  p_player_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_part RECORD;
  v_winner_role TEXT;
  v_pays_for JSONB;
  v_new_received TIMESTAMPTZ;
  v_total_eligible INTEGER;
  v_received_count INTEGER;
  v_next_treat_status TEXT;
  v_received_pids UUID[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_match
  FROM public.water_matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_FOUND';
  END IF;

  IF NOT public.is_club_member(v_match.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF v_match.status <> 'completed' OR v_match.winner_side IS NULL THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_COMPLETED';
  END IF;

  SELECT * INTO v_part
  FROM public.water_match_participants
  WHERE water_match_id = p_match_id
    AND (
      (p_participant_id IS NOT NULL AND id = p_participant_id)
      OR (p_player_id IS NOT NULL AND player_id = p_player_id)
    )
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARTICIPANT_NOT_FOUND';
  END IF;

  v_new_received := CASE WHEN v_part.treat_received_at IS NULL THEN now() ELSE NULL END;

  UPDATE public.water_match_participants
  SET treat_received_at = v_new_received,
      treat_received_by = CASE WHEN v_new_received IS NOT NULL THEN v_uid ELSE NULL END
  WHERE id = v_part.id;

  v_winner_role := CASE WHEN v_match.winner_side = 'a' THEN 'team_a' ELSE 'team_b' END;
  v_pays_for := COALESCE(v_match.drink_rule->'loser_pays_for', '["winner","referee"]'::jsonb);

  SELECT
    COUNT(*) FILTER (
      WHERE (role = v_winner_role AND v_pays_for ? 'winner')
         OR (role = 'referee' AND v_pays_for ? 'referee')
    )::integer,
    COUNT(*) FILTER (
      WHERE ((role = v_winner_role AND v_pays_for ? 'winner')
          OR (role = 'referee' AND v_pays_for ? 'referee'))
        AND treat_received_at IS NOT NULL
    )::integer,
    COALESCE(array_agg(player_id) FILTER (WHERE treat_received_at IS NOT NULL), '{}'::uuid[])
  INTO v_total_eligible, v_received_count, v_received_pids
  FROM public.water_match_participants
  WHERE water_match_id = p_match_id;

  v_next_treat_status := CASE
    WHEN v_total_eligible > 0 AND v_received_count >= v_total_eligible THEN 'settled'
    ELSE 'pending'
  END;

  UPDATE public.water_matches
  SET treat_status = v_next_treat_status,
      treat_settled_at = CASE WHEN v_next_treat_status = 'settled' THEN COALESCE(treat_settled_at, now()) ELSE NULL END,
      treat_settled_by = CASE WHEN v_next_treat_status = 'settled' THEN COALESCE(treat_settled_by, v_uid) ELSE NULL END,
      note = CASE
        WHEN v_next_treat_status = 'settled' AND NULLIF(TRIM(COALESCE(note, '')), '') IS NULL
        THEN '🥤 Cả nhóm đã tick nhận đủ nước tại sân!'
        ELSE note
      END,
      version = version + 1,
      updated_at = now()
  WHERE id = p_match_id;

  RETURN jsonb_build_object(
    'match_id', p_match_id,
    'participant_id', v_part.id,
    'player_id', v_part.player_id,
    'received', v_new_received IS NOT NULL,
    'treat_status', v_next_treat_status,
    'received_player_ids', v_received_pids
  );
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_water_recipient_received(UUID, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_water_recipient_received(UUID, UUID, UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 11. RPC 5: public.settle_water_match_treat
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.settle_water_match_treat(
  p_match_id UUID,
  p_treat_status TEXT DEFAULT 'settled',
  p_note TEXT DEFAULT NULL,
  p_proof_path TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_winner_role TEXT;
  v_pays_for JSONB;
  v_next_version INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_treat_status NOT IN ('settled', 'waived') THEN
    RAISE EXCEPTION 'INVALID_TREAT_STATUS';
  END IF;

  SELECT * INTO v_match
  FROM public.water_matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_FOUND';
  END IF;

  IF NOT public.is_club_member(v_match.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF v_match.status <> 'completed' OR v_match.winner_side IS NULL THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_COMPLETED';
  END IF;

  v_winner_role := CASE WHEN v_match.winner_side = 'a' THEN 'team_a' ELSE 'team_b' END;
  v_pays_for := COALESCE(v_match.drink_rule->'loser_pays_for', '["winner","referee"]'::jsonb);

  IF p_treat_status = 'settled' THEN
    UPDATE public.water_match_participants
    SET treat_received_at = COALESCE(treat_received_at, now()),
        treat_received_by = COALESCE(treat_received_by, v_uid)
    WHERE water_match_id = p_match_id
      AND (
        (role = v_winner_role AND v_pays_for ? 'winner')
        OR (role = 'referee' AND v_pays_for ? 'referee')
      );
  END IF;

  UPDATE public.water_matches
  SET treat_status = p_treat_status,
      treat_settled_at = now(),
      treat_settled_by = v_uid,
      treat_proof_path = COALESCE(NULLIF(TRIM(COALESCE(p_proof_path, '')), ''), treat_proof_path),
      note = COALESCE(NULLIF(TRIM(COALESCE(p_note, '')), ''), note),
      version = version + 1,
      updated_at = now()
  WHERE id = p_match_id
  RETURNING version INTO v_next_version;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_match.club_id,
    v_uid,
    'settle_water_match_treat',
    'water_matches',
    p_match_id,
    jsonb_build_object(
      'treat_status', p_treat_status,
      'note', NULLIF(TRIM(COALESCE(p_note, '')), ''),
      'has_proof', p_proof_path IS NOT NULL
    )
  );

  RETURN jsonb_build_object(
    'id', p_match_id,
    'treat_status', p_treat_status,
    'version', v_next_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_water_match_treat(UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settle_water_match_treat(UUID, TEXT, TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 12. RPC 6: public.get_water_h2h_and_player_stats (Isolated from Tournaments)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_water_h2h_and_player_stats(
  p_target_user_id UUID DEFAULT NULL,
  p_target_player_id UUID DEFAULT NULL,
  p_club_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_my_pids UUID[];
  v_target_pids UUID[];
  v_target_name TEXT := 'VĐV';
  v_target_avatar TEXT := NULL;
  v_played INTEGER := 0;
  v_wins INTEGER := 0;
  v_losses INTEGER := 0;
  v_drinks_won INTEGER := 0;
  v_drinks_treated NUMERIC := 0;
  v_ref_matches INTEGER := 0;
  v_h2h_matches INTEGER := 0;
  v_my_wins INTEGER := 0;
  v_target_wins INTEGER := 0;
  v_coop_matches INTEGER := 0;
  v_coop_wins INTEGER := 0;
  v_recent_matches JSONB := '[]'::jsonb;
  v_recent_h2h JSONB := '[]'::jsonb;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_my_pids
  FROM public.players
  WHERE profile_id = v_me
    AND (p_club_id IS NULL OR club_id = p_club_id);

  IF p_target_player_id IS NOT NULL THEN
    SELECT p.profile_id, COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.name), ''), p.name), pr.avatar_url
    INTO p_target_user_id, v_target_name, v_target_avatar
    FROM public.players p
    LEFT JOIN public.profiles pr ON pr.id = p.profile_id
    WHERE p.id = p_target_player_id;

    IF p_target_user_id IS NOT NULL THEN
      SELECT COALESCE(array_agg(id), ARRAY[p_target_player_id]) INTO v_target_pids
      FROM public.players
      WHERE profile_id = p_target_user_id
        AND (p_club_id IS NULL OR club_id = p_club_id);
    ELSE
      v_target_pids := ARRAY[p_target_player_id];
    END IF;
  ELSIF p_target_user_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(name), ''), 'VĐV'), avatar_url
    INTO v_target_name, v_target_avatar
    FROM public.profiles
    WHERE id = p_target_user_id;

    SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_target_pids
    FROM public.players
    WHERE profile_id = p_target_user_id
      AND (p_club_id IS NULL OR club_id = p_club_id);
  END IF;

  IF COALESCE(array_length(v_target_pids, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'target_name', v_target_name,
      'target_avatar', v_target_avatar,
      'stats', jsonb_build_object(
        'played', 0, 'wins', 0, 'losses', 0, 'win_rate', 0,
        'drinks_won', 0, 'drinks_treated', 0, 'ref_matches', 0
      ),
      'h2h', jsonb_build_object(
        'h2h_matches', 0, 'my_wins', 0, 'target_wins', 0,
        'coop_matches', 0, 'coop_wins', 0, 'recent_h2h', '[]'::jsonb
      ),
      'recent_matches', '[]'::jsonb
    );
  END IF;

  -- Target player overall Water stats
  WITH target_completed AS (
    SELECT
      wm.id AS match_id,
      wm.club_id,
      wm.court_label,
      wm.winner_side,
      wm.sets,
      wm.drink_rule,
      wm.treat_status,
      wm.played_at,
      wmp.role AS target_role,
      COALESCE((wm.drink_rule->>'drink_count')::numeric, 0) AS drink_count,
      COALESCE(wm.drink_rule->'loser_pays_for', '["winner","referee"]'::jsonb) AS pays_for,
      (
        SELECT COUNT(*)
        FROM public.water_match_participants l
        WHERE l.water_match_id = wm.id
          AND l.role = CASE WHEN wm.winner_side = 'a' THEN 'team_b' ELSE 'team_a' END
      ) AS loser_count
    FROM public.water_matches wm
    JOIN public.water_match_participants wmp ON wmp.water_match_id = wm.id
    WHERE wm.status = 'completed'
      AND wm.winner_side IN ('a', 'b')
      AND wmp.player_id = ANY(v_target_pids)
      AND (p_club_id IS NULL OR wm.club_id = p_club_id)
      AND public.is_club_member(wm.club_id)
  )
  SELECT
    COUNT(*) FILTER (WHERE target_role IN ('team_a', 'team_b'))::integer,
    COUNT(*) FILTER (
      WHERE (target_role = 'team_a' AND winner_side = 'a')
         OR (target_role = 'team_b' AND winner_side = 'b')
    )::integer,
    COUNT(*) FILTER (
      WHERE (target_role = 'team_a' AND winner_side = 'b')
         OR (target_role = 'team_b' AND winner_side = 'a')
    )::integer,
    COUNT(*) FILTER (
      WHERE (((target_role = 'team_a' AND winner_side = 'a') OR (target_role = 'team_b' AND winner_side = 'b')) AND pays_for ? 'winner')
         OR (target_role = 'referee' AND pays_for ? 'referee')
    )::integer,
    ROUND(COALESCE(SUM(
      CASE
        WHEN ((target_role = 'team_a' AND winner_side = 'b') OR (target_role = 'team_b' AND winner_side = 'a'))
             AND loser_count > 0
        THEN drink_count / loser_count
        ELSE 0
      END
    ), 0), 1),
    COUNT(*) FILTER (WHERE target_role = 'referee')::integer
  INTO v_played, v_wins, v_losses, v_drinks_won, v_drinks_treated, v_ref_matches
  FROM target_completed;

  -- Recent 5 matches for target player
  WITH target_recent AS (
    SELECT
      wm.id AS match_id,
      wm.court_label,
      wm.winner_side,
      wm.sets,
      wm.drink_rule->>'item_label' AS drink_label,
      wm.treat_status,
      wm.played_at,
      wmp.role AS target_role,
      (
        SELECT string_agg(COALESCE(NULLIF(TRIM(pr.display_name), ''), p.name), ' – ' ORDER BY w2.created_at)
        FROM public.water_match_participants w2
        JOIN public.players p ON p.id = w2.player_id
        LEFT JOIN public.profiles pr ON pr.id = p.profile_id
        WHERE w2.water_match_id = wm.id AND w2.role = 'team_a'
      ) AS team_a_names,
      (
        SELECT string_agg(COALESCE(NULLIF(TRIM(pr.display_name), ''), p.name), ' – ' ORDER BY w2.created_at)
        FROM public.water_match_participants w2
        JOIN public.players p ON p.id = w2.player_id
        LEFT JOIN public.profiles pr ON pr.id = p.profile_id
        WHERE w2.water_match_id = wm.id AND w2.role = 'team_b'
      ) AS team_b_names
    FROM public.water_matches wm
    JOIN public.water_match_participants wmp ON wmp.water_match_id = wm.id
    WHERE wm.status = 'completed'
      AND wm.winner_side IN ('a', 'b')
      AND wmp.player_id = ANY(v_target_pids)
      AND (p_club_id IS NULL OR wm.club_id = p_club_id)
      AND public.is_club_member(wm.club_id)
    ORDER BY wm.played_at DESC
    LIMIT 5
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'match_id', r.match_id,
    'court_label', COALESCE(r.court_label, 'Sân CLB'),
    'team_a_names', COALESCE(r.team_a_names, 'Đội A'),
    'team_b_names', COALESCE(r.team_b_names, 'Đội B'),
    'sets', r.sets,
    'winner_side', r.winner_side,
    'drink_label', COALESCE(r.drink_label, 'Nước tự chọn'),
    'treat_status', r.treat_status,
    'played_at', r.played_at,
    'target_role', CASE
      WHEN r.target_role = 'referee' THEN 'referee'
      WHEN (r.target_role = 'team_a' AND r.winner_side = 'a')
        OR (r.target_role = 'team_b' AND r.winner_side = 'b') THEN 'win'
      ELSE 'loss'
    END
  )), '[]'::jsonb)
  INTO v_recent_matches
  FROM target_recent r;

  -- H2H & Co-op stats vs current user (only when comparing two distinct players)
  IF COALESCE(array_length(v_my_pids, 1), 0) > 0 AND NOT (v_my_pids && v_target_pids) THEN
    WITH shared AS (
      SELECT
        wm.id AS match_id,
        wm.court_label,
        wm.played_at,
        wm.winner_side,
        wm.sets,
        wm.drink_rule->>'item_label' AS drink_label,
        me_p.role AS my_role,
        tg_p.role AS target_role
      FROM public.water_matches wm
      JOIN public.water_match_participants me_p
        ON me_p.water_match_id = wm.id AND me_p.player_id = ANY(v_my_pids) AND me_p.role IN ('team_a', 'team_b')
      JOIN public.water_match_participants tg_p
        ON tg_p.water_match_id = wm.id AND tg_p.player_id = ANY(v_target_pids) AND tg_p.role IN ('team_a', 'team_b')
      WHERE wm.status = 'completed'
        AND wm.winner_side IN ('a', 'b')
        AND (p_club_id IS NULL OR wm.club_id = p_club_id)
        AND public.is_club_member(wm.club_id)
    )
    SELECT
      COUNT(*) FILTER (WHERE my_role <> target_role)::integer,
      COUNT(*) FILTER (WHERE my_role <> target_role AND ((my_role = 'team_a' AND winner_side = 'a') OR (my_role = 'team_b' AND winner_side = 'b')))::integer,
      COUNT(*) FILTER (WHERE my_role <> target_role AND ((target_role = 'team_a' AND winner_side = 'a') OR (target_role = 'team_b' AND winner_side = 'b')))::integer,
      COUNT(*) FILTER (WHERE my_role = target_role)::integer,
      COUNT(*) FILTER (WHERE my_role = target_role AND ((my_role = 'team_a' AND winner_side = 'a') OR (my_role = 'team_b' AND winner_side = 'b')))::integer
    INTO v_h2h_matches, v_my_wins, v_target_wins, v_coop_matches, v_coop_wins
    FROM shared;

    WITH recent_opp AS (
      SELECT
        wm.id AS match_id,
        wm.court_label,
        wm.played_at,
        wm.sets,
        wm.drink_rule->>'item_label' AS drink_label,
        ((me_p.role = 'team_a' AND wm.winner_side = 'a') OR (me_p.role = 'team_b' AND wm.winner_side = 'b')) AS i_won
      FROM public.water_matches wm
      JOIN public.water_match_participants me_p
        ON me_p.water_match_id = wm.id AND me_p.player_id = ANY(v_my_pids) AND me_p.role IN ('team_a', 'team_b')
      JOIN public.water_match_participants tg_p
        ON tg_p.water_match_id = wm.id AND tg_p.player_id = ANY(v_target_pids) AND tg_p.role IN ('team_a', 'team_b')
      WHERE wm.status = 'completed'
        AND wm.winner_side IN ('a', 'b')
        AND me_p.role <> tg_p.role
        AND (p_club_id IS NULL OR wm.club_id = p_club_id)
        AND public.is_club_member(wm.club_id)
      ORDER BY wm.played_at DESC
      LIMIT 5
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'match_id', ro.match_id,
      'court_label', COALESCE(ro.court_label, 'Sân CLB'),
      'drink_label', COALESCE(ro.drink_label, 'Nước tự chọn'),
      'sets', ro.sets,
      'played_at', ro.played_at,
      'i_won', ro.i_won
    )), '[]'::jsonb)
    INTO v_recent_h2h
    FROM recent_opp ro;
  END IF;

  RETURN jsonb_build_object(
    'target_name', v_target_name,
    'target_avatar', v_target_avatar,
    'stats', jsonb_build_object(
      'played', v_played,
      'wins', v_wins,
      'losses', v_losses,
      'win_rate', CASE WHEN v_played > 0 THEN ROUND((v_wins::numeric / v_played::numeric) * 100)::integer ELSE 0 END,
      'drinks_won', v_drinks_won,
      'drinks_treated', v_drinks_treated,
      'ref_matches', v_ref_matches
    ),
    'h2h', jsonb_build_object(
      'h2h_matches', v_h2h_matches,
      'my_wins', v_my_wins,
      'target_wins', v_target_wins,
      'coop_matches', v_coop_matches,
      'coop_wins', v_coop_wins,
      'recent_h2h', v_recent_h2h
    ),
    'recent_matches', v_recent_matches
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_water_h2h_and_player_stats(UUID, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_water_h2h_and_player_stats(UUID, UUID, UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 13. RPC 7: public.create_water_guest_player (Quick Ghost Player for Members)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_water_guest_player(
  p_club_id UUID,
  p_name TEXT,
  p_gender TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_name TEXT := NULLIF(TRIM(COALESCE(p_name, '')), '');
  v_clean_gender public.gender_type := NULL;
  v_existing RECORD;
  v_new_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_member(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF v_clean_name IS NULL OR char_length(v_clean_name) < 1 THEN
    RAISE EXCEPTION 'GUEST_NAME_REQUIRED';
  END IF;

  IF LOWER(TRIM(COALESCE(p_gender, ''))) IN ('male', 'female') THEN
    v_clean_gender := LOWER(TRIM(p_gender))::public.gender_type;
  END IF;

  SELECT id, name, gender::text AS gender
  INTO v_existing
  FROM public.players
  WHERE club_id = p_club_id
    AND LOWER(TRIM(name)) = LOWER(v_clean_name)
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'id', v_existing.id,
      'name', v_existing.name,
      'gender', v_existing.gender,
      'existing', true
    );
  END IF;

  INSERT INTO public.players (club_id, profile_id, name, gender, skill_tier)
  VALUES (p_club_id, NULL, v_clean_name, v_clean_gender, 'intermediate')
  RETURNING id INTO v_new_id;

  RETURN jsonb_build_object(
    'id', v_new_id,
    'name', v_clean_name,
    'gender', v_clean_gender::text,
    'existing', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_water_guest_player(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_water_guest_player(UUID, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
