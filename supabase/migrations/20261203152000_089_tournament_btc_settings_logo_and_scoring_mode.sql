-- Migration 089: Tournament BTC Settings (Logo + Player Score Mode)
-- 100% additive migration: adds tournaments.logo_url, tournaments.player_score_mode,
-- is_tournament_organizer(uuid, text[]), Storage RLS for tournament-logos/<tournament_id>/...,
-- atomic RPCs update_tournament_logo & update_tournament_player_score_mode,
-- and enforces player_score_mode in submit_player_draft_score.

-- 0. Role-parameterized helper: is_tournament_organizer(p_tournament_id, p_roles)
CREATE OR REPLACE FUNCTION public.is_tournament_organizer(
  p_tournament_id UUID,
  p_roles TEXT[] DEFAULT ARRAY['director', 'coordinator']
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tour RECORD;
BEGIN
  IF v_uid IS NULL OR p_tournament_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT id, club_id, created_by
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_tour.created_by = v_uid THEN
    RETURN true;
  END IF;

  IF v_tour.club_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = v_tour.club_id
      AND cm.user_id = v_uid
      AND cm.status = 'active'
      AND cm.role IN ('owner', 'admin')
  ) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.tournament_staff ts
    WHERE ts.tournament_id = p_tournament_id
      AND ts.user_id = v_uid
      AND COALESCE(ts.is_active, true) = true
      AND ts.role = ANY(p_roles)
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.is_tournament_organizer(UUID, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_tournament_organizer(UUID, TEXT[]) TO authenticated;

-- 1. Columns on public.tournaments
ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS player_score_mode TEXT NOT NULL DEFAULT 'director_only';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tournaments_player_score_mode_check'
      AND conrelid = 'public.tournaments'::regclass
  ) THEN
    ALTER TABLE public.tournaments
      ADD CONSTRAINT tournaments_player_score_mode_check
      CHECK (player_score_mode IN ('director_only', 'player_submit_confirm'));
  END IF;
END $$;

-- 2. Storage RLS for public-assets/tournament-logos/<tournament_id>/...
-- Tighten generic public_assets_insert_auth so it cannot bypass club-logos or tournament-logos checks
DROP POLICY IF EXISTS public_assets_insert_auth ON storage.objects;
CREATE POLICY public_assets_insert_auth ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'public-assets'
    AND COALESCE((storage.foldername(name))[1], '') NOT IN ('club-logos', 'tournament-logos')
  );

DROP POLICY IF EXISTS tournament_logos_btc_insert ON storage.objects;
CREATE POLICY tournament_logos_btc_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'tournament-logos'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_tournament_organizer(((storage.foldername(name))[2])::uuid, ARRAY['director', 'coordinator'])
  );

DROP POLICY IF EXISTS tournament_logos_btc_update ON storage.objects;
CREATE POLICY tournament_logos_btc_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'tournament-logos'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_tournament_organizer(((storage.foldername(name))[2])::uuid, ARRAY['director', 'coordinator'])
  )
  WITH CHECK (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'tournament-logos'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_tournament_organizer(((storage.foldername(name))[2])::uuid, ARRAY['director', 'coordinator'])
  );

DROP POLICY IF EXISTS tournament_logos_btc_delete ON storage.objects;
CREATE POLICY tournament_logos_btc_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'tournament-logos'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_tournament_organizer(((storage.foldername(name))[2])::uuid, ARRAY['director', 'coordinator'])
  );

