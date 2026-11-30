-- Migration 048: PickGo Prestige v1.0 (12 Asset MVP + L1-L8 Tournament Tiers + Consolidate Draft Frame Tables)
-- 100% additive-only. Reuses public.audit_logs (entity_id UUID) & public.club_event_outbox.

-- 1. Tournament Tiers (L1-L8, weights 1.0 -> 5.0 are UI/analytics metadata only — ADR-21)
CREATE TABLE IF NOT EXISTS public.tournament_tiers (
  tier_key        TEXT PRIMARY KEY,
  tier_level      SMALLINT NOT NULL UNIQUE CHECK (tier_level BETWEEN 1 AND 8),
  name            TEXT NOT NULL,
  scope_label     TEXT NOT NULL,
  weight          NUMERIC(3,1) NOT NULL,
  requires_global BOOLEAN NOT NULL DEFAULT false,
  description     TEXT
);

INSERT INTO public.tournament_tiers (tier_key, tier_level, name, scope_label, weight, requires_global, description)
VALUES
  ('L1', 1, 'Nội bộ CLB', 'Club Internal', 1.0, false, 'Giải nội bộ hoặc giao lưu trong 1 CLB'),
  ('L2', 2, 'Cấp CLB Mở rộng', 'Club Open', 1.5, false, 'Giải do CLB đăng cai mở rộng khách mời'),
  ('L3', 3, 'Liên CLB', 'Inter-Club', 2.0, false, 'Giải giao hữu/liên đấu nhiều CLB'),
  ('L4', 4, 'Cấp Quận / Cụm', 'District / Zone', 2.5, true, 'Giải cấp khu vực hoặc cụm sân lớn'),
  ('L5', 5, 'Cấp Tỉnh / Thành phố', 'Provincial / City', 3.0, true, 'Giải vô địch cấp tỉnh/thành phố'),
  ('L6', 6, 'Khu vực / Miền', 'Regional', 3.5, true, 'Giải cấp miền Bắc/Trung/Nam'),
  ('L7', 7, 'Quốc gia', 'National', 4.5, true, 'Giải vô địch Quốc gia'),
  ('L8', 8, 'Quốc tế / Grand Slam', 'International', 5.0, true, 'Giải quốc tế hoặc hệ thống Grand Slam')
ON CONFLICT (tier_key) DO NOTHING;

ALTER TABLE public.tournament_tiers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tournament_tiers_select" ON public.tournament_tiers;
CREATE POLICY "tournament_tiers_select" ON public.tournament_tiers FOR SELECT TO authenticated USING (true);

-- 2. Extend public.tournaments with Tier Verification columns (ADR-20)
ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS tier_key TEXT REFERENCES public.tournament_tiers(tier_key) DEFAULT 'L2',
  ADD COLUMN IF NOT EXISTS tier_verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS tier_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tier_policy_version TEXT DEFAULT 'v1.0';

