-- ============================================================================
-- Migration 084: Tournament Organizers (BTC) & Player Self-Scoring Draft Flow
-- - Adds 'submitted' to match_status enum
-- - Adds draft/review tracking columns to public.matches
-- - Adds is_active + unique active organizer index to public.tournament_staff
-- - Adds 4 atomic RPCs:
--   1. manage_tournament_organizer
--   2. get_tournament_organizers
--   3. submit_player_draft_score
--   4. review_player_draft_score
-- ============================================================================

ALTER TYPE public.match_status ADD VALUE IF NOT EXISTS 'submitted';

-- 1. Extend public.matches (idempotent)
ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS submitted_by_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS submitted_by_side TEXT CHECK (submitted_by_side IN ('a', 'b', 'staff')),
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS confirmed_by_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 2. Extend public.tournament_staff (idempotent)
ALTER TABLE public.tournament_staff
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_staff_unique_active_organizer
  ON public.tournament_staff (tournament_id, user_id)
  WHERE user_id IS NOT NULL AND is_active = true AND role IN ('director', 'coordinator', 'scorer');

-- Update is_tournament_manager to respect is_active
CREATE OR REPLACE FUNCTION public.is_tournament_manager(p_tournament_id UUID)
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

  IF EXISTS (
    SELECT 1
    FROM public.tournament_staff ts
    WHERE ts.tournament_id = p_tournament_id
      AND ts.user_id = v_uid
      AND COALESCE(ts.is_active, true) = true
      AND ts.role IN ('director', 'coordinator')
  ) THEN
    RETURN true;
  END IF;

  IF v_tour.club_id IS NOT NULL AND (
    public.is_club_staff(v_tour.club_id) OR public.is_club_admin(v_tour.club_id)
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

-- Helper: can user confirm/score a tournament match as staff (includes 'scorer')
CREATE OR REPLACE FUNCTION public.is_tournament_scorer_or_manager(p_tournament_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_tournament_id IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_tournament_manager(p_tournament_id) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.tournament_staff ts
    WHERE ts.tournament_id = p_tournament_id
      AND ts.user_id = v_uid
      AND COALESCE(ts.is_active, true) = true
      AND ts.role = 'scorer'
  );
END;
$$;

-- 3. RPC: get_tournament_organizers (active organizers + club member candidates)
CREATE OR REPLACE FUNCTION public.get_tournament_organizers(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tour RECORD;
  v_organizers JSONB := '[]'::jsonb;
  v_candidates JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT id, club_id, created_by INTO v_tour
  FROM public.tournaments WHERE id = p_tournament_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tournament not found';
  END IF;

  IF NOT public.is_tournament_scorer_or_manager(p_tournament_id) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'staff_id', ts.id,
    'user_id', ts.user_id,
    'role', ts.role,
    'display_name', COALESCE(pr.display_name, pr.name, 'Thành viên'),
    'avatar_url', pr.avatar_url,
    'is_creator', (ts.user_id = v_tour.created_by),
    'created_at', ts.created_at
  ) ORDER BY (ts.user_id = v_tour.created_by) DESC, ts.created_at ASC), '[]'::jsonb)
  INTO v_organizers
  FROM public.tournament_staff ts
  JOIN public.profiles pr ON pr.id = ts.user_id
  WHERE ts.tournament_id = p_tournament_id
    AND COALESCE(ts.is_active, true) = true
    AND ts.role IN ('director', 'coordinator', 'scorer');

  IF v_tour.club_id IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'user_id', cm.user_id,
      'display_name', COALESCE(pr.display_name, pr.name, 'Thành viên'),
      'avatar_url', pr.avatar_url,
      'club_role', cm.role
    ) ORDER BY COALESCE(pr.display_name, pr.name)), '[]'::jsonb)
    INTO v_candidates
    FROM public.club_members cm
    JOIN public.profiles pr ON pr.id = cm.user_id
    WHERE cm.club_id = v_tour.club_id
      AND cm.status = 'active'
      AND cm.user_id <> v_tour.created_by
      AND NOT EXISTS (
        SELECT 1 FROM public.tournament_staff ts
        WHERE ts.tournament_id = p_tournament_id
          AND ts.user_id = cm.user_id
          AND COALESCE(ts.is_active, true) = true
          AND ts.role IN ('director', 'coordinator', 'scorer')
      );
  END IF;

  RETURN jsonb_build_object(
    'organizers', v_organizers,
    'candidates', v_candidates,
    'can_manage', public.is_tournament_manager(p_tournament_id)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_tournament_organizers(UUID) TO authenticated;

-- 4. RPC: manage_tournament_organizer
CREATE OR REPLACE FUNCTION public.manage_tournament_organizer(
  p_tournament_id UUID,
  p_action TEXT,
  p_user_id UUID DEFAULT NULL,
  p_role TEXT DEFAULT 'coordinator',
  p_staff_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tour RECORD;
  v_staff RECORD;
BEGIN
  IF v_uid IS NULL OR NOT public.is_tournament_manager(p_tournament_id) THEN
    RAISE EXCEPTION 'Chỉ Trưởng BTC hoặc Quản trị CLB mới có quyền phân quyền BTC giải.';
  END IF;

  SELECT id, club_id, created_by INTO v_tour
  FROM public.tournaments WHERE id = p_tournament_id;

  IF p_role NOT IN ('director', 'coordinator', 'scorer') THEN
    RAISE EXCEPTION 'Vai trò không hợp lệ: %', p_role;
  END IF;

  IF p_action = 'add' THEN
    IF p_user_id IS NULL THEN
      RAISE EXCEPTION 'Thiếu user_id';
    END IF;

    INSERT INTO public.tournament_staff (tournament_id, user_id, role, assigned_by, is_active, updated_at)
    VALUES (p_tournament_id, p_user_id, p_role, v_uid, true, now())
    ON CONFLICT (tournament_id, user_id)
    WHERE user_id IS NOT NULL AND is_active = true AND role IN ('director', 'coordinator', 'scorer')
    DO UPDATE SET role = EXCLUDED.role, updated_at = now();

    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (v_tour.club_id, p_tournament_id, v_uid, 'manage_tournament_organizer', 'tournament_staff', p_user_id,
      jsonb_build_object('op', 'add', 'role', p_role));

    RETURN jsonb_build_object('ok', true, 'op', 'add');

  ELSIF p_action = 'update_role' THEN
    UPDATE public.tournament_staff
    SET role = p_role, updated_at = now()
    WHERE id = p_staff_id AND tournament_id = p_tournament_id
    RETURNING * INTO v_staff;

    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (v_tour.club_id, p_tournament_id, v_uid, 'manage_tournament_organizer', 'tournament_staff', COALESCE(v_staff.user_id, p_staff_id),
      jsonb_build_object('op', 'update_role', 'role', p_role));

    RETURN jsonb_build_object('ok', true, 'op', 'update_role');

  ELSIF p_action = 'remove' THEN
    SELECT * INTO v_staff FROM public.tournament_staff WHERE id = p_staff_id AND tournament_id = p_tournament_id;
    IF FOUND AND v_staff.user_id = v_tour.created_by THEN
      RAISE EXCEPTION 'Không thể gỡ người tạo giải khỏi Ban Tổ Chức.';
    END IF;

    UPDATE public.tournament_staff
    SET is_active = false, updated_at = now()
    WHERE id = p_staff_id AND tournament_id = p_tournament_id;

    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (v_tour.club_id, p_tournament_id, v_uid, 'manage_tournament_organizer', 'tournament_staff', COALESCE(v_staff.user_id, p_staff_id),
      jsonb_build_object('op', 'remove'));

    RETURN jsonb_build_object('ok', true, 'op', 'remove');
  ELSE
    RAISE EXCEPTION 'Hành động không hợp lệ: %', p_action;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.manage_tournament_organizer(UUID, TEXT, UUID, TEXT, UUID) TO authenticated;

-- 5. RPC: submit_player_draft_score (Player submits draft -> status = 'submitted', is_confirmed = false)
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

GRANT EXECUTE ON FUNCTION public.submit_player_draft_score(UUID, JSONB, UUID) TO authenticated;

-- 6. RPC: review_player_draft_score (Opponent or BTC confirms or rejects)
CREATE OR REPLACE FUNCTION public.review_player_draft_score(
  p_match_id UUID,
  p_decision TEXT,
  p_rejection_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_m RECORD;
  v_tour RECORD;
  v_is_side_a BOOLEAN := false;
  v_is_side_b BOOLEAN := false;
  v_is_staff BOOLEAN := false;
  v_is_opponent BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Vui lòng đăng nhập.';
  END IF;

  IF p_decision NOT IN ('confirm', 'reject') THEN
    RAISE EXCEPTION 'Quyết định không hợp lệ: %', p_decision;
  END IF;

  SELECT * INTO v_m FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy trận đấu.';
  END IF;

  IF v_m.status::TEXT <> 'submitted' THEN
    RAISE EXCEPTION 'Trận đấu không ở trạng thái chờ xác nhận.';
  END IF;

  SELECT id, club_id INTO v_tour FROM public.tournaments WHERE id = v_m.tournament_id;
  v_is_staff := public.is_tournament_scorer_or_manager(v_m.tournament_id);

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

  v_is_opponent :=
    (v_m.submitted_by_side = 'a' AND v_is_side_b)
    OR (v_m.submitted_by_side = 'b' AND v_is_side_a)
    OR (v_m.submitted_by_side = 'staff' AND (v_is_side_a OR v_is_side_b));

  IF NOT (v_is_opponent OR v_is_staff) THEN
    RAISE EXCEPTION 'Chỉ đối thủ hoặc Thành viên BTC mới có quyền xác nhận/từ chối điểm nháp.';
  END IF;

  IF p_decision = 'confirm' THEN
    UPDATE public.matches
    SET
      status = 'completed'::public.match_status,
      is_confirmed = true,
      confirmed_at = now(),
      completed_at = COALESCE(completed_at, now()),
      confirmed_by_user_id = v_uid,
      rejection_reason = NULL,
      version = COALESCE(version, 1) + 1,
      updated_at = now()
    WHERE id = p_match_id;

    -- Advance knockout tree if applicable
    IF v_m.group_id IS NULL THEN
      PERFORM public.advance_knockout_match_progression(p_match_id, false, NULL);
    END IF;

    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (v_tour.club_id, v_m.tournament_id, v_uid, 'confirm_draft_score', 'match', p_match_id,
      jsonb_build_object('confirmed_by_staff', v_is_staff, 'submitted_by_side', v_m.submitted_by_side));

    RETURN jsonb_build_object('ok', true, 'status', 'completed', 'is_confirmed', true);
  ELSE
    DELETE FROM public.game_scores WHERE match_id = p_match_id;

    UPDATE public.matches
    SET
      status = 'scheduled'::public.match_status,
      is_confirmed = false,
      winner_id = NULL,
      loser_id = NULL,
      rejection_reason = COALESCE(NULLIF(TRIM(p_rejection_reason), ''), 'Đối thủ / BTC yêu cầu nhập lại tỷ số'),
      version = COALESCE(version, 1) + 1,
      updated_at = now()
    WHERE id = p_match_id;

    INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
    VALUES (v_tour.club_id, v_m.tournament_id, v_uid, 'reject_draft_score', 'match', p_match_id,
      jsonb_build_object('reason', p_rejection_reason));

    RETURN jsonb_build_object('ok', true, 'status', 'scheduled', 'is_confirmed', false);
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.review_player_draft_score(UUID, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
