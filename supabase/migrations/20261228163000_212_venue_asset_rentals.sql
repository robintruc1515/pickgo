-- ============================================================================
-- Migration 212: Venue-Host Anti-Loss Wave 2
-- Paddle / Equipment / Ball Machine Rentals + Hard Checkout Return Alerts
-- 100% Additive-Only • Privacy-Safe (Zero ID Card Photos / Numbers Stored)
-- ============================================================================

-- 1. Rental assets catalog
CREATE TABLE IF NOT EXISTS public.venue_rental_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  asset_code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'paddle' CHECK (category IN ('paddle', 'ball_machine', 'net_accessory', 'other')),
  pricing_mode TEXT NOT NULL DEFAULT 'per_session' CHECK (pricing_mode IN ('per_session', 'per_hour')),
  rental_fee_vnd NUMERIC(12,0) NOT NULL DEFAULT 30000 CHECK (rental_fee_vnd >= 0),
  default_deposit_vnd NUMERIC(12,0) NOT NULL DEFAULT 0 CHECK (default_deposit_vnd >= 0),
  replacement_value_vnd NUMERIC(12,0) NOT NULL DEFAULT 0 CHECK (replacement_value_vnd >= 0),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'rented', 'maintenance', 'lost', 'retired')),
  condition_note TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, asset_code)
);

CREATE INDEX IF NOT EXISTS idx_venue_rental_assets_club_status
  ON public.venue_rental_assets (club_id, status, is_active);

ALTER TABLE public.venue_rental_assets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.venue_rental_assets FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.venue_rental_assets FROM authenticated;
GRANT SELECT ON TABLE public.venue_rental_assets TO authenticated;

DROP POLICY IF EXISTS "venue_rental_assets_select_staff" ON public.venue_rental_assets;
CREATE POLICY "venue_rental_assets_select_staff"
  ON public.venue_rental_assets FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR public._is_club_owner_or_admin(club_id, (SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.venue_staff vs
      WHERE vs.club_id = public.venue_rental_assets.club_id
        AND vs.user_id = (SELECT auth.uid())
        AND vs.status = 'active'
    )
  );

-- 2. Rental transactions (ZERO ID photos / ID numbers — collateral_type enum only)
CREATE TABLE IF NOT EXISTS public.venue_asset_rentals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  asset_id UUID NOT NULL REFERENCES public.venue_rental_assets(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.venue_staff_shifts(id) ON DELETE SET NULL,
  session_id UUID REFERENCES public.social_sessions(id) ON DELETE SET NULL,
  entry_id UUID REFERENCES public.social_session_entries(id) ON DELETE SET NULL,
  booking_id UUID DEFAULT NULL,
  court_id UUID REFERENCES public.club_courts(id) ON DELETE SET NULL,
  renter_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  renter_name TEXT NOT NULL,
  collateral_type TEXT NOT NULL DEFAULT 'none' CHECK (
    collateral_type IN ('none', 'cash_deposit', 'id_card_held', 'driver_license_held', 'vehicle_key_held', 'regular_member')
  ),
  deposit_amount_vnd NUMERIC(12,0) NOT NULL DEFAULT 0 CHECK (deposit_amount_vnd >= 0),
  deposit_refunded_at TIMESTAMPTZ DEFAULT NULL,
  pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('per_session', 'per_hour')),
  unit_price_vnd NUMERIC(12,0) NOT NULL CHECK (unit_price_vnd >= 0),
  rented_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  returned_at TIMESTAMPTZ DEFAULT NULL,
  rental_fee_total_vnd NUMERIC(12,0) NOT NULL DEFAULT 0 CHECK (rental_fee_total_vnd >= 0),
  damage_fee_vnd NUMERIC(12,0) NOT NULL DEFAULT 0 CHECK (damage_fee_vnd >= 0),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'paid', 'waived')),
  payment_method TEXT NOT NULL DEFAULT 'unspecified' CHECK (payment_method IN ('cash', 'bank_transfer', 'unspecified')),
  payment_note TEXT,
  paid_recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  paid_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'rented' CHECK (status IN ('rented', 'returned', 'damaged', 'lost')),
  issue_note TEXT,
  return_note TEXT,
  issued_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  received_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Hard lock against double-renting the same asset concurrently
CREATE UNIQUE INDEX IF NOT EXISTS uq_venue_asset_single_active_rental
  ON public.venue_asset_rentals (asset_id)
  WHERE status = 'rented';

CREATE INDEX IF NOT EXISTS idx_venue_asset_rentals_club_status_rented
  ON public.venue_asset_rentals (club_id, status, rented_at DESC);

CREATE INDEX IF NOT EXISTS idx_venue_asset_rentals_active_entry
  ON public.venue_asset_rentals (entry_id)
  WHERE status = 'rented' AND entry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_venue_asset_rentals_shift
  ON public.venue_asset_rentals (shift_id)
  WHERE shift_id IS NOT NULL;

ALTER TABLE public.venue_asset_rentals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.venue_asset_rentals FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.venue_asset_rentals FROM authenticated;
GRANT SELECT ON TABLE public.venue_asset_rentals TO authenticated;

DROP POLICY IF EXISTS "venue_asset_rentals_select_staff" ON public.venue_asset_rentals;
CREATE POLICY "venue_asset_rentals_select_staff"
  ON public.venue_asset_rentals FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR public._is_club_owner_or_admin(club_id, (SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.venue_staff vs
      WHERE vs.club_id = public.venue_asset_rentals.club_id
        AND vs.user_id = (SELECT auth.uid())
        AND vs.status = 'active'
    )
  );

