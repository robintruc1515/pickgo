-- ============================================================================
-- Migration 020: Unified PickGo Rank v1.0 Core, Privacy View, Revisions & Outbox
-- Additive-only migration: protects 30-day Sprint operational tables.
-- ============================================================================

-- 1. Retire old 5-level triggers from Migration 019 (unify into Rank Core + Rank Pass)
DROP TRIGGER IF EXISTS trg_award_post_points ON public.club_posts;
DROP TRIGGER IF EXISTS trg_award_story_points ON public.club_stories;
DROP TRIGGER IF EXISTS trg_award_rsvp_points ON public.club_activity_rsvps;

-- 2. Multi-Club Membership History (preserve Career Rank/MMR/Legacy across clubs)
ALTER TABLE public.club_members
  ADD COLUMN IF NOT EXISTS left_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.club_membership_history (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id         UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role            TEXT NOT NULL,
  functional_role TEXT NOT NULL DEFAULT 'member',
  joined_at       TIMESTAMPTZ NOT NULL,
  left_at         TIMESTAMPTZ,
  reason          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_membership_history_user
  ON public.club_membership_history (user_id, joined_at DESC);

-- 3. Players skill_tier / pvna_rating & PII-safe Public View (v_public_players)
ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS skill_tier TEXT,
  ADD COLUMN IF NOT EXISTS pvna_rating NUMERIC(4,2);

CREATE OR REPLACE VIEW public.v_public_players
WITH (security_invoker = true) AS
SELECT
  p.id,
  p.club_id,
  p.profile_id,
  p.name,
  p.gender,
  p.skill_tier,
  p.pvna_rating,
  p.dupr_rating,
  p.created_at
FROM public.players p;

-- 4. Match Score Revisions (for match.corrected audit & reversal)
CREATE TABLE IF NOT EXISTS public.match_score_revisions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id           UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  tournament_id      UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  version            INT NOT NULL,
  previous_scores    JSONB NOT NULL DEFAULT '[]'::jsonb,
  new_scores         JSONB NOT NULL DEFAULT '[]'::jsonb,
  previous_winner_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  new_winner_id      UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  reason             TEXT NOT NULL,
  revised_by         UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_match_score_revisions_match
  ON public.match_score_revisions (match_id, version DESC);

-- 5. Rank Seasons (Asia/Ho_Chi_Minh) & Versioned Rank Definitions (4 branches x 50 levels)
CREATE TABLE IF NOT EXISTS public.rank_seasons (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  start_at       TIMESTAMPTZ NOT NULL,
  end_at         TIMESTAMPTZ NOT NULL,
  timezone       TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('upcoming', 'active', 'locked', 'archived')),
  config_version INT NOT NULL DEFAULT 1,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.rank_seasons (code, name, start_at, end_at, timezone, status, config_version)
VALUES (
  '2026-S1',
  'Mùa Giải 1 — Khởi Động 2026',
  '2026-11-01T00:00:00+07:00',
  '2027-02-28T23:59:59+07:00',
  'Asia/Ho_Chi_Minh',
  'active',
  1
)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.rank_definitions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  config_version INT NOT NULL DEFAULT 1,
  branch         TEXT NOT NULL CHECK (branch IN ('competitive', 'activity', 'contribution', 'collector')),
  level_number   INT NOT NULL CHECK (level_number BETWEEN 1 AND 50),
  tier_name      TEXT NOT NULL,
  division       TEXT NOT NULL CHECK (division IN ('V', 'IV', 'III', 'II', 'I')),
  min_xp         INT NOT NULL,
  UNIQUE (config_version, branch, level_number)
);

-- Seed 4 branches x 50 levels (10 tiers x 5 divisions V->I) for config_version = 1
WITH tiers AS (
  SELECT * FROM (VALUES
    (0, 'Rookie'),
    (1, 'Challenger'),
    (2, 'Contender'),
    (3, 'Vanguard'),
    (4, 'Master'),
    (5, 'Grandmaster'),
    (6, 'Champion'),
    (7, 'Conqueror'),
    (8, 'Immortal'),
    (9, 'Legend')
  ) AS t(tier_idx, tier_name)
),
divs AS (
  SELECT * FROM (VALUES (0, 'V'), (1, 'IV'), (2, 'III'), (3, 'II'), (4, 'I')) AS d(div_idx, division)
),
branches AS (
  SELECT unnest(ARRAY['competitive', 'activity', 'contribution', 'collector']) AS branch
)
INSERT INTO public.rank_definitions (config_version, branch, level_number, tier_name, division, min_xp)
SELECT
  1,
  b.branch,
  (t.tier_idx * 5 + d.div_idx + 1) AS level_number,
  t.tier_name,
  d.division,
  ((t.tier_idx * 5 + d.div_idx) * 100 + (t.tier_idx * 5 + d.div_idx) * (t.tier_idx * 5 + d.div_idx) * 10) AS min_xp
