-- Migration 113: Super-Admin-only Duplicate Phone Profile Detection & Soft-Merge Workflow
-- 100% ADDITIVE-ONLY: Zero hard-deletes on `profiles` or `matches`. Locked strictly to Super Admin.

-- 1. Normalized Phone Column + Backfill + Sync Trigger on `profile_private_contacts`
ALTER TABLE public.profile_private_contacts
  ADD COLUMN IF NOT EXISTS phone_normalized TEXT;

UPDATE public.profile_private_contacts
SET phone_normalized = public.normalize_vn_phone(phone_number)
WHERE phone_normalized IS DISTINCT FROM public.normalize_vn_phone(phone_number);

CREATE INDEX IF NOT EXISTS idx_profile_private_contacts_phone_norm
  ON public.profile_private_contacts(phone_normalized)
  WHERE phone_normalized IS NOT NULL;

CREATE OR REPLACE FUNCTION public.trg_fn_sync_profile_contact_phone_norm()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.phone_normalized := public.normalize_vn_phone(NEW.phone_number);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_profile_contact_phone_norm ON public.profile_private_contacts;
CREATE TRIGGER trg_sync_profile_contact_phone_norm
  BEFORE INSERT OR UPDATE OF phone_number
  ON public.profile_private_contacts
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_sync_profile_contact_phone_norm();

-- 2. Soft-merge tracking columns on `profiles`
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS merged_into_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS merged_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_merged_into
  ON public.profiles(merged_into_user_id)
  WHERE merged_into_user_id IS NOT NULL;

