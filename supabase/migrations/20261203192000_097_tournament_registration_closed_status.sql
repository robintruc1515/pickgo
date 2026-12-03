-- Migration 097: Tournament Registration Lock (registration_closed status + BTC RPC + DB Guard)
-- 100% additive-only.

-- 1. Add 'registration_closed' to public.tournament_status enum
ALTER TYPE public.tournament_status ADD VALUE IF NOT EXISTS 'registration_closed' AFTER 'registration';

-- 2. Atomic RPC for BTC (director / coordinator / club manager) to update tournament status
CREATE OR REPLACE FUNCTION public.set_tournament_status(
  p_tournament_id UUID,
  p_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_old RECORD;
  v_clean_status TEXT := LOWER(TRIM(COALESCE(p_status, '')));
BEGIN
  IF v_uid IS NULL OR NOT (
    public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_tournament_manager(p_tournament_id)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  IF v_clean_status NOT IN (
    'draft',
    'registration',
    'registration_closed',
    'in_progress',
    'completed',
    'cancelled'
  ) THEN
    RAISE EXCEPTION 'INVALID_TOURNAMENT_STATUS';
  END IF;

  SELECT id, club_id, name, status::text AS status_text
  INTO v_old
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  UPDATE public.tournaments
  SET
    status = v_clean_status::public.tournament_status,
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
    CASE
      WHEN v_clean_status = 'registration_closed' THEN 'lock_tournament_registration'
      WHEN v_old.status_text = 'registration_closed' AND v_clean_status = 'registration' THEN 'reopen_tournament_registration'
      ELSE 'update_tournament_status'
    END,
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'tournament_name', v_old.name,
      'from_status', v_old.status_text,
      'to_status', v_clean_status
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'tournament_id', p_tournament_id,
    'from_status', v_old.status_text,
    'status', v_clean_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_tournament_status(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_tournament_status(UUID, TEXT) TO authenticated;

-- 3. DB-level guard: prevent public self-registration when tournament registration is locked/closed
CREATE OR REPLACE FUNCTION public.enforce_tournament_registration_open()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status TEXT;
  v_is_btc BOOLEAN := false;
BEGIN
  SELECT status::text INTO v_status
  FROM public.tournaments
  WHERE id = NEW.tournament_id;

  IF v_status IN ('registration_closed', 'completed', 'cancelled') THEN
    IF auth.uid() IS NOT NULL THEN
      v_is_btc := public.is_tournament_organizer(NEW.tournament_id, ARRAY['director', 'coordinator'])
                  OR public.is_tournament_manager(NEW.tournament_id);
    END IF;

    IF NOT v_is_btc THEN
      RAISE EXCEPTION 'TOURNAMENT_REGISTRATION_CLOSED';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_tournament_registration_open ON public.registrations;
CREATE TRIGGER trg_enforce_tournament_registration_open
  BEFORE INSERT ON public.registrations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_tournament_registration_open();
