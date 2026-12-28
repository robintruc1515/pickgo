-- ============================================================================
-- Migration 211: Venue-Host Anti-Loss Wave 1
-- Canteen Inventory Tracking, Case-to-Unit Restocking, Shift Stocktake Counts & COGS Gross Profit
-- 100% Additive-Only
-- ============================================================================

-- 1. Extend public.club_canteen_items (additive; unit_label already exists)
ALTER TABLE public.club_canteen_items
  ADD COLUMN IF NOT EXISTS track_inventory BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS case_size INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS stock_qty INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS low_stock_threshold INTEGER NOT NULL DEFAULT 6,
  ADD COLUMN IF NOT EXISTS cost_price_vnd NUMERIC(12,0) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'club_canteen_items_case_size_check'
  ) THEN
    ALTER TABLE public.club_canteen_items
      ADD CONSTRAINT club_canteen_items_case_size_check CHECK (case_size BETWEEN 1 AND 200);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'club_canteen_items_low_stock_threshold_check'
  ) THEN
    ALTER TABLE public.club_canteen_items
      ADD CONSTRAINT club_canteen_items_low_stock_threshold_check CHECK (low_stock_threshold >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'club_canteen_items_cost_price_vnd_check'
  ) THEN
    ALTER TABLE public.club_canteen_items
      ADD CONSTRAINT club_canteen_items_cost_price_vnd_check CHECK (cost_price_vnd >= 0);
  END IF;
END $$;

-- 2. Extend public.social_drink_order_items with historical unit_cost_snapshot
ALTER TABLE public.social_drink_order_items
  ADD COLUMN IF NOT EXISTS unit_cost_snapshot NUMERIC(12,0) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'social_drink_order_items_unit_cost_snapshot_check'
  ) THEN
    ALTER TABLE public.social_drink_order_items
      ADD CONSTRAINT social_drink_order_items_unit_cost_snapshot_check CHECK (unit_cost_snapshot >= 0);
  END IF;
END $$;

-- 3. Strict column-level privacy: cost_price_vnd & unit_cost_snapshot NEVER readable via PostgREST by anon/authenticated
REVOKE SELECT ON TABLE public.club_canteen_items FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, club_id, name, category, price_vnd, unit_label, image_url,
  is_available, is_active, sort_order, created_at, updated_at,
  track_inventory, case_size, stock_qty, low_stock_threshold
) ON public.club_canteen_items TO anon, authenticated;

REVOKE SELECT ON TABLE public.social_drink_order_items FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, order_id, item_id, item_name_snapshot, unit_price_vnd, quantity, line_total_vnd
) ON public.social_drink_order_items TO anon, authenticated;

-- 4. Append-only stock movements ledger
CREATE TABLE IF NOT EXISTS public.club_canteen_stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.club_canteen_items(id) ON DELETE CASCADE,
  shift_id UUID REFERENCES public.venue_staff_shifts(id) ON DELETE SET NULL,
  order_id UUID REFERENCES public.social_drink_orders(id) ON DELETE SET NULL,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN (
      'restock',
      'sale',
      'sale_cancel_return',
      'internal_use',
      'damage_loss',
      'guest_comp',
      'shift_count_adjust',
      'manual_adjust'
    )
  ),
  qty_delta INTEGER NOT NULL,
  qty_after INTEGER NOT NULL,
  unit_cost_vnd NUMERIC(12,0),
  total_cost_vnd NUMERIC(14,0),
  payment_method TEXT CHECK (payment_method IN ('cash', 'bank_transfer', 'unspecified')),
  note TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_canteen_stock_movements_club_item_created
  ON public.club_canteen_stock_movements (club_id, item_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_canteen_stock_movements_shift
  ON public.club_canteen_stock_movements (shift_id)
  WHERE shift_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_movement_order_item_type
  ON public.club_canteen_stock_movements (order_id, item_id, movement_type)
  WHERE order_id IS NOT NULL;

ALTER TABLE public.club_canteen_stock_movements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.club_canteen_stock_movements FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.club_canteen_stock_movements FROM authenticated;
GRANT SELECT ON TABLE public.club_canteen_stock_movements TO authenticated;

DROP POLICY IF EXISTS "canteen_stock_movements_select_managers" ON public.club_canteen_stock_movements;
CREATE POLICY "canteen_stock_movements_select_managers"
  ON public.club_canteen_stock_movements
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.has_venue_permission(club_id, 'view_revenue_reports')
  );

-- 5. Shift stocktake inventory counts
CREATE TABLE IF NOT EXISTS public.venue_shift_inventory_counts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  shift_id UUID NOT NULL REFERENCES public.venue_staff_shifts(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.club_canteen_items(id) ON DELETE CASCADE,
  count_stage TEXT NOT NULL CHECK (count_stage IN ('open', 'close')),
  system_qty INTEGER NOT NULL,
  actual_qty INTEGER NOT NULL CHECK (actual_qty >= 0),
  variance_qty INTEGER NOT NULL,
  unit_cost_snapshot NUMERIC(12,0) NOT NULL DEFAULT 0,
  variance_value_vnd NUMERIC(14,0) NOT NULL DEFAULT 0,
  adjusted_movement_id UUID REFERENCES public.club_canteen_stock_movements(id) ON DELETE SET NULL,
  note TEXT,
  counted_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shift_id, item_id, count_stage)
);

CREATE INDEX IF NOT EXISTS idx_venue_shift_inventory_counts_club_shift
  ON public.venue_shift_inventory_counts (club_id, shift_id, count_stage);

ALTER TABLE public.venue_shift_inventory_counts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.venue_shift_inventory_counts FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.venue_shift_inventory_counts FROM authenticated;
GRANT SELECT ON TABLE public.venue_shift_inventory_counts TO authenticated;

DROP POLICY IF EXISTS "shift_inventory_counts_select_managers" ON public.venue_shift_inventory_counts;
CREATE POLICY "shift_inventory_counts_select_managers"
  ON public.venue_shift_inventory_counts
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.has_venue_permission(club_id, 'view_revenue_reports')
    OR public.has_venue_permission(club_id, 'manage_staff')
  );