-- 3. RPC: upsert_venue_rental_asset (supports single upsert or batch generation VOT-01..VOT-N)
CREATE OR REPLACE FUNCTION public.upsert_venue_rental_asset(
  p_club_id uuid,
  p_asset_id uuid DEFAULT NULL::uuid,
  p_asset_code text DEFAULT NULL::text,
  p_name text DEFAULT NULL::text,
  p_category text DEFAULT 'paddle'::text,
  p_pricing_mode text DEFAULT 'per_session'::text,
  p_rental_fee_vnd numeric DEFAULT 30000,
  p_default_deposit_vnd numeric DEFAULT 0,
  p_replacement_value_vnd numeric DEFAULT 0,
  p_status text DEFAULT 'available'::text,
  p_condition_note text DEFAULT NULL::text,
  p_is_active boolean DEFAULT true,
  p_batch_prefix text DEFAULT NULL::text,
  p_batch_count integer DEFAULT NULL::integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_row public.venue_rental_assets%ROWTYPE;
  v_prefix TEXT := upper(btrim(COALESCE(p_batch_prefix, '')));
  v_count INT := COALESCE(p_batch_count, 0);
  v_created JSONB := '[]'::jsonb;
  v_idx INT := 1;
  v_seq INT := 1;
  v_code TEXT;
  v_label TEXT;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_courts') THEN RAISE EXCEPTION 'FORBIDDEN_MANAGE_COURTS'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);

  IF p_category NOT IN ('paddle', 'ball_machine', 'net_accessory', 'other') THEN RAISE EXCEPTION 'INVALID_ASSET_CATEGORY'; END IF;
  IF p_pricing_mode NOT IN ('per_session', 'per_hour') THEN RAISE EXCEPTION 'INVALID_PRICING_MODE'; END IF;
  IF p_status NOT IN ('available', 'rented', 'maintenance', 'lost', 'retired') THEN RAISE EXCEPTION 'INVALID_ASSET_STATUS'; END IF;
  IF COALESCE(p_rental_fee_vnd, 0) < 0 OR COALESCE(p_default_deposit_vnd, 0) < 0 OR COALESCE(p_replacement_value_vnd, 0) < 0 THEN
    RAISE EXCEPTION 'INVALID_PRICE';
  END IF;

  -- Batch creation mode (e.g. VOT-01 .. VOT-10)
  IF p_asset_id IS NULL AND v_prefix <> '' AND v_count > 0 THEN
    IF v_count > 50 THEN RAISE EXCEPTION 'BATCH_TOO_LARGE'; END IF;
    v_label := CASE p_category
      WHEN 'paddle' THEN 'Vợt thuê'
      WHEN 'ball_machine' THEN 'Máy bắn bóng'
      WHEN 'net_accessory' THEN 'Phụ kiện sân'
      ELSE 'Thiết bị thuê'
    END;
    WHILE v_idx <= v_count AND v_seq <= 999 LOOP
      v_code := v_prefix || '-' || lpad(v_seq::text, 2, '0');
      IF NOT EXISTS (SELECT 1 FROM public.venue_rental_assets WHERE club_id = p_club_id AND asset_code = v_code) THEN
        INSERT INTO public.venue_rental_assets (
          club_id, asset_code, name, category, pricing_mode,
          rental_fee_vnd, default_deposit_vnd, replacement_value_vnd,
          status, condition_note, is_active
        ) VALUES (
          p_club_id, v_code, v_label || ' #' || lpad(v_seq::text, 2, '0'),
          p_category, p_pricing_mode,
          ROUND(COALESCE(p_rental_fee_vnd, 30000)),
          ROUND(COALESCE(p_default_deposit_vnd, 0)),
          ROUND(COALESCE(p_replacement_value_vnd, 0)),
          'available', NULLIF(btrim(COALESCE(p_condition_note, '')), ''), true
        ) RETURNING * INTO v_row;
        v_created := v_created || jsonb_build_array(to_jsonb(v_row));
        v_idx := v_idx + 1;
      END IF;
      v_seq := v_seq + 1;
    END LOOP;

    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (p_club_id, v_uid, 'venue_rental_assets_batch_created', 'club', p_club_id,
      jsonb_build_object('prefix', v_prefix, 'created_count', jsonb_array_length(v_created), 'category', p_category, 'pricing_mode', p_pricing_mode, 'rental_fee_vnd', p_rental_fee_vnd));

    RETURN jsonb_build_object('ok', true, 'created_count', jsonb_array_length(v_created), 'assets', v_created);
  END IF;

  -- Single upsert mode
  IF p_asset_id IS NOT NULL THEN
    SELECT * INTO v_row FROM public.venue_rental_assets WHERE id = p_asset_id AND club_id = p_club_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ASSET_NOT_FOUND'; END IF;
    UPDATE public.venue_rental_assets SET
      asset_code = COALESCE(NULLIF(upper(btrim(p_asset_code)), ''), asset_code),
      name = COALESCE(NULLIF(btrim(p_name), ''), name),
      category = COALESCE(NULLIF(p_category, ''), category),
      pricing_mode = COALESCE(NULLIF(p_pricing_mode, ''), pricing_mode),
      rental_fee_vnd = ROUND(COALESCE(p_rental_fee_vnd, rental_fee_vnd)),
      default_deposit_vnd = ROUND(COALESCE(p_default_deposit_vnd, default_deposit_vnd)),
      replacement_value_vnd = ROUND(COALESCE(p_replacement_value_vnd, replacement_value_vnd)),
      status = CASE WHEN v_row.status = 'rented' AND p_status <> 'rented' THEN v_row.status ELSE COALESCE(NULLIF(p_status, ''), status) END,
      condition_note = CASE WHEN p_condition_note IS NOT NULL THEN NULLIF(btrim(p_condition_note), '') ELSE condition_note END,
      is_active = COALESCE(p_is_active, is_active),
      updated_at = now()
    WHERE id = p_asset_id RETURNING * INTO v_row;
  ELSE
    IF NULLIF(upper(btrim(COALESCE(p_asset_code, ''))), '') IS NULL OR NULLIF(btrim(COALESCE(p_name, '')), '') IS NULL THEN
      RAISE EXCEPTION 'ASSET_CODE_AND_NAME_REQUIRED';
    END IF;
    INSERT INTO public.venue_rental_assets (
      club_id, asset_code, name, category, pricing_mode,
      rental_fee_vnd, default_deposit_vnd, replacement_value_vnd,
      status, condition_note, is_active
    ) VALUES (
      p_club_id, upper(btrim(p_asset_code)), btrim(p_name), p_category, p_pricing_mode,
      ROUND(COALESCE(p_rental_fee_vnd, 30000)),
      ROUND(COALESCE(p_default_deposit_vnd, 0)),
      ROUND(COALESCE(p_replacement_value_vnd, 0)),
      CASE WHEN p_status = 'rented' THEN 'available' ELSE p_status END,
      NULLIF(btrim(COALESCE(p_condition_note, '')), ''), COALESCE(p_is_active, true)
    ) RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (p_club_id, v_uid, 'venue_rental_asset_upserted', 'venue_rental_asset', v_row.id,
    jsonb_build_object('asset_code', v_row.asset_code, 'name', v_row.name, 'category', v_row.category, 'pricing_mode', v_row.pricing_mode, 'rental_fee_vnd', v_row.rental_fee_vnd, 'status', v_row.status));

  RETURN to_jsonb(v_row);
END;
$function$;

REVOKE ALL ON FUNCTION public.upsert_venue_rental_asset(uuid, uuid, text, text, text, text, numeric, numeric, numeric, text, text, boolean, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_venue_rental_asset(uuid, uuid, text, text, text, text, numeric, numeric, numeric, text, text, boolean, text, integer) TO authenticated;

-- 4. RPC: issue_venue_asset_rental
CREATE OR REPLACE FUNCTION public.issue_venue_asset_rental(
  p_club_id uuid,
  p_asset_ids uuid[],
  p_renter_name text,
  p_collateral_type text DEFAULT 'none'::text,
  p_deposit_amount_vnd numeric DEFAULT 0,
  p_entry_id uuid DEFAULT NULL::uuid,
  p_session_id uuid DEFAULT NULL::uuid,
  p_booking_id uuid DEFAULT NULL::uuid,
  p_court_id uuid DEFAULT NULL::uuid,
  p_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_can_issue BOOLEAN := false;
  v_renter TEXT := NULLIF(left(btrim(COALESCE(p_renter_name, '')), 120), '');
  v_collat TEXT := lower(btrim(COALESCE(p_collateral_type, 'none')));
  v_deposit NUMERIC(12,0) := ROUND(GREATEST(COALESCE(p_deposit_amount_vnd, 0), 0))::numeric(12,0);
  v_shift_id UUID := NULL;
  v_asset public.venue_rental_assets%ROWTYPE;
  v_rental public.venue_asset_rentals%ROWTYPE;
  v_results JSONB := '[]'::jsonb;
  v_asset_count INT := 0;
  v_per_asset_deposit NUMERIC(12,0) := 0;
  v_idx INT := 0;
  v_entry_user_id UUID := NULL;
  v_resolved_session_id UUID := p_session_id;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  v_can_issue := public.has_venue_permission(p_club_id, 'manage_checkin')
    OR public.has_venue_permission(p_club_id, 'collect_payments')
    OR public.has_venue_permission(p_club_id, 'manage_courts')
    OR public.has_venue_permission(p_club_id, 'manage_social_sessions');
  IF NOT v_can_issue THEN RAISE EXCEPTION 'FORBIDDEN_VENUE_STAFF_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);

  IF v_renter IS NULL THEN RAISE EXCEPTION 'RENTER_NAME_REQUIRED'; END IF;
  IF v_collat NOT IN ('none', 'cash_deposit', 'id_card_held', 'driver_license_held', 'vehicle_key_held', 'regular_member') THEN
    RAISE EXCEPTION 'INVALID_COLLATERAL_TYPE';
  END IF;
  v_asset_count := COALESCE(array_length(p_asset_ids, 1), 0);
  IF v_asset_count = 0 THEN RAISE EXCEPTION 'ASSET_IDS_REQUIRED'; END IF;

  IF p_entry_id IS NOT NULL THEN
    SELECT e.user_id, e.session_id INTO v_entry_user_id, v_resolved_session_id
    FROM public.social_session_entries e
    WHERE e.id = p_entry_id AND e.club_id = p_club_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'ENTRY_NOT_FOUND'; END IF;
  END IF;

  v_shift_id := public._get_active_venue_shift_id(p_club_id, v_uid);

  -- Lock all selected assets deterministically by id
  FOR v_asset IN
    SELECT * FROM public.venue_rental_assets
    WHERE id = ANY(p_asset_ids) AND club_id = p_club_id
    ORDER BY id FOR UPDATE
  LOOP
    IF NOT v_asset.is_active OR v_asset.status <> 'available' THEN
      RAISE EXCEPTION 'ASSET_NOT_AVAILABLE: %', v_asset.asset_code;
    END IF;
    v_idx := v_idx + 1;
    -- Assign full cash deposit to first rental row if multiple items issued together to avoid double-counting held cash
    v_per_asset_deposit := CASE WHEN v_idx = 1 THEN v_deposit ELSE 0 END;

    INSERT INTO public.venue_asset_rentals (
      club_id, asset_id, shift_id, session_id, entry_id, booking_id, court_id,
      renter_user_id, renter_name, collateral_type, deposit_amount_vnd,
      pricing_mode, unit_price_vnd, status, issue_note, issued_by
    ) VALUES (
      p_club_id, v_asset.id, v_shift_id, v_resolved_session_id, p_entry_id, p_booking_id, p_court_id,
      v_entry_user_id, v_renter, v_collat, v_per_asset_deposit,
      v_asset.pricing_mode, v_asset.rental_fee_vnd, 'rented',
      NULLIF(left(btrim(COALESCE(p_note, '')), 300), ''), v_uid
    ) RETURNING * INTO v_rental;

    UPDATE public.venue_rental_assets SET status = 'rented', updated_at = now() WHERE id = v_asset.id;

    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (p_club_id, v_uid, 'venue_asset_rented', 'venue_asset_rental', v_rental.id,
      jsonb_build_object('asset_id', v_asset.id, 'asset_code', v_asset.asset_code, 'renter_name', v_renter, 'collateral_type', v_collat, 'deposit_amount_vnd', v_per_asset_deposit, 'entry_id', p_entry_id));

    v_results := v_results || jsonb_build_array(to_jsonb(v_rental) || jsonb_build_object('asset_code', v_asset.asset_code, 'asset_name', v_asset.name));
  END LOOP;

  IF v_idx = 0 THEN RAISE EXCEPTION 'ASSET_NOT_FOUND'; END IF;
  RETURN jsonb_build_object('ok', true, 'issued_count', v_idx, 'rentals', v_results);
END;
$function$;

REVOKE ALL ON FUNCTION public.issue_venue_asset_rental(uuid, uuid[], text, text, numeric, uuid, uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_venue_asset_rental(uuid, uuid[], text, text, numeric, uuid, uuid, uuid, uuid, text) TO authenticated;

-- 5. RPC: return_and_settle_venue_asset_rental
CREATE OR REPLACE FUNCTION public.return_and_settle_venue_asset_rental(
  p_rental_id uuid,
  p_return_status text DEFAULT 'returned'::text,
  p_damage_fee_vnd numeric DEFAULT 0,
  p_collect_payment boolean DEFAULT false,
  p_payment_method text DEFAULT 'unspecified'::text,
  p_payment_note text DEFAULT NULL::text,
  p_refund_deposit boolean DEFAULT true,
  p_return_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_rental public.venue_asset_rentals%ROWTYPE;
  v_ret_status TEXT := lower(btrim(COALESCE(p_return_status, 'returned')));
  v_method TEXT := lower(btrim(COALESCE(p_payment_method, 'unspecified')));
  v_damage NUMERIC(12,0) := ROUND(GREATEST(COALESCE(p_damage_fee_vnd, 0), 0))::numeric(12,0);
  v_minutes NUMERIC;
  v_rental_fee NUMERIC(12,0) := 0;
  v_next_asset_status TEXT;
  v_shift_id UUID := NULL;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_ret_status NOT IN ('returned', 'damaged', 'lost') THEN RAISE EXCEPTION 'INVALID_RETURN_STATUS'; END IF;
  IF v_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN RAISE EXCEPTION 'INVALID_PAYMENT_METHOD'; END IF;

  SELECT * INTO v_rental FROM public.venue_asset_rentals WHERE id = p_rental_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RENTAL_NOT_FOUND'; END IF;
  IF NOT public._is_venue_host_club(v_rental.club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  PERFORM public._assert_club_venue_feature(v_rental.club_id);

  IF NOT (
    public.has_venue_permission(v_rental.club_id, 'manage_checkin')
    OR public.has_venue_permission(v_rental.club_id, 'collect_payments')
    OR public.has_venue_permission(v_rental.club_id, 'manage_courts')
    OR public.has_venue_permission(v_rental.club_id, 'manage_social_sessions')
  ) THEN RAISE EXCEPTION 'FORBIDDEN_VENUE_STAFF_ONLY'; END IF;

  IF p_collect_payment AND NOT public.has_venue_permission(v_rental.club_id, 'collect_payments') THEN
    RAISE EXCEPTION 'FORBIDDEN_COLLECT_PAYMENTS';
  END IF;

  IF v_rental.status <> 'rented' THEN RAISE EXCEPTION 'RENTAL_ALREADY_RETURNED'; END IF;

  v_minutes := GREATEST(EXTRACT(EPOCH FROM (now() - v_rental.rented_at)) / 60.0, 0);
  IF v_rental.pricing_mode = 'per_hour' THEN
    v_rental_fee := ROUND(CEIL(GREATEST(v_minutes, 30) / 30.0) * (v_rental.unit_price_vnd / 2.0))::numeric(12,0);
  ELSE
    v_rental_fee := ROUND(v_rental.unit_price_vnd)::numeric(12,0);
  END IF;

  v_next_asset_status := CASE v_ret_status
    WHEN 'returned' THEN 'available'
    WHEN 'damaged' THEN 'maintenance'
    ELSE 'lost'
  END;

  v_shift_id := public._get_active_venue_shift_id(v_rental.club_id, v_uid);

  UPDATE public.venue_asset_rentals SET
    status = v_ret_status,
    returned_at = now(),
    rental_fee_total_vnd = v_rental_fee,
    damage_fee_vnd = v_damage,
    deposit_refunded_at = CASE WHEN p_refund_deposit AND deposit_amount_vnd > 0 THEN now() ELSE deposit_refunded_at END,
    payment_status = CASE WHEN p_collect_payment THEN 'paid' ELSE payment_status END,
    payment_method = CASE WHEN p_collect_payment THEN v_method ELSE payment_method END,
    payment_note = CASE WHEN p_collect_payment THEN NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '') ELSE payment_note END,
    paid_recorded_by = CASE WHEN p_collect_payment THEN v_uid ELSE paid_recorded_by END,
    paid_at = CASE WHEN p_collect_payment THEN now() ELSE paid_at END,
    shift_id = CASE WHEN p_collect_payment THEN COALESCE(v_shift_id, shift_id) ELSE COALESCE(shift_id, v_shift_id) END,
    return_note = NULLIF(left(btrim(COALESCE(p_return_note, '')), 300), ''),
    received_by = v_uid,
    updated_at = now()
  WHERE id = p_rental_id RETURNING * INTO v_rental;

  UPDATE public.venue_rental_assets SET status = v_next_asset_status, updated_at = now() WHERE id = v_rental.asset_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (v_rental.club_id, v_uid, 'venue_asset_returned', 'venue_asset_rental', p_rental_id,
    jsonb_build_object('asset_id', v_rental.asset_id, 'return_status', v_ret_status, 'rental_fee_total_vnd', v_rental_fee, 'damage_fee_vnd', v_damage, 'total_due_vnd', v_rental_fee + v_damage, 'payment_collected', p_collect_payment, 'payment_method', v_method, 'deposit_refunded', p_refund_deposit));

  RETURN to_jsonb(v_rental) || jsonb_build_object('total_due_vnd', v_rental_fee + v_damage, 'asset_next_status', v_next_asset_status);
END;
$function$;

REVOKE ALL ON FUNCTION public.return_and_settle_venue_asset_rental(uuid, text, numeric, boolean, text, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_and_settle_venue_asset_rental(uuid, text, numeric, boolean, text, text, boolean, text) TO authenticated;

-- 6. RPC: list_active_venue_rentals_for_entry
CREATE OR REPLACE FUNCTION public.list_active_venue_rentals_for_entry(
  p_entry_id uuid DEFAULT NULL::uuid,
  p_booking_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_club_id UUID := NULL;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_entry_id IS NULL AND p_booking_id IS NULL THEN RETURN '[]'::jsonb; END IF;

  IF p_entry_id IS NOT NULL THEN
    SELECT club_id INTO v_club_id FROM public.social_session_entries WHERE id = p_entry_id;
  ELSIF p_booking_id IS NOT NULL THEN
    SELECT club_id INTO v_club_id FROM public.venue_asset_rentals WHERE booking_id = p_booking_id AND status = 'rented' LIMIT 1;
  END IF;

  IF v_club_id IS NULL THEN RETURN '[]'::jsonb; END IF;
  IF NOT (
    public.is_platform_admin()
    OR public._is_club_owner_or_admin(v_club_id, v_uid)
    OR EXISTS (SELECT 1 FROM public.venue_staff vs WHERE vs.club_id = v_club_id AND vs.user_id = v_uid AND vs.status = 'active')
  ) THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'asset_id', r.asset_id,
    'asset_code', a.asset_code,
    'asset_name', a.name,
    'category', a.category,
    'pricing_mode', r.pricing_mode,
    'unit_price_vnd', r.unit_price_vnd,
    'collateral_type', r.collateral_type,
    'deposit_amount_vnd', r.deposit_amount_vnd,
    'rented_at', r.rented_at,
    'estimated_fee_vnd', CASE
      WHEN r.pricing_mode = 'per_hour' THEN ROUND(CEIL(GREATEST(EXTRACT(EPOCH FROM (now() - r.rented_at)) / 60.0, 30) / 30.0) * (r.unit_price_vnd / 2.0))::numeric(12,0)
      ELSE ROUND(r.unit_price_vnd)::numeric(12,0)
    END
  ) ORDER BY r.rented_at ASC), '[]'::jsonb)
  INTO v_items
  FROM public.venue_asset_rentals r
  JOIN public.venue_rental_assets a ON a.id = r.asset_id
  WHERE r.status = 'rented'
    AND (
      (p_entry_id IS NOT NULL AND r.entry_id = p_entry_id)
      OR (p_booking_id IS NOT NULL AND r.booking_id = p_booking_id)
    );

  RETURN v_items;
END;
$function$;

REVOKE ALL ON FUNCTION public.list_active_venue_rentals_for_entry(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_active_venue_rentals_for_entry(uuid, uuid) TO authenticated;

-- 7. RPC: list_club_venue_rentals (Read-only allowed when Pro expired)
CREATE OR REPLACE FUNCTION public.list_club_venue_rentals(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_is_staff BOOLEAN := false;
  v_has_feature BOOLEAN := false;
  v_assets JSONB := '[]'::jsonb;
  v_active JSONB := '[]'::jsonb;
  v_recent JSONB := '[]'::jsonb;
  v_active_count INT := 0;
  v_available_count INT := 0;
  v_overdue_3h INT := 0;
  v_deposits_held NUMERIC(14,0) := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  v_is_staff := public.is_platform_admin()
    OR public._is_club_owner_or_admin(p_club_id, v_uid)
    OR EXISTS (SELECT 1 FROM public.venue_staff vs WHERE vs.club_id = p_club_id AND vs.user_id = v_uid AND vs.status = 'active');
  IF NOT v_is_staff THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY'; END IF;
  v_has_feature := public.has_club_feature(p_club_id, 'venue_court_management');

  SELECT
    COUNT(*) FILTER (WHERE is_active AND status = 'available')::int,
    COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.asset_code ASC), '[]'::jsonb)
  INTO v_available_count, v_assets
  FROM public.venue_rental_assets a WHERE a.club_id = p_club_id;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE r.rented_at < now() - interval '3 hours')::int,
    COALESCE(SUM(r.deposit_amount_vnd) FILTER (WHERE r.deposit_refunded_at IS NULL), 0)::numeric(14,0),
    COALESCE(jsonb_agg(jsonb_build_object(
      'id', r.id, 'asset_id', r.asset_id, 'asset_code', a.asset_code, 'asset_name', a.name, 'category', a.category,
      'entry_id', r.entry_id, 'session_id', r.session_id, 'court_id', r.court_id,
      'court_name', c.name, 'renter_name', r.renter_name,
      'collateral_type', r.collateral_type, 'deposit_amount_vnd', r.deposit_amount_vnd,
      'pricing_mode', r.pricing_mode, 'unit_price_vnd', r.unit_price_vnd,
      'rented_at', r.rented_at, 'issue_note', r.issue_note,
      'estimated_fee_vnd', CASE
        WHEN r.pricing_mode = 'per_hour' THEN ROUND(CEIL(GREATEST(EXTRACT(EPOCH FROM (now() - r.rented_at)) / 60.0, 30) / 30.0) * (r.unit_price_vnd / 2.0))::numeric(12,0)
        ELSE ROUND(r.unit_price_vnd)::numeric(12,0)
      END,
      'is_overdue_3h', (r.rented_at < now() - interval '3 hours')
    ) ORDER BY r.rented_at ASC), '[]'::jsonb)
  INTO v_active_count, v_overdue_3h, v_deposits_held, v_active
  FROM public.venue_asset_rentals r
  JOIN public.venue_rental_assets a ON a.id = r.asset_id
  LEFT JOIN public.club_courts c ON c.id = r.court_id
  WHERE r.club_id = p_club_id AND r.status = 'rented';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id, 'asset_code', a.asset_code, 'asset_name', a.name, 'renter_name', r.renter_name,
    'collateral_type', r.collateral_type, 'status', r.status,
    'rented_at', r.rented_at, 'returned_at', r.returned_at,
    'rental_fee_total_vnd', r.rental_fee_total_vnd, 'damage_fee_vnd', r.damage_fee_vnd,
    'payment_status', r.payment_status, 'payment_method', r.payment_method, 'return_note', r.return_note
  ) ORDER BY r.returned_at DESC NULLS LAST), '[]'::jsonb)
  INTO v_recent
  FROM (SELECT * FROM public.venue_asset_rentals WHERE club_id = p_club_id AND status <> 'rented' ORDER BY returned_at DESC NULLS LAST LIMIT 40) r
  JOIN public.venue_rental_assets a ON a.id = r.asset_id;

  RETURN jsonb_build_object(
    'is_read_only', (NOT v_has_feature),
    'summary', jsonb_build_object(
      'active_count', v_active_count,
      'available_count', v_available_count,
      'overdue_3h_count', v_overdue_3h,
      'active_cash_deposits_held_vnd', v_deposits_held
    ),
    'assets', v_assets,
    'active_rentals', v_active,
    'recent_rentals', v_recent
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.list_club_venue_rentals(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_club_venue_rentals(uuid) TO authenticated;

-- 8. Update update_venue_transaction_payment to support 'asset_rental'
CREATE OR REPLACE FUNCTION public.update_venue_transaction_payment(
  p_club_id uuid, p_source_type text, p_record_id uuid, p_payment_method text, p_payment_note text DEFAULT NULL::text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid()); v_source TEXT := lower(btrim(COALESCE(p_source_type, '')));
  v_method TEXT := lower(btrim(COALESCE(p_payment_method, ''))); v_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
  v_old_method TEXT; v_old_note TEXT; v_old_status TEXT; v_active_shift_id UUID;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'collect_payments') THEN RAISE EXCEPTION 'FORBIDDEN_COLLECT_PAYMENTS'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF v_source NOT IN ('social_ticket', 'canteen_order', 'court_booking', 'asset_rental') THEN RAISE EXCEPTION 'INVALID_SOURCE_TYPE'; END IF;
  IF v_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN RAISE EXCEPTION 'INVALID_PAYMENT_METHOD'; END IF;
  v_active_shift_id := public._get_active_venue_shift_id(p_club_id, v_uid);
  IF v_source = 'social_ticket' THEN
    SELECT payment_status, payment_method, payment_note INTO v_old_status, v_old_method, v_old_note FROM public.social_session_entries WHERE id = p_record_id AND club_id = p_club_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_NOT_FOUND'; END IF;
    IF v_old_status <> 'paid' THEN RAISE EXCEPTION 'TRANSACTION_NOT_PAID'; END IF;
    UPDATE public.social_session_entries SET payment_method = v_method, payment_note = v_note, paid_recorded_by = COALESCE(paid_recorded_by, v_uid), shift_id = COALESCE(shift_id, v_active_shift_id) WHERE id = p_record_id AND club_id = p_club_id;
  ELSIF v_source = 'canteen_order' THEN
    SELECT payment_status, payment_method, payment_note INTO v_old_status, v_old_method, v_old_note FROM public.social_drink_orders WHERE id = p_record_id AND club_id = p_club_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_NOT_FOUND'; END IF;
    IF v_old_status <> 'paid' THEN RAISE EXCEPTION 'TRANSACTION_NOT_PAID'; END IF;
    UPDATE public.social_drink_orders SET payment_method = v_method, payment_note = v_note, paid_recorded_by = COALESCE(paid_recorded_by, v_uid), shift_id = COALESCE(shift_id, v_active_shift_id), updated_at = now() WHERE id = p_record_id AND club_id = p_club_id;
  ELSIF v_source = 'asset_rental' THEN
    SELECT payment_status, payment_method, payment_note INTO v_old_status, v_old_method, v_old_note FROM public.venue_asset_rentals WHERE id = p_record_id AND club_id = p_club_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RECORD_NOT_FOUND'; END IF;
    IF v_old_status <> 'paid' THEN RAISE EXCEPTION 'TRANSACTION_NOT_PAID'; END IF;
    UPDATE public.venue_asset_rentals SET payment_method = v_method, payment_note = v_note, paid_recorded_by = COALESCE(paid_recorded_by, v_uid), shift_id = COALESCE(shift_id, v_active_shift_id), updated_at = now() WHERE id = p_record_id AND club_id = p_club_id;
  ELSIF v_source = 'court_booking' THEN
    IF to_regclass('public.court_bookings') IS NULL THEN RAISE EXCEPTION 'COURT_BOOKINGS_NOT_ENABLED'; END IF;
    EXECUTE 'SELECT payment_status, payment_method, payment_note FROM public.court_bookings WHERE id = $1 AND club_id = $2 FOR UPDATE' INTO v_old_status, v_old_method, v_old_note USING p_record_id, p_club_id;
    IF v_old_status IS NULL THEN RAISE EXCEPTION 'RECORD_NOT_FOUND'; END IF;
    IF v_old_status <> 'paid' THEN RAISE EXCEPTION 'TRANSACTION_NOT_PAID'; END IF;
    EXECUTE 'UPDATE public.court_bookings SET payment_method = $1, payment_note = $2, paid_recorded_by = COALESCE(paid_recorded_by, $5), shift_id = COALESCE(shift_id, $6), updated_at = now() WHERE id = $3 AND club_id = $4' USING v_method, v_note, p_record_id, p_club_id, v_uid, v_active_shift_id;
  END IF;
  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details) VALUES (p_club_id, v_uid, 'venue_transaction_payment_updated', v_source, p_record_id, jsonb_build_object('source_type', v_source, 'old_payment_method', v_old_method, 'new_payment_method', v_method, 'old_payment_note', v_old_note, 'new_payment_note', v_note));
  RETURN jsonb_build_object('ok', true, 'source_type', v_source, 'record_id', p_record_id, 'payment_method', v_method, 'payment_note', v_note);
