-- Migration 044: PickGo Titles v1.0 + Honor Reveal + Avatar Frames + 3-Tier Privacy (ADR-15 -> ADR-18)
-- 100% additive-only. Reuses public.audit_logs (entity_id UUID), public.club_event_outbox, and achievement-evidence bucket.

-- 1. Extend club_membership_permissions CHECK constraint with 6 PickGo Titles v1.0 permissions (ADR-16)
ALTER TABLE public.club_membership_permissions
  DROP CONSTRAINT IF EXISTS club_membership_permissions_permission_key_check;

ALTER TABLE public.club_membership_permissions
  ADD CONSTRAINT club_membership_permissions_permission_key_check
  CHECK (permission_key IN (
    'create_achievement_on_behalf',
    'verify_achievement',
    'configure_award_catalog',
    'approve_recognition',
    'confirm_award_grant',
    'title.catalog.manage',
    'title.nominate',
    'title.verify',
    'title.award',
    'title.revoke',
    'title.visibility.manage'
  ));

-- 2. Avatar Frame Definitions (ADR-18)
CREATE TABLE IF NOT EXISTS public.avatar_frame_definitions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key            TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  description    TEXT,
  rarity         TEXT NOT NULL CHECK (rarity IN ('common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic')),
  theme_style    TEXT NOT NULL DEFAULT 'nordic_pine',
  css_ring_class TEXT NOT NULL,
  badge_icon     TEXT,
  active         BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.avatar_frame_definitions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "avatar_frame_definitions_select" ON public.avatar_frame_definitions;
CREATE POLICY "avatar_frame_definitions_select"
  ON public.avatar_frame_definitions FOR SELECT TO authenticated
  USING (active = true);

-- 3. Title Definitions (Global + Club Titles, 6-tier Rarity, ADR-15)
CREATE TABLE IF NOT EXISTS public.title_definitions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key                   TEXT NOT NULL,
  club_id               UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  scope_type            TEXT NOT NULL CHECK (scope_type IN ('global', 'club')),
  name                  TEXT NOT NULL,
  description           TEXT,
  category              TEXT NOT NULL CHECK (category IN ('champion', 'tournament', 'performance', 'milestone', 'social_club', 'legacy')),
  rarity                TEXT NOT NULL CHECK (rarity IN ('common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic')),
  progression_type      TEXT NOT NULL DEFAULT 'unique' CHECK (progression_type IN ('progressive', 'unique', 'seasonal_permanent', 'legacy')),
  unlock_mode           TEXT NOT NULL DEFAULT 'hybrid' CHECK (unlock_mode IN ('automatic', 'manual', 'hybrid')),
  icon_asset            TEXT,
  reward_frame_id       UUID REFERENCES public.avatar_frame_definitions(id) ON DELETE SET NULL,
  dual_control_required BOOLEAN NOT NULL DEFAULT false,
  active                BOOLEAN NOT NULL DEFAULT true,
  definition_version    INTEGER NOT NULL DEFAULT 1,
  legacy_club_badge_id  UUID REFERENCES public.club_badges(id) ON DELETE SET NULL,
  created_by            UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_title_definitions_scope_key
  ON public.title_definitions (COALESCE(club_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

CREATE INDEX IF NOT EXISTS idx_title_definitions_club
  ON public.title_definitions (club_id, active) WHERE club_id IS NOT NULL;

ALTER TABLE public.title_definitions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "title_definitions_select" ON public.title_definitions;
CREATE POLICY "title_definitions_select"
  ON public.title_definitions FOR SELECT TO authenticated
  USING (
    scope_type = 'global'
    OR EXISTS (
      SELECT 1 FROM public.club_members cm
      WHERE cm.club_id = title_definitions.club_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
    )
  );

DROP POLICY IF EXISTS "title_definitions_club_insert" ON public.title_definitions;
CREATE POLICY "title_definitions_club_insert"
  ON public.title_definitions FOR INSERT TO authenticated
  WITH CHECK (
    scope_type = 'club'
    AND club_id IS NOT NULL
    AND public.has_club_permission(club_id, 'title.catalog.manage')
  );

DROP POLICY IF EXISTS "title_definitions_club_update" ON public.title_definitions;
CREATE POLICY "title_definitions_club_update"
  ON public.title_definitions FOR UPDATE TO authenticated
  USING (
    scope_type = 'club'
    AND club_id IS NOT NULL
    AND public.has_club_permission(club_id, 'title.catalog.manage')
  );

-- 4. Title Levels (Progressive Bronze/Silver/Gold/Diamond)
CREATE TABLE IF NOT EXISTS public.title_levels (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_definition_id UUID NOT NULL REFERENCES public.title_definitions(id) ON DELETE CASCADE,
  level_key           TEXT NOT NULL,
  level_order         SMALLINT NOT NULL,
  threshold_config    JSONB NOT NULL DEFAULT '{}'::jsonb,
  rarity_override     TEXT CHECK (rarity_override IN ('common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic')),
  UNIQUE (title_definition_id, level_key),
  UNIQUE (title_definition_id, level_order)
);

ALTER TABLE public.title_levels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "title_levels_select" ON public.title_levels;
CREATE POLICY "title_levels_select" ON public.title_levels FOR SELECT TO authenticated USING (true);

-- 5. Title Rule Versions (Declarative JSON Whitelist, ADR-17)
CREATE TABLE IF NOT EXISTS public.title_rule_versions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_definition_id UUID NOT NULL REFERENCES public.title_definitions(id) ON DELETE CASCADE,
  version             INTEGER NOT NULL DEFAULT 1,
  rule_json           JSONB NOT NULL,
  effective_from      TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_to        TIMESTAMPTZ,
  created_by          UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (title_definition_id, version)
);

ALTER TABLE public.title_rule_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "title_rule_versions_select" ON public.title_rule_versions;
CREATE POLICY "title_rule_versions_select" ON public.title_rule_versions FOR SELECT TO authenticated USING (true);

-- 6. Title Awards (Permanent Ownership, Append-Only Revoke/Supersede)
CREATE TABLE IF NOT EXISTS public.title_awards (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id           UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  title_definition_id UUID NOT NULL REFERENCES public.title_definitions(id) ON DELETE RESTRICT,
  title_level_id      UUID REFERENCES public.title_levels(id) ON DELETE SET NULL,
  scope_type          TEXT NOT NULL CHECK (scope_type IN ('global', 'club')),
  club_id             UUID REFERENCES public.clubs(id) ON DELETE SET NULL,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'needs_evidence', 'approved', 'rejected', 'revoked', 'superseded')),
  visibility          TEXT NOT NULL DEFAULT 'inherit' CHECK (visibility IN ('inherit', 'public', 'club_only', 'private')),
  reason              TEXT,
  awarded_at          TIMESTAMPTZ,
  source_event_id     TEXT,
  evidence_ref        TEXT,
  idempotency_key     TEXT UNIQUE,
  awarded_by          UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by         UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  membership_snapshot JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_title_awards_player ON public.title_awards (player_id, status);
