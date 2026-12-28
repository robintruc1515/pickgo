-- ============================================================================
-- Migration 213: Venue-Host Anti-Loss Wave 3
-- R2-Backed Photo Open/Close Shift Checklists & Manager Verification
-- 100% Additive-Only • ZERO Supabase createSignedUrl
-- ============================================================================

-- 1. Checklist templates per venue_host club
CREATE TABLE IF NOT EXISTS public.venue_shift_checklist_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (stage IN ('open', 'close')),
  title TEXT NOT NULL,
  description TEXT,
  require_photo BOOLEAN NOT NULL DEFAULT false,
  is_required BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_venue_shift_checklist_templates_lookup
  ON public.venue_shift_checklist_templates (club_id, stage, is_active, sort_order);

ALTER TABLE public.venue_shift_checklist_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.venue_shift_checklist_templates FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.venue_shift_checklist_templates FROM authenticated;
GRANT SELECT ON TABLE public.venue_shift_checklist_templates TO authenticated;

DROP POLICY IF EXISTS "shift_checklist_templates_select_staff" ON public.venue_shift_checklist_templates;
CREATE POLICY "shift_checklist_templates_select_staff"
  ON public.venue_shift_checklist_templates FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR public._is_club_owner_or_admin(club_id, (SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.venue_staff vs
      WHERE vs.club_id = public.venue_shift_checklist_templates.club_id
        AND vs.user_id = (SELECT auth.uid())
        AND vs.status = 'active'
    )
  );

-- 2. Shift checklist completion logs (photo_path stored as r2:club-media/<club_id>/shift-checks/...)
CREATE TABLE IF NOT EXISTS public.venue_shift_checklist_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  shift_id UUID NOT NULL REFERENCES public.venue_staff_shifts(id) ON DELETE CASCADE,
  template_id UUID REFERENCES public.venue_shift_checklist_templates(id) ON DELETE SET NULL,
  stage TEXT NOT NULL CHECK (stage IN ('open', 'close')),
  item_title_snapshot TEXT NOT NULL,
  is_checked BOOLEAN NOT NULL DEFAULT false,
  photo_path TEXT,
  note TEXT,
  completed_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shift_id, template_id, stage)
);

CREATE INDEX IF NOT EXISTS idx_venue_shift_checklist_logs_shift
  ON public.venue_shift_checklist_logs (club_id, shift_id, stage);

ALTER TABLE public.venue_shift_checklist_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.venue_shift_checklist_logs FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.venue_shift_checklist_logs FROM authenticated;
GRANT SELECT ON TABLE public.venue_shift_checklist_logs TO authenticated;

DROP POLICY IF EXISTS "shift_checklist_logs_select_staff" ON public.venue_shift_checklist_logs;
CREATE POLICY "shift_checklist_logs_select_staff"
  ON public.venue_shift_checklist_logs FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR public._is_club_owner_or_admin(club_id, (SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.venue_staff vs
      WHERE vs.club_id = public.venue_shift_checklist_logs.club_id
        AND vs.user_id = (SELECT auth.uid())
        AND vs.status = 'active'
    )
  );