-- 3. Prestige Asset Definitions (12 Static Assets MVP Wave 1 — ADR-19, ADR-20)
CREATE TABLE IF NOT EXISTS public.prestige_asset_definitions (
  asset_key         TEXT PRIMARY KEY,
  asset_kind        TEXT NOT NULL CHECK (asset_kind IN ('avatar_frame', 'trophy_cup', 'medal_shield')),
  name              TEXT NOT NULL,
  description       TEXT,
  rarity            TEXT NOT NULL CHECK (rarity IN ('common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic')),
  asset_url         TEXT NOT NULL,
  css_fallback_ring TEXT,
  dimensions        TEXT NOT NULL DEFAULT '1024x1024',
  alt_text          TEXT NOT NULL,
  asset_version     INTEGER NOT NULL DEFAULT 1,
  checksum          TEXT,
  active            BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.prestige_asset_definitions (
  asset_key, asset_kind, name, description, rarity, asset_url, css_fallback_ring, dimensions, alt_text, asset_version
) VALUES
  -- 6 Static Avatar Frames (Wave 1)
  ('frame_uncommon_rising', 'avatar_frame', 'Viền Thông Xanh Enamel', 'Khung Uncommon viền xanh lá enamel cho tân binh ghi dấu ấn.', 'uncommon', '/prestige/v1/frames/frame_uncommon_rising.svg', 'ring-[3px] ring-[#165B43] shadow-[0_0_10px_rgba(22,91,67,0.35)]', '1024x1024', 'Khung Avatar Uncommon xanh lá enamel', 1),
  ('frame_rare_elite', 'avatar_frame', 'Viền Bạc Ánh Cobalt', 'Khung Rare ánh bạc dành cho VĐV bền bỉ và vào chung kết.', 'rare', '/prestige/v1/frames/frame_rare_elite.svg', 'ring-[3px] ring-sky-500 shadow-[0_0_14px_rgba(14,165,233,0.4)]', '1024x1024', 'Khung Avatar Rare bạc ánh cobalt', 1),
  ('frame_epic_mvp', 'avatar_frame', 'Nguyệt Quế Tím Ánh Kim', 'Khung Epic nguyệt quế và sao dành cho MVP & Fair Play.', 'epic', '/prestige/v1/frames/frame_epic_mvp.svg', 'ring-[3px] ring-purple-600 shadow-[0_0_16px_rgba(147,51,234,0.45)]', '1024x1024', 'Khung Avatar Epic nguyệt quế tím ánh kim', 1),
  ('frame_legendary_champion', 'avatar_frame', 'Vương Miện Vàng Kim', 'Khung Legendary vàng kim nguyệt quế đá quý của Nhà Vô Địch.', 'legendary', '/prestige/v1/frames/frame_legendary_champion.svg', 'ring-4 ring-[#C9A227] shadow-[0_0_20px_rgba(201,162,39,0.65)]', '1024x1024', 'Khung Avatar Legendary vàng kim', 1),
  ('frame_club_legend', 'avatar_frame', 'Khiên Xanh Vàng CLB', 'Khung Club Scope khiên xanh thông – vàng kim danh giá của CLB.', 'legendary', '/prestige/v1/frames/frame_club_legend.svg', 'ring-4 ring-[#0F3D2E] shadow-[0_0_18px_rgba(201,162,39,0.55)]', '1024x1024', 'Khung Avatar Club Legend xanh thông vàng kim', 1),
  ('frame_mythic_prestige', 'avatar_frame', 'Hào Quang Ruby Mythic', 'Khung Mythic vàng – đỏ ruby đa tầng dành cho huyền thoại.', 'mythic', '/prestige/v1/frames/frame_mythic_prestige.svg', 'ring-4 ring-[#C81E3A] shadow-[0_0_24px_rgba(200,30,58,0.65)]', '1024x1024', 'Khung Avatar Mythic vàng đỏ ruby', 1),
  -- 6 Static Cups & Medals (Wave 1: L1-L3)
  ('cup_club_gold', 'trophy_cup', 'Cúp Vàng CLB', 'Cúp Vô địch giải Nội bộ (L1) & cấp CLB (L2).', 'legendary', '/prestige/v1/cups/cup_club_gold.svg', NULL, '1024x1408', 'Cúp Vàng Vô Địch CLB', 1),
  ('cup_club_silver', 'trophy_cup', 'Cúp Bạc Á Quân', 'Cúp Á quân giải L1, L2 và L3 đợt đầu.', 'rare', '/prestige/v1/cups/cup_club_silver.svg', NULL, '1024x1408', 'Cúp Bạc Á Quân CLB', 1),
  ('cup_club_bronze', 'trophy_cup', 'Cúp Đồng Hạng Ba', 'Cúp Hạng Ba giải L1, L2.', 'uncommon', '/prestige/v1/cups/cup_club_bronze.svg', NULL, '1024x1408', 'Cúp Đồng Hạng Ba CLB', 1),
  ('cup_interclub_gold', 'trophy_cup', 'Cúp Vàng Liên CLB', 'Cúp lớn Rose-Gold dành cho Vô địch Liên CLB (L3).', 'mythic', '/prestige/v1/cups/cup_interclub_gold.svg', NULL, '1024x1408', 'Cúp Vô Địch Liên CLB', 1),
  ('award_mvp_shield', 'medal_shield', 'Khiên Chuyên Môn MVP', 'Khiên tím-vàng vinh danh MVP, Best Attack, Best Defense.', 'epic', '/prestige/v1/cups/award_mvp_shield.svg', NULL, '1024x1024', 'Khiên vinh danh MVP', 1),
  ('award_fairplay_medal', 'medal_shield', 'Huy Chương Fair Play', 'Huy chương xanh lá-vàng tinh thần thể thao & cống hiến CLB.', 'rare', '/prestige/v1/cups/award_fairplay_medal.svg', NULL, '1024x1024', 'Huy chương Fair Play', 1)
ON CONFLICT (asset_key) DO NOTHING;

ALTER TABLE public.prestige_asset_definitions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "prestige_asset_definitions_select" ON public.prestige_asset_definitions;
CREATE POLICY "prestige_asset_definitions_select" ON public.prestige_asset_definitions FOR SELECT TO authenticated USING (active = true);

-- 4. Title -> Prestige Frame Mappings (14 MVP Titles mapped to 6 MVP Frames)
CREATE TABLE IF NOT EXISTS public.title_frame_mappings (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_definition_id UUID NOT NULL REFERENCES public.title_definitions(id) ON DELETE CASCADE,
  asset_key           TEXT NOT NULL REFERENCES public.prestige_asset_definitions(asset_key) ON DELETE RESTRICT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (title_definition_id, asset_key)
);

INSERT INTO public.title_frame_mappings (title_definition_id, asset_key)
SELECT td.id,
  CASE td.key
    WHEN 'first_win' THEN 'frame_uncommon_rising'
    WHEN 'tournament_1' THEN 'frame_uncommon_rising'
    WHEN 'matches_10' THEN 'frame_uncommon_rising'
    WHEN 'matches_50' THEN 'frame_rare_elite'
    WHEN 'tournament_10' THEN 'frame_rare_elite'
    WHEN 'finalist_5' THEN 'frame_rare_elite'
    WHEN 'mvp' THEN 'frame_epic_mvp'
    WHEN 'fair_play' THEN 'frame_epic_mvp'
    WHEN 'matches_100' THEN 'frame_epic_mvp'
    WHEN 'champion' THEN 'frame_legendary_champion'
    WHEN 'wins_100' THEN 'frame_legendary_champion'
    WHEN 'club_legend' THEN 'frame_club_legend'
    WHEN 'back_to_back' THEN 'frame_mythic_prestige'
    WHEN 'hall_of_fame' THEN 'frame_mythic_prestige'
    ELSE 'frame_uncommon_rising'
  END
FROM public.title_definitions td
WHERE td.scope_type = 'global'
ON CONFLICT (title_definition_id, asset_key) DO NOTHING;

ALTER TABLE public.title_frame_mappings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "title_frame_mappings_select" ON public.title_frame_mappings;
CREATE POLICY "title_frame_mappings_select" ON public.title_frame_mappings FOR SELECT TO authenticated USING (true);

-- 5. Player Asset Ownership (Permanent ownership anchored on player_id for Ghost Players)
CREATE TABLE IF NOT EXISTS public.player_asset_ownership (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id             UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  asset_key             TEXT NOT NULL REFERENCES public.prestige_asset_definitions(asset_key) ON DELETE RESTRICT,
  source_title_award_id UUID REFERENCES public.title_awards(id) ON DELETE SET NULL,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  idempotency_key       TEXT UNIQUE,
  granted_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at            TIMESTAMPTZ,
  UNIQUE (player_id, asset_key, source_title_award_id)
);

CREATE INDEX IF NOT EXISTS idx_player_asset_ownership_player ON public.player_asset_ownership (player_id, status);

ALTER TABLE public.player_asset_ownership ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "player_asset_ownership_select" ON public.player_asset_ownership;
CREATE POLICY "player_asset_ownership_select"
  ON public.player_asset_ownership FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = player_asset_ownership.player_id AND p.profile_id = auth.uid()
    )
  );