-- 3. RPC: update_tournament_logo
CREATE OR REPLACE FUNCTION public.update_tournament_logo(
  p_tournament_id UUID,
  p_logo_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_old_logo TEXT;
  v_new_logo TEXT;
  v_club_id UUID;
BEGIN
  IF v_uid IS NULL OR NOT public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  SELECT logo_url, club_id
  INTO v_old_logo, v_club_id
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  v_new_logo := NULLIF(TRIM(p_logo_url), '');

  UPDATE public.tournaments
  SET logo_url = v_new_logo,
      updated_at = now()
  WHERE id = p_tournament_id;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_club_id,
    p_tournament_id,
    v_uid,
    'tournament_logo_updated',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'old_value', v_old_logo,
      'new_value', v_new_logo
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'logo_url', v_new_logo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_tournament_logo(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_tournament_logo(UUID, TEXT) TO authenticated;

-- 4. RPC: update_tournament_player_score_mode
CREATE OR REPLACE FUNCTION public.update_tournament_player_score_mode(
  p_tournament_id UUID,
  p_mode TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_old_mode TEXT;
  v_club_id UUID;
  v_updated_events INT := 0;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('director_only', 'player_submit_confirm') THEN
    RAISE EXCEPTION 'INVALID_SCORE_MODE';
  END IF;

  IF v_uid IS NULL OR NOT public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  END IF;

  SELECT player_score_mode, club_id
  INTO v_old_mode, v_club_id
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  UPDATE public.tournaments
  SET player_score_mode = p_mode,
      updated_at = now()
  WHERE id = p_tournament_id;

  UPDATE public.categories
  SET scoring_rules = jsonb_set(
        COALESCE(scoring_rules, '{}'::jsonb),
        '{score_confirmation_mode}',
        to_jsonb(p_mode),
        true
      )
  WHERE tournament_id = p_tournament_id;

  GET DIAGNOSTICS v_updated_events = ROW_COUNT;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_club_id,
    p_tournament_id,
    v_uid,
    'tournament_score_mode_updated',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'old_mode', v_old_mode,
      'new_mode', p_mode,
      'updated_events_count', v_updated_events
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'player_score_mode', p_mode,
    'updated_events_count', v_updated_events
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_tournament_player_score_mode(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_tournament_player_score_mode(UUID, TEXT) TO authenticated;

-- 5. Enforce player_score_mode in submit_player_draft_score
CREATE OR REPLACE FUNCTION public.submit_player_draft_score(
  p_match_id UUID,
  p_scores JSONB,
  p_winner_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_m RECORD;
  v_is_side_a BOOLEAN := false;
  v_is_side_b BOOLEAN := false;
  v_is_staff BOOLEAN := false;
  v_score_mode TEXT := 'director_only';
  v_side TEXT;
  v_loser_id UUID;
  v_set JSONB;
  v_idx INT := 0;
  v_notify_ids UUID[] := ARRAY[]::UUID[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Vui lòng đăng nhập để nhập điểm trận đấu.';
  END IF;

  SELECT * INTO v_m FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy trận đấu.';
  END IF;

  IF (v_m.status::TEXT = 'completed' AND COALESCE(v_m.is_confirmed, false) = true)
     OR v_m.status::TEXT IN ('walkover', 'cancelled') THEN
    RAISE EXCEPTION 'Trận đấu đã được chốt chính thức, không thể gửi điểm nháp.';
  END IF;

  IF p_winner_id IS NULL OR (p_winner_id <> v_m.team1_id AND p_winner_id <> v_m.team2_id) THEN
    RAISE EXCEPTION 'Đội thắng không hợp lệ.';
  END IF;

  v_loser_id := CASE WHEN p_winner_id = v_m.team1_id THEN v_m.team2_id ELSE v_m.team1_id END;
  v_is_staff := public.is_tournament_scorer_or_manager(v_m.tournament_id);

  SELECT COALESCE(
    NULLIF(c.scoring_rules->>'score_confirmation_mode', ''),
    t.player_score_mode,
    'director_only'
  )
  INTO v_score_mode
  FROM public.tournaments t
  LEFT JOIN public.categories c ON c.id = v_m.category_id
  WHERE t.id = v_m.tournament_id;

  IF NOT v_is_staff AND COALESCE(v_score_mode, 'director_only') = 'director_only' THEN
    RAISE EXCEPTION 'SELF_SCORING_DISABLED: Giải đấu đang ở chế độ Chỉ xem, chỉ BTC & Trọng tài mới được nhập điểm.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.team_roster tr
    LEFT JOIN public.players pl ON pl.id = tr.player_id
    WHERE tr.team_id = v_m.team1_id AND tr.is_active = true
      AND COALESCE(tr.profile_id, pl.profile_id) = v_uid
  ) INTO v_is_side_a;

  SELECT EXISTS (
    SELECT 1 FROM public.team_roster tr
    LEFT JOIN public.players pl ON pl.id = tr.player_id
    WHERE tr.team_id = v_m.team2_id AND tr.is_active = true
      AND COALESCE(tr.profile_id, pl.profile_id) = v_uid
  ) INTO v_is_side_b;

  IF v_is_side_a THEN
    v_side := 'a';
  ELSIF v_is_side_b THEN
    v_side := 'b';
  ELSIF v_is_staff THEN
    v_side := 'staff';
  ELSE
    RAISE EXCEPTION 'Bạn không phải VĐV trong trận đấu này hoặc thành viên BTC.';
  END IF;

  -- Replace draft game_scores
  DELETE FROM public.game_scores WHERE match_id = p_match_id;
  FOR v_set IN SELECT * FROM jsonb_array_elements(COALESCE(p_scores, '[]'::jsonb))
  LOOP
    v_idx := v_idx + 1;
    INSERT INTO public.game_scores (match_id, game_number, team1_score, team2_score)
    VALUES (
      p_match_id,
      COALESCE((v_set->>'game_number')::INT, v_idx),
      GREATEST(0, COALESCE((v_set->>'team1_score')::INT, 0)),
      GREATEST(0, COALESCE((v_set->>'team2_score')::INT, 0))
    );
  END LOOP;

  UPDATE public.matches
  SET
    status = 'submitted'::public.match_status,
    is_confirmed = false,
    winner_id = p_winner_id,
    loser_id = v_loser_id,
    submitted_by_user_id = v_uid,
    submitted_by_side = v_side,
    submitted_at = now(),
    rejection_reason = NULL,
    version = COALESCE(version, 1) + 1,
    updated_at = now()
  WHERE id = p_match_id;

  -- Collect opposing side user_ids for notification
  SELECT COALESCE(array_agg(DISTINCT COALESCE(tr.profile_id, pl.profile_id)), ARRAY[]::UUID[])
  INTO v_notify_ids
  FROM public.team_roster tr
  LEFT JOIN public.players pl ON pl.id = tr.player_id
  WHERE tr.team_id = (CASE WHEN v_side = 'a' THEN v_m.team2_id ELSE v_m.team1_id END)
    AND tr.is_active = true
    AND COALESCE(tr.profile_id, pl.profile_id) IS NOT NULL
    AND COALESCE(tr.profile_id, pl.profile_id) <> v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'match_id', p_match_id,
    'status', 'submitted',
    'submitted_by_side', v_side,
    'notify_user_ids', v_notify_ids
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
