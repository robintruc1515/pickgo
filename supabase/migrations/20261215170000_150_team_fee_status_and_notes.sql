-- ============================================================================
-- Migration 150: Team Entry Fee Checklist & Organizer Payment Notes
-- Additive-only: adds fee tracking columns to public.teams, sync column
-- payment_status on public.registrations, idempotent backfill, and atomic
-- RPC update_team_fee_status restricted strictly to BTC & Super Admin.
-- ============================================================================

-- 1. Add fee tracking columns to public.teams
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS fee_status TEXT NOT NULL DEFAULT 'unpaid',
  ADD COLUMN IF NOT EXISTS fee_paid_amount INTEGER DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS fee_note TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS fee_marked_by UUID DEFAULT NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fee_marked_at TIMESTAMPTZ DEFAULT NULL;

DO $$
BEGIN
  ALTER TABLE public.teams
    ADD CONSTRAINT chk_teams_fee_status
    CHECK (fee_status IN ('unpaid', 'partial', 'paid', 'waived'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.teams
    ADD CONSTRAINT chk_teams_fee_paid_amount
    CHECK (fee_paid_amount IS NULL OR fee_paid_amount >= 0);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_teams_tournament_fee_status
  ON public.teams (tournament_id, fee_status);

-- 2. Add payment_status to public.registrations for two-way status sync
ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending';

DO $$
BEGIN
  ALTER TABLE public.registrations
    ADD CONSTRAINT chk_registrations_payment_status
    CHECK (payment_status IN ('pending', 'partial', 'paid', 'waived'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 3. Idempotent backfill from already-paid registrations if any exist
UPDATE public.teams t
SET fee_status = 'paid'
FROM public.registrations r
WHERE r.team_id = t.id
  AND r.tournament_id = t.tournament_id
  AND r.payment_status = 'paid'
  AND t.fee_status = 'unpaid';

-- 4. Atomic RPC: update_team_fee_status (BTC director/coordinator, Club owner/admin, Super Admin only)
CREATE OR REPLACE FUNCTION public.update_team_fee_status(
  p_team_id UUID,
  p_fee_status TEXT,
  p_fee_paid_amount INTEGER DEFAULT NULL,
  p_fee_note TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_status TEXT := LOWER(BTRIM(COALESCE(p_fee_status, '')));
  v_note TEXT := NULLIF(BTRIM(COALESCE(p_fee_note, '')), '');
  v_paid_amount INTEGER := p_fee_paid_amount;
  v_team RECORD;
  v_reg_payment_status TEXT;
  v_marked_by UUID;
  v_marked_at TIMESTAMPTZ;
  v_marked_by_name TEXT;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF v_status NOT IN ('unpaid', 'partial', 'paid', 'waived') THEN
    RAISE EXCEPTION 'INVALID_FEE_STATUS';
  END IF;

  IF v_paid_amount IS NOT NULL AND v_paid_amount < 0 THEN
    RAISE EXCEPTION 'INVALID_FEE_AMOUNT';
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'FEE_NOTE_TOO_LONG';
  END IF;

  SELECT
    t.id,
    t.tournament_id,
    t.category_id,
    t.name,
    t.fee_status,
    t.fee_paid_amount,
    t.fee_note,
    t.fee_marked_by,
    t.fee_marked_at,
    tr.club_id
  INTO v_team
  FROM public.teams t
  JOIN public.tournaments tr ON tr.id = t.tournament_id
  WHERE t.id = p_team_id
  FOR UPDATE OF t;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TEAM_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_tournament_organizer(v_team.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_ORGANIZER_ONLY';
  END IF;

  IF v_status = 'waived' AND v_paid_amount IS NULL THEN
    v_paid_amount := 0;
  END IF;

  IF v_status = 'unpaid' AND v_note IS NULL AND v_paid_amount IS NULL THEN
    v_marked_by := NULL;
    v_marked_at := NULL;
  ELSE
    v_marked_by := v_actor_id;
    v_marked_at := now();
  END IF;

  UPDATE public.teams
  SET
    fee_status = v_status,
    fee_paid_amount = v_paid_amount,
    fee_note = v_note,
    fee_marked_by = v_marked_by,
    fee_marked_at = v_marked_at
  WHERE id = p_team_id;

  v_reg_payment_status := CASE
    WHEN v_status = 'unpaid' THEN 'pending'
    ELSE v_status
  END;

  UPDATE public.registrations
  SET payment_status = v_reg_payment_status
  WHERE team_id = p_team_id
    AND tournament_id = v_team.tournament_id;

  IF v_marked_by IS NOT NULL THEN
    SELECT COALESCE(NULLIF(BTRIM(display_name), ''), NULLIF(BTRIM(full_name), ''), NULLIF(BTRIM(name), ''), 'BTC')
    INTO v_marked_by_name
    FROM public.profiles
    WHERE id = v_marked_by;
  END IF;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  ) VALUES (
    v_team.club_id,
    v_team.tournament_id,
    v_actor_id,
    'update_team_fee_status',
    'team',
    p_team_id,
    jsonb_build_object(
      'team_name', v_team.name,
      'old_fee_status', v_team.fee_status,
      'new_fee_status', v_status,
      'old_fee_paid_amount', v_team.fee_paid_amount,
      'new_fee_paid_amount', v_paid_amount,
      'old_fee_note', v_team.fee_note,
      'new_fee_note', v_note,
      'synced_registration_status', v_reg_payment_status
    )
  );

  RETURN jsonb_build_object(
    'team_id', p_team_id,
    'fee_status', v_status,
    'fee_paid_amount', v_paid_amount,
    'fee_note', v_note,
    'fee_marked_by', v_marked_by,
    'fee_marked_by_name', v_marked_by_name,
    'fee_marked_at', v_marked_at,
    'synced_registration_status', v_reg_payment_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_team_fee_status(UUID, TEXT, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_team_fee_status(UUID, TEXT, INTEGER, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