-- 6. Player Active Frame (Enforces max 1 equipped frame per profile)
CREATE TABLE IF NOT EXISTS public.player_active_frame (
  user_id    UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  asset_key  TEXT NOT NULL REFERENCES public.prestige_asset_definitions(asset_key) ON DELETE RESTRICT,
  equipped_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.player_active_frame ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "player_active_frame_select" ON public.player_active_frame;
CREATE POLICY "player_active_frame_select" ON public.player_active_frame FOR SELECT TO authenticated USING (true);

-- 7. Trophy Awards (Tournament Cups L1-L8 with Opt-in Public visibility — ADR-18, ADR-20)
CREATE TABLE IF NOT EXISTS public.trophy_awards (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id   UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  club_id         UUID REFERENCES public.clubs(id) ON DELETE SET NULL,
  player_id       UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  tier_key        TEXT NOT NULL REFERENCES public.tournament_tiers(tier_key) DEFAULT 'L2',
  placement       SMALLINT NOT NULL CHECK (placement >= 1),
  asset_key       TEXT NOT NULL REFERENCES public.prestige_asset_definitions(asset_key) ON DELETE RESTRICT,
  visibility      TEXT NOT NULL DEFAULT 'inherit' CHECK (visibility IN ('inherit', 'public', 'club_only', 'private')),
  status          TEXT NOT NULL DEFAULT 'granted' CHECK (status IN ('granted', 'revoked')),
  idempotency_key TEXT UNIQUE,
  awarded_by      UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  awarded_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trophy_awards_player ON public.trophy_awards (player_id, status);

ALTER TABLE public.trophy_awards ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "trophy_awards_select" ON public.trophy_awards;
CREATE POLICY "trophy_awards_select"
  ON public.trophy_awards FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = trophy_awards.player_id AND p.profile_id = auth.uid()
    )
    OR (
      trophy_awards.status = 'granted'
      AND EXISTS (
        SELECT 1
        FROM public.players p
        JOIN public.profiles pr ON pr.id = p.profile_id
        WHERE p.id = trophy_awards.player_id
          AND (
            (pr.trophy_cabinet_visibility = 'public' AND trophy_awards.visibility IN ('inherit', 'public'))
            OR (
              trophy_awards.visibility IN ('inherit', 'club_only', 'public')
              AND pr.trophy_cabinet_visibility IN ('club_only', 'public')
              AND EXISTS (
                SELECT 1
                FROM public.club_members cm_owner
                JOIN public.club_members cm_viewer ON cm_viewer.club_id = cm_owner.club_id
                WHERE cm_owner.user_id = p.profile_id AND cm_owner.status = 'active'
                  AND cm_viewer.user_id = auth.uid() AND cm_viewer.status = 'active'
              )
            )
          )
      )
    )
  );

