-- =============================================================================
-- Migration 192: Court-Side Canteen Ordering & Combined Social Session Billing
-- 100% Additive-Only — Server-side pricing, anti-spam cap 20/entry, UUID audit
-- =============================================================================

-- 1. Table 1: Club Canteen Menu Items
CREATE TABLE IF NOT EXISTS public.club_canteen_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'drink'
    CHECK (category IN ('drink', 'electrolyte', 'coffee_tea', 'snack', 'gear')),
  price_vnd NUMERIC(12,0) NOT NULL CHECK (price_vnd >= 0),
  unit_label TEXT NOT NULL DEFAULT 'chai',
  image_url TEXT,
  is_available BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_canteen_items_club_active_sort
  ON public.club_canteen_items (club_id, is_active, sort_order);

-- 2. Table 2: Social Court Drink Orders
CREATE TABLE IF NOT EXISTS public.social_drink_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.social_sessions(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  entry_id UUID REFERENCES public.social_session_entries(id) ON DELETE SET NULL,
  ordered_by_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  court_id UUID REFERENCES public.club_courts(id) ON DELETE SET NULL,
  delivery_location_label TEXT NOT NULL,
  note TEXT,
  total_amount_vnd NUMERIC(12,0) NOT NULL DEFAULT 0 CHECK (total_amount_vnd >= 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'preparing', 'delivering', 'delivered', 'cancelled')),
  payment_mode TEXT NOT NULL DEFAULT 'add_to_tab'
    CHECK (payment_mode IN ('add_to_tab', 'transfer_now', 'cash_on_delivery')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'paid', 'waived')),
  cancel_reason TEXT,
  served_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  delivered_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_social_drink_orders_session_status
  ON public.social_drink_orders (session_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_social_drink_orders_entry
  ON public.social_drink_orders (entry_id);

-- 3. Table 3: Social Drink Order Line Items (Server-side snapshot pricing)
CREATE TABLE IF NOT EXISTS public.social_drink_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.social_drink_orders(id) ON DELETE CASCADE,
  item_id UUID REFERENCES public.club_canteen_items(id) ON DELETE SET NULL,
  item_name_snapshot TEXT NOT NULL,
  unit_price_vnd NUMERIC(12,0) NOT NULL CHECK (unit_price_vnd >= 0),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  line_total_vnd NUMERIC(12,0) NOT NULL CHECK (line_total_vnd >= 0)
);

CREATE INDEX IF NOT EXISTS idx_social_drink_order_items_order
  ON public.social_drink_order_items (order_id);

-- 4. Strict Row Level Security (writes ONLY via SECURITY DEFINER RPCs)
ALTER TABLE public.club_canteen_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_drink_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_drink_order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_canteen_items_select_member" ON public.club_canteen_items;
CREATE POLICY "club_canteen_items_select_member" ON public.club_canteen_items
  FOR SELECT TO authenticated
  USING (public.is_club_member(club_id) OR public.is_platform_admin());

DROP POLICY IF EXISTS "social_drink_orders_select_host_or_owner" ON public.social_drink_orders;
CREATE POLICY "social_drink_orders_select_host_or_owner" ON public.social_drink_orders
  FOR SELECT TO authenticated
  USING (
    public.is_club_venue_host(club_id)
    OR ordered_by_user_id = (SELECT auth.uid())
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
          OR o.ordered_by_user_id = (SELECT auth.uid())
        )
    )
  );

REVOKE INSERT, UPDATE, DELETE ON TABLE public.club_canteen_items FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.social_drink_orders FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.social_drink_order_items FROM anon, authenticated;

-- 5. Realtime publication (idempotent)
DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['club_canteen_items', 'social_drink_orders', 'social_drink_order_items']
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END $$;

