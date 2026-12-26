-- =============================================================================
-- Migration 193: Bridge Kèo Nước (water_matches) ↔ Quầy Nước CLB (social_drink_orders)
-- 100% Additive-Only — Server-side pricing, 1 active order per match, auto-settle on delivery
-- =============================================================================

-- 1. Extend public.social_drink_orders
ALTER TABLE public.social_drink_orders
  ALTER COLUMN session_id DROP NOT NULL;

ALTER TABLE public.social_drink_orders
  ADD COLUMN IF NOT EXISTS water_match_id UUID REFERENCES public.water_matches(id) ON DELETE SET NULL;

ALTER TABLE public.social_drink_orders
  ADD COLUMN IF NOT EXISTS order_source TEXT NOT NULL DEFAULT 'social_session';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.social_drink_orders'::regclass
      AND conname = 'social_drink_orders_order_source_check'
  ) THEN
    ALTER TABLE public.social_drink_orders
      ADD CONSTRAINT social_drink_orders_order_source_check
      CHECK (order_source IN ('social_session', 'water_match', 'walk_in'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_social_drink_orders_unique_active_water_match
  ON public.social_drink_orders (water_match_id)
  WHERE water_match_id IS NOT NULL AND status <> 'cancelled';

CREATE INDEX IF NOT EXISTS idx_social_drink_orders_club_status_created
  ON public.social_drink_orders (club_id, status, created_at DESC);

-- 2. Update RLS Policies for social_drink_orders & social_drink_order_items
DROP POLICY IF EXISTS "social_drink_orders_select_host_or_owner" ON public.social_drink_orders;
CREATE POLICY "social_drink_orders_select_host_or_owner" ON public.social_drink_orders
  FOR SELECT TO authenticated
  USING (
    public.is_club_venue_host(club_id)
    OR public.is_platform_admin()
    OR ordered_by_user_id = (SELECT auth.uid())
    OR (water_match_id IS NOT NULL AND public.is_club_member(club_id))
  );

DROP POLICY IF EXISTS "social_drink_order_items_select_host_or_owner" ON public.social_drink_order_items;
CREATE POLICY "social_drink_order_items_select_host_or_owner" ON public.social_drink_order_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.social_drink_orders o
      WHERE o.id = social_drink_order_items.order_id
        AND (
          public.is_club_venue_host(o.club_id)
          OR public.is_platform_admin()
          OR o.ordered_by_user_id = (SELECT auth.uid())
          OR (o.water_match_id IS NOT NULL AND public.is_club_member(o.club_id))
        )
    )
  );

REVOKE INSERT, UPDATE, DELETE ON TABLE public.social_drink_orders FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.social_drink_order_items FROM anon, authenticated;

