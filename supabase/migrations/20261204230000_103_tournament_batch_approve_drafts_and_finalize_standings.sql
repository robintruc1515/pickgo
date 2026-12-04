-- Migration 103: Batch Approve Draft Scores & Finalize Event Standings Snapshots
-- 100% additive-only:
-- 1. Creates public.standings_snapshots (versioned finalized standings per category) + Realtime
-- 2. Enhances review_player_draft_score to record match_score_revisions on confirmation and accept 'approve'
-- 3. Creates batch_approve_submitted_matches(p_tournament_id, p_event_id)
-- 4. Creates finalize_event_standings_summary(p_tournament_id, p_event_id, p_standings_rows)

-- 1. Table: public.standings_snapshots
CREATE TABLE IF NOT EXISTS public.standings_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  version INT NOT NULL DEFAULT 1,
  standings_rows JSONB NOT NULL DEFAULT '[]'::jsonb,
  finalized_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  finalized_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT standings_snapshots_category_version_uniq UNIQUE (category_id, version)
);

CREATE INDEX IF NOT EXISTS idx_standings_snapshots_tournament_cat
  ON public.standings_snapshots (tournament_id, category_id, version DESC);

ALTER TABLE public.standings_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "standings_snapshots_public_select" ON public.standings_snapshots;
CREATE POLICY "standings_snapshots_public_select"
  ON public.standings_snapshots
  FOR SELECT
  USING (true);

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.standings_snapshots;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

