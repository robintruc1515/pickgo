-- =====================================================================
-- Migration: Club Social, Chat, Memories, Activities & Club Fund + MoMo
-- An toàn dữ liệu 100%: chỉ CREATE TABLE IF NOT EXISTS, không DROP/TRUNCATE
-- =====================================================================

-- 0. Bổ sung helper functions còn thiếu cho RLS của 009 & 010
CREATE OR REPLACE FUNCTION public.is_club_member(p_club_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.club_members
    WHERE club_id = p_club_id
      AND user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_club_staff(p_club_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.club_members
    WHERE club_id = p_club_id
      AND user_id = auth.uid()
      AND role IN ('owner', 'admin')
  );
$$;

-- 1. Bảng tin CLB
CREATE TABLE IF NOT EXISTS public.club_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  post_type TEXT NOT NULL DEFAULT 'post' CHECK (
    post_type IN ('post', 'announcement', 'poll', 'tournament_recap', 'auto_highlight')
  ),
  title TEXT,
  content TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  is_public BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.club_post_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video')),
  width INTEGER,
  height INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_post_reactions (
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL DEFAULT 'like' CHECK (emoji IN ('like', 'love', 'fire', 'trophy', 'haha')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.club_post_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  parent_comment_id UUID REFERENCES public.club_post_comments(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.club_poll_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.club_poll_votes (
  option_id UUID NOT NULL REFERENCES public.club_poll_options(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, option_id, user_id)
);

-- 2. Chat nhóm theo kênh
CREATE TABLE IF NOT EXISTS public.club_chat_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  channel_type TEXT NOT NULL DEFAULT 'general' CHECK (
    channel_type IN ('general', 'announcement', 'tournament', 'event', 'custom')
  ),
  is_readonly_for_members BOOLEAN NOT NULL DEFAULT false,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reply_to_message_id UUID REFERENCES public.club_chat_messages(id) ON DELETE SET NULL,
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (
    message_type IN ('text', 'image', 'match_card', 'standings_card', 'fund_qr_card', 'system')
  ),
  content TEXT,
  media_path TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.club_chat_reads (
  channel_id UUID NOT NULL REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id)
);

-- Trigger tự tạo 2 kênh chat mặc định khi tạo CLB (dùng NEW.created_by)
CREATE OR REPLACE FUNCTION public.init_default_club_channels()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.club_chat_channels (club_id, name, channel_type, is_readonly_for_members, created_by)
  VALUES
    (NEW.id, 'Thông báo CLB', 'announcement', true, NEW.created_by),
    (NEW.id, 'Phòng Chat Chung', 'general', false, NEW.created_by);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_init_club_channels
  AFTER INSERT ON public.clubs
  FOR EACH ROW EXECUTE FUNCTION public.init_default_club_channels();

-- Trigger tự tạo kênh chat khi tạo Giải đấu
CREATE OR REPLACE FUNCTION public.init_tournament_chat_channel()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.club_chat_channels (club_id, tournament_id, name, channel_type, is_readonly_for_members, created_by)
  VALUES (NEW.club_id, NEW.id, 'Giải: ' || NEW.name, 'tournament', false, NEW.created_by);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_init_tournament_channel
  AFTER INSERT ON public.tournaments
  FOR EACH ROW EXECUTE FUNCTION public.init_tournament_chat_channel();

-- 3. Bảo tàng Kỷ niệm & Album ảnh
CREATE TABLE IF NOT EXISTS public.memory_albums (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  season_label TEXT,
  title TEXT NOT NULL,
  description TEXT,
  event_date DATE,
  cover_photo_path TEXT,
  is_public BOOLEAN NOT NULL DEFAULT false,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.memory_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id UUID NOT NULL REFERENCES public.memory_albums(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  caption TEXT,
  category TEXT DEFAULT 'general' CHECK (category IN ('general', 'match', 'podium', 'gala', 'highlight')),
  taken_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.memory_photo_tags (
  photo_id UUID NOT NULL REFERENCES public.memory_photos(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  tagged_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (photo_id, player_id)
);

-- 4. Huy hiệu thành tích
CREATE TABLE IF NOT EXISTS public.club_badges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  description TEXT,
  UNIQUE (club_id, code)
);

CREATE TABLE IF NOT EXISTS public.player_badges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  badge_id UUID NOT NULL REFERENCES public.club_badges(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  note TEXT,
  awarded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Sinh hoạt CLB & RSVP
CREATE TABLE IF NOT EXISTS public.club_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL DEFAULT 'social_play' CHECK (
    activity_type IN ('social_play', 'gala', 'training', 'charity', 'meeting')
  ),
  title TEXT NOT NULL,
  description TEXT,
  venue_name TEXT,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ,
  max_participants INTEGER,
  estimated_fee NUMERIC(12,0) DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'completed', 'cancelled')),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_activity_rsvps (
  activity_id UUID NOT NULL REFERENCES public.club_activities(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('going', 'waitlist', 'declined')),
  note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (activity_id, player_id)
);

-- 6. Quỹ Sinh Hoạt CLB & Kênh MoMo Group QR (010)
CREATE TABLE IF NOT EXISTS public.club_payment_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  channel_type TEXT NOT NULL CHECK (channel_type IN ('momo_group_qr', 'bank_vietqr', 'bank_webhook')),
  label TEXT NOT NULL,
  decoded_bank_bin TEXT,
  decoded_account_no TEXT,
  account_holder_name TEXT,
  momo_group_link TEXT,
  original_qr_storage_path TEXT,
  is_default BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_fund_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  payment_channel_id UUID REFERENCES public.club_payment_channels(id) ON DELETE SET NULL,
  player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
  entry_category TEXT NOT NULL CHECK (entry_category IN (
    'monthly_dues', 'guest_session_fee', 'tournament_surplus',
    'interest_income', 'court_expense', 'shuttlecock_water',
    'party_gift', 'balance_adjustment', 'other'
  )),
  title TEXT NOT NULL,
  amount NUMERIC(14,0) NOT NULL CHECK (amount >= 0),
  transaction_ref TEXT,
  proof_storage_path TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_fund_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  ledger_balance NUMERIC(14,0) NOT NULL,
  actual_momo_balance NUMERIC(14,0) NOT NULL,
  difference_amount NUMERIC(14,0) GENERATED ALWAYS AS (actual_momo_balance - ledger_balance) STORED,
  note TEXT,
  reconciled_by UUID NOT NULL REFERENCES public.profiles(id),
  reconciled_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_club_posts_club_created ON public.club_posts(club_id, is_pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_channel_created ON public.club_chat_messages(channel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_memory_albums_club_date ON public.memory_albums(club_id, event_date DESC);
CREATE INDEX IF NOT EXISTS idx_memory_photos_album ON public.memory_photos(album_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_club_fund_ledger_club ON public.club_fund_ledger(club_id, occurred_at DESC);

-- RLS cho 19 bảng mới
ALTER TABLE public.club_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_post_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_post_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_poll_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_poll_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_albums ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_photo_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_activity_rsvps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_payment_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_fund_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_fund_reconciliations ENABLE ROW LEVEL SECURITY;

-- Policies
CREATE POLICY "club_posts_select" ON public.club_posts FOR SELECT USING (deleted_at IS NULL AND (is_public = true OR public.is_club_member(club_id)));
CREATE POLICY "club_posts_insert" ON public.club_posts FOR INSERT WITH CHECK (author_user_id = auth.uid() AND public.is_club_member(club_id));
CREATE POLICY "club_posts_update" ON public.club_posts FOR UPDATE USING (author_user_id = auth.uid() OR public.is_club_staff(club_id));
CREATE POLICY "club_post_media_policy" ON public.club_post_media FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND (p.is_public = true OR public.is_club_member(p.club_id))));
CREATE POLICY "club_post_reactions_policy" ON public.club_post_reactions FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND public.is_club_member(p.club_id)));
CREATE POLICY "club_post_comments_policy" ON public.club_post_comments FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND public.is_club_member(p.club_id)));
CREATE POLICY "club_poll_options_policy" ON public.club_poll_options FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND public.is_club_member(p.club_id)));
CREATE POLICY "club_poll_votes_policy" ON public.club_poll_votes FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND public.is_club_member(p.club_id)));
CREATE POLICY "chat_channels_select" ON public.club_chat_channels FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "chat_channels_manage" ON public.club_chat_channels FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));
CREATE POLICY "chat_messages_select" ON public.club_chat_messages FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "chat_messages_insert" ON public.club_chat_messages FOR INSERT WITH CHECK (
  sender_user_id = auth.uid() AND public.is_club_member(club_id)
  AND EXISTS (SELECT 1 FROM public.club_chat_channels c WHERE c.id = channel_id AND c.club_id = club_chat_messages.club_id AND c.is_archived = false AND (c.is_readonly_for_members = false OR public.is_club_staff(c.club_id)))
);
CREATE POLICY "chat_messages_update" ON public.club_chat_messages FOR UPDATE USING (sender_user_id = auth.uid() OR public.is_club_staff(club_id));
CREATE POLICY "chat_reads_policy" ON public.club_chat_reads FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "memory_albums_select" ON public.memory_albums FOR SELECT USING (is_public = true OR public.is_club_member(club_id));
CREATE POLICY "memory_albums_write" ON public.memory_albums FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));
CREATE POLICY "memory_photos_select" ON public.memory_photos FOR SELECT USING (EXISTS (SELECT 1 FROM public.memory_albums a WHERE a.id = album_id AND (a.is_public = true OR public.is_club_member(a.club_id))));
CREATE POLICY "memory_photos_insert" ON public.memory_photos FOR INSERT WITH CHECK (uploaded_by = auth.uid() AND public.is_club_member(club_id));
CREATE POLICY "memory_photos_delete" ON public.memory_photos FOR DELETE USING (uploaded_by = auth.uid() OR public.is_club_staff(club_id));
CREATE POLICY "memory_photo_tags_policy" ON public.memory_photo_tags FOR ALL USING (EXISTS (SELECT 1 FROM public.memory_photos ph WHERE ph.id = photo_id AND public.is_club_member(ph.club_id)));
CREATE POLICY "club_badges_select" ON public.club_badges FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "club_badges_write" ON public.club_badges FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));
CREATE POLICY "player_badges_select" ON public.player_badges FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "player_badges_write" ON public.player_badges FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));
CREATE POLICY "club_activities_select" ON public.club_activities FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "club_activities_write" ON public.club_activities FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));
CREATE POLICY "club_activity_rsvps_policy" ON public.club_activity_rsvps FOR ALL USING (EXISTS (SELECT 1 FROM public.club_activities a WHERE a.id = activity_id AND public.is_club_member(a.club_id)));
CREATE POLICY "payment_channels_select" ON public.club_payment_channels FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "payment_channels_write" ON public.club_payment_channels FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));
CREATE POLICY "club_fund_ledger_select" ON public.club_fund_ledger FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "club_fund_ledger_write" ON public.club_fund_ledger FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));
CREATE POLICY "club_fund_reconciliations_select" ON public.club_fund_reconciliations FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "club_fund_reconciliations_write" ON public.club_fund_reconciliations FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));
