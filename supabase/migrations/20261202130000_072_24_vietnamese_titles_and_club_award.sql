-- Migration 072: Standardize 24 Vietnamese Pickleball & Club Titles (14 Tournament + 10 Social/Club)
-- + Club Staff Quick Award RPC (is_club_staff + audit_logs) + Enhanced get_visitor_trophy_cabinet
-- 100% additive-only. Ends with NOTIFY pgrst, 'reload schema'.

-- 1. Additive columns on title_awards for custom club award notes/labels
ALTER TABLE public.title_awards
  ADD COLUMN IF NOT EXISTS award_note TEXT,
  ADD COLUMN IF NOT EXISTS custom_label TEXT;

-- 2. Upsert all 24 standardized Vietnamese Pickleball titles (preserving existing technical keys)
INSERT INTO public.title_definitions (
  key, club_id, scope_type, name, description, category, rarity, progression_type, unlock_mode, active
)
VALUES
  -- Group 1: 14 Official Tournament Titles (category = 'tournament')
  ('tournament_1',     NULL, 'global', 'Chào Sân Giải Đấu',     'Tham gia giải đấu Pickleball đầu tiên trên hệ thống PickGo.',                  'tournament',  'common',    'unique', 'automatic', true),
  ('first_win',        NULL, 'global', 'Chiến Thắng Mở Màn',    'Giành chiến thắng đầu tiên trong một trận đấu chính thức.',                     'tournament',  'common',    'unique', 'automatic', true),
  ('matches_10',       NULL, 'global', 'Tân Binh Sân Bóng',     'Hoàn thành 10 trận đấu chính thức trên sân Pickleball.',                        'tournament',  'common',    'unique', 'automatic', true),
  ('matches_50',       NULL, 'global', 'Tay Vợt Bền Bỉ',        'Hoàn thành 50 trận đấu chính thức với phong độ ổn định.',                        'tournament',  'uncommon',  'unique', 'automatic', true),
  ('matches_100',      NULL, 'global', 'Chiến Binh Trăm Trận',  'Cán mốc 100 trận đấu chính thức đầy bản lĩnh trên sân.',                       'tournament',  'rare',      'unique', 'automatic', true),
  ('tournament_10',    NULL, 'global', 'Lão Làng Giải Đấu',     'Góp mặt tại 10 giải đấu Pickleball chính thức.',                               'tournament',  'rare',      'unique', 'automatic', true),
  ('finalist_5',       NULL, 'global', 'Gương Mặt Chung Kết',   '5 lần góp mặt ở trận Chung kết các giải đấu.',                                 'tournament',  'epic',      'unique', 'automatic', true),
  ('champion',         NULL, 'global', 'Nhà Vô Địch',           'Đăng quang ngôi Vô địch giải đấu Pickleball.',                                 'tournament',  'legendary', 'unique', 'automatic', true),
  ('wins_100',         NULL, 'global', 'Bách Chiến Bách Thắng', 'Cán mốc 100 chiến thắng chính thức trên hệ thống.',                            'tournament',  'legendary', 'unique', 'automatic', true),
  ('mvp',              NULL, 'global', 'VĐV Xuất Sắc Nhất',     'Được vinh danh VĐV Xuất Sắc Nhất giải đấu.',                                   'tournament',  'epic',      'unique', 'hybrid',    true),
  ('fair_play',        NULL, 'global', 'Tinh Thần Thượng Võ',   'Lan tỏa văn hóa thi đấu đẹp, tôn trọng đối thủ và trọng tài.',                 'tournament',  'rare',      'unique', 'hybrid',    true),
  ('back_to_back',     NULL, 'global', 'Bảo Vệ Ngôi Vương',     'Vô địch liên tiếp 2 mùa giải — bản lĩnh giữ cúp đỉnh cao.',                    'tournament',  'legendary', 'unique', 'automatic', true),
  ('club_legend',      NULL, 'global', 'Công Thần CLB',         'Đóng góp bền bỉ và tạo dấu ấn biểu tượng tại Câu lạc bộ.',                     'tournament',  'epic',      'unique', 'hybrid',    true),
  ('hall_of_fame',     NULL, 'global', 'Đại Sảnh Danh Vọng',    'Vinh danh huyền thoại tại Đại Sảnh Danh Vọng PickGo.',                         'tournament',  'mythic',    'unique', 'hybrid',    true),

  -- Group 2: 10 Social & Club Pickleball Titles (category = 'social_club')
  -- 3 auto from Kèo Nước (water_matches / water_match_participants)
  ('water_hunter',     NULL, 'global', 'Vua Săn Nước',          'Thắng từ 10 trận Kèo Nước giao lưu tại CLB.',                                  'social_club', 'epic',      'unique', 'automatic', true),
  ('water_sponsor',    NULL, 'global', 'Mạnh Thường Quân',      'Mời từ 15 phần nước giao lưu trở lên cho anh em CLB.',                          'social_club', 'uncommon',  'unique', 'automatic', true),
  ('people_referee',   NULL, 'global', 'Trọng Tài Quốc Dân',    'Bắt chính công tâm từ 10 trận Kèo Nước tại CLB.',                               'social_club', 'rare',      'unique', 'automatic', true),
  -- 2 auto from Club Activities (club_activities / club_activity_rsvps)
  ('early_bird',       NULL, 'global', 'Vua Gáy Sớm',           'Tham gia check-in sớm từ 10 buổi đánh sáng tại CLB.',                          'social_club', 'uncommon',  'unique', 'automatic', true),
  ('iron_attendance',  NULL, 'global', 'Tay Vợt Chuyên Cần',    'Tham gia tích cực từ 20 buổi sinh hoạt giao lưu CLB.',                          'social_club', 'common',    'unique', 'automatic', true),
  -- 5 manual club-awarded fun Pickleball titles
  ('dink_master',      NULL, 'global', 'Thánh Dink Bếp',        'Bậc thầy bỏ nhỏ tinh tế khu vực Kitchen.',                                     'social_club', 'rare',      'unique', 'manual',    true),
  ('smash_king',       NULL, 'global', 'Cú Đập Sấm Sét',        'Chuyên gia đập bóng kết liễu uy lực trên sân.',                                'social_club', 'rare',      'unique', 'manual',    true),
  ('kitchen_guardian', NULL, 'global', 'Lá Chắn Khu Bếp',       'Phòng thủ cứu bóng kiên cường sát vạch Kitchen.',                              'social_club', 'rare',      'unique', 'manual',    true),
  ('clutch_comeback',  NULL, 'global', 'Vua Lội Ngược Dòng',    'Lật kèo ngoạn mục khi bị dẫn điểm sâu.',                                       'social_club', 'epic',      'unique', 'manual',    true),
  ('soul_of_club',     NULL, 'global', 'Linh Hồn Sân Bóng',     'Giữ lửa năng lượng tích cực và kết nối anh em CLB.',                           'social_club', 'legendary', 'unique', 'manual',    true)
