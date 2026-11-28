-- ============================================================================
-- Migration 012: Zalo-Grade Social, Chat, Polls, Mentions & User Profiles
-- Safe additive migration: no DROP TABLE, no TRUNCATE, no club_poll_ballots in Realtime.
-- ============================================================================

-- 1. Extend profiles for Onboarding & Player Profile
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS display_name text,
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS bio text,
  ADD COLUMN IF NOT EXISTS cover_url text,
  ADD COLUMN IF NOT EXISTS dominant_hand text CHECK (dominant_hand IN ('right', 'left')),
  ADD COLUMN IF NOT EXISTS play_style text,
  ADD COLUMN IF NOT EXISTS onboarding_completed_at timestamptz;

-- 2. Public-safe Club Member Profiles View (NO phone / private PII)
CREATE OR REPLACE VIEW public.v_club_member_profiles
WITH (security_invoker = true) AS
SELECT
  cm.club_id,
  cm.user_id,
  cm.role,
  cm.joined_at,
  coalesce(nullif(trim(p.display_name), ''), nullif(trim(p.name), ''), 'Thành viên') AS display_name,
  p.full_name,
  p.avatar_url,
  p.cover_url,
  p.bio,
  p.gender,
  p.dominant_hand,
  p.play_style
FROM public.club_members cm
JOIN public.profiles p ON p.id = cm.user_id;

