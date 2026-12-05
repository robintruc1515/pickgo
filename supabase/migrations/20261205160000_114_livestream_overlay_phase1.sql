-- Migration 114: Livestream Phase 1 (Court-based Transparent Scoreboard Overlay & Embed URLs)
-- 100% Additive-Only, Zero PII on public overlay RPCs, strict BTC organizer guard on mutations.

-- 1.1 Additive columns on public.courts
ALTER TABLE public.courts
  ADD COLUMN IF NOT EXISTS livestream_url TEXT,
  ADD COLUMN IF NOT EXISTS livestream_platform TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'courts_livestream_platform_check'
      AND conrelid = 'public.courts'::regclass
  ) THEN
    ALTER TABLE public.courts
      ADD CONSTRAINT courts_livestream_platform_check
      CHECK (livestream_platform IS NULL OR livestream_platform IN ('youtube', 'facebook', 'custom'));
  END IF;
END $$;

-- 1.2 Additive columns on public.matches
ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS livestream_url TEXT,
  ADD COLUMN IF NOT EXISTS livestream_platform TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'matches_livestream_platform_check'
      AND conrelid = 'public.matches'::regclass
  ) THEN
    ALTER TABLE public.matches
      ADD CONSTRAINT matches_livestream_platform_check
      CHECK (livestream_platform IS NULL OR livestream_platform IN ('youtube', 'facebook', 'custom'));
  END IF;
END $$;

-- 1.3 Ensure public.courts is published to supabase_realtime
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'courts'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.courts;
  END IF;
END $$;

-- Helpful partial index for quick court overlay lookup
CREATE INDEX IF NOT EXISTS idx_matches_court_active_overlay
  ON public.matches (court_id, status, updated_at DESC, scheduled_time ASC)
  WHERE court_id IS NOT NULL;

-- 2.1 Private helper to build zero-PII match overlay payload
CREATE OR REPLACE FUNCTION public._build_overlay_match_json(p_match_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'match_id', m.id,
    'status', m.status::text,
    'round', m.round,
    'match_index', m.match_index,
    'round_label', COALESCE(
      NULLIF(BTRIM(g.name), ''),
      NULLIF(BTRIM(m.bracket_meta->>'round_label'), ''),
      CASE
        WHEN m.bracket_round IS NOT NULL THEN 'Vòng KO ' || m.bracket_round::text
        ELSE 'Vòng ' || COALESCE(m.round, 1)::text
      END
    ),
    'event_name', cat.name,
    'team_a_name', COALESCE(t1.name, 'TBD'),
    'team_b_name', COALESCE(t2.name, 'TBD'),
    'team_a_players', COALESCE(
      (
        SELECT jsonb_agg(tr.player_name ORDER BY tr.id)
        FROM public.team_roster tr
        WHERE tr.team_id = m.team1_id
          AND tr.is_active = true
      ),
      '[]'::jsonb
    ),
    'team_b_players', COALESCE(
      (
        SELECT jsonb_agg(tr.player_name ORDER BY tr.id)
        FROM public.team_roster tr
        WHERE tr.team_id = m.team2_id
          AND tr.is_active = true
      ),
      '[]'::jsonb
    ),
    'sets', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'game_number', gs.game_number,
            'set_number', gs.game_number,
            'team1_score', gs.team1_score,
            'team2_score', gs.team2_score,
            'score_a', gs.team1_score,
            'score_b', gs.team2_score
          )
          ORDER BY gs.game_number ASC
        )
        FROM public.game_scores gs
        WHERE gs.match_id = m.id
      ),
      '[]'::jsonb
    ),
    'live_court_state', m.live_court_state,
    'scoring_rules', cat.scoring_rules,
    'livestream_url', m.livestream_url,
    'livestream_platform', m.livestream_platform,
    'updated_at', m.updated_at
  )
  FROM public.matches m
  LEFT JOIN public.categories cat ON cat.id = m.category_id
  LEFT JOIN public.groups g ON g.id = m.group_id
  LEFT JOIN public.teams t1 ON t1.id = m.team1_id
  LEFT JOIN public.teams t2 ON t2.id = m.team2_id
  WHERE m.id = p_match_id;
$$;

REVOKE ALL ON FUNCTION public._build_overlay_match_json(UUID) FROM PUBLIC;

