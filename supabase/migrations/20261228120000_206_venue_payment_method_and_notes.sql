-- Migration 206: Venue Payment Methods (Cash / Bank Transfer / Unspecified), Cashier Notes & Revenue Reconciliation
-- 100% additive-only migration. Preserves all existing data and guards court_bookings (not yet created).

-- 1. Columns on social_session_entries
ALTER TABLE public.social_session_entries
  ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'unspecified',
  ADD COLUMN IF NOT EXISTS payment_note TEXT,
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS paid_recorded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'social_session_entries_payment_method_check'
      AND conrelid = 'public.social_session_entries'::regclass
  ) THEN
    ALTER TABLE public.social_session_entries
      ADD CONSTRAINT social_session_entries_payment_method_check
      CHECK (payment_method IN ('cash', 'bank_transfer', 'unspecified'));
  END IF;
END $$;

-- 2. Columns & backfill on social_drink_orders
ALTER TABLE public.social_drink_orders
  ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'unspecified',
  ADD COLUMN IF NOT EXISTS payment_note TEXT,
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'social_drink_orders_payment_method_check'
      AND conrelid = 'public.social_drink_orders'::regclass
  ) THEN
    ALTER TABLE public.social_drink_orders
      ADD CONSTRAINT social_drink_orders_payment_method_check
      CHECK (payment_method IN ('cash', 'bank_transfer', 'unspecified'));
  END IF;
END $$;

UPDATE public.social_drink_orders
SET payment_method = CASE payment_mode
  WHEN 'cash_on_delivery' THEN 'cash'
  WHEN 'transfer_now' THEN 'bank_transfer'
  ELSE 'unspecified'
END
WHERE payment_status = 'paid'
  AND payment_method = 'unspecified';

-- 3. Guarded columns on court_bookings (table not created yet)
DO $$
BEGIN
  IF to_regclass('public.court_bookings') IS NOT NULL THEN
    ALTER TABLE public.court_bookings
      ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'unspecified',
      ADD COLUMN IF NOT EXISTS payment_note TEXT,
      ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'court_bookings_payment_method_check'
        AND conrelid = 'public.court_bookings'::regclass
    ) THEN
      ALTER TABLE public.court_bookings
        ADD CONSTRAINT court_bookings_payment_method_check
        CHECK (payment_method IN ('cash', 'bank_transfer', 'unspecified'));
    END IF;
  END IF;
END $$;

-- 4. Indexes for revenue reconciliation queries
CREATE INDEX IF NOT EXISTS idx_social_entries_club_pay_method
  ON public.social_session_entries(club_id, session_id, payment_status, payment_method);

CREATE INDEX IF NOT EXISTS idx_social_drinks_club_pay_method
  ON public.social_drink_orders(club_id, session_id, payment_status, payment_method);

-- 5. Drop old overloaded RPC signatures to avoid PostgREST PGRST203 ambiguity
DROP FUNCTION IF EXISTS public.update_social_entry_status(uuid, text, text, integer, numeric, numeric, text);
DROP FUNCTION IF EXISTS public.settle_social_entry_combined_bill(uuid, boolean, boolean);
DROP FUNCTION IF EXISTS public.update_social_drink_order_status(uuid, text, text, text, uuid);