-- 2. Enhance review_player_draft_score: also write match_score_revisions + accept 'approve'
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
  v_scores JSONB := '[]'::jsonb;
  v_new_version INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Vui lòng đăng nhập.';
  END IF;

  IF p_decision NOT IN ('confirm', 'approve', 'reject') THEN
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

  IF p_decision IN ('confirm', 'approve') THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'game_number', gs.game_number,
          'team1_score', gs.team1_score,
          'team2_score', gs.team2_score
        )
        ORDER BY gs.game_number
      ),
      '[]'::jsonb
    )
    INTO v_scores
    FROM public.game_scores gs
    WHERE gs.match_id = p_match_id;

    IF v_m.winner_id IS NULL OR jsonb_array_length(v_scores) = 0 THEN
      RAISE EXCEPTION 'INVALID_DRAFT_SCORE: Trận đấu thiếu tỷ số ván đấu hoặc đội thắng hợp lệ.';
    END IF;

    v_new_version := COALESCE(v_m.version, 1) + 1;

    UPDATE public.matches
    SET
      status = 'completed'::public.match_status,
      is_confirmed = true,
      confirmed_at = now(),
      completed_at = COALESCE(completed_at, now()),
      confirmed_by_user_id = v_uid,
      rejection_reason = NULL,
      version = v_new_version,
      updated_at = now()
    WHERE id = p_match_id;

    INSERT INTO public.match_score_revisions (
      match_id,
      tournament_id,
      version,
      previous_scores,
      new_scores,
      previous_winner_id,
      new_winner_id,
      reason,
      revised_by
    )
    VALUES (
      p_match_id,
      v_m.tournament_id,
      v_new_version,
      v_scores,
      v_scores,
      v_m.winner_id,
      v_m.winner_id,
      CASE
        WHEN v_is_staff THEN 'BTC duyệt điểm nháp VĐV'
        ELSE 'Đối thủ xác nhận điểm nháp VĐV'
      END,
      v_uid
    );

    IF v_m.group_id IS NULL THEN
      PERFORM public.advance_knockout_match_progression(p_match_id, false, NULL);
    END IF;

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
      v_tour.club_id,
      v_m.tournament_id,
      v_uid,
      'confirm_draft_score',
      'match',
      p_match_id,
      jsonb_build_object(
        'confirmed_by_staff', v_is_staff,
        'submitted_by_side', v_m.submitted_by_side,
        'version', v_new_version
      )
    );

    RETURN jsonb_build_object(
      'ok', true,
      'status', 'completed',
      'is_confirmed', true,
      'version', v_new_version
    );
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
      v_tour.club_id,
      v_m.tournament_id,
      v_uid,
      'reject_draft_score',
      'match',
      p_match_id,
      jsonb_build_object('reason', p_rejection_reason)
    );

    RETURN jsonb_build_object(
      'ok', true,
      'status', 'scheduled',
      'is_confirmed', false
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.review_player_draft_score(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_player_draft_score(UUID, TEXT, TEXT) TO authenticated;

-- 3. RPC: batch_approve_submitted_matches
CREATE OR REPLACE FUNCTION public.batch_approve_submitted_matches(
  p_tournament_id UUID,
  p_event_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_club_id UUID;
  v_match RECORD;
  v_scores JSONB;
  v_new_version INT;
  v_approved_ids UUID[] := ARRAY[]::UUID[];
  v_skipped_ids UUID[] := ARRAY[]::UUID[];
BEGIN
  IF v_uid IS NULL OR NOT public.is_tournament_organizer(
    p_tournament_id,
    ARRAY['director', 'coordinator', 'scorer']
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT club_id
  INTO v_club_id
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  FOR v_match IN
    SELECT *
    FROM public.matches m
    WHERE m.tournament_id = p_tournament_id
      AND (p_event_id IS NULL OR m.category_id = p_event_id)
      AND m.status = 'submitted'::public.match_status
    ORDER BY m.round ASC, m.match_index ASC
    FOR UPDATE
  LOOP
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'game_number', gs.game_number,
          'team1_score', gs.team1_score,
          'team2_score', gs.team2_score
        )
        ORDER BY gs.game_number
      ),
      '[]'::jsonb
    )
    INTO v_scores
    FROM public.game_scores gs
    WHERE gs.match_id = v_match.id;

    IF v_match.winner_id IS NULL
       OR (v_match.winner_id <> v_match.team1_id AND v_match.winner_id <> v_match.team2_id)
       OR jsonb_array_length(v_scores) = 0 THEN
      v_skipped_ids := array_append(v_skipped_ids, v_match.id);
      CONTINUE;
    END IF;

    v_new_version := COALESCE(v_match.version, 1) + 1;

    UPDATE public.matches
    SET
      status = 'completed'::public.match_status,
      is_confirmed = true,
      confirmed_at = now(),
      completed_at = COALESCE(completed_at, now()),
      confirmed_by_user_id = v_uid,
      rejection_reason = NULL,
      version = v_new_version,
      updated_at = now()
    WHERE id = v_match.id;

    INSERT INTO public.match_score_revisions (
      match_id,
      tournament_id,
      version,
      previous_scores,
      new_scores,
      previous_winner_id,
      new_winner_id,
      reason,
      revised_by
    )
    VALUES (
      v_match.id,
      p_tournament_id,
      v_new_version,
      v_scores,
      v_scores,
      v_match.winner_id,
      v_match.winner_id,
      'BTC duyệt hàng loạt để tổng kết BXH',
      v_uid
    );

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
      'batch_approve_player_draft',
      'match',
      v_match.id,
      jsonb_build_object(
        'category_id', v_match.category_id,
        'version', v_new_version,
        'winner_id', v_match.winner_id,
        'scores', v_scores
      )
    );

    IF v_match.group_id IS NULL THEN
      PERFORM public.advance_knockout_match_progression(v_match.id, false, NULL);
    END IF;

    v_approved_ids := array_append(v_approved_ids, v_match.id);
  END LOOP;

  RETURN jsonb_build_object(
    'approved_count', COALESCE(array_length(v_approved_ids, 1), 0),
    'approved_match_ids', to_jsonb(v_approved_ids),
    'skipped_match_ids', to_jsonb(v_skipped_ids),
    'tournament_id', p_tournament_id,
    'event_id', p_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.batch_approve_submitted_matches(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.batch_approve_submitted_matches(UUID, UUID) TO authenticated;

-- 4. RPC: finalize_event_standings_summary
CREATE OR REPLACE FUNCTION public.finalize_event_standings_summary(
  p_tournament_id UUID,
  p_event_id UUID,
  p_standings_rows JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_club_id UUID;
  v_cat RECORD;
  v_pending_drafts INT := 0;
  v_incomplete INT := 0;
  v_completed INT := 0;
  v_next_version INT := 1;
  v_finalized_at TIMESTAMPTZ := now();
  v_rows JSONB := COALESCE(p_standings_rows, '[]'::jsonb);
  v_top3 JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_tournament_organizer(
    p_tournament_id,
    ARRAY['director', 'coordinator']
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT club_id
  INTO v_club_id
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT id, name
  INTO v_cat
  FROM public.categories
  WHERE id = p_event_id
    AND tournament_id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT
    count(*) FILTER (WHERE m.status::TEXT = 'submitted'),
    count(*) FILTER (WHERE m.status::TEXT IN ('pending', 'scheduled', 'calling', 'in_progress')),
    count(*) FILTER (WHERE m.status::TEXT IN ('completed', 'walkover'))
  INTO v_pending_drafts, v_incomplete, v_completed
  FROM public.matches m
  WHERE m.tournament_id = p_tournament_id
    AND m.category_id = p_event_id;

  IF v_pending_drafts > 0 THEN
    RAISE EXCEPTION 'PENDING_DRAFTS_EXIST: Còn % trận điểm nháp chưa duyệt, vui lòng duyệt hoặc xử lý trước khi tổng kết BXH', v_pending_drafts
      USING ERRCODE = 'P0001';
  END IF;

  IF v_incomplete > 0 THEN
    RAISE EXCEPTION 'INCOMPLETE_MATCHES_EXIST: Vẫn còn % trận chưa có kết quả chính thức', v_incomplete
      USING ERRCODE = 'P0001';
  END IF;

  IF v_completed = 0 THEN
    RAISE EXCEPTION 'NO_COMPLETED_MATCHES: Nội dung chưa có trận hoàn thành để tổng kết BXH'
      USING ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(v_rows) <> 'array' THEN
    v_rows := '[]'::jsonb;
  END IF;

  SELECT COALESCE(MAX(version), 0) + 1
  INTO v_next_version
  FROM public.standings_snapshots
  WHERE category_id = p_event_id;

  INSERT INTO public.standings_snapshots (
    tournament_id,
    category_id,
    version,
    standings_rows,
    finalized_by,
    finalized_at
  )
  VALUES (
    p_tournament_id,
    p_event_id,
    v_next_version,
    v_rows,
    v_uid,
    v_finalized_at
  );

  SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
  INTO v_top3
  FROM (
    SELECT elem
    FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(elem, ord)
    WHERE ord <= 3
  ) sub;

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
    'finalize_event_standings',
    'event',
    p_event_id,
    jsonb_build_object(
      'category_name', v_cat.name,
      'snapshot_version', v_next_version,
      'finalized_at', v_finalized_at,
      'top3', v_top3
    )
  );

  RETURN jsonb_build_object(
    'event_id', p_event_id,
    'tournament_id', p_tournament_id,
    'finalized', true,
    'finalized_at', v_finalized_at,
    'snapshot_version', v_next_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_event_standings_summary(UUID, UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_event_standings_summary(UUID, UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