CREATE INDEX IF NOT EXISTS idx_title_awards_club ON public.title_awards (club_id, status) WHERE club_id IS NOT NULL;

ALTER TABLE public.title_awards ENABLE ROW LEVEL SECURITY;

-- 7. Title Award History (Append-Only Audit Trail for Tier/Status Changes)
CREATE TABLE IF NOT EXISTS public.title_award_history (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_award_id UUID NOT NULL REFERENCES public.title_awards(id) ON DELETE CASCADE,
  action         TEXT NOT NULL CHECK (action IN ('nominated', 'approved', 'rejected', 'needs_evidence', 'revoked', 'superseded', 'upgraded')),
  previous_state TEXT,
  new_state      TEXT NOT NULL,
  reason         TEXT,
  actor_id       UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.title_award_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "title_award_history_select" ON public.title_award_history;
CREATE POLICY "title_award_history_select"
  ON public.title_award_history FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.title_awards ta
      JOIN public.players p ON p.id = ta.player_id
      WHERE ta.id = title_award_history.title_award_id
        AND (
          p.profile_id = auth.uid()
          OR (ta.club_id IS NOT NULL AND public.has_club_permission(ta.club_id, 'title.verify'))
        )
    )
  );

-- 8. Title Evidence Links (Private by Default, ADR-13)
CREATE TABLE IF NOT EXISTS public.title_evidence_links (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_award_id UUID NOT NULL REFERENCES public.title_awards(id) ON DELETE CASCADE,
  storage_bucket TEXT NOT NULL DEFAULT 'achievement-evidence',
  evidence_ref   TEXT NOT NULL,
  evidence_type  TEXT NOT NULL DEFAULT 'image',
  visibility     TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'club_only', 'public')),
  uploaded_by    UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.title_evidence_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "title_evidence_links_select" ON public.title_evidence_links;
CREATE POLICY "title_evidence_links_select"
  ON public.title_evidence_links FOR SELECT TO authenticated
  USING (
    uploaded_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.title_awards ta
      JOIN public.players p ON p.id = ta.player_id
      WHERE ta.id = title_evidence_links.title_award_id
        AND (
          p.profile_id = auth.uid()
          OR (ta.club_id IS NOT NULL AND public.has_club_permission(ta.club_id, 'title.verify'))
        )
    )
  );

-- 9. Title Progress Projection
CREATE TABLE IF NOT EXISTS public.title_progress (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id           UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  title_definition_id UUID NOT NULL REFERENCES public.title_definitions(id) ON DELETE CASCADE,
  current_value       INTEGER NOT NULL DEFAULT 0,
  target_value        INTEGER NOT NULL DEFAULT 1,
  projection_version  INTEGER NOT NULL DEFAULT 1,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (player_id, title_definition_id)
);

ALTER TABLE public.title_progress ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "title_progress_select" ON public.title_progress;
CREATE POLICY "title_progress_select"
  ON public.title_progress FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = title_progress.player_id AND p.profile_id = auth.uid()
    )
  );

-- 10. Title Notifications (with celebrated_at for 1-time Honor Reveal — ADR-18)
CREATE TABLE IF NOT EXISTS public.title_notifications (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id      UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  title_award_id UUID NOT NULL REFERENCES public.title_awards(id) ON DELETE CASCADE,
  channel        TEXT NOT NULL DEFAULT 'in_app',
  delivered_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  celebrated_at  TIMESTAMPTZ,
  UNIQUE (player_id, title_award_id, channel)
);

