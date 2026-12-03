-- Migration 092: Tournament Player Self-Claim (Zalo Ghost Roster -> BTC Approve -> Auto Schedule & Career Sync)
-- 100% additive migration.

-- 1. Table: public.tournament_player_claims
CREATE TABLE IF NOT EXISTS public.tournament_player_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  target_roster_id UUID REFERENCES public.team_roster(id) ON DELETE CASCADE,
  target_player_id UUID REFERENCES public.players(id) ON DELETE CASCADE,
  target_player_name TEXT NOT NULL,
  claimant_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  reject_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_player_claims_unique_roster_pending
  ON public.tournament_player_claims (tournament_id, target_roster_id)
  WHERE status = 'pending' AND target_roster_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_player_claims_unique_player_pending
  ON public.tournament_player_claims (tournament_id, target_player_id)
  WHERE status = 'pending' AND target_player_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_player_claims_unique_user_cat_pending
  ON public.tournament_player_claims (tournament_id, category_id, claimant_user_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_tournament_player_claims_tournament_status
  ON public.tournament_player_claims (tournament_id, status, created_at DESC);

ALTER TABLE public.tournament_player_claims ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tournament_player_claims_select ON public.tournament_player_claims;
CREATE POLICY tournament_player_claims_select ON public.tournament_player_claims
  FOR SELECT TO authenticated
  USING (
    claimant_user_id = auth.uid()
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

-- 2. Helper RPC: get_tournament_claim_candidates (for /live/[slug] self-claim list)
CREATE OR REPLACE FUNCTION public.get_tournament_claim_candidates(
  p_tournament_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_rows JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(row_to_json(q) ORDER BY q.category_name, q.team_name, q.player_name), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      tr.id AS roster_id,
      tr.player_id,
      tr.player_name,
      t.id AS team_id,
      t.name AS team_name,
      c.id AS category_id,
      c.name AS category_name,
      (COALESCE(tr.profile_id, p.profile_id) IS NOT NULL) AS is_linked,
      (v_uid IS NOT NULL AND COALESCE(tr.profile_id, p.profile_id) = v_uid) AS is_mine,
      (
        SELECT cl.id
        FROM public.tournament_player_claims cl
        WHERE cl.tournament_id = p_tournament_id
          AND cl.status = 'pending'
          AND cl.claimant_user_id = v_uid
          AND (cl.target_roster_id = tr.id OR (tr.player_id IS NOT NULL AND cl.target_player_id = tr.player_id))
        LIMIT 1
      ) AS my_pending_claim_id,
      EXISTS (
        SELECT 1
        FROM public.tournament_player_claims cl
        WHERE cl.tournament_id = p_tournament_id
          AND cl.status = 'pending'
          AND (v_uid IS NULL OR cl.claimant_user_id <> v_uid)
          AND (cl.target_roster_id = tr.id OR (tr.player_id IS NOT NULL AND cl.target_player_id = tr.player_id))
      ) AS has_other_pending_claim
    FROM public.team_roster tr
    JOIN public.teams t ON t.id = tr.team_id
    JOIN public.categories c ON c.id = t.category_id
    LEFT JOIN public.players p ON p.id = tr.player_id
    WHERE t.tournament_id = p_tournament_id
      AND tr.is_active = true
      AND COALESCE(t.withdrawn, false) = false
  ) q;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.get_tournament_claim_candidates(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_tournament_claim_candidates(UUID) TO authenticated, anon;

-- 3. RPC: request_tournament_player_claim
CREATE OR REPLACE FUNCTION public.request_tournament_player_claim(
  p_tournament_id UUID,
  p_team_id UUID,
  p_target_roster_id UUID DEFAULT NULL,
  p_target_player_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_team RECORD;
  v_roster RECORD;
  v_player RECORD;
  v_target_name TEXT;
  v_claim_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, tournament_id, category_id, name
  INTO v_team
  FROM public.teams
  WHERE id = p_team_id AND tournament_id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TEAM_NOT_FOUND';
  END IF;

  IF p_target_roster_id IS NOT NULL THEN
    SELECT tr.*, p.profile_id AS player_profile_id
    INTO v_roster
    FROM public.team_roster tr
    LEFT JOIN public.players p ON p.id = tr.player_id
    WHERE tr.id = p_target_roster_id AND tr.team_id = p_team_id AND tr.is_active = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ROSTER_NOT_FOUND';
    END IF;

    IF COALESCE(v_roster.profile_id, v_roster.player_profile_id) IS NOT NULL THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_CLAIMED';
    END IF;

    v_target_name := v_roster.player_name;
  ELSIF p_target_player_id IS NOT NULL THEN
    SELECT * INTO v_player FROM public.players WHERE id = p_target_player_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PLAYER_NOT_FOUND';
    END IF;
    IF v_player.profile_id IS NOT NULL THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_CLAIMED';
    END IF;
    v_target_name := v_player.name;
  ELSE
    RAISE EXCEPTION 'TARGET_REQUIRED';
  END IF;

  INSERT INTO public.tournament_player_claims (
    tournament_id,
    category_id,
    team_id,
    target_roster_id,
    target_player_id,
    target_player_name,
    claimant_user_id,
    status
  )
  VALUES (
    p_tournament_id,
    v_team.category_id,
    p_team_id,
    p_target_roster_id,
    COALESCE(p_target_player_id, v_roster.player_id),
    v_target_name,
    v_uid,
    'pending'
  )
  RETURNING id INTO v_claim_id;

  RETURN jsonb_build_object(
    'claim_id', v_claim_id,
    'status', 'pending',
    'target_player_name', v_target_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_tournament_player_claim(UUID, UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_tournament_player_claim(UUID, UUID, UUID, UUID) TO authenticated;

-- 4. RPC: review_tournament_player_claim
CREATE OR REPLACE FUNCTION public.review_tournament_player_claim(
  p_claim_id UUID,
  p_decision TEXT,
  p_reject_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_claim RECORD;
  v_tour RECORD;
  v_linked_player_id UUID;
  v_claimant_name TEXT;
BEGIN
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_DECISION';
  END IF;

  SELECT * INTO v_claim
  FROM public.tournament_player_claims
  WHERE id = p_claim_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLAIM_NOT_FOUND';
  END IF;

  IF v_uid IS NULL OR NOT public.is_tournament_organizer(v_claim.tournament_id, ARRAY['director', 'coordinator']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  IF v_claim.status <> 'pending' THEN
    RAISE EXCEPTION 'CLAIM_ALREADY_REVIEWED';
  END IF;

  SELECT id, club_id INTO v_tour FROM public.tournaments WHERE id = v_claim.tournament_id;

  IF p_decision = 'approved' THEN
    v_linked_player_id := v_claim.target_player_id;

    -- Link or create players row so v_player_career_stats automatically syncs all confirmed matches
    IF v_linked_player_id IS NOT NULL THEN
      UPDATE public.players
      SET profile_id = COALESCE(profile_id, v_claim.claimant_user_id),
          updated_at = now()
      WHERE id = v_linked_player_id
        AND (profile_id IS NULL OR profile_id = v_claim.claimant_user_id);
    ELSIF v_tour.club_id IS NOT NULL THEN
      SELECT id INTO v_linked_player_id
      FROM public.players
      WHERE club_id = v_tour.club_id AND profile_id = v_claim.claimant_user_id
      LIMIT 1;

      IF v_linked_player_id IS NULL THEN
        SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), v_claim.target_player_name)
        INTO v_claimant_name
        FROM public.profiles
        WHERE id = v_claim.claimant_user_id;

        INSERT INTO public.players (club_id, profile_id, name)
        VALUES (v_tour.club_id, v_claim.claimant_user_id, COALESCE(v_claimant_name, v_claim.target_player_name))
        RETURNING id INTO v_linked_player_id;
      END IF;
    END IF;

    -- Link team_roster rows for this tournament/team
    IF v_claim.target_roster_id IS NOT NULL THEN
      UPDATE public.team_roster
      SET profile_id = v_claim.claimant_user_id,
          player_id = COALESCE(player_id, v_linked_player_id)
      WHERE id = v_claim.target_roster_id;
    END IF;

    IF v_claim.target_player_id IS NOT NULL THEN
      UPDATE public.team_roster tr
      SET profile_id = COALESCE(tr.profile_id, v_claim.claimant_user_id)
      FROM public.teams t
      WHERE tr.team_id = t.id
        AND t.tournament_id = v_claim.tournament_id
        AND tr.player_id = v_claim.target_player_id;
    END IF;

    UPDATE public.tournament_player_claims
    SET status = 'approved',
        reviewed_by = v_uid,
        reviewed_at = now(),
        updated_at = now()
    WHERE id = p_claim_id;

    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_tour.club_id,
      v_claim.tournament_id,
      v_uid,
      'tournament_player_claim_approved',
      'tournament',
      v_claim.tournament_id,
      jsonb_build_object(
        'claim_id', p_claim_id,
        'team_id', v_claim.team_id,
        'target_player_name', v_claim.target_player_name,
        'claimant_user_id', v_claim.claimant_user_id,
        'linked_player_id', v_linked_player_id
      )
    );
  ELSE
    UPDATE public.tournament_player_claims
    SET status = 'rejected',
        reject_reason = NULLIF(TRIM(p_reject_reason), ''),
        reviewed_by = v_uid,
        reviewed_at = now(),
        updated_at = now()
    WHERE id = p_claim_id;

    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_tour.club_id,
      v_claim.tournament_id,
      v_uid,
      'tournament_player_claim_rejected',
      'tournament',
      v_claim.tournament_id,
      jsonb_build_object(
        'claim_id', p_claim_id,
        'target_player_name', v_claim.target_player_name,
        'claimant_user_id', v_claim.claimant_user_id,
        'reject_reason', NULLIF(TRIM(p_reject_reason), '')
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'claim_id', p_claim_id,
    'status', p_decision,
    'linked_player_id', v_linked_player_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_tournament_player_claim(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_tournament_player_claim(UUID, TEXT, TEXT) TO authenticated;

-- 5. RPC: cancel_tournament_player_claim
CREATE OR REPLACE FUNCTION public.cancel_tournament_player_claim(
  p_claim_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_claim RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_claim
  FROM public.tournament_player_claims
  WHERE id = p_claim_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLAIM_NOT_FOUND';
  END IF;

  IF v_claim.claimant_user_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_claim.status <> 'pending' THEN
    RAISE EXCEPTION 'CLAIM_ALREADY_REVIEWED';
  END IF;

  UPDATE public.tournament_player_claims
  SET status = 'cancelled',
      updated_at = now()
  WHERE id = p_claim_id;

  RETURN jsonb_build_object('claim_id', p_claim_id, 'status', 'cancelled');
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_tournament_player_claim(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_tournament_player_claim(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