-- 8. Harden append-only tables with explicit REVOKE (ADR-07, Mục 3.4)
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM authenticated, anon;
REVOKE UPDATE, DELETE, TRUNCATE ON public.title_award_history FROM authenticated, anon;

-- 9. Prestige RPCs (Server-Authoritative Equip, Tier Verify, Trophy Grant)
CREATE OR REPLACE FUNCTION public.equip_prestige_frame(
  p_asset_key TEXT DEFAULT NULL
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
  IF v_caller_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  IF p_asset_key IS NULL OR TRIM(p_asset_key) = '' THEN
    DELETE FROM public.player_active_frame WHERE user_id = v_caller_id;
    UPDATE public.profiles SET equipped_frame_id = NULL WHERE id = v_caller_id;
    RETURN jsonb_build_object('asset_key', NULL);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.player_asset_ownership pao
    JOIN public.players p ON p.id = pao.player_id
    LEFT JOIN public.title_awards ta ON ta.id = pao.source_title_award_id
    WHERE p.profile_id = v_caller_id
      AND pao.asset_key = TRIM(p_asset_key)
      AND pao.status = 'active'
      AND (pao.source_title_award_id IS NULL OR ta.status = 'approved')
  ) INTO v_owns;

  IF NOT v_owns THEN
    RAISE EXCEPTION 'FORBIDDEN_PRESTIGE_FRAME_NOT_OWNED';
  END IF;

  INSERT INTO public.player_active_frame (user_id, asset_key, equipped_at)
  VALUES (v_caller_id, TRIM(p_asset_key), now())
  ON CONFLICT (user_id) DO UPDATE
  SET asset_key = EXCLUDED.asset_key, equipped_at = now();

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (NULL, v_caller_id, 'prestige_frame_equipped', 'player_active_frame', v_caller_id, jsonb_build_object('asset_key', TRIM(p_asset_key)));

  RETURN jsonb_build_object('asset_key', TRIM(p_asset_key));
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_tournament_tier(
  p_tournament_id UUID,
  p_tier_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_tier RECORD;
  v_tour RECORD;
BEGIN
  IF v_caller_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  SELECT * INTO v_tier FROM public.tournament_tiers WHERE tier_key = p_tier_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_TOURNAMENT_TIER'; END IF;

  SELECT * INTO v_tour FROM public.tournaments WHERE id = p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;

  IF v_tier.requires_global THEN
    IF NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'FORBIDDEN_L4_L8_REQUIRES_GLOBAL_AUTHORITY';
    END IF;
  ELSE
    IF NOT (public.is_super_admin() OR public.is_tournament_manager(p_tournament_id)) THEN
      RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_TIER_VERIFY';
    END IF;
  END IF;

  UPDATE public.tournaments
  SET tier_key = p_tier_key,
      tier_verified_by = v_caller_id,
      tier_verified_at = now(),
      tier_policy_version = 'v1.0'
  WHERE id = p_tournament_id;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (v_tour.club_id, p_tournament_id, v_caller_id, 'tournament_tier_verified', 'tournament', p_tournament_id, jsonb_build_object('tier_key', p_tier_key));

  RETURN jsonb_build_object('tournament_id', p_tournament_id, 'tier_key', p_tier_key);
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_trophy_award(
  p_tournament_id UUID,
  p_player_id UUID,
  p_placement SMALLINT,
  p_asset_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_tour RECORD;
  v_asset_key TEXT;
  v_idemp TEXT;
  v_trophy_id UUID;
BEGIN
  IF v_caller_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  SELECT * INTO v_tour FROM public.tournaments WHERE id = p_tournament_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND'; END IF;

  IF NOT (public.is_super_admin() OR public.is_tournament_manager(p_tournament_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN_GRANT_TROPHY';
  END IF;

  v_asset_key := COALESCE(
    NULLIF(TRIM(p_asset_key), ''),
    CASE
      WHEN p_placement = 1 AND COALESCE(v_tour.tier_key, 'L2') = 'L3' THEN 'cup_interclub_gold'
      WHEN p_placement = 1 THEN 'cup_club_gold'
      WHEN p_placement = 2 THEN 'cup_club_silver'
      ELSE 'cup_club_bronze'
    END
  );

  v_idemp := format('trophy-award:%s:%s:%s', p_tournament_id, p_player_id, p_placement);

  INSERT INTO public.trophy_awards (
    tournament_id, club_id, player_id, tier_key, placement, asset_key, idempotency_key, awarded_by
  ) VALUES (
    p_tournament_id, v_tour.club_id, p_player_id, COALESCE(v_tour.tier_key, 'L2'), p_placement, v_asset_key, v_idemp, v_caller_id
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_trophy_id;

  IF v_trophy_id IS NOT NULL THEN
    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (v_tour.club_id, p_tournament_id, v_caller_id, 'trophy_award_granted', 'trophy_award', v_trophy_id, jsonb_build_object('player_id', p_player_id, 'placement', p_placement, 'asset_key', v_asset_key));
  END IF;

  RETURN jsonb_build_object('trophy_id', v_trophy_id, 'asset_key', v_asset_key, 'idempotency_key', v_idemp);
END;
$$;

-- 10. Sync nominate_club_title, verify_title_award & revoke_title_award with player_asset_ownership & player_active_frame
CREATE OR REPLACE FUNCTION public.sync_prestige_ownership_for_award(
  p_award_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_award RECORD;
  v_mapping RECORD;
  v_idemp TEXT;
BEGIN
  SELECT * INTO v_award FROM public.title_awards WHERE id = p_award_id;
  IF NOT FOUND OR v_award.status <> 'approved' THEN RETURN; END IF;

  FOR v_mapping IN
    SELECT asset_key FROM public.title_frame_mappings WHERE title_definition_id = v_award.title_definition_id
  LOOP
    v_idemp := format('prestige-asset:%s:%s:%s', v_award.player_id, v_mapping.asset_key, p_award_id);
    INSERT INTO public.player_asset_ownership (
      player_id, asset_key, source_title_award_id, status, idempotency_key
    ) VALUES (
      v_award.player_id, v_mapping.asset_key, p_award_id, 'active', v_idemp
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END LOOP;
END;
$$;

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
  v_is_super_admin BOOLEAN := false;
  v_shares_club BOOLEAN := false;
  v_can_view_cabinet BOOLEAN := false;
  v_frame JSONB := NULL;
  v_featured JSONB := NULL;
  v_titles JSONB := '[]'::jsonb;
  v_grants JSONB := '[]'::jsonb;
  v_trophies JSONB := '[]'::jsonb;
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
  v_is_super_admin := public.is_super_admin();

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
    OR v_is_super_admin
    OR (v_profile.trophy_cabinet_visibility = 'public')
    OR (v_profile.trophy_cabinet_visibility = 'club_only' AND v_shares_club);

  -- Prefer Prestige player_active_frame, fallback to legacy equipped_frame_id
  SELECT row_to_json(pf)::jsonb INTO v_frame
  FROM (
    SELECT pad.asset_key AS key, pad.name, pad.rarity, pad.asset_url, pad.css_fallback_ring AS css_ring_class
    FROM public.player_active_frame paf
    JOIN public.prestige_asset_definitions pad ON pad.asset_key = paf.asset_key
    WHERE paf.user_id = p_target_user_id
  ) pf;

  IF v_frame IS NULL AND v_profile.equipped_frame_id IS NOT NULL THEN
    SELECT row_to_json(f)::jsonb INTO v_frame
    FROM (
      SELECT id, key, name, rarity, css_ring_class, badge_icon
      FROM public.avatar_frame_definitions
      WHERE id = v_profile.equipped_frame_id
    ) f;
  END IF;

  IF v_profile.featured_title_award_id IS NOT NULL THEN
    SELECT row_to_json(ft)::jsonb INTO v_featured
    FROM (
      SELECT ta.id, td.name, td.rarity, td.icon_asset
      FROM public.title_awards ta
      JOIN public.title_definitions td ON td.id = ta.title_definition_id
      WHERE ta.id = v_profile.featured_title_award_id AND ta.status = 'approved'
    ) ft;
  END IF;

  IF v_can_view_cabinet THEN
    SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
    INTO v_titles
    FROM (
      SELECT
        ta.id, ta.scope_type, ta.club_id, c.name AS club_name, ta.awarded_at, ta.reason, ta.visibility,
        td.key AS title_key, td.name AS title_name, td.category, td.rarity, td.icon_asset
      FROM public.title_awards ta
      JOIN public.players pl ON pl.id = ta.player_id
      JOIN public.title_definitions td ON td.id = ta.title_definition_id
      LEFT JOIN public.clubs c ON c.id = ta.club_id
      WHERE pl.profile_id = p_target_user_id AND ta.status = 'approved'
        AND (v_is_owner OR v_is_super_admin OR (v_profile.trophy_cabinet_visibility = 'public' AND ta.visibility IN ('inherit', 'public')) OR (v_shares_club AND ta.visibility IN ('inherit', 'club_only', 'public')))
      ORDER BY ta.awarded_at DESC NULLS LAST
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(g)), '[]'::jsonb)
    INTO v_grants
    FROM (
      SELECT
        cag.id, cag.club_id, c.name AS club_name, cag.granted_at, cag.note, cag.visibility,
        cac.name AS award_name, cac.award_type, ea.event_name, ea.result
      FROM public.club_award_grants cag
      JOIN public.players pl ON pl.id = cag.player_id
      JOIN public.club_award_catalog cac ON cac.id = cag.catalog_award_id
      JOIN public.clubs c ON c.id = cag.club_id
      LEFT JOIN public.club_recognitions cr ON cr.id = cag.recognition_id
      LEFT JOIN public.external_achievements ea ON ea.id = cr.achievement_id
      WHERE pl.profile_id = p_target_user_id AND cag.grant_status = 'granted'
        AND (v_is_owner OR v_is_super_admin OR (v_profile.trophy_cabinet_visibility = 'public' AND cag.visibility IN ('inherit', 'public')) OR (v_shares_club AND cag.visibility IN ('inherit', 'club_only', 'public')))
      ORDER BY cag.granted_at DESC NULLS LAST
    ) g;

    SELECT COALESCE(jsonb_agg(row_to_json(tr)), '[]'::jsonb)
    INTO v_trophies
    FROM (
      SELECT
        ta.id, ta.tournament_id, t.name AS tournament_name, ta.tier_key, tt.name AS tier_name,
        ta.placement, ta.asset_key, pad.name AS asset_name, pad.asset_url, pad.rarity, ta.awarded_at
      FROM public.trophy_awards ta
      JOIN public.players pl ON pl.id = ta.player_id
      JOIN public.tournaments t ON t.id = ta.tournament_id
      JOIN public.tournament_tiers tt ON tt.tier_key = ta.tier_key
      JOIN public.prestige_asset_definitions pad ON pad.asset_key = ta.asset_key
      WHERE pl.profile_id = p_target_user_id AND ta.status = 'granted'
        AND (v_is_owner OR v_is_super_admin OR (v_profile.trophy_cabinet_visibility = 'public' AND ta.visibility IN ('inherit', 'public')) OR (v_shares_club AND ta.visibility IN ('inherit', 'club_only', 'public')))
      ORDER BY ta.awarded_at DESC NULLS LAST
    ) tr;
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
    'equipped_frame', v_frame,
    'featured_title', v_featured,
    'can_view_cabinet', v_can_view_cabinet,
    'is_owner', v_is_owner,
    'is_super_admin', v_is_super_admin,
    'shares_club', v_shares_club,
    'titles', v_titles,
    'grants', v_grants,
    'trophies', v_trophies
  );
END;
$$;

REVOKE ALL ON FUNCTION public.equip_prestige_frame(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equip_prestige_frame(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.verify_tournament_tier(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_tournament_tier(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.grant_trophy_award(UUID, UUID, SMALLINT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grant_trophy_award(UUID, UUID, SMALLINT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.sync_prestige_ownership_for_award(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_prestige_ownership_for_award(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