-- 6. Recreate update_social_entry_status (10 args)
CREATE OR REPLACE FUNCTION public.update_social_entry_status(
  p_entry_id uuid,
  p_checkin_status text DEFAULT NULL::text,
  p_payment_status text DEFAULT NULL::text,
  p_skill_tier integer DEFAULT NULL::integer,
  p_fee_amount numeric DEFAULT NULL::numeric,
  p_rating_value numeric DEFAULT NULL::numeric,
  p_rating_source text DEFAULT NULL::text,
  p_payment_method text DEFAULT NULL::text,
  p_payment_note text DEFAULT NULL::text,
  p_apply_to_tab_drinks boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_entry public.social_session_entries%ROWTYPE;
  v_is_host BOOLEAN;
  v_is_self_cancel BOOLEAN := false;
  v_old_payment TEXT;
  v_norm_method TEXT := NULLIF(lower(btrim(COALESCE(p_payment_method, ''))), '');
  v_norm_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
  v_next_payment TEXT;
  v_tab_drinks_count INTEGER := 0;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_norm_method IS NOT NULL AND v_norm_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD';
  END IF;

  SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTRY_NOT_FOUND';
  END IF;

  v_is_self_cancel := (
    v_entry.user_id = v_actor_id
    AND p_checkin_status = 'cancelled'
    AND p_payment_status IS NULL
    AND p_skill_tier IS NULL
    AND p_fee_amount IS NULL
    AND p_rating_value IS NULL
    AND p_rating_source IS NULL
    AND v_norm_method IS NULL
    AND p_payment_note IS NULL
  );

  IF NOT v_is_self_cancel THEN
    PERFORM public._assert_club_venue_feature(v_entry.club_id);
  END IF;

  v_is_host := public.is_club_venue_host(v_entry.club_id) OR public.is_platform_admin();
  v_old_payment := v_entry.payment_status;

  IF NOT v_is_host THEN
    IF v_entry.user_id IS DISTINCT FROM v_actor_id THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
    IF p_payment_status IS NOT NULL
      OR p_skill_tier IS NOT NULL
      OR p_fee_amount IS NOT NULL
      OR p_rating_value IS NOT NULL
      OR p_rating_source IS NOT NULL
      OR v_norm_method IS NOT NULL
      OR p_payment_note IS NOT NULL THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
    IF p_checkin_status NOT IN ('cancelled', 'resting', 'checked_in') THEN
      RAISE EXCEPTION 'FORBIDDEN_STATUS_TRANSITION';
    END IF;
  END IF;

  IF p_rating_value IS NOT NULL AND (p_rating_value < 0 OR p_rating_value > 10) THEN
    RAISE EXCEPTION 'INVALID_RATING_VALUE';
  END IF;

  v_next_payment := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_status, ''))), ''), v_entry.payment_status);

  UPDATE public.social_session_entries
  SET
    checkin_status = COALESCE(NULLIF(p_checkin_status, ''), checkin_status),
    payment_status = v_next_payment,
    payment_method = CASE
      WHEN v_next_payment = 'unpaid' AND v_norm_method IS NULL THEN 'unspecified'
      WHEN v_norm_method IS NOT NULL THEN v_norm_method
      ELSE payment_method
    END,
    payment_note = CASE
      WHEN v_next_payment = 'unpaid' AND p_payment_note IS NULL THEN NULL
      WHEN p_payment_note IS NOT NULL THEN v_norm_note
      ELSE payment_note
    END,
    paid_at = CASE
      WHEN v_next_payment = 'paid' THEN COALESCE(paid_at, now())
      WHEN v_next_payment = 'unpaid' THEN NULL
      ELSE paid_at
    END,
    paid_recorded_by = CASE
      WHEN v_next_payment = 'paid' THEN COALESCE(paid_recorded_by, v_actor_id)
      WHEN v_next_payment = 'unpaid' THEN NULL
      ELSE paid_recorded_by
    END,
    skill_tier = CASE WHEN p_skill_tier BETWEEN 1 AND 4 THEN p_skill_tier ELSE skill_tier END,
    fee_amount = CASE WHEN p_fee_amount IS NOT NULL AND p_fee_amount >= 0 THEN p_fee_amount ELSE fee_amount END,
    rating_value = CASE WHEN p_rating_source = 'unset' THEN NULL WHEN p_rating_value IS NOT NULL THEN p_rating_value ELSE rating_value END,
    rating_source = CASE
      WHEN p_rating_source = 'unset' THEN 'unset'
      WHEN p_rating_value IS NOT NULL THEN COALESCE(NULLIF(lower(btrim(p_rating_source)), ''), 'host_assigned')
      ELSE rating_source
    END,
    checked_in_at = CASE WHEN p_checkin_status = 'checked_in' AND checked_in_at IS NULL THEN now() ELSE checked_in_at END,
    queue_joined_at = CASE WHEN p_checkin_status = 'checked_in' AND checkin_status IN ('registered', 'resting', 'waitlist') THEN now() ELSE queue_joined_at END
  WHERE id = p_entry_id
  RETURNING * INTO v_entry;

  IF v_is_host AND p_payment_status = 'paid' AND COALESCE(p_apply_to_tab_drinks, true) THEN
    WITH updated_drinks AS (
      UPDATE public.social_drink_orders
      SET
        payment_status = 'paid',
        payment_method = COALESCE(v_norm_method, v_entry.payment_method, 'unspecified'),
        payment_note = CASE WHEN p_payment_note IS NOT NULL THEN v_norm_note ELSE payment_note END,
        paid_at = COALESCE(paid_at, now()),
        served_by = COALESCE(served_by, v_actor_id),
        updated_at = now()
      WHERE entry_id = p_entry_id
        AND status <> 'cancelled'
        AND payment_status = 'unpaid'
        AND payment_mode = 'add_to_tab'
      RETURNING id
    )
    SELECT count(*)::integer INTO v_tab_drinks_count FROM updated_drinks;
  END IF;

  IF v_is_host AND p_payment_status = 'paid' AND (v_old_payment IS DISTINCT FROM 'paid' OR v_tab_drinks_count > 0) THEN
    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      v_entry.club_id,
      v_actor_id,
      'social_entry_payment_confirmed',
      'social_session_entry',
      v_entry.id,
      jsonb_build_object(
        'session_id', v_entry.session_id,
        'display_name', v_entry.display_name,
        'fee_amount', v_entry.fee_amount,
        'is_guest', v_entry.is_guest,
        'payment_method', v_entry.payment_method,
        'payment_note', v_entry.payment_note,
        'tab_drinks_settled_count', v_tab_drinks_count
      )
    );
  END IF;

  RETURN to_jsonb(v_entry) || jsonb_build_object('tab_drinks_settled_count', v_tab_drinks_count);
END;
$function$;

