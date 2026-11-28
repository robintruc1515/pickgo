-- ============================================================================
-- Migration 015: Facebook-style Newsfeed, Instagram-style 24h Stories,
-- Media Photo Coordinate Tags, Bookmarks & Tournament Invitations
-- Safe additive migration: no DROP TABLE, no TRUNCATE.
-- ============================================================================

-- 1. Extend club_posts
ALTER TABLE public.club_posts
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'club_only'
    CHECK (visibility IN ('club_only', 'public_community')),
  ADD COLUMN IF NOT EXISTS activity_id UUID REFERENCES public.club_activities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS location_label TEXT,
  ADD COLUMN IF NOT EXISTS feeling_tag TEXT,
  ADD COLUMN IF NOT EXISTS share_count INTEGER NOT NULL DEFAULT 0;

-- Safely update club_posts.post_type CHECK constraint
DO $$
DECLARE
  v_con text;
BEGIN
  SELECT conname INTO v_con
  FROM pg_constraint
  WHERE conrelid = 'public.club_posts'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%post_type%';
  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.club_posts DROP CONSTRAINT %I', v_con);
  END IF;
END $$;

ALTER TABLE public.club_posts
  ADD CONSTRAINT club_posts_post_type_check
  CHECK (post_type IN (
    'post', 'announcement', 'poll', 'tournament_recap',
    'auto_highlight', 'tournament_invite', 'partner_finder'
  ));

-- Safely update club_post_reactions.emoji CHECK constraint (add 'wow')
DO $$
DECLARE
  v_con text;
BEGIN
  SELECT conname INTO v_con
  FROM pg_constraint
  WHERE conrelid = 'public.club_post_reactions'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%emoji%';
  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.club_post_reactions DROP CONSTRAINT %I', v_con);
  END IF;
END $$;

ALTER TABLE public.club_post_reactions
  ADD CONSTRAINT club_post_reactions_emoji_check
  CHECK (emoji IN ('like', 'love', 'fire', 'trophy', 'haha', 'wow'));

-- 2. Extend club_post_media
ALTER TABLE public.club_post_media
  ADD COLUMN IF NOT EXISTS club_id UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS thumbnail_path TEXT,
  ADD COLUMN IF NOT EXISTS duration_sec INTEGER,
  ADD COLUMN IF NOT EXISTS aspect_ratio NUMERIC(5,3);

