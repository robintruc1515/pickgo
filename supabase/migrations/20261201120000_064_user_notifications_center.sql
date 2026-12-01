-- Migration 064: Facebook-style Unified Notification Center (user_notifications + triggers + RPCs)
-- 100% additive migration (no db reset, no edits to prior migrations).

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_count INTEGER NOT NULL DEFAULT 1,
  club_id UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (
    type IN (
      'post_reaction',
      'post_comment',
      'comment_reply',
      'photo_tag',
      'mention',
      'tournament_invite',
      'court_call',
      'honor_unlocked',
      'club_join_request',
      'ghost_claim_request',
      'club_announcement',
      'system'
    )
  ),
  category TEXT NOT NULL DEFAULT 'social' CHECK (
    category IN ('social', 'tournament', 'club', 'honor')
  ),
  entity_type TEXT,
  entity_id UUID,
  group_key TEXT,
  title TEXT NOT NULL,
  body TEXT,
  target_url TEXT NOT NULL DEFAULT '/feed',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient_recent
  ON public.user_notifications (recipient_user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient_unread
  ON public.user_notifications (recipient_user_id)
  WHERE is_read = false;

CREATE INDEX IF NOT EXISTS idx_user_notifications_group
  ON public.user_notifications (recipient_user_id, group_key)
  WHERE group_key IS NOT NULL;

ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_notifications_select_own ON public.user_notifications;
CREATE POLICY user_notifications_select_own
  ON public.user_notifications
  FOR SELECT
  TO authenticated
  USING (recipient_user_id = auth.uid());

DROP POLICY IF EXISTS user_notifications_update_own ON public.user_notifications;
CREATE POLICY user_notifications_update_own
  ON public.user_notifications
  FOR UPDATE
  TO authenticated
  USING (recipient_user_id = auth.uid())
  WITH CHECK (recipient_user_id = auth.uid());

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'user_notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_notifications;
  END IF;
END $$;

-- Helper: upsert grouped notification within 24h window (no self-notify, zero PII)
CREATE OR REPLACE FUNCTION public.upsert_grouped_notification(
  p_recipient_user_id UUID,
  p_actor_user_id UUID,
  p_club_id UUID,
  p_type TEXT,
  p_category TEXT,
  p_entity_type TEXT,
  p_entity_id UUID,
  p_group_key TEXT,
  p_title TEXT,
  p_body TEXT,
  p_target_url TEXT,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_existing RECORD;
  v_actor_name TEXT := 'Thành viên';
  v_actor_avatar TEXT := NULL;
  v_actor_ids JSONB := '[]'::jsonb;
  v_new_count INTEGER := 1;
  v_merged_meta JSONB;
  v_final_title TEXT := p_title;
  v_group_action TEXT;
  v_new_id UUID;
BEGIN
  IF p_recipient_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF p_actor_user_id IS NOT NULL AND p_recipient_user_id = p_actor_user_id THEN
    RETURN NULL;
  END IF;

  IF p_actor_user_id IS NOT NULL THEN
    SELECT
      COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), 'Thành viên'),
      avatar_url
    INTO v_actor_name, v_actor_avatar
    FROM public.profiles
    WHERE id = p_actor_user_id;
  END IF;

  v_group_action := NULLIF(TRIM(COALESCE(p_metadata->>'group_action', '')), '');

  IF p_group_key IS NOT NULL AND p_group_key <> '' THEN
    SELECT id, actor_count, metadata
    INTO v_existing
    FROM public.user_notifications
    WHERE recipient_user_id = p_recipient_user_id
      AND group_key = p_group_key
      AND updated_at >= now() - interval '24 hours'
    ORDER BY updated_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      v_actor_ids := COALESCE(v_existing.metadata->'actor_ids', '[]'::jsonb);
      IF p_actor_user_id IS NOT NULL AND NOT (v_actor_ids @> to_jsonb(p_actor_user_id::text)) THEN
        v_actor_ids := v_actor_ids || to_jsonb(p_actor_user_id::text);
        v_new_count := GREATEST(v_existing.actor_count + 1, jsonb_array_length(v_actor_ids));
      ELSE
        v_new_count := GREATEST(v_existing.actor_count, jsonb_array_length(v_actor_ids), 1);
      END IF;

      IF v_new_count > 1 AND v_group_action IS NOT NULL THEN
        v_final_title := format('%s và %s người khác %s', v_actor_name, v_new_count - 1, v_group_action);
      END IF;

      v_merged_meta := COALESCE(v_existing.metadata, '{}'::jsonb)
        || COALESCE(p_metadata, '{}'::jsonb)
        || jsonb_build_object(
          'actor_name', v_actor_name,
          'actor_avatar_url', v_actor_avatar,
          'actor_ids', v_actor_ids
        );

      UPDATE public.user_notifications
      SET
        actor_user_id = COALESCE(p_actor_user_id, actor_user_id),
        actor_count = v_new_count,
        title = v_final_title,
        body = COALESCE(p_body, body),
        target_url = COALESCE(NULLIF(p_target_url, ''), target_url),
        metadata = v_merged_meta,
        is_read = false,
        read_at = NULL,
        updated_at = now()
      WHERE id = v_existing.id;

      RETURN v_existing.id;
    END IF;
  END IF;

  IF p_actor_user_id IS NOT NULL THEN
    v_actor_ids := jsonb_build_array(p_actor_user_id::text);
  END IF;

  v_merged_meta := COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
    'actor_name', v_actor_name,
    'actor_avatar_url', v_actor_avatar,
    'actor_ids', v_actor_ids
  );

  INSERT INTO public.user_notifications (
    recipient_user_id,
    actor_user_id,
    actor_count,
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
  ) VALUES (
    p_recipient_user_id,
    p_actor_user_id,
    1,
    p_club_id,
    p_type,
    COALESCE(NULLIF(p_category, ''), 'social'),
    p_entity_type,
    p_entity_id,
    NULLIF(p_group_key, ''),
    p_title,
    p_body,
    COALESCE(NULLIF(p_target_url, ''), '/feed'),
    v_merged_meta
  )
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$$;

