-- Migration 045: Grant Coder / Super Admin highest privilege to test@pickgo.vn
-- Allows viewing all profiles & trophy cabinets regardless of privacy settings.
-- 100% additive-only.

-- 1. Optional role_label column on super_admins + seed test@pickgo.vn
ALTER TABLE public.super_admins
  ADD COLUMN IF NOT EXISTS role_label TEXT NOT NULL DEFAULT 'super_admin';

INSERT INTO public.super_admins (user_id, role_label)
SELECT id, 'coder'
FROM auth.users
WHERE email = 'test@pickgo.vn'
ON CONFLICT (user_id) DO UPDATE SET role_label = 'coder';

-- 2. Super Admin / Coder SELECT policies on private profiles, contacts, awards, titles, evidence & frames
DROP POLICY IF EXISTS "profile_private_contacts_super_admin_select" ON public.profile_private_contacts;
CREATE POLICY "profile_private_contacts_super_admin_select"
  ON public.profile_private_contacts FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS "title_awards_super_admin_select" ON public.title_awards;
CREATE POLICY "title_awards_super_admin_select"
  ON public.title_awards FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS "title_evidence_links_super_admin_select" ON public.title_evidence_links;
CREATE POLICY "title_evidence_links_super_admin_select"
  ON public.title_evidence_links FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS "player_unlocked_frames_super_admin_select" ON public.player_unlocked_frames;
CREATE POLICY "player_unlocked_frames_super_admin_select"
  ON public.player_unlocked_frames FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS "external_achievements_super_admin_select" ON public.external_achievements;
CREATE POLICY "external_achievements_super_admin_select"
  ON public.external_achievements FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS "club_award_grants_super_admin_select" ON public.club_award_grants;
CREATE POLICY "club_award_grants_super_admin_select"
  ON public.club_award_grants FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS "achievement_evidence_super_admin_select" ON public.achievement_evidence;
CREATE POLICY "achievement_evidence_super_admin_select"
  ON public.achievement_evidence FOR SELECT TO authenticated
  USING (public.is_super_admin());

-- 3. Update get_visitor_trophy_cabinet so Super Admin / Coder can view all private/club_only profiles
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
          OR v_is_super_admin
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
          OR v_is_super_admin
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
    'is_super_admin', v_is_super_admin,
    'shares_club', v_shares_club,
    'titles', v_titles,
    'grants', v_grants
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