-- 3. RPC: seed_default_venue_shift_checklists (idempotent 4 open + 4 close defaults)
CREATE OR REPLACE FUNCTION public.seed_default_venue_shift_checklists(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_existing INT := 0;
  v_is_staff BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  v_is_staff := public.is_platform_admin()
    OR public._is_club_owner_or_admin(p_club_id, v_uid)
    OR EXISTS (SELECT 1 FROM public.venue_staff vs WHERE vs.club_id = p_club_id AND vs.user_id = v_uid AND vs.status = 'active');
  IF NOT v_is_staff THEN RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY'; END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);

  SELECT COUNT(*)::int INTO v_existing FROM public.venue_shift_checklist_templates WHERE club_id = p_club_id;
  IF v_existing > 0 THEN
    RETURN jsonb_build_object('ok', true, 'seeded', false, 'existing_count', v_existing);
  END IF;

  INSERT INTO public.venue_shift_checklist_templates (club_id, stage, title, description, require_photo, is_required, sort_order, is_active) VALUES
    (p_club_id, 'open', 'Mở cửa sân & kiểm tra mặt sân khô ráo, lưới chuẩn', 'Đảm bảo sân sạch, không trơn trượt và độ cao lưới đạt chuẩn.', false, true, 1, true),
    (p_club_id, 'open', 'Kiểm tra tủ nước & đá bi đầu ca', 'Kiểm tra đủ nước lạnh, đá bi và báo quản lý nếu sắp hết hàng.', false, true, 2, true),
    (p_club_id, 'open', 'Kiểm tra kho vợt thuê & bóng tập', 'Đếm đủ vợt thuê sẵn sàng trên giá và giỏ bóng tập.', false, true, 3, true),
    (p_club_id, 'open', 'Chuẩn bị tiền lẻ đầu ca & thiết bị quầy', 'Kiểm tra két tiền lẻ, máy tính bảng/điện thoại quầy và bảng QR.', false, true, 4, true),
    (p_club_id, 'close', 'Đã tắt toàn bộ giàn đèn LED sân', 'Chụp ảnh toàn cảnh sân sau khi tắt hết công tắc đèn LED.', true, true, 1, true),
    (p_club_id, 'close', 'Đã khóa cổng chính & tủ quầy/kho vợt', 'Chụp ảnh ổ khóa cổng chính và tủ đồ/quầy nước đã khóa kín.', true, true, 2, true),
    (p_club_id, 'close', 'Thu gom bóng & dọn rác quanh sân', 'Thu hồi bóng lạc, đổ rác và kiểm tra ghế chờ gọn gàng.', false, true, 3, true),
    (p_club_id, 'close', 'Kiểm két tiền mặt & kiểm tủ nước cuối ca', 'Hoàn tất kiểm đếm trước khi gửi bàn giao ca cho quản lý.', false, true, 4, true);

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (p_club_id, v_uid, 'venue_shift_checklists_seeded', 'club', p_club_id, jsonb_build_object('seeded_count', 8));

  RETURN jsonb_build_object('ok', true, 'seeded', true, 'created_count', 8);
END;
$function$;

REVOKE ALL ON FUNCTION public.seed_default_venue_shift_checklists(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seed_default_venue_shift_checklists(uuid) TO authenticated;

-- 4. RPC: upsert_venue_shift_checklist_template
CREATE OR REPLACE FUNCTION public.upsert_venue_shift_checklist_template(
  p_club_id uuid,
  p_template_id uuid DEFAULT NULL::uuid,
  p_stage text DEFAULT 'close'::text,
  p_title text DEFAULT NULL::text,
  p_description text DEFAULT NULL::text,
  p_require_photo boolean DEFAULT false,
  p_is_required boolean DEFAULT true,
  p_sort_order integer DEFAULT 1,
  p_is_active boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_stage TEXT := lower(btrim(COALESCE(p_stage, 'close')));
  v_row public.venue_shift_checklist_templates%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT public._is_venue_host_club(p_club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  IF NOT (public.is_platform_admin() OR public._is_club_owner_or_admin(p_club_id, v_uid) OR public.has_venue_permission(p_club_id, 'manage_staff')) THEN
    RAISE EXCEPTION 'FORBIDDEN_MANAGE_STAFF';
  END IF;
  PERFORM public._assert_club_venue_feature(p_club_id);
  IF v_stage NOT IN ('open', 'close') THEN RAISE EXCEPTION 'INVALID_CHECKLIST_STAGE'; END IF;

  IF p_template_id IS NOT NULL THEN
    SELECT * INTO v_row FROM public.venue_shift_checklist_templates WHERE id = p_template_id AND club_id = p_club_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEMPLATE_NOT_FOUND'; END IF;
    UPDATE public.venue_shift_checklist_templates SET
      stage = COALESCE(NULLIF(v_stage, ''), stage),
      title = COALESCE(NULLIF(left(btrim(COALESCE(p_title, '')), 160), ''), title),
      description = CASE WHEN p_description IS NOT NULL THEN NULLIF(left(btrim(p_description), 300), '') ELSE description END,
      require_photo = COALESCE(p_require_photo, require_photo),
      is_required = COALESCE(p_is_required, is_required),
      sort_order = COALESCE(p_sort_order, sort_order),
      is_active = COALESCE(p_is_active, is_active)
    WHERE id = p_template_id RETURNING * INTO v_row;
  ELSE
    IF NULLIF(btrim(COALESCE(p_title, '')), '') IS NULL THEN RAISE EXCEPTION 'TEMPLATE_TITLE_REQUIRED'; END IF;
    INSERT INTO public.venue_shift_checklist_templates (club_id, stage, title, description, require_photo, is_required, sort_order, is_active)
    VALUES (p_club_id, v_stage, left(btrim(p_title), 160), NULLIF(left(btrim(COALESCE(p_description, '')), 300), ''), COALESCE(p_require_photo, false), COALESCE(p_is_required, true), COALESCE(p_sort_order, 1), COALESCE(p_is_active, true))
    RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (p_club_id, v_uid, 'venue_shift_checklist_template_upserted', 'venue_shift_checklist_template', v_row.id,
    jsonb_build_object('stage', v_row.stage, 'title', v_row.title, 'require_photo', v_row.require_photo, 'is_required', v_row.is_required, 'is_active', v_row.is_active));

  RETURN to_jsonb(v_row);
END;
$function$;

REVOKE ALL ON FUNCTION public.upsert_venue_shift_checklist_template(uuid, uuid, text, text, text, boolean, boolean, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_venue_shift_checklist_template(uuid, uuid, text, text, text, boolean, boolean, integer, boolean) TO authenticated;

-- 5. RPC: submit_venue_shift_checklist (strict R2 path validation)
CREATE OR REPLACE FUNCTION public.submit_venue_shift_checklist(
  p_shift_id uuid,
  p_stage text,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_shift public.venue_staff_shifts%ROWTYPE;
  v_stage TEXT := lower(btrim(COALESCE(p_stage, 'close')));
  v_is_mgr BOOLEAN := false;
  v_elem JSONB;
  v_tpl_id UUID;
  v_tpl public.venue_shift_checklist_templates%ROWTYPE;
  v_checked BOOLEAN;
  v_photo TEXT;
  v_note TEXT;
  v_expected_prefix TEXT;
  v_saved INT := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF v_stage NOT IN ('open', 'close') THEN RAISE EXCEPTION 'INVALID_CHECKLIST_STAGE'; END IF;
  IF jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'INVALID_CHECKLIST_ITEMS'; END IF;

  SELECT * INTO v_shift FROM public.venue_staff_shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIFT_NOT_FOUND'; END IF;
  IF NOT public._is_venue_host_club(v_shift.club_id) THEN RAISE EXCEPTION 'CLUB_NOT_VENUE_HOST'; END IF;
  PERFORM public._assert_club_venue_feature(v_shift.club_id);

  v_is_mgr := public.is_platform_admin()
    OR public._is_club_owner_or_admin(v_shift.club_id, v_uid)
    OR public.has_venue_permission(v_shift.club_id, 'manage_staff');

  IF v_shift.user_id <> v_uid AND NOT v_is_mgr THEN RAISE EXCEPTION 'FORBIDDEN_SHIFT_ACCESS'; END IF;
  IF v_shift.user_id = v_uid AND NOT v_is_mgr AND v_shift.status <> 'open' THEN RAISE EXCEPTION 'SHIFT_ALREADY_CLOSED'; END IF;

  v_expected_prefix := 'r2:club-media/' || lower(v_shift.club_id::text) || '/shift-checks/';

  FOR v_elem IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_tpl_id := (v_elem->>'template_id')::uuid;
    v_checked := COALESCE((v_elem->>'is_checked')::boolean, false);
    v_photo := NULLIF(btrim(COALESCE(v_elem->>'photo_path', '')), '');
    v_note := NULLIF(left(btrim(COALESCE(v_elem->>'note', '')), 250), '');

    IF v_photo IS NOT NULL THEN
      IF v_photo LIKE '%..%'
        OR v_photo LIKE '%\%'
        OR lower(v_photo) NOT LIKE (v_expected_prefix || '%')
        OR v_photo !~ '^r2:club-media/[0-9a-fA-F-]+/shift-checks/[A-Za-z0-9._-]+\.(webp|jpg|jpeg|png)$'
      THEN
        RAISE EXCEPTION 'INVALID_CHECKLIST_PHOTO_PATH';
      END IF;
    END IF;

    SELECT * INTO v_tpl FROM public.venue_shift_checklist_templates
    WHERE id = v_tpl_id AND club_id = v_shift.club_id AND stage = v_stage;
    IF NOT FOUND THEN CONTINUE; END IF;

    INSERT INTO public.venue_shift_checklist_logs (
      club_id, shift_id, template_id, stage, item_title_snapshot,
      is_checked, photo_path, note, completed_by, completed_at
    ) VALUES (
      v_shift.club_id, p_shift_id, v_tpl.id, v_stage, v_tpl.title,
      v_checked, v_photo, v_note, v_uid, now()
    )
    ON CONFLICT (shift_id, template_id, stage) DO UPDATE SET
      item_title_snapshot = EXCLUDED.item_title_snapshot,
      is_checked = EXCLUDED.is_checked,
      photo_path = COALESCE(EXCLUDED.photo_path, public.venue_shift_checklist_logs.photo_path),
      note = COALESCE(EXCLUDED.note, public.venue_shift_checklist_logs.note),
      completed_by = EXCLUDED.completed_by,
      completed_at = now();

    v_saved := v_saved + 1;
  END LOOP;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (v_shift.club_id, v_uid, 'venue_shift_checklist_submitted', 'venue_staff_shift', p_shift_id,
    jsonb_build_object('stage', v_stage, 'saved_count', v_saved));

  RETURN public.get_venue_shift_checklist_state(p_shift_id, v_stage);
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_venue_shift_checklist(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_venue_shift_checklist(uuid, text, jsonb) TO authenticated;

-- 6. RPC: get_venue_shift_checklist_state (auto-seeds defaults when 0 templates & Pro active)
CREATE OR REPLACE FUNCTION public.get_venue_shift_checklist_state(
  p_shift_id uuid,
  p_stage text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_shift public.venue_staff_shifts%ROWTYPE;
  v_filter_stage TEXT := NULLIF(lower(btrim(COALESCE(p_stage, ''))), '');
  v_is_mgr BOOLEAN := false;
  v_items JSONB := '[]'::jsonb;
  v_open_done INT := 0;
  v_open_total INT := 0;
  v_close_done INT := 0;
  v_close_total INT := 0;
  v_close_missing_req INT := 0;
  v_close_photos INT := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_shift FROM public.venue_staff_shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIFT_NOT_FOUND'; END IF;
  v_is_mgr := public.is_platform_admin()
    OR public._is_club_owner_or_admin(v_shift.club_id, v_uid)
    OR public.has_venue_permission(v_shift.club_id, 'manage_staff');
  IF v_shift.user_id <> v_uid AND NOT v_is_mgr THEN RAISE EXCEPTION 'FORBIDDEN_SHIFT_ACCESS'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.venue_shift_checklist_templates WHERE club_id = v_shift.club_id)
     AND public.has_club_feature(v_shift.club_id, 'venue_court_management') THEN
    PERFORM public.seed_default_venue_shift_checklists(v_shift.club_id);
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE t.stage = 'open')::int,
    COUNT(*) FILTER (WHERE t.stage = 'open' AND COALESCE(l.is_checked, false) AND (NOT t.require_photo OR l.photo_path IS NOT NULL))::int,
    COUNT(*) FILTER (WHERE t.stage = 'close')::int,
    COUNT(*) FILTER (WHERE t.stage = 'close' AND COALESCE(l.is_checked, false) AND (NOT t.require_photo OR l.photo_path IS NOT NULL))::int,
    COUNT(*) FILTER (WHERE t.stage = 'close' AND t.is_required AND NOT (COALESCE(l.is_checked, false) AND (NOT t.require_photo OR l.photo_path IS NOT NULL)))::int,
    COUNT(*) FILTER (WHERE t.stage = 'close' AND l.photo_path IS NOT NULL)::int
  INTO v_open_total, v_open_done, v_close_total, v_close_done, v_close_missing_req, v_close_photos
  FROM public.venue_shift_checklist_templates t
  LEFT JOIN public.venue_shift_checklist_logs l
    ON l.shift_id = p_shift_id AND l.template_id = t.id AND l.stage = t.stage
  WHERE t.club_id = v_shift.club_id AND t.is_active = true;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'template_id', t.id,
    'stage', t.stage,
    'title', t.title,
    'description', t.description,
    'require_photo', t.require_photo,
    'is_required', t.is_required,
    'sort_order', t.sort_order,
    'is_checked', COALESCE(l.is_checked, false),
    'photo_path', l.photo_path,
    'note', l.note,
    'completed_at', l.completed_at
  ) ORDER BY t.stage DESC, t.sort_order ASC, t.created_at ASC), '[]'::jsonb)
  INTO v_items
  FROM public.venue_shift_checklist_templates t
  LEFT JOIN public.venue_shift_checklist_logs l
    ON l.shift_id = p_shift_id AND l.template_id = t.id AND l.stage = t.stage
  WHERE t.club_id = v_shift.club_id AND t.is_active = true
    AND (v_filter_stage IS NULL OR t.stage = v_filter_stage);

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'club_id', v_shift.club_id,
    'open_done', v_open_done,
    'open_total', v_open_total,
    'close_done', v_close_done,
    'close_total', v_close_total,
    'close_required_missing', v_close_missing_req,
    'close_photos_count', v_close_photos,
    'items', v_items
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_venue_shift_checklist_state(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_venue_shift_checklist_state(uuid, text) TO authenticated;

-- 7. Extend clock_out_venue_shift (preserve 3-arg signature; emergency close allowed with handover_note)
CREATE OR REPLACE FUNCTION public.clock_out_venue_shift(
  p_shift_id uuid,
  p_counted_cash_vnd numeric,
  p_handover_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_shift public.venue_staff_shifts%ROWTYPE;
  v_summary JSONB;
  v_cash_collected NUMERIC(12,0);
  v_transfer_collected NUMERIC(12,0);
  v_cash_in NUMERIC(12,0);
  v_cash_out NUMERIC(12,0);
  v_expected NUMERIC(12,0);
  v_counted NUMERIC(12,0) := ROUND(GREATEST(COALESCE(p_counted_cash_vnd, 0), 0))::numeric(12,0);
  v_variance NUMERIC(12,0);
  v_note TEXT := NULLIF(left(btrim(COALESCE(p_handover_note, '')), 400), '');
  v_staff_name TEXT;
  v_club_slug TEXT;
  v_manager_ids UUID[];
  v_mgr_id UUID;
  v_close_done INT := 0;
  v_close_req INT := 0;
  v_close_missing_req INT := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  SELECT * INTO v_shift FROM public.venue_staff_shifts WHERE id = p_shift_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIFT_NOT_FOUND'; END IF;
  PERFORM public._assert_club_venue_feature(v_shift.club_id);
  IF v_shift.status <> 'open' THEN RAISE EXCEPTION 'SHIFT_ALREADY_CLOSED'; END IF;
  IF v_shift.user_id <> v_uid AND NOT public.has_venue_permission(v_shift.club_id, 'manage_staff') THEN RAISE EXCEPTION 'FORBIDDEN_SHIFT_ACCESS'; END IF;

  -- Check close checklist completion (only enforced when club has active close templates)
  SELECT
    COUNT(*) FILTER (WHERE t.is_required)::int,
    COUNT(*) FILTER (WHERE t.is_required AND COALESCE(l.is_checked, false) AND (NOT t.require_photo OR l.photo_path IS NOT NULL))::int,
    COUNT(*) FILTER (WHERE t.is_required AND NOT (COALESCE(l.is_checked, false) AND (NOT t.require_photo OR l.photo_path IS NOT NULL)))::int
  INTO v_close_req, v_close_done, v_close_missing_req
  FROM public.venue_shift_checklist_templates t
  LEFT JOIN public.venue_shift_checklist_logs l
    ON l.shift_id = p_shift_id AND l.template_id = t.id AND l.stage = 'close'
  WHERE t.club_id = v_shift.club_id AND t.stage = 'close' AND t.is_active = true;

  IF v_close_missing_req > 0 AND v_note IS NULL THEN
    RAISE EXCEPTION 'CHECKLIST_CLOSE_INCOMPLETE_NOTE_REQUIRED';
  END IF;

  v_summary := public.get_venue_shift_live_summary(v_shift.id);
  v_cash_collected := COALESCE((v_summary ->> 'cash_collected_vnd')::numeric, 0);
  v_transfer_collected := COALESCE((v_summary ->> 'bank_transfer_collected_vnd')::numeric, 0);
  v_cash_in := COALESCE((v_summary ->> 'cash_in_vnd')::numeric, 0);
  v_cash_out := COALESCE((v_summary ->> 'cash_out_vnd')::numeric, 0);
  v_expected := COALESCE((v_summary ->> 'expected_cash_vnd')::numeric, v_shift.opening_cash_vnd);
  v_variance := v_counted - v_expected;

  UPDATE public.venue_staff_shifts SET
    status = 'closed', clock_out_at = now(), expected_cash_vnd = v_expected,
    counted_cash_vnd = v_counted, cash_variance_vnd = v_variance,
    cash_collected_vnd = v_cash_collected, bank_transfer_collected_vnd = v_transfer_collected,
    cash_in_vnd = v_cash_in, cash_out_vnd = v_cash_out, handover_note = v_note, updated_at = now()
  WHERE id = v_shift.id RETURNING * INTO v_shift;

  SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(name), ''), 'Nhân viên') INTO v_staff_name FROM public.profiles WHERE id = v_shift.user_id;
  SELECT slug INTO v_club_slug FROM public.clubs WHERE id = v_shift.club_id;
  SELECT COALESCE(array_agg(DISTINCT uid), ARRAY[]::uuid[]) INTO v_manager_ids FROM (
    SELECT cm.user_id AS uid FROM public.club_members cm WHERE cm.club_id = v_shift.club_id AND cm.status = 'active' AND cm.role::text IN ('owner', 'admin')
    UNION
    SELECT vs.user_id AS uid FROM public.venue_staff vs WHERE vs.club_id = v_shift.club_id AND vs.status = 'active' AND vs.staff_role = 'venue_manager'
  ) m WHERE uid <> v_uid;

  IF array_length(v_manager_ids, 1) > 0 THEN
    FOREACH v_mgr_id IN ARRAY v_manager_ids LOOP
      INSERT INTO public.user_notifications (recipient_user_id, actor_user_id, club_id, type, category, entity_type, entity_id, title, body, target_url, metadata)
      VALUES (v_mgr_id, v_uid, v_shift.club_id, 'system', 'club', 'venue_staff_shift', v_shift.id, 'Bàn giao ca chờ duyệt — ' || COALESCE(v_staff_name, 'Nhân viên'),
        'Thực đếm: ' || trim(to_char(v_counted, 'FM999,999,999')) || 'đ • ' || CASE WHEN v_variance = 0 THEN 'Khớp két 0đ' WHEN v_variance < 0 THEN 'Thiếu ' || trim(to_char(v_variance, 'FM999,999,999')) || 'đ' ELSE 'Thừa +' || trim(to_char(v_variance, 'FM999,999,999')) || 'đ' END
        || CASE WHEN v_close_missing_req > 0 THEN ' • Thiếu ' || v_close_missing_req || ' mục đóng ca' ELSE '' END,
        '/clubs/' || COALESCE(v_club_slug, v_shift.club_id::text),
        jsonb_build_object('shift_id', v_shift.id, 'cash_variance_vnd', v_variance, 'counted_cash_vnd', v_counted, 'expected_cash_vnd', v_expected, 'checklist_close_done', v_close_done, 'checklist_close_required', v_close_req));
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (v_shift.club_id, v_uid, 'venue_shift_clocked_out', 'venue_staff_shift', v_shift.id,
    jsonb_build_object('opening_cash_vnd', v_shift.opening_cash_vnd, 'cash_collected_vnd', v_cash_collected, 'bank_transfer_collected_vnd', v_transfer_collected, 'cash_in_vnd', v_cash_in, 'cash_out_vnd', v_cash_out, 'expected_cash_vnd', v_expected, 'counted_cash_vnd', v_counted, 'cash_variance_vnd', v_variance, 'handover_note', v_note, 'checklist_close_done', v_close_done, 'checklist_close_required', v_close_req, 'checklist_close_warning', (v_close_missing_req > 0)));

  RETURN to_jsonb(v_shift) || jsonb_build_object(
    'notify_manager_user_ids', COALESCE(to_jsonb(v_manager_ids), '[]'::jsonb),
    'checklist_close_done', v_close_done,
    'checklist_close_required', v_close_req,
    'checklist_close_warning', (v_close_missing_req > 0)
  );
END;
$function$;

-- 8. Extend list_club_venue_staff (preserves Wave 1 inventory_counts + adds Wave 3 checklist_summary)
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
    'active_shift', (SELECT jsonb_build_object('id', sh.id, 'clock_in_at', sh.clock_in_at, 'opening_cash_vnd', sh.opening_cash_vnd) FROM public.venue_staff_shifts sh WHERE sh.club_id = vs.club_id AND sh.user_id = vs.user_id AND sh.status = 'open' LIMIT 1)
  ) ORDER BY (vs.status = 'active') DESC, vs.created_at DESC), '[]'::jsonb)
  INTO v_staff FROM public.venue_staff vs JOIN public.profiles p ON p.id = vs.user_id WHERE vs.club_id = p_club_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', i.id, 'staff_role', i.staff_role, 'display_title', i.display_title, 'permissions_override', i.permissions_override,
    'expires_at', i.expires_at, 'max_uses', i.max_uses, 'used_count', i.used_count, 'revoked_at', i.revoked_at, 'created_at', i.created_at
  ) ORDER BY i.created_at DESC), '[]'::jsonb)
  INTO v_invites FROM public.venue_staff_invites i WHERE i.club_id = p_club_id AND i.revoked_at IS NULL AND i.expires_at > now() AND i.used_count < i.max_uses;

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
          'item_id', ic.item_id, 'item_name', ci.name, 'unit_label', ci.unit_label, 'count_stage', ic.count_stage,
          'system_qty', ic.system_qty, 'actual_qty', ic.actual_qty, 'variance_qty', ic.variance_qty,
          'adjusted', (ic.adjusted_movement_id IS NOT NULL),
          'variance_value_vnd', CASE WHEN v_can_cost THEN ic.variance_value_vnd ELSE NULL END
        ) ORDER BY (ic.variance_qty <> 0) DESC, ci.name ASC), '[]'::jsonb)
      )
      FROM public.venue_shift_inventory_counts ic JOIN public.club_canteen_items ci ON ci.id = ic.item_id
      WHERE ic.shift_id = sh.id AND ic.count_stage = 'close'
    ),
    'checklist_summary', (
      SELECT jsonb_build_object(
        'open_done', COUNT(*) FILTER (WHERE cl.stage = 'open' AND cl.is_checked)::int,
        'close_done', COUNT(*) FILTER (WHERE cl.stage = 'close' AND cl.is_checked)::int,
        'close_total', (SELECT COUNT(*)::int FROM public.venue_shift_checklist_templates ct WHERE ct.club_id = p_club_id AND ct.stage = 'close' AND ct.is_active = true),
        'close_required_missing', (
          SELECT COUNT(*)::int FROM public.venue_shift_checklist_templates ct
          LEFT JOIN public.venue_shift_checklist_logs l2 ON l2.shift_id = sh.id AND l2.template_id = ct.id AND l2.stage = 'close'
          WHERE ct.club_id = p_club_id AND ct.stage = 'close' AND ct.is_active = true AND ct.is_required
            AND NOT (COALESCE(l2.is_checked, false) AND (NOT ct.require_photo OR l2.photo_path IS NOT NULL))
        ),
        'photos_count', COUNT(*) FILTER (WHERE cl.photo_path IS NOT NULL)::int,
        'items', COALESCE(jsonb_agg(jsonb_build_object(
          'stage', cl.stage,
          'title', cl.item_title_snapshot,
          'is_checked', cl.is_checked,
          'photo_path', cl.photo_path,
          'note', cl.note
        ) ORDER BY cl.stage DESC, cl.completed_at ASC), '[]'::jsonb)
      )
      FROM public.venue_shift_checklist_logs cl
      WHERE cl.shift_id = sh.id
    )
  ) ORDER BY CASE sh.status WHEN 'closed' THEN 0 WHEN 'open' THEN 1 ELSE 2 END ASC, sh.clock_in_at DESC), '[]'::jsonb)
  INTO v_shifts FROM (SELECT * FROM public.venue_staff_shifts WHERE club_id = p_club_id ORDER BY clock_in_at DESC LIMIT 60) sh JOIN public.profiles p ON p.id = sh.user_id;

  SELECT COUNT(*)::int INTO v_pending_verify FROM public.venue_staff_shifts WHERE club_id = p_club_id AND status = 'closed';
  RETURN jsonb_build_object('staff', v_staff, 'invites', v_invites, 'shifts', v_shifts, 'pending_verify_count', v_pending_verify);
END;
$function$;

NOTIFY pgrst, 'reload schema';