REVOKE ALL ON FUNCTION public.update_social_entry_status(uuid, text, text, integer, numeric, numeric, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_social_entry_status(uuid, text, text, integer, numeric, numeric, text, text, text, boolean) TO authenticated, service_role;

-- 7. Recreate settle_social_entry_combined_bill (5 args)
CREATE OR REPLACE FUNCTION public.settle_social_entry_combined_bill(
  p_entry_id uuid,
  p_mark_entry_paid boolean DEFAULT true,
  p_mark_drinks_paid boolean DEFAULT true,
  p_payment_method text DEFAULT 'unspecified'::text,
  p_payment_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_entry public.social_session_entries%ROWTYPE;
  v_fee_settled NUMERIC(12,0) := 0;
  v_drinks_count INTEGER := 0;
  v_drinks_settled NUMERIC(12,0) := 0;
  v_norm_method TEXT := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_method, ''))), ''), 'unspecified');
  v_norm_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_norm_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD';
  END IF;

  SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTRY_NOT_FOUND';
  END IF;

  IF NOT (public.is_club_venue_host(v_entry.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(v_entry.club_id);

  IF COALESCE(p_mark_entry_paid, true) AND v_entry.payment_status IN ('unpaid', 'pending_review') THEN
    v_fee_settled := v_entry.fee_amount;
    UPDATE public.social_session_entries
    SET
      payment_status = 'paid',
      payment_method = v_norm_method,
      payment_note = COALESCE(v_norm_note, payment_note),
      paid_at = COALESCE(paid_at, now()),
      paid_recorded_by = COALESCE(paid_recorded_by, v_actor_id)
    WHERE id = p_entry_id;
  END IF;

  IF COALESCE(p_mark_drinks_paid, true) THEN
    SELECT count(*)::integer, COALESCE(SUM(total_amount_vnd), 0)
    INTO v_drinks_count, v_drinks_settled
    FROM public.social_drink_orders
    WHERE entry_id = p_entry_id
      AND status <> 'cancelled'
      AND payment_status = 'unpaid';

    IF v_drinks_count > 0 THEN
      UPDATE public.social_drink_orders
      SET
        payment_status = 'paid',
        payment_method = v_norm_method,
        payment_note = COALESCE(v_norm_note, payment_note),
        paid_at = COALESCE(paid_at, now()),
        served_by = COALESCE(served_by, v_actor_id),
        updated_at = now()
      WHERE entry_id = p_entry_id
        AND status <> 'cancelled'
        AND payment_status = 'unpaid';
    END IF;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_entry.club_id,
    v_actor_id,
    'social_combined_bill_settled',
    'social_session_entry',
    p_entry_id,
    jsonb_build_object(
      'session_id', v_entry.session_id,
      'display_name', v_entry.display_name,
      'session_fee_settled', v_fee_settled,
      'drinks_orders_settled_count', v_drinks_count,
      'drinks_amount_settled', v_drinks_settled,
      'total_settled_vnd', v_fee_settled + v_drinks_settled,
      'payment_method', v_norm_method,
      'payment_note', v_norm_note
    )
  );

  RETURN jsonb_build_object(
    'entry_id', p_entry_id,
    'session_fee_settled', v_fee_settled,
    'drinks_orders_settled_count', v_drinks_count,
    'drinks_amount_settled', v_drinks_settled,
    'total_settled_vnd', v_fee_settled + v_drinks_settled,
    'payment_method', v_norm_method,
    'payment_note', v_norm_note
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.settle_social_entry_combined_bill(uuid, boolean, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_social_entry_combined_bill(uuid, boolean, boolean, text, text) TO authenticated, service_role;

-- 8. Recreate update_social_drink_order_status (7 args, preserves water_match auto-settle & anon self-cancel)
CREATE OR REPLACE FUNCTION public.update_social_drink_order_status(
  p_order_id uuid,
  p_status text,
  p_payment_status text DEFAULT NULL::text,
  p_cancel_reason text DEFAULT NULL::text,
  p_entry_id uuid DEFAULT NULL::uuid,
  p_payment_method text DEFAULT NULL::text,
  p_payment_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_order public.social_drink_orders%ROWTYPE;
  v_is_host BOOLEAN := false;
  v_is_self_cancel BOOLEAN := false;
  v_next_status TEXT := lower(btrim(COALESCE(p_status, '')));
  v_next_payment TEXT;
  v_norm_method TEXT := NULLIF(lower(btrim(COALESCE(p_payment_method, ''))), '');
  v_norm_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
  v_wm public.water_matches%ROWTYPE;
  v_win_role TEXT;
  v_include_referee BOOLEAN := false;
  v_auto_settled BOOLEAN := false;
  v_participant_user_ids JSONB := '[]'::jsonb;
BEGIN
  IF v_next_status NOT IN ('pending', 'preparing', 'delivering', 'delivered', 'cancelled') THEN
    RAISE EXCEPTION 'INVALID_ORDER_STATUS';
  END IF;

  IF v_norm_method IS NOT NULL AND v_norm_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD';
  END IF;

  SELECT * INTO v_order FROM public.social_drink_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  v_is_self_cancel := (
    v_next_status = 'cancelled'
    AND v_order.status = 'pending'
    AND p_payment_status IS NULL
    AND v_norm_method IS NULL
    AND p_payment_note IS NULL
    AND (
      (v_uid IS NOT NULL AND v_order.ordered_by_user_id = v_uid)
      OR (p_entry_id IS NOT NULL AND v_order.entry_id = p_entry_id)
    )
  );

  IF NOT v_is_self_cancel THEN
    PERFORM public._assert_club_venue_feature(v_order.club_id);
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_host := public.is_club_venue_host(v_order.club_id) OR public.is_platform_admin();
  END IF;

  IF NOT v_is_host AND NOT v_is_self_cancel THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  IF v_next_status = 'cancelled' THEN
    v_next_payment := 'waived';
  ELSE
    v_next_payment := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_status, ''))), ''), v_order.payment_status);
    IF v_next_payment NOT IN ('unpaid', 'paid', 'waived') THEN
      RAISE EXCEPTION 'INVALID_PAYMENT_STATUS';
    END IF;
  END IF;

  UPDATE public.social_drink_orders
  SET
    status = v_next_status,
    payment_status = v_next_payment,
    payment_method = CASE
      WHEN v_next_payment = 'unpaid' AND v_norm_method IS NULL THEN 'unspecified'
      WHEN v_norm_method IS NOT NULL THEN v_norm_method
      ELSE payment_method
    END,
    payment_note = CASE
      WHEN v_next_payment = 'unpaid' AND p_payment_note IS NULL THEN NULL
      WHEN p_payment_note IS NOT NULL THEN v_norm_note
      ELSE payment_note
    END,
    cancel_reason = CASE
      WHEN v_next_status = 'cancelled' THEN COALESCE(NULLIF(btrim(p_cancel_reason), ''), cancel_reason)
      ELSE cancel_reason
    END,
    served_by = CASE WHEN v_is_host THEN v_uid ELSE served_by END,
    delivered_at = CASE WHEN v_next_status = 'delivered' AND delivered_at IS NULL THEN now() ELSE delivered_at END,
    paid_at = CASE
      WHEN v_next_payment = 'paid' THEN COALESCE(paid_at, now())
      WHEN v_next_payment = 'unpaid' THEN NULL
      ELSE paid_at
    END,
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_order.club_id,
    v_uid,
    'social_drink_order_updated',
    'social_drink_order',
    p_order_id,
    jsonb_build_object(
      'session_id', v_order.session_id,
      'water_match_id', v_order.water_match_id,
      'order_source', v_order.order_source,
      'status', v_order.status,
      'payment_status', v_order.payment_status,
      'payment_method', v_order.payment_method,
      'payment_note', v_order.payment_note,
      'total_amount_vnd', v_order.total_amount_vnd,
      'cancel_reason', v_order.cancel_reason
    )
  );

  IF v_order.water_match_id IS NOT NULL AND v_next_status = 'delivered' THEN
    SELECT * INTO v_wm
    FROM public.water_matches
    WHERE id = v_order.water_match_id
      AND deleted_at IS NULL
      AND status = 'completed'
      AND treat_status = 'pending'
    FOR UPDATE;

    IF FOUND THEN
      UPDATE public.water_matches
      SET
        treat_status = 'settled',
        treat_settled_at = now(),
        treat_settled_by = v_uid,
        version = version + 1,
        updated_at = now()
      WHERE id = v_order.water_match_id;

      v_win_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_a' ELSE 'team_b' END;
      v_include_referee := COALESCE(v_wm.drink_rule->'loser_pays_for', '[]'::jsonb) @> '["referee"]'::jsonb;

      UPDATE public.water_match_participants
      SET
        treat_received_at = COALESCE(treat_received_at, now()),
        treat_received_by = COALESCE(treat_received_by, v_uid)
      WHERE water_match_id = v_order.water_match_id
        AND (role = v_win_role OR (v_include_referee AND role = 'referee'));

      INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
      VALUES (
        v_order.club_id,
        v_uid,
        'water_match_auto_settled_by_canteen',
        'water_match',
        v_order.water_match_id,
        jsonb_build_object(
          'order_id', v_order.id,
          'delivered_by', v_uid,
          'total_amount_vnd', v_order.total_amount_vnd,
          'delivery_location_label', v_order.delivery_location_label
        )
      );

      v_auto_settled := true;
    END IF;

    SELECT COALESCE(jsonb_agg(DISTINCT pl.profile_id), '[]'::jsonb)
    INTO v_participant_user_ids
    FROM public.water_match_participants wmp
    JOIN public.players pl ON pl.id = wmp.player_id
    WHERE wmp.water_match_id = v_order.water_match_id
      AND pl.profile_id IS NOT NULL;
  END IF;

  RETURN to_jsonb(v_order) || jsonb_build_object(
    'water_match_auto_settled', v_auto_settled,
    'participant_user_ids', v_participant_user_ids
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.update_social_drink_order_status(uuid, text, text, text, uuid, text, text) TO anon, authenticated, service_role;

-- 9. New RPC: update_venue_transaction_payment (edit payment method / cashier note on paid venue transactions)
CREATE OR REPLACE FUNCTION public.update_venue_transaction_payment(
  p_club_id uuid,
  p_source_type text,
  p_record_id uuid,
  p_payment_method text,
  p_payment_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_source TEXT := lower(btrim(COALESCE(p_source_type, '')));
  v_method TEXT := lower(btrim(COALESCE(p_payment_method, '')));
  v_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
  v_old_method TEXT;
  v_old_note TEXT;
  v_old_status TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_club_staff(p_club_id) OR public.is_club_venue_host(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(p_club_id);

  IF v_source NOT IN ('social_ticket', 'canteen_order', 'court_booking') THEN
    RAISE EXCEPTION 'INVALID_SOURCE_TYPE';
  END IF;

  IF v_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD';
  END IF;

  IF v_source = 'social_ticket' THEN
    SELECT payment_status, payment_method, payment_note
    INTO v_old_status, v_old_method, v_old_note
    FROM public.social_session_entries
    WHERE id = p_record_id AND club_id = p_club_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'RECORD_NOT_FOUND';
    END IF;

    IF v_old_status <> 'paid' THEN
      RAISE EXCEPTION 'TRANSACTION_NOT_PAID';
    END IF;

    UPDATE public.social_session_entries
    SET
      payment_method = v_method,
      payment_note = v_note
    WHERE id = p_record_id AND club_id = p_club_id;

  ELSIF v_source = 'canteen_order' THEN
    SELECT payment_status, payment_method, payment_note
    INTO v_old_status, v_old_method, v_old_note
    FROM public.social_drink_orders
    WHERE id = p_record_id AND club_id = p_club_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'RECORD_NOT_FOUND';
    END IF;

    IF v_old_status <> 'paid' THEN
      RAISE EXCEPTION 'TRANSACTION_NOT_PAID';
    END IF;

    UPDATE public.social_drink_orders
    SET
      payment_method = v_method,
      payment_note = v_note,
      updated_at = now()
    WHERE id = p_record_id AND club_id = p_club_id;

  ELSIF v_source = 'court_booking' THEN
    IF to_regclass('public.court_bookings') IS NULL THEN
      RAISE EXCEPTION 'COURT_BOOKINGS_NOT_ENABLED';
    END IF;

    EXECUTE 'SELECT payment_status, payment_method, payment_note FROM public.court_bookings WHERE id = $1 AND club_id = $2 FOR UPDATE'
      INTO v_old_status, v_old_method, v_old_note
      USING p_record_id, p_club_id;

    IF v_old_status IS NULL THEN
      RAISE EXCEPTION 'RECORD_NOT_FOUND';
    END IF;

    IF v_old_status <> 'paid' THEN
      RAISE EXCEPTION 'TRANSACTION_NOT_PAID';
    END IF;

    EXECUTE 'UPDATE public.court_bookings SET payment_method = $1, payment_note = $2, updated_at = now() WHERE id = $3 AND club_id = $4'
      USING v_method, v_note, p_record_id, p_club_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_uid,
    'venue_transaction_payment_updated',
    v_source,
    p_record_id,
    jsonb_build_object(
      'source_type', v_source,
      'old_payment_method', v_old_method,
      'new_payment_method', v_method,
      'old_payment_note', v_old_note,
      'new_payment_note', v_note
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'source_type', v_source,
    'record_id', p_record_id,
    'payment_method', v_method,
    'payment_note', v_note
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.update_venue_transaction_payment(uuid, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_venue_transaction_payment(uuid, text, uuid, text, text) TO authenticated, service_role;

-- 10. Update list_club_live_canteen_orders to expose payment_method and payment_note (host/admin only)
CREATE OR REPLACE FUNCTION public.list_club_live_canteen_orders(
  p_club_id uuid,
  p_session_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_orders JSONB := '[]'::jsonb;
  v_pending_count INTEGER := 0;
  v_wm_pending_count INTEGER := 0;
  v_paid NUMERIC(12,0) := 0;
  v_unpaid NUMERIC(12,0) := 0;
  v_today DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_club_venue_host(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', o.id,
      'session_id', o.session_id,
      'club_id', o.club_id,
      'entry_id', o.entry_id,
      'water_match_id', o.water_match_id,
      'order_source', o.order_source,
      'ordered_by_user_id', o.ordered_by_user_id,
      'customer_name', o.customer_name,
      'court_id', o.court_id,
      'delivery_location_label', o.delivery_location_label,
      'note', o.note,
      'total_amount_vnd', o.total_amount_vnd,
      'status', o.status,
      'payment_mode', o.payment_mode,
      'payment_status', o.payment_status,
      'payment_method', o.payment_method,
      'payment_note', o.payment_note,
      'cancel_reason', o.cancel_reason,
      'delivered_at', o.delivered_at,
      'paid_at', o.paid_at,
      'created_at', o.created_at,
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', i.id,
          'item_id', i.item_id,
          'item_name_snapshot', i.item_name_snapshot,
          'unit_price_vnd', i.unit_price_vnd,
          'quantity', i.quantity,
          'line_total_vnd', i.line_total_vnd
        ))
        FROM public.social_drink_order_items i
        WHERE i.order_id = o.id
      ), '[]'::jsonb)
    )
    ORDER BY
      CASE o.status
        WHEN 'pending' THEN 0
        WHEN 'preparing' THEN 1
        WHEN 'delivering' THEN 2
        WHEN 'delivered' THEN 3
        ELSE 4
      END ASC,
      o.created_at DESC
  ), '[]'::jsonb)
  INTO v_orders
  FROM public.social_drink_orders o
  WHERE o.club_id = p_club_id
    AND (
      (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today
      OR o.status IN ('pending', 'preparing', 'delivering')
      OR (p_session_id IS NOT NULL AND o.session_id = p_session_id)
    );

  SELECT
    COALESCE(COUNT(*) FILTER (WHERE o.status IN ('pending', 'preparing', 'delivering')), 0)::integer,
    COALESCE(COUNT(*) FILTER (WHERE o.order_source = 'water_match' AND o.status IN ('pending', 'preparing', 'delivering')), 0)::integer,
    COALESCE(SUM(CASE WHEN o.status <> 'cancelled' AND o.payment_status = 'paid' THEN o.total_amount_vnd ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN o.status <> 'cancelled' AND o.payment_status = 'unpaid' THEN o.total_amount_vnd ELSE 0 END), 0)
  INTO v_pending_count, v_wm_pending_count, v_paid, v_unpaid
  FROM public.social_drink_orders o
  WHERE o.club_id = p_club_id
    AND (
      (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today
      OR o.status IN ('pending', 'preparing', 'delivering')
      OR (p_session_id IS NOT NULL AND o.session_id = p_session_id)
    );

  RETURN jsonb_build_object(
    'orders', v_orders,
    'pending_count', v_pending_count,
    'water_match_pending_count', v_wm_pending_count,
    'revenue_paid_vnd', v_paid,
    'revenue_unpaid_vnd', v_unpaid
  );
END;
$function$;

-- 11. Update get_social_session_canteen_summary (Zero PII: payment_note only visible to host/admin)
CREATE OR REPLACE FUNCTION public.get_social_session_canteen_summary(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_session public.social_sessions%ROWTYPE;
  v_is_staff_viewer BOOLEAN := false;
  v_orders JSONB := '[]'::jsonb;
  v_paid NUMERIC(12,0) := 0;
  v_unpaid NUMERIC(12,0) := 0;
  v_pending_count INTEGER := 0;
  v_by_entry JSONB := '{}'::jsonb;
BEGIN
  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF NOT (public.is_club_member(v_session.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  v_is_staff_viewer := public.is_club_venue_host(v_session.club_id) OR public.is_platform_admin();

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', o.id,
      'session_id', o.session_id,
      'club_id', o.club_id,
      'entry_id', o.entry_id,
      'water_match_id', o.water_match_id,
      'order_source', o.order_source,
      'ordered_by_user_id', o.ordered_by_user_id,
      'customer_name', o.customer_name,
      'court_id', o.court_id,
      'delivery_location_label', o.delivery_location_label,
      'note', o.note,
      'total_amount_vnd', o.total_amount_vnd,
      'status', o.status,
      'payment_mode', o.payment_mode,
      'payment_status', o.payment_status,
      'payment_method', o.payment_method,
      'payment_note', CASE WHEN v_is_staff_viewer THEN o.payment_note ELSE NULL END,
      'cancel_reason', o.cancel_reason,
      'delivered_at', o.delivered_at,
      'paid_at', o.paid_at,
      'created_at', o.created_at,
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', i.id,
          'item_id', i.item_id,
          'item_name_snapshot', i.item_name_snapshot,
          'unit_price_vnd', i.unit_price_vnd,
          'quantity', i.quantity,
          'line_total_vnd', i.line_total_vnd
        ))
        FROM public.social_drink_order_items i
        WHERE i.order_id = o.id
      ), '[]'::jsonb)
    ) ORDER BY o.created_at DESC
  ), '[]'::jsonb)
  INTO v_orders
  FROM public.social_drink_orders o
  WHERE o.session_id = p_session_id;

  SELECT
    COALESCE(SUM(CASE WHEN status <> 'cancelled' AND payment_status = 'paid' THEN total_amount_vnd ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN status <> 'cancelled' AND payment_status = 'unpaid' THEN total_amount_vnd ELSE 0 END), 0),
    COALESCE(COUNT(*) FILTER (WHERE status = 'pending'), 0)::integer
  INTO v_paid, v_unpaid, v_pending_count
  FROM public.social_drink_orders
  WHERE session_id = p_session_id;

  SELECT COALESCE(jsonb_object_agg(entry_id::text, summary_obj), '{}'::jsonb)
  INTO v_by_entry
  FROM (
    SELECT
      o.entry_id,
      jsonb_build_object(
        'drinks_total_vnd', SUM(o.total_amount_vnd),
        'drinks_unpaid_vnd', SUM(CASE WHEN o.payment_status = 'unpaid' THEN o.total_amount_vnd ELSE 0 END),
        'item_count', COALESCE(SUM((
          SELECT SUM(i.quantity) FROM public.social_drink_order_items i WHERE i.order_id = o.id
        )), 0)
      ) AS summary_obj
    FROM public.social_drink_orders o
    WHERE o.session_id = p_session_id
      AND o.entry_id IS NOT NULL
      AND o.status <> 'cancelled'
    GROUP BY o.entry_id
  ) sub;

  RETURN jsonb_build_object(
    'orders', v_orders,
    'totals', jsonb_build_object(
      'revenue_paid_vnd', v_paid,
      'revenue_unpaid_vnd', v_unpaid,
      'revenue_total_vnd', v_paid + v_unpaid,
      'pending_count', v_pending_count
    ),
    'unpaid_by_entry', v_by_entry
  );