ALTER TABLE public.title_notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "title_notifications_select" ON public.title_notifications;
CREATE POLICY "title_notifications_select"
  ON public.title_notifications FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = title_notifications.player_id AND p.profile_id = auth.uid()
    )
  );

-- 11. Title Club Links (Soft link between Title Awards and Club Recognitions v1.2 — ADR-15)
CREATE TABLE IF NOT EXISTS public.title_club_links (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_award_id      UUID NOT NULL REFERENCES public.title_awards(id) ON DELETE CASCADE,
  club_id             UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  club_recognition_id UUID REFERENCES public.club_recognitions(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (title_award_id, club_id)
);

ALTER TABLE public.title_club_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "title_club_links_select" ON public.title_club_links;
CREATE POLICY "title_club_links_select"
  ON public.title_club_links FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.club_members cm
      WHERE cm.club_id = title_club_links.club_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
    )
  );

-- 12. Player Unlocked Frames (Anchored on player_id for Ghost Player inheritance — ADR-18)
CREATE TABLE IF NOT EXISTS public.player_unlocked_frames (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id       UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  frame_id        UUID NOT NULL REFERENCES public.avatar_frame_definitions(id) ON DELETE CASCADE,
  source_award_id UUID REFERENCES public.title_awards(id) ON DELETE SET NULL,
  unlocked_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (player_id, frame_id)
);

ALTER TABLE public.player_unlocked_frames ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "player_unlocked_frames_select" ON public.player_unlocked_frames;
CREATE POLICY "player_unlocked_frames_select"
  ON public.player_unlocked_frames FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = player_unlocked_frames.player_id AND p.profile_id = auth.uid()
    )
  );

-- 13. Additive columns on club_award_grants and profiles (Opt-in Public Trophy Cabinet — ADR-18)
ALTER TABLE public.club_award_grants
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'inherit'
  CHECK (visibility IN ('inherit', 'public', 'club_only', 'private'));

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS equipped_frame_id UUID REFERENCES public.avatar_frame_definitions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS featured_title_award_id UUID REFERENCES public.title_awards(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS trophy_cabinet_visibility TEXT NOT NULL DEFAULT 'club_only'
  CHECK (trophy_cabinet_visibility IN ('public', 'club_only', 'private'));

-- 14. 3-Tier Privacy RLS on title_awards (Owner / Active Club Co-Member / Opt-in Public)
DROP POLICY IF EXISTS "title_awards_select" ON public.title_awards;
CREATE POLICY "title_awards_select"
  ON public.title_awards FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = title_awards.player_id AND p.profile_id = auth.uid()
    )
    OR (
      title_awards.club_id IS NOT NULL
      AND public.has_club_permission(title_awards.club_id, 'title.verify')
    )
    OR (
      title_awards.status = 'approved'
      AND (
        EXISTS (
          SELECT 1
          FROM public.players p
          JOIN public.profiles pr ON pr.id = p.profile_id
          WHERE p.id = title_awards.player_id
            AND (
              (
                pr.trophy_cabinet_visibility = 'public'
                AND title_awards.visibility IN ('inherit', 'public')
              )
              OR (
                title_awards.visibility IN ('inherit', 'club_only', 'public')
                AND pr.trophy_cabinet_visibility IN ('club_only', 'public')
                AND EXISTS (
                  SELECT 1
                  FROM public.club_members cm_owner
                  JOIN public.club_members cm_viewer ON cm_viewer.club_id = cm_owner.club_id
                  WHERE cm_owner.user_id = p.profile_id
                    AND cm_owner.status = 'active'
                    AND cm_viewer.user_id = auth.uid()
                    AND cm_viewer.status = 'active'
                    AND (title_awards.club_id IS NULL OR title_awards.club_id = cm_owner.club_id)
                )
              )
            )
        )
      )
    )
  );

-- 15. Seed 6 Nordic Sporty Christmas Avatar Frames (1 per Rarity)
INSERT INTO public.avatar_frame_definitions (key, name, description, rarity, theme_style, css_ring_class, badge_icon)
VALUES
  ('frame_common_pine', 'Vòng Thông Bắc Âu', 'Khung viền Nordic Pine cho người mới nhập cuộc.', 'common', 'nordic_pine', 'ring-2 ring-[#165B43] ring-offset-2 ring-offset-white', '🌲'),
  ('frame_uncommon_frost', 'Băng Giá Sân Đấu', 'Ánh bạc sương mai cho VĐV năng nổ.', 'uncommon', 'nordic_frost', 'ring-[3px] ring-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.35)]', '❄️'),
  ('frame_rare_gold_laurel', 'Nguyệt Quế Vàng Champagne', 'Viền vàng Champagne Gold vinh danh thành tích nổi bật.', 'rare', 'champagne_gold', 'ring-[3px] ring-[#C9A227] shadow-[0_0_14px_rgba(201,162,39,0.45)]', '🏅'),
  ('frame_epic_crimson_ribbon', 'Dải Băng Đỏ Giáng Sinh', 'Viền Crimson Sporty nổi bật của nhà chinh phục.', 'epic', 'crimson_ribbon', 'ring-[3px] ring-[#C81E3A] shadow-[0_0_16px_rgba(200,30,58,0.45)]', '🎖️'),
  ('frame_legendary_nordic_crown', 'Vương Miện Bắc Âu', 'Hào quang Vàng Hoàng Gia dành cho nhà vô địch.', 'legendary', 'nordic_crown', 'ring-4 ring-[#C9A227] shadow-[0_0_20px_rgba(201,162,39,0.65)]', '👑'),
  ('frame_mythic_aurora_star', 'Cực Quang Huyền Thoại', 'Khung hào quang đa sắc Mythic hiếm có trên toàn hệ thống.', 'mythic', 'aurora_mythic', 'ring-4 ring-amber-400 shadow-[0_0_24px_rgba(245,158,11,0.75)]', '✨')
