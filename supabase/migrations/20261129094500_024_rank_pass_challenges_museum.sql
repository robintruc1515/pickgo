-- ============================================================================
-- Migration 024: Rank Pass (30 Levels Free Track), Club Challenges & Museum
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.rank_pass_seasons (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code      TEXT NOT NULL UNIQUE,
  name      TEXT NOT NULL,
  max_level INT NOT NULL DEFAULT 30 CHECK (max_level BETWEEN 10 AND 50),
  start_at  TIMESTAMPTZ NOT NULL,
  end_at    TIMESTAMPTZ NOT NULL,
  timezone  TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  status    TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.rank_pass_seasons (code, name, max_level, start_at, end_at, timezone, status)
VALUES (
  '2026-PASS-S1',
  'PickGo Rank Pass — Mùa 1 (30 Cấp Miễn Phí)',
  30,
  '2026-11-01T00:00:00+07:00',
  '2027-02-28T23:59:59+07:00',
  'Asia/Ho_Chi_Minh',
  'active'
)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.rank_pass_progress (
  pass_season_id UUID NOT NULL REFERENCES public.rank_pass_seasons(id) ON DELETE CASCADE,
  profile_id     UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pass_xp        INT NOT NULL DEFAULT 0,
  current_level  INT NOT NULL DEFAULT 1,
  claimed_levels INT[] NOT NULL DEFAULT '{}',
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pass_season_id, profile_id)
);

CREATE TABLE IF NOT EXISTS public.club_challenges (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id        UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  title          TEXT NOT NULL,
  description    TEXT,
  metric_type    TEXT NOT NULL DEFAULT 'rsvps' CHECK (metric_type IN ('matches', 'rsvps', 'posts', 'wins')),
  target_value   INT NOT NULL DEFAULT 20,
  current_value  INT NOT NULL DEFAULT 0,
  reward_pass_xp INT NOT NULL DEFAULT 50,
  start_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  end_at         TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  created_by     UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Extend memory_photos for short video & moderation
ALTER TABLE public.memory_photos
  ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video')),
  ADD COLUMN IF NOT EXISTS duration_sec INT,
  ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('pending', 'approved', 'rejected'));

ALTER TABLE public.rank_pass_seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rank_pass_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_challenges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rank_pass_seasons_select" ON public.rank_pass_seasons;
CREATE POLICY "rank_pass_seasons_select" ON public.rank_pass_seasons FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "rank_pass_progress_select" ON public.rank_pass_progress;
CREATE POLICY "rank_pass_progress_select" ON public.rank_pass_progress FOR SELECT TO authenticated
  USING (profile_id = auth.uid());

DROP POLICY IF EXISTS "club_challenges_select" ON public.club_challenges;
CREATE POLICY "club_challenges_select" ON public.club_challenges FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "club_challenges_write" ON public.club_challenges;
CREATE POLICY "club_challenges_write" ON public.club_challenges FOR ALL TO authenticated
  USING (public.is_club_organizer(club_id))
  WITH CHECK (public.is_club_organizer(club_id));