END;
$function$;

-- 12. Upgrade get_club_venue_revenue_summary (add payment_breakdown, per-session split, transactions[])
CREATE OR REPLACE FUNCTION public.get_club_venue_revenue_summary(
  p_club_id uuid,
  p_from_date date,
  p_to_date date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_from DATE := COALESCE(p_from_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 30);
  v_to DATE := COALESCE(p_to_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_has_feature BOOLEAN := false;
  v_has_history BOOLEAN := false;
  v_sessions JSONB := '[]'::jsonb;
  v_top_items JSONB := '[]'::jsonb;
  v_transactions JSONB := '[]'::jsonb;
  v_tickets_paid NUMERIC(14,0) := 0;
  v_tickets_unpaid NUMERIC(14,0) := 0;
  v_social_cash NUMERIC(14,0) := 0;
  v_social_transfer NUMERIC(14,0) := 0;
  v_social_unspecified NUMERIC(14,0) := 0;
  v_member_entries INT := 0;
  v_guest_entries INT := 0;
  v_canteen_paid NUMERIC(14,0) := 0;
  v_canteen_unpaid NUMERIC(14,0) := 0;
  v_canteen_cash NUMERIC(14,0) := 0;
  v_canteen_transfer NUMERIC(14,0) := 0;
  v_canteen_unspecified NUMERIC(14,0) := 0;
  v_canteen_orders INT := 0;
  v_booking_paid NUMERIC(14,0) := 0;
  v_booking_cash NUMERIC(14,0) := 0;
  v_booking_transfer NUMERIC(14,0) := 0;
  v_booking_unspecified NUMERIC(14,0) := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_club_staff(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  v_has_feature := public.has_club_feature(p_club_id, 'venue_court_management');
  SELECT EXISTS (SELECT 1 FROM public.social_sessions s WHERE s.club_id = p_club_id) INTO v_has_history;
  IF NOT (v_has_feature OR v_has_history) THEN
    RAISE EXCEPTION 'FEATURE_REQUIRES_PRO';
  END IF;

  WITH sess AS (
    SELECT s.id, s.title, s.session_date, s.start_time, s.end_time, s.status
    FROM public.social_sessions s
    WHERE s.club_id = p_club_id AND s.session_date BETWEEN v_from AND v_to
  ),
  ticket_agg AS (
    SELECT e.session_id,
      COUNT(*)::INT AS entries_count,
      COUNT(*) FILTER (WHERE NOT e.is_guest)::INT AS member_count,
      COUNT(*) FILTER (WHERE e.is_guest)::INT AS guest_count,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid'), 0)::NUMERIC(14,0) AS tickets_paid,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid' AND e.payment_method = 'cash'), 0)::NUMERIC(14,0) AS tickets_cash,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid' AND e.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS tickets_transfer,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid' AND e.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0) AS tickets_unspecified,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status IN ('unpaid', 'pending_review')), 0)::NUMERIC(14,0) AS tickets_unpaid
    FROM public.social_session_entries e
    JOIN sess s ON s.id = e.session_id
    WHERE e.checkin_status NOT IN ('cancelled', 'no_show')
    GROUP BY e.session_id
  ),
  drink_agg AS (
    SELECT o.session_id,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid'), 0)::NUMERIC(14,0) AS canteen_paid,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'cash'), 0)::NUMERIC(14,0) AS canteen_cash,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS canteen_transfer,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0) AS canteen_unspecified,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status <> 'paid' AND o.payment_status <> 'waived'), 0)::NUMERIC(14,0) AS canteen_unpaid
    FROM public.social_drink_orders o
    JOIN sess s ON s.id = o.session_id
    WHERE o.status <> 'cancelled'
    GROUP BY o.session_id
  ),
  synced AS (
    SELECT tx.source_social_session_id AS session_id, tx.id AS tx_id
    FROM public.club_finance_transactions tx
    WHERE tx.club_id = p_club_id
      AND tx.source_social_session_id IS NOT NULL
      AND tx.status NOT IN ('rejected', 'reversed')
  )
  SELECT
    COALESCE(SUM(COALESCE(ta.tickets_paid, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.tickets_unpaid, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.tickets_cash, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.tickets_transfer, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.tickets_unspecified, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.member_count, 0)), 0)::INT,
    COALESCE(SUM(COALESCE(ta.guest_count, 0)), 0)::INT,
    COALESCE(jsonb_agg(jsonb_build_object(
      'session_id', s.id,
      'title', s.title,
      'session_date', s.session_date,
      'start_time', to_char(s.start_time, 'HH24:MI'),
      'end_time', to_char(s.end_time, 'HH24:MI'),
      'status', s.status,
      'entries_count', COALESCE(ta.entries_count, 0),
      'tickets_paid_vnd', COALESCE(ta.tickets_paid, 0),
      'tickets_unpaid_vnd', COALESCE(ta.tickets_unpaid, 0),
      'canteen_paid_vnd', COALESCE(da.canteen_paid, 0),
      'canteen_unpaid_vnd', COALESCE(da.canteen_unpaid, 0),
      'total_collected_vnd', COALESCE(ta.tickets_paid, 0) + COALESCE(da.canteen_paid, 0),
      'cash_total_vnd', COALESCE(ta.tickets_cash, 0) + COALESCE(da.canteen_cash, 0),
      'bank_transfer_total_vnd', COALESCE(ta.tickets_transfer, 0) + COALESCE(da.canteen_transfer, 0),
      'unspecified_total_vnd', COALESCE(ta.tickets_unspecified, 0) + COALESCE(da.canteen_unspecified, 0),
      'synced_to_ledger', (sy.tx_id IS NOT NULL),
      'ledger_transaction_id', sy.tx_id
    ) ORDER BY s.session_date DESC, s.start_time DESC), '[]'::jsonb)
  INTO
    v_tickets_paid, v_tickets_unpaid,
    v_social_cash, v_social_transfer, v_social_unspecified,
    v_member_entries, v_guest_entries, v_sessions
  FROM sess s
  LEFT JOIN ticket_agg ta ON ta.session_id = s.id
  LEFT JOIN drink_agg da ON da.session_id = s.id
  LEFT JOIN synced sy ON sy.session_id = s.id;

  SELECT
    COUNT(*)::INT,
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'cash'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status <> 'paid' AND o.payment_status <> 'waived'), 0)::NUMERIC(14,0)
  INTO
    v_canteen_orders, v_canteen_paid,
    v_canteen_cash, v_canteen_transfer, v_canteen_unspecified,
    v_canteen_unpaid
  FROM public.social_drink_orders o
  WHERE o.club_id = p_club_id
    AND o.status <> 'cancelled'
    AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'item_name', t.item_name,
    'qty', t.qty,
    'revenue_vnd', t.revenue_vnd
  ) ORDER BY t.qty DESC, t.revenue_vnd DESC), '[]'::jsonb)
  INTO v_top_items
  FROM (
    SELECT oi.item_name_snapshot AS item_name,
      SUM(oi.quantity)::INT AS qty,
      SUM(oi.line_total_vnd)::NUMERIC(14,0) AS revenue_vnd
    FROM public.social_drink_order_items oi
    JOIN public.social_drink_orders o ON o.id = oi.order_id
    WHERE o.club_id = p_club_id
      AND o.status <> 'cancelled'
      AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to
    GROUP BY oi.item_name_snapshot
    ORDER BY qty DESC, revenue_vnd DESC
    LIMIT 5
  ) t;

  -- Detailed paid transactions in period (Zero PII, LIMIT 200)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'source_type', tx.source_type,
    'record_id', tx.record_id,
    'session_id', tx.session_id,
    'session_title', tx.session_title,
    'customer_name', tx.customer_name,
    'description', tx.description,
    'amount_vnd', tx.amount_vnd,
    'payment_method', tx.payment_method,
    'payment_note', tx.payment_note,
    'occurred_at', tx.occurred_at
  ) ORDER BY tx.occurred_at DESC), '[]'::jsonb)
  INTO v_transactions
  FROM (
    (
      SELECT
        'social_ticket'::text AS source_type,
        e.id AS record_id,
        e.session_id AS session_id,
        s.title AS session_title,
        e.display_name AS customer_name,
        CASE WHEN e.is_guest THEN 'Vé khách lẻ' ELSE 'Vé thành viên' END AS description,
        e.fee_amount::NUMERIC(14,0) AS amount_vnd,
        e.payment_method AS payment_method,
        e.payment_note AS payment_note,
        COALESCE(e.paid_at, e.checked_in_at, e.created_at) AS occurred_at
      FROM public.social_session_entries e
      JOIN public.social_sessions s ON s.id = e.session_id
      WHERE e.club_id = p_club_id
        AND s.session_date BETWEEN v_from AND v_to
        AND e.checkin_status NOT IN ('cancelled', 'no_show')
        AND e.payment_status = 'paid'
        AND e.fee_amount > 0
    )
    UNION ALL
    (
      SELECT
        'canteen_order'::text AS source_type,
        o.id AS record_id,
        o.session_id AS session_id,
        COALESCE(s.title, CASE WHEN o.order_source = 'water_match' THEN 'Kèo Nước' ELSE 'Khách vãng lai' END) AS session_title,
        o.customer_name AS customer_name,
        COALESCE((
          SELECT string_agg(oi.quantity::text || '× ' || oi.item_name_snapshot, ', ')
          FROM public.social_drink_order_items oi
          WHERE oi.order_id = o.id
        ), 'Đơn quầy nước') AS description,
        o.total_amount_vnd::NUMERIC(14,0) AS amount_vnd,
        o.payment_method AS payment_method,
        o.payment_note AS payment_note,
        COALESCE(o.paid_at, o.created_at) AS occurred_at
      FROM public.social_drink_orders o
      LEFT JOIN public.social_sessions s ON s.id = o.session_id
      WHERE o.club_id = p_club_id
        AND o.status <> 'cancelled'
        AND o.payment_status = 'paid'
        AND o.total_amount_vnd > 0
        AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to
    )
    ORDER BY occurred_at DESC
    LIMIT 200
  ) tx;

  RETURN jsonb_build_object(
    'from_date', v_from,
    'to_date', v_to,
    'is_read_only', (NOT v_has_feature),
    'totals', jsonb_build_object(
      'total_collected_vnd', v_tickets_paid + v_canteen_paid + v_booking_paid,
      'social_tickets_paid_vnd', v_tickets_paid,
      'social_tickets_unpaid_vnd', v_tickets_unpaid,
      'social_member_entries', v_member_entries,
      'social_guest_entries', v_guest_entries,
      'canteen_paid_vnd', v_canteen_paid,
      'canteen_unpaid_vnd', v_canteen_unpaid,
      'canteen_orders_count', v_canteen_orders,
      'court_bookings_revenue_vnd', v_booking_paid,
      'total_unpaid_vnd', v_tickets_unpaid + v_canteen_unpaid
    ),
    'payment_breakdown', jsonb_build_object(
      'cash_total_vnd', v_social_cash + v_canteen_cash + v_booking_cash,
      'bank_transfer_total_vnd', v_social_transfer + v_canteen_transfer + v_booking_transfer,
      'unspecified_total_vnd', v_social_unspecified + v_canteen_unspecified + v_booking_unspecified,
      'social_cash_vnd', v_social_cash,
      'social_transfer_vnd', v_social_transfer,
      'social_unspecified_vnd', v_social_unspecified,
      'canteen_cash_vnd', v_canteen_cash,
      'canteen_transfer_vnd', v_canteen_transfer,
      'canteen_unspecified_vnd', v_canteen_unspecified,
      'booking_cash_vnd', v_booking_cash,
      'booking_transfer_vnd', v_booking_transfer,
      'booking_unspecified_vnd', v_booking_unspecified
    ),
    'top_canteen_items', v_top_items,
    'sessions', v_sessions,
    'transactions', v_transactions
  );