-- 3. Instagram-style Coordinate Photo Tags (club_post_media_tags)
CREATE TABLE IF NOT EXISTS public.club_post_media_tags (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  media_id         UUID NOT NULL REFERENCES public.club_post_media(id) ON DELETE CASCADE,
  club_id          UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tagged_user_id   UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  tagged_player_id UUID REFERENCES public.players(id) ON DELETE CASCADE,
  pos_x            NUMERIC(5,2) NOT NULL CHECK (pos_x BETWEEN 0 AND 100),
  pos_y            NUMERIC(5,2) NOT NULL CHECK (pos_y BETWEEN 0 AND 100),
  tagged_by        UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_post_media_tags_media
  ON public.club_post_media_tags (media_id);
CREATE INDEX IF NOT EXISTS idx_club_post_media_tags_user
  ON public.club_post_media_tags (tagged_user_id);

-- 4. Instagram-style Bookmarks (club_post_bookmarks)
CREATE TABLE IF NOT EXISTS public.club_post_bookmarks (
  post_id    UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

-- 5. Tournament Invitations (tournament_invitations)
CREATE TABLE IF NOT EXISTS public.tournament_invitations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id         UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id   UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  post_id         UUID REFERENCES public.club_posts(id) ON DELETE SET NULL,
  inviter_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  invitee_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_name      TEXT,
  message         TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_tournament_invitations_invitee
  ON public.tournament_invitations (invitee_user_id, status, created_at DESC);

-- 6. Instagram-style 24h Stories & Highlights
CREATE TABLE IF NOT EXISTS public.club_stories (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id         UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  author_user_id  UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  media_path      TEXT NOT NULL,
  thumbnail_path  TEXT,
  media_type      TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video')),
  duration_sec    INTEGER NOT NULL DEFAULT 5,
  caption         TEXT,
  visibility      TEXT NOT NULL DEFAULT 'club_only' CHECK (visibility IN ('club_only', 'public_community')),
  stickers        JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_highlight    BOOLEAN NOT NULL DEFAULT false,
  highlight_title TEXT,
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '24 hours'),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_club_stories_club_active
  ON public.club_stories (club_id, expires_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.club_story_views (
  story_id       UUID NOT NULL REFERENCES public.club_stories(id) ON DELETE CASCADE,
  viewer_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  viewed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (story_id, viewer_user_id)
);

CREATE TABLE IF NOT EXISTS public.club_story_reactions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id   UUID NOT NULL REFERENCES public.club_stories(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji      TEXT NOT NULL,
  reply_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. RLS Policies
ALTER TABLE public.club_post_media_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_post_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_story_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_story_reactions ENABLE ROW LEVEL SECURITY;

-- club_posts SELECT & INSERT (respect visibility + create_posts permission)
DROP POLICY IF EXISTS "club_posts_select" ON public.club_posts;
CREATE POLICY "club_posts_select"
  ON public.club_posts FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      public.is_club_member(club_id)
      OR visibility = 'public_community'
    )
  );

-- Note: club_posts_insert already enforces public.club_has_permission(club_id, 'create_posts') from Migration 014.

-- club_post_media_tags
DROP POLICY IF EXISTS "media_tags_select" ON public.club_post_media_tags;
CREATE POLICY "media_tags_select"
  ON public.club_post_media_tags FOR SELECT TO authenticated
  USING (
    public.is_club_member(club_id)
    OR EXISTS (
      SELECT 1 FROM public.club_post_media m
      JOIN public.club_posts p ON p.id = m.post_id
      WHERE m.id = media_id AND p.visibility = 'public_community' AND p.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS "media_tags_insert" ON public.club_post_media_tags;
CREATE POLICY "media_tags_insert"
  ON public.club_post_media_tags FOR INSERT TO authenticated
  WITH CHECK (public.is_club_member(club_id));

DROP POLICY IF EXISTS "media_tags_delete" ON public.club_post_media_tags;
CREATE POLICY "media_tags_delete"
  ON public.club_post_media_tags FOR DELETE TO authenticated
  USING (tagged_by = auth.uid() OR tagged_user_id = auth.uid() OR public.is_club_staff(club_id));

-- club_post_bookmarks
DROP POLICY IF EXISTS "post_bookmarks_own" ON public.club_post_bookmarks;
CREATE POLICY "post_bookmarks_own"
  ON public.club_post_bookmarks FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- tournament_invitations
DROP POLICY IF EXISTS "tournament_invites_select" ON public.tournament_invitations;
CREATE POLICY "tournament_invites_select"
  ON public.tournament_invitations FOR SELECT TO authenticated
  USING (
    inviter_user_id = auth.uid()
    OR invitee_user_id = auth.uid()
    OR public.is_club_staff(club_id)
  );

DROP POLICY IF EXISTS "tournament_invites_update_invitee" ON public.tournament_invitations;
CREATE POLICY "tournament_invites_update_invitee"
  ON public.tournament_invitations FOR UPDATE TO authenticated
  USING (invitee_user_id = auth.uid())
  WITH CHECK (invitee_user_id = auth.uid());

-- club_stories
DROP POLICY IF EXISTS "club_stories_select" ON public.club_stories;
CREATE POLICY "club_stories_select"
  ON public.club_stories FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (expires_at > now() OR is_highlight = true)
    AND (
      public.is_club_member(club_id)
      OR visibility = 'public_community'
    )
  );

DROP POLICY IF EXISTS "club_stories_insert" ON public.club_stories;
CREATE POLICY "club_stories_insert"
  ON public.club_stories FOR INSERT TO authenticated
  WITH CHECK (
    author_user_id = auth.uid()
    AND public.club_has_permission(club_id, 'create_posts')
  );

DROP POLICY IF EXISTS "club_stories_update" ON public.club_stories;
CREATE POLICY "club_stories_update"
  ON public.club_stories FOR UPDATE TO authenticated
  USING (author_user_id = auth.uid() OR public.is_club_staff(club_id));

-- club_story_views
DROP POLICY IF EXISTS "story_views_select" ON public.club_story_views;
CREATE POLICY "story_views_select"
  ON public.club_story_views FOR SELECT TO authenticated
  USING (
    viewer_user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.club_stories s
      WHERE s.id = story_id AND s.author_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "story_views_insert" ON public.club_story_views;
CREATE POLICY "story_views_insert"
  ON public.club_story_views FOR INSERT TO authenticated
  WITH CHECK (
    viewer_user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.club_stories s
      WHERE s.id = story_id
        AND s.deleted_at IS NULL
        AND (public.is_club_member(s.club_id) OR s.visibility = 'public_community')
    )
  );

-- club_story_reactions
DROP POLICY IF EXISTS "story_reactions_select" ON public.club_story_reactions;
CREATE POLICY "story_reactions_select"
  ON public.club_story_reactions FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.club_stories s
      WHERE s.id = story_id AND s.author_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "story_reactions_insert" ON public.club_story_reactions;
CREATE POLICY "story_reactions_insert"
  ON public.club_story_reactions FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.club_stories s
      WHERE s.id = story_id
        AND s.deleted_at IS NULL
        AND (public.is_club_member(s.club_id) OR s.visibility = 'public_community')
    )
  );

-- 8. RPC: send_tournament_invites (batch invite with 24h dedup + mention notification)
CREATE OR REPLACE FUNCTION public.send_tournament_invites(
  p_club_id          UUID,
  p_tournament_id    UUID,
  p_invitee_user_ids UUID[],
  p_post_id          UUID DEFAULT NULL,
  p_message          TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid        UUID;
  v_sent_count INT := 0;
  v_tour_name  TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_club_member(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_ACTIVE_CLUB_MEMBER';
  END IF;

  SELECT name INTO v_tour_name
  FROM public.tournaments
  WHERE id = p_tournament_id AND club_id = p_club_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND_IN_CLUB';
  END IF;

  IF p_invitee_user_ids IS NOT NULL THEN
    FOREACH v_uid IN ARRAY p_invitee_user_ids
    LOOP
      IF v_uid = auth.uid() THEN
        CONTINUE;
      END IF;

      -- Ensure invitee is active member of the club
      IF NOT EXISTS (
        SELECT 1 FROM public.club_members
        WHERE club_id = p_club_id AND user_id = v_uid AND status = 'active'
      ) THEN
        CONTINUE;
      END IF;

      -- Anti-spam: skip if already invited to same tournament within last 24h
      IF EXISTS (
        SELECT 1 FROM public.tournament_invitations
        WHERE tournament_id = p_tournament_id
          AND invitee_user_id = v_uid
          AND created_at > now() - INTERVAL '24 hours'
      ) THEN
        CONTINUE;
      END IF;

      INSERT INTO public.tournament_invitations (
        club_id, tournament_id, post_id, inviter_user_id, invitee_user_id, event_name, message
      ) VALUES (
        p_club_id, p_tournament_id, p_post_id, auth.uid(), v_uid, v_tour_name, p_message
      );

      IF p_post_id IS NOT NULL THEN
        INSERT INTO public.club_mentions (
          club_id, source_type, source_id, mentioned_user_id, is_mention_all, created_by
        ) VALUES (
          p_club_id, 'post', p_post_id, v_uid, false, auth.uid()
        );
      END IF;

      v_sent_count := v_sent_count + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('success', true, 'sent_count', v_sent_count);
END;
$$;

GRANT EXECUTE ON FUNCTION public.send_tournament_invites(UUID, UUID, UUID[], UUID, TEXT) TO authenticated;

-- 9. Safe Realtime publication registration (skip if already added)
DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'club_posts',
    'club_post_reactions',
    'club_post_comments',
    'club_stories',
    'tournament_invitations'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END $$;