-- 2.2 Public Zero-PII RPC: get_court_overlay_state(p_court_id UUID)
CREATE OR REPLACE FUNCTION public.get_court_overlay_state(p_court_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_court RECORD;
  v_active_match_id UUID;
BEGIN
  SELECT
    c.id AS court_id,
    c.name AS court_name,
    c.livestream_url,
    c.livestream_platform,
    t.id AS tournament_id,
    t.name AS tournament_name,
    t.slug AS tournament_slug,
    COALESCE(t.logo_url, cl.logo_url) AS tournament_logo_url,
    cl.name AS club_name
  INTO v_court
  FROM public.courts c
  JOIN public.tournaments t ON t.id = c.tournament_id
  LEFT JOIN public.clubs cl ON cl.id = t.club_id
  WHERE c.id = p_court_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'found', false,
      'court_id', p_court_id,
      'active_match', null
    );
  END IF;

  SELECT m.id
  INTO v_active_match_id
  FROM public.matches m
  WHERE m.court_id = p_court_id
    AND m.status IN ('in_progress', 'calling', 'scheduled')
  ORDER BY
    CASE m.status
      WHEN 'in_progress' THEN 1
      WHEN 'calling' THEN 2
      WHEN 'scheduled' THEN 3
      ELSE 4
    END ASC,
    CASE WHEN m.status IN ('in_progress', 'calling') THEN m.updated_at END DESC NULLS LAST,
    CASE WHEN m.status = 'scheduled' THEN m.scheduled_time END ASC NULLS LAST,
    m.round ASC,
    m.match_index ASC
  LIMIT 1;

  RETURN jsonb_build_object(
    'found', true,
    'court_id', v_court.court_id,
    'court_name', v_court.court_name,
    'livestream_url', v_court.livestream_url,
    'livestream_platform', v_court.livestream_platform,
    'tournament_id', v_court.tournament_id,
    'tournament_name', v_court.tournament_name,
    'tournament_slug', v_court.tournament_slug,
    'tournament_logo_url', v_court.tournament_logo_url,
    'club_name', v_court.club_name,
    'active_match', CASE
      WHEN v_active_match_id IS NOT NULL THEN public._build_overlay_match_json(v_active_match_id)
      ELSE NULL
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_court_overlay_state(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_court_overlay_state(UUID) TO anon, authenticated;

-- 2.3 Public Zero-PII RPC: get_match_overlay_state(p_match_id UUID)
CREATE OR REPLACE FUNCTION public.get_match_overlay_state(p_match_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
BEGIN
  SELECT
    m.id AS match_id,
    c.id AS court_id,
    c.name AS court_name,
    COALESCE(m.livestream_url, c.livestream_url) AS livestream_url,
    COALESCE(m.livestream_platform, c.livestream_platform) AS livestream_platform,
    t.id AS tournament_id,
    t.name AS tournament_name,
    t.slug AS tournament_slug,
    COALESCE(t.logo_url, cl.logo_url) AS tournament_logo_url,
    cl.name AS club_name
  INTO v_row
  FROM public.matches m
  JOIN public.tournaments t ON t.id = m.tournament_id
  LEFT JOIN public.courts c ON c.id = m.court_id
  LEFT JOIN public.clubs cl ON cl.id = t.club_id
  WHERE m.id = p_match_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'found', false,
      'match_id', p_match_id,
      'active_match', null
    );
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'court_id', v_row.court_id,
    'court_name', COALESCE(v_row.court_name, 'Sân chính'),
    'livestream_url', v_row.livestream_url,
    'livestream_platform', v_row.livestream_platform,
    'tournament_id', v_row.tournament_id,
    'tournament_name', v_row.tournament_name,
    'tournament_slug', v_row.tournament_slug,
    'tournament_logo_url', v_row.tournament_logo_url,
    'club_name', v_row.club_name,
    'active_match', public._build_overlay_match_json(v_row.match_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_match_overlay_state(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_match_overlay_state(UUID) TO anon, authenticated;

-- 2.4 BTC-only RPC: update_court_livestream(p_court_id UUID, p_livestream_url TEXT, p_livestream_platform TEXT)
CREATE OR REPLACE FUNCTION public.update_court_livestream(
  p_court_id UUID,
  p_livestream_url TEXT,
  p_livestream_platform TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tournament_id UUID;
  v_url TEXT;
  v_platform TEXT;
  v_updated_at TIMESTAMPTZ;
BEGIN
  SELECT tournament_id
  INTO v_tournament_id
  FROM public.courts
  WHERE id = p_court_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'COURT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_organizer(v_tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_super_admin()
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  v_url := NULLIF(BTRIM(COALESCE(p_livestream_url, '')), '');

  IF v_url IS NULL THEN
    v_platform := NULL;
  ELSE
    IF v_url !~* '^https?://' THEN
      RAISE EXCEPTION 'INVALID_LIVESTREAM_URL';
    END IF;

    IF p_livestream_platform IN ('youtube', 'facebook', 'custom') THEN
      v_platform := p_livestream_platform;
    ELSIF v_url ~* '(^https?://([a-z0-9-]+\.)*(youtube\.com|youtu\.be)/)' THEN
      v_platform := 'youtube';
    ELSIF v_url ~* '(^https?://([a-z0-9-]+\.)*(facebook\.com|fb\.watch)/)' THEN
      v_platform := 'facebook';
    ELSE
      v_platform := 'custom';
    END IF;
  END IF;

  UPDATE public.courts
  SET
    livestream_url = v_url,
    livestream_platform = v_platform,
    updated_at = now()
  WHERE id = p_court_id
  RETURNING updated_at INTO v_updated_at;

  RETURN jsonb_build_object(
    'court_id', p_court_id,
    'tournament_id', v_tournament_id,
    'livestream_url', v_url,
    'livestream_platform', v_platform,
    'updated_at', v_updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_court_livestream(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_court_livestream(UUID, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