-- 6. Helper: check whether caller can view canteen cost prices / COGS
CREATE OR REPLACE FUNCTION public._can_view_canteen_cost(p_club_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT (
    public.is_platform_admin()
    OR public._is_club_owner_or_admin(p_club_id, (SELECT auth.uid()))
    OR public.has_venue_permission(p_club_id, 'view_revenue_reports')
  );
$function$;

REVOKE ALL ON FUNCTION public._can_view_canteen_cost(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_view_canteen_cost(uuid) TO authenticated;

-- 7. Update create_social_drink_order to snapshot unit_cost_snapshot
CREATE OR REPLACE FUNCTION public.create_social_drink_order(
  p_session_id uuid,
  p_items jsonb,
  p_entry_id uuid DEFAULT NULL::uuid,
  p_customer_name text DEFAULT NULL::text,
  p_court_id uuid DEFAULT NULL::uuid,
  p_delivery_location_label text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text,
  p_payment_mode text DEFAULT 'add_to_tab'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.social_sessions%ROWTYPE;
  v_is_host BOOLEAN := false;
  v_entry public.social_session_entries%ROWTYPE;
  v_entry_id UUID := NULL;
  v_customer_name TEXT;
  v_court_id UUID := p_court_id;
  v_delivery_label TEXT;
  v_payment_mode TEXT := COALESCE(NULLIF(p_payment_mode, ''), 'add_to_tab');
  v_order_count INTEGER := 0;
  v_total_vnd NUMERIC(12,0) := 0;
  v_order public.social_drink_orders%ROWTYPE;
  v_elem JSONB;
  v_item_id UUID;
  v_qty INTEGER;
  v_item_row public.club_canteen_items%ROWTYPE;
  v_line_total NUMERIC(12,0);
  v_items_snapshot JSONB := '[]'::jsonb;
  v_staff_ids JSONB := '[]'::jsonb;
  v_shift_id UUID := NULL;
BEGIN
  IF v_payment_mode NOT IN ('add_to_tab', 'transfer_now', 'cash_on_delivery') THEN v_payment_mode := 'add_to_tab'; END IF;
  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  PERFORM public._assert_club_venue_feature(v_session.club_id);
  IF v_session.status NOT IN ('open', 'in_progress') THEN RAISE EXCEPTION 'SESSION_CLOSED'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED'; END IF;
  IF v_uid IS NOT NULL THEN
    v_is_host := public.has_venue_permission(v_session.club_id, 'serve_orders') OR public.has_venue_permission(v_session.club_id, 'collect_payments');
    IF v_is_host THEN v_shift_id := public._get_active_venue_shift_id(v_session.club_id, v_uid); END IF;
  END IF;
  IF p_entry_id IS NOT NULL THEN
    SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id AND session_id = p_session_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'ENTRY_NOT_IN_SESSION'; END IF;
    IF NOT v_is_host AND NOT v_session.allow_public_dropin AND v_entry.user_id IS DISTINCT FROM v_uid THEN RAISE EXCEPTION 'FORBIDDEN_ORDER_ENTRY'; END IF;
    v_entry_id := v_entry.id;
  ELSIF v_uid IS NOT NULL THEN
    SELECT * INTO v_entry FROM public.social_session_entries WHERE session_id = p_session_id AND user_id = v_uid AND checkin_status <> 'cancelled' LIMIT 1;
    IF FOUND THEN v_entry_id := v_entry.id; ELSIF NOT v_is_host AND NOT v_session.allow_public_dropin THEN RAISE EXCEPTION 'MUST_JOIN_SESSION_FIRST'; END IF;
  ELSIF NOT v_session.allow_public_dropin THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT v_is_host THEN
    IF v_entry_id IS NOT NULL THEN SELECT count(*)::integer INTO v_order_count FROM public.social_drink_orders WHERE session_id = p_session_id AND entry_id = v_entry_id AND status <> 'cancelled';
    ELSIF v_uid IS NOT NULL THEN SELECT count(*)::integer INTO v_order_count FROM public.social_drink_orders WHERE session_id = p_session_id AND ordered_by_user_id = v_uid AND status <> 'cancelled'; END IF;
    IF v_order_count >= 20 THEN RAISE EXCEPTION 'ORDER_LIMIT_EXCEEDED'; END IF;
  END IF;
  v_customer_name := NULLIF(btrim(COALESCE(p_customer_name, '')), '');
  IF v_customer_name IS NULL AND v_entry_id IS NOT NULL THEN v_customer_name := v_entry.display_name; END IF;
  IF v_customer_name IS NULL AND v_uid IS NOT NULL THEN SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(full_name), ''), 'Khách') INTO v_customer_name FROM public.profiles WHERE id = v_uid; END IF;
  v_customer_name := COALESCE(v_customer_name, 'Khách sân');
  IF v_court_id IS NULL AND v_entry_id IS NOT NULL THEN
    SELECT m.court_id, c.name INTO v_court_id, v_delivery_label FROM public.social_court_matches m JOIN public.club_courts c ON c.id = m.court_id WHERE m.session_id = p_session_id AND m.status IN ('calling', 'playing') AND (v_entry_id = ANY(m.team_a_entry_ids) OR v_entry_id = ANY(m.team_b_entry_ids)) ORDER BY m.started_at DESC LIMIT 1;
  ELSIF v_court_id IS NOT NULL THEN
    SELECT name INTO v_delivery_label FROM public.club_courts WHERE id = v_court_id AND club_id = v_session.club_id;
    IF NOT FOUND THEN v_court_id := NULL; END IF;
  END IF;
  v_delivery_label := COALESCE(NULLIF(btrim(COALESCE(v_delivery_label, '')), ''), NULLIF(btrim(COALESCE(p_delivery_location_label, '')), ''), 'Khu chờ / Quầy');
  INSERT INTO public.social_drink_orders (session_id, club_id, entry_id, ordered_by_user_id, customer_name, court_id, delivery_location_label, note, total_amount_vnd, status, payment_mode, payment_status, shift_id)
  VALUES (p_session_id, v_session.club_id, v_entry_id, v_uid, v_customer_name, v_court_id, v_delivery_label, NULLIF(btrim(COALESCE(p_note, '')), ''), 0, 'pending', v_payment_mode, 'unpaid', v_shift_id) RETURNING * INTO v_order;
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_id := (v_elem->>'item_id')::uuid; v_qty := COALESCE((v_elem->>'quantity')::integer, 0);
    IF v_qty < 1 OR v_qty > 20 THEN RAISE EXCEPTION 'INVALID_ITEM_QUANTITY'; END IF;
    SELECT * INTO v_item_row FROM public.club_canteen_items WHERE id = v_item_id AND club_id = v_session.club_id AND is_active = true AND is_available = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_UNAVAILABLE'; END IF;
    v_line_total := v_item_row.price_vnd * v_qty; v_total_vnd := v_total_vnd + v_line_total;
    INSERT INTO public.social_drink_order_items (order_id, item_id, item_name_snapshot, unit_price_vnd, unit_cost_snapshot, quantity, line_total_vnd)
    VALUES (v_order.id, v_item_row.id, v_item_row.name, v_item_row.price_vnd, COALESCE(v_item_row.cost_price_vnd, 0), v_qty, v_line_total);
    v_items_snapshot := v_items_snapshot || jsonb_build_array(jsonb_build_object('item_id', v_item_row.id, 'item_name_snapshot', v_item_row.name, 'unit_price_vnd', v_item_row.price_vnd, 'quantity', v_qty, 'line_total_vnd', v_line_total));
  END LOOP;
  UPDATE public.social_drink_orders SET total_amount_vnd = v_total_vnd, updated_at = now() WHERE id = v_order.id;
  v_staff_ids := public.get_venue_staff_alert_recipients(v_session.club_id, 'serve_orders');
  RETURN jsonb_build_object('order_id', v_order.id, 'session_id', p_session_id, 'entry_id', v_entry_id, 'customer_name', v_customer_name, 'court_id', v_court_id, 'delivery_location_label', v_delivery_label, 'total_amount_vnd', v_total_vnd, 'status', 'pending', 'payment_mode', v_payment_mode, 'payment_status', 'unpaid', 'items', v_items_snapshot, 'staff_notify_user_ids', v_staff_ids);
END;
$function$;

-- 8. Update create_venue_walkin_drink_order to snapshot unit_cost_snapshot
CREATE OR REPLACE FUNCTION public.create_venue_walkin_drink_order(
  p_club_id uuid,
  p_items jsonb,
  p_session_id uuid DEFAULT NULL::uuid,
  p_customer_name text DEFAULT 'Khách vãng lai'::text,
  p_court_id uuid DEFAULT NULL::uuid,
  p_delivery_location_label text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text,
  p_payment_mode text DEFAULT 'cash_on_delivery'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_court_id UUID := p_court_id;
  v_delivery_label TEXT;
  v_payment_mode TEXT := COALESCE(NULLIF(p_payment_mode, ''), 'cash_on_delivery');
  v_customer_name TEXT := COALESCE(NULLIF(btrim(COALESCE(p_customer_name, '')), ''), 'Khách vãng lai');
  v_shift_id UUID;
  v_order public.social_drink_orders%ROWTYPE;
  v_elem JSONB;
  v_item_id UUID;
  v_qty INT;
  v_item_row public.club_canteen_items%ROWTYPE;
  v_line_total NUMERIC(12,0);
  v_total_vnd NUMERIC(12,0) := 0;
  v_items_snapshot JSONB := '[]'::jsonb;
  v_staff_ids JSONB;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT (public.has_venue_permission(p_club_id, 'serve_orders') OR public.has_venue_permission(p_club_id, 'collect_payments')) THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF v_payment_mode NOT IN ('add_to_tab', 'transfer_now', 'cash_on_delivery') THEN v_payment_mode := 'cash_on_delivery'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED'; END IF;
  IF v_court_id IS NOT NULL THEN SELECT name INTO v_delivery_label FROM public.club_courts WHERE id = v_court_id AND club_id = p_club_id; IF NOT FOUND THEN v_court_id := NULL; END IF; END IF;
  v_delivery_label := COALESCE(NULLIF(btrim(COALESCE(v_delivery_label, '')), ''), NULLIF(btrim(COALESCE(p_delivery_location_label, '')), ''), 'Quầy lễ tân');
  v_shift_id := public._get_active_venue_shift_id(p_club_id, v_uid);
  INSERT INTO public.social_drink_orders (session_id, club_id, ordered_by_user_id, customer_name, court_id, delivery_location_label, note, total_amount_vnd, status, payment_mode, payment_status, order_source, shift_id)
  VALUES (p_session_id, p_club_id, v_uid, v_customer_name, v_court_id, v_delivery_label, NULLIF(btrim(COALESCE(p_note, '')), ''), 0, 'pending', v_payment_mode, 'unpaid', 'walk_in', v_shift_id) RETURNING * INTO v_order;
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_id := (v_elem->>'item_id')::uuid; v_qty := COALESCE((v_elem->>'quantity')::integer, 0);
    IF v_qty < 1 OR v_qty > 20 THEN RAISE EXCEPTION 'INVALID_ITEM_QUANTITY'; END IF;
    SELECT * INTO v_item_row FROM public.club_canteen_items WHERE id = v_item_id AND club_id = p_club_id AND is_active = true AND is_available = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_UNAVAILABLE'; END IF;
    v_line_total := v_item_row.price_vnd * v_qty; v_total_vnd := v_total_vnd + v_line_total;
    INSERT INTO public.social_drink_order_items (order_id, item_id, item_name_snapshot, unit_price_vnd, unit_cost_snapshot, quantity, line_total_vnd)
    VALUES (v_order.id, v_item_row.id, v_item_row.name, v_item_row.price_vnd, COALESCE(v_item_row.cost_price_vnd, 0), v_qty, v_line_total);
    v_items_snapshot := v_items_snapshot || jsonb_build_array(jsonb_build_object('item_id', v_item_row.id, 'item_name_snapshot', v_item_row.name, 'unit_price_vnd', v_item_row.price_vnd, 'quantity', v_qty, 'line_total_vnd', v_line_total));
  END LOOP;
  UPDATE public.social_drink_orders SET total_amount_vnd = v_total_vnd, updated_at = now() WHERE id = v_order.id;
  v_staff_ids := public.get_venue_staff_alert_recipients(p_club_id, 'serve_orders');
  RETURN jsonb_build_object('order_id', v_order.id, 'club_id', p_club_id, 'session_id', p_session_id, 'customer_name', v_customer_name, 'court_id', v_court_id, 'delivery_location_label', v_delivery_label, 'total_amount_vnd', v_total_vnd, 'status', 'pending', 'order_source', 'walk_in', 'payment_mode', v_payment_mode, 'payment_status', 'unpaid', 'items', v_items_snapshot, 'staff_notify_user_ids', v_staff_ids);
END;
$function$;

-- 9. Update create_water_match_drink_order to snapshot unit_cost_snapshot
CREATE OR REPLACE FUNCTION public.create_water_match_drink_order(
  p_water_match_id uuid,
  p_items jsonb,
  p_court_id uuid DEFAULT NULL::uuid,
  p_delivery_location_label text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text,
  p_payment_mode text DEFAULT 'add_to_tab'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_payment_mode NOT IN ('add_to_tab', 'transfer_now', 'cash_on_delivery') THEN v_payment_mode := 'add_to_tab'; END IF;
  SELECT * INTO v_wm FROM public.water_matches WHERE id = p_water_match_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WATER_MATCH_NOT_FOUND'; END IF;
  PERFORM public._assert_club_venue_feature(v_wm.club_id);
  IF v_wm.status <> 'completed' OR v_wm.treat_status <> 'pending' THEN RAISE EXCEPTION 'WATER_MATCH_NOT_ELIGIBLE'; END IF;
  SELECT COALESCE(is_venue_owner, false) INTO v_is_venue_owner FROM public.clubs WHERE id = v_wm.club_id;
  IF NOT v_is_venue_owner THEN RAISE EXCEPTION 'CLUB_CANTEEN_NOT_ENABLED'; END IF;
  IF NOT (public.is_club_member(v_wm.club_id) OR public.is_club_venue_host(v_wm.club_id) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_MEMBER_ONLY'; END IF;
  IF EXISTS (SELECT 1 FROM public.social_drink_orders WHERE water_match_id = p_water_match_id AND status <> 'cancelled') THEN RAISE EXCEPTION 'WATER_MATCH_ORDER_ALREADY_EXISTS'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED'; END IF;
  v_win_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_a' ELSE 'team_b' END;
  v_lose_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_b' ELSE 'team_a' END;
  v_include_referee := COALESCE(v_wm.drink_rule->'loser_pays_for', '[]'::jsonb) @> '["referee"]'::jsonb;
  SELECT COALESCE(string_agg(COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pl.name), ''), 'VĐV CLB'), ' – ' ORDER BY wmp.created_at), '') INTO v_winners_text FROM public.water_match_participants wmp LEFT JOIN public.players pl ON pl.id = wmp.player_id LEFT JOIN public.profiles pr ON pr.id = pl.profile_id WHERE wmp.water_match_id = p_water_match_id AND wmp.role = v_win_role;
  SELECT COALESCE(string_agg(COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pl.name), ''), 'VĐV CLB'), ' – ' ORDER BY wmp.created_at), ''), COALESCE(array_agg(wmp.player_id), ARRAY[]::UUID[]), COALESCE(array_agg(pl.profile_id) FILTER (WHERE pl.profile_id IS NOT NULL), ARRAY[]::UUID[]), COALESCE(bool_or(pl.profile_id = v_uid), false) INTO v_losers_text, v_loser_player_ids, v_loser_user_ids, v_caller_in_losers FROM public.water_match_participants wmp LEFT JOIN public.players pl ON pl.id = wmp.player_id LEFT JOIN public.profiles pr ON pr.id = pl.profile_id WHERE wmp.water_match_id = p_water_match_id AND wmp.role = v_lose_role;
  IF v_include_referee THEN SELECT COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pl.name), ''), 'Trọng tài') INTO v_referee_name FROM public.water_match_participants wmp LEFT JOIN public.players pl ON pl.id = wmp.player_id LEFT JOIN public.profiles pr ON pr.id = pl.profile_id WHERE wmp.water_match_id = p_water_match_id AND wmp.role = 'referee' LIMIT 1; END IF;
  SELECT s.id INTO v_session_id FROM public.social_sessions s WHERE s.club_id = v_wm.club_id AND s.status IN ('open', 'in_progress') ORDER BY (s.session_date = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) DESC, s.created_at DESC LIMIT 1;
  IF v_session_id IS NOT NULL THEN
    IF v_caller_in_losers THEN SELECT e.id INTO v_entry_id FROM public.social_session_entries e WHERE e.session_id = v_session_id AND e.checkin_status <> 'cancelled' AND e.user_id = v_uid ORDER BY e.created_at ASC LIMIT 1; END IF;
    IF v_entry_id IS NULL AND (array_length(v_loser_player_ids, 1) > 0 OR array_length(v_loser_user_ids, 1) > 0) THEN SELECT e.id INTO v_entry_id FROM public.social_session_entries e WHERE e.session_id = v_session_id AND e.checkin_status <> 'cancelled' AND ((e.player_id IS NOT NULL AND e.player_id = ANY(v_loser_player_ids)) OR (e.user_id IS NOT NULL AND e.user_id = ANY(v_loser_user_ids))) ORDER BY (e.checkin_status IN ('checked_in', 'playing', 'resting')) DESC, e.created_at ASC LIMIT 1; END IF;
    IF v_entry_id IS NULL THEN SELECT e.id INTO v_entry_id FROM public.social_session_entries e WHERE e.session_id = v_session_id AND e.checkin_status <> 'cancelled' AND e.user_id = v_uid ORDER BY e.created_at ASC LIMIT 1; END IF;
  END IF;
  IF v_payment_mode = 'add_to_tab' AND (v_session_id IS NULL OR v_entry_id IS NULL) THEN v_payment_mode := 'transfer_now'; END IF;
  IF v_court_id IS NOT NULL THEN SELECT c.name INTO v_delivery_label FROM public.club_courts c WHERE c.id = v_court_id AND c.club_id = v_wm.club_id AND c.is_active = true; IF NOT FOUND THEN v_court_id := NULL; v_delivery_label := NULL; END IF; END IF;
  v_delivery_label := COALESCE(NULLIF(btrim(COALESCE(p_delivery_location_label, '')), ''), NULLIF(btrim(COALESCE(v_delivery_label, '')), ''), NULLIF(btrim(COALESCE(v_wm.court_label, '')), ''), 'Khu chờ / Quầy');
  v_customer_name := NULLIF(btrim(v_losers_text), '');
  IF v_customer_name IS NULL THEN SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(name), ''), NULLIF(btrim(full_name), ''), 'Đội Kèo Nước') INTO v_customer_name FROM public.profiles WHERE id = v_uid; END IF;
  v_customer_name := COALESCE(v_customer_name, 'Đội Kèo Nước');
  v_final_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_final_note IS NULL THEN v_final_note := 'Kèo Nước: ' || COALESCE(NULLIF(v_losers_text, ''), 'Đội thua') || ' mời ' || COALESCE(NULLIF(v_winners_text, ''), 'Đội thắng') || CASE WHEN v_referee_name IS NOT NULL THEN ' + TT ' || v_referee_name ELSE '' END; END IF;
  INSERT INTO public.social_drink_orders (session_id, club_id, entry_id, ordered_by_user_id, customer_name, court_id, delivery_location_label, note, total_amount_vnd, status, payment_mode, payment_status, water_match_id, order_source)
  VALUES (v_session_id, v_wm.club_id, v_entry_id, v_uid, v_customer_name, v_court_id, v_delivery_label, v_final_note, 0, 'pending', v_payment_mode, 'unpaid', p_water_match_id, 'water_match') RETURNING * INTO v_order;
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_id := (v_elem->>'item_id')::uuid; v_qty := COALESCE((v_elem->>'quantity')::integer, 0);
    IF v_qty < 1 OR v_qty > 20 THEN RAISE EXCEPTION 'INVALID_ITEM_QUANTITY'; END IF;
    SELECT * INTO v_item_row FROM public.club_canteen_items WHERE id = v_item_id AND club_id = v_wm.club_id AND is_active = true AND is_available = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_UNAVAILABLE'; END IF;
    v_line_total := v_item_row.price_vnd * v_qty; v_total_vnd := v_total_vnd + v_line_total;
    INSERT INTO public.social_drink_order_items (order_id, item_id, item_name_snapshot, unit_price_vnd, unit_cost_snapshot, quantity, line_total_vnd)
    VALUES (v_order.id, v_item_row.id, v_item_row.name, v_item_row.price_vnd, COALESCE(v_item_row.cost_price_vnd, 0), v_qty, v_line_total);
    v_items_snapshot := v_items_snapshot || jsonb_build_array(jsonb_build_object('item_id', v_item_row.id, 'item_name_snapshot', v_item_row.name, 'unit_price_vnd', v_item_row.price_vnd, 'quantity', v_qty, 'line_total_vnd', v_line_total));
  END LOOP;
  UPDATE public.social_drink_orders SET total_amount_vnd = v_total_vnd, updated_at = now() WHERE id = v_order.id;
  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details) VALUES (v_wm.club_id, v_uid, 'create_water_match_drink_order', 'social_drink_order', v_order.id, jsonb_build_object('water_match_id', p_water_match_id, 'session_id', v_session_id, 'entry_id', v_entry_id, 'total_amount_vnd', v_total_vnd, 'payment_mode', v_payment_mode, 'delivery_location_label', v_delivery_label));
  SELECT COALESCE(jsonb_agg(DISTINCT cm.user_id), '[]'::jsonb) INTO v_staff_ids FROM public.club_members cm WHERE cm.club_id = v_wm.club_id AND cm.status = 'active' AND (cm.role::text = ANY(ARRAY['owner', 'admin', 'coordinator']) OR EXISTS (SELECT 1 FROM public.club_membership_roles cmr WHERE cmr.membership_id = cm.id AND cmr.revoked_at IS NULL AND cmr.role_key = ANY(ARRAY['owner', 'admin', 'coordinator', 'activity_organizer']))) AND cm.user_id <> v_uid;
  RETURN jsonb_build_object('order_id', v_order.id, 'water_match_id', p_water_match_id, 'session_id', v_session_id, 'entry_id', v_entry_id, 'customer_name', v_customer_name, 'court_id', v_court_id, 'delivery_location_label', v_delivery_label, 'note', v_final_note, 'total_amount_vnd', v_total_vnd, 'status', 'pending', 'payment_mode', v_payment_mode, 'payment_status', 'unpaid', 'order_source', 'water_match', 'items', v_items_snapshot, 'staff_notify_user_ids', v_staff_ids);
