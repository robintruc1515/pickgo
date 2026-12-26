-- Migration 199: Self-serve Club Pro & Tournament Pass VietQR Upgrade Flow + Expiry Reminders
-- Additive-Only: creates platform_billing_settings, platform_subscription_orders,
-- extends club_entitlements (expiry reminder timestamps) & tournament_passes (order_id),
-- adds private-financials storage policies for platform-billing/<order_id>/...,
-- and exposes hardened SECURITY DEFINER RPCs.

-- ============================================================
-- 1. Singleton platform billing settings (bank QR & pricing)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.platform_billing_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  bank_code TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  account_holder TEXT NOT NULL DEFAULT '',
  pro_monthly_price NUMERIC(12,0) NOT NULL DEFAULT 199000 CHECK (pro_monthly_price >= 0),
  pro_semiannual_price NUMERIC(12,0) NOT NULL DEFAULT 990000 CHECK (pro_semiannual_price >= 0),
  pro_annual_price NUMERIC(12,0) NOT NULL DEFAULT 1790000 CHECK (pro_annual_price >= 0),
  tournament_pass_price NUMERIC(12,0) NOT NULL DEFAULT 299000 CHECK (tournament_pass_price >= 0),
  support_zalo_url TEXT,
  support_note TEXT,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.platform_billing_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.platform_billing_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_billing_settings_select_auth ON public.platform_billing_settings;
CREATE POLICY platform_billing_settings_select_auth
  ON public.platform_billing_settings
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS platform_billing_settings_update_admin ON public.platform_billing_settings;
CREATE POLICY platform_billing_settings_update_admin
  ON public.platform_billing_settings
  FOR UPDATE
  TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- ============================================================
-- 2. Platform subscription & tournament pass orders
-- ============================================================
CREATE TABLE IF NOT EXISTS public.platform_subscription_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code TEXT UNIQUE NOT NULL,
  order_type TEXT NOT NULL CHECK (order_type IN ('club_pro_1m', 'club_pro_6m', 'club_pro_12m', 'tournament_pass')),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  duration_days INTEGER NOT NULL DEFAULT 30 CHECK (duration_days > 0),
  amount_vnd NUMERIC(12,0) NOT NULL CHECK (amount_vnd > 0),
  status TEXT NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'pending_review', 'approved', 'rejected', 'cancelled')),
  payment_proof_path TEXT,
  requested_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requester_note TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_sub_orders_status_created
  ON public.platform_subscription_orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_platform_sub_orders_club_created
  ON public.platform_subscription_orders (club_id, created_at DESC);

ALTER TABLE public.platform_subscription_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_sub_orders_select_staff_or_admin ON public.platform_subscription_orders;
CREATE POLICY platform_sub_orders_select_staff_or_admin
  ON public.platform_subscription_orders
  FOR SELECT
  TO authenticated
  USING (public.is_club_staff(club_id) OR public.is_platform_admin());

-- ============================================================
-- 3. Extend club_entitlements & tournament_passes
-- ============================================================
ALTER TABLE public.club_entitlements
  ADD COLUMN IF NOT EXISTS expiry_notified_7d_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS expiry_notified_3d_at TIMESTAMPTZ DEFAULT NULL;

CREATE TABLE IF NOT EXISTS public.tournament_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL UNIQUE REFERENCES public.tournaments(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  activated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.tournament_passes
  ADD COLUMN IF NOT EXISTS order_id UUID REFERENCES public.platform_subscription_orders(id) ON DELETE SET NULL;

-- ============================================================
-- 4. Private Storage RLS for platform-billing/<order_id>/...
-- ============================================================
DROP POLICY IF EXISTS private_financials_platform_billing_insert ON storage.objects;
CREATE POLICY private_financials_platform_billing_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'private-financials'
    AND (storage.foldername(name))[1] = 'platform-billing'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND EXISTS (
      SELECT 1
      FROM public.platform_subscription_orders o
      WHERE o.id = ((storage.foldername(name))[2])::uuid
        AND (public.is_club_staff(o.club_id) OR public.is_platform_admin())
    )
  );

