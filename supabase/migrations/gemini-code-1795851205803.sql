-- =====================================================================
-- 012_zalo_grade_social_chat_and_profiles.sql
-- Mở rộng Hồ sơ cá nhân (AVT/Ảnh bìa/Onboarding), Bình chọn chuẩn Zalo
-- (ẩn danh khóa RLS, chọn nhiều, thêm phương án), Chat nhiều ảnh,
-- Reactions, Ghim tối đa 3 mục, Thu hồi tin nhắn và @Mention thống nhất.
-- NGUYÊN TẮC: 100% cộng dồn (Additive-only), không DROP/TRUNCATE bảng cũ.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. MỞ RỘNG HỒ SƠ CÁ NHÂN (profiles) & VIEW SẠCH PII CHO THÀNH VIÊN CLB
-- ---------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS cover_url TEXT,
  ADD COLUMN IF NOT EXISTS bio TEXT,
  ADD COLUMN IF NOT EXISTS dominant_hand TEXT CHECK (dominant_hand IN ('right', 'left', 'both')),
  ADD COLUMN IF NOT EXISTS play_style TEXT,
  ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ;

-- Đảm bảo chính chủ được cập nhật hồ sơ của mình
DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- View hồ sơ thành viên trong CLB (loại bỏ tuyệt đối phone_private)
CREATE OR REPLACE VIEW public.v_club_member_profiles AS
SELECT
  cm.club_id,
  cm.user_id,
  cm.role AS club_role,
  cm.status AS membership_status,
  cm.joined_at,
  p.full_name,
  COALESCE(NULLIF(trim(p.display_name), ''), p.full_name) AS display_name,
  p.avatar_url,
  p.cover_url,
  p.bio,
  p.dominant_hand,
  p.play_style,
  pl.id AS linked_player_id
FROM public.club_memberships cm
JOIN public.profiles p ON p.id = cm.user_id
LEFT JOIN public.players pl ON pl.user_id = p.id
WHERE cm.status = 'active';