END;
$function$;

-- 10. Update update_social_drink_order_status with atomic idempotent stock deduction / return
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
  v_prev_status TEXT;
  v_can_serve BOOLEAN := false;
  v_can_collect BOOLEAN := false;
  v_is_self_cancel BOOLEAN := false;
  v_wants_payment_edit BOOLEAN := false;
  v_wants_status_edit BOOLEAN := false;
  v_next_status TEXT := lower(btrim(COALESCE(p_status, '')));
  v_next_payment TEXT;
  v_norm_method TEXT := NULLIF(lower(btrim(COALESCE(p_payment_method, ''))), '');
  v_norm_note TEXT := NULLIF(left(btrim(COALESCE(p_payment_note, '')), 300), '');
  v_active_shift_id UUID := NULL;
  v_wm public.water_matches%ROWTYPE;
  v_win_role TEXT;
  v_include_referee BOOLEAN := false;
  v_auto_settled BOOLEAN := false;
  v_participant_user_ids JSONB := '[]'::jsonb;
  v_oi RECORD;
  v_oi_qty INTEGER;
  v_oi_cost NUMERIC(12,0);
  v_mov_id UUID := NULL;
  v_new_qty INTEGER;
BEGIN
  IF v_next_status NOT IN ('pending', 'preparing', 'delivering', 'delivered', 'cancelled') THEN RAISE EXCEPTION 'INVALID_ORDER_STATUS'; END IF;
  IF v_norm_method IS NOT NULL AND v_norm_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN RAISE EXCEPTION 'INVALID_PAYMENT_METHOD'; END IF;
  SELECT * INTO v_order FROM public.social_drink_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
  v_prev_status := v_order.status;
  v_wants_payment_edit := (p_payment_status IS NOT NULL OR v_norm_method IS NOT NULL OR p_payment_note IS NOT NULL);
  v_wants_status_edit := (v_next_status IS DISTINCT FROM v_order.status);
  v_is_self_cancel := (v_next_status = 'cancelled' AND v_order.status = 'pending' AND NOT v_wants_payment_edit AND ((v_uid IS NOT NULL AND v_order.ordered_by_user_id = v_uid) OR (p_entry_id IS NOT NULL AND v_order.entry_id = p_entry_id)));
  IF NOT v_is_self_cancel THEN PERFORM public._assert_club_venue_feature(v_order.club_id); END IF;
  IF v_uid IS NOT NULL THEN
    v_can_serve := public.has_venue_permission(v_order.club_id, 'serve_orders');
    v_can_collect := public.has_venue_permission(v_order.club_id, 'collect_payments');
  END IF;
  IF NOT v_is_self_cancel THEN
    IF v_wants_payment_edit AND NOT v_can_collect THEN RAISE EXCEPTION 'FORBIDDEN_COLLECT_PAYMENTS'; END IF;
    IF v_wants_status_edit AND NOT v_can_serve THEN RAISE EXCEPTION 'FORBIDDEN_SERVE_ORDERS'; END IF;
    IF NOT (v_can_serve OR v_can_collect) THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
  END IF;
  IF v_next_status = 'cancelled' THEN v_next_payment := 'waived';
  ELSE
    v_next_payment := COALESCE(NULLIF(lower(btrim(COALESCE(p_payment_status, ''))), ''), v_order.payment_status);
    IF v_next_payment NOT IN ('unpaid', 'paid', 'waived') THEN RAISE EXCEPTION 'INVALID_PAYMENT_STATUS'; END IF;
  END IF;
  IF v_uid IS NOT NULL AND (v_can_serve OR v_can_collect) THEN v_active_shift_id := public._get_active_venue_shift_id(v_order.club_id, v_uid); END IF;

  UPDATE public.social_drink_orders SET
    status = v_next_status,
    payment_status = v_next_payment,
    payment_method = CASE WHEN v_next_payment = 'unpaid' AND v_norm_method IS NULL THEN 'unspecified' WHEN v_norm_method IS NOT NULL THEN v_norm_method ELSE payment_method END,
    payment_note = CASE WHEN v_next_payment = 'unpaid' AND p_payment_note IS NULL THEN NULL WHEN p_payment_note IS NOT NULL THEN v_norm_note ELSE payment_note END,
    cancel_reason = CASE WHEN v_next_status = 'cancelled' THEN COALESCE(NULLIF(btrim(p_cancel_reason), ''), cancel_reason) ELSE cancel_reason END,
    served_by = CASE WHEN v_can_serve AND v_next_status IN ('preparing', 'delivering', 'delivered') THEN v_uid ELSE served_by END,
    served_at = CASE WHEN v_can_serve AND v_next_status IN ('preparing', 'delivering', 'delivered') THEN COALESCE(served_at, now()) ELSE served_at END,
    delivered_at = CASE WHEN v_next_status = 'delivered' AND delivered_at IS NULL THEN now() ELSE delivered_at END,
    paid_at = CASE WHEN v_next_payment = 'paid' THEN COALESCE(paid_at, now()) WHEN v_next_payment = 'unpaid' THEN NULL ELSE paid_at END,
    paid_recorded_by = CASE WHEN v_can_collect AND v_next_payment = 'paid' THEN COALESCE(paid_recorded_by, v_uid) WHEN v_next_payment = 'unpaid' THEN NULL ELSE paid_recorded_by END,
    shift_id = CASE WHEN v_can_collect AND v_next_payment = 'paid' THEN COALESCE(v_active_shift_id, shift_id) WHEN (v_can_serve OR v_can_collect) AND v_active_shift_id IS NOT NULL THEN COALESCE(shift_id, v_active_shift_id) ELSE shift_id END,
    updated_at = now()
  WHERE id = p_order_id RETURNING * INTO v_order;

  -- Idempotent automatic stock deduction on 'delivered' (lock ordered by ci.id to prevent deadlocks)
  IF v_next_status = 'delivered' THEN
    FOR v_oi IN
      SELECT ci.id AS item_id, ci.stock_qty
      FROM public.club_canteen_items ci
      WHERE ci.track_inventory = true
        AND ci.id IN (
          SELECT oi.item_id FROM public.social_drink_order_items oi WHERE oi.order_id = p_order_id
        )
      ORDER BY ci.id
      FOR UPDATE
    LOOP
      SELECT COALESCE(SUM(oi.quantity), 0)::integer, COALESCE(MAX(oi.unit_cost_snapshot), 0)::numeric(12,0)
      INTO v_oi_qty, v_oi_cost
      FROM public.social_drink_order_items oi
      WHERE oi.order_id = p_order_id AND oi.item_id = v_oi.item_id;

      IF v_oi_qty <= 0 THEN CONTINUE; END IF;
      v_mov_id := NULL;
      v_new_qty := v_oi.stock_qty - v_oi_qty;
      INSERT INTO public.club_canteen_stock_movements (
        club_id, item_id, shift_id, order_id, movement_type,
        qty_delta, qty_after, unit_cost_vnd, total_cost_vnd,
        payment_method, note, created_by
      ) VALUES (
        v_order.club_id, v_oi.item_id, v_order.shift_id, p_order_id, 'sale',
        -v_oi_qty, v_new_qty, v_oi_cost, (v_oi_qty * v_oi_cost)::numeric(14,0),
        v_order.payment_method, 'Xuất bán đơn #' || left(p_order_id::text, 8), v_uid
      )
      ON CONFLICT (order_id, item_id, movement_type) WHERE order_id IS NOT NULL DO NOTHING
      RETURNING id INTO v_mov_id;

      IF v_mov_id IS NOT NULL THEN
        UPDATE public.club_canteen_items
        SET stock_qty = stock_qty - v_oi_qty, updated_at = now()
        WHERE id = v_oi.item_id;
      END IF;
    END LOOP;
  ELSIF v_next_status = 'cancelled' AND (
    v_prev_status = 'delivered'
    OR EXISTS (
      SELECT 1 FROM public.club_canteen_stock_movements
      WHERE order_id = p_order_id AND movement_type = 'sale'
    )
  ) THEN
    FOR v_oi IN
      SELECT
        sm.item_id,
        ABS(sm.qty_delta)::integer AS total_qty,
        COALESCE(sm.unit_cost_vnd, 0)::numeric(12,0) AS unit_cost_snapshot,
        ci.stock_qty
      FROM public.club_canteen_stock_movements sm
      JOIN public.club_canteen_items ci ON ci.id = sm.item_id
      WHERE sm.order_id = p_order_id
        AND sm.movement_type = 'sale'
      ORDER BY sm.item_id
      FOR UPDATE OF ci
    LOOP
      v_mov_id := NULL;
      v_new_qty := v_oi.stock_qty + v_oi.total_qty;
      INSERT INTO public.club_canteen_stock_movements (
        club_id, item_id, shift_id, order_id, movement_type,
        qty_delta, qty_after, unit_cost_vnd, total_cost_vnd,
        payment_method, note, created_by
      ) VALUES (
        v_order.club_id, v_oi.item_id, v_order.shift_id, p_order_id, 'sale_cancel_return',
        v_oi.total_qty, v_new_qty, v_oi.unit_cost_snapshot, (v_oi.total_qty * v_oi.unit_cost_snapshot)::numeric(14,0),
        v_order.payment_method, 'Hoàn tồn do hủy đơn đã giao #' || left(p_order_id::text, 8), v_uid
      )
      ON CONFLICT (order_id, item_id, movement_type) WHERE order_id IS NOT NULL DO NOTHING
      RETURNING id INTO v_mov_id;

      IF v_mov_id IS NOT NULL THEN
        UPDATE public.club_canteen_items
        SET stock_qty = stock_qty + v_oi.total_qty, updated_at = now()
        WHERE id = v_oi.item_id;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (v_order.club_id, v_uid, 'social_drink_order_updated', 'social_drink_order', p_order_id,
    jsonb_build_object('session_id', v_order.session_id, 'water_match_id', v_order.water_match_id, 'order_source', v_order.order_source, 'status', v_order.status, 'payment_status', v_order.payment_status, 'payment_method', v_order.payment_method, 'payment_note', v_order.payment_note, 'total_amount_vnd', v_order.total_amount_vnd, 'served_by', v_order.served_by, 'paid_recorded_by', v_order.paid_recorded_by, 'shift_id', v_order.shift_id, 'cancel_reason', v_order.cancel_reason));

  IF v_order.water_match_id IS NOT NULL AND v_next_status = 'delivered' THEN
    SELECT * INTO v_wm FROM public.water_matches WHERE id = v_order.water_match_id AND deleted_at IS NULL AND status = 'completed' AND treat_status = 'pending' FOR UPDATE;
    IF FOUND THEN
      UPDATE public.water_matches SET treat_status = 'settled', treat_settled_at = now(), treat_settled_by = v_uid, version = version + 1, updated_at = now() WHERE id = v_order.water_match_id;
      v_win_role := CASE WHEN v_wm.winner_side = 'a' THEN 'team_a' ELSE 'team_b' END;
      v_include_referee := COALESCE(v_wm.drink_rule->'loser_pays_for', '[]'::jsonb) @> '["referee"]'::jsonb;
      UPDATE public.water_match_participants SET treat_received_at = COALESCE(treat_received_at, now()), treat_received_by = COALESCE(treat_received_by, v_uid) WHERE water_match_id = v_order.water_match_id AND (role = v_win_role OR (v_include_referee AND role = 'referee'));
      INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details) VALUES (v_order.club_id, v_uid, 'water_match_auto_settled_by_canteen', 'water_match', v_order.water_match_id, jsonb_build_object('order_id', v_order.id, 'delivered_by', v_uid, 'total_amount_vnd', v_order.total_amount_vnd, 'delivery_location_label', v_order.delivery_location_label));
      v_auto_settled := true;
    END IF;
    SELECT COALESCE(jsonb_agg(DISTINCT pl.profile_id), '[]'::jsonb) INTO v_participant_user_ids FROM public.water_match_participants wmp JOIN public.players pl ON pl.id = wmp.player_id WHERE wmp.water_match_id = v_order.water_match_id AND pl.profile_id IS NOT NULL;
  END IF;
  RETURN to_jsonb(v_order) || jsonb_build_object('water_match_auto_settled', v_auto_settled, 'participant_user_ids', v_participant_user_ids);
