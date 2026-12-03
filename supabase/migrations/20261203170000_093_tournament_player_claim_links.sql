-- Migration 093: Per-Player Claim Links (Ghost Player -> Register/Login -> Auto Sync)
-- 100% additive migration.

CREATE TABLE IF NOT EXISTS public.tournament_player_claim_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE CASCADE,
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  roster_id UUID REFERENCES public.team_roster(id) ON DELETE CASCADE,
  player_id UUID REFERENCES public.players(id) ON DELETE CASCADE,
  player_name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'claimed', 'revoked', 'expired')),
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  claimed_by UUID REFERENCES public.profiles(id),
  claimed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '14 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_player_claim_links_unique_roster_active
  ON public.tournament_player_claim_links (tournament_id, roster_id)
  WHERE status = 'active' AND roster_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_player_claim_links_unique_player_active
  ON public.tournament_player_claim_links (tournament_id, player_id)
  WHERE status = 'active' AND player_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tournament_player_claim_links_tournament
  ON public.tournament_player_claim_links (tournament_id, status, created_at DESC);

ALTER TABLE public.tournament_player_claim_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tournament_player_claim_links_select ON public.tournament_player_claim_links;
CREATE POLICY tournament_player_claim_links_select ON public.tournament_player_claim_links
  FOR SELECT TO authenticated
  USING (
    public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

-- 1. RPC: create_tournament_player_claim_link
CREATE OR REPLACE FUNCTION public.create_tournament_player_claim_link(
  p_tournament_id UUID,
  p_team_id UUID,
  p_roster_id UUID DEFAULT NULL,
  p_player_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tour RECORD;
  v_team RECORD;
  v_roster RECORD;
  v_player RECORD;
  v_player_name TEXT;
  v_eff_player_id UUID;
  v_existing RECORD;
  v_token TEXT;
  v_link_id UUID;
  v_expires TIMESTAMPTZ := now() + interval '14 days';
BEGIN
  IF v_uid IS NULL OR NOT public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  SELECT id, club_id INTO v_tour FROM public.tournaments WHERE id = p_tournament_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  SELECT id, category_id, name INTO v_team
  FROM public.teams
  WHERE id = p_team_id AND tournament_id = p_tournament_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TEAM_NOT_FOUND';
  END IF;

  IF p_roster_id IS NOT NULL THEN
    SELECT tr.*, p.profile_id AS player_profile_id
    INTO v_roster
    FROM public.team_roster tr
    LEFT JOIN public.players p ON p.id = tr.player_id
    WHERE tr.id = p_roster_id AND tr.team_id = p_team_id AND tr.is_active = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ROSTER_NOT_FOUND';
    END IF;
    IF COALESCE(v_roster.profile_id, v_roster.player_profile_id) IS NOT NULL THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_LINKED';
    END IF;

    v_player_name := v_roster.player_name;
    v_eff_player_id := COALESCE(p_player_id, v_roster.player_id);
  ELSIF p_player_id IS NOT NULL THEN
    SELECT * INTO v_player FROM public.players WHERE id = p_player_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PLAYER_NOT_FOUND';
    END IF;
    IF v_player.profile_id IS NOT NULL THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_LINKED';
    END IF;
    v_player_name := v_player.name;
    v_eff_player_id := p_player_id;
  ELSE
    RAISE EXCEPTION 'TARGET_REQUIRED';
  END IF;

  -- Expire stale active links first
  UPDATE public.tournament_player_claim_links
  SET status = 'expired', updated_at = now()
  WHERE tournament_id = p_tournament_id
    AND status = 'active'
    AND expires_at <= now();

  -- Reuse existing active link if present
  SELECT id, token, expires_at INTO v_existing
  FROM public.tournament_player_claim_links
  WHERE tournament_id = p_tournament_id
    AND status = 'active'
    AND (
      (p_roster_id IS NOT NULL AND roster_id = p_roster_id)
      OR (v_eff_player_id IS NOT NULL AND player_id = v_eff_player_id)
    )
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'id', v_existing.id,
      'token', v_existing.token,
      'player_name', v_player_name,
      'team_id', p_team_id,
      'expires_at', v_existing.expires_at,
      'reused', true
    );
  END IF;

  v_token := encode(gen_random_bytes(18), 'hex');

  INSERT INTO public.tournament_player_claim_links (
    tournament_id, category_id, team_id, roster_id, player_id, player_name, token, created_by, expires_at
  )
  VALUES (
    p_tournament_id, v_team.category_id, p_team_id, p_roster_id, v_eff_player_id, v_player_name, v_token, v_uid, v_expires
  )
  RETURNING id INTO v_link_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_tour.club_id,
    p_tournament_id,
    v_uid,
    'tournament_player_claim_link_created',
    'tournament',
    p_tournament_id,
    jsonb_build_object('link_id', v_link_id, 'team_id', p_team_id, 'player_name', v_player_name)
  );

  RETURN jsonb_build_object(
    'id', v_link_id,
    'token', v_token,
    'player_name', v_player_name,
    'team_id', p_team_id,
    'expires_at', v_expires,
    'reused', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_tournament_player_claim_link(UUID, UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_tournament_player_claim_link(UUID, UUID, UUID, UUID) TO authenticated;

-- 2. RPC: get_public_player_claim_link_preview
CREATE OR REPLACE FUNCTION public.get_public_player_claim_link_preview(
  p_token TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
  v_effective_status TEXT;
BEGIN
  SELECT
    l.*,
    t.name AS tournament_name,
    t.slug AS tournament_slug,
    t.logo_url AS tournament_logo_url,
    t.start_date,
    t.start_time,
    COALESCE(t.venue_name, NULLIF(TRIM(t.location), '')) AS venue_name,
    cl.name AS club_name,
    cl.logo_url AS club_logo_url,
    c.name AS category_name,
    tm.name AS team_name
  INTO v_row
  FROM public.tournament_player_claim_links l
  JOIN public.tournaments t ON t.id = l.tournament_id
  LEFT JOIN public.clubs cl ON cl.id = t.club_id
  LEFT JOIN public.categories c ON c.id = l.category_id
  LEFT JOIN public.teams tm ON tm.id = l.team_id
  WHERE l.token = p_token;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  v_effective_status := CASE
    WHEN v_row.status = 'active' AND v_row.expires_at <= now() THEN 'expired'
    ELSE v_row.status
  END;

  RETURN jsonb_build_object(
    'found', true,
    'status', v_effective_status,
    'tournament_id', v_row.tournament_id,
    'tournament_name', v_row.tournament_name,
    'tournament_slug', v_row.tournament_slug,
    'tournament_logo_url', COALESCE(v_row.tournament_logo_url, v_row.club_logo_url),
    'club_name', v_row.club_name,
    'start_date', v_row.start_date,
    'start_time', v_row.start_time,
    'venue_name', v_row.venue_name,
    'category_name', v_row.category_name,
    'team_name', v_row.team_name,
    'player_name', v_row.player_name,
    'expires_at', v_row.expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_player_claim_link_preview(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_player_claim_link_preview(TEXT) TO authenticated, anon;

-- 3. RPC: accept_tournament_player_claim_link
CREATE OR REPLACE FUNCTION public.accept_tournament_player_claim_link(
  p_token TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_link RECORD;
  v_tour RECORD;
  v_linked_player_id UUID;
  v_claimant_name TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_link
  FROM public.tournament_player_claim_links
  WHERE token = p_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LINK_NOT_FOUND';
  END IF;

  IF v_link.status = 'claimed' AND v_link.claimed_by = v_uid THEN
    SELECT slug INTO v_tour FROM public.tournaments WHERE id = v_link.tournament_id;
    RETURN jsonb_build_object(
      'tournament_id', v_link.tournament_id,
      'tournament_slug', v_tour.slug,
      'player_name', v_link.player_name,
      'already_claimed', true
    );
  END IF;

  IF v_link.status <> 'active' THEN
    RAISE EXCEPTION 'LINK_NOT_ACTIVE';
  END IF;

  IF v_link.expires_at <= now() THEN
    UPDATE public.tournament_player_claim_links SET status = 'expired', updated_at = now() WHERE id = v_link.id;
    RAISE EXCEPTION 'LINK_EXPIRED';
  END IF;

  SELECT id, club_id, slug INTO v_tour FROM public.tournaments WHERE id = v_link.tournament_id;
  v_linked_player_id := v_link.player_id;

  IF v_linked_player_id IS NOT NULL THEN
    UPDATE public.players
    SET profile_id = COALESCE(profile_id, v_uid),
        updated_at = now()
    WHERE id = v_linked_player_id
      AND (profile_id IS NULL OR profile_id = v_uid);
  ELSIF v_tour.club_id IS NOT NULL THEN
    SELECT id INTO v_linked_player_id
    FROM public.players
    WHERE club_id = v_tour.club_id AND profile_id = v_uid
    LIMIT 1;

    IF v_linked_player_id IS NULL THEN
      SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), v_link.player_name)
      INTO v_claimant_name
      FROM public.profiles
      WHERE id = v_uid;

      INSERT INTO public.players (club_id, profile_id, name)
      VALUES (v_tour.club_id, v_uid, COALESCE(v_claimant_name, v_link.player_name))
      RETURNING id INTO v_linked_player_id;
    END IF;
  END IF;

  IF v_link.roster_id IS NOT NULL THEN
    UPDATE public.team_roster
    SET profile_id = v_uid,
        player_id = COALESCE(player_id, v_linked_player_id)
    WHERE id = v_link.roster_id;
  END IF;

  IF v_link.player_id IS NOT NULL THEN
    UPDATE public.team_roster tr
    SET profile_id = COALESCE(tr.profile_id, v_uid)
    FROM public.teams t
    WHERE tr.team_id = t.id
      AND t.tournament_id = v_link.tournament_id
      AND tr.player_id = v_link.player_id;
  END IF;

  UPDATE public.tournament_player_claim_links
  SET status = 'claimed',
      claimed_by = v_uid,
      claimed_at = now(),
      updated_at = now()
  WHERE id = v_link.id;

  -- Clean up any pending manual claims for the same target
  UPDATE public.tournament_player_claims
  SET status = 'approved',
      reviewed_by = v_uid,
      reviewed_at = now(),
      updated_at = now()
  WHERE tournament_id = v_link.tournament_id
    AND status = 'pending'
    AND claimant_user_id = v_uid
    AND (
      (v_link.roster_id IS NOT NULL AND target_roster_id = v_link.roster_id)
      OR (v_link.player_id IS NOT NULL AND target_player_id = v_link.player_id)
    );

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_tour.club_id,
    v_link.tournament_id,
    v_uid,
    'tournament_player_claim_link_claimed',
    'tournament',
    v_link.tournament_id,
    jsonb_build_object(
      'link_id', v_link.id,
      'player_name', v_link.player_name,
      'linked_player_id', v_linked_player_id
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', v_link.tournament_id,
    'tournament_slug', v_tour.slug,
    'player_name', v_link.player_name,
    'linked_player_id', v_linked_player_id,
    'already_claimed', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.accept_tournament_player_claim_link(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_tournament_player_claim_link(TEXT) TO authenticated;

-- 4. RPC: revoke_tournament_player_claim_link
CREATE OR REPLACE FUNCTION public.revoke_tournament_player_claim_link(
  p_link_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_link RECORD;
BEGIN
  SELECT * INTO v_link
  FROM public.tournament_player_claim_links
  WHERE id = p_link_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LINK_NOT_FOUND';
  END IF;

  IF v_uid IS NULL OR NOT public.is_tournament_organizer(v_link.tournament_id, ARRAY['director', 'coordinator']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  IF v_link.status = 'active' THEN
    UPDATE public.tournament_player_claim_links
    SET status = 'revoked', updated_at = now()
    WHERE id = p_link_id;
  END IF;

  RETURN jsonb_build_object('id', p_link_id, 'status', 'revoked');
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_tournament_player_claim_link(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_tournament_player_claim_link(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