END;
$function$;

-- 9. Update get_venue_shift_live_summary to include paid asset rentals & deposits held
CREATE OR REPLACE FUNCTION public.get_venue_shift_live_summary(p_shift_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid()); v_shift public.venue_staff_shifts%ROWTYPE;
  v_cash_entries NUMERIC(12,0) := 0; v_transfer_entries NUMERIC(12,0) := 0; v_tx_entries INT := 0;
  v_cash_drinks NUMERIC(12,0) := 0; v_transfer_drinks NUMERIC(12,0) := 0; v_tx_drinks INT := 0;
  v_cash_rentals NUMERIC(12,0) := 0; v_transfer_rentals NUMERIC(12,0) := 0; v_tx_rentals INT := 0; v_rental_total NUMERIC(12,0) := 0;
  v_active_rentals_count INT := 0; v_active_deposits_held NUMERIC(14,0) := 0;
  v_cash_bookings NUMERIC(12,0) := 0; v_transfer_bookings NUMERIC(12,0) := 0; v_tx_bookings INT := 0;
  v_cash_in NUMERIC(12,0) := 0; v_cash_out NUMERIC(12,0) := 0; v_orders_served INT := 0;
  v_total_cash_collected NUMERIC(12,0) := 0; v_total_transfer_collected NUMERIC(12,0) := 0; v_expected_cash NUMERIC(12,0) := 0;
  v_movements JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_shift FROM public.venue_staff_shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIFT_NOT_FOUND'; END IF;
  IF v_shift.user_id <> v_uid AND NOT public.has_venue_permission(v_shift.club_id, 'view_revenue_reports') AND NOT public.has_venue_permission(v_shift.club_id, 'manage_staff') THEN
    RAISE EXCEPTION 'FORBIDDEN_SHIFT_ACCESS';
  END IF;
  SELECT COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'cash'), 0)::numeric(12,0), COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'bank_transfer'), 0)::numeric(12,0), COUNT(*)::int
  INTO v_cash_entries, v_transfer_entries, v_tx_entries
  FROM public.social_session_entries e
  WHERE e.club_id = v_shift.club_id AND e.payment_status = 'paid' AND e.checkin_status NOT IN ('cancelled', 'no_show')
    AND (e.shift_id = v_shift.id OR (e.shift_id IS NULL AND e.paid_recorded_by = v_shift.user_id AND e.paid_at IS NOT NULL AND e.paid_at >= v_shift.clock_in_at AND e.paid_at <= COALESCE(v_shift.clock_out_at, now())));
  SELECT COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'cash'), 0)::numeric(12,0), COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'bank_transfer'), 0)::numeric(12,0), COUNT(*)::int
  INTO v_cash_drinks, v_transfer_drinks, v_tx_drinks
  FROM public.social_drink_orders o
  WHERE o.club_id = v_shift.club_id AND o.status <> 'cancelled' AND o.payment_status = 'paid'
    AND ((o.shift_id = v_shift.id AND (o.paid_recorded_by = v_shift.user_id OR o.paid_recorded_by IS NULL)) OR (o.shift_id IS NULL AND o.paid_recorded_by = v_shift.user_id AND o.paid_at IS NOT NULL AND o.paid_at >= v_shift.clock_in_at AND o.paid_at <= COALESCE(v_shift.clock_out_at, now())));
  SELECT COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd) FILTER (WHERE r.payment_method = 'cash'), 0)::numeric(12,0),
         COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd) FILTER (WHERE r.payment_method = 'bank_transfer'), 0)::numeric(12,0),
         COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd), 0)::numeric(12,0),
         COUNT(*)::int
  INTO v_cash_rentals, v_transfer_rentals, v_rental_total, v_tx_rentals
  FROM public.venue_asset_rentals r
  WHERE r.club_id = v_shift.club_id AND r.payment_status = 'paid'
    AND ((r.shift_id = v_shift.id AND (r.paid_recorded_by = v_shift.user_id OR r.paid_recorded_by IS NULL)) OR (r.shift_id IS NULL AND r.paid_recorded_by = v_shift.user_id AND r.paid_at IS NOT NULL AND r.paid_at >= v_shift.clock_in_at AND r.paid_at <= COALESCE(v_shift.clock_out_at, now())));
  SELECT COUNT(*)::int, COALESCE(SUM(r.deposit_amount_vnd) FILTER (WHERE r.deposit_refunded_at IS NULL), 0)::numeric(14,0)
  INTO v_active_rentals_count, v_active_deposits_held
  FROM public.venue_asset_rentals r WHERE r.club_id = v_shift.club_id AND r.status = 'rented';
  SELECT COUNT(*)::int INTO v_orders_served FROM public.social_drink_orders o
  WHERE o.club_id = v_shift.club_id AND o.status = 'delivered' AND o.served_by = v_shift.user_id
    AND (o.shift_id = v_shift.id OR (COALESCE(o.served_at, o.delivered_at) >= v_shift.clock_in_at AND COALESCE(o.served_at, o.delivered_at) <= COALESCE(v_shift.clock_out_at, now())));
  IF to_regclass('public.court_bookings') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE(SUM(total_amount_vnd) FILTER (WHERE payment_method = ''cash''), 0)::numeric(12,0), COALESCE(SUM(total_amount_vnd) FILTER (WHERE payment_method = ''bank_transfer''), 0)::numeric(12,0), COUNT(*)::int FROM public.court_bookings WHERE club_id = $1 AND payment_status = ''paid'' AND (shift_id = $2 OR (shift_id IS NULL AND paid_recorded_by = $3 AND paid_at IS NOT NULL AND paid_at >= $4 AND paid_at <= COALESCE($5, now())))'
    INTO v_cash_bookings, v_transfer_bookings, v_tx_bookings USING v_shift.club_id, v_shift.id, v_shift.user_id, v_shift.clock_in_at, v_shift.clock_out_at;
  END IF;
  SELECT COALESCE(SUM(m.amount_vnd) FILTER (WHERE m.direction = 'cash_in'), 0)::numeric(12,0), COALESCE(SUM(m.amount_vnd) FILTER (WHERE m.direction = 'cash_out'), 0)::numeric(12,0),
         COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'amount_vnd', m.amount_vnd, 'category', m.category, 'note', m.note, 'created_by', m.created_by, 'created_at', m.created_at) ORDER BY m.created_at DESC), '[]'::jsonb)
  INTO v_cash_in, v_cash_out, v_movements FROM public.venue_shift_cash_movements m WHERE m.shift_id = v_shift.id;
  v_total_cash_collected := v_cash_entries + v_cash_drinks + v_cash_rentals + v_cash_bookings;
  v_total_transfer_collected := v_transfer_entries + v_transfer_drinks + v_transfer_rentals + v_transfer_bookings;
  v_expected_cash := v_shift.opening_cash_vnd + v_total_cash_collected + v_cash_in - v_cash_out;
  RETURN jsonb_build_object(
    'shift_id', v_shift.id, 'club_id', v_shift.club_id, 'user_id', v_shift.user_id, 'role_snapshot', v_shift.role_snapshot,
    'status', v_shift.status, 'clock_in_at', v_shift.clock_in_at, 'clock_out_at', v_shift.clock_out_at,
    'opening_cash_vnd', v_shift.opening_cash_vnd, 'cash_collected_vnd', v_total_cash_collected, 'bank_transfer_collected_vnd', v_total_transfer_collected,
    'rental_total', v_rental_total, 'rental_cash', v_cash_rentals, 'rental_transfer', v_transfer_rentals,
    'active_rentals_count', v_active_rentals_count, 'active_cash_deposits_held_vnd', v_active_deposits_held,
    'cash_in_vnd', v_cash_in, 'cash_out_vnd', v_cash_out, 'expected_cash_vnd', v_expected_cash,
    'counted_cash_vnd', v_shift.counted_cash_vnd, 'cash_variance_vnd', v_shift.cash_variance_vnd, 'handover_note', v_shift.handover_note,
    'orders_served_count', v_orders_served, 'transactions_count', (v_tx_entries + v_tx_drinks + v_tx_rentals + v_tx_bookings), 'movements', v_movements
  );