END;
$function$;

-- 11. Upgrade upsert_club_canteen_item (10-arg -> 14-arg with inventory & cost privacy)
DROP FUNCTION IF EXISTS public.upsert_club_canteen_item(uuid, uuid, text, text, numeric, text, text, boolean, boolean, integer);

CREATE OR REPLACE FUNCTION public.upsert_club_canteen_item(
  p_club_id uuid,
  p_item_id uuid DEFAULT NULL::uuid,
  p_name text DEFAULT NULL::text,
  p_category text DEFAULT 'drink'::text,
  p_price_vnd numeric DEFAULT 0,
  p_unit_label text DEFAULT 'chai'::text,
  p_image_url text DEFAULT NULL::text,
  p_is_available boolean DEFAULT true,
  p_is_active boolean DEFAULT true,
  p_sort_order integer DEFAULT 0,
  p_track_inventory boolean DEFAULT NULL::boolean,
  p_case_size integer DEFAULT NULL::integer,
  p_low_stock_threshold integer DEFAULT NULL::integer,
  p_cost_price_vnd numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_can_cost BOOLEAN := false;
  v_row public.club_canteen_items%ROWTYPE;
  v_out JSONB;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_canteen_menu') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF p_category NOT IN ('drink', 'electrolyte', 'coffee_tea', 'snack', 'gear') THEN RAISE EXCEPTION 'INVALID_CANTEEN_CATEGORY'; END IF;
  IF COALESCE(p_price_vnd, 0) < 0 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;
  IF p_case_size IS NOT NULL AND (p_case_size < 1 OR p_case_size > 200) THEN RAISE EXCEPTION 'INVALID_CASE_SIZE'; END IF;
  IF p_low_stock_threshold IS NOT NULL AND p_low_stock_threshold < 0 THEN RAISE EXCEPTION 'INVALID_LOW_STOCK_THRESHOLD'; END IF;
  IF p_cost_price_vnd IS NOT NULL AND p_cost_price_vnd < 0 THEN RAISE EXCEPTION 'INVALID_COST_PRICE'; END IF;

  v_can_cost := public._can_view_canteen_cost(p_club_id);

  IF p_item_id IS NOT NULL THEN
    SELECT * INTO v_row FROM public.club_canteen_items WHERE id = p_item_id AND club_id = p_club_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'CANTEEN_ITEM_NOT_FOUND'; END IF;
    UPDATE public.club_canteen_items SET
      name = COALESCE(NULLIF(btrim(p_name), ''), name),
      category = COALESCE(NULLIF(p_category, ''), category),
      price_vnd = CASE WHEN p_price_vnd IS NOT NULL THEN p_price_vnd ELSE price_vnd END,
      unit_label = COALESCE(NULLIF(btrim(p_unit_label), ''), unit_label),
      image_url = CASE WHEN p_image_url IS NOT NULL THEN NULLIF(btrim(p_image_url), '') ELSE image_url END,
      is_available = COALESCE(p_is_available, is_available),
      is_active = COALESCE(p_is_active, is_active),
      sort_order = COALESCE(p_sort_order, sort_order),
      track_inventory = COALESCE(p_track_inventory, track_inventory),
      case_size = COALESCE(p_case_size, case_size),
      low_stock_threshold = COALESCE(p_low_stock_threshold, low_stock_threshold),
      cost_price_vnd = CASE WHEN v_can_cost AND p_cost_price_vnd IS NOT NULL THEN ROUND(p_cost_price_vnd) ELSE cost_price_vnd END,
      updated_at = now()
    WHERE id = p_item_id
    RETURNING * INTO v_row;
  ELSE
    IF btrim(COALESCE(p_name, '')) = '' THEN RAISE EXCEPTION 'ITEM_NAME_REQUIRED'; END IF;
    INSERT INTO public.club_canteen_items (
      club_id, name, category, price_vnd, unit_label, image_url,
      is_available, is_active, sort_order,
      track_inventory, case_size, low_stock_threshold, cost_price_vnd
    ) VALUES (
      p_club_id, btrim(p_name), p_category, COALESCE(p_price_vnd, 0),
      COALESCE(NULLIF(btrim(p_unit_label), ''), 'chai'),
      NULLIF(btrim(COALESCE(p_image_url, '')), ''),
      COALESCE(p_is_available, true), COALESCE(p_is_active, true), COALESCE(p_sort_order, 0),
      COALESCE(p_track_inventory, false), COALESCE(p_case_size, 1),
      COALESCE(p_low_stock_threshold, 6),
      CASE WHEN v_can_cost THEN ROUND(COALESCE(p_cost_price_vnd, 0)) ELSE 0 END
    )
    RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (p_club_id, v_actor_id, 'club_canteen_item_upserted', 'club_canteen_item', v_row.id,
    jsonb_build_object(
      'name', v_row.name, 'category', v_row.category, 'price_vnd', v_row.price_vnd,
      'is_available', v_row.is_available, 'is_active', v_row.is_active,
      'track_inventory', v_row.track_inventory, 'case_size', v_row.case_size,
      'low_stock_threshold', v_row.low_stock_threshold
    ));

  v_out := to_jsonb(v_row);
  IF NOT v_can_cost THEN
    v_out := v_out - 'cost_price_vnd';
  END IF;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.upsert_club_canteen_item(uuid, uuid, text, text, numeric, text, text, boolean, boolean, integer, boolean, integer, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_club_canteen_item(uuid, uuid, text, text, numeric, text, text, boolean, boolean, integer, boolean, integer, integer, numeric) TO authenticated;

-- 12. RPC: restock_canteen_item
CREATE OR REPLACE FUNCTION public.restock_canteen_item(
  p_item_id uuid,
  p_input_mode text,
  p_qty_input integer,
  p_total_cost_vnd numeric DEFAULT NULL::numeric,
  p_update_unit_cost boolean DEFAULT true,
  p_payment_method text DEFAULT 'unspecified'::text,
  p_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_item public.club_canteen_items%ROWTYPE;
  v_mode TEXT := lower(btrim(COALESCE(p_input_mode, 'units')));
  v_pay_method TEXT := lower(btrim(COALESCE(p_payment_method, 'unspecified')));
  v_note TEXT := NULLIF(left(btrim(COALESCE(p_note, '')), 300), '');
  v_can_cost BOOLEAN := false;
  v_units_added INTEGER;
  v_new_qty INTEGER;
  v_unit_cost NUMERIC(12,0) := NULL;
  v_total_cost NUMERIC(14,0) := NULL;
  v_shift_id UUID := NULL;
  v_mov_id UUID;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_mode NOT IN ('units', 'cases') THEN RAISE EXCEPTION 'INVALID_INPUT_MODE'; END IF;
  IF COALESCE(p_qty_input, 0) < 1 THEN RAISE EXCEPTION 'INVALID_RESTOCK_QTY'; END IF;
  IF v_pay_method NOT IN ('cash', 'bank_transfer', 'unspecified') THEN v_pay_method := 'unspecified'; END IF;

  SELECT * INTO v_item FROM public.club_canteen_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CANTEEN_ITEM_NOT_FOUND'; END IF;
  IF NOT public._is_venue_host_club(v_item.club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  IF NOT public.has_venue_permission(v_item.club_id, 'manage_canteen_menu') THEN RAISE EXCEPTION 'FORBIDDEN_MANAGE_CANTEEN_MENU'; END IF;
  PERFORM public._assert_club_venue_feature(v_item.club_id);

  v_can_cost := public._can_view_canteen_cost(v_item.club_id);
  v_units_added := CASE WHEN v_mode = 'cases' THEN p_qty_input * GREATEST(v_item.case_size, 1) ELSE p_qty_input END;
  v_new_qty := v_item.stock_qty + v_units_added;
  v_shift_id := public._get_active_venue_shift_id(v_item.club_id, v_uid);

  IF v_can_cost AND p_total_cost_vnd IS NOT NULL THEN
    IF p_total_cost_vnd < 0 THEN RAISE EXCEPTION 'INVALID_COST_PRICE'; END IF;
    v_total_cost := ROUND(p_total_cost_vnd)::numeric(14,0);
    v_unit_cost := ROUND(p_total_cost_vnd / v_units_added)::numeric(12,0);
  ELSIF v_can_cost THEN
    v_unit_cost := COALESCE(v_item.cost_price_vnd, 0);
    v_total_cost := ROUND(v_unit_cost * v_units_added)::numeric(14,0);
  END IF;

  UPDATE public.club_canteen_items SET
    track_inventory = true,
    stock_qty = v_new_qty,
    cost_price_vnd = CASE WHEN v_can_cost AND p_update_unit_cost AND p_total_cost_vnd IS NOT NULL THEN v_unit_cost ELSE cost_price_vnd END,
    updated_at = now()
  WHERE id = p_item_id
  RETURNING * INTO v_item;

  INSERT INTO public.club_canteen_stock_movements (
    club_id, item_id, shift_id, movement_type,
    qty_delta, qty_after, unit_cost_vnd, total_cost_vnd,
    payment_method, note, created_by
  ) VALUES (
    v_item.club_id, v_item.id, v_shift_id, 'restock',
    v_units_added, v_new_qty,
    CASE WHEN v_can_cost THEN v_unit_cost ELSE NULL END,
    CASE WHEN v_can_cost THEN v_total_cost ELSE NULL END,
    v_pay_method,
    COALESCE(v_note, CASE WHEN v_mode = 'cases' THEN 'Nhập ' || p_qty_input || ' thùng (' || v_units_added || ' ' || v_item.unit_label || ')' ELSE 'Nhập ' || v_units_added || ' ' || v_item.unit_label END),
    v_uid
  ) RETURNING id INTO v_mov_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_item.club_id, v_uid, 'canteen_item_restocked', 'club_canteen_item', p_item_id,
    jsonb_build_object('movement_id', v_mov_id, 'input_mode', v_mode, 'qty_input', p_qty_input, 'units_added', v_units_added, 'stock_qty_after', v_new_qty, 'payment_method', v_pay_method)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', v_item.id,
    'movement_id', v_mov_id,
    'units_added', v_units_added,
    'stock_qty', v_item.stock_qty,
    'unit_cost_vnd', CASE WHEN v_can_cost THEN v_item.cost_price_vnd ELSE NULL END,
    'total_cost_vnd', CASE WHEN v_can_cost THEN v_total_cost ELSE NULL END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.restock_canteen_item(uuid, text, integer, numeric, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restock_canteen_item(uuid, text, integer, numeric, boolean, text, text) TO authenticated;

-- 13. RPC: record_canteen_stock_out
CREATE OR REPLACE FUNCTION public.record_canteen_stock_out(
  p_item_id uuid,
  p_movement_type text,
  p_qty integer,
  p_note text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_item public.club_canteen_items%ROWTYPE;
  v_type TEXT := lower(btrim(COALESCE(p_movement_type, '')));
  v_note TEXT := NULLIF(left(btrim(COALESCE(p_note, '')), 300), '');
  v_delta INTEGER;
  v_new_qty INTEGER;
  v_shift_id UUID := NULL;
  v_mov_id UUID;
  v_unit_cost NUMERIC(12,0) := 0;
  v_can_cost BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_type NOT IN ('internal_use', 'damage_loss', 'guest_comp', 'manual_adjust') THEN RAISE EXCEPTION 'INVALID_MOVEMENT_TYPE'; END IF;
  IF v_note IS NULL THEN RAISE EXCEPTION 'NOTE_REQUIRED'; END IF;
  IF v_type = 'manual_adjust' AND COALESCE(p_qty, 0) = 0 THEN RAISE EXCEPTION 'INVALID_QTY'; END IF;
  IF v_type <> 'manual_adjust' AND COALESCE(p_qty, 0) <= 0 THEN RAISE EXCEPTION 'INVALID_QTY'; END IF;

  SELECT * INTO v_item FROM public.club_canteen_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CANTEEN_ITEM_NOT_FOUND'; END IF;
  IF NOT public._is_venue_host_club(v_item.club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  PERFORM public._assert_club_venue_feature(v_item.club_id);

  IF v_type = 'manual_adjust' THEN
    IF NOT public.has_venue_permission(v_item.club_id, 'manage_canteen_menu') THEN RAISE EXCEPTION 'FORBIDDEN_MANAGE_CANTEEN_MENU'; END IF;
    v_delta := p_qty;
  ELSE
    IF NOT (public.has_venue_permission(v_item.club_id, 'serve_orders') OR public.has_venue_permission(v_item.club_id, 'manage_canteen_menu')) THEN
      RAISE EXCEPTION 'FORBIDDEN_STOCK_OUT';
    END IF;
    v_delta := -ABS(p_qty);
  END IF;

  v_can_cost := public._can_view_canteen_cost(v_item.club_id);
  v_unit_cost := COALESCE(v_item.cost_price_vnd, 0);
  v_new_qty := v_item.stock_qty + v_delta;
  v_shift_id := public._get_active_venue_shift_id(v_item.club_id, v_uid);

  UPDATE public.club_canteen_items
  SET stock_qty = v_new_qty, updated_at = now()
  WHERE id = p_item_id
  RETURNING * INTO v_item;

  INSERT INTO public.club_canteen_stock_movements (
    club_id, item_id, shift_id, movement_type,
    qty_delta, qty_after, unit_cost_vnd, total_cost_vnd, note, created_by
  ) VALUES (
    v_item.club_id, v_item.id, v_shift_id, v_type,
    v_delta, v_new_qty, v_unit_cost, ROUND(ABS(v_delta) * v_unit_cost)::numeric(14,0), v_note, v_uid
  ) RETURNING id INTO v_mov_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_item.club_id, v_uid, 'canteen_item_stock_out', 'club_canteen_item', p_item_id,
    jsonb_build_object('movement_id', v_mov_id, 'movement_type', v_type, 'qty_delta', v_delta, 'stock_qty_after', v_new_qty, 'note', v_note)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', v_item.id,
    'movement_id', v_mov_id,
    'movement_type', v_type,
    'qty_delta', v_delta,
    'stock_qty', v_item.stock_qty,
    'total_cost_vnd', CASE WHEN v_can_cost THEN ROUND(ABS(v_delta) * v_unit_cost)::numeric(14,0) ELSE NULL END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_canteen_stock_out(uuid, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_canteen_stock_out(uuid, text, integer, text) TO authenticated;

-- 14. RPC: submit_shift_inventory_count (privacy-safe: masks cost for non-managers)
CREATE OR REPLACE FUNCTION public.submit_shift_inventory_count(
  p_shift_id uuid,
  p_count_stage text,
  p_counts jsonb,
  p_apply_adjustment boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_shift public.venue_staff_shifts%ROWTYPE;
  v_stage TEXT := lower(btrim(COALESCE(p_count_stage, 'close')));
  v_can_adjust BOOLEAN := false;
  v_can_cost BOOLEAN := false;
  v_elem JSONB;
  v_item_id UUID;
  v_actual_qty INTEGER;
  v_note TEXT;
  v_item public.club_canteen_items%ROWTYPE;
  v_variance_qty INTEGER;
  v_unit_cost NUMERIC(12,0);
  v_variance_value NUMERIC(14,0);
  v_mov_id UUID;
  v_count_row public.venue_shift_inventory_counts%ROWTYPE;
  v_results JSONB := '[]'::jsonb;
  v_adjusted_count INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_stage NOT IN ('open', 'close') THEN RAISE EXCEPTION 'INVALID_COUNT_STAGE'; END IF;
  IF jsonb_typeof(p_counts) <> 'array' THEN RAISE EXCEPTION 'INVALID_COUNTS_PAYLOAD'; END IF;

  SELECT * INTO v_shift FROM public.venue_staff_shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIFT_NOT_FOUND'; END IF;
  IF NOT public._is_venue_host_club(v_shift.club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  PERFORM public._assert_club_venue_feature(v_shift.club_id);

  v_can_adjust := public.is_platform_admin()
    OR public._is_club_owner_or_admin(v_shift.club_id, v_uid)
    OR public.has_venue_permission(v_shift.club_id, 'view_revenue_reports')
    OR public.has_venue_permission(v_shift.club_id, 'manage_staff');
  v_can_cost := public._can_view_canteen_cost(v_shift.club_id);

  IF v_shift.user_id <> v_uid AND NOT v_can_adjust THEN
    RAISE EXCEPTION 'FORBIDDEN_SHIFT_ACCESS';
  END IF;
  IF v_shift.user_id = v_uid AND NOT v_can_adjust AND v_shift.status <> 'open' THEN
    RAISE EXCEPTION 'SHIFT_ALREADY_CLOSED';
  END IF;
  IF p_apply_adjustment AND NOT v_can_adjust THEN
    RAISE EXCEPTION 'FORBIDDEN_APPLY_ADJUSTMENT';
  END IF;

  -- Iterate deterministically by item_id to avoid deadlocks
  FOR v_elem IN
    SELECT value FROM jsonb_array_elements(p_counts)
    ORDER BY (value->>'item_id')
  LOOP
    v_item_id := (v_elem->>'item_id')::uuid;
    v_actual_qty := (v_elem->>'actual_qty')::integer;
    v_note := NULLIF(left(btrim(COALESCE(v_elem->>'note', '')), 250), '');
    IF v_actual_qty IS NULL OR v_actual_qty < 0 THEN RAISE EXCEPTION 'INVALID_ACTUAL_QTY'; END IF;

    SELECT * INTO v_item FROM public.club_canteen_items
    WHERE id = v_item_id AND club_id = v_shift.club_id AND is_active = true
    FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;

    v_mov_id := NULL;
    v_variance_qty := v_actual_qty - v_item.stock_qty;
    v_unit_cost := COALESCE(v_item.cost_price_vnd, 0);
    v_variance_value := ROUND(v_variance_qty * v_unit_cost)::numeric(14,0);

    IF p_apply_adjustment THEN
      -- Check existing count row so approving a previously submitted count preserves original system_qty unless changed
      SELECT * INTO v_count_row FROM public.venue_shift_inventory_counts
      WHERE shift_id = p_shift_id AND item_id = v_item_id AND count_stage = v_stage;

      IF FOUND AND v_count_row.adjusted_movement_id IS NOT NULL THEN
        -- Already adjusted once; skip double adjustment
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'item_id', v_item.id, 'item_name', v_item.name, 'unit_label', v_item.unit_label,
          'system_qty', v_count_row.system_qty, 'actual_qty', v_count_row.actual_qty,
          'variance_qty', v_count_row.variance_qty, 'already_adjusted', true,
          'unit_cost_snapshot', CASE WHEN v_can_cost THEN v_count_row.unit_cost_snapshot ELSE NULL END,
          'variance_value_vnd', CASE WHEN v_can_cost THEN v_count_row.variance_value_vnd ELSE NULL END
        ));
        CONTINUE;
      END IF;

      IF v_variance_qty <> 0 THEN
        INSERT INTO public.club_canteen_stock_movements (
          club_id, item_id, shift_id, movement_type,
          qty_delta, qty_after, unit_cost_vnd, total_cost_vnd, note, created_by
        ) VALUES (
          v_shift.club_id, v_item.id, p_shift_id, 'shift_count_adjust',
          v_variance_qty, v_actual_qty, v_unit_cost, ROUND(ABS(v_variance_qty) * v_unit_cost)::numeric(14,0),
          COALESCE(v_note, 'Duyệt kiểm tủ ca (' || v_stage || ')'), v_uid
        ) RETURNING id INTO v_mov_id;

        UPDATE public.club_canteen_items
        SET stock_qty = v_actual_qty, updated_at = now()
        WHERE id = v_item.id;
        v_adjusted_count := v_adjusted_count + 1;
      END IF;
    END IF;

    INSERT INTO public.venue_shift_inventory_counts (
      club_id, shift_id, item_id, count_stage,
      system_qty, actual_qty, variance_qty,
      unit_cost_snapshot, variance_value_vnd,
      adjusted_movement_id, note, counted_by
    ) VALUES (
      v_shift.club_id, p_shift_id, v_item.id, v_stage,
      v_item.stock_qty, v_actual_qty, v_variance_qty,
      v_unit_cost, v_variance_value,
      v_mov_id, v_note, v_uid
    )
    ON CONFLICT (shift_id, item_id, count_stage) DO UPDATE SET
      system_qty = EXCLUDED.system_qty,
      actual_qty = EXCLUDED.actual_qty,
      variance_qty = EXCLUDED.variance_qty,
      unit_cost_snapshot = EXCLUDED.unit_cost_snapshot,
      variance_value_vnd = EXCLUDED.variance_value_vnd,
      adjusted_movement_id = COALESCE(EXCLUDED.adjusted_movement_id, public.venue_shift_inventory_counts.adjusted_movement_id),
      note = COALESCE(EXCLUDED.note, public.venue_shift_inventory_counts.note),
      created_at = now()
    RETURNING * INTO v_count_row;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'id', v_count_row.id,
      'item_id', v_item.id,
      'item_name', v_item.name,
      'unit_label', v_item.unit_label,
      'system_qty', v_count_row.system_qty,
      'actual_qty', v_count_row.actual_qty,
      'variance_qty', v_count_row.variance_qty,
      'adjusted', (v_count_row.adjusted_movement_id IS NOT NULL),
      'unit_cost_snapshot', CASE WHEN v_can_cost THEN v_count_row.unit_cost_snapshot ELSE NULL END,
      'variance_value_vnd', CASE WHEN v_can_cost THEN v_count_row.variance_value_vnd ELSE NULL END
    ));
  END LOOP;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_shift.club_id, v_uid,
    CASE WHEN p_apply_adjustment THEN 'shift_inventory_count_approved' ELSE 'shift_inventory_count_submitted' END,
    'venue_staff_shift', p_shift_id,
    jsonb_build_object('count_stage', v_stage, 'items_count', jsonb_array_length(v_results), 'adjusted_count', v_adjusted_count)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'shift_id', p_shift_id,
    'count_stage', v_stage,
    'can_see_cost', v_can_cost,
    'adjusted_count', v_adjusted_count,
    'counts', v_results
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_shift_inventory_count(uuid, text, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_shift_inventory_count(uuid, text, jsonb, boolean) TO authenticated;

-- 15. RPC: get_club_canteen_inventory_overview (Read-only allowed when Pro expired; masks cost for non-managers)
CREATE OR REPLACE FUNCTION public.get_club_canteen_inventory_overview(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_is_staff BOOLEAN := false;
  v_can_cost BOOLEAN := false;
  v_has_feature BOOLEAN := false;
  v_tracked_count INT := 0;
  v_low_count INT := 0;
  v_neg_count INT := 0;
  v_inv_value NUMERIC(14,0) := 0;
  v_items JSONB := '[]'::jsonb;
  v_movements JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  v_is_staff := public.is_platform_admin()
    OR public._is_club_owner_or_admin(p_club_id, v_uid)
    OR EXISTS (
      SELECT 1 FROM public.venue_staff vs
      WHERE vs.club_id = p_club_id AND vs.user_id = v_uid AND vs.status = 'active'
    );
  IF NOT v_is_staff THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY'; END IF;

  v_can_cost := public._can_view_canteen_cost(p_club_id);
  v_has_feature := public.has_club_feature(p_club_id, 'venue_court_management');

  SELECT
    COUNT(*) FILTER (WHERE ci.track_inventory)::int,
    COUNT(*) FILTER (WHERE ci.track_inventory AND ci.stock_qty >= 0 AND ci.stock_qty <= ci.low_stock_threshold)::int,
    COUNT(*) FILTER (WHERE ci.track_inventory AND ci.stock_qty < 0)::int,
    COALESCE(SUM(GREATEST(ci.stock_qty, 0) * ci.cost_price_vnd) FILTER (WHERE ci.track_inventory), 0)::numeric(14,0),
    COALESCE(jsonb_agg(jsonb_build_object(
      'id', ci.id,
      'name', ci.name,
      'category', ci.category,
      'price_vnd', ci.price_vnd,
      'unit_label', ci.unit_label,
      'image_url', ci.image_url,
      'is_available', ci.is_available,
      'track_inventory', ci.track_inventory,
      'case_size', ci.case_size,
      'stock_qty', ci.stock_qty,
      'low_stock_threshold', ci.low_stock_threshold,
      'stock_status', CASE
        WHEN NOT ci.track_inventory THEN 'untracked'
        WHEN ci.stock_qty < 0 THEN 'negative'
        WHEN ci.stock_qty <= ci.low_stock_threshold THEN 'low'
        ELSE 'ok'
      END,
      'cost_price_vnd', CASE WHEN v_can_cost THEN ci.cost_price_vnd ELSE NULL END
    ) ORDER BY ci.track_inventory DESC, (ci.stock_qty < 0) DESC, (ci.stock_qty <= ci.low_stock_threshold) DESC, ci.sort_order ASC, ci.name ASC), '[]'::jsonb)
  INTO v_tracked_count, v_low_count, v_neg_count, v_inv_value, v_items
  FROM public.club_canteen_items ci
  WHERE ci.club_id = p_club_id AND ci.is_active = true;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sm.id,
    'item_id', sm.item_id,
    'item_name', ci.name,
    'unit_label', ci.unit_label,
    'movement_type', sm.movement_type,
    'qty_delta', sm.qty_delta,
    'qty_after', sm.qty_after,
    'unit_cost_vnd', CASE WHEN v_can_cost THEN sm.unit_cost_vnd ELSE NULL END,
    'total_cost_vnd', CASE WHEN v_can_cost THEN sm.total_cost_vnd ELSE NULL END,
    'payment_method', sm.payment_method,
    'note', sm.note,
    'actor_name', COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên'),
    'created_at', sm.created_at
  ) ORDER BY sm.created_at DESC), '[]'::jsonb)
  INTO v_movements
  FROM (
    SELECT * FROM public.club_canteen_stock_movements
    WHERE club_id = p_club_id
    ORDER BY created_at DESC
    LIMIT 40
  ) sm
  JOIN public.club_canteen_items ci ON ci.id = sm.item_id
  LEFT JOIN public.profiles p ON p.id = sm.created_by;

  RETURN jsonb_build_object(
    'is_read_only', (NOT v_has_feature),
    'can_see_cost', v_can_cost,
    'summary', jsonb_build_object(
      'tracked_items_count', v_tracked_count,
      'low_stock_count', v_low_count,
      'negative_stock_count', v_neg_count,
      'inventory_value_vnd', CASE WHEN v_can_cost THEN v_inv_value ELSE NULL END
    ),
    'items', v_items,
    'recent_movements', v_movements
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_club_canteen_inventory_overview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_club_canteen_inventory_overview(uuid) TO authenticated;

-- 16. Extend get_club_venue_revenue_summary with COGS, Gross Profit & Shrinkage
CREATE OR REPLACE FUNCTION public.get_club_venue_revenue_summary(p_club_id uuid, p_from_date date, p_to_date date)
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
  v_by_staff JSONB := '[]'::jsonb;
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
  v_canteen_cogs NUMERIC(14,0) := 0;
  v_shrinkage_vnd NUMERIC(14,0) := 0;
  v_low_stock_count INT := 0;
  v_neg_stock_count INT := 0;
  v_booking_paid NUMERIC(14,0) := 0;
  v_booking_cash NUMERIC(14,0) := 0;
  v_booking_transfer NUMERIC(14,0) := 0;
  v_booking_unspecified NUMERIC(14,0) := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'view_revenue_reports') THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY'; END IF;
  v_has_feature := public.has_club_feature(p_club_id, 'venue_court_management');
  SELECT EXISTS (SELECT 1 FROM public.social_sessions s WHERE s.club_id = p_club_id) INTO v_has_history;
  IF NOT (v_has_feature OR v_has_history) THEN RAISE EXCEPTION 'FEATURE_REQUIRES_PRO'; END IF;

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
    FROM public.social_session_entries e JOIN sess s ON s.id = e.session_id
    WHERE e.checkin_status NOT IN ('cancelled', 'no_show') GROUP BY e.session_id
  ),
  drink_agg AS (
    SELECT o.session_id,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid'), 0)::NUMERIC(14,0) AS canteen_paid,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'cash'), 0)::NUMERIC(14,0) AS canteen_cash,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS canteen_transfer,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status = 'paid' AND o.payment_method NOT IN ('cash', 'bank_transfer')), 0)::NUMERIC(14,0) AS canteen_unspecified,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_status <> 'paid' AND o.payment_status <> 'waived'), 0)::NUMERIC(14,0) AS canteen_unpaid
    FROM public.social_drink_orders o JOIN sess s ON s.id = o.session_id
    WHERE o.status <> 'cancelled' GROUP BY o.session_id
  ),
  synced AS (
    SELECT tx.source_social_session_id AS session_id, tx.id AS tx_id
    FROM public.club_finance_transactions tx
    WHERE tx.club_id = p_club_id AND tx.source_social_session_id IS NOT NULL AND tx.status NOT IN ('rejected', 'reversed')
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
      'session_id', s.id, 'title', s.title, 'session_date', s.session_date,
      'start_time', to_char(s.start_time, 'HH24:MI'), 'end_time', to_char(s.end_time, 'HH24:MI'),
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
  FROM public.social_drink_orders o
  WHERE o.club_id = p_club_id AND o.status <> 'cancelled'
    AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;

  -- Historical COGS from paid canteen order items in period
  SELECT COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost_snapshot, 0)), 0)::NUMERIC(14,0)
  INTO v_canteen_cogs
  FROM public.social_drink_order_items oi
  JOIN public.social_drink_orders o ON o.id = oi.order_id
  WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND o.payment_status = 'paid'
    AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;

  -- Inventory shrinkage value (damage_loss + negative shift_count_adjust)
  SELECT COALESCE(SUM(ABS(sm.qty_delta) * COALESCE(sm.unit_cost_vnd, 0)), 0)::NUMERIC(14,0)
  INTO v_shrinkage_vnd
  FROM public.club_canteen_stock_movements sm
  WHERE sm.club_id = p_club_id
    AND (sm.movement_type = 'damage_loss' OR (sm.movement_type = 'shift_count_adjust' AND sm.qty_delta < 0))
    AND (sm.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to;

  SELECT
    COUNT(*) FILTER (WHERE track_inventory AND is_active AND stock_qty >= 0 AND stock_qty <= low_stock_threshold)::INT,
    COUNT(*) FILTER (WHERE track_inventory AND is_active AND stock_qty < 0)::INT
  INTO v_low_stock_count, v_neg_stock_count
  FROM public.club_canteen_items
  WHERE club_id = p_club_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('item_name', t.item_name, 'qty', t.qty, 'revenue_vnd', t.revenue_vnd) ORDER BY t.qty DESC, t.revenue_vnd DESC), '[]'::jsonb)
  INTO v_top_items
  FROM (
    SELECT oi.item_name_snapshot AS item_name, SUM(oi.quantity)::INT AS qty, SUM(oi.line_total_vnd)::NUMERIC(14,0) AS revenue_vnd
    FROM public.social_drink_order_items oi JOIN public.social_drink_orders o ON o.id = oi.order_id
    WHERE o.club_id = p_club_id AND o.status <> 'cancelled'
      AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to
    GROUP BY oi.item_name_snapshot ORDER BY qty DESC, revenue_vnd DESC LIMIT 5
  ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'source_type', tx.source_type, 'record_id', tx.record_id, 'session_id', tx.session_id,
    'session_title', tx.session_title, 'customer_name', tx.customer_name, 'description', tx.description,
    'amount_vnd', tx.amount_vnd, 'payment_method', tx.payment_method, 'payment_note', tx.payment_note,
    'recorded_by_name', tx.recorded_by_name, 'occurred_at', tx.occurred_at
  ) ORDER BY tx.occurred_at DESC), '[]'::jsonb)
  INTO v_transactions
  FROM (
    (SELECT 'social_ticket'::text AS source_type, e.id AS record_id, e.session_id, s.title AS session_title, e.display_name AS customer_name,
        CASE WHEN e.is_guest THEN 'Vé khách lẻ' ELSE 'Vé thành viên' END AS description, e.fee_amount::NUMERIC(14,0) AS amount_vnd,
        e.payment_method, e.payment_note,
        (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), '')) FROM public.profiles p WHERE p.id = e.paid_recorded_by) AS recorded_by_name,
        COALESCE(e.paid_at, e.checked_in_at, e.created_at) AS occurred_at
      FROM public.social_session_entries e JOIN public.social_sessions s ON s.id = e.session_id
      WHERE e.club_id = p_club_id AND s.session_date BETWEEN v_from AND v_to AND e.checkin_status NOT IN ('cancelled', 'no_show') AND e.payment_status = 'paid' AND e.fee_amount > 0)
    UNION ALL
    (SELECT 'canteen_order'::text AS source_type, o.id AS record_id, o.session_id,
        COALESCE(s.title, CASE WHEN o.order_source = 'water_match' THEN 'Kèo Nước' ELSE 'Khách vãng lai' END) AS session_title,
        o.customer_name,
        COALESCE((SELECT string_agg(oi.quantity::text || '× ' || oi.item_name_snapshot, ', ') FROM public.social_drink_order_items oi WHERE oi.order_id = o.id), 'Đơn quầy nước') AS description,
        o.total_amount_vnd::NUMERIC(14,0) AS amount_vnd, o.payment_method, o.payment_note,
        (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), '')) FROM public.profiles p WHERE p.id = COALESCE(o.paid_recorded_by, o.served_by)) AS recorded_by_name,
        COALESCE(o.paid_at, o.created_at) AS occurred_at
      FROM public.social_drink_orders o LEFT JOIN public.social_sessions s ON s.id = o.session_id
      WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND o.payment_status = 'paid' AND o.total_amount_vnd > 0
        AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to)
    ORDER BY occurred_at DESC LIMIT 200
  ) tx;

  WITH collected AS (
    SELECT e.paid_recorded_by AS user_id, COUNT(*)::INT AS tx_count,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'cash'), 0)::NUMERIC(14,0) AS cash_vnd,
      COALESCE(SUM(e.fee_amount) FILTER (WHERE e.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS transfer_vnd,
      COALESCE(SUM(e.fee_amount), 0)::NUMERIC(14,0) AS total_vnd
    FROM public.social_session_entries e JOIN public.social_sessions s ON s.id = e.session_id
    WHERE e.club_id = p_club_id AND s.session_date BETWEEN v_from AND v_to AND e.checkin_status NOT IN ('cancelled', 'no_show') AND e.payment_status = 'paid' AND e.paid_recorded_by IS NOT NULL
    GROUP BY e.paid_recorded_by
    UNION ALL
    SELECT COALESCE(o.paid_recorded_by, o.served_by) AS user_id, COUNT(*)::INT AS tx_count,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'cash'), 0)::NUMERIC(14,0) AS cash_vnd,
      COALESCE(SUM(o.total_amount_vnd) FILTER (WHERE o.payment_method = 'bank_transfer'), 0)::NUMERIC(14,0) AS transfer_vnd,
      COALESCE(SUM(o.total_amount_vnd), 0)::NUMERIC(14,0) AS total_vnd
    FROM public.social_drink_orders o
    WHERE o.club_id = p_club_id AND o.status <> 'cancelled' AND o.payment_status = 'paid'
      AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to
      AND COALESCE(o.paid_recorded_by, o.served_by) IS NOT NULL
    GROUP BY COALESCE(o.paid_recorded_by, o.served_by)
  ),
  served AS (
    SELECT o.served_by AS user_id, COUNT(*)::INT AS orders_served
    FROM public.social_drink_orders o
    WHERE o.club_id = p_club_id AND o.status = 'delivered'
      AND (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN v_from AND v_to AND o.served_by IS NOT NULL
    GROUP BY o.served_by
  ),
  staff_ids AS (SELECT user_id FROM collected UNION SELECT user_id FROM served)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'user_id', si.user_id,
    'staff_name', COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên'),
    'transactions_count', COALESCE(ca.tx_count, 0),
    'cash_collected_vnd', COALESCE(ca.cash_vnd, 0),
    'bank_transfer_collected_vnd', COALESCE(ca.transfer_vnd, 0),
    'total_collected_vnd', COALESCE(ca.total_vnd, 0),
    'orders_served_count', COALESCE(sv.orders_served, 0)
  ) ORDER BY COALESCE(ca.total_vnd, 0) DESC, COALESCE(sv.orders_served, 0) DESC), '[]'::jsonb)
  INTO v_by_staff
  FROM staff_ids si JOIN public.profiles p ON p.id = si.user_id
  LEFT JOIN (
    SELECT user_id, SUM(tx_count)::INT AS tx_count, SUM(cash_vnd)::NUMERIC(14,0) AS cash_vnd, SUM(transfer_vnd)::NUMERIC(14,0) AS transfer_vnd, SUM(total_vnd)::NUMERIC(14,0) AS total_vnd
    FROM collected GROUP BY user_id
  ) ca ON ca.user_id = si.user_id
  LEFT JOIN served sv ON sv.user_id = si.user_id;

  RETURN jsonb_build_object(
    'from_date', v_from, 'to_date', v_to, 'is_read_only', (NOT v_has_feature),
    'totals', jsonb_build_object(
      'total_collected_vnd', v_tickets_paid + v_canteen_paid + v_booking_paid,
      'social_tickets_paid_vnd', v_tickets_paid,
      'social_tickets_unpaid_vnd', v_tickets_unpaid,
      'social_member_entries', v_member_entries,
      'social_guest_entries', v_guest_entries,
      'canteen_paid_vnd', v_canteen_paid,
      'canteen_unpaid_vnd', v_canteen_unpaid,
      'canteen_orders_count', v_canteen_orders,
      'canteen_cogs_vnd', v_canteen_cogs,
      'canteen_gross_profit_vnd', (v_canteen_paid - v_canteen_cogs),
      'inventory_shrinkage_vnd', v_shrinkage_vnd,
      'low_stock_items_count', v_low_stock_count,
      'negative_stock_items_count', v_neg_stock_count,
      'court_bookings_revenue_vnd', v_booking_paid,
      'total_unpaid_vnd', v_tickets_unpaid + v_canteen_unpaid
    ),
    'payment_breakdown', jsonb_build_object(
      'cash_total_vnd', v_social_cash + v_canteen_cash + v_booking_cash,
      'bank_transfer_total_vnd', v_social_transfer + v_canteen_transfer + v_booking_transfer,
      'unspecified_total_vnd', v_social_unspecified + v_canteen_unspecified + v_booking_unspecified,
      'social_cash_vnd', v_social_cash, 'social_transfer_vnd', v_social_transfer, 'social_unspecified_vnd', v_social_unspecified,
      'canteen_cash_vnd', v_canteen_cash, 'canteen_transfer_vnd', v_canteen_transfer, 'canteen_unspecified_vnd', v_canteen_unspecified,
      'booking_cash_vnd', v_booking_cash, 'booking_transfer_vnd', v_booking_transfer, 'booking_unspecified_vnd', v_booking_unspecified
    ),
    'top_canteen_items', v_top_items,
    'sessions', v_sessions,
    'transactions', v_transactions,
    'by_staff', v_by_staff
  );
