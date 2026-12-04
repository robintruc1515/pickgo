-- Migration 102: Tournament Charter (Thể lệ giải đấu) & Idempotent BTC Settings Guards
-- 100% additive-only: adds charter_text & charter_updated_at to public.tournaments
-- and creates atomic RPC public.update_tournament_charter gated by is_tournament_organizer.

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS charter_text TEXT;

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS charter_updated_at TIMESTAMPTZ;

-- Idempotent guards for BTC configuration columns already used by BTC settings UI
ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS start_time TEXT;

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS venue_name TEXT;

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS venue_address TEXT;

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS player_score_mode TEXT NOT NULL DEFAULT 'director_only';

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS scoring_rules JSONB DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.update_tournament_charter(
  p_tournament_id UUID,
  p_charter_text TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_t RECORD;
  v_clean TEXT := NULLIF(BTRIM(COALESCE(p_charter_text, '')), '');
  v_updated_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY' USING ERRCODE = '42501';
  END IF;

  IF v_clean IS NOT NULL AND char_length(v_clean) > 20000 THEN
    RAISE EXCEPTION 'CHARTER_TOO_LONG' USING ERRCODE = '22023';
  END IF;

  SELECT id, club_id, charter_text
  INTO v_t
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.tournaments
  SET
    charter_text = v_clean,
    charter_updated_at = now(),
    updated_at = now()
  WHERE id = p_tournament_id
  RETURNING charter_updated_at INTO v_updated_at;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_t.club_id,
    p_tournament_id,
    v_uid,
    'tournament_charter_updated',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'old_length', COALESCE(char_length(v_t.charter_text), 0),
      'new_length', COALESCE(char_length(v_clean), 0),
      'cleared', (v_clean IS NULL),
      'preview', LEFT(COALESCE(v_clean, ''), 160)
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'charter_text', v_clean,
    'charter_updated_at', v_updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_tournament_charter(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_tournament_charter(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
