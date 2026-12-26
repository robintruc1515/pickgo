-- Migration 201: Venue-Owner Revenue Summary & Idempotent Club Finance Ledger Sync
-- Additive-Only, enforces Club Pro gate on sync writes while allowing historical read-only views.

-- ============================================================
-- 1. Anti-duplication column & partial unique index
-- ============================================================
ALTER TABLE public.club_finance_transactions
  ADD COLUMN IF NOT EXISTS source_social_session_id UUID REFERENCES public.social_sessions(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_club_finance_tx_social_session_active
  ON public.club_finance_transactions (source_social_session_id)
  WHERE source_social_session_id IS NOT NULL
    AND status NOT IN ('rejected', 'reversed');

-- ============================================================
-- 2. RPC: get_club_venue_revenue_summary
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_club_venue_revenue_summary(
  p_club_id UUID,
  p_from_date DATE,
  p_to_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_from DATE := COALESCE(p_from_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 30);
  v_to DATE := COALESCE(p_to_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_has_feature BOOLEAN := false;
  v_has_history BOOLEAN := false;
  v_sessions JSONB := '[]'::jsonb;
  v_top_items JSONB := '[]'::jsonb;
  v_tickets_paid NUMERIC(14,0) := 0;
  v_tickets_unpaid NUMERIC(14,0) := 0;
  v_member_entries INT := 0;
  v_guest_entries INT := 0;
  v_canteen_paid NUMERIC(14,0) := 0;
  v_canteen_unpaid NUMERIC(14,0) := 0;
  v_canteen_orders INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_club_staff(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  v_has_feature := public.has_club_feature(p_club_id, 'venue_court_management');
  SELECT EXISTS (
    SELECT 1 FROM public.social_sessions s WHERE s.club_id = p_club_id
  ) INTO v_has_history;

  IF NOT (v_has_feature OR v_has_history) THEN
    RAISE EXCEPTION 'FEATURE_REQUIRES_PRO';
  END IF;

  -- Aggregate sessions + per-session ticket & canteen revenue
  WITH sess AS (
    SELECT
      s.id,
      s.title,
      s.session_date,
      s.start_time,
      s.end_time,
      s.status
    FROM public.social_sessions s
    WHERE s.club_id = p_club_id
      AND s.session_date BETWEEN v_from AND v_to
  ),
  ticket_agg AS (
    SELECT
      e.session_id,
      COUNT(*)::INT AS entries_count,
      COUNT(*) FILTER (WHERE NOT e.is_guest)::INT AS member_count,
      COUNT(*) FILTER (WHERE e.is_guest)::INT AS guest_count,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status = 'paid'), 0)::NUMERIC(14,0) AS tickets_paid,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_status IN ('unpaid', 'pending_review')), 0)::NUMERIC(14,0) AS tickets_unpaid
    FROM public.social_session_entries e
    JOIN sess s ON s.id = e.session_id
    WHERE e.checkin_status NOT IN ('cancelled', 'no_show')
    GROUP BY e.session_id
  ),
  drink_agg AS (
    SELECT
      o.session_id,
      COUNT(*)::INT AS orders_count,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid'), 0)::NUMERIC(14,0) AS canteen_paid,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status <> 'paid' AND o.payment_status <> 'waived'), 0)::NUMERIC(14,0) AS canteen_unpaid
    FROM public.social_drink_orders o
    JOIN sess s ON s.id = o.session_id
    WHERE o.status <> 'cancelled'
    GROUP BY o.session_id
  ),
  synced AS (
    SELECT
      tx.source_social_session_id AS session_id,
      tx.id AS tx_id
    FROM public.club_finance_transactions tx
    WHERE tx.club_id = p_club_id
      AND tx.source_social_session_id IS NOT NULL
      AND tx.status NOT IN ('rejected', 'reversed')
  )
  SELECT
    COALESCE(SUM(COALESCE(ta.tickets_paid, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.tickets_unpaid, 0)), 0)::NUMERIC(14,0),
    COALESCE(SUM(COALESCE(ta.member_count, 0)), 0)::INT,
    COALESCE(SUM(COALESCE(ta.guest_count, 0)), 0)::INT,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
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
          'synced_to_ledger', (sy.tx_id IS NOT NULL),
          'ledger_transaction_id', sy.tx_id
        )
        ORDER BY s.session_date DESC, s.start_time DESC
      ),
      '[]'::jsonb
    )
  INTO v_tickets_paid, v_tickets_unpaid, v_member_entries, v_guest_entries, v_sessions
  FROM sess s
  LEFT JOIN ticket_agg ta ON ta.session_id = s.id
  LEFT JOIN drink_agg da ON da.session_id = s.id
  LEFT JOIN synced sy ON sy.session_id = s.id;

  -- All club canteen orders in date range (includes water_match orders without session_id)
  SELECT
    COUNT(*)::INT,
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid'), 0)::NUMERIC(14,0),
    COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status <> 'paid' AND o.payment_status <> 'waived'), 0)::NUMERIC(14,0)
  INTO v_canteen_orders, v_canteen_paid, v_canteen_unpaid
  FROM public.social_drink_orders o
  WHERE o.club_id = p_club_id
    AND o.status <> 'cancelled'
    AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;

  -- Top 5 best-selling canteen items
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'item_name', t.item_name,
        'qty', t.qty,
        'revenue_vnd', t.revenue_vnd
      )
      ORDER BY t.qty DESC, t.revenue_vnd DESC
    ),
    '[]'::jsonb
  )
  INTO v_top_items
  FROM (
    SELECT
      oi.item_name_snapshot AS item_name,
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

  RETURN jsonb_build_object(
    'from_date', v_from,
    'to_date', v_to,
    'is_read_only', (NOT v_has_feature),
    'totals', jsonb_build_object(
      'total_collected_vnd', v_tickets_paid + v_canteen_paid,
      'social_tickets_paid_vnd', v_tickets_paid,
      'social_tickets_unpaid_vnd', v_tickets_unpaid,
      'social_member_entries', v_member_entries,
      'social_guest_entries', v_guest_entries,
      'canteen_paid_vnd', v_canteen_paid,
      'canteen_unpaid_vnd', v_canteen_unpaid,
      'canteen_orders_count', v_canteen_orders,
      'court_bookings_revenue_vnd', 0,
      'total_unpaid_vnd', v_tickets_unpaid + v_canteen_unpaid
    ),
    'top_canteen_items', v_top_items,
    'sessions', v_sessions
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_club_venue_revenue_summary(UUID, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_club_venue_revenue_summary(UUID, DATE, DATE) TO authenticated;

-- ============================================================
-- 3. RPC: sync_social_session_revenue_to_club_ledger (idempotent)
-- ============================================================
CREATE OR REPLACE FUNCTION public.sync_social_session_revenue_to_club_ledger(
  p_session_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_session public.social_sessions%ROWTYPE;
  v_existing_tx_id UUID;
  v_tickets_paid NUMERIC(14,0) := 0;
  v_canteen_paid NUMERIC(14,0) := 0;
  v_total_paid NUMERIC(14,0) := 0;
  v_category_id UUID;
  v_tx_id UUID;
  v_ref_code TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_session
  FROM public.social_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF NOT (public.is_club_staff(v_session.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  PERFORM public._assert_club_venue_feature(v_session.club_id);

  -- Idempotency check
  SELECT tx.id INTO v_existing_tx_id
  FROM public.club_finance_transactions tx
  WHERE tx.source_social_session_id = p_session_id
    AND tx.status NOT IN ('rejected', 'reversed')
  LIMIT 1;

  IF v_existing_tx_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_synced', true,
      'transaction_id', v_existing_tx_id
    );
  END IF;

  SELECT COALESCE(SUM(e.fee_amount), 0)::NUMERIC(14,0)
  INTO v_tickets_paid
  FROM public.social_session_entries e
  WHERE e.session_id = p_session_id
    AND e.checkin_status NOT IN ('cancelled', 'no_show')
    AND e.payment_status = 'paid';

  SELECT COALESCE(SUM(o.total_amount_vnd), 0)::NUMERIC(14,0)
  INTO v_canteen_paid
  FROM public.social_drink_orders o
  WHERE o.session_id = p_session_id
    AND o.status <> 'cancelled'
    AND o.payment_status = 'paid';

  v_total_paid := v_tickets_paid + v_canteen_paid;

  IF v_total_paid <= 0 THEN
    RAISE EXCEPTION 'NO_COLLECTED_REVENUE_TO_SYNC';
  END IF;

  -- Ensure income category exists for club
  INSERT INTO public.club_finance_categories (club_id, name, code, direction, is_active, sort_order)
  VALUES (v_session.club_id, 'Doanh thu Xé vé & Quầy nước', 'social_venue_revenue', 'income', true, 50)
  ON CONFLICT (club_id, code) DO UPDATE SET is_active = true
  RETURNING id INTO v_category_id;

  v_ref_code := 'SOCIAL-' || upper(left(replace(p_session_id::text, '-', ''), 8));

  INSERT INTO public.club_finance_transactions (
    club_id,
    direction,
    status,
    amount,
    currency,
    category_id,
    payment_method,
    reference_code,
    source_social_session_id,
    created_by,
    submitted_at,
    approved_by,
    approved_at,
    posted_at,
    reason
  )
  VALUES (
    v_session.club_id,
    'income',
    'posted',
    v_total_paid,
    'VND',
    v_category_id,
    'mixed',
    v_ref_code,
    p_session_id,
    v_uid,
    now(),
    v_uid,
    now(),
    now(),
    format(
      'Chốt ca "%s" (%s): Vé xé %sđ + Quầy nước %sđ',
      v_session.title,
      to_char(v_session.session_date, 'DD/MM/YYYY'),
      trim(to_char(v_tickets_paid, '999,999,999')),
      trim(to_char(v_canteen_paid, '999,999,999'))
    )
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.club_finance_ledger_entries (
    club_id,
    transaction_id,
    account_key,
    direction,
    amount,
    currency,
    posted_at
  )
  VALUES (
    v_session.club_id,
    v_tx_id,
    'club_cash',
    'income',
    v_total_paid,
    'VND',
    now()
  );

  INSERT INTO public.audit_logs (
    club_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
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
      'total_paid_vnd', v_total_paid
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'already_synced', false,
    'transaction_id', v_tx_id,
    'total_paid_vnd', v_total_paid
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_social_session_revenue_to_club_ledger(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_social_session_revenue_to_club_ledger(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
