-- ============================================================================
-- Migration 022: Unified Achievements, Hall Records, Nominations & Titles
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.achievement_rules (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id    UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  badge_id   UUID NOT NULL REFERENCES public.club_badges(id) ON DELETE CASCADE,
  rule_type  TEXT NOT NULL,
  threshold  INT NOT NULL DEFAULT 1,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.achievement_progress (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id       UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id     UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  badge_id      UUID NOT NULL REFERENCES public.club_badges(id) ON DELETE CASCADE,
  current_value INT NOT NULL DEFAULT 0,
  target_value  INT NOT NULL DEFAULT 1,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, player_id, badge_id)
);

CREATE TABLE IF NOT EXISTS public.member_titles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id         UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  profile_id      UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title_text      TEXT NOT NULL,
  source_badge_id UUID REFERENCES public.club_badges(id) ON DELETE SET NULL,
  is_equipped     BOOLEAN NOT NULL DEFAULT false,
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, profile_id, title_text)
);

CREATE TABLE IF NOT EXISTS public.hall_records (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id          UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  record_key       TEXT NOT NULL,
  title            TEXT NOT NULL,
  holder_name      TEXT NOT NULL,
  holder_player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
  metric_value     TEXT NOT NULL,
  tournament_id    UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  recorded_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, record_key)
);

CREATE TABLE IF NOT EXISTS public.hall_nominations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id           UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  nominee_player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  nominated_by      UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  reason            TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by       UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.achievement_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.achievement_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_titles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hall_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hall_nominations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "achievement_rules_select" ON public.achievement_rules;
CREATE POLICY "achievement_rules_select" ON public.achievement_rules FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "achievement_progress_select" ON public.achievement_progress;
CREATE POLICY "achievement_progress_select" ON public.achievement_progress FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "member_titles_select" ON public.member_titles;
CREATE POLICY "member_titles_select" ON public.member_titles FOR SELECT TO authenticated
  USING (public.is_club_member(club_id) OR profile_id = auth.uid());

DROP POLICY IF EXISTS "hall_records_select" ON public.hall_records;
CREATE POLICY "hall_records_select" ON public.hall_records FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "hall_records_write" ON public.hall_records;
CREATE POLICY "hall_records_write" ON public.hall_records FOR ALL TO authenticated
  USING (public.is_club_organizer(club_id))
  WITH CHECK (public.is_club_organizer(club_id));

DROP POLICY IF EXISTS "hall_nominations_select" ON public.hall_nominations;
CREATE POLICY "hall_nominations_select" ON public.hall_nominations FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

DROP POLICY IF EXISTS "hall_nominations_insert" ON public.hall_nominations;
CREATE POLICY "hall_nominations_insert" ON public.hall_nominations FOR INSERT TO authenticated
  WITH CHECK (nominated_by = auth.uid() AND public.is_club_member(club_id));

DROP POLICY IF EXISTS "hall_nominations_update" ON public.hall_nominations;
CREATE POLICY "hall_nominations_update" ON public.hall_nominations FOR UPDATE TO authenticated
  USING (public.is_club_organizer(club_id));