DROP POLICY IF EXISTS private_financials_platform_billing_select ON storage.objects;
CREATE POLICY private_financials_platform_billing_select
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'private-financials'
    AND (storage.foldername(name))[1] = 'platform-billing'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND EXISTS (
      SELECT 1
      FROM public.platform_subscription_orders o
      WHERE o.id = ((storage.foldername(name))[2])::uuid
        AND (public.is_club_staff(o.club_id) OR public.is_platform_admin())
    )
  );

-- ============================================================
-- 5. Atomic RPC: create_platform_upgrade_order
-- ============================================================
CREATE OR REPLACE FUNCTION public.create_platform_upgrade_order(
  p_club_id UUID,
  p_order_type TEXT,
  p_tournament_id UUID DEFAULT NULL,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_billing public.platform_billing_settings%ROWTYPE;
  v_duration INTEGER;
  v_amount NUMERIC(12,0);
  v_prefix TEXT;
  v_order_code TEXT;
  v_order public.platform_subscription_orders%ROWTYPE;
  v_attempt INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT (public.is_club_staff(p_club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  IF p_order_type NOT IN ('club_pro_1m', 'club_pro_6m', 'club_pro_12m', 'tournament_pass') THEN
    RAISE EXCEPTION 'INVALID_ORDER_TYPE';
  END IF;

  IF p_order_type = 'tournament_pass' THEN
    IF p_tournament_id IS NULL THEN
      RAISE EXCEPTION 'TOURNAMENT_REQUIRED_FOR_PASS';
    END IF;
    PERFORM 1
    FROM public.tournaments t
    WHERE t.id = p_tournament_id
      AND t.club_id = p_club_id
      AND t.deleted_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'TOURNAMENT_NOT_IN_CLUB';
    END IF;
  END IF;

  SELECT * INTO v_billing
  FROM public.platform_billing_settings
  WHERE id = 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BILLING_SETTINGS_MISSING';
  END IF;

  CASE p_order_type
    WHEN 'club_pro_1m' THEN
      v_duration := 30;
      v_amount := v_billing.pro_monthly_price;
      v_prefix := 'PGPRO';
    WHEN 'club_pro_6m' THEN
      v_duration := 180;
      v_amount := v_billing.pro_semiannual_price;
      v_prefix := 'PGPRO';
    WHEN 'club_pro_12m' THEN
      v_duration := 365;
      v_amount := v_billing.pro_annual_price;
      v_prefix := 'PGPRO';
    WHEN 'tournament_pass' THEN
      v_duration := 30;
      v_amount := v_billing.tournament_pass_price;
      v_prefix := 'PGPASS';
  END CASE;

  IF COALESCE(v_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'INVALID_PLAN_PRICE';
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_order_code := v_prefix || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5));
    BEGIN
      INSERT INTO public.platform_subscription_orders (
        order_code,
        order_type,
        club_id,
        tournament_id,
        duration_days,
        amount_vnd,
        status,
        requested_by,
        requester_note
      )
      VALUES (
        v_order_code,
        p_order_type,
        p_club_id,
        CASE WHEN p_order_type = 'tournament_pass' THEN p_tournament_id ELSE NULL END,
        v_duration,
        v_amount,
        'pending_payment',
        v_uid,
        NULLIF(trim(COALESCE(p_note, '')), '')
      )
      RETURNING * INTO v_order;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 8 THEN
        RAISE EXCEPTION 'ORDER_CODE_COLLISION';
      END IF;
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'order', to_jsonb(v_order),
    'billing_settings', jsonb_build_object(
      'bank_code', v_billing.bank_code,
      'bank_name', v_billing.bank_name,
      'account_number', v_billing.account_number,
      'account_holder', v_billing.account_holder,
      'support_zalo_url', v_billing.support_zalo_url,
      'support_note', v_billing.support_note
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_platform_upgrade_order(UUID, TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_platform_upgrade_order(UUID, TEXT, UUID, TEXT) TO authenticated;

-- ============================================================
-- 6. Atomic RPC: submit_platform_order_proof
-- ============================================================
CREATE OR REPLACE FUNCTION public.submit_platform_order_proof(
  p_order_id UUID,
  p_payment_proof_path TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_order public.platform_subscription_orders%ROWTYPE;
  v_club_name TEXT;
  v_clean_path TEXT := trim(COALESCE(p_payment_proof_path, ''));
  v_expected_prefix TEXT := 'platform-billing/' || p_order_id::text || '/';
  v_admin_uid UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_order
  FROM public.platform_subscription_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF NOT (public.is_club_staff(v_order.club_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  IF v_order.status NOT IN ('pending_payment', 'rejected') THEN
    RAISE EXCEPTION 'ORDER_INVALID_STATUS';
  END IF;

  IF v_clean_path = '' OR left(v_clean_path, length(v_expected_prefix)) <> v_expected_prefix OR position('..' in v_clean_path) > 0 THEN
    RAISE EXCEPTION 'INVALID_PROOF_PATH';
  END IF;

  UPDATE public.platform_subscription_orders
  SET
    payment_proof_path = v_clean_path,
    requester_note = COALESCE(NULLIF(trim(COALESCE(p_note, '')), ''), requester_note),
    status = 'pending_review',
    updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  SELECT name INTO v_club_name FROM public.clubs WHERE id = v_order.club_id;

  FOR v_admin_uid IN
    SELECT p.id
    FROM public.profiles p
    WHERE p.is_platform_admin = true
      AND p.id <> v_uid
  LOOP
    INSERT INTO public.user_notifications (
      recipient_user_id,
      actor_user_id,
      club_id,
      type,
      category,
      entity_type,
      entity_id,
      title,
      body,
      target_url,
      metadata
    )
    VALUES (
      v_admin_uid,
      v_uid,
      v_order.club_id,
      'system',
      'club',
      'platform_subscription_order',
      v_order.id,
      '💎 Đơn nâng cấp CLB mới chờ duyệt',
      format('%s • %s • %sđ (%s)', COALESCE(v_club_name, 'CLB'), v_order.order_type, trim(to_char(v_order.amount_vnd, '999,999,999')), v_order.order_code),
      '/admin?tab=entitlements',
      jsonb_build_object('order_id', v_order.id, 'order_code', v_order.order_code, 'club_id', v_order.club_id)
    );
  END LOOP;

  RETURN to_jsonb(v_order);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_platform_order_proof(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_platform_order_proof(UUID, TEXT, TEXT) TO authenticated;

-- ============================================================
-- 7. Atomic RPC: admin_review_platform_upgrade_order
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_review_platform_upgrade_order(
  p_order_id UUID,
  p_decision TEXT,
  p_review_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_order public.platform_subscription_orders%ROWTYPE;
  v_club_name TEXT;
  v_new_expires_at TIMESTAMPTZ;
  v_note TEXT := NULLIF(trim(COALESCE(p_review_note, '')), '');
  v_recipient UUID;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'INVALID_DECISION';
  END IF;

  IF p_decision = 'reject' AND (v_note IS NULL OR length(v_note) < 3) THEN
    RAISE EXCEPTION 'REJECT_REASON_REQUIRED';
  END IF;

  SELECT * INTO v_order
  FROM public.platform_subscription_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status NOT IN ('pending_payment', 'pending_review') THEN
    RAISE EXCEPTION 'ORDER_ALREADY_REVIEWED';
  END IF;

  SELECT name INTO v_club_name FROM public.clubs WHERE id = v_order.club_id;

  IF p_decision = 'approve' THEN
    IF v_order.order_type IN ('club_pro_1m', 'club_pro_6m', 'club_pro_12m') THEN
      INSERT INTO public.club_entitlements (
        club_id,
        plan_code,
        status,
        starts_at,
        expires_at,
        expiry_notified_7d_at,
        expiry_notified_3d_at,
        admin_note,
        updated_by,
        updated_at
      )
      VALUES (
        v_order.club_id,
        'pro',
        'active',
        now(),
        now() + make_interval(days => v_order.duration_days),
        NULL,
        NULL,
        COALESCE(v_note, 'Tự nâng cấp qua VietQR ' || v_order.order_code),
        v_uid,
        now()
      )
      ON CONFLICT (club_id) DO UPDATE SET
        plan_code = 'pro',
        status = 'active',
        expires_at = GREATEST(COALESCE(public.club_entitlements.expires_at, now()), now())
                     + make_interval(days => v_order.duration_days),
        expiry_notified_7d_at = NULL,
        expiry_notified_3d_at = NULL,
        admin_note = COALESCE(v_note, 'Gia hạn qua VietQR ' || v_order.order_code),
        updated_by = v_uid,
        updated_at = now()
      RETURNING expires_at INTO v_new_expires_at;
    ELSIF v_order.order_type = 'tournament_pass' THEN
      IF v_order.tournament_id IS NULL THEN
        RAISE EXCEPTION 'TOURNAMENT_REQUIRED_FOR_PASS';
      END IF;
      INSERT INTO public.tournament_passes (
        tournament_id,
        club_id,
        is_active,
        activated_by,
        order_id
      )
      VALUES (
        v_order.tournament_id,
        v_order.club_id,
        true,
        v_uid,
        v_order.id
      )
      ON CONFLICT (tournament_id) DO UPDATE SET
        is_active = true,
        club_id = EXCLUDED.club_id,
        activated_by = EXCLUDED.activated_by,
        order_id = EXCLUDED.order_id;
    END IF;

    UPDATE public.platform_subscription_orders
    SET
      status = 'approved',
      reviewed_by = v_uid,
      reviewed_at = now(),
      review_note = v_note,
      updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    FOR v_recipient IN
      SELECT DISTINCT uid FROM (
        SELECT v_order.requested_by AS uid
        UNION
        SELECT cm.user_id AS uid
        FROM public.club_members cm
        WHERE cm.club_id = v_order.club_id
          AND cm.status = 'active'
          AND cm.role = 'owner'
      ) r
      WHERE uid IS NOT NULL
    LOOP
      INSERT INTO public.user_notifications (
        recipient_user_id,
        actor_user_id,
        club_id,
        type,
        category,
        entity_type,
        entity_id,
        title,
        body,
        target_url,
        metadata
      )
      VALUES (
        v_recipient,
        v_uid,
        v_order.club_id,
        'system',
        'club',
        'platform_subscription_order',
        v_order.id,
        CASE
          WHEN v_order.order_type = 'tournament_pass' THEN '🎟️ Đã kích hoạt Vé Mở Lẻ Giải!'
          ELSE format('💎 CLB %s đã kích hoạt gói Pro!', COALESCE(v_club_name, ''))
        END,
        CASE
          WHEN v_order.order_type = 'tournament_pass' THEN format('Đơn %s đã được duyệt. Giải đấu của bạn đã mở toàn bộ tính năng Pro.', v_order.order_code)
          ELSE format('CLB %s đã được kích hoạt gói Pro đến ngày %s.', COALESCE(v_club_name, ''), to_char(v_new_expires_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY'))
        END,
        '/clubs/' || v_order.club_id::text || '/settings#club-plan-card',
        jsonb_build_object('order_id', v_order.id, 'order_code', v_order.order_code, 'expires_at', v_new_expires_at)
      );
    END LOOP;
  ELSE
    UPDATE public.platform_subscription_orders
    SET
      status = 'rejected',
      reviewed_by = v_uid,
      reviewed_at = now(),
      review_note = v_note,
      updated_at = now()
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    INSERT INTO public.user_notifications (
      recipient_user_id,
      actor_user_id,
      club_id,
      type,
      category,
      entity_type,
      entity_id,
      title,
      body,
      target_url,
      metadata
    )
    VALUES (
      v_order.requested_by,
      v_uid,
      v_order.club_id,
      'system',
      'club',
      'platform_subscription_order',
      v_order.id,
      '⚠️ Đơn nâng cấp CLB chưa được duyệt',
      format('Đơn %s bị từ chối: %s', v_order.order_code, v_note),
      '/clubs/' || v_order.club_id::text || '/settings?upgrade=1#club-plan-card',
      jsonb_build_object('order_id', v_order.id, 'order_code', v_order.order_code, 'review_note', v_note)
    );
  END IF;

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
    v_order.club_id,
    v_order.tournament_id,
    v_uid,
    CASE WHEN p_decision = 'approve' THEN 'approve_platform_upgrade_order' ELSE 'reject_platform_upgrade_order' END,
    'platform_subscription_order',
    v_order.id,
    jsonb_build_object(
      'order_code', v_order.order_code,
      'order_type', v_order.order_type,
      'amount_vnd', v_order.amount_vnd,
      'duration_days', v_order.duration_days,
      'new_expires_at', v_new_expires_at,
      'review_note', v_note
    )
  );

  RETURN jsonb_build_object(
    'order', to_jsonb(v_order),
    'new_expires_at', v_new_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_review_platform_upgrade_order(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_platform_upgrade_order(UUID, TEXT, TEXT) TO authenticated;

-- ============================================================
-- 8. Admin RPCs for billing settings & order queue
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_update_platform_billing_settings(
  p_bank_code TEXT,
  p_bank_name TEXT,
  p_account_number TEXT,
  p_account_holder TEXT,
  p_pro_monthly_price NUMERIC,
  p_pro_semiannual_price NUMERIC,
  p_pro_annual_price NUMERIC,
  p_tournament_pass_price NUMERIC,
  p_support_zalo_url TEXT DEFAULT NULL,
  p_support_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_row public.platform_billing_settings%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  INSERT INTO public.platform_billing_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

  UPDATE public.platform_billing_settings
  SET
    bank_code = trim(COALESCE(p_bank_code, '')),
    bank_name = trim(COALESCE(p_bank_name, '')),
    account_number = regexp_replace(COALESCE(p_account_number, ''), '[^0-9A-Za-z]', '', 'g'),
    account_holder = upper(trim(COALESCE(p_account_holder, ''))),
    pro_monthly_price = GREATEST(0, COALESCE(p_pro_monthly_price, 0)),
    pro_semiannual_price = GREATEST(0, COALESCE(p_pro_semiannual_price, 0)),
    pro_annual_price = GREATEST(0, COALESCE(p_pro_annual_price, 0)),
    tournament_pass_price = GREATEST(0, COALESCE(p_tournament_pass_price, 0)),
    support_zalo_url = NULLIF(trim(COALESCE(p_support_zalo_url, '')), ''),
    support_note = NULLIF(trim(COALESCE(p_support_note, '')), ''),
    updated_by = v_uid,
    updated_at = now()
  WHERE id = 1
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, details)
  VALUES (
    v_uid,
    'update_platform_billing_settings',
    'platform_billing_settings',
    jsonb_build_object(
      'bank_code', v_row.bank_code,
      'account_number_last4', right(v_row.account_number, 4),
      'pro_monthly_price', v_row.pro_monthly_price,
      'pro_semiannual_price', v_row.pro_semiannual_price,
      'pro_annual_price', v_row.pro_annual_price,
      'tournament_pass_price', v_row.tournament_pass_price
    )
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_platform_billing_settings(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_platform_billing_settings(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_platform_subscription_orders(
  p_status TEXT DEFAULT 'all',
  p_limit INTEGER DEFAULT 50
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_items JSONB := '[]'::jsonb;
  v_pending_count INTEGER := 0;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT COUNT(*)::INT
  INTO v_pending_count
  FROM public.platform_subscription_orders
  WHERE status = 'pending_review';

  SELECT COALESCE(jsonb_agg(row_json ORDER BY created_at DESC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      o.created_at,
      jsonb_build_object(
        'id', o.id,
        'order_code', o.order_code,
        'order_type', o.order_type,
        'club_id', o.club_id,
        'club_name', c.name,
        'club_slug', c.slug,
        'club_logo_url', c.logo_url,
        'tournament_id', o.tournament_id,
        'tournament_name', t.name,
        'duration_days', o.duration_days,
        'amount_vnd', o.amount_vnd,
        'status', o.status,
        'payment_proof_path', o.payment_proof_path,
        'requested_by', o.requested_by,
        'requester_name', COALESCE(NULLIF(trim(p.display_name), ''), NULLIF(trim(p.name), ''), 'Chủ CLB'),
        'requester_note', o.requester_note,
        'reviewed_by', o.reviewed_by,
        'reviewed_at', o.reviewed_at,
        'review_note', o.review_note,
        'created_at', o.created_at
      ) AS row_json
    FROM public.platform_subscription_orders o
    JOIN public.clubs c ON c.id = o.club_id
    LEFT JOIN public.tournaments t ON t.id = o.tournament_id
    LEFT JOIN public.profiles p ON p.id = o.requested_by
    WHERE p_status = 'all' OR p_status IS NULL OR o.status = p_status
    ORDER BY o.created_at DESC
    LIMIT LEAST(100, GREATEST(1, COALESCE(p_limit, 50)))
  ) sub;

  RETURN jsonb_build_object(
    'pending_review_count', v_pending_count,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_platform_subscription_orders(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_platform_subscription_orders(TEXT, INTEGER) TO authenticated;

NOTIFY pgrst, 'reload schema';