ON CONFLICT (key) DO NOTHING;

-- 16. Seed 14 MVP PickGo Titles (Global + Club) + Declarative Rule Versions
WITH seeded AS (
  INSERT INTO public.title_definitions (key, scope_type, name, description, category, rarity, progression_type, unlock_mode, icon_asset, reward_frame_id)
  VALUES
    ('first_win', 'global', 'First Victory', 'Chiến thắng trận đấu hợp lệ đầu tiên trên PickGo.', 'milestone', 'common', 'unique', 'automatic', '🎯', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_common_pine')),
    ('matches_10', 'global', 'Rookie Competitor', 'Hoàn thành 10 trận đấu hợp lệ.', 'milestone', 'common', 'progressive', 'automatic', '🏓', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_common_pine')),
    ('matches_50', 'global', 'Rising Star', 'Hoàn thành 50 trận đấu hợp lệ.', 'milestone', 'uncommon', 'progressive', 'automatic', '⭐', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_uncommon_frost')),
    ('matches_100', 'global', 'Century Player', 'Hoàn thành 100 trận đấu hợp lệ.', 'milestone', 'rare', 'progressive', 'automatic', '💯', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_rare_gold_laurel')),
    ('wins_100', 'global', 'Century Winner', 'Đạt 100 trận thắng hợp lệ.', 'milestone', 'epic', 'progressive', 'automatic', '🔥', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_epic_crimson_ribbon')),
    ('tournament_1', 'global', 'Tournament Debut', 'Hoàn thành giải đấu chính thức đầu tiên.', 'tournament', 'common', 'unique', 'automatic', '🎪', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_common_pine')),
    ('tournament_10', 'global', 'Tournament Veteran', 'Tham gia 10 giải đấu hợp lệ.', 'tournament', 'rare', 'progressive', 'automatic', '🛡️', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_rare_gold_laurel')),
    ('finalist_5', 'global', 'Finals Specialist', 'Góp mặt tại trận chung kết 5 lần.', 'tournament', 'epic', 'progressive', 'automatic', '🥈', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_epic_crimson_ribbon')),
    ('champion', 'global', 'The Champion', 'Vô địch một giải đấu hợp lệ đã xác minh.', 'champion', 'legendary', 'unique', 'automatic', '🏆', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_legendary_nordic_crown')),
    ('back_to_back', 'global', 'Back-to-Back Champion', 'Vô địch 2 giải đấu hợp lệ liên tiếp.', 'tournament', 'mythic', 'unique', 'automatic', '⚡', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_mythic_aurora_star')),
    ('mvp', 'global', 'Most Valuable Player', 'Được BTC công bố và duyệt danh hiệu MVP giải đấu.', 'performance', 'epic', 'unique', 'manual', '🌟', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_epic_crimson_ribbon')),
    ('fair_play', 'global', 'Fair Play', 'Tinh thần thể thao cao thượng được BTC/CLB xác nhận.', 'performance', 'rare', 'unique', 'manual', '🤝', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_rare_gold_laurel')),
    ('club_legend', 'global', 'Club Legend', 'Biểu tượng cống hiến lâu năm được CLB vinh danh.', 'social_club', 'legendary', 'legacy', 'manual', '👑', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_legendary_nordic_crown')),
    ('hall_of_fame', 'global', 'Hall of Fame', 'Vinh danh vào Đại sảnh Danh vọng.', 'legacy', 'mythic', 'legacy', 'manual', '🏛️', (SELECT id FROM public.avatar_frame_definitions WHERE key = 'frame_mythic_aurora_star'))
  ON CONFLICT DO NOTHING
  RETURNING id, key
)
INSERT INTO public.title_rule_versions (title_definition_id, version, rule_json)
SELECT
  td.id,
  1,
  CASE td.key
    WHEN 'first_win' THEN '{"eventType":"match.verified","metric":"wins_count","operator":"gte","threshold":1,"requireVerified":true}'::jsonb
    WHEN 'matches_10' THEN '{"eventType":"match.verified","metric":"matches_played","operator":"gte","threshold":10,"requireVerified":true}'::jsonb
    WHEN 'matches_50' THEN '{"eventType":"match.verified","metric":"matches_played","operator":"gte","threshold":50,"requireVerified":true}'::jsonb
    WHEN 'matches_100' THEN '{"eventType":"match.verified","metric":"matches_played","operator":"gte","threshold":100,"requireVerified":true}'::jsonb
    WHEN 'wins_100' THEN '{"eventType":"match.verified","metric":"wins_count","operator":"gte","threshold":100,"requireVerified":true}'::jsonb
    WHEN 'tournament_1' THEN '{"eventType":"tournament.finalized","metric":"tournaments_completed","operator":"gte","threshold":1,"requireVerified":true}'::jsonb
    WHEN 'tournament_10' THEN '{"eventType":"tournament.finalized","metric":"tournaments_completed","operator":"gte","threshold":10,"requireVerified":true}'::jsonb
    WHEN 'finalist_5' THEN '{"eventType":"tournament.finalized","metric":"finals_reached","operator":"gte","threshold":5,"requireVerified":true}'::jsonb
    WHEN 'champion' THEN '{"eventType":"tournament.finalized","metric":"championships_won","operator":"gte","threshold":1,"requireVerified":true}'::jsonb
    WHEN 'back_to_back' THEN '{"eventType":"tournament.finalized","metric":"consecutive_championships","operator":"gte","threshold":2,"requireVerified":true}'::jsonb
    ELSE '{"eventType":"manual.approval","metric":"manual","operator":"eq","threshold":1,"requireVerified":true}'::jsonb
  END
FROM public.title_definitions td
WHERE td.scope_type = 'global'
ON CONFLICT (title_definition_id, version) DO NOTHING;

-- 17. Migrate legacy club_badges (24 rows) cleanly into club-scoped title_definitions (ADR-15)
INSERT INTO public.title_definitions (
  key, club_id, scope_type, name, description, category, rarity,
  progression_type, unlock_mode, icon_asset, legacy_club_badge_id, active
)
SELECT
  cb.code,
  cb.club_id,
  'club',
  cb.name,
  cb.description,
  CASE cb.badge_group
    WHEN 'champion' THEN 'champion'
    WHEN 'performance' THEN 'performance'
    WHEN 'participation' THEN 'milestone'
    WHEN 'leadership' THEN 'social_club'
    WHEN 'community' THEN 'social_club'
    ELSE 'legacy'
  END,
  CASE cb.rarity
    WHEN 'common' THEN 'common'
    WHEN 'rare' THEN 'rare'
    WHEN 'epic' THEN 'epic'
    WHEN 'legendary' THEN 'legendary'
    ELSE 'common'
  END,
  'unique',
  'manual',
  cb.icon,
  cb.id,
  true
FROM public.club_badges cb
ON CONFLICT DO NOTHING;

-- 18. RPCs for PickGo Titles v1.0 & Server-Authoritative Avatar Frames (ADR-16, ADR-18)

CREATE OR REPLACE FUNCTION public.nominate_club_title(
  p_club_id UUID,
  p_player_id UUID,
  p_title_definition_id UUID,
  p_reason TEXT DEFAULT NULL,
  p_evidence_ref TEXT DEFAULT NULL,
  p_grant_immediately BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_def RECORD;
  v_award_id UUID;
  v_status TEXT := 'pending';
  v_notif_id UUID;
  v_membership RECORD;
BEGIN
  IF v_caller_id IS NULL OR NOT public.has_club_permission(p_club_id, 'title.nominate') THEN
    RAISE EXCEPTION 'FORBIDDEN_TITLE_NOMINATE';
  END IF;

  IF p_grant_immediately AND (
    NOT public.has_club_permission(p_club_id, 'title.verify')
    OR NOT public.has_club_permission(p_club_id, 'title.award')
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TITLE_AWARD';
  END IF;

  SELECT * INTO v_def FROM public.title_definitions WHERE id = p_title_definition_id AND active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TITLE_DEFINITION_NOT_FOUND';
  END IF;

  IF v_def.scope_type = 'club' AND v_def.club_id IS DISTINCT FROM p_club_id THEN
    RAISE EXCEPTION 'FORBIDDEN_CROSS_CLUB_TITLE';
  END IF;

  IF v_def.dual_control_required AND p_grant_immediately THEN
    RAISE EXCEPTION 'DUAL_CONTROL_REQUIRES_SEPARATE_VERIFIER';
  END IF;

  SELECT cm.id, cm.membership_episode, cm.role INTO v_membership
  FROM public.club_members cm
  JOIN public.players p ON p.profile_id = cm.user_id
  WHERE p.id = p_player_id AND cm.club_id = p_club_id
  LIMIT 1;

  IF p_grant_immediately THEN
    v_status := 'approved';
  END IF;

  INSERT INTO public.title_awards (
    player_id, title_definition_id, scope_type, club_id, status,
    reason, awarded_at, evidence_ref, awarded_by, approved_by, membership_snapshot
  ) VALUES (
    p_player_id,
    p_title_definition_id,
    CASE WHEN v_def.scope_type = 'global' AND p_club_id IS NULL THEN 'global' ELSE 'club' END,
    p_club_id,
    v_status,
    NULLIF(TRIM(p_reason), ''),
    CASE WHEN v_status = 'approved' THEN now() ELSE NULL END,
    NULLIF(TRIM(p_evidence_ref), ''),
    v_caller_id,
    CASE WHEN v_status = 'approved' THEN v_caller_id ELSE NULL END,
    CASE WHEN v_membership.id IS NOT NULL THEN jsonb_build_object('membership_id', v_membership.id, 'episode', v_membership.membership_episode, 'role', v_membership.role) ELSE NULL END
  )
  RETURNING id INTO v_award_id;

  INSERT INTO public.title_award_history (title_award_id, action, previous_state, new_state, reason, actor_id)
  VALUES (v_award_id, CASE WHEN v_status = 'approved' THEN 'approved' ELSE 'nominated' END, NULL, v_status, NULLIF(TRIM(p_reason), ''), v_caller_id);

  IF v_status = 'approved' THEN
    IF v_def.reward_frame_id IS NOT NULL THEN
      INSERT INTO public.player_unlocked_frames (player_id, frame_id, source_award_id)
      VALUES (p_player_id, v_def.reward_frame_id, v_award_id)
      ON CONFLICT (player_id, frame_id) DO NOTHING;
    END IF;

    INSERT INTO public.title_notifications (player_id, title_award_id, channel)
    VALUES (p_player_id, v_award_id, 'in_app')
    ON CONFLICT (player_id, title_award_id, channel) DO NOTHING
    RETURNING id INTO v_notif_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, v_caller_id, 'title_nominated', 'title_award', v_award_id,
    jsonb_build_object('player_id', p_player_id, 'title_key', v_def.key, 'status', v_status)
  );

  RETURN jsonb_build_object('award_id', v_award_id, 'status', v_status, 'notification_id', v_notif_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_title_award(
  p_award_id UUID,
  p_status TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_award RECORD;
  v_def RECORD;
BEGIN
  IF p_status NOT IN ('approved', 'rejected', 'needs_evidence') THEN
    RAISE EXCEPTION 'INVALID_TITLE_VERIFY_STATUS';
  END IF;

  SELECT * INTO v_award FROM public.title_awards WHERE id = p_award_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TITLE_AWARD_NOT_FOUND';
  END IF;

  IF v_award.club_id IS NULL OR v_caller_id IS NULL OR NOT public.has_club_permission(v_award.club_id, 'title.verify') THEN
    RAISE EXCEPTION 'FORBIDDEN_TITLE_VERIFY';
  END IF;

  SELECT * INTO v_def FROM public.title_definitions WHERE id = v_award.title_definition_id;
  IF v_def.dual_control_required AND v_award.awarded_by = v_caller_id THEN
    RAISE EXCEPTION 'FORBIDDEN_SELF_APPROVAL';
  END IF;

  UPDATE public.title_awards
  SET status = p_status,
      approved_by = CASE WHEN p_status = 'approved' THEN v_caller_id ELSE approved_by END,
      awarded_at = CASE WHEN p_status = 'approved' THEN COALESCE(awarded_at, now()) ELSE awarded_at END,
      updated_at = now()
  WHERE id = p_award_id;

  INSERT INTO public.title_award_history (title_award_id, action, previous_state, new_state, reason, actor_id)
  VALUES (p_award_id, p_status, v_award.status, p_status, NULLIF(TRIM(p_reason), ''), v_caller_id);

  IF p_status = 'approved' THEN
    IF v_def.reward_frame_id IS NOT NULL THEN
      INSERT INTO public.player_unlocked_frames (player_id, frame_id, source_award_id)
      VALUES (v_award.player_id, v_def.reward_frame_id, p_award_id)
      ON CONFLICT (player_id, frame_id) DO NOTHING;
    END IF;

    INSERT INTO public.title_notifications (player_id, title_award_id, channel)
    VALUES (v_award.player_id, p_award_id, 'in_app')
    ON CONFLICT (player_id, title_award_id, channel) DO NOTHING;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_award.club_id, v_caller_id, 'title_verified', 'title_award', p_award_id,
    jsonb_build_object('before', v_award.status, 'after', p_status, 'reason', p_reason)
  );

  RETURN jsonb_build_object('award_id', p_award_id, 'status', p_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_title_award(
  p_award_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_award RECORD;
  v_def RECORD;
  v_player RECORD;
  v_has_other_source BOOLEAN := false;
BEGIN
  IF NULLIF(TRIM(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'REVOKE_REASON_REQUIRED';
  END IF;

  SELECT * INTO v_award FROM public.title_awards WHERE id = p_award_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TITLE_AWARD_NOT_FOUND';
  END IF;

  IF v_award.club_id IS NULL OR v_caller_id IS NULL OR NOT public.has_club_permission(v_award.club_id, 'title.revoke') THEN
    RAISE EXCEPTION 'FORBIDDEN_TITLE_REVOKE';
  END IF;

  UPDATE public.title_awards
  SET status = 'revoked', updated_at = now()
  WHERE id = p_award_id;

  INSERT INTO public.title_award_history (title_award_id, action, previous_state, new_state, reason, actor_id)
  VALUES (p_award_id, 'revoked', v_award.status, 'revoked', TRIM(p_reason), v_caller_id);

  -- ADR-18: Auto-unequip frame & featured title if revoked and no alternative approved award unlocks that frame
  SELECT * INTO v_def FROM public.title_definitions WHERE id = v_award.title_definition_id;
  SELECT * INTO v_player FROM public.players WHERE id = v_award.player_id;

  IF v_player.profile_id IS NOT NULL THEN
    UPDATE public.profiles
    SET featured_title_award_id = NULL
    WHERE id = v_player.profile_id AND featured_title_award_id = p_award_id;

    IF v_def.reward_frame_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.title_awards ta
        JOIN public.title_definitions td ON td.id = ta.title_definition_id
        WHERE ta.player_id = v_award.player_id
          AND ta.id <> p_award_id
          AND ta.status = 'approved'
          AND td.reward_frame_id = v_def.reward_frame_id
      ) INTO v_has_other_source;

      IF NOT v_has_other_source THEN
        DELETE FROM public.player_unlocked_frames
        WHERE player_id = v_award.player_id
          AND frame_id = v_def.reward_frame_id
          AND source_award_id = p_award_id;

        UPDATE public.profiles
        SET equipped_frame_id = NULL
        WHERE id = v_player.profile_id AND equipped_frame_id = v_def.reward_frame_id;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_award.club_id, v_caller_id, 'title_revoked', 'title_award', p_award_id,
    jsonb_build_object('reason', TRIM(p_reason))
  );

  RETURN jsonb_build_object('award_id', p_award_id, 'status', 'revoked');
END;
$$;

CREATE OR REPLACE FUNCTION public.equip_avatar_frame(
  p_frame_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_owns BOOLEAN := false;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_frame_id IS NULL THEN
    UPDATE public.profiles SET equipped_frame_id = NULL WHERE id = v_caller_id;
    RETURN jsonb_build_object('equipped_frame_id', NULL);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.player_unlocked_frames puf
    JOIN public.players p ON p.id = puf.player_id
    LEFT JOIN public.title_awards ta ON ta.id = puf.source_award_id
    WHERE p.profile_id = v_caller_id
      AND puf.frame_id = p_frame_id
      AND (puf.source_award_id IS NULL OR ta.status = 'approved')
  ) INTO v_owns;

  IF NOT v_owns THEN
    RAISE EXCEPTION 'FORBIDDEN_FRAME_NOT_UNLOCKED';
  END IF;

  UPDATE public.profiles SET equipped_frame_id = p_frame_id WHERE id = v_caller_id;
  RETURN jsonb_build_object('equipped_frame_id', p_frame_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.set_featured_title(
  p_award_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_owns BOOLEAN := false;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_award_id IS NULL THEN
    UPDATE public.profiles SET featured_title_award_id = NULL WHERE id = v_caller_id;
    RETURN jsonb_build_object('featured_title_award_id', NULL);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.title_awards ta
    JOIN public.players p ON p.id = ta.player_id
    WHERE ta.id = p_award_id
      AND p.profile_id = v_caller_id
      AND ta.status = 'approved'
  ) INTO v_owns;

  IF NOT v_owns THEN
    RAISE EXCEPTION 'FORBIDDEN_TITLE_NOT_OWNED';
  END IF;

  UPDATE public.profiles SET featured_title_award_id = p_award_id WHERE id = v_caller_id;
  RETURN jsonb_build_object('featured_title_award_id', p_award_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_title_celebrated(
  p_notification_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  UPDATE public.title_notifications tn
  SET celebrated_at = COALESCE(tn.celebrated_at, now())
  FROM public.players p
  WHERE tn.id = p_notification_id
    AND tn.player_id = p.id
    AND p.profile_id = v_caller_id;

  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_trophy_privacy(
  p_cabinet_visibility TEXT DEFAULT NULL,
  p_item_type TEXT DEFAULT NULL,
  p_item_id UUID DEFAULT NULL,
  p_item_visibility TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_cabinet_visibility IS NOT NULL THEN
    IF p_cabinet_visibility NOT IN ('public', 'club_only', 'private') THEN
      RAISE EXCEPTION 'INVALID_CABINET_VISIBILITY';
    END IF;
    UPDATE public.profiles SET trophy_cabinet_visibility = p_cabinet_visibility WHERE id = v_caller_id;
  END IF;

  IF p_item_type = 'title_award' AND p_item_id IS NOT NULL AND p_item_visibility IS NOT NULL THEN
    IF p_item_visibility NOT IN ('inherit', 'public', 'club_only', 'private') THEN
      RAISE EXCEPTION 'INVALID_ITEM_VISIBILITY';
    END IF;
    UPDATE public.title_awards ta
    SET visibility = p_item_visibility, updated_at = now()
    FROM public.players p
    WHERE ta.id = p_item_id AND ta.player_id = p.id AND p.profile_id = v_caller_id;
  ELSIF p_item_type = 'club_award_grant' AND p_item_id IS NOT NULL AND p_item_visibility IS NOT NULL THEN
    IF p_item_visibility NOT IN ('inherit', 'public', 'club_only', 'private') THEN
      RAISE EXCEPTION 'INVALID_ITEM_VISIBILITY';
    END IF;
    UPDATE public.club_award_grants cag
    SET visibility = p_item_visibility
    FROM public.players p
    WHERE cag.id = p_item_id AND cag.player_id = p.id AND p.profile_id = v_caller_id;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 19. Visitor Trophy Cabinet RPC (3-Tier Privacy + Zero PII — ADR-18)
CREATE OR REPLACE FUNCTION public.get_visitor_trophy_cabinet(
  p_target_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_viewer_id UUID := auth.uid();
  v_profile RECORD;
  v_is_owner BOOLEAN := false;
  v_shares_club BOOLEAN := false;
  v_can_view_cabinet BOOLEAN := false;
  v_frame RECORD;
  v_featured RECORD;
  v_titles JSONB := '[]'::jsonb;
  v_grants JSONB := '[]'::jsonb;
BEGIN
  SELECT
    p.id,
    COALESCE(p.display_name, p.full_name, p.name) AS display_name,
    p.avatar_url,
    p.cover_url,
    p.bio,
    p.dominant_hand,
    p.play_style,
    p.equipped_frame_id,
    p.featured_title_award_id,
    p.trophy_cabinet_visibility
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = p_target_user_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_is_owner := (v_viewer_id IS NOT NULL AND v_viewer_id = p_target_user_id);

  IF v_viewer_id IS NOT NULL AND NOT v_is_owner THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.club_members cm_target
      JOIN public.club_members cm_viewer ON cm_viewer.club_id = cm_target.club_id
      WHERE cm_target.user_id = p_target_user_id
        AND cm_target.status = 'active'
        AND cm_viewer.user_id = v_viewer_id
        AND cm_viewer.status = 'active'
    ) INTO v_shares_club;
  END IF;

  v_can_view_cabinet := v_is_owner
    OR (v_profile.trophy_cabinet_visibility = 'public')
    OR (v_profile.trophy_cabinet_visibility = 'club_only' AND v_shares_club);

  IF v_profile.equipped_frame_id IS NOT NULL THEN
    SELECT id, key, name, rarity, css_ring_class, badge_icon
    INTO v_frame
    FROM public.avatar_frame_definitions
    WHERE id = v_profile.equipped_frame_id;
  END IF;

  IF v_profile.featured_title_award_id IS NOT NULL THEN
    SELECT ta.id, td.name, td.rarity, td.icon_asset
    INTO v_featured
    FROM public.title_awards ta
    JOIN public.title_definitions td ON td.id = ta.title_definition_id
    WHERE ta.id = v_profile.featured_title_award_id AND ta.status = 'approved';
  END IF;

  IF v_can_view_cabinet THEN
    SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
    INTO v_titles
    FROM (
      SELECT
        ta.id,
        ta.scope_type,
        ta.club_id,
        c.name AS club_name,
        ta.awarded_at,
        ta.reason,
        ta.visibility,
        td.key AS title_key,
        td.name AS title_name,
        td.category,
        td.rarity,
        td.icon_asset
      FROM public.title_awards ta
      JOIN public.players pl ON pl.id = ta.player_id
      JOIN public.title_definitions td ON td.id = ta.title_definition_id
      LEFT JOIN public.clubs c ON c.id = ta.club_id
      WHERE pl.profile_id = p_target_user_id
        AND ta.status = 'approved'
        AND (
          v_is_owner
          OR (v_profile.trophy_cabinet_visibility = 'public' AND ta.visibility IN ('inherit', 'public'))
          OR (v_shares_club AND ta.visibility IN ('inherit', 'club_only', 'public'))
        )
      ORDER BY ta.awarded_at DESC NULLS LAST
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(g)), '[]'::jsonb)
    INTO v_grants
    FROM (
      SELECT
        cag.id,
        cag.club_id,
        c.name AS club_name,
        cag.granted_at,
        cag.note,
        cag.visibility,
        cac.name AS award_name,
        cac.award_type,
        ea.event_name,
        ea.result
      FROM public.club_award_grants cag
      JOIN public.players pl ON pl.id = cag.player_id
      JOIN public.club_award_catalog cac ON cac.id = cag.catalog_award_id
      JOIN public.clubs c ON c.id = cag.club_id
      LEFT JOIN public.club_recognitions cr ON cr.id = cag.recognition_id
      LEFT JOIN public.external_achievements ea ON ea.id = cr.achievement_id
      WHERE pl.profile_id = p_target_user_id
        AND cag.grant_status = 'granted'
        AND (
          v_is_owner
          OR (v_profile.trophy_cabinet_visibility = 'public' AND cag.visibility IN ('inherit', 'public'))
          OR (v_shares_club AND cag.visibility IN ('inherit', 'club_only', 'public'))
        )
      ORDER BY cag.granted_at DESC NULLS LAST
    ) g;
  END IF;

  RETURN jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'display_name', v_profile.display_name,
      'avatar_url', v_profile.avatar_url,
      'cover_url', v_profile.cover_url,
      'bio', v_profile.bio,
      'dominant_hand', v_profile.dominant_hand,
      'play_style', v_profile.play_style,
      'trophy_cabinet_visibility', v_profile.trophy_cabinet_visibility
    ),
    'equipped_frame', CASE WHEN v_frame.id IS NOT NULL THEN row_to_json(v_frame)::jsonb ELSE NULL END,
    'featured_title', CASE WHEN v_featured.id IS NOT NULL THEN row_to_json(v_featured)::jsonb ELSE NULL END,
    'can_view_cabinet', v_can_view_cabinet,
    'is_owner', v_is_owner,
    'shares_club', v_shares_club,
    'titles', v_titles,
    'grants', v_grants
  );
END;
$$;

REVOKE ALL ON FUNCTION public.nominate_club_title(UUID, UUID, UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nominate_club_title(UUID, UUID, UUID, TEXT, TEXT, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.verify_title_award(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_title_award(UUID, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.revoke_title_award(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_title_award(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.equip_avatar_frame(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equip_avatar_frame(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.set_featured_title(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_featured_title(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.mark_title_celebrated(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_title_celebrated(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.update_trophy_privacy(TEXT, TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_trophy_privacy(TEXT, TEXT, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.get_visitor_trophy_cabinet(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_visitor_trophy_cabinet(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