END;
$function$;

-- 17. Extend list_club_venue_staff to attach shift inventory_counts summary
CREATE OR REPLACE FUNCTION public.list_club_venue_staff(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_is_top_admin BOOLEAN := false;
  v_can_cost BOOLEAN := false;
  v_staff JSONB := '[]'::jsonb;
  v_invites JSONB := '[]'::jsonb;
  v_shifts JSONB := '[]'::jsonb;
  v_pending_verify INT := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'VENUE_HOST_ONLY'; END IF;
  IF NOT public.has_venue_permission(p_club_id, 'manage_staff') THEN RAISE EXCEPTION 'FORBIDDEN_MANAGE_STAFF'; END IF;
  v_is_top_admin := public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid);
  v_can_cost := public._can_view_canteen_cost(p_club_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', vs.id, 'club_id', vs.club_id, 'user_id', vs.user_id,
    'display_name', COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên'),
    'avatar_url', p.avatar_url, 'staff_role', vs.staff_role, 'display_title', vs.display_title,
    'permissions_override', vs.permissions_override, 'status', vs.status, 'hired_note', vs.hired_note,
    'hourly_rate_vnd', CASE WHEN v_is_top_admin THEN vs.hourly_rate_vnd ELSE NULL END,
    'created_at', vs.created_at, 'deactivated_at', vs.deactivated_at,
    'active_shift', (
      SELECT jsonb_build_object('id', sh.id, 'clock_in_at', sh.clock_in_at, 'opening_cash_vnd', sh.opening_cash_vnd)
      FROM public.venue_staff_shifts sh
      WHERE sh.club_id = vs.club_id AND sh.user_id = vs.user_id AND sh.status = 'open'
      LIMIT 1
    )
  ) ORDER BY (vs.status = 'active') DESC, vs.created_at DESC), '[]'::jsonb)
  INTO v_staff
  FROM public.venue_staff vs JOIN public.profiles p ON p.id = vs.user_id
  WHERE vs.club_id = p_club_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', i.id, 'staff_role', i.staff_role, 'display_title', i.display_title,
    'permissions_override', i.permissions_override, 'expires_at', i.expires_at,
    'max_uses', i.max_uses, 'used_count', i.used_count, 'revoked_at', i.revoked_at, 'created_at', i.created_at
  ) ORDER BY i.created_at DESC), '[]'::jsonb)
  INTO v_invites
  FROM public.venue_staff_invites i
  WHERE i.club_id = p_club_id AND i.revoked_at IS NULL AND i.expires_at > now() AND i.used_count < i.max_uses;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sh.id, 'user_id', sh.user_id,
    'staff_name', COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Nhân viên'),
    'avatar_url', p.avatar_url, 'role_snapshot', sh.role_snapshot, 'status', sh.status,
    'clock_in_at', sh.clock_in_at, 'clock_out_at', sh.clock_out_at, 'opening_cash_vnd', sh.opening_cash_vnd,
    'expected_cash_vnd', sh.expected_cash_vnd, 'counted_cash_vnd', sh.counted_cash_vnd, 'cash_variance_vnd', sh.cash_variance_vnd,
    'cash_collected_vnd', sh.cash_collected_vnd, 'bank_transfer_collected_vnd', sh.bank_transfer_collected_vnd,
    'cash_in_vnd', sh.cash_in_vnd, 'cash_out_vnd', sh.cash_out_vnd, 'handover_note', sh.handover_note,
    'adjusted_at', sh.adjusted_at, 'adjust_reason', sh.adjust_reason,
    'verified_by', sh.verified_by,
    'verified_by_name', (SELECT COALESCE(NULLIF(btrim(vp.display_name), ''), NULLIF(btrim(vp.name), ''), 'Quản lý') FROM public.profiles vp WHERE vp.id = sh.verified_by),
    'verified_at', sh.verified_at, 'verify_note', sh.verify_note,
    'inventory_counts', (
      SELECT jsonb_build_object(
        'items_counted', COUNT(*)::int,
        'variance_items_count', COUNT(*) FILTER (WHERE ic.variance_qty <> 0)::int,
        'unadjusted_count', COUNT(*) FILTER (WHERE ic.variance_qty <> 0 AND ic.adjusted_movement_id IS NULL)::int,
        'total_variance_value_vnd', CASE WHEN v_can_cost THEN COALESCE(SUM(ic.variance_value_vnd), 0)::numeric(14,0) ELSE NULL END,
        'counts', COALESCE(jsonb_agg(jsonb_build_object(
          'item_id', ic.item_id,
          'item_name', ci.name,
          'unit_label', ci.unit_label,
          'count_stage', ic.count_stage,
          'system_qty', ic.system_qty,
          'actual_qty', ic.actual_qty,
          'variance_qty', ic.variance_qty,
          'adjusted', (ic.adjusted_movement_id IS NOT NULL),
          'variance_value_vnd', CASE WHEN v_can_cost THEN ic.variance_value_vnd ELSE NULL END
        ) ORDER BY (ic.variance_qty <> 0) DESC, ci.name ASC), '[]'::jsonb)
      )
      FROM public.venue_shift_inventory_counts ic
      JOIN public.club_canteen_items ci ON ci.id = ic.item_id
      WHERE ic.shift_id = sh.id AND ic.count_stage = 'close'
    )
  ) ORDER BY CASE sh.status WHEN 'closed' THEN 0 WHEN 'open' THEN 1 ELSE 2 END ASC, sh.clock_in_at DESC), '[]'::jsonb)
  INTO v_shifts
  FROM (SELECT * FROM public.venue_staff_shifts WHERE club_id = p_club_id ORDER BY clock_in_at DESC LIMIT 60) sh
  JOIN public.profiles p ON p.id = sh.user_id;

  SELECT COUNT(*)::int INTO v_pending_verify FROM public.venue_staff_shifts WHERE club_id = p_club_id AND status = 'closed';
  RETURN jsonb_build_object('staff', v_staff, 'invites', v_invites, 'shifts', v_shifts, 'pending_verify_count', v_pending_verify);
END;
$function$;

NOTIFY pgrst, 'reload schema';