ON CONFLICT (COALESCE(club_id, '00000000-0000-0000-0000-000000000000'::uuid), key)
DO UPDATE SET
  name        = EXCLUDED.name,
  description = EXCLUDED.description,
  category    = EXCLUDED.category,
  rarity      = EXCLUDED.rarity,
  unlock_mode = EXCLUDED.unlock_mode,
  active      = true,
  updated_at  = now();

-- 3. RPC for Club Staff to award a fun/club social title in 2 taps (is_club_staff + audit_logs)
CREATE OR REPLACE FUNCTION public.award_club_social_title(
  p_club_id UUID,
  p_target_user_id UUID,
  p_title_key TEXT,
  p_award_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_player_id UUID;
  v_def RECORD;
  v_membership RECORD;
  v_award_id UUID;
  v_notif_id UUID;
  v_clean_note TEXT := NULLIF(TRIM(p_award_note), '');
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Vui lòng đăng nhập';
  END IF;

  IF NOT public.is_club_staff(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Chỉ Ban điều hành CLB mới có quyền trao danh hiệu';
  END IF;

  SELECT id INTO v_player_id
  FROM public.players
  WHERE profile_id = p_target_user_id AND club_id = p_club_id
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_player_id IS NULL THEN
    SELECT p.id INTO v_player_id
    FROM public.players p
    WHERE p.profile_id = p_target_user_id
    ORDER BY p.created_at ASC
    LIMIT 1;
  END IF;

  IF v_player_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Không tìm thấy hồ sơ VĐV trong CLB';
  END IF;

  SELECT id, key, name, rarity, reward_frame_id
  INTO v_def
  FROM public.title_definitions
  WHERE key = p_title_key
    AND active = true
    AND (club_id = p_club_id OR club_id IS NULL)
  ORDER BY (club_id = p_club_id) DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Không tìm thấy danh hiệu %', p_title_key;
  END IF;

  SELECT cm.id, cm.membership_episode, cm.role
  INTO v_membership
  FROM public.club_members cm
  WHERE cm.club_id = p_club_id AND cm.user_id = p_target_user_id
  LIMIT 1;

  INSERT INTO public.title_awards (
    player_id, title_definition_id, scope_type, club_id, status,
    reason, award_note, awarded_at, awarded_by, approved_by, membership_snapshot
  )
  VALUES (
    v_player_id,
    v_def.id,
    'club',
    p_club_id,
    'approved',
    COALESCE(v_clean_note, 'Ban điều hành CLB vinh danh'),
    v_clean_note,
    now(),
    v_caller_id,
    v_caller_id,
    CASE
      WHEN v_membership.id IS NOT NULL THEN jsonb_build_object(
        'membership_id', v_membership.id,
        'episode', v_membership.membership_episode,
        'role', v_membership.role
      )
      ELSE NULL
    END
  )
  RETURNING id INTO v_award_id;

  INSERT INTO public.title_award_history (
    title_award_id, action, previous_state, new_state, reason, actor_id
  )
  VALUES (
    v_award_id, 'approved', NULL, 'approved', v_clean_note, v_caller_id
  );

  IF v_def.reward_frame_id IS NOT NULL THEN
    INSERT INTO public.player_unlocked_frames (player_id, frame_id, source_award_id)
    VALUES (v_player_id, v_def.reward_frame_id, v_award_id)
    ON CONFLICT (player_id, frame_id) DO NOTHING;
  END IF;

  INSERT INTO public.title_notifications (player_id, title_award_id, channel)
  VALUES (v_player_id, v_award_id, 'in_app')
  ON CONFLICT (player_id, title_award_id, channel) DO NOTHING
  RETURNING id INTO v_notif_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_caller_id,
    'club_social_title_awarded',
    'title_award',
    v_award_id,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'player_id', v_player_id,
      'title_key', v_def.key,
      'title_name', v_def.name,
      'award_note', v_clean_note
    )
  );

  RETURN jsonb_build_object(
    'award_id', v_award_id,
    'title_key', v_def.key,
    'title_name', v_def.name,
    'notification_id', v_notif_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.award_club_social_title(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_club_social_title(UUID, UUID, TEXT, TEXT) TO authenticated;

-- 4. Update get_visitor_trophy_cabinet to include club_name + tournament_slug in trophies, and award_note in titles
CREATE OR REPLACE FUNCTION public.get_visitor_trophy_cabinet(p_target_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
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
    p.id, p.display_name, p.avatar_url, p.cover_url, p.bio,
    p.dominant_hand, p.play_style, p.equipped_frame_id,
    p.featured_title_award_id, p.trophy_cabinet_visibility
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
      SELECT ta.id, td.key AS title_key, td.name, td.rarity, td.icon_asset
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
        ta.id, ta.scope_type, ta.club_id, c.name AS club_name, ta.awarded_at,
        COALESCE(ta.award_note, ta.reason) AS reason, ta.award_note, ta.visibility,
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
        ta.id, ta.tournament_id, t.name AS tournament_name, t.slug AS tournament_slug,
        c.name AS club_name, ta.tier_key, tt.name AS tier_name,
        ta.placement, ta.asset_key, pad.name AS asset_name, pad.asset_url, pad.rarity, ta.awarded_at
      FROM public.trophy_awards ta
      JOIN public.players pl ON pl.id = ta.player_id
      JOIN public.tournaments t ON t.id = ta.tournament_id
      LEFT JOIN public.clubs c ON c.id = t.club_id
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

NOTIFY pgrst, 'reload schema';