END;
$function$;

-- 13. Upgrade sync_social_session_revenue_to_club_ledger with Cash / Bank Transfer breakdown
CREATE OR REPLACE FUNCTION public.sync_social_session_revenue_to_club_ledger(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_session public.social_sessions%ROWTYPE;
  v_existing_tx_id UUID;
  v_tickets_paid NUMERIC(14,0) := 0;
  v_tickets_cash NUMERIC(14,0) := 0;
  v_tickets_transfer NUMERIC(14,0) := 0;
  v_tickets_unspec NUMERIC(14,0) := 0;
  v_canteen_paid NUMERIC(14,0) := 0;
  v_canteen_cash NUMERIC(14,0) := 0;
  v_canteen_transfer NUMERIC(14,0) := 0;
  v_canteen_unspec NUMERIC(14,0) := 0;
  v_cash_total NUMERIC(14,0) := 0;
  v_transfer_total NUMERIC(14,0) := 0;
  v_unspec_total NUMERIC(14,0) := 0;
  v_total_paid NUMERIC(14,0) := 0;
  v_tx_method TEXT := 'mixed';
  v_reason TEXT;
  v_category_id UUID;
  v_tx_id UUID;
  v_ref_code TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF NOT (public.is_club_staff(v_session.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(v_session.club_id);

  SELECT tx.id INTO v_existing_tx_id
  FROM public.club_finance_transactions tx
  WHERE tx.source_social_session_id = p_session_id
    AND tx.status NOT IN ('rejected', 'reversed')
  LIMIT 1;

  IF v_existing_tx_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'already_synced', true, 'transaction_id', v_existing_tx_id);
  END IF;

  SELECT
    COALESCE(SUM(e.fee_amount), 0)::NUMERIC(14,0),
    COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'cash'), 0)::NUMERIC(14,0),
    COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0),
    COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0)
  INTO v_tickets_paid, v_tickets_cash, v_tickets_transfer, v_tickets_unspec
  FROM public.social_session_entries e
  WHERE e.session_id = p_session_id
    AND e.checkin_status NOT IN ('cancelled', 'no_show')
    AND e.payment_status = 'paid';

  SELECT
    COALESCE(SUM(o.total_amount_vnd), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'cash'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0)
  INTO v_canteen_paid, v_canteen_cash, v_canteen_transfer, v_canteen_unspec
  FROM public.social_drink_orders o
  WHERE o.session_id = p_session_id
    AND o.status <> 'cancelled'
    AND o.payment_status = 'paid';

  v_total_paid := v_tickets_paid + v_canteen_paid;
  IF v_total_paid <= 0 THEN
    RAISE EXCEPTION 'NO_COLLECTED_REVENUE_TO_SYNC';
  END IF;

  v_cash_total := v_tickets_cash + v_canteen_cash;
  v_transfer_total := v_tickets_transfer + v_canteen_transfer;
  v_unspec_total := v_tickets_unspec + v_canteen_unspec;

  IF v_cash_total = v_total_paid THEN
    v_tx_method := 'cash';
  ELSIF v_transfer_total = v_total_paid THEN
    v_tx_method := 'bank_transfer';
  ELSE
    v_tx_method := 'mixed';
  END IF;

  v_reason := format(
    'Chốt ca "%s" (%s): Vé xé %sđ + Quầy nước %sđ (Tiền mặt: %sđ | Chuyển khoản: %sđ%s)',
    v_session.title,
    to_char(v_session.session_date, 'DD/MM/YYYY'),
    trim(to_char(v_tickets_paid, '999,999,999')),
    trim(to_char(v_canteen_paid, '999,999,999')),
    trim(to_char(v_cash_total, '999,999,999')),
    trim(to_char(v_transfer_total, '999,999,999')),
    CASE
      WHEN v_unspec_total > 0 THEN ' | Chưa phân loại: ' || trim(to_char(v_unspec_total, '999,999,999')) || 'đ'
      ELSE ''
    END
  );

  INSERT INTO public.club_finance_categories (club_id, name, code, direction, is_active, sort_order)
  VALUES (v_session.club_id, 'Doanh thu Xé vé & Quầy nước', 'social_venue_revenue', 'income', true, 50)
  ON CONFLICT (club_id, code) DO UPDATE SET is_active = true
  RETURNING id INTO v_category_id;

  v_ref_code := 'SOCIAL-' || upper(left(replace(p_session_id::text, '-', ''), 8));

  INSERT INTO public.club_finance_transactions (
    club_id, direction, status, amount, currency, category_id, payment_method, reference_code,
    source_social_session_id, created_by, submitted_at, approved_by, approved_at, posted_at, reason
  ) VALUES (
    v_session.club_id, 'income', 'posted', v_total_paid, 'VND', v_category_id, v_tx_method, v_ref_code,
    p_session_id, v_uid, now(), v_uid, now(), now(), v_reason
  ) RETURNING id INTO v_tx_id;

  INSERT INTO public.club_finance_ledger_entries (
    club_id, transaction_id, account_key, direction, amount, currency, posted_at
  ) VALUES (
    v_session.club_id, v_tx_id, 'club_cash', 'income', v_total_paid, 'VND', now()
  );

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_session.club_id,
    v_uid,
    'sync_social_session_revenue_to_ledger',
    'social_session',
    p_session_id,
    jsonb_build_object(
      'transaction_id', v_tx_id,
      'reference_code', v_ref_code,
      'tickets_paid_vnd', v_tickets_paid,
      'canteen_paid_vnd', v_canteen_paid,
      'total_paid_vnd', v_total_paid,
      'cash_total_vnd', v_cash_total,
      'bank_transfer_total_vnd', v_transfer_total,
      'unspecified_total_vnd', v_unspec_total
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'already_synced', false,
    'transaction_id', v_tx_id,
    'total_paid_vnd', v_total_paid,
    'cash_total_vnd', v_cash_total,
    'bank_transfer_total_vnd', v_transfer_total,
    'unspecified_total_vnd', v_unspec_total
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
