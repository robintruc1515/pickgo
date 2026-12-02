-- Migration 075: Notification Deletion (single / all read / bulk) + Auto-Notify Club Members on Internal Tournament Open
-- 100% additive migration (no db reset, no edits to prior migrations).

-- ---------------------------------------------------------------------------
-- 1. RLS DELETE policy on public.user_notifications
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS user_notifications_delete_own ON public.user_notifications;
CREATE POLICY user_notifications_delete_own
  ON public.user_notifications
  FOR DELETE
  TO authenticated
  USING (recipient_user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 2. RPCs for deleting notifications (single, all read, bulk up to 200)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_notification(p_notification_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_notification_id IS NULL THEN
    RETURN false;
  END IF;

  DELETE FROM public.user_notifications
  WHERE id = p_notification_id
    AND recipient_user_id = auth.uid();

  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_read_notifications()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN 0;
  END IF;

  DELETE FROM public.user_notifications
  WHERE recipient_user_id = auth.uid()
    AND is_read = true;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_notifications_bulk(p_notification_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL
     OR p_notification_ids IS NULL
     OR COALESCE(array_length(p_notification_ids, 1), 0) = 0 THEN
    RETURN 0;
  END IF;

  IF array_length(p_notification_ids, 1) > 200 THEN
    RAISE EXCEPTION 'Maximum 200 notifications can be deleted per batch';
  END IF;

  DELETE FROM public.user_notifications
  WHERE id = ANY(p_notification_ids)
    AND recipient_user_id = auth.uid();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_notification(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_read_notifications() TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_notifications_bulk(UUID[]) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Trigger: Auto-notify active club members when an internal tournament opens
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_club_members_on_tournament_open()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_should_notify BOOLEAN := false;
  v_club_name TEXT := 'CLB';
  v_group_key TEXT;
  v_title TEXT;
  v_body TEXT;
  v_target_url TEXT;
  v_member RECORD;
BEGIN
  IF NEW.club_id IS NULL OR NULLIF(to_jsonb(NEW)->>'deleted_at', '') IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text NOT IN ('draft', 'cancelled', 'archived', 'completed') THEN
      v_should_notify := true;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status::text = 'draft'
       AND NEW.status::text IN ('registration', 'registration_open', 'draw_pending', 'scheduled', 'in_progress') THEN
      v_should_notify := true;
    END IF;
  END IF;

  IF NOT v_should_notify THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(TRIM(name), ''), 'CLB')
  INTO v_club_name
  FROM public.clubs
  WHERE id = NEW.club_id;

  v_group_key := 'club_tournament_open:' || NEW.id::text;
  v_title := format('🏆 %s vừa mở giải mới: %s', v_club_name, NEW.name);
  v_body := CASE
    WHEN NULLIF(TRIM(COALESCE(NEW.location, '')), '') IS NOT NULL
      THEN format('Địa điểm: %s • Chạm để xem chi tiết & đăng ký', TRIM(NEW.location))
    ELSE 'Giải đấu nội bộ CLB đã mở — chạm để xem chi tiết & đăng ký'
  END;
  v_target_url := '/tournaments/' || NEW.id::text;

  FOR v_member IN
    SELECT DISTINCT user_id
    FROM public.club_members
    WHERE club_id = NEW.club_id
      AND status = 'active'
      AND user_id IS NOT NULL
      AND user_id IS DISTINCT FROM NEW.created_by
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.user_notifications
      WHERE recipient_user_id = v_member.user_id
        AND group_key = v_group_key
    ) THEN
      PERFORM public.upsert_grouped_notification(
        v_member.user_id,
        NEW.created_by,
        NEW.club_id,
        'tournament_invite',
        'tournament',
        'tournament',
        NEW.id,
        v_group_key,
        v_title,
        v_body,
        v_target_url,
        jsonb_build_object(
          'tournament_id', NEW.id,
          'tournament_name', NEW.name,
          'tournament_status', NEW.status::text,
          'club_name', v_club_name
        )
      );
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_club_members_on_tournament_open ON public.tournaments;
CREATE TRIGGER trg_notify_club_members_on_tournament_open
  AFTER INSERT OR UPDATE OF status ON public.tournaments
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_club_members_on_tournament_open();

NOTIFY pgrst, 'reload schema';
