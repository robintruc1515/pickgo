-- =============================================================================
-- Migration 189: App Feedback Hub (Bug Reports, Feature Requests & Roadmap Votes)
-- 100% Additive-Only — Strict RLS, 5/hr rate-limit, audit_logs UUID, notifications
-- =============================================================================

-- 1. Main table: public.app_feedback
CREATE TABLE IF NOT EXISTS public.app_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  club_id UUID REFERENCES public.clubs(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('bug', 'feature')),
  category TEXT NOT NULL DEFAULT 'other' CHECK (
    category IN ('tournaments', 'clubs', 'feed_chat', 'profile_card', 'media_r2', 'performance', 'other')
  ),
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 4 AND 140),
  description TEXT NOT NULL CHECK (char_length(trim(description)) BETWEEN 8 AND 2000),
  screenshots JSONB NOT NULL DEFAULT '[]'::jsonb,
  device_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'new' CHECK (
    status IN ('new', 'acknowledged', 'in_progress', 'resolved', 'closed')
  ),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (
    priority IN ('low', 'normal', 'high', 'urgent')
  ),
  is_public_roadmap BOOLEAN NOT NULL DEFAULT false,
  upvote_count INTEGER NOT NULL DEFAULT 0 CHECK (upvote_count >= 0),
  admin_reply TEXT,
  admin_replied_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  admin_replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_feedback_status_created
  ON public.app_feedback (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_feedback_type_roadmap_upvotes
  ON public.app_feedback (type, is_public_roadmap, upvote_count DESC);

CREATE INDEX IF NOT EXISTS idx_app_feedback_user_created
  ON public.app_feedback (user_id, created_at DESC);

-- 2. Community upvotes table: public.app_feedback_upvotes
CREATE TABLE IF NOT EXISTS public.app_feedback_upvotes (
  feedback_id UUID NOT NULL REFERENCES public.app_feedback(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (feedback_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_app_feedback_upvotes_user
  ON public.app_feedback_upvotes (user_id, created_at DESC);

-- 3. Strict Row Level Security (RLS)
ALTER TABLE public.app_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_feedback_upvotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "app_feedback_select_policy" ON public.app_feedback;
CREATE POLICY "app_feedback_select_policy"
  ON public.app_feedback
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR public.is_platform_admin()
    OR (type = 'feature' AND is_public_roadmap = true)
  );

-- Block direct client INSERT/UPDATE/DELETE (must use RPCs; platform admin may update if needed)
DROP POLICY IF EXISTS "app_feedback_admin_update_policy" ON public.app_feedback;
CREATE POLICY "app_feedback_admin_update_policy"
  ON public.app_feedback
  FOR UPDATE
  TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "app_feedback_upvotes_select_policy" ON public.app_feedback_upvotes;
CREATE POLICY "app_feedback_upvotes_select_policy"
  ON public.app_feedback_upvotes
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR public.is_platform_admin()
    OR EXISTS (
      SELECT 1
      FROM public.app_feedback f
      WHERE f.id = app_feedback_upvotes.feedback_id
        AND f.type = 'feature'
        AND f.is_public_roadmap = true
    )
  );

-- 4. RPC 1: submit_app_feedback (Rate-limited: max 5 per user per hour)
CREATE OR REPLACE FUNCTION public.submit_app_feedback(
  p_type TEXT,
  p_category TEXT,
  p_title TEXT,
  p_description TEXT,
  p_screenshots JSONB DEFAULT '[]'::jsonb,
  p_device_context JSONB DEFAULT '{}'::jsonb,
  p_club_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_recent_count INTEGER;
  v_clean_type TEXT := lower(btrim(COALESCE(p_type, '')));
  v_clean_category TEXT := lower(btrim(COALESCE(p_category, 'other')));
  v_clean_title TEXT := btrim(COALESCE(p_title, ''));
  v_clean_desc TEXT := btrim(COALESCE(p_description, ''));
  v_screenshots JSONB := COALESCE(p_screenshots, '[]'::jsonb);
  v_device_ctx JSONB := COALESCE(p_device_context, '{}'::jsonb);
  v_row public.app_feedback%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_clean_type NOT IN ('bug', 'feature') THEN
    RAISE EXCEPTION 'INVALID_FEEDBACK_TYPE';
  END IF;

  IF v_clean_category NOT IN ('tournaments', 'clubs', 'feed_chat', 'profile_card', 'media_r2', 'performance', 'other') THEN
    v_clean_category := 'other';
  END IF;

  IF char_length(v_clean_title) < 4 OR char_length(v_clean_title) > 140 THEN
    RAISE EXCEPTION 'INVALID_TITLE_LENGTH';
  END IF;

  IF char_length(v_clean_desc) < 8 OR char_length(v_clean_desc) > 2000 THEN
    RAISE EXCEPTION 'INVALID_DESCRIPTION_LENGTH';
  END IF;

  IF jsonb_typeof(v_screenshots) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_SCREENSHOTS_FORMAT';
  END IF;

  IF jsonb_array_length(v_screenshots) > 3 THEN
    RAISE EXCEPTION 'MAX_3_SCREENSHOTS_ALLOWED';
  END IF;

  IF jsonb_typeof(v_device_ctx) <> 'object' THEN
    v_device_ctx := '{}'::jsonb;
  END IF;

  -- Anti-spam rate limit: max 5 submissions per user per rolling 60 minutes
  SELECT count(*)::integer
  INTO v_recent_count
  FROM public.app_feedback
  WHERE user_id = v_user_id
    AND created_at >= now() - interval '60 minutes';

  IF v_recent_count >= 5 THEN
    RAISE EXCEPTION 'RATE_LIMIT_EXCEEDED';
  END IF;

  INSERT INTO public.app_feedback (
    user_id,
    club_id,
    type,
    category,
    title,
    description,
    screenshots,
    device_context,
    status,
    priority,
    is_public_roadmap
  )
  VALUES (
    v_user_id,
    p_club_id,
    v_clean_type,
    v_clean_category,
    v_clean_title,
    v_clean_desc,
    v_screenshots,
    v_device_ctx,
    'new',
    'normal',
    false
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_app_feedback(TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_app_feedback(TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, UUID) TO authenticated;

-- 5. RPC 2: toggle_app_feedback_upvote (Public feature roadmap only)
CREATE OR REPLACE FUNCTION public.toggle_app_feedback_upvote(
  p_feedback_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_fb RECORD;
  v_deleted BOOLEAN := false;
  v_upvoted BOOLEAN := false;
  v_count INTEGER := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT id, type, is_public_roadmap, upvote_count
  INTO v_fb
  FROM public.app_feedback
  WHERE id = p_feedback_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FEEDBACK_NOT_FOUND';
  END IF;

  IF NOT (v_fb.type = 'feature' AND v_fb.is_public_roadmap = true) THEN
    RAISE EXCEPTION 'UPVOTE_ONLY_FOR_PUBLIC_FEATURE_ROADMAP';
  END IF;

  DELETE FROM public.app_feedback_upvotes
  WHERE feedback_id = p_feedback_id
    AND user_id = v_user_id;

  v_deleted := FOUND;

  IF v_deleted THEN
    v_upvoted := false;
  ELSE
    INSERT INTO public.app_feedback_upvotes (feedback_id, user_id)
    VALUES (p_feedback_id, v_user_id)
    ON CONFLICT (feedback_id, user_id) DO NOTHING;
    v_upvoted := true;
  END IF;

  SELECT count(*)::integer
  INTO v_count
  FROM public.app_feedback_upvotes
  WHERE feedback_id = p_feedback_id;

  UPDATE public.app_feedback
  SET upvote_count = v_count,
      updated_at = now()
  WHERE id = p_feedback_id;

  RETURN jsonb_build_object(
    'feedback_id', p_feedback_id,
    'upvoted', v_upvoted,
    'upvote_count', v_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_app_feedback_upvote(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_app_feedback_upvote(UUID) TO authenticated;

-- 6. RPC 3: admin_update_app_feedback (Super Admin only + audit_logs + user_notifications)
CREATE OR REPLACE FUNCTION public.admin_update_app_feedback(
  p_feedback_id UUID,
  p_status TEXT,
  p_priority TEXT DEFAULT NULL,
  p_admin_reply TEXT DEFAULT NULL,
  p_is_public_roadmap BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_existing public.app_feedback%ROWTYPE;
  v_updated public.app_feedback%ROWTYPE;
  v_next_status TEXT := lower(btrim(COALESCE(p_status, '')));
  v_next_priority TEXT;
  v_next_public BOOLEAN;
  v_trimmed_reply TEXT := NULLIF(btrim(COALESCE(p_admin_reply, '')), '');
  v_reply_changed BOOLEAN := false;
  v_status_changed BOOLEAN := false;
  v_status_vi TEXT;
  v_notif_title TEXT;
  v_notif_body TEXT;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.app_feedback
  WHERE id = p_feedback_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FEEDBACK_NOT_FOUND';
  END IF;

  IF v_next_status NOT IN ('new', 'acknowledged', 'in_progress', 'resolved', 'closed') THEN
    RAISE EXCEPTION 'INVALID_STATUS';
  END IF;

  v_next_priority := COALESCE(NULLIF(lower(btrim(COALESCE(p_priority, ''))), ''), v_existing.priority);
  IF v_next_priority NOT IN ('low', 'normal', 'high', 'urgent') THEN
    RAISE EXCEPTION 'INVALID_PRIORITY';
  END IF;

  IF v_existing.type = 'feature' THEN
    v_next_public := COALESCE(p_is_public_roadmap, v_existing.is_public_roadmap);
  ELSE
    -- Bug reports are strictly private and can never be published to community roadmap
    v_next_public := false;
  END IF;

  v_status_changed := (v_next_status IS DISTINCT FROM v_existing.status);
  v_reply_changed := (v_trimmed_reply IS NOT NULL AND v_trimmed_reply IS DISTINCT FROM v_existing.admin_reply);

  UPDATE public.app_feedback
  SET
    status = v_next_status,
    priority = v_next_priority,
    is_public_roadmap = v_next_public,
    admin_reply = CASE WHEN p_admin_reply IS NOT NULL THEN v_trimmed_reply ELSE admin_reply END,
    admin_replied_by = CASE WHEN v_reply_changed THEN v_actor_id ELSE admin_replied_by END,
    admin_replied_at = CASE WHEN v_reply_changed THEN now() ELSE admin_replied_at END,
    updated_at = now()
  WHERE id = p_feedback_id
  RETURNING * INTO v_updated;

  -- Audit log with strict UUID entity_id
  INSERT INTO public.audit_logs (
    club_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_existing.club_id,
    v_actor_id,
    'admin_update_app_feedback',
    'app_feedback',
    p_feedback_id,
    jsonb_build_object(
      'type', v_existing.type,
      'old_status', v_existing.status,
      'new_status', v_updated.status,
      'priority', v_updated.priority,
      'is_public_roadmap', v_updated.is_public_roadmap,
      'has_reply', (v_updated.admin_reply IS NOT NULL)
    )
  );

  -- Send in-app notification to the submitter when status changes or admin replies
  IF (v_status_changed OR v_reply_changed) AND to_regclass('public.user_notifications') IS NOT NULL THEN
    v_status_vi := CASE v_updated.status
      WHEN 'acknowledged' THEN 'Đã tiếp nhận'
      WHEN 'in_progress' THEN 'Đang xử lý'
      WHEN 'resolved' THEN 'Đã hoàn thành'
      WHEN 'closed' THEN 'Đã đóng'
      ELSE 'Mới gửi'
    END;

    v_notif_title := CASE
      WHEN v_reply_changed THEN 'Admin PickGo đã phản hồi góp ý của bạn'
      ELSE 'Cập nhật góp ý: ' || v_status_vi
    END;

    v_notif_body := COALESCE(
      v_updated.admin_reply,
      'Phiếu "' || left(v_updated.title, 80) || '" đã chuyển sang trạng thái: ' || v_status_vi || '.'
    );

    INSERT INTO public.user_notifications (
      recipient_user_id,
      actor_user_id,
      club_id,
      type,
      category,
      entity_type,
      entity_id,
      group_key,
      title,
      body,
      target_url,
      metadata
    )
    VALUES (
      v_existing.user_id,
      v_actor_id,
      v_existing.club_id,
      'system',
      'social',
      'app_feedback',
      p_feedback_id,
      'app_feedback:' || p_feedback_id::text,
      v_notif_title,
      left(v_notif_body, 280),
      '/feedback?tab=mine',
      jsonb_build_object(
        'feedback_id', p_feedback_id,
        'status', v_updated.status,
        'type', v_updated.type
      )
    );
  END IF;

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_app_feedback(UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_app_feedback(UUID, TEXT, TEXT, TEXT, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';
