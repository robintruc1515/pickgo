-- Migration 076: Composite Performance Indexes for RLS & Hot Queries
-- 100% additive migration (CREATE INDEX IF NOT EXISTS only; no table structure changes).

-- 1. Club membership RLS helpers (is_club_staff / is_club_member) & dashboard lookups
CREATE INDEX IF NOT EXISTS idx_club_members_user_status_club
  ON public.club_members (user_id, status, club_id);

CREATE INDEX IF NOT EXISTS idx_club_members_club_status_role
  ON public.club_members (club_id, status, role);

-- 2. Notification center badge count & inbox list
CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient_read_created
  ON public.user_notifications (recipient_user_id, is_read, created_at DESC);

-- 3. Club feed timeline
CREATE INDEX IF NOT EXISTS idx_club_posts_club_created_active
  ON public.club_posts (club_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- 4. Club chat room messages
CREATE INDEX IF NOT EXISTS idx_club_chat_messages_channel_created
  ON public.club_chat_messages (channel_id, created_at DESC);

-- 5. Tournaments hub & matches schedule
CREATE INDEX IF NOT EXISTS idx_tournaments_club_status_start_date
  ON public.tournaments (club_id, status, start_date DESC);

CREATE INDEX IF NOT EXISTS idx_matches_category_status_scheduled
  ON public.matches (category_id, status, scheduled_time);

CREATE INDEX IF NOT EXISTS idx_matches_tournament_status_scheduled
  ON public.matches (tournament_id, status, scheduled_time);

-- 6. Players lookup by club & profile
CREATE INDEX IF NOT EXISTS idx_players_club_profile
  ON public.players (club_id, profile_id);

CREATE INDEX IF NOT EXISTS idx_players_profile_id
  ON public.players (profile_id)
  WHERE profile_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