END;
$function$;

-- 10. Update get_club_venue_revenue_summary (preserves Wave 1 COGS/shrinkage + adds Wave 2 asset rentals)
CREATE OR REPLACE FUNCTION public.get_club_venue_revenue_summary(p_club_id uuid, p_from_date date, p_to_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid()); v_from DATE := COALESCE(p_from_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 30); v_to DATE := COALESCE(p_to_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_has_feature BOOLEAN := false; v_has_history BOOLEAN := false; v_sessions JSONB := '[]'::jsonb; v_top_items JSONB := '[]'::jsonb; v_transactions JSONB := '[]'::jsonb; v_by_staff JSONB := '[]'::jsonb;
  v_tickets_paid NUMERIC(14,0) := 0; v_tickets_unpaid NUMERIC(14,0) := 0; v_social_cash NUMERIC(14,0) := 0; v_social_transfer NUMERIC(14,0) := 0; v_social_unspecified NUMERIC(14,0) := 0;
  v_member_entries INT := 0; v_guest_entries INT := 0;
  v_canteen_paid NUMERIC(14,0) := 0; v_canteen_unpaid NUMERIC(14,0) := 0; v_canteen_cash NUMERIC(14,0) := 0; v_canteen_transfer NUMERIC(14,0) := 0; v_canteen_unspecified NUMERIC(14,0) := 0; v_canteen_orders INT := 0;
  v_canteen_cogs NUMERIC(14,0) := 0; v_shrinkage_vnd NUMERIC(14,0) := 0; v_low_stock_count INT := 0; v_neg_stock_count INT := 0;
  v_rental_total NUMERIC(14,0) := 0; v_rental_cash NUMERIC(14,0) := 0; v_rental_transfer NUMERIC(14,0) := 0; v_rental_unspecified NUMERIC(14,0) := 0;
  v_active_rentals_count INT := 0; v_active_deposits_held NUMERIC(14,0) := 0;
  v_booking_paid NUMERIC(14,0) := 0; v_booking_cash NUMERIC(14,0) := 0; v_booking_transfer NUMERIC(14,0) := 0; v_booking_unspecified NUMERIC(14,0) := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'view_revenue_reports') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY'; END IF;
  v_has_feature := public.has_club_feature(p_club_id, 'venue_court_management');
  SELECT EXISTS (SELECT 1 FROM public.social_sessions s WHERE s.club_id = p_club_id) OR EXISTS (SELECT 1 FROM public.venue_asset_rentals r WHERE r.club_id = p_club_id) INTO v_has_history;
  IF NOT (v_has_feature OR v_has_history) THEN RAISE EXCEPTION 'FEATURE_REQUIRES_PRO'; END IF;
  WITH sess AS (SELECT s.id, s.title, s.session_date, s.start_time, s.end_time, s.status FROM public.social_sessions s WHERE s.club_id = p_club_id AND s.session_date BETWEEN v_from AND v_to),
  ticket_agg AS (
    SELECT e.session_id, COUNT(*)::INT AS entries_count, COUNT(*) FILTER (WHERE NOT e.is_guest)::INT AS member_count, COUNT(*) FILTER (WHERE e.is_guest)::INT AS guest_count,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid'), 0)::NUMERIC(14,0) AS tickets_paid,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid' AND e.payment_method = 'cash'), 0)::NUMERIC(14,0) AS tickets_cash,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid' AND e.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS tickets_transfer,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid' AND e.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0) AS tickets_unspecified,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status IN ('unpaid', 'pending_review')), 0)::NUMERIC(14,0) AS tickets_unpaid
    FROM public.social_session_entries e JOIN sess s ON s.id = e.session_id WHERE e.checkin_status NOT IN ('cancelled', 'no_show') GROUP BY e.session_id
  ),
  drink_agg AS (
    SELECT o.session_id,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid'), 0)::NUMERIC(14,0) AS canteen_paid,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'cash'), 0)::NUMERIC(14,0) AS canteen_cash,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS canteen_transfer,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0) AS canteen_unspecified,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status <> 'paid' AND o.payment_status <> 'waived'), 0)::NUMERIC(14,0) AS canteen_unpaid
    FROM public.social_drink_orders o JOIN sess s ON s.id = o.session_id WHERE o.status <> 'cancelled' GROUP BY o.session_id
  ),
  synced AS (SELECT tx.source_social_session_id AS session_id, tx.id AS tx_id FROM public.club_finance_transactions tx WHERE tx.club_id = p_club_id AND tx.source_social_session_id IS NOT NULL AND tx.status NOT IN ('rejected', 'reversed'))
  SELECT COALESCE(SUM(COALESCE(ta.tickets_paid, 0)), 0)::NUMERIC(14,0), COALESCE(SUM(COALESCE(ta.tickets_unpaid, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.tickets_cash, 0)), 0)::NUMERIC(14,0), COALESCE(SUM(COALESCE(ta.tickets_transfer, 0)), 0)::NUMERIC(14,0), COALESCE(SUM(COALESCE(ta.tickets_unspecified, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.member_count, 0)), 0)::INT, COALESCE(SUM(COALESCE(ta.guest_count, 0)), 0)::INT,
    COALESCE(jsonb_agg(jsonb_build_object(
      'session_id', s.id, 'title', s.title, 'session_date', s.session_date, 'start_time', to_char(s.start_time, 'HH24:MI'), 'end_time', to_char(s.end_time, 'HH24:MI'),
      'status', s.status, 'entries_count', COALESCE(ta.entries_count, 0),
      'tickets_paid_vnd', COALESCE(ta.tickets_paid, 0), 'tickets_unpaid_vnd', COALESCE(ta.tickets_unpaid, 0),
      'canteen_paid_vnd', COALESCE(da.canteen_paid, 0), 'canteen_unpaid_vnd', COALESCE(da.canteen_unpaid, 0),
      'total_collected_vnd', COALESCE(ta.tickets_paid, 0) + COALESCE(da.canteen_paid, 0),
      'cash_total_vnd', COALESCE(ta.tickets_cash, 0) + COALESCE(da.canteen_cash, 0),
      'bank_transfer_total_vnd', COALESCE(ta.tickets_transfer, 0) + COALESCE(da.canteen_transfer, 0),
      'unspecified_total_vnd', COALESCE(ta.tickets_unspecified, 0) + COALESCE(da.canteen_unspecified, 0),
      'synced_to_ledger', (sy.tx_id IS NOT NULL), 'ledger_transaction_id', sy.tx_id
    ) ORDER BY s.session_date DESC, s.start_time DESC), '[]'::jsonb)
  INTO v_tickets_paid, v_tickets_unpaid, v_social_cash, v_social_transfer, v_social_unspecified, v_member_entries, v_guest_entries, v_sessions
  FROM sess s LEFT JOIN ticket_agg ta ON ta.session_id = s.id LEFT JOIN drink_agg da ON da.session_id = s.id LEFT JOIN synced sy ON sy.session_id = s.id;
  SELECT COUNT(*)::INT,
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'cash'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status <> 'paid' AND o.payment_status <> 'waived'), 0)::NUMERIC(14,0)
  INTO v_canteen_orders, v_canteen_paid, v_canteen_cash, v_canteen_transfer, v_canteen_unspecified, v_canteen_unpaid
  FROM public.social_drink_orders o WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;
  SELECT COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost_snapshot, 0)), 0)::NUMERIC(14,0) INTO v_canteen_cogs
  FROM public.social_drink_order_items oi JOIN public.social_drink_orders o ON o.id = oi.order_id
  WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND o.payment_status = 'paid' AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;
  SELECT COALESCE(SUM(ABS(sm.qty_delta) * COALESCE(sm.unit_cost_vnd, 0)), 0)::NUMERIC(14,0) INTO v_shrinkage_vnd
  FROM public.club_canteen_stock_movements sm
  WHERE sm.club_id = p_club_id AND (sm.movement_type = 'damage_loss' OR (sm.movement_type = 'shift_count_adjust' AND sm.qty_delta < 0))
    AND (sm.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;
  SELECT COUNT(*) FILTER (WHERE track_inventory AND is_active AND stock_qty >= 0 AND stock_qty <= low_stock_threshold)::INT,
         COUNT(*) FILTER (WHERE track_inventory AND is_active AND stock_qty < 0)::INT
  INTO v_low_stock_count, v_neg_stock_count FROM public.club_canteen_items WHERE club_id = p_club_id;
  SELECT COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd), 0)::NUMERIC(14,0),
         COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd) FILTER (WHERE r.payment_method = 'cash'), 0)::NUMERIC(14,0),
         COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd) FILTER (WHERE r.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0),
         COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd) FILTER (WHERE r.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0)
  INTO v_rental_total, v_rental_cash, v_rental_transfer, v_rental_unspecified
  FROM public.venue_asset_rentals r
  WHERE r.club_id = p_club_id AND r.payment_status = 'paid'
    AND (COALESCE(r.paid_at, r.returned_at, r.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;
  SELECT COUNT(*)::int, COALESCE(SUM(r.deposit_amount_vnd) FILTER (WHERE r.deposit_refunded_at IS NULL), 0)::numeric(14,0)
  INTO v_active_rentals_count, v_active_deposits_held
  FROM public.venue_asset_rentals r WHERE r.club_id = p_club_id AND r.status = 'rented';
  SELECT COALESCE(jsonb_agg(jsonb_build_object('item_name', t.item_name, 'qty', t.qty, 'revenue_vnd', t.revenue_vnd) ORDER BY t.qty DESC, t.revenue_vnd DESC), '[]'::jsonb) INTO v_top_items
  FROM (SELECT oi.item_name_snapshot AS item_name, SUM(oi.quantity)::INT AS qty, SUM(oi.line_total_vnd)::NUMERIC(14,0) AS revenue_vnd FROM public.social_drink_order_items oi JOIN public.social_drink_orders o ON o.id = oi.order_id WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to GROUP BY oi.item_name_snapshot ORDER BY qty DESC, revenue_vnd DESC LIMIT 5) t;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('source_type', tx.source_type, 'record_id', tx.record_id, 'session_id', tx.session_id, 'session_title', tx.session_title, 'customer_name', tx.customer_name, 'description', tx.description, 'amount_vnd', tx.amount_vnd, 'payment_method', tx.payment_method, 'payment_note', tx.payment_note, 'recorded_by_name', tx.recorded_by_name, 'occurred_at', tx.occurred_at) ORDER BY tx.occurred_at DESC), '[]'::jsonb)
  INTO v_transactions FROM (
    (SELECT 'social_ticket'::text AS source_type, e.id AS record_id, e.session_id, s.title AS session_title, e.display_name AS customer_name, CASE WHEN e.is_guest THEN 'Vé khách lẻ' ELSE 'Vé thành viên' END AS description, e.fee_amount::NUMERIC(14,0) AS amount_vnd, e.payment_method, e.payment_note, (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), '')) FROM public.profiles p WHERE p.id = e.paid_recorded_by) AS recorded_by_name, COALESCE(e.paid_at, e.checked_in_at, e.created_at) AS occurred_at FROM public.social_session_entries e JOIN public.social_sessions s ON s.id = e.session_id WHERE e.club_id = p_club_id AND s.session_date BETWEEN v_from AND v_to AND e.checkin_status NOT IN ('cancelled', 'no_show') AND e.payment_status = 'paid' AND e.fee_amount > 0)
    UNION ALL
    (SELECT 'canteen_order'::text AS source_type, o.id AS record_id, o.session_id, COALESCE(s.title, CASE WHEN o.order_source = 'water_match' THEN 'Kèo Nước' ELSE 'Khách vãng lai' END) AS session_title, o.customer_name, COALESCE((SELECT string_agg(oi.quantity::text || '× ' || oi.item_name_snapshot, ', ') FROM public.social_drink_order_items oi WHERE oi.order_id = o.id), 'Đơn quầy nước') AS description, o.total_amount_vnd::NUMERIC(14,0) AS amount_vnd, o.payment_method, o.payment_note, (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), '')) FROM public.profiles p WHERE p.id = COALESCE(o.paid_recorded_by, o.served_by)) AS recorded_by_name, COALESCE(o.paid_at, o.created_at) AS occurred_at FROM public.social_drink_orders o LEFT JOIN public.social_sessions s ON s.id = o.session_id WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND o.payment_status = 'paid' AND o.total_amount_vnd > 0 AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to)
    UNION ALL
    (SELECT 'asset_rental'::text AS source_type, r.id AS record_id, r.session_id, COALESCE(s.title, 'Cho thuê đồ') AS session_title, r.renter_name AS customer_name, a.asset_code || ' • ' || a.name AS description, (r.rental_fee_total_vnd + r.damage_fee_vnd)::NUMERIC(14,0) AS amount_vnd, r.payment_method, r.payment_note, (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), '')) FROM public.profiles p WHERE p.id = COALESCE(r.paid_recorded_by, r.received_by)) AS recorded_by_name, COALESCE(r.paid_at, r.returned_at, r.created_at) AS occurred_at FROM public.venue_asset_rentals r JOIN public.venue_rental_assets a ON a.id = r.asset_id LEFT JOIN public.social_sessions s ON s.id = r.session_id WHERE r.club_id = p_club_id AND r.payment_status = 'paid' AND (r.rental_fee_total_vnd + r.damage_fee_vnd) > 0 AND (COALESCE(r.paid_at, r.returned_at, r.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to)
    ORDER BY occurred_at DESC LIMIT 200
  ) tx;
  WITH collected AS (
    SELECT e.paid_recorded_by AS user_id, COUNT(*)::INT AS tx_count, COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'cash'), 0)::NUMERIC(14,0) AS cash_vnd, COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS transfer_vnd, COALESCE(SUM(e.fee_amount), 0)::NUMERIC(14,0) AS total_vnd
    FROM public.social_session_entries e JOIN public.social_sessions s ON s.id = e.session_id WHERE e.club_id = p_club_id AND s.session_date BETWEEN v_from AND v_to AND e.checkin_status NOT IN ('cancelled', 'no_show') AND e.payment_status = 'paid' AND e.paid_recorded_by IS NOT NULL GROUP BY e.paid_recorded_by
    UNION ALL
    SELECT COALESCE(o.paid_recorded_by, o.served_by) AS user_id, COUNT(*)::INT AS tx_count, COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'cash'), 0)::NUMERIC(14,0) AS cash_vnd, COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS transfer_vnd, COALESCE(SUM(o.total_amount_vnd), 0)::NUMERIC(14,0) AS total_vnd
    FROM public.social_drink_orders o WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND o.payment_status = 'paid' AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to AND COALESCE(o.paid_recorded_by, o.served_by) IS NOT NULL GROUP BY COALESCE(o.paid_recorded_by, o.served_by)
    UNION ALL
    SELECT COALESCE(r.paid_recorded_by, r.received_by) AS user_id, COUNT(*)::INT AS tx_count, COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd) FILTER (WHERE r.payment_method = 'cash'), 0)::NUMERIC(14,0) AS cash_vnd, COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd) FILTER (WHERE r.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS transfer_vnd, COALESCE(SUM(r.rental_fee_total_vnd + r.damage_fee_vnd), 0)::NUMERIC(14,0) AS total_vnd
    FROM public.venue_asset_rentals r WHERE r.club_id = p_club_id AND r.payment_status = 'paid' AND (COALESCE(r.paid_at, r.returned_at, r.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to AND COALESCE(r.paid_recorded_by, r.received_by) IS NOT NULL GROUP BY COALESCE(r.paid_recorded_by, r.received_by)
  ),
  served AS (SELECT o.served_by AS user_id, COUNT(*)::INT AS orders_served FROM public.social_drink_orders o WHERE o.club_id = p_club_id AND o.status = 'delivered' AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to AND o.served_by IS NOT NULL GROUP BY o.served_by),
  staff_ids AS (SELECT user_id FROM collected UNION SELECT user_id FROM served)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', si.user_id, 'staff_name', COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên'), 'transactions_count', COALESCE(ca.tx_count, 0), 'cash_collected_vnd', COALESCE(ca.cash_vnd, 0), 'bank_transfer_collected_vnd', COALESCE(ca.transfer_vnd, 0), 'total_collected_vnd', COALESCE(ca.total_vnd, 0), 'orders_served_count', COALESCE(sv.orders_served, 0)) ORDER BY COALESCE(ca.total_vnd, 0) DESC, COALESCE(sv.orders_served, 0) DESC), '[]'::jsonb)
  INTO v_by_staff FROM staff_ids si JOIN public.profiles p ON p.id = si.user_id
  LEFT JOIN (SELECT user_id, SUM(tx_count)::INT AS tx_count, SUM(cash_vnd)::NUMERIC(14,0) AS cash_vnd, SUM(transfer_vnd)::NUMERIC(14,0) AS transfer_vnd, SUM(total_vnd)::NUMERIC(14,0) AS total_vnd FROM collected GROUP BY user_id) ca ON ca.user_id = si.user_id
  LEFT JOIN served sv ON sv.user_id = si.user_id;
  RETURN jsonb_build_object(
    'from_date', v_from, 'to_date', v_to, 'is_read_only', (NOT v_has_feature),
    'totals', jsonb_build_object(
      'total_collected_vnd', v_tickets_paid + v_canteen_paid + v_rental_total + v_booking_paid,
      'social_tickets_paid_vnd', v_tickets_paid, 'social_tickets_unpaid_vnd', v_tickets_unpaid,
      'social_member_entries', v_member_entries, 'social_guest_entries', v_guest_entries,
      'canteen_paid_vnd', v_canteen_paid, 'canteen_unpaid_vnd', v_canteen_unpaid, 'canteen_orders_count', v_canteen_orders,
      'canteen_cogs_vnd', v_canteen_cogs, 'canteen_gross_profit_vnd', (v_canteen_paid - v_canteen_cogs),
      'inventory_shrinkage_vnd', v_shrinkage_vnd, 'low_stock_items_count', v_low_stock_count, 'negative_stock_items_count', v_neg_stock_count,
      'rental_total', v_rental_total, 'rental_cash', v_rental_cash, 'rental_transfer', v_rental_transfer, 'rental_unspecified', v_rental_unspecified,
      'active_rentals_count', v_active_rentals_count, 'active_cash_deposits_held_vnd', v_active_deposits_held,
      'court_bookings_revenue_vnd', v_booking_paid, 'total_unpaid_vnd', v_tickets_unpaid + v_canteen_unpaid
    ),
    'payment_breakdown', jsonb_build_object(
      'cash_total_vnd', v_social_cash + v_canteen_cash + v_rental_cash + v_booking_cash,
      'bank_transfer_total_vnd', v_social_transfer + v_canteen_transfer + v_rental_transfer + v_booking_transfer,
      'unspecified_total_vnd', v_social_unspecified + v_canteen_unspecified + v_rental_unspecified + v_booking_unspecified,
      'social_cash_vnd', v_social_cash, 'social_transfer_vnd', v_social_transfer, 'social_unspecified_vnd', v_social_unspecified,
      'canteen_cash_vnd', v_canteen_cash, 'canteen_transfer_vnd', v_canteen_transfer, 'canteen_unspecified_vnd', v_canteen_unspecified,
      'rental_cash_vnd', v_rental_cash, 'rental_transfer_vnd', v_rental_transfer, 'rental_unspecified_vnd', v_rental_unspecified,
      'booking_cash_vnd', v_booking_cash, 'booking_transfer_vnd', v_booking_transfer, 'booking_unspecified_vnd', v_booking_unspecified
    ),
    'top_canteen_items', v_top_items, 'sessions', v_sessions, 'transactions', v_transactions, 'by_staff', v_by_staff
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