-- 3. RPC 1: create_water_match_drink_order
CREATE OR REPLACE FUNCTION public.create_water_match_drink_order(
  p_water_match_id UUID,
  p_items JSONB,
  p_court_id UUID DEFAULT NULL,
  p_delivery_location_label TEXT DEFAULT NULL,
  p_note TEXT DEFAULT NULL,
  p_payment_mode TEXT DEFAULT 'add_to_tab'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_wm public.water_matches%ROWTYPE;
  v_is_venue_owner BOOLEAN := false;
  v_win_role TEXT;
  v_lose_role TEXT;
  v_include_referee BOOLEAN := false;
  v_winners_text TEXT := '';
  v_losers_text TEXT := '';
  v_referee_name TEXT := NULL;
  v_loser_player_ids UUID[] := ARRAY[]::UUID[];
  v_loser_user_ids UUID[] := ARRAY[]::UUID[];
  v_caller_in_losers BOOLEAN := false;
  v_session_id UUID := NULL;
  v_entry_id UUID := NULL;
  v_payment_mode TEXT := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_mode, ''))), ''), 'add_to_tab');
  v_court_id UUID := p_court_id;
  v_delivery_label TEXT := NULL;
  v_customer_name TEXT := NULL;
  v_final_note TEXT := NULL;
  v_total_vnd NUMERIC(12,0) := 0;
  v_order public.social_drink_orders%ROWTYPE;
  v_elem JSONB;
  v_item_id UUID;
  v_qty INTEGER;
  v_item_row public.club_canteen_items%ROWTYPE;
  v_line_total NUMERIC(12,0);
  v_items_snapshot JSONB := '[]'::jsonb;
  v_staff_ids JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_payment_mode NOT IN ('add_to_tab', 'transfer_now', 'cash_on_delivery') THEN
    v_payment_mode := 'add_to_tab';
  END IF;

  -- Lock the water match row to guard against concurrent duplicate orders
  SELECT * INTO v_wm
  FROM public.water_matches
  WHERE id = p_water_match_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_FOUND';
  END IF;

  IF v_wm.status <> 'completed' OR v_wm.treat_status <> 'pending' THEN
    RAISE EXCEPTION 'WATER_MATCH_NOT_ELIGIBLE';
  END IF;

  SELECT COALESCE(is_venue_owner, false) INTO v_is_venue_owner
  FROM public.clubs
  WHERE id = v_wm.club_id;

  IF NOT v_is_venue_owner THEN
    RAISE EXCEPTION 'CLUB_CANTEEN_NOT_ENABLED';
  END IF;

  IF NOT (public.is_club_member(v_wm.club_id) OR public.is_club_venue_host(v_wm.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.social_drink_orders
    WHERE water_match_id = p_water_match_id
      AND status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'WATER_MATCH_ORDER_ALREADY_EXISTS';
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED';
  END IF;

  v_win_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_a' ELSE 'team_b' END;
  v_lose_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_b' ELSE 'team_a' END;
  v_include_referee := COALESCE(v_wm.drink_rule->'loser_pays_for', '[]'::jsonb) @> '["referee"]'::jsonb;

  -- Gather participant display names
  SELECT COALESCE(string_agg(
    COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pl.name), ''), 'VĐV CLB'),
    ' – ' ORDER BY wmp.created_at
  ), '')
  INTO v_winners_text
  FROM public.water_match_participants wmp
  LEFT JOIN public.players pl ON pl.id = wmp.player_id
  LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
  WHERE wmp.water_match_id = p_water_match_id
    AND wmp.role = v_win_role;

  SELECT
    COALESCE(string_agg(
      COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pl.name), ''), 'VĐV CLB'),
      ' – ' ORDER BY wmp.created_at
    ), ''),
    COALESCE(array_agg(wmp.player_id), ARRAY[]::UUID[]),
    COALESCE(array_agg(pl.profile_id) FILTER (WHERE pl.profile_id IS NOT NULL), ARRAY[]::UUID[]),
    COALESCE(bool_or(pl.profile_id = v_uid), false)
  INTO v_losers_text, v_loser_player_ids, v_loser_user_ids, v_caller_in_losers
  FROM public.water_match_participants wmp
  LEFT JOIN public.players pl ON pl.id = wmp.player_id
  LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
  WHERE wmp.water_match_id = p_water_match_id
    AND wmp.role = v_lose_role;

  IF v_include_referee THEN
    SELECT COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pl.name), ''), 'Trọng tài')
    INTO v_referee_name
    FROM public.water_match_participants wmp
    LEFT JOIN public.players pl ON pl.id = wmp.player_id
    LEFT JOIN public.profiles pr ON pr.id = pl.profile_id
    WHERE wmp.water_match_id = p_water_match_id
      AND wmp.role = 'referee'
    LIMIT 1;
  END IF;

  -- Auto-link today's active social session if any
  SELECT s.id INTO v_session_id
  FROM public.social_sessions s
  WHERE s.club_id = v_wm.club_id
    AND s.status IN ('open', 'in_progress')
  ORDER BY
    (s.session_date = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) DESC,
    s.created_at DESC
  LIMIT 1;

  IF v_session_id IS NOT NULL THEN
    -- Priority 1: caller's entry if caller is in losing team
    IF v_caller_in_losers THEN
      SELECT e.id INTO v_entry_id
      FROM public.social_session_entries e
      WHERE e.session_id = v_session_id
        AND e.checkin_status <> 'cancelled'
        AND e.user_id = v_uid
      ORDER BY e.created_at ASC
      LIMIT 1;
    END IF;

    -- Priority 2: any checked-in losing team member
    IF v_entry_id IS NULL AND (array_length(v_loser_player_ids, 1) > 0 OR array_length(v_loser_user_ids, 1) > 0) THEN
      SELECT e.id INTO v_entry_id
      FROM public.social_session_entries e
      WHERE e.session_id = v_session_id
        AND e.checkin_status <> 'cancelled'
        AND (
          (e.player_id IS NOT NULL AND e.player_id = ANY(v_loser_player_ids))
          OR (e.user_id IS NOT NULL AND e.user_id = ANY(v_loser_user_ids))
        )
      ORDER BY (e.checkin_status IN ('checked_in', 'playing', 'resting')) DESC, e.created_at ASC
      LIMIT 1;
    END IF;

    -- Priority 3: caller's own entry
    IF v_entry_id IS NULL THEN
      SELECT e.id INTO v_entry_id
      FROM public.social_session_entries e
      WHERE e.session_id = v_session_id
        AND e.checkin_status <> 'cancelled'
        AND e.user_id = v_uid
      ORDER BY e.created_at ASC
      LIMIT 1;
    END IF;
  END IF;

  -- Downgrade add_to_tab when no active session/entry to bill against
  IF v_payment_mode = 'add_to_tab' AND (v_session_id IS NULL OR v_entry_id IS NULL) THEN
    v_payment_mode := 'transfer_now';
  END IF;

  -- Resolve delivery location
  IF v_court_id IS NOT NULL THEN
    SELECT c.name INTO v_delivery_label
    FROM public.club_courts c
    WHERE c.id = v_court_id
      AND c.club_id = v_wm.club_id
      AND c.is_active = true;
    IF NOT FOUND THEN
      v_court_id := NULL;
      v_delivery_label := NULL;
    END IF;
  END IF;

  v_delivery_label := COALESCE(
    NULLIF(btrim(COALESCE(p_delivery_location_label, '')), ''),
    NULLIF(btrim(COALESCE(v_delivery_label, '')), ''),
    NULLIF(btrim(COALESCE(v_wm.court_label, '')), ''),
    'Khu chờ / Quầy'
  );

  -- Customer snapshot name = losing team names (fallback caller profile)
  v_customer_name := NULLIF(btrim(v_losers_text), '');
  IF v_customer_name IS NULL THEN
    SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(name), ''), NULLIF(btrim(full_name), ''), 'Đội Kèo Nước')
    INTO v_customer_name
    FROM public.profiles
    WHERE id = v_uid;
  END IF;
  v_customer_name := COALESCE(v_customer_name, 'Đội Kèo Nước');

  -- Auto note
  v_final_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_final_note IS NULL THEN
    v_final_note := 'Kèo Nước: ' || COALESCE(NULLIF(v_losers_text, ''), 'Đội thua')
      || ' mời ' || COALESCE(NULLIF(v_winners_text, ''), 'Đội thắng')
      || CASE WHEN v_referee_name IS NOT NULL THEN ' + TT ' || v_referee_name ELSE '' END;
  END IF;

  -- Insert order header (total updated after strict server-side item pricing)
  INSERT INTO public.social_drink_orders (
    session_id, club_id, entry_id, ordered_by_user_id, customer_name,
    court_id, delivery_location_label, note, total_amount_vnd,
    status, payment_mode, payment_status, water_match_id, order_source
  )
  VALUES (
    v_session_id, v_wm.club_id, v_entry_id, v_uid, v_customer_name,
    v_court_id, v_delivery_label, v_final_note, 0,
    'pending', v_payment_mode, 'unpaid', p_water_match_id, 'water_match'
  )
  RETURNING * INTO v_order;

  -- Strictly price every line item from club_canteen_items (IGNORE client prices!)
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_item_id := (v_elem->>'item_id')::uuid;
    v_qty := COALESCE((v_elem->>'quantity')::integer, 0);

    IF v_qty < 1 OR v_qty > 20 THEN
      RAISE EXCEPTION 'INVALID_ITEM_QUANTITY';
    END IF;

    SELECT * INTO v_item_row
    FROM public.club_canteen_items
    WHERE id = v_item_id
      AND club_id = v_wm.club_id
      AND is_active = true
      AND is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_UNAVAILABLE';
    END IF;

    v_line_total := v_item_row.price_vnd * v_qty;
    v_total_vnd := v_total_vnd + v_line_total;

    INSERT INTO public.social_drink_order_items (
      order_id, item_id, item_name_snapshot, unit_price_vnd, quantity, line_total_vnd
    )
    VALUES (
      v_order.id, v_item_row.id, v_item_row.name, v_item_row.price_vnd, v_qty, v_line_total
    );

    v_items_snapshot := v_items_snapshot || jsonb_build_array(
      jsonb_build_object(
        'item_id', v_item_row.id,
        'item_name_snapshot', v_item_row.name,
        'unit_price_vnd', v_item_row.price_vnd,
        'quantity', v_qty,
        'line_total_vnd', v_line_total
      )
    );
  END LOOP;

  UPDATE public.social_drink_orders
  SET total_amount_vnd = v_total_vnd, updated_at = now()
  WHERE id = v_order.id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_wm.club_id,
    v_uid,
    'create_water_match_drink_order',
    'social_drink_order',
    v_order.id,
    jsonb_build_object(
      'water_match_id', p_water_match_id,
      'session_id', v_session_id,
      'entry_id', v_entry_id,
      'total_amount_vnd', v_total_vnd,
      'payment_mode', v_payment_mode,
      'delivery_location_label', v_delivery_label
    )
  );

  SELECT COALESCE(jsonb_agg(DISTINCT cm.user_id), '[]'::jsonb)
  INTO v_staff_ids
  FROM public.club_members cm
  WHERE cm.club_id = v_wm.club_id
    AND cm.status = 'active'
    AND (
      cm.role::text = ANY(ARRAY['owner', 'admin', 'coordinator'])
      OR EXISTS (
        SELECT 1 FROM public.club_membership_roles cmr
        WHERE cmr.membership_id = cm.id
          AND cmr.revoked_at IS NULL
          AND cmr.role_key = ANY(ARRAY['owner', 'admin', 'coordinator', 'activity_organizer'])
      )
    )
    AND cm.user_id <> v_uid;

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'water_match_id', p_water_match_id,
    'session_id', v_session_id,
    'entry_id', v_entry_id,
    'customer_name', v_customer_name,
    'court_id', v_court_id,
    'delivery_location_label', v_delivery_label,
    'note', v_final_note,
    'total_amount_vnd', v_total_vnd,
    'status', 'pending',
    'payment_mode', v_payment_mode,
    'payment_status', 'unpaid',
    'order_source', 'water_match',
    'items', v_items_snapshot,
    'staff_notify_user_ids', v_staff_ids
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_water_match_drink_order(UUID, JSONB, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_water_match_drink_order(UUID, JSONB, UUID, TEXT, TEXT, TEXT) TO authenticated;

-- 4. RPC 2: Upgrade update_social_drink_order_status with Water Match auto-settlement
CREATE OR REPLACE FUNCTION public.update_social_drink_order_status(
  p_order_id UUID,
  p_status TEXT,
  p_payment_status TEXT DEFAULT NULL,
  p_cancel_reason TEXT DEFAULT NULL,
  p_entry_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_order public.social_drink_orders%ROWTYPE;
  v_is_host BOOLEAN := false;
  v_next_status TEXT := lower(btrim(COALESCE(p_status, '')));
  v_next_payment TEXT;
  v_wm public.water_matches%ROWTYPE;
  v_win_role TEXT;
  v_include_referee BOOLEAN := false;
  v_auto_settled BOOLEAN := false;
  v_participant_user_ids JSONB := '[]'::jsonb;
BEGIN
  IF v_next_status NOT IN ('pending', 'preparing', 'delivering', 'delivered', 'cancelled') THEN
    RAISE EXCEPTION 'INVALID_ORDER_STATUS';
  END IF;

  SELECT * INTO v_order FROM public.social_drink_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_host := public.is_club_venue_host(v_order.club_id) OR public.is_platform_admin();
  END IF;

  IF NOT v_is_host THEN
    -- Non-host may ONLY cancel their own order while it is still 'pending'
    IF v_next_status <> 'cancelled'
       OR v_order.status <> 'pending'
       OR p_payment_status IS NOT NULL
       OR NOT (
         (v_uid IS NOT NULL AND v_order.ordered_by_user_id = v_uid)
         OR (p_entry_id IS NOT NULL AND v_order.entry_id = p_entry_id)
       )
    THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
    END IF;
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
    cancel_reason = CASE
      WHEN v_next_status = 'cancelled' THEN COALESCE(NULLIF(btrim(p_cancel_reason), ''), cancel_reason)
      ELSE cancel_reason
    END,
    served_by = CASE WHEN v_is_host THEN v_uid ELSE served_by END,
    delivered_at = CASE WHEN v_next_status = 'delivered' AND delivered_at IS NULL THEN now() ELSE delivered_at END,
    paid_at = CASE WHEN v_next_payment = 'paid' AND paid_at IS NULL THEN now() ELSE paid_at END,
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
      'total_amount_vnd', v_order.total_amount_vnd,
      'cancel_reason', v_order.cancel_reason
    )
  );

  -- Auto-settle linked Kèo Nước when delivered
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
        AND (
          role = v_win_role
          OR (v_include_referee AND role = 'referee')
        );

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
$$;

GRANT EXECUTE ON FUNCTION public.update_social_drink_order_status(UUID, TEXT, TEXT, TEXT, UUID) TO anon, authenticated;

-- 5. RPC 3: list_club_live_canteen_orders (Club-wide live queue incl. standalone Kèo Nước orders)
CREATE OR REPLACE FUNCTION public.list_club_live_canteen_orders(
  p_club_id UUID,
  p_session_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

REVOKE ALL ON FUNCTION public.list_club_live_canteen_orders(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_club_live_canteen_orders(UUID, UUID) TO authenticated;

-- 6. RPC 4: Update get_social_session_canteen_summary to include water_match_id & order_source
CREATE OR REPLACE FUNCTION public.get_social_session_canteen_summary(p_session_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.social_sessions%ROWTYPE;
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
$$;

REVOKE ALL ON FUNCTION public.get_social_session_canteen_summary(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_social_session_canteen_summary(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
