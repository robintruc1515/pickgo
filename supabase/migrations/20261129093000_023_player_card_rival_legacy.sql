-- ============================================================================
-- Migration 023: Player Ratings (Shadow MMR), Rival/Partnership, Legacy & Card
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.player_ratings (
  player_id       UUID PRIMARY KEY REFERENCES public.players(id) ON DELETE CASCADE,
  profile_id      UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  club_id         UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  season_mmr      INT NOT NULL DEFAULT 1000,
  career_mmr      INT NOT NULL DEFAULT 1000,
  matches_counted INT NOT NULL DEFAULT 0,
  is_shadow_mode  BOOLEAN NOT NULL DEFAULT true,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rivalry_pair_stats (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id        UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_a_id    UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  player_b_id    UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  matches_played INT NOT NULL DEFAULT 0,
  wins_a         INT NOT NULL DEFAULT 0,
  wins_b         INT NOT NULL DEFAULT 0,
  last_match_at  TIMESTAMPTZ,
  CHECK (player_a_id < player_b_id),
  UNIQUE (player_a_id, player_b_id)
);

CREATE TABLE IF NOT EXISTS public.partnership_stats (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id          UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_a_id      UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  player_b_id      UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  matches_together INT NOT NULL DEFAULT 0,
  wins_together    INT NOT NULL DEFAULT 0,
  last_match_at    TIMESTAMPTZ,
  CHECK (player_a_id < player_b_id),
  UNIQUE (player_a_id, player_b_id)
);

CREATE TABLE IF NOT EXISTS public.legacy_entries (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id  UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  club_id     UUID REFERENCES public.clubs(id) ON DELETE SET NULL,
  entry_type  TEXT NOT NULL CHECK (entry_type IN ('club_joined', 'tournament_podium', 'rank_milestone', 'title_earned', 'club_milestone')),
  title       TEXT NOT NULL,
  subtitle    TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_legacy_entries_profile
  ON public.legacy_entries (profile_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.player_cards (
  profile_id     UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  variant        TEXT NOT NULL DEFAULT 'classic' CHECK (variant IN ('classic', 'neon', 'gold', 'emerald', 'minimal')),
  privacy_level  TEXT NOT NULL DEFAULT 'club_only' CHECK (privacy_level IN ('club_only', 'private', 'public')),
  featured_title TEXT,
  share_slug     TEXT UNIQUE,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.player_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rivalry_pair_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partnership_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legacy_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_cards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "player_ratings_select" ON public.player_ratings;
CREATE POLICY "player_ratings_select" ON public.player_ratings FOR SELECT TO authenticated
  USING (
    profile_id = auth.uid()
    OR (is_shadow_mode = false AND public.is_club_member(club_id))
    OR public.is_club_admin(club_id)
  );

DROP POLICY IF EXISTS "rivalry_pair_stats_select" ON public.rivalry_pair_stats;
CREATE POLICY "rivalry_pair_stats_select" ON public.rivalry_pair_stats FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "partnership_stats_select" ON public.partnership_stats;
CREATE POLICY "partnership_stats_select" ON public.partnership_stats FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "legacy_entries_select" ON public.legacy_entries;
CREATE POLICY "legacy_entries_select" ON public.legacy_entries FOR SELECT TO authenticated
  USING (profile_id = auth.uid() OR (club_id IS NOT NULL AND public.is_club_member(club_id)));

DROP POLICY IF EXISTS "player_cards_select" ON public.player_cards;
CREATE POLICY "player_cards_select" ON public.player_cards FOR SELECT TO authenticated
  USING (
    profile_id = auth.uid()
    OR privacy_level = 'public'
    OR (
      privacy_level = 'club_only'
      AND EXISTS (
        SELECT 1 FROM public.club_members cm1
        JOIN public.club_members cm2 ON cm1.club_id = cm2.club_id
        WHERE cm1.user_id = auth.uid() AND cm1.status = 'active'
          AND cm2.user_id = player_cards.profile_id AND cm2.status = 'active'
      )
    )
  );

DROP POLICY IF EXISTS "player_cards_upsert_self" ON public.player_cards;
CREATE POLICY "player_cards_upsert_self" ON public.player_cards FOR ALL TO authenticated
  USING (profile_id = auth.uid())
  WITH CHECK (profile_id = auth.uid());