-- RPC nhận lại hồ sơ Ghost Player (VĐV do BTC tạo trước chưa gắn user_id)
CREATE OR REPLACE FUNCTION public.claim_ghost_player_profile(
  p_club_id UUID,
  p_player_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_player public.players%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.is_club_member(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_CLUB_MEMBER';
  END IF;

  IF EXISTS (SELECT 1 FROM public.players WHERE user_id = v_uid) THEN
    RAISE EXCEPTION 'USER_ALREADY_LINKED_TO_PLAYER';
  END IF;

  SELECT p.* INTO v_player
  FROM public.players p
  JOIN public.club_players cp ON cp.player_id = p.id
  WHERE p.id = p_player_id
    AND cp.club_id = p_club_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND_IN_CLUB';
  END IF;

  IF v_player.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_CLAIMED';
  END IF;

  UPDATE public.players
  SET user_id = v_uid,
      updated_at = now()
  WHERE id = p_player_id;

  INSERT INTO public.audit_logs (
    club_id, actor_user_id, entity_type, entity_id, action, old_value, new_value, reason
  ) VALUES (
    p_club_id, v_uid, 'player', p_player_id, 'claim_ghost_player',
    jsonb_build_object('user_id', NULL),
    jsonb_build_object('user_id', v_uid),
    'Thành viên tự liên kết hồ sơ VĐV khi thiết lập tài khoản'
  );

  RETURN jsonb_build_object(
    'status', 'ok',
    'player_id', p_player_id,
    'display_name', v_player.display_name
  );
END;
$$;

-- ---------------------------------------------------------------------
-- 2. HỆ THỐNG BÌNH CHỌN CHUẨN ZALO (DÙNG CHUNG CHO BẢNG TIN & CHAT)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.club_polls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  post_id UUID REFERENCES public.club_posts(id) ON DELETE CASCADE,
  channel_id UUID REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  chat_message_id UUID REFERENCES public.club_chat_messages(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  is_anonymous BOOLEAN NOT NULL DEFAULT false,
  allow_multiple_choices BOOLEAN NOT NULL DEFAULT false,
  allow_add_options BOOLEAN NOT NULL DEFAULT false,
  hide_results_before_vote BOOLEAN NOT NULL DEFAULT false,
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  closes_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_poll_choices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id UUID NOT NULL REFERENCES public.club_polls(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_poll_ballots (
  poll_id UUID NOT NULL REFERENCES public.club_polls(id) ON DELETE CASCADE,
  choice_id UUID NOT NULL REFERENCES public.club_poll_choices(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, choice_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_club_polls_club_created ON public.club_polls(club_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_club_polls_channel ON public.club_polls(channel_id) WHERE channel_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_club_poll_choices_poll ON public.club_poll_choices(poll_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_club_poll_ballots_poll_user ON public.club_poll_ballots(poll_id, user_id);

ALTER TABLE public.club_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_poll_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_poll_ballots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_polls_select" ON public.club_polls;
CREATE POLICY "club_polls_select" ON public.club_polls
  FOR SELECT USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "club_polls_insert" ON public.club_polls;
CREATE POLICY "club_polls_insert" ON public.club_polls
  FOR INSERT WITH CHECK (
    created_by = auth.uid()
    AND public.is_club_member(club_id)
  );

DROP POLICY IF EXISTS "club_polls_update" ON public.club_polls;
CREATE POLICY "club_polls_update" ON public.club_polls
  FOR UPDATE USING (
    created_by = auth.uid() OR public.is_club_staff(club_id)
  )
  WITH CHECK (
    created_by = auth.uid() OR public.is_club_staff(club_id)
  );

DROP POLICY IF EXISTS "club_poll_choices_select" ON public.club_poll_choices;
CREATE POLICY "club_poll_choices_select" ON public.club_poll_choices
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.club_polls p
      WHERE p.id = poll_id AND public.is_club_member(p.club_id)
    )
  );

DROP POLICY IF EXISTS "club_poll_choices_insert" ON public.club_poll_choices;
CREATE POLICY "club_poll_choices_insert" ON public.club_poll_choices
  FOR INSERT WITH CHECK (
    created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.club_polls p
      WHERE p.id = poll_id
        AND public.is_club_member(p.club_id)
        AND p.closed_at IS NULL
        AND (p.closes_at IS NULL OR p.closes_at > now())
        AND (
          p.created_by = auth.uid()
          OR public.is_club_staff(p.club_id)
          OR p.allow_add_options = true
        )
    )
  );

-- KHÓA ẨN DANH TẦNG SQL:
-- Nếu is_anonymous = true, thành viên CHỈ đọc được phiếu của chính mình;
-- tuyệt đối không đọc được user_id của người khác qua REST API.
-- Mọi thao tác bỏ phiếu đi qua RPC cast_club_poll_vote để ép đúng luật chọn 1/nhiều & giờ khóa.
DROP POLICY IF EXISTS "club_poll_ballots_select" ON public.club_poll_ballots;
CREATE POLICY "club_poll_ballots_select" ON public.club_poll_ballots
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.club_polls p
      WHERE p.id = club_poll_ballots.poll_id
        AND public.is_club_member(p.club_id)
        AND (
          club_poll_ballots.user_id = auth.uid()
          OR (
            p.is_anonymous = false
            AND (
              p.hide_results_before_vote = false
              OR p.closed_at IS NOT NULL
              OR (p.closes_at IS NOT NULL AND p.closes_at <= now())
              OR EXISTS (
                SELECT 1 FROM public.club_poll_ballots my_b
                WHERE my_b.poll_id = p.id AND my_b.user_id = auth.uid()
              )
            )
          )
        )
    )
  );

-- RPC bỏ phiếu / đổi phiếu nguyên tử
CREATE OR REPLACE FUNCTION public.cast_club_poll_vote(
  p_poll_id UUID,
  p_choice_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_poll public.club_polls%ROWTYPE;
  v_dedup_ids UUID[];
  v_valid_count INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_poll FROM public.club_polls WHERE id = p_poll_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POLL_NOT_FOUND';
  END IF;

  IF NOT public.is_club_member(v_poll.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_CLUB_MEMBER';
  END IF;

  IF v_poll.closed_at IS NOT NULL OR (v_poll.closes_at IS NOT NULL AND v_poll.closes_at <= now()) THEN
    RAISE EXCEPTION 'POLL_CLOSED';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT x), '{}'::UUID[])
    INTO v_dedup_ids
  FROM unnest(COALESCE(p_choice_ids, '{}'::UUID[])) AS x;

  IF NOT v_poll.allow_multiple_choices AND cardinality(v_dedup_ids) > 1 THEN
    RAISE EXCEPTION 'SINGLE_CHOICE_ONLY';
  END IF;

  IF cardinality(v_dedup_ids) > 0 THEN
    SELECT COUNT(*) INTO v_valid_count
    FROM public.club_poll_choices
    WHERE poll_id = p_poll_id AND id = ANY(v_dedup_ids);

    IF v_valid_count <> cardinality(v_dedup_ids) THEN
      RAISE EXCEPTION 'INVALID_POLL_CHOICE';
    END IF;
  END IF;

  -- Cho phép bỏ phiếu lại hoặc hủy phiếu giống Zalo
  DELETE FROM public.club_poll_ballots
  WHERE poll_id = p_poll_id AND user_id = v_uid;

  IF cardinality(v_dedup_ids) > 0 THEN
    INSERT INTO public.club_poll_ballots (poll_id, choice_id, user_id)
    SELECT p_poll_id, cid, v_uid
    FROM unnest(v_dedup_ids) AS cid;
  END IF;

  RETURN public.get_club_poll_summary(p_poll_id);
END;
$$;

-- RPC tổng hợp kết quả bình chọn sạch danh tính (an toàn cho bình chọn ẩn danh)
CREATE OR REPLACE FUNCTION public.get_club_poll_summary(p_poll_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_poll public.club_polls%ROWTYPE;
  v_is_closed BOOLEAN;
  v_has_voted BOOLEAN;
  v_can_view_results BOOLEAN;
  v_my_choices UUID[];
  v_total_voters INTEGER;
  v_choices JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_poll FROM public.club_polls WHERE id = p_poll_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POLL_NOT_FOUND';
  END IF;

  IF NOT public.is_club_member(v_poll.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_CLUB_MEMBER';
  END IF;

  v_is_closed := (v_poll.closed_at IS NOT NULL) OR (v_poll.closes_at IS NOT NULL AND v_poll.closes_at <= now());

  SELECT COALESCE(array_agg(choice_id), '{}'::UUID[])
    INTO v_my_choices
  FROM public.club_poll_ballots
  WHERE poll_id = p_poll_id AND user_id = v_uid;

  v_has_voted := cardinality(v_my_choices) > 0;
  v_can_view_results := (NOT v_poll.hide_results_before_vote) OR v_has_voted OR v_is_closed;

  SELECT COUNT(DISTINCT user_id) INTO v_total_voters
  FROM public.club_poll_ballots
  WHERE poll_id = p_poll_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'label', c.label,
        'sort_order', c.sort_order,
        'vote_count', CASE
          WHEN v_can_view_results THEN (
            SELECT COUNT(*) FROM public.club_poll_ballots b WHERE b.choice_id = c.id
          )
          ELSE NULL
        END,
        'voters', CASE
          WHEN v_can_view_results AND NOT v_poll.is_anonymous THEN (
            SELECT COALESCE(
              jsonb_agg(
                jsonb_build_object(
                  'user_id', pr.id,
                  'display_name', COALESCE(NULLIF(trim(pr.display_name), ''), pr.full_name),
                  'avatar_url', pr.avatar_url
                ) ORDER BY b.created_at ASC
              ),
              '[]'::jsonb
            )
            FROM public.club_poll_ballots b
            JOIN public.profiles pr ON pr.id = b.user_id
            WHERE b.choice_id = c.id
          )
          ELSE '[]'::jsonb
        END
      ) ORDER BY c.sort_order ASC, c.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_choices
  FROM public.club_poll_choices c
  WHERE c.poll_id = p_poll_id;

  RETURN jsonb_build_object(
    'id', v_poll.id,
    'club_id', v_poll.club_id,
    'post_id', v_poll.post_id,
    'channel_id', v_poll.channel_id,
    'chat_message_id', v_poll.chat_message_id,
    'question', v_poll.question,
    'is_anonymous', v_poll.is_anonymous,
    'allow_multiple_choices', v_poll.allow_multiple_choices,
    'allow_add_options', v_poll.allow_add_options,
    'hide_results_before_vote', v_poll.hide_results_before_vote,
    'closes_at', v_poll.closes_at,
    'closed_at', v_poll.closed_at,
    'is_closed', v_is_closed,
    'has_voted', v_has_voted,
    'results_hidden', NOT v_can_view_results,
    'total_voters', v_total_voters,
    'my_choice_ids', to_jsonb(v_my_choices),
    'choices', v_choices
  );
END;
$$;

-- ---------------------------------------------------------------------
-- 3. NÂNG CẤP CHAT NHÓM: NHIỀU ẢNH, REACTIONS, GHIM (TỐI ĐA 3) & THU HỒI
-- ---------------------------------------------------------------------
ALTER TABLE public.club_chat_messages
  ADD COLUMN IF NOT EXISTS poll_id UUID REFERENCES public.club_polls(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS recalled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS recalled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Mở rộng CHECK constraint message_type một cách an toàn để hỗ trợ media_group và poll_card
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  WHERE c.conrelid = 'public.club_chat_messages'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%message_type%'
  LIMIT 1;

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.club_chat_messages DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.club_chat_messages
    ADD CONSTRAINT club_chat_messages_message_type_check CHECK (
      message_type IN (
        'text', 'image', 'media_group', 'poll_card',
        'match_card', 'standings_card', 'fund_qr_card', 'system'
      )
    );
END $$;

-- Bảng lưu tối đa 10 ảnh/tin nhắn trong 1 bong bóng chat
CREATE TABLE IF NOT EXISTS public.club_chat_message_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES public.club_chat_messages(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video')),
  width INTEGER,
  height INTEGER,
  size_bytes INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Bảng thả cảm xúc trên từng tin nhắn chat
CREATE TABLE IF NOT EXISTS public.club_chat_message_reactions (
  message_id UUID NOT NULL REFERENCES public.club_chat_messages(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL CHECK (emoji IN ('like', 'love', 'haha', 'wow', 'sad', 'fire', 'trophy')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

-- Bảng ghim tin nhắn / ghim bình chọn trong kênh chat (tối đa 3 mục giống Zalo)
CREATE TABLE IF NOT EXISTS public.club_chat_pins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  message_id UUID REFERENCES public.club_chat_messages(id) ON DELETE CASCADE,
  poll_id UUID REFERENCES public.club_polls(id) ON DELETE CASCADE,
  pinned_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pinned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT club_chat_pins_exactly_one_target CHECK (num_nonnulls(message_id, poll_id) = 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_pins_unique_msg
  ON public.club_chat_pins(channel_id, message_id) WHERE message_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_pins_unique_poll
  ON public.club_chat_pins(channel_id, poll_id) WHERE poll_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_chat_media_message ON public.club_chat_message_media(message_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_chat_media_club_created ON public.club_chat_message_media(club_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_reactions_message ON public.club_chat_message_reactions(message_id);

-- Trigger giới hạn tối đa 3 mục ghim / kênh
CREATE OR REPLACE FUNCTION public.enforce_max_channel_pins()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO v_count
  FROM public.club_chat_pins
  WHERE channel_id = NEW.channel_id;

  IF v_count >= 3 THEN
    RAISE EXCEPTION 'MAX_PINS_REACHED: Mỗi kênh chat chỉ được ghim tối đa 3 tin nhắn hoặc bình chọn.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_max_channel_pins ON public.club_chat_pins;
CREATE TRIGGER trg_enforce_max_channel_pins
  BEFORE INSERT ON public.club_chat_pins
  FOR EACH ROW EXECUTE FUNCTION public.enforce_max_channel_pins();

-- RPC thu hồi tin nhắn an toàn (chính chủ hoặc Ban Quản trị CLB)
CREATE OR REPLACE FUNCTION public.recall_club_chat_message(p_message_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_msg public.club_chat_messages%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_msg FROM public.club_chat_messages WHERE id = p_message_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MESSAGE_NOT_FOUND';
  END IF;

  IF v_msg.sender_user_id <> v_uid AND NOT public.is_club_staff(v_msg.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_RECALL_MESSAGE';
  END IF;

  UPDATE public.club_chat_messages
  SET content = NULL,
      media_path = NULL,
      recalled_at = now(),
      recalled_by = v_uid
  WHERE id = p_message_id;

  DELETE FROM public.club_chat_message_media WHERE message_id = p_message_id;
  DELETE FROM public.club_chat_pins WHERE message_id = p_message_id;

  RETURN jsonb_build_object('status', 'recalled', 'message_id', p_message_id);
END;
$$;

-- RLS cho các bảng chat mới
ALTER TABLE public.club_chat_message_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_pins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "chat_media_select" ON public.club_chat_message_media;
CREATE POLICY "chat_media_select" ON public.club_chat_message_media
  FOR SELECT USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "chat_media_insert" ON public.club_chat_message_media;
CREATE POLICY "chat_media_insert" ON public.club_chat_message_media
  FOR INSERT WITH CHECK (
    public.is_club_member(club_id)
    AND EXISTS (
      SELECT 1 FROM public.club_chat_messages m
      WHERE m.id = message_id AND m.sender_user_id = auth.uid() AND m.club_id = club_chat_message_media.club_id
    )
  );

DROP POLICY IF EXISTS "chat_reactions_select" ON public.club_chat_message_reactions;
CREATE POLICY "chat_reactions_select" ON public.club_chat_message_reactions
  FOR SELECT USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "chat_reactions_write" ON public.club_chat_message_reactions;
CREATE POLICY "chat_reactions_write" ON public.club_chat_message_reactions
  FOR ALL USING (user_id = auth.uid() AND public.is_club_member(club_id))
  WITH CHECK (user_id = auth.uid() AND public.is_club_member(club_id));

DROP POLICY IF EXISTS "chat_pins_select" ON public.club_chat_pins;
CREATE POLICY "chat_pins_select" ON public.club_chat_pins
  FOR SELECT USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "chat_pins_write" ON public.club_chat_pins;
CREATE POLICY "chat_pins_write" ON public.club_chat_pins
  FOR ALL USING (public.is_club_member(club_id))
  WITH CHECK (pinned_by = auth.uid() AND public.is_club_member(club_id));

-- ---------------------------------------------------------------------
-- 4. HỆ THỐNG @MENTION THỐNG NHẤT (BẢNG TIN, BÌNH LUẬN & CHAT) + KHÓA @ALL
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.club_mentions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('post', 'comment', 'chat_message')),
  source_id UUID NOT NULL,
  channel_id UUID REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  mentioned_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_mention_all BOOLEAN NOT NULL DEFAULT false,
  actor_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT club_mentions_target_check CHECK (
    (is_mention_all = true AND mentioned_user_id IS NULL)
    OR (is_mention_all = false AND mentioned_user_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_club_mentions_target_unread
  ON public.club_mentions(club_id, mentioned_user_id, created_at DESC)
  WHERE read_at IS NULL;

ALTER TABLE public.club_mentions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_mentions_select" ON public.club_mentions;
CREATE POLICY "club_mentions_select" ON public.club_mentions
  FOR SELECT USING (
    public.is_club_member(club_id)
    AND (
      mentioned_user_id = auth.uid()
      OR is_mention_all = true
      OR actor_user_id = auth.uid()
    )
  );

-- Chỉ Ban Quản trị CLB mới được dùng @All (chặn spam ở tầng SQL)
DROP POLICY IF EXISTS "club_mentions_insert" ON public.club_mentions;
CREATE POLICY "club_mentions_insert" ON public.club_mentions
  FOR INSERT WITH CHECK (
    actor_user_id = auth.uid()
    AND public.is_club_member(club_id)
    AND (is_mention_all = false OR public.is_club_staff(club_id))
  );

DROP POLICY IF EXISTS "club_mentions_update_read" ON public.club_mentions;
CREATE POLICY "club_mentions_update_read" ON public.club_mentions
  FOR UPDATE USING (mentioned_user_id = auth.uid())
  WITH CHECK (mentioned_user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 5. BẬT REALTIME AN TOÀN (KHÔNG THÊM club_poll_ballots ĐỂ GIỮ ẨN DANH)
-- ---------------------------------------------------------------------
DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'club_chat_message_media',
    'club_chat_message_reactions',
    'club_chat_pins',
    'club_polls',
    'club_poll_choices',
    'club_mentions'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END $$;