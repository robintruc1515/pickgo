-- ============================================================================
-- Migration 016: Club Honors, Hero Wall, Trophy Case, Gamification & 5 Roles
-- Safe additive migration: no DROP TABLE, no TRUNCATE, idempotent.
-- ============================================================================

-- 1. Extend public.clubs for Hero Wall
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS cover_url TEXT,
  ADD COLUMN IF NOT EXISTS motto TEXT,
  ADD COLUMN IF NOT EXISTS hero_featured_tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL;

-- 2. Extend public.club_members with functional_role (5 target roles)
ALTER TABLE public.club_members
  ADD COLUMN IF NOT EXISTS functional_role TEXT NOT NULL DEFAULT 'member'
    CHECK (functional_role IN ('owner', 'admin', 'organizer', 'moderator', 'member'));

UPDATE public.club_members
SET functional_role = role::text
WHERE functional_role = 'member'
  AND role::text IN ('owner', 'admin');

-- 3. Tournament Staff table (per-tournament Organizer / Moderator / Referee)
CREATE TABLE IF NOT EXISTS public.tournament_staff (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role          TEXT NOT NULL CHECK (role IN ('organizer', 'moderator', 'referee')),
  assigned_by   UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tournament_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_tournament_staff_user ON public.tournament_staff(user_id);

-- 4. Role Helper Functions (preserving multi-tenant active membership)
CREATE OR REPLACE FUNCTION public.is_club_organizer(p_club_id UUID)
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
      AND status = 'active'
      AND (role IN ('owner', 'admin') OR functional_role IN ('owner', 'admin', 'organizer'))
  );
$$;

CREATE OR REPLACE FUNCTION public.is_club_moderator(p_club_id UUID)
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
      AND status = 'active'
      AND (role IN ('owner', 'admin') OR functional_role IN ('owner', 'admin', 'organizer', 'moderator'))
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_club_organizer(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_club_moderator(UUID) TO authenticated;

-- 5. Extend public.club_badges (6 groups, 4 rarities, points reward)
ALTER TABLE public.club_badges
  ADD COLUMN IF NOT EXISTS badge_group TEXT NOT NULL DEFAULT 'community'
    CHECK (badge_group IN ('champion', 'performance', 'participation', 'community', 'leadership', 'special')),
  ADD COLUMN IF NOT EXISTS rarity TEXT NOT NULL DEFAULT 'common'
    CHECK (rarity IN ('common', 'rare', 'epic', 'legendary')),
  ADD COLUMN IF NOT EXISTS points_reward INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS criteria JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 6. Extend public.player_badges with idempotency
ALTER TABLE public.player_badges
  ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'manual'
    CHECK (source_type IN ('manual', 'tournament', 'activity', 'system')),
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_player_badges_idempotency
  ON public.player_badges (
    club_id,
    player_id,
    badge_id,
    COALESCE(tournament_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(category_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

-- 7. Club Trophies (Single Source of Truth for Trophy Case, Hero Wall & Hall of Fame)
CREATE TABLE IF NOT EXISTS public.club_trophies (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id          UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id    UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  category_id      UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  team_id          UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  placement        SMALLINT NOT NULL CHECK (placement IN (1, 2, 3)),
  team_name        TEXT NOT NULL,
  player_ids       UUID[] NOT NULL DEFAULT '{}',
  season_label     TEXT,
  is_banner_pinned BOOLEAN NOT NULL DEFAULT false,
  awarded_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tournament_id, category_id, placement, team_id)
);

CREATE INDEX IF NOT EXISTS idx_club_trophies_club_awarded
  ON public.club_trophies (club_id, awarded_at DESC);
CREATE INDEX IF NOT EXISTS idx_club_trophies_pinned
  ON public.club_trophies (club_id, is_banner_pinned)
  WHERE is_banner_pinned = true;

-- 8. Gamification (Activity Points & Level — strictly independent from skill_tier/DUPR)
CREATE TABLE IF NOT EXISTS public.club_point_ledger (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id         UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  action_type     TEXT NOT NULL,
  points          INT NOT NULL,
  idempotency_key TEXT NOT NULL,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_club_point_ledger_club_user
  ON public.club_point_ledger (club_id, user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.club_member_gamification (
  club_id       UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  total_points  INT NOT NULL DEFAULT 0,
  current_level INT NOT NULL DEFAULT 1,
  streak_weeks  INT NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, user_id)
);

-- 9. Extend memory_photos for Hero Wall pinning
ALTER TABLE public.memory_photos
  ADD COLUMN IF NOT EXISTS is_pinned_hero BOOLEAN NOT NULL DEFAULT false;

-- 10. Enable RLS & Policies for new tables
ALTER TABLE public.tournament_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_trophies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_point_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_member_gamification ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tournament_staff_select" ON public.tournament_staff;
CREATE POLICY "tournament_staff_select"
  ON public.tournament_staff FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.tournaments t
      WHERE t.id = tournament_id AND public.is_club_member(t.club_id)
    )
  );

DROP POLICY IF EXISTS "tournament_staff_write" ON public.tournament_staff;
CREATE POLICY "tournament_staff_write"
  ON public.tournament_staff FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.tournaments t
      WHERE t.id = tournament_id AND public.is_club_admin(t.club_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tournaments t
      WHERE t.id = tournament_id AND public.is_club_admin(t.club_id)
    )
  );

DROP POLICY IF EXISTS "club_trophies_select" ON public.club_trophies;
CREATE POLICY "club_trophies_select"
  ON public.club_trophies FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "club_trophies_write" ON public.club_trophies;
CREATE POLICY "club_trophies_write"
  ON public.club_trophies FOR ALL TO authenticated
  USING (public.is_club_organizer(club_id))
  WITH CHECK (public.is_club_organizer(club_id));

DROP POLICY IF EXISTS "club_point_ledger_select" ON public.club_point_ledger;
CREATE POLICY "club_point_ledger_select"
  ON public.club_point_ledger FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "club_member_gamification_select" ON public.club_member_gamification;
CREATE POLICY "club_member_gamification_select"
  ON public.club_member_gamification FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));
