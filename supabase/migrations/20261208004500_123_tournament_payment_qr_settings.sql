-- ============================================================================
-- Migration 123: Tournament Fee Payment & QR Configuration for Public Registration
-- 100% Additive-Only — Adds public fee/QR fields to public.tournaments and
-- atomic BTC RPCs (zero club ledger or private contact exposure).
-- ============================================================================

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS payment_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_bank_name TEXT,
  ADD COLUMN IF NOT EXISTS payment_bank_bin TEXT,
  ADD COLUMN IF NOT EXISTS payment_account_number TEXT,
  ADD COLUMN IF NOT EXISTS payment_account_holder TEXT,
  ADD COLUMN IF NOT EXISTS payment_fee_amount INTEGER CHECK (payment_fee_amount IS NULL OR payment_fee_amount >= 0),
  ADD COLUMN IF NOT EXISTS payment_memo_template TEXT,
  ADD COLUMN IF NOT EXISTS payment_qr_url TEXT,
  ADD COLUMN IF NOT EXISTS payment_note TEXT,
  ADD COLUMN IF NOT EXISTS payment_updated_at TIMESTAMPTZ;

-- Helper RPC 1: Fetch default active club payment channel for BTC quick-autofill
-- (Exposes ONLY bank/QR destination metadata of the host club — zero ledger or PII)
CREATE OR REPLACE FUNCTION public.get_tournament_club_default_payment_channel(
  p_tournament_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_club_id UUID;
  v_channel RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.is_tournament_manager(p_tournament_id)
    OR public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT t.club_id INTO v_club_id
  FROM public.tournaments t
  WHERE t.id = p_tournament_id;

  IF v_club_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    c.id,
    c.label,
    c.channel_type,
    c.decoded_bank_bin,
    c.decoded_account_no,
    c.account_holder_name,
    c.original_qr_storage_path
  INTO v_channel
  FROM public.club_payment_channels c
  WHERE c.club_id = v_club_id
    AND COALESCE(c.is_active, true) = true
  ORDER BY COALESCE(c.is_default, false) DESC, c.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_channel.id,
    'label', v_channel.label,
    'channel_type', v_channel.channel_type,
    'bank_bin', v_channel.decoded_bank_bin,
    'account_number', v_channel.decoded_account_no,
    'account_holder', v_channel.account_holder_name,
    'qr_storage_path', v_channel.original_qr_storage_path
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_tournament_club_default_payment_channel(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_tournament_club_default_payment_channel(UUID) TO authenticated;

-- RPC 2: Atomic BTC save for tournament fee payment & QR settings
CREATE OR REPLACE FUNCTION public.update_tournament_payment_settings(
  p_tournament_id UUID,
  p_payment_enabled BOOLEAN,
  p_payment_bank_name TEXT DEFAULT NULL,
  p_payment_bank_bin TEXT DEFAULT NULL,
  p_payment_account_number TEXT DEFAULT NULL,
  p_payment_account_holder TEXT DEFAULT NULL,
  p_payment_fee_amount INTEGER DEFAULT NULL,
  p_payment_memo_template TEXT DEFAULT NULL,
  p_payment_qr_url TEXT DEFAULT NULL,
  p_payment_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_t RECORD;
  v_enabled BOOLEAN := COALESCE(p_payment_enabled, false);
  v_bank_name TEXT := NULLIF(BTRIM(COALESCE(p_payment_bank_name, '')), '');
  v_bank_bin TEXT := NULLIF(regexp_replace(BTRIM(COALESCE(p_payment_bank_bin, '')), '[^0-9]', '', 'g'), '');
  v_acc_no TEXT := NULLIF(regexp_replace(BTRIM(COALESCE(p_payment_account_number, '')), '\s+', '', 'g'), '');
  v_acc_holder TEXT := NULLIF(BTRIM(COALESCE(p_payment_account_holder, '')), '');
  v_fee INTEGER := p_payment_fee_amount;
  v_memo TEXT := NULLIF(BTRIM(COALESCE(p_payment_memo_template, '')), '');
  v_qr_url TEXT := NULLIF(BTRIM(COALESCE(p_payment_qr_url, '')), '');
  v_note TEXT := NULLIF(BTRIM(COALESCE(p_payment_note, '')), '');
  v_updated_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.is_tournament_manager(p_tournament_id)
    OR public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY' USING ERRCODE = '42501';
  END IF;

  IF v_fee IS NOT NULL AND (v_fee < 0 OR v_fee > 500000000) THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_FEE_AMOUNT' USING ERRCODE = '22023';
  END IF;

  IF v_memo IS NOT NULL AND char_length(v_memo) > 160 THEN
    RAISE EXCEPTION 'PAYMENT_MEMO_TOO_LONG' USING ERRCODE = '22023';
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'PAYMENT_NOTE_TOO_LONG' USING ERRCODE = '22023';
  END IF;

  SELECT id, club_id
  INTO v_t
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.tournaments
  SET
    payment_enabled = v_enabled,
    payment_bank_name = v_bank_name,
    payment_bank_bin = v_bank_bin,
    payment_account_number = v_acc_no,
    payment_account_holder = v_acc_holder,
    payment_fee_amount = v_fee,
    payment_memo_template = v_memo,
    payment_qr_url = v_qr_url,
    payment_note = v_note,
    payment_updated_at = now(),
    updated_at = now()
  WHERE id = p_tournament_id
  RETURNING payment_updated_at INTO v_updated_at;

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
    'update_tournament_payment_settings',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'payment_enabled', v_enabled,
      'payment_bank_name', v_bank_name,
      'has_account_number', (v_acc_no IS NOT NULL),
      'payment_fee_amount', v_fee,
      'has_custom_qr', (v_qr_url IS NOT NULL)
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'payment_enabled', v_enabled,
    'payment_bank_name', v_bank_name,
    'payment_bank_bin', v_bank_bin,
    'payment_account_number', v_acc_no,
    'payment_account_holder', v_acc_holder,
    'payment_fee_amount', v_fee,
    'payment_memo_template', v_memo,
    'payment_qr_url', v_qr_url,
    'payment_note', v_note,
    'payment_updated_at', v_updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_tournament_payment_settings(UUID, BOOLEAN, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_tournament_payment_settings(UUID, BOOLEAN, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
