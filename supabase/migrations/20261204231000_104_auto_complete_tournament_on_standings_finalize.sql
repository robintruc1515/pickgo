-- Migration 104: Auto-complete tournament when all events have finalized standings
-- 100% additive-only: enhances finalize_event_standings_summary so that once all events
-- with matches in a tournament are completed & finalized, tournaments.status transitions
-- automatically to 'completed' and records an audit_logs entry.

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
  v_old_status TEXT;
  v_cat RECORD;
  v_pending_drafts INT := 0;
  v_incomplete INT := 0;
  v_completed INT := 0;
  v_next_version INT := 1;
  v_finalized_at TIMESTAMPTZ := now();
  v_rows JSONB := COALESCE(p_standings_rows, '[]'::jsonb);
  v_top3 JSONB := '[]'::jsonb;
  v_tour_remaining INT := 0;
  v_unfinalized_cats INT := 0;
  v_tournament_status TEXT;
  v_tournament_auto_completed BOOLEAN := false;
BEGIN
  IF v_uid IS NULL OR NOT public.is_tournament_organizer(
    p_tournament_id,
    ARRAY['director', 'coordinator']
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT club_id, status::TEXT
  INTO v_club_id, v_old_status
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_tournament_status := v_old_status;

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

  -- Auto-complete tournament once all tournament matches & categories are finalized
  SELECT count(*)
  INTO v_tour_remaining
  FROM public.matches m
  WHERE m.tournament_id = p_tournament_id
    AND m.status::TEXT IN ('submitted', 'pending', 'scheduled', 'calling', 'in_progress');

  SELECT count(*)
  INTO v_unfinalized_cats
  FROM public.categories c
  WHERE c.tournament_id = p_tournament_id
    AND EXISTS (SELECT 1 FROM public.matches m WHERE m.category_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM public.standings_snapshots s WHERE s.category_id = c.id);

  IF v_tour_remaining = 0
     AND v_unfinalized_cats = 0
     AND COALESCE(v_old_status, '') NOT IN ('archived', 'cancelled') THEN
    IF v_old_status <> 'completed' THEN
      UPDATE public.tournaments
      SET
        status = 'completed'::public.tournament_status,
        updated_at = now()
      WHERE id = p_tournament_id
        AND status::TEXT NOT IN ('archived', 'cancelled');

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
        'tournament_auto_completed_on_standings_finalize',
        'tournament',
        p_tournament_id,
        jsonb_build_object(
          'previous_status', v_old_status,
          'new_status', 'completed',
          'triggered_by_category_id', p_event_id,
          'snapshot_version', v_next_version
        )
      );

      v_tournament_status := 'completed';
      v_tournament_auto_completed := true;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'event_id', p_event_id,
    'tournament_id', p_tournament_id,
    'finalized', true,
    'finalized_at', v_finalized_at,
    'snapshot_version', v_next_version,
    'tournament_status', v_tournament_status,
    'tournament_auto_completed', v_tournament_auto_completed
  );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_event_standings_summary(UUID, UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_event_standings_summary(UUID, UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