-- 6. RPC 1a: upsert_club_canteen_item
CREATE OR REPLACE FUNCTION public.upsert_club_canteen_item(
  p_club_id UUID,
  p_item_id UUID DEFAULT NULL,
  p_name TEXT DEFAULT NULL,
  p_category TEXT DEFAULT 'drink',
  p_price_vnd NUMERIC DEFAULT 0,
  p_unit_label TEXT DEFAULT 'chai',
  p_image_url TEXT DEFAULT NULL,
  p_is_available BOOLEAN DEFAULT true,
  p_is_active BOOLEAN DEFAULT true,
  p_sort_order INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_row public.club_canteen_items%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_venue_host(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  IF p_category NOT IN ('drink', 'electrolyte', 'coffee_tea', 'snack', 'gear') THEN
    RAISE EXCEPTION 'INVALID_CANTEEN_CATEGORY';
  END IF;

  IF COALESCE(p_price_vnd, 0) < 0 THEN
    RAISE EXCEPTION 'INVALID_PRICE';
  END IF;

  IF p_item_id IS NOT NULL THEN
    SELECT * INTO v_row
    FROM public.club_canteen_items
    WHERE id = p_item_id AND club_id = p_club_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'CANTEEN_ITEM_NOT_FOUND';
    END IF;

    UPDATE public.club_canteen_items
    SET
      name = COALESCE(NULLIF(btrim(p_name), ''), name),
      category = COALESCE(NULLIF(p_category, ''), category),
      price_vnd = CASE WHEN p_price_vnd IS NOT NULL THEN p_price_vnd ELSE price_vnd END,
      unit_label = COALESCE(NULLIF(btrim(p_unit_label), ''), unit_label),
      image_url = CASE WHEN p_image_url IS NOT NULL THEN NULLIF(btrim(p_image_url), '') ELSE image_url END,
      is_available = COALESCE(p_is_available, is_available),
      is_active = COALESCE(p_is_active, is_active),
      sort_order = COALESCE(p_sort_order, sort_order),
      updated_at = now()
    WHERE id = p_item_id
    RETURNING * INTO v_row;
  ELSE
    IF btrim(COALESCE(p_name, '')) = '' THEN
      RAISE EXCEPTION 'ITEM_NAME_REQUIRED';
    END IF;

    INSERT INTO public.club_canteen_items (
      club_id, name, category, price_vnd, unit_label, image_url,
      is_available, is_active, sort_order
    )
    VALUES (
      p_club_id,
      btrim(p_name),
      p_category,
      COALESCE(p_price_vnd, 0),
      COALESCE(NULLIF(btrim(p_unit_label), ''), 'chai'),
      NULLIF(btrim(COALESCE(p_image_url, '')), ''),
      COALESCE(p_is_available, true),
      COALESCE(p_is_active, true),
      COALESCE(p_sort_order, 0)
    )
    RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_actor_id,
    'club_canteen_item_upserted',
    'club_canteen_item',
    v_row.id,
    jsonb_build_object(
      'name', v_row.name,
      'category', v_row.category,
      'price_vnd', v_row.price_vnd,
      'is_available', v_row.is_available,
      'is_active', v_row.is_active
    )
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_club_canteen_item(UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, BOOLEAN, BOOLEAN, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_club_canteen_item(UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, BOOLEAN, BOOLEAN, INTEGER) TO authenticated;

-- 7. RPC 1b: seed_default_canteen_menu (1-tap 8 standard VN pickleball items)
CREATE OR REPLACE FUNCTION public.seed_default_canteen_menu(p_club_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_existing_count INTEGER;
  v_items JSONB;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_venue_host(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  SELECT count(*)::integer INTO v_existing_count
  FROM public.club_canteen_items
  WHERE club_id = p_club_id AND is_active = true;

  IF v_existing_count = 0 THEN
    INSERT INTO public.club_canteen_items (club_id, name, category, price_vnd, unit_label, is_available, is_active, sort_order)
    VALUES
      (p_club_id, 'Nước suối lạnh', 'drink', 10000, 'chai', true, true, 1),
      (p_club_id, 'Revive', 'electrolyte', 15000, 'chai', true, true, 2),
      (p_club_id, 'Revive Chanh muối', 'electrolyte', 15000, 'chai', true, true, 3),
      (p_club_id, 'Pocari Sweat', 'electrolyte', 20000, 'chai', true, true, 4),
      (p_club_id, 'Nước dừa tươi', 'drink', 25000, 'trái', true, true, 5),
      (p_club_id, 'Cà phê sữa đá', 'coffee_tea', 20000, 'ly', true, true, 6),
      (p_club_id, 'Ly đá bi', 'drink', 5000, 'ly', true, true, 7),
      (p_club_id, 'Bóng Pickleball lẻ', 'gear', 35000, 'quả', true, true, 8);

    INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
    VALUES (
      p_club_id,
      v_actor_id,
      'club_canteen_menu_seeded',
      'club',
      p_club_id,
      jsonb_build_object('seeded_count', 8)
    );
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.sort_order, i.created_at), '[]'::jsonb)
  INTO v_items
  FROM public.club_canteen_items i
  WHERE i.club_id = p_club_id AND i.is_active = true;

  RETURN jsonb_build_object('items', v_items, 'seeded', (v_existing_count = 0));
END;
$$;

REVOKE ALL ON FUNCTION public.seed_default_canteen_menu(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seed_default_canteen_menu(UUID) TO authenticated;

-- 8. RPC 2: create_social_drink_order (STRICT SERVER-SIDE PRICING + auto court detection)
CREATE OR REPLACE FUNCTION public.create_social_drink_order(
  p_session_id UUID,
  p_items JSONB,
  p_entry_id UUID DEFAULT NULL,
  p_customer_name TEXT DEFAULT NULL,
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
BEGIN
  IF v_payment_mode NOT IN ('add_to_tab', 'transfer_now', 'cash_on_delivery') THEN
    v_payment_mode := 'add_to_tab';
  END IF;

  SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF v_session.status NOT IN ('open', 'in_progress') THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED';
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_host := public.is_club_venue_host(v_session.club_id);
  END IF;

  -- Resolve & verify entry authorization
  IF p_entry_id IS NOT NULL THEN
    SELECT * INTO v_entry
    FROM public.social_session_entries
    WHERE id = p_entry_id AND session_id = p_session_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ENTRY_NOT_IN_SESSION';
    END IF;
    IF NOT v_is_host AND NOT v_session.allow_public_dropin AND v_entry.user_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'FORBIDDEN_ORDER_ENTRY';
    END IF;
    v_entry_id := v_entry.id;
  ELSIF v_uid IS NOT NULL THEN
    SELECT * INTO v_entry
    FROM public.social_session_entries
    WHERE session_id = p_session_id AND user_id = v_uid AND checkin_status <> 'cancelled'
    LIMIT 1;
    IF FOUND THEN
      v_entry_id := v_entry.id;
    ELSIF NOT v_is_host AND NOT v_session.allow_public_dropin THEN
      RAISE EXCEPTION 'MUST_JOIN_SESSION_FIRST';
    END IF;
  ELSIF NOT v_session.allow_public_dropin THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  -- Anti-spam limit: max 20 non-cancelled orders per person per session
  IF NOT v_is_host THEN
    IF v_entry_id IS NOT NULL THEN
      SELECT count(*)::integer INTO v_order_count
      FROM public.social_drink_orders
      WHERE session_id = p_session_id AND entry_id = v_entry_id AND status <> 'cancelled';
    ELSIF v_uid IS NOT NULL THEN
      SELECT count(*)::integer INTO v_order_count
      FROM public.social_drink_orders
      WHERE session_id = p_session_id AND ordered_by_user_id = v_uid AND status <> 'cancelled';
    END IF;

    IF v_order_count >= 20 THEN
      RAISE EXCEPTION 'ORDER_LIMIT_EXCEEDED';
    END IF;
  END IF;

  -- Customer snapshot name
  v_customer_name := NULLIF(btrim(COALESCE(p_customer_name, '')), '');
  IF v_customer_name IS NULL AND v_entry_id IS NOT NULL THEN
    v_customer_name := v_entry.display_name;
  END IF;
  IF v_customer_name IS NULL AND v_uid IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(full_name), ''), 'Khách')
    INTO v_customer_name
    FROM public.profiles
    WHERE id = v_uid;
  END IF;
  v_customer_name := COALESCE(v_customer_name, 'Khách sân');

  -- Auto-detect delivery court if not explicitly provided
  IF v_court_id IS NULL AND v_entry_id IS NOT NULL THEN
    SELECT m.court_id, c.name
    INTO v_court_id, v_delivery_label
    FROM public.social_court_matches m
    JOIN public.club_courts c ON c.id = m.court_id
    WHERE m.session_id = p_session_id
      AND m.status IN ('calling', 'playing')
      AND (v_entry_id = ANY(m.team_a_entry_ids) OR v_entry_id = ANY(m.team_b_entry_ids))
    ORDER BY m.started_at DESC
    LIMIT 1;
  ELSIF v_court_id IS NOT NULL THEN
    SELECT name INTO v_delivery_label
    FROM public.club_courts
    WHERE id = v_court_id AND club_id = v_session.club_id;
    IF NOT FOUND THEN
      v_court_id := NULL;
    END IF;
  END IF;

  v_delivery_label := COALESCE(
    NULLIF(btrim(COALESCE(v_delivery_label, '')), ''),
    NULLIF(btrim(COALESCE(p_delivery_location_label, '')), ''),
    'Khu chờ / Quầy'
  );

  -- Insert order header first (total updated right after server-side item pricing)
  INSERT INTO public.social_drink_orders (
    session_id, club_id, entry_id, ordered_by_user_id, customer_name,
    court_id, delivery_location_label, note, total_amount_vnd,
    status, payment_mode, payment_status
  )
  VALUES (
    p_session_id, v_session.club_id, v_entry_id, v_uid, v_customer_name,
    v_court_id, v_delivery_label, NULLIF(btrim(COALESCE(p_note, '')), ''), 0,
    'pending', v_payment_mode, 'unpaid'
  )
  RETURNING * INTO v_order;

  -- Strictly compute prices from club_canteen_items (IGNORE any client price fields!)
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
      AND club_id = v_session.club_id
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

  SELECT COALESCE(jsonb_agg(DISTINCT cm.user_id), '[]'::jsonb)
  INTO v_staff_ids
  FROM public.club_members cm
  WHERE cm.club_id = v_session.club_id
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
    AND (v_uid IS NULL OR cm.user_id <> v_uid);

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'session_id', p_session_id,
    'entry_id', v_entry_id,
    'customer_name', v_customer_name,
    'court_id', v_court_id,
    'delivery_location_label', v_delivery_label,
    'total_amount_vnd', v_total_vnd,
    'status', 'pending',
    'payment_mode', v_payment_mode,
    'payment_status', 'unpaid',
    'items', v_items_snapshot,
    'staff_notify_user_ids', v_staff_ids
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_social_drink_order(UUID, JSONB, UUID, TEXT, UUID, TEXT, TEXT, TEXT) TO anon, authenticated;

-- 9. RPC 3: update_social_drink_order_status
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
BEGIN
  IF v_next_status NOT IN ('pending', 'preparing', 'delivering', 'delivered', 'cancelled') THEN
    RAISE EXCEPTION 'INVALID_ORDER_STATUS';
  END IF;

  SELECT * INTO v_order FROM public.social_drink_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_host := public.is_club_venue_host(v_order.club_id);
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
      'status', v_order.status,
      'payment_status', v_order.payment_status,
      'total_amount_vnd', v_order.total_amount_vnd,
      'cancel_reason', v_order.cancel_reason
    )
  );

  RETURN to_jsonb(v_order);
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_social_drink_order_status(UUID, TEXT, TEXT, TEXT, UUID) TO anon, authenticated;

-- 10. RPC 4: settle_social_entry_combined_bill (Atomic session fee + all unpaid drinks)
CREATE OR REPLACE FUNCTION public.settle_social_entry_combined_bill(
  p_entry_id UUID,
  p_mark_entry_paid BOOLEAN DEFAULT true,
  p_mark_drinks_paid BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_entry public.social_session_entries%ROWTYPE;
  v_fee_settled NUMERIC(12,0) := 0;
  v_drinks_count INTEGER := 0;
  v_drinks_settled NUMERIC(12,0) := 0;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_entry FROM public.social_session_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTRY_NOT_FOUND';
  END IF;

  IF NOT public.is_club_venue_host(v_entry.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_HOST_ONLY';
  END IF;

  IF COALESCE(p_mark_entry_paid, true) AND v_entry.payment_status = 'unpaid' THEN
    v_fee_settled := v_entry.fee_amount;
    UPDATE public.social_session_entries
    SET payment_status = 'paid'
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
      SET payment_status = 'paid', paid_at = now(), served_by = COALESCE(served_by, v_actor_id), updated_at = now()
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
      'total_settled_vnd', v_fee_settled + v_drinks_settled
    )
  );

  RETURN jsonb_build_object(
    'entry_id', p_entry_id,
    'session_fee_settled', v_fee_settled,
    'drinks_orders_settled_count', v_drinks_count,
    'drinks_amount_settled', v_drinks_settled,
    'total_settled_vnd', v_fee_settled + v_drinks_settled
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_social_entry_combined_bill(UUID, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_social_entry_combined_bill(UUID, BOOLEAN, BOOLEAN) TO authenticated;

-- 11. RPC 5: get_social_session_canteen_summary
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

-- 12. Additive upgrade to get_public_social_session_board (canteen_items + recent_orders + is_venue_owner)
CREATE OR REPLACE FUNCTION public.get_public_social_session_board(
  p_public_slug TEXT DEFAULT NULL,
  p_session_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.social_sessions%ROWTYPE;
  v_club RECORD;
  v_courts JSONB := '[]'::jsonb;
  v_entries JSONB := '[]'::jsonb;
  v_matches JSONB := '[]'::jsonb;
  v_payment_channel JSONB := NULL;
  v_canteen_items JSONB := '[]'::jsonb;
  v_recent_orders JSONB := '[]'::jsonb;
BEGIN
  IF p_session_id IS NOT NULL THEN
    SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id;
  ELSIF p_public_slug IS NOT NULL THEN
    SELECT * INTO v_session FROM public.social_sessions WHERE public_slug = p_public_slug;
  END IF;

  IF v_session.id IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  IF NOT v_session.allow_public_dropin AND NOT (public.is_club_member(v_session.club_id) OR public.is_platform_admin()) THEN
    RETURN jsonb_build_object('found', false, 'reason', 'PRIVATE_SESSION');
  END IF;

  SELECT id, name, slug, logo_url, location_label, home_venue_name, is_venue_owner
  INTO v_club
  FROM public.clubs
  WHERE id = v_session.club_id;

  SELECT jsonb_build_object(
    'channel_type', c.channel_type,
    'bank_name', c.label,
    'decoded_bank_bin', c.decoded_bank_bin,
    'decoded_account_no', c.decoded_account_no,
    'account_name', c.account_holder_name,
    'qr_image_url', c.original_qr_storage_path
  )
  INTO v_payment_channel
  FROM public.club_payment_channels c
  WHERE c.club_id = v_session.club_id
    AND c.is_active = true
  ORDER BY c.is_default DESC, c.created_at ASC
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'court_number', c.court_number,
      'name', c.name,
      'surface_type', c.surface_type,
      'status', c.status,
      'min_skill_tier', COALESCE((v_session.court_tier_overrides->(c.id::text)->>'min_tier')::int, c.min_skill_tier),
      'max_skill_tier', COALESCE((v_session.court_tier_overrides->(c.id::text)->>'max_tier')::int, c.max_skill_tier),
      'override_label', v_session.court_tier_overrides->(c.id::text)->>'label',
      'is_active', c.is_active,
      'sort_order', c.sort_order
    ) ORDER BY c.sort_order, c.court_number
  ), '[]'::jsonb)
  INTO v_courts
  FROM public.club_courts c
  WHERE c.club_id = v_session.club_id
    AND c.is_active = true
    AND (
      array_length(v_session.active_court_ids, 1) IS NULL
      OR c.id = ANY(v_session.active_court_ids)
    );

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', e.id,
      'user_id', e.user_id,
      'display_name', e.display_name,
      'gender', e.gender,
      'is_guest', e.is_guest,
      'skill_tier', e.skill_tier,
      'checkin_status', e.checkin_status,
      'games_played', e.games_played,
      'consecutive_wins', e.consecutive_wins,
      'queue_joined_at', e.queue_joined_at,
      'last_match_ended_at', e.last_match_ended_at
    ) ORDER BY e.games_played ASC, e.queue_joined_at ASC
  ), '[]'::jsonb)
  INTO v_entries
  FROM public.social_session_entries e
  WHERE e.session_id = v_session.id
    AND e.checkin_status NOT IN ('cancelled', 'left');

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'court_id', m.court_id,
      'round_number', m.round_number,
      'team_a_entry_ids', m.team_a_entry_ids,
      'team_b_entry_ids', m.team_b_entry_ids,
      'score_a', m.score_a,
      'score_b', m.score_b,
      'winner_side', m.winner_side,
      'status', m.status,
      'started_at', m.started_at,
      'ended_at', m.ended_at
    ) ORDER BY m.started_at DESC
  ), '[]'::jsonb)
  INTO v_matches
  FROM public.social_court_matches m
  WHERE m.session_id = v_session.id
    AND m.status IN ('calling', 'playing', 'completed');

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', i.id,
      'name', i.name,
      'category', i.category,
      'price_vnd', i.price_vnd,
      'unit_label', i.unit_label,
      'image_url', i.image_url,
      'is_available', i.is_available
    ) ORDER BY i.sort_order, i.created_at
  ), '[]'::jsonb)
  INTO v_canteen_items
  FROM public.club_canteen_items i
  WHERE i.club_id = v_session.club_id
    AND i.is_active = true
    AND i.is_available = true;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', o.id,
      'entry_id', o.entry_id,
      'ordered_by_user_id', o.ordered_by_user_id,
      'customer_name', o.customer_name,
      'delivery_location_label', o.delivery_location_label,
      'total_amount_vnd', o.total_amount_vnd,
      'status', o.status,
      'payment_status', o.payment_status,
      'created_at', o.created_at,
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name_snapshot', oi.item_name_snapshot,
          'unit_price_vnd', oi.unit_price_vnd,
          'quantity', oi.quantity,
          'line_total_vnd', oi.line_total_vnd
        ))
        FROM public.social_drink_order_items oi
        WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    ) ORDER BY o.created_at DESC
  ), '[]'::jsonb)
  INTO v_recent_orders
  FROM public.social_drink_orders o
  WHERE o.session_id = v_session.id;

  RETURN jsonb_build_object(
    'found', true,
    'club', jsonb_build_object(
      'id', v_club.id,
      'name', v_club.name,
      'slug', v_club.slug,
      'logo_url', v_club.logo_url,
      'location_label', COALESCE(v_club.home_venue_name, v_club.location_label),
      'is_venue_owner', COALESCE(v_club.is_venue_owner, false)
    ),
    'payment_channel', v_payment_channel,
    'session', jsonb_build_object(
      'id', v_session.id,
      'club_id', v_session.club_id,
      'title', v_session.title,
      'session_date', v_session.session_date,
      'start_time', v_session.start_time,
      'end_time', v_session.end_time,
      'max_players', v_session.max_players,
      'member_fee', v_session.member_fee,
      'guest_fee', v_session.guest_fee,
      'allow_public_dropin', v_session.allow_public_dropin,
      'public_slug', v_session.public_slug,
      'matching_mode', v_session.matching_mode,
      'rotation_rule', v_session.rotation_rule,
      'target_score', v_session.target_score,
      'status', v_session.status
    ),
    'courts', v_courts,
    'entries', v_entries,
    'matches', v_matches,
    'canteen_items', v_canteen_items,
    'recent_orders', v_recent_orders
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_social_session_board(TEXT, UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
