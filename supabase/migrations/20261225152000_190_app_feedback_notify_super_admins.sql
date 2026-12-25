-- =============================================================================
-- Migration 190: Notify all Super Admins via Realtime user_notifications
-- immediately when a user submits a new bug report or feature request.
-- 100% Additive-Only — Updates public.submit_app_feedback(...) in place.
-- =============================================================================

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
  v_sender_name TEXT;
  v_category_vi TEXT;
  v_notif_title TEXT;
  v_notif_body TEXT;
  v_target_url TEXT;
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

  -- Notify all active Super Admins immediately via Realtime user_notifications
  IF to_regclass('public.user_notifications') IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(full_name), ''), 'Thành viên PickGo')
    INTO v_sender_name
    FROM public.profiles
    WHERE id = v_user_id;

    v_sender_name := COALESCE(v_sender_name, 'Thành viên PickGo');

    v_category_vi := CASE v_clean_category
      WHEN 'tournaments' THEN 'Giải đấu'
      WHEN 'clubs' THEN 'CLB'
      WHEN 'feed_chat' THEN 'Tường nhà & Chat'
      WHEN 'profile_card' THEN 'Hồ sơ & Thẻ VĐV'
      WHEN 'media_r2' THEN 'Ảnh & Video'
      WHEN 'performance' THEN 'Tốc độ / Mạng'
      ELSE 'Khác'
    END;

    v_notif_title := CASE
      WHEN v_clean_type = 'bug' THEN '🐛 Báo lỗi mới: ' || left(v_clean_title, 80)
      ELSE '💡 Góp ý tính năng mới: ' || left(v_clean_title, 80)
    END;

    v_notif_body := v_sender_name || ' vừa gửi từ mục ' || v_category_vi;
    v_target_url := '/admin?tab=feedback&id=' || v_row.id::text;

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
    SELECT
      p.id,
      v_user_id,
      p_club_id,
      'system',
      'social',
      'app_feedback',
      v_row.id,
      'admin_feedback_new:' || v_row.id::text,
      v_notif_title,
      v_notif_body,
      v_target_url,
      jsonb_build_object(
        'feedback_id', v_row.id,
        'feedback_type', v_clean_type,
        'category', v_clean_category,
        'action_url', v_target_url
      )
    FROM public.profiles p
    WHERE p.is_platform_admin = true
      AND COALESCE(p.is_suspended, false) = false
      AND p.id <> v_user_id;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_app_feedback(TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_app_feedback(TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