-- 3. RPC: claim_ghost_player_profile(club_id, player_id)
CREATE OR REPLACE FUNCTION public.claim_ghost_player_profile(
  p_club_id   uuid,
  p_player_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_player record;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_club_member(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_CLUB_MEMBER';
  END IF;

  SELECT * INTO v_player
  FROM public.players
  WHERE id = p_player_id AND club_id = p_club_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;

  IF v_player.profile_id IS NOT NULL AND v_player.profile_id <> auth.uid() THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_CLAIMED';
  END IF;

  UPDATE public.players
  SET profile_id = auth.uid()
  WHERE id = p_player_id;

  RETURN jsonb_build_object('success', true, 'player_id', p_player_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_ghost_player_profile(uuid, uuid) TO authenticated;

-- 4. Zalo-Grade Polls (shared between Feed & Chat)
CREATE TABLE IF NOT EXISTS public.club_polls (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id                  uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  post_id                  uuid REFERENCES public.club_posts(id) ON DELETE CASCADE,
  channel_id               uuid REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  created_by               uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question                 text NOT NULL,
  is_anonymous             boolean NOT NULL DEFAULT false,
  allow_multiple_choices   boolean NOT NULL DEFAULT false,
  allow_add_options        boolean NOT NULL DEFAULT false,
  hide_results_before_vote boolean NOT NULL DEFAULT false,
  closes_at                timestamptz,
  closed_at                timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_poll_choices (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id    uuid NOT NULL REFERENCES public.club_polls(id) ON DELETE CASCADE,
  label      text NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- STRICTLY PRIVATE BALLOTS: never added to supabase_realtime!
CREATE TABLE IF NOT EXISTS public.club_poll_ballots (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id    uuid NOT NULL REFERENCES public.club_polls(id) ON DELETE CASCADE,
  choice_id  uuid NOT NULL REFERENCES public.club_poll_choices(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_club_poll_ballot UNIQUE (poll_id, choice_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_club_polls_club ON public.club_polls(club_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_club_poll_choices_poll ON public.club_poll_choices(poll_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_club_poll_ballots_poll ON public.club_poll_ballots(poll_id, user_id);

ALTER TABLE public.club_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_poll_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_poll_ballots ENABLE ROW LEVEL SECURITY;

CREATE POLICY "club_polls_select_member" ON public.club_polls
  FOR SELECT TO authenticated USING (public.is_club_member(club_id));
CREATE POLICY "club_polls_insert_member" ON public.club_polls
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid() AND public.is_club_member(club_id));
CREATE POLICY "club_polls_update_owner_or_staff" ON public.club_polls
  FOR UPDATE TO authenticated USING (created_by = auth.uid() OR public.is_club_staff(club_id));

CREATE POLICY "club_poll_choices_select_member" ON public.club_poll_choices
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.club_polls p WHERE p.id = poll_id AND public.is_club_member(p.club_id)));
CREATE POLICY "club_poll_choices_insert_allowed" ON public.club_poll_choices
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.club_polls p
      WHERE p.id = poll_id
        AND public.is_club_member(p.club_id)
        AND (p.created_by = auth.uid() OR p.allow_add_options = true OR public.is_club_staff(p.club_id))
    )
  );

-- Anonymous-safe ballot RLS: a user can ONLY read/insert/delete their OWN ballots!
CREATE POLICY "club_poll_ballots_select_own" ON public.club_poll_ballots
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "club_poll_ballots_insert_own" ON public.club_poll_ballots
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.club_polls p WHERE p.id = poll_id AND public.is_club_member(p.club_id))
  );
CREATE POLICY "club_poll_ballots_delete_own" ON public.club_poll_ballots
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- RPC: get_club_poll_summary (hides voter identities when is_anonymous = true)
CREATE OR REPLACE FUNCTION public.get_club_poll_summary(p_poll_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_poll        record;
  v_my_choices  uuid[];
  v_has_voted   boolean := false;
  v_is_closed   boolean := false;
  v_hide_counts boolean := false;
  v_choices     jsonb;
BEGIN
  SELECT * INTO v_poll FROM public.club_polls WHERE id = p_poll_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POLL_NOT_FOUND';
  END IF;

  IF auth.uid() IS NULL OR NOT public.is_club_member(v_poll.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_CLUB_MEMBER';
  END IF;

  SELECT coalesce(array_agg(choice_id), '{}'::uuid[])
  INTO v_my_choices
  FROM public.club_poll_ballots
  WHERE poll_id = p_poll_id AND user_id = auth.uid() AND is_active = true;

  v_has_voted := coalesce(array_length(v_my_choices, 1), 0) > 0;
  v_is_closed := (v_poll.closed_at IS NOT NULL) OR (v_poll.closes_at IS NOT NULL AND v_poll.closes_at <= now());
  v_hide_counts := v_poll.hide_results_before_vote AND (NOT v_has_voted) AND (NOT v_is_closed);

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'label', c.label,
      'sort_order', c.sort_order,
      'vote_count', CASE
        WHEN v_hide_counts THEN NULL
        ELSE (SELECT count(*)::int FROM public.club_poll_ballots b WHERE b.choice_id = c.id AND b.is_active = true)
      END,
      'voters', CASE
        WHEN v_poll.is_anonymous OR v_hide_counts THEN '[]'::jsonb
        ELSE coalesce((
          SELECT jsonb_agg(
            jsonb_build_object(
              'user_id', pr.id,
              'display_name', coalesce(nullif(trim(pr.display_name), ''), nullif(trim(pr.name), ''), 'Thành viên'),
              'avatar_url', pr.avatar_url
            )
          )
          FROM public.club_poll_ballots b
          JOIN public.profiles pr ON pr.id = b.user_id
          WHERE b.choice_id = c.id AND b.is_active = true
        ), '[]'::jsonb)
      END
    ) ORDER BY c.sort_order, c.created_at
  ), '[]'::jsonb)
  INTO v_choices
  FROM public.club_poll_choices c
  WHERE c.poll_id = p_poll_id;

  RETURN jsonb_build_object(
    'poll', jsonb_build_object(
      'id', v_poll.id,
      'club_id', v_poll.club_id,
      'created_by', v_poll.created_by,
      'question', v_poll.question,
      'is_anonymous', v_poll.is_anonymous,
      'allow_multiple_choices', v_poll.allow_multiple_choices,
      'allow_add_options', v_poll.allow_add_options,
      'hide_results_before_vote', v_poll.hide_results_before_vote,
      'closes_at', v_poll.closes_at,
      'closed_at', v_poll.closed_at,
      'is_closed', v_is_closed
    ),
    'has_voted', v_has_voted,
    'my_choice_ids', to_jsonb(v_my_choices),
    'choices', v_choices
  );
END;
$$;

-- RPC: cast_club_poll_vote
CREATE OR REPLACE FUNCTION public.cast_club_poll_vote(
  p_poll_id    uuid,
  p_choice_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_poll record;
  v_cid  uuid;
BEGIN
  SELECT * INTO v_poll FROM public.club_polls WHERE id = p_poll_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POLL_NOT_FOUND';
  END IF;

  IF auth.uid() IS NULL OR NOT public.is_club_member(v_poll.club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_CLUB_MEMBER';
  END IF;

  IF v_poll.closed_at IS NOT NULL OR (v_poll.closes_at IS NOT NULL AND v_poll.closes_at <= now()) THEN
    RAISE EXCEPTION 'POLL_CLOSED';
  END IF;

  IF NOT v_poll.allow_multiple_choices AND coalesce(array_length(p_choice_ids, 1), 0) > 1 THEN
    RAISE EXCEPTION 'MULTIPLE_CHOICES_NOT_ALLOWED';
  END IF;

  UPDATE public.club_poll_ballots
  SET is_active = false
  WHERE poll_id = p_poll_id AND user_id = auth.uid();

  IF p_choice_ids IS NOT NULL THEN
    FOREACH v_cid IN ARRAY p_choice_ids
    LOOP
      INSERT INTO public.club_poll_ballots (poll_id, choice_id, user_id, is_active)
      VALUES (p_poll_id, v_cid, auth.uid(), true)
      ON CONFLICT (poll_id, choice_id, user_id)
      DO UPDATE SET is_active = true;
    END LOOP;
  END IF;

  RETURN public.get_club_poll_summary(p_poll_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_club_poll_summary(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cast_club_poll_vote(uuid, uuid[]) TO authenticated;

-- 5. Chat Enhancements: media_group, poll_card, recall, reactions, max-3 pins
ALTER TABLE public.club_chat_messages
  ADD COLUMN IF NOT EXISTS is_recalled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS recalled_at timestamptz,
  ADD COLUMN IF NOT EXISTS poll_id uuid REFERENCES public.club_polls(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.club_chat_message_media (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id   uuid NOT NULL REFERENCES public.club_chat_messages(id) ON DELETE CASCADE,
  channel_id   uuid NOT NULL REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  club_id      uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  sort_order   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_chat_message_reactions (
  message_id uuid NOT NULL REFERENCES public.club_chat_messages(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji      text NOT NULL CHECK (emoji IN ('like', 'love', 'haha', 'wow', 'sad', 'fire', 'trophy')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.club_chat_pins (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id uuid NOT NULL REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  club_id    uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.club_chat_messages(id) ON DELETE CASCADE,
  poll_id    uuid REFERENCES public.club_polls(id) ON DELETE CASCADE,
  pinned_by  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Trigger: max 3 pins per channel -> MAX_PINS_REACHED
CREATE OR REPLACE FUNCTION public.enforce_max_3_chat_pins()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*)::int INTO v_count
  FROM public.club_chat_pins
  WHERE channel_id = NEW.channel_id;

  IF v_count >= 3 THEN
    RAISE EXCEPTION 'MAX_PINS_REACHED';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_enforce_max_3_chat_pins
  BEFORE INSERT ON public.club_chat_pins
  FOR EACH ROW EXECUTE FUNCTION public.enforce_max_3_chat_pins();

ALTER TABLE public.club_chat_message_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_pins ENABLE ROW LEVEL SECURITY;

CREATE POLICY "chat_media_select_member" ON public.club_chat_message_media
  FOR SELECT TO authenticated USING (public.is_club_member(club_id));
CREATE POLICY "chat_media_insert_member" ON public.club_chat_message_media
  FOR INSERT TO authenticated WITH CHECK (public.is_club_member(club_id));

CREATE POLICY "chat_reactions_member" ON public.club_chat_message_reactions
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.club_chat_messages m WHERE m.id = message_id AND public.is_club_member(m.club_id)))
  WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.club_chat_messages m WHERE m.id = message_id AND public.is_club_member(m.club_id)));

CREATE POLICY "chat_pins_select_member" ON public.club_chat_pins
  FOR SELECT TO authenticated USING (public.is_club_member(club_id));
CREATE POLICY "chat_pins_write_staff_or_member" ON public.club_chat_pins
  FOR INSERT TO authenticated WITH CHECK (pinned_by = auth.uid() AND public.is_club_member(club_id));
CREATE POLICY "chat_pins_delete_staff_or_pinner" ON public.club_chat_pins
  FOR DELETE TO authenticated USING (pinned_by = auth.uid() OR public.is_club_staff(club_id));

-- RPC: recall_club_chat_message
CREATE OR REPLACE FUNCTION public.recall_club_chat_message(p_message_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_msg record;
BEGIN
  SELECT * INTO v_msg FROM public.club_chat_messages WHERE id = p_message_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MESSAGE_NOT_FOUND';
  END IF;

  IF auth.uid() IS NULL OR (v_msg.sender_user_id <> auth.uid() AND NOT public.is_club_staff(v_msg.club_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN_RECALL';
  END IF;

  UPDATE public.club_chat_messages
  SET is_recalled = true,
      recalled_at = now(),
      content = 'Tin nhắn đã được thu hồi'
  WHERE id = p_message_id;

  RETURN jsonb_build_object('success', true, 'message_id', p_message_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.recall_club_chat_message(uuid) TO authenticated;

-- 6. Unified @mentions table (only staff can set is_mention_all = true)
CREATE TABLE IF NOT EXISTS public.club_mentions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id           uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  source_type       text NOT NULL CHECK (source_type IN ('post', 'comment', 'chat')),
  source_id         uuid NOT NULL,
  mentioned_user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_mention_all    boolean NOT NULL DEFAULT false,
  created_by        uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_read           boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_mentions_target ON public.club_mentions(club_id, mentioned_user_id, is_read);

ALTER TABLE public.club_mentions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "club_mentions_select" ON public.club_mentions
  FOR SELECT TO authenticated
  USING (
    mentioned_user_id = auth.uid()
    OR created_by = auth.uid()
    OR (is_mention_all = true AND public.is_club_member(club_id))
  );

CREATE POLICY "club_mentions_insert_strict_all" ON public.club_mentions
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND public.is_club_member(club_id)
    AND (is_mention_all = false OR public.is_club_staff(club_id))
  );

CREATE POLICY "club_mentions_update_own_read" ON public.club_mentions
  FOR UPDATE TO authenticated
  USING (mentioned_user_id = auth.uid() OR (is_mention_all = true AND public.is_club_member(club_id)));