FROM branches b
CROSS JOIN tiers t
CROSS JOIN divs d
ON CONFLICT (config_version, branch, level_number) DO NOTHING;

-- 6. Member Ranks (Hybrid Career + Season) & Append-only XP Ledger
CREATE TABLE IF NOT EXISTS public.member_ranks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  club_id       UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  season_id     UUID REFERENCES public.rank_seasons(id) ON DELETE CASCADE,
  scope         TEXT NOT NULL CHECK (scope IN ('career', 'season')),
  branch        TEXT NOT NULL CHECK (branch IN ('competitive', 'activity', 'contribution', 'collector')),
  total_xp      INT NOT NULL DEFAULT 0,
  current_level INT NOT NULL DEFAULT 1,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_member_ranks_key
  ON public.member_ranks (
    profile_id,
    COALESCE(club_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(season_id, '00000000-0000-0000-0000-000000000000'::uuid),
    scope,
    branch
  );

CREATE TABLE IF NOT EXISTS public.rank_xp_ledger (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id      UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  club_id         UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  season_id       UUID REFERENCES public.rank_seasons(id) ON DELETE SET NULL,
  branch          TEXT NOT NULL CHECK (branch IN ('competitive', 'activity', 'contribution', 'collector')),
  xp_delta        INT NOT NULL,
  event_id        UUID,
  idempotency_key TEXT NOT NULL,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (profile_id, branch, idempotency_key)
);

REVOKE UPDATE, DELETE, TRUNCATE ON public.rank_xp_ledger FROM anon, authenticated;

-- 7. Canonical Event Outbox & Subscriber Idempotency
CREATE TABLE IF NOT EXISTS public.rank_event_outbox (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type      TEXT NOT NULL CHECK (event_type IN (
    'match.verified',
    'match.corrected',
    'tournament.result_verified',
    'attendance.verified',
    'club.contribution.approved',
    'club.membership.changed'
  )),
  aggregate_type  TEXT NOT NULL,
  aggregate_id    UUID NOT NULL,
  club_id         UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id   UUID REFERENCES public.tournaments(id) ON DELETE CASCADE,
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'processed', 'failed')),
  retry_count     INT NOT NULL DEFAULT 0,
  last_error      TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_rank_event_outbox_pending
  ON public.rank_event_outbox (status, created_at ASC)
  WHERE status IN ('pending', 'failed');

CREATE TABLE IF NOT EXISTS public.rank_processed_events (
  event_id        UUID NOT NULL REFERENCES public.rank_event_outbox(id) ON DELETE CASCADE,
  subscriber_name TEXT NOT NULL,
  processed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, subscriber_name)
);

-- 8. Enable RLS (Server-authoritative: read-only for members, writes via SECURITY DEFINER RPCs)
ALTER TABLE public.club_membership_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_score_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rank_seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rank_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_ranks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rank_xp_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rank_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rank_processed_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_membership_history_select" ON public.club_membership_history;
CREATE POLICY "club_membership_history_select" ON public.club_membership_history FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_club_admin(club_id));

DROP POLICY IF EXISTS "match_score_revisions_select" ON public.match_score_revisions;
CREATE POLICY "match_score_revisions_select" ON public.match_score_revisions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.tournaments t
      WHERE t.id = tournament_id AND public.is_club_member(t.club_id)
    )
  );

DROP POLICY IF EXISTS "rank_seasons_select" ON public.rank_seasons;
CREATE POLICY "rank_seasons_select" ON public.rank_seasons FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "rank_definitions_select" ON public.rank_definitions;
CREATE POLICY "rank_definitions_select" ON public.rank_definitions FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "member_ranks_select" ON public.member_ranks;
CREATE POLICY "member_ranks_select" ON public.member_ranks FOR SELECT TO authenticated
  USING (profile_id = auth.uid() OR (club_id IS NOT NULL AND public.is_club_member(club_id)));

DROP POLICY IF EXISTS "rank_xp_ledger_select" ON public.rank_xp_ledger;
CREATE POLICY "rank_xp_ledger_select" ON public.rank_xp_ledger FOR SELECT TO authenticated
  USING (profile_id = auth.uid() OR (club_id IS NOT NULL AND public.is_club_member(club_id)));