-- 3. Safe zero-PII duplicate warning helper for authenticated user editing their own phone
CREATE OR REPLACE FUNCTION public.check_my_phone_duplicate(p_phone TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_norm TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  v_norm := public.normalize_vn_phone(p_phone);
  IF v_norm IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.profile_private_contacts ppc
    JOIN public.profiles pr ON pr.id = ppc.user_id
    WHERE ppc.phone_normalized = v_norm
      AND ppc.user_id IS DISTINCT FROM v_uid
      AND pr.merged_into_user_id IS NULL
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_my_phone_duplicate(TEXT) TO authenticated;

-- 4. RPC 1 (Super Admin ONLY): list duplicate phone profile groups with comparison metrics
CREATE OR REPLACE FUNCTION public.admin_list_duplicate_phone_profiles()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_groups JSONB;
  v_total INTEGER;
BEGIN
  IF NOT (public.is_super_admin() OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  WITH dup_phones AS (
    SELECT ppc.phone_normalized
    FROM public.profile_private_contacts ppc
    JOIN public.profiles pr ON pr.id = ppc.user_id
    WHERE ppc.phone_normalized IS NOT NULL
      AND pr.merged_into_user_id IS NULL
    GROUP BY ppc.phone_normalized
    HAVING COUNT(*) >= 2
  ),
  profile_stats AS (
    SELECT
      ppc.phone_normalized,
      pr.id AS user_id,
      COALESCE(NULLIF(TRIM(pr.display_name), ''), NULLIF(TRIM(pr.full_name), ''), NULLIF(TRIM(pr.name), ''), 'Thành viên PickGo') AS display_name,
      au.email,
      pr.avatar_url,
      pr.gender::text AS gender,
      pr.created_at,
      COALESCE((
        SELECT COUNT(*)::INTEGER
        FROM public.club_members cm
        WHERE cm.user_id = pr.id
          AND cm.status = 'active'
      ), 0) AS clubs_count,
      (
        SELECT cm.role::text
        FROM public.club_members cm
        WHERE cm.user_id = pr.id
          AND cm.status = 'active'
        ORDER BY CASE cm.role::text
          WHEN 'owner' THEN 4
          WHEN 'admin' THEN 3
          WHEN 'coordinator' THEN 2
          WHEN 'member' THEN 1
          ELSE 0
        END DESC, cm.joined_at ASC
        LIMIT 1
      ) AS highest_club_role,
      (
        SELECT pl.id
        FROM public.players pl
        WHERE pl.profile_id = pr.id
        ORDER BY pl.created_at ASC
        LIMIT 1
      ) AS linked_player_id,
      COALESCE((
        SELECT COUNT(DISTINCT m.id)::INTEGER
        FROM public.players pl
        JOIN public.team_roster tr ON tr.player_id = pl.id
        JOIN public.matches m ON (m.team1_id = tr.team_id OR m.team2_id = tr.team_id)
        WHERE pl.profile_id = pr.id
          AND m.status = 'completed'
      ), 0) AS matches_count,
      (
        COALESCE((
          SELECT COUNT(*)::INTEGER
          FROM public.trophy_awards ta
          JOIN public.players pl ON pl.id = ta.player_id
          WHERE pl.profile_id = pr.id AND ta.status = 'approved'
        ), 0)
        + COALESCE((
          SELECT COUNT(*)::INTEGER
          FROM public.title_awards tia
          JOIN public.players pl ON pl.id = tia.player_id
          WHERE pl.profile_id = pr.id AND tia.status = 'approved'
        ), 0)
        + COALESCE((
          SELECT COUNT(*)::INTEGER
          FROM public.player_badges pb
          JOIN public.players pl ON pl.id = pb.player_id
          WHERE pl.profile_id = pr.id
        ), 0)
        + COALESCE((
          SELECT COUNT(*)::INTEGER
          FROM public.club_award_grants cag
          JOIN public.players pl ON pl.id = cag.player_id
          WHERE pl.profile_id = pr.id AND cag.grant_status = 'approved'
        ), 0)
      )::INTEGER AS badges_count
    FROM dup_phones dp
    JOIN public.profile_private_contacts ppc ON ppc.phone_normalized = dp.phone_normalized
    JOIN public.profiles pr ON pr.id = ppc.user_id AND pr.merged_into_user_id IS NULL
    LEFT JOIN auth.users au ON au.id = pr.id
  ),
  grouped AS (
    SELECT
      ps.phone_normalized,
      left(ps.phone_normalized, 4) || ' ••• ' || right(ps.phone_normalized, 3) AS masked_phone,
      COUNT(*)::INTEGER AS profile_count,
      jsonb_agg(
        jsonb_build_object(
          'user_id', ps.user_id,
          'display_name', ps.display_name,
          'email', ps.email,
          'avatar_url', ps.avatar_url,
          'gender', ps.gender,
          'created_at', ps.created_at,
          'clubs_count', ps.clubs_count,
          'highest_club_role', ps.highest_club_role,
          'linked_player_id', ps.linked_player_id,
          'matches_count', ps.matches_count,
          'badges_count', ps.badges_count
        )
        ORDER BY ps.matches_count DESC, ps.clubs_count DESC, ps.badges_count DESC, ps.created_at ASC
      ) AS profiles
    FROM profile_stats ps
    GROUP BY ps.phone_normalized
  )
  SELECT
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'phone_normalized', g.phone_normalized,
        'masked_phone', g.masked_phone,
        'profile_count', g.profile_count,
        'profiles', g.profiles
      )
      ORDER BY g.profile_count DESC, g.phone_normalized ASC
    ), '[]'::jsonb),
    COUNT(*)::INTEGER
  INTO v_groups, v_total
  FROM grouped g;

  RETURN jsonb_build_object(
    'groups', COALESCE(v_groups, '[]'::jsonb),
    'total_groups', COALESCE(v_total, 0)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_list_duplicate_phone_profiles() TO authenticated;

-- 5. RPC 2 (Super Admin ONLY): atomically merge secondary duplicate phone profile into primary
CREATE OR REPLACE FUNCTION public.admin_merge_duplicate_phone_profiles(
  p_primary_user_id UUID,
  p_secondary_user_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_primary_prof RECORD;
  v_secondary_prof RECORD;
  v_primary_name TEXT;
  v_primary_phone TEXT;
  v_secondary_phone TEXT;
  v_merged_clubs_count INTEGER := 0;
  v_merged_matches_count INTEGER := 0;
  v_sec_player RECORD;
  v_pri_player_id UUID;
  v_sec_member RECORD;
  v_pri_member RECORD;
  v_affected_club_ids UUID[] := '{}'::UUID[];
  v_cid UUID;
  v_lock_id UUID;
  v_sec_role_rank INTEGER;
  v_pri_role_rank INTEGER;
BEGIN
  IF NOT (public.is_super_admin() OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  IF p_primary_user_id IS NULL OR p_secondary_user_id IS NULL OR p_primary_user_id = p_secondary_user_id THEN
    RAISE EXCEPTION 'INVALID_MERGE_PARAMETERS';
  END IF;

  IF NULLIF(TRIM(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  -- Lock both profiles deterministically by UUID ascending to prevent deadlocks
  FOR v_lock_id IN
    SELECT id FROM public.profiles
    WHERE id IN (p_primary_user_id, p_secondary_user_id)
    ORDER BY id ASC
    FOR UPDATE
  LOOP
    NULL;
  END LOOP;

  SELECT
    p.*,
    COALESCE(NULLIF(TRIM(p.display_name), ''), NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.name), ''), 'Thành viên PickGo') AS resolved_name
  INTO v_primary_prof
  FROM public.profiles p
  WHERE p.id = p_primary_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRIMARY_PROFILE_NOT_FOUND';
  END IF;

  SELECT
    p.*,
    COALESCE(NULLIF(TRIM(p.display_name), ''), NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.name), ''), 'Thành viên PickGo') AS resolved_name
  INTO v_secondary_prof
  FROM public.profiles p
  WHERE p.id = p_secondary_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SECONDARY_PROFILE_NOT_FOUND';
  END IF;

  IF v_primary_prof.merged_into_user_id IS NOT NULL OR v_secondary_prof.merged_into_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'PROFILE_ALREADY_MERGED';
  END IF;

  SELECT phone_normalized INTO v_primary_phone
  FROM public.profile_private_contacts WHERE user_id = p_primary_user_id;

  SELECT phone_normalized INTO v_secondary_phone
  FROM public.profile_private_contacts WHERE user_id = p_secondary_user_id;

  IF v_primary_phone IS NULL OR v_secondary_phone IS NULL OR v_primary_phone <> v_secondary_phone THEN
    RAISE EXCEPTION 'PHONE_MISMATCH';
  END IF;

  v_primary_name := v_primary_prof.resolved_name;

  -- Lock all players belonging to either user in ascending id order
  FOR v_lock_id IN
    SELECT id FROM public.players
    WHERE profile_id IN (p_primary_user_id, p_secondary_user_id)
    ORDER BY id ASC
    FOR UPDATE
  LOOP
    NULL;
  END LOOP;

  -- Snapshot match & club counts being merged from secondary before mutation
  SELECT COALESCE(COUNT(DISTINCT m.id), 0)::INTEGER
  INTO v_merged_matches_count
  FROM public.players pl
  JOIN public.team_roster tr ON tr.player_id = pl.id
  JOIN public.matches m ON (m.team1_id = tr.team_id OR m.team2_id = tr.team_id)
  WHERE pl.profile_id = p_secondary_user_id
    AND m.status = 'completed';

  SELECT COALESCE(COUNT(*), 0)::INTEGER
  INTO v_merged_clubs_count
  FROM public.club_members
  WHERE user_id = p_secondary_user_id
    AND status = 'active';

  -- STEP A: Merge Player Layer (`players` & all referencing tables)
  FOR v_sec_player IN
    SELECT id, club_id
    FROM public.players
    WHERE profile_id = p_secondary_user_id
    ORDER BY id ASC
  LOOP
    IF v_sec_player.club_id IS NOT NULL THEN
      v_affected_club_ids := array_append(v_affected_club_ids, v_sec_player.club_id);
    END IF;

    SELECT id INTO v_pri_player_id
    FROM public.players
    WHERE profile_id = p_primary_user_id
      AND club_id IS NOT DISTINCT FROM v_sec_player.club_id
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_pri_player_id IS NULL THEN
      -- Primary has no player in this club (or inter-club NULL scope): re-link directly
      UPDATE public.players
      SET profile_id = p_primary_user_id,
          name = COALESCE(NULLIF(TRIM(name), ''), v_primary_name),
          updated_at = now()
      WHERE id = v_sec_player.id;

      UPDATE public.team_roster
      SET profile_id = p_primary_user_id,
          player_name = v_primary_name
      WHERE player_id = v_sec_player.id;

      UPDATE public.club_activity_rsvps
      SET user_id = p_primary_user_id
      WHERE player_id = v_sec_player.id
        AND user_id = p_secondary_user_id;

      UPDATE public.registrations
      SET user_id = p_primary_user_id
      WHERE player_id = v_sec_player.id
        AND (user_id IS NULL OR user_id = p_secondary_user_id);

      UPDATE public.club_leaderboard_entries
      SET user_id = p_primary_user_id,
          updated_at = now()
      WHERE player_id = v_sec_player.id;
    ELSE
      -- Both accounts have a player record in the same club scope: transfer all references to v_pri_player_id
      UPDATE public.team_roster
      SET player_id = v_pri_player_id,
          profile_id = p_primary_user_id,
          player_name = v_primary_name
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.team_roster tr2
          WHERE tr2.team_id = public.team_roster.team_id
            AND tr2.player_id = v_pri_player_id
        );
      DELETE FROM public.team_roster WHERE player_id = v_sec_player.id;

      UPDATE public.team_players
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.team_players tp2
          WHERE tp2.team_id = public.team_players.team_id
            AND tp2.player_id = v_pri_player_id
        );
      DELETE FROM public.team_players WHERE player_id = v_sec_player.id;

      UPDATE public.registrations
      SET player_id = v_pri_player_id,
          user_id = CASE WHEN user_id = p_secondary_user_id OR user_id IS NULL THEN p_primary_user_id ELSE user_id END
      WHERE player_id = v_sec_player.id;

      UPDATE public.registrations
      SET partner_player_id = v_pri_player_id
      WHERE partner_player_id = v_sec_player.id;

      UPDATE public.club_activity_rsvps
      SET player_id = v_pri_player_id,
          user_id = p_primary_user_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.club_activity_rsvps r2
          WHERE r2.activity_id = public.club_activity_rsvps.activity_id
            AND r2.player_id = v_pri_player_id
        );
      DELETE FROM public.club_activity_rsvps WHERE player_id = v_sec_player.id;

      UPDATE public.activity_attendance
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.activity_attendance aa2
          WHERE aa2.activity_id = public.activity_attendance.activity_id
            AND aa2.player_id = v_pri_player_id
        );
      DELETE FROM public.activity_attendance WHERE player_id = v_sec_player.id;

      -- Pair blacklists (player_a_id / player_b_id)
      UPDATE public.club_pair_blacklists
      SET player_a_id = v_pri_player_id
      WHERE player_a_id = v_sec_player.id
        AND player_b_id <> v_pri_player_id
        AND NOT EXISTS (
          SELECT 1 FROM public.club_pair_blacklists b2
          WHERE b2.club_id = public.club_pair_blacklists.club_id
            AND b2.series_key = public.club_pair_blacklists.series_key
            AND b2.player_a_id = v_pri_player_id
            AND b2.player_b_id = public.club_pair_blacklists.player_b_id
        );
      UPDATE public.club_pair_blacklists
      SET player_b_id = v_pri_player_id
      WHERE player_b_id = v_sec_player.id
        AND player_a_id <> v_pri_player_id
        AND NOT EXISTS (
          SELECT 1 FROM public.club_pair_blacklists b2
          WHERE b2.club_id = public.club_pair_blacklists.club_id
            AND b2.series_key = public.club_pair_blacklists.series_key
            AND b2.player_a_id = public.club_pair_blacklists.player_a_id
            AND b2.player_b_id = v_pri_player_id
        );
      DELETE FROM public.club_pair_blacklists
      WHERE player_a_id = v_sec_player.id OR player_b_id = v_sec_player.id;

      -- Badges, titles, trophies, frames
      UPDATE public.player_badges
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.player_badges pb2
          WHERE pb2.player_id = v_pri_player_id
            AND pb2.badge_id = public.player_badges.badge_id
            AND pb2.tournament_id IS NOT DISTINCT FROM public.player_badges.tournament_id
        );
      DELETE FROM public.player_badges WHERE player_id = v_sec_player.id;

      UPDATE public.title_awards
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.title_awards ta2
          WHERE ta2.player_id = v_pri_player_id
            AND ta2.title_definition_id = public.title_awards.title_definition_id
        );
      DELETE FROM public.title_awards WHERE player_id = v_sec_player.id;

      UPDATE public.trophy_awards
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.trophy_awards tr2
          WHERE tr2.tournament_id = public.trophy_awards.tournament_id
            AND tr2.player_id = v_pri_player_id
            AND tr2.placement = public.trophy_awards.placement
        );
      DELETE FROM public.trophy_awards WHERE player_id = v_sec_player.id;

      UPDATE public.club_award_grants
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id;

      UPDATE public.player_unlocked_frames
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.player_unlocked_frames f2
          WHERE f2.player_id = v_pri_player_id
            AND f2.frame_id = public.player_unlocked_frames.frame_id
        );
      DELETE FROM public.player_unlocked_frames WHERE player_id = v_sec_player.id;

      -- Water & Scar social tables
      UPDATE public.water_match_participants
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.water_match_participants w2
          WHERE w2.water_match_id = public.water_match_participants.water_match_id
            AND w2.player_id = v_pri_player_id
        );
      DELETE FROM public.water_match_participants WHERE player_id = v_sec_player.id;

      UPDATE public.scar_session_participants
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.scar_session_participants sp2
          WHERE sp2.session_id = public.scar_session_participants.session_id
            AND sp2.player_id = v_pri_player_id
        );
      DELETE FROM public.scar_session_participants WHERE player_id = v_sec_player.id;

      UPDATE public.scar_match_participants
      SET player_id = v_pri_player_id
      WHERE player_id = v_sec_player.id
        AND NOT EXISTS (
          SELECT 1 FROM public.scar_match_participants mp2
          WHERE mp2.scar_match_id = public.scar_match_participants.scar_match_id
            AND mp2.player_id = v_pri_player_id
        );
      DELETE FROM public.scar_match_participants WHERE player_id = v_sec_player.id;

      -- Other player FK references
      UPDATE public.club_recognitions SET player_id = v_pri_player_id WHERE player_id = v_sec_player.id;
      UPDATE public.club_dues SET player_id = v_pri_player_id WHERE player_id = v_sec_player.id;
      UPDATE public.club_fund_ledger SET player_id = v_pri_player_id WHERE player_id = v_sec_player.id;
      UPDATE public.club_post_media_tags SET tagged_player_id = v_pri_player_id WHERE tagged_player_id = v_sec_player.id;
      UPDATE public.memory_photo_tags SET player_id = v_pri_player_id WHERE player_id = v_sec_player.id;
      UPDATE public.external_achievements SET player_id = v_pri_player_id WHERE player_id = v_sec_player.id;
      UPDATE public.hall_nominations SET nominee_player_id = v_pri_player_id WHERE nominee_player_id = v_sec_player.id;
      UPDATE public.hall_records SET holder_player_id = v_pri_player_id WHERE holder_player_id = v_sec_player.id;
      UPDATE public.match_substitutions SET in_player_id = v_pri_player_id WHERE in_player_id = v_sec_player.id;
      UPDATE public.match_substitutions SET out_player_id = v_pri_player_id WHERE out_player_id = v_sec_player.id;
      UPDATE public.tournament_player_claims SET target_player_id = v_pri_player_id WHERE target_player_id = v_sec_player.id;
      UPDATE public.tournament_player_claim_links SET player_id = v_pri_player_id WHERE player_id = v_sec_player.id;

      DELETE FROM public.club_leaderboard_entries WHERE player_id = v_sec_player.id;
      DELETE FROM public.player_hidden_ratings WHERE player_id = v_sec_player.id;
      DELETE FROM public.player_skill_badges WHERE player_id = v_sec_player.id;
      DELETE FROM public.club_top_tier_honors WHERE player_id = v_sec_player.id;

      -- Soft-detach secondary player row (zero hard deletion)
      UPDATE public.players
      SET profile_id = NULL,
          notes = COALESCE(NULLIF(notes, '') || ' | ', '') || 'Merged into player ' || v_pri_player_id::text,
          updated_at = now()
      WHERE id = v_sec_player.id;
    END IF;
  END LOOP;

  -- STEP B: Merge Account Layer (`club_members`, `club_posts`, `club_chat_messages`, `tournament_staff`)
  FOR v_sec_member IN
    SELECT *
    FROM public.club_members
    WHERE user_id = p_secondary_user_id
    ORDER BY joined_at ASC
    FOR UPDATE
  LOOP
    v_affected_club_ids := array_append(v_affected_club_ids, v_sec_member.club_id);

    SELECT * INTO v_pri_member
    FROM public.club_members
    WHERE club_id = v_sec_member.club_id
      AND user_id = p_primary_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
      UPDATE public.club_members
      SET user_id = p_primary_user_id,
          updated_at = now()
      WHERE id = v_sec_member.id;
    ELSE
      v_sec_role_rank := CASE v_sec_member.role::text
        WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'coordinator' THEN 2 WHEN 'member' THEN 1 ELSE 0 END;
      v_pri_role_rank := CASE v_pri_member.role::text
        WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'coordinator' THEN 2 WHEN 'member' THEN 1 ELSE 0 END;

      IF v_sec_role_rank > v_pri_role_rank OR (v_sec_member.status = 'active' AND v_pri_member.status <> 'active') THEN
        UPDATE public.club_members
        SET role = CASE WHEN v_sec_role_rank > v_pri_role_rank THEN v_sec_member.role ELSE v_pri_member.role END,
            status = CASE WHEN v_sec_member.status = 'active' OR v_pri_member.status = 'active' THEN 'active' ELSE v_pri_member.status END,
            updated_at = now()
        WHERE id = v_pri_member.id;
      END IF;

      -- Soft-close secondary club membership
      UPDATE public.club_members
      SET status = 'left',
          left_at = COALESCE(left_at, now()),
          join_note = COALESCE(NULLIF(join_note, '') || ' | ', '') || 'Merged into user ' || p_primary_user_id::text,
          updated_at = now()
      WHERE id = v_sec_member.id;
    END IF;
  END LOOP;

  -- Content & Operations ownership transfer
  UPDATE public.club_posts
  SET author_user_id = p_primary_user_id,
      updated_at = now()
  WHERE author_user_id = p_secondary_user_id;

  UPDATE public.club_chat_messages
  SET sender_user_id = p_primary_user_id
  WHERE sender_user_id = p_secondary_user_id;

  UPDATE public.tournament_staff
  SET user_id = p_primary_user_id,
      updated_at = now()
  WHERE user_id = p_secondary_user_id
    AND NOT EXISTS (
      SELECT 1 FROM public.tournament_staff ts2
      WHERE ts2.tournament_id = public.tournament_staff.tournament_id
        AND ts2.user_id = p_primary_user_id
    );

  UPDATE public.tournament_staff
  SET is_active = false,
      updated_at = now()
  WHERE user_id = p_secondary_user_id;

  -- STEP C: Soft-close secondary profile & clear its phone so duplicate group resolves cleanly
  UPDATE public.profiles
  SET merged_into_user_id = p_primary_user_id,
      merged_at = now(),
      merged_by = v_actor_id,
      updated_at = now()
  WHERE id = p_secondary_user_id;

  UPDATE public.profile_private_contacts
  SET phone_number = NULL,
      phone_normalized = NULL,
      updated_at = now()
  WHERE user_id = p_secondary_user_id;

  -- Rebuild club leaderboards for affected clubs
  IF to_regprocedure('public.rebuild_club_leaderboard(uuid)') IS NOT NULL THEN
    FOR v_cid IN
      SELECT DISTINCT cid FROM unnest(v_affected_club_ids) AS cid WHERE cid IS NOT NULL
    LOOP
      PERFORM public.rebuild_club_leaderboard(v_cid);
    END LOOP;
  END IF;

  -- STEP D: Immutable audit log entry
  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_actor_id,
    'super_admin_merge_duplicate_phone_profile',
    'profile',
    p_primary_user_id,
    jsonb_build_object(
      'primary_user_id', p_primary_user_id,
      'primary_display_name', v_primary_name,
      'secondary_user_id', p_secondary_user_id,
      'secondary_display_name', v_secondary_prof.resolved_name,
      'phone_normalized', v_primary_phone,
      'reason', TRIM(p_reason),
      'merged_clubs_count', v_merged_clubs_count,
      'merged_matches_count', v_merged_matches_count
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'primary_user_id', p_primary_user_id,
    'secondary_user_id', p_secondary_user_id,
    'phone_normalized', v_primary_phone,
    'merged_clubs_count', v_merged_clubs_count,
    'merged_matches_count', v_merged_matches_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_merge_duplicate_phone_profiles(UUID, UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