-- Trigger 1: club_post_reactions
CREATE OR REPLACE FUNCTION public.trg_fn_notify_post_reaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_post RECORD;
  v_actor_name TEXT := 'Thành viên';
BEGIN
  SELECT id, club_id, author_user_id, title, content
  INTO v_post
  FROM public.club_posts
  WHERE id = NEW.post_id AND deleted_at IS NULL;

  IF NOT FOUND OR v_post.author_user_id IS NULL OR v_post.author_user_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), 'Thành viên')
  INTO v_actor_name
  FROM public.profiles
  WHERE id = NEW.user_id;

  PERFORM public.upsert_grouped_notification(
    v_post.author_user_id,
    NEW.user_id,
    v_post.club_id,
    'post_reaction',
    'social',
    'post',
    NEW.post_id,
    'post_reaction:' || NEW.post_id::text,
    format('%s đã thả %s về bài viết của bạn', v_actor_name, COALESCE(NEW.emoji, '❤️')),
    NULLIF(LEFT(COALESCE(v_post.title, v_post.content, ''), 90), ''),
    '/clubs/' || v_post.club_id::text || '/feed?post=' || NEW.post_id::text,
    jsonb_build_object(
      'emoji', COALESCE(NEW.emoji, '❤️'),
      'group_action', 'đã thả cảm xúc về bài viết của bạn'
    )
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_post_reaction ON public.club_post_reactions;
CREATE TRIGGER trg_notify_post_reaction
  AFTER INSERT ON public.club_post_reactions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_post_reaction();

-- Trigger 2: club_post_comments
CREATE OR REPLACE FUNCTION public.trg_fn_notify_post_comment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_post RECORD;
  v_parent RECORD;
  v_actor_name TEXT := 'Thành viên';
  v_preview TEXT;
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT id, club_id, author_user_id
  INTO v_post
  FROM public.club_posts
  WHERE id = NEW.post_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), 'Thành viên')
  INTO v_actor_name
  FROM public.profiles
  WHERE id = NEW.user_id;

  v_preview := NULLIF(LEFT(TRIM(COALESCE(NEW.content, '')), 90), '');

  IF v_post.author_user_id IS NOT NULL AND v_post.author_user_id <> NEW.user_id THEN
    PERFORM public.upsert_grouped_notification(
      v_post.author_user_id,
      NEW.user_id,
      v_post.club_id,
      'post_comment',
      'social',
      'post',
      NEW.post_id,
      'post_comment:' || NEW.post_id::text,
      format('%s đã bình luận về bài viết của bạn', v_actor_name),
      v_preview,
      '/clubs/' || v_post.club_id::text || '/feed?post=' || NEW.post_id::text,
      jsonb_build_object('group_action', 'đã bình luận về bài viết của bạn')
    );
  END IF;

  IF NEW.parent_comment_id IS NOT NULL THEN
    SELECT id, user_id
    INTO v_parent
    FROM public.club_post_comments
    WHERE id = NEW.parent_comment_id AND deleted_at IS NULL;

    IF FOUND AND v_parent.user_id IS NOT NULL
       AND v_parent.user_id <> NEW.user_id
       AND v_parent.user_id IS DISTINCT FROM v_post.author_user_id THEN
      PERFORM public.upsert_grouped_notification(
        v_parent.user_id,
        NEW.user_id,
        v_post.club_id,
        'comment_reply',
        'social',
        'comment',
        NEW.id,
        'comment_reply:' || NEW.parent_comment_id::text,
        format('%s đã trả lời bình luận của bạn', v_actor_name),
        v_preview,
        '/clubs/' || v_post.club_id::text || '/feed?post=' || NEW.post_id::text,
        jsonb_build_object('group_action', 'đã trả lời bình luận của bạn')
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_post_comment ON public.club_post_comments;
CREATE TRIGGER trg_notify_post_comment
  AFTER INSERT ON public.club_post_comments
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_post_comment();

-- Trigger 3: club_post_media_tags
CREATE OR REPLACE FUNCTION public.trg_fn_notify_media_tag()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor_name TEXT := 'Thành viên';
BEGIN
  IF NEW.tagged_user_id IS NULL OR NEW.tagged_user_id = NEW.tagged_by THEN
    RETURN NEW;
  END IF;

  IF NEW.tagged_by IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), 'Thành viên')
    INTO v_actor_name
    FROM public.profiles
    WHERE id = NEW.tagged_by;
  END IF;

  PERFORM public.upsert_grouped_notification(
    NEW.tagged_user_id,
    NEW.tagged_by,
    NEW.club_id,
    'photo_tag',
    'social',
    'media',
    NEW.media_id,
    'photo_tag:' || NEW.media_id::text,
    format('%s đã gắn thẻ bạn trong một ảnh', v_actor_name),
    NULL,
    '/clubs/' || NEW.club_id::text || '/memories',
    jsonb_build_object('group_action', 'đã gắn thẻ bạn trong một ảnh')
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_media_tag ON public.club_post_media_tags;
CREATE TRIGGER trg_notify_media_tag
  AFTER INSERT ON public.club_post_media_tags
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_media_tag();

-- Trigger 4: club_mentions
CREATE OR REPLACE FUNCTION public.trg_fn_notify_club_mention()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor_name TEXT := 'Thành viên';
  v_target_url TEXT;
  v_member RECORD;
BEGIN
  IF NEW.created_by IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), 'Thành viên')
    INTO v_actor_name
    FROM public.profiles
    WHERE id = NEW.created_by;
  END IF;

  v_target_url := CASE
    WHEN NEW.source_type = 'chat_message' THEN '/clubs/' || NEW.club_id::text || '/chat'
    ELSE '/clubs/' || NEW.club_id::text || '/feed'
  END;

  IF COALESCE(NEW.is_mention_all, false) THEN
    FOR v_member IN
      SELECT user_id
      FROM public.club_members
      WHERE club_id = NEW.club_id
        AND status = 'active'
        AND user_id IS DISTINCT FROM NEW.created_by
    LOOP
      PERFORM public.upsert_grouped_notification(
        v_member.user_id,
        NEW.created_by,
        NEW.club_id,
        'mention',
        'social',
        COALESCE(NEW.source_type, 'chat_message'),
        NEW.source_id,
        'mention_all:' || COALESCE(NEW.source_id::text, NEW.id::text),
        format('%s đã nhắc @all mọi người', v_actor_name),
        NULL,
        v_target_url,
        jsonb_build_object('is_mention_all', true)
      );
    END LOOP;
  ELSIF NEW.mentioned_user_id IS NOT NULL AND NEW.mentioned_user_id IS DISTINCT FROM NEW.created_by THEN
    PERFORM public.upsert_grouped_notification(
      NEW.mentioned_user_id,
      NEW.created_by,
      NEW.club_id,
      'mention',
      'social',
      COALESCE(NEW.source_type, 'chat_message'),
      NEW.source_id,
      'mention:' || COALESCE(NEW.source_id::text, NEW.id::text),
      format('%s đã nhắc đến bạn', v_actor_name),
      NULL,
      v_target_url,
      '{}'::jsonb
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_club_mention ON public.club_mentions;
CREATE TRIGGER trg_notify_club_mention
  AFTER INSERT ON public.club_mentions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_club_mention();

-- Trigger 5: tournament_invitations
CREATE OR REPLACE FUNCTION public.trg_fn_notify_tournament_invitation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor_name TEXT := 'Ban tổ chức';
  v_tour RECORD;
BEGIN
  IF NEW.invitee_user_id IS NULL OR NEW.invitee_user_id = NEW.inviter_user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.inviter_user_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), 'Ban tổ chức')
    INTO v_actor_name
    FROM public.profiles
    WHERE id = NEW.inviter_user_id;
  END IF;

  SELECT id, name, slug
  INTO v_tour
  FROM public.tournaments
  WHERE id = NEW.tournament_id;

  PERFORM public.upsert_grouped_notification(
    NEW.invitee_user_id,
    NEW.inviter_user_id,
    NEW.club_id,
    'tournament_invite',
    'tournament',
    'tournament',
    NEW.tournament_id,
    'tournament_invite:' || NEW.tournament_id::text,
    format('%s mời bạn tham gia %s', v_actor_name, COALESCE(v_tour.name, 'giải đấu mới')),
    NULLIF(TRIM(COALESCE(NEW.event_name, NEW.message, '')), ''),
    '/register/' || COALESCE(NULLIF(v_tour.slug, ''), NEW.tournament_id::text),
    jsonb_build_object('tournament_slug', v_tour.slug)
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_tournament_invitation ON public.tournament_invitations;
CREATE TRIGGER trg_notify_tournament_invitation
  AFTER INSERT ON public.tournament_invitations
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_tournament_invitation();

-- Trigger 6: title_notifications (honor unlocked)
CREATE OR REPLACE FUNCTION public.trg_fn_notify_honor_unlocked()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_player RECORD;
  v_title_name TEXT;
BEGIN
  SELECT id, profile_id, club_id
  INTO v_player
  FROM public.players
  WHERE id = NEW.player_id;

  IF NOT FOUND OR v_player.profile_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.title_award_id IS NOT NULL THEN
    SELECT td.name
    INTO v_title_name
    FROM public.title_awards ta
    JOIN public.title_definitions td ON td.id = ta.title_definition_id
    WHERE ta.id = NEW.title_award_id;
  END IF;

  PERFORM public.upsert_grouped_notification(
    v_player.profile_id,
    NULL,
    v_player.club_id,
    'honor_unlocked',
    'honor',
    'title',
    COALESCE(NEW.title_award_id, NEW.id),
    'honor:' || NEW.id::text,
    format('Bạn vừa mở khóa danh hiệu %s', COALESCE(NULLIF(v_title_name, ''), 'Vinh danh mới')),
    'Chạm để xem trong Tủ Cúp & Hồ sơ VĐV của bạn',
    CASE
      WHEN v_player.club_id IS NOT NULL THEN '/clubs/' || v_player.club_id::text || '/hall-of-fame'
      ELSE '/profile'
    END,
    COALESCE(NEW.metadata, '{}'::jsonb)
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_honor_unlocked ON public.title_notifications;
CREATE TRIGGER trg_notify_honor_unlocked
  AFTER INSERT ON public.title_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_honor_unlocked();

-- Trigger 7: club_members pending join request -> notify club owner/admin
CREATE OR REPLACE FUNCTION public.trg_fn_notify_club_join_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor_name TEXT := 'Thành viên mới';
  v_club_name TEXT := 'CLB';
  v_admin RECORD;
BEGIN
  IF NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), 'Thành viên mới')
  INTO v_actor_name
  FROM public.profiles
  WHERE id = NEW.user_id;

  SELECT name INTO v_club_name FROM public.clubs WHERE id = NEW.club_id;

  FOR v_admin IN
    SELECT user_id
    FROM public.club_members
    WHERE club_id = NEW.club_id
      AND status = 'active'
      AND role IN ('owner', 'admin')
      AND user_id IS DISTINCT FROM NEW.user_id
  LOOP
    PERFORM public.upsert_grouped_notification(
      v_admin.user_id,
      NEW.user_id,
      NEW.club_id,
      'club_join_request',
      'club',
      'membership',
      NEW.id,
      'club_join_request:' || NEW.club_id::text,
      format('%s xin gia nhập %s', v_actor_name, COALESCE(v_club_name, 'CLB')),
      'Chạm để duyệt yêu cầu thành viên',
      '/clubs/' || NEW.club_id::text || '/members',
      jsonb_build_object('group_action', 'đã gửi yêu cầu gia nhập CLB')
    );
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_club_join_request ON public.club_members;
CREATE TRIGGER trg_notify_club_join_request
  AFTER INSERT OR UPDATE OF status ON public.club_members
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_club_join_request();

-- RPC 1: mark single notification read
CREATE OR REPLACE FUNCTION public.mark_notification_read(p_notification_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.user_notifications
  SET is_read = true,
      read_at = COALESCE(read_at, now())
  WHERE id = p_notification_id
    AND recipient_user_id = auth.uid();

  RETURN FOUND;
END;
$$;

-- RPC 2: mark all notifications read
CREATE OR REPLACE FUNCTION public.mark_all_notifications_read()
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

  UPDATE public.user_notifications
  SET is_read = true,
      read_at = now()
  WHERE recipient_user_id = auth.uid()
    AND is_read = false;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.mark_notification_read(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_all_notifications_read() TO authenticated;

NOTIFY pgrst, 'reload schema';
