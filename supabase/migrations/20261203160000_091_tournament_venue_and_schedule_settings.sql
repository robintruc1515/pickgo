-- Migration 091: Tournament Venue & Schedule Settings
-- 100% additive: adds start_time, venue_name, venue_address to public.tournaments,
-- backfills venue_name from non-empty location, and creates atomic RPC update_tournament_venue_schedule.

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS start_time TEXT;

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS venue_name TEXT;

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS venue_address TEXT;

UPDATE public.tournaments
SET venue_name = NULLIF(TRIM(location), '')
WHERE venue_name IS NULL
  AND location IS NOT NULL
  AND TRIM(location) <> '';

CREATE OR REPLACE FUNCTION public.update_tournament_venue_schedule(
  p_tournament_id UUID,
  p_start_date DATE,
  p_start_time TEXT DEFAULT NULL,
  p_venue_name TEXT DEFAULT NULL,
  p_venue_address TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_old RECORD;
  v_time TEXT := NULLIF(TRIM(p_start_time), '');
  v_venue TEXT := NULLIF(TRIM(p_venue_name), '');
  v_addr TEXT := NULLIF(TRIM(p_venue_address), '');
  v_next_date DATE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  IF v_time IS NOT NULL AND v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'INVALID_TIME_FORMAT';
  END IF;

  SELECT id, club_id, start_date, start_time, venue_name, venue_address, location
  INTO v_old
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  v_next_date := COALESCE(p_start_date, v_old.start_date);

  UPDATE public.tournaments
  SET
    start_date = v_next_date,
    start_time = v_time,
    venue_name = v_venue,
    venue_address = v_addr,
    location = COALESCE(v_venue, ''),
    updated_at = now()
  WHERE id = p_tournament_id;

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
    v_old.club_id,
    p_tournament_id,
    v_uid,
    'tournament_venue_schedule_updated',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'old_value', jsonb_build_object(
        'start_date', v_old.start_date,
        'start_time', v_old.start_time,
        'venue_name', COALESCE(v_old.venue_name, NULLIF(TRIM(v_old.location), '')),
        'venue_address', v_old.venue_address
      ),
      'new_value', jsonb_build_object(
        'start_date', v_next_date,
        'start_time', v_time,
        'venue_name', v_venue,
        'venue_address', v_addr
      )
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'start_date', v_next_date,
    'start_time', v_time,
    'venue_name', v_venue,
    'venue_address', v_addr
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_tournament_venue_schedule(UUID, DATE, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_tournament_venue_schedule(UUID, DATE, TEXT, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
