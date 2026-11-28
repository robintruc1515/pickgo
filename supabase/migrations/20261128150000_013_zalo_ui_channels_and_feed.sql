-- ============================================================================
-- Migration 013: Zalo-Inspired UI Support (Channel Previews, Read/Mute/Pin States,
-- Interactive Pickleball Chat Cards & Club Feed Media/Reactions/Comments)
-- Safe additive migration: no DROP TABLE, no TRUNCATE, no club_poll_ballots in Realtime.
-- ============================================================================

-- 1. Extend club_chat_channels for Zalo-style conversation list
ALTER TABLE public.club_chat_channels
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS last_message_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_message_preview text,
  ADD COLUMN IF NOT EXISTS is_pinned_default boolean NOT NULL DEFAULT false;

-- 2. Extend club_chat_messages for Pickleball interactive cards (live match, standings, MoMo/VietQR)
ALTER TABLE public.club_chat_messages
  ADD COLUMN IF NOT EXISTS card_payload jsonb;

-- 3. Safely extend club_chat_message_reactions emoji constraint to include 'angry'
DO $$
DECLARE
  v_constraint_name text;
BEGIN
  SELECT conname INTO v_constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.club_chat_message_reactions'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%emoji%';

  IF v_constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.club_chat_message_reactions DROP CONSTRAINT %I', v_constraint_name);
  END IF;
END $$;

ALTER TABLE public.club_chat_message_reactions
  ADD CONSTRAINT club_chat_message_reactions_emoji_check
  CHECK (emoji IN ('like', 'love', 'haha', 'wow', 'sad', 'angry', 'fire', 'trophy'));

-- 4. Auto-update channel last_message_at & last_message_preview on new message
CREATE OR REPLACE FUNCTION public.fn_update_channel_last_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_preview text;
BEGIN
  IF NEW.is_recalled OR NEW.deleted_at IS NOT NULL THEN
    v_preview := 'Tin nhắn đã được thu hồi';
  ELSIF NEW.poll_id IS NOT NULL THEN
    v_preview := '📊 Đã tạo cuộc bình chọn mới';
  ELSIF NEW.card_payload IS NOT NULL THEN
    v_preview := CASE coalesce(NEW.card_payload->>'type', '')
      WHEN 'live_match' THEN '🏓 Thẻ Trận đấu Live'
      WHEN 'standings' THEN '🏆 Bảng xếp hạng / Top 3'
      WHEN 'fund_qr' THEN '💳 QR Quỹ nhóm CLB'
      ELSE '📌 Thẻ thông tin'
    END;
  ELSIF NEW.message_type IN ('image', 'media_group') THEN
    v_preview := '[Hình ảnh]';
  ELSE
    v_preview := left(coalesce(NEW.content, ''), 80);
  END IF;

  UPDATE public.club_chat_channels
  SET
    last_message_at = NEW.created_at,
    last_message_preview = v_preview
  WHERE id = NEW.channel_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_update_channel_last_message ON public.club_chat_messages;
CREATE TRIGGER trg_update_channel_last_message
  AFTER INSERT ON public.club_chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_update_channel_last_message();

-- 5. Per-user channel read / mute / pin conversation state
CREATE TABLE IF NOT EXISTS public.club_chat_read_states (
  channel_id   uuid NOT NULL REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  club_id      uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  is_muted     boolean NOT NULL DEFAULT false,
  is_pinned    boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_club_chat_read_states_user
  ON public.club_chat_read_states (user_id, club_id);

ALTER TABLE public.club_chat_read_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read_states_select" ON public.club_chat_read_states;
CREATE POLICY "read_states_select"
  ON public.club_chat_read_states FOR SELECT
  USING (auth.uid() = user_id AND public.is_club_member(club_id));

DROP POLICY IF EXISTS "read_states_insert" ON public.club_chat_read_states;
CREATE POLICY "read_states_insert"
  ON public.club_chat_read_states FOR INSERT
  WITH CHECK (auth.uid() = user_id AND public.is_club_member(club_id));

DROP POLICY IF EXISTS "read_states_update" ON public.club_chat_read_states;
CREATE POLICY "read_states_update"
  ON public.club_chat_read_states FOR UPDATE
  USING (auth.uid() = user_id AND public.is_club_member(club_id))
  WITH CHECK (auth.uid() = user_id AND public.is_club_member(club_id));

-- 6. Club Feed Enhancements: multi-image posts, post reactions, post comments
CREATE TABLE IF NOT EXISTS public.club_post_media (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id      uuid NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  club_id      uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  sort_order   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_post_media_post
  ON public.club_post_media (post_id, sort_order);

CREATE TABLE IF NOT EXISTS public.club_post_reactions (
  post_id    uuid NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  club_id    uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  emoji      text NOT NULL CHECK (emoji IN ('like', 'love', 'haha', 'wow', 'sad', 'angry', 'fire', 'trophy')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.club_post_comments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id        uuid NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  club_id        uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  author_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content        text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);

CREATE INDEX IF NOT EXISTS idx_club_post_comments_post
  ON public.club_post_comments (post_id, created_at);

ALTER TABLE public.club_post_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_post_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_post_comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "post_media_select" ON public.club_post_media;
CREATE POLICY "post_media_select"
  ON public.club_post_media FOR SELECT
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "post_media_insert" ON public.club_post_media;
CREATE POLICY "post_media_insert"
  ON public.club_post_media FOR INSERT
  WITH CHECK (public.is_club_member(club_id));

DROP POLICY IF EXISTS "post_reactions_select" ON public.club_post_reactions;
CREATE POLICY "post_reactions_select"
  ON public.club_post_reactions FOR SELECT
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "post_reactions_upsert" ON public.club_post_reactions;
CREATE POLICY "post_reactions_upsert"
  ON public.club_post_reactions FOR ALL
  USING (auth.uid() = user_id AND public.is_club_member(club_id))
  WITH CHECK (auth.uid() = user_id AND public.is_club_member(club_id));

DROP POLICY IF EXISTS "post_comments_select" ON public.club_post_comments;
CREATE POLICY "post_comments_select"
  ON public.club_post_comments FOR SELECT
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "post_comments_insert" ON public.club_post_comments;
CREATE POLICY "post_comments_insert"
  ON public.club_post_comments FOR INSERT
  WITH CHECK (auth.uid() = author_user_id AND public.is_club_member(club_id));

DROP POLICY IF EXISTS "post_comments_update" ON public.club_post_comments;
CREATE POLICY "post_comments_update"
  ON public.club_post_comments FOR UPDATE
  USING (
    public.is_club_member(club_id)
    AND (auth.uid() = author_user_id OR public.is_club_staff(club_id))
  );
