-- ============================================================================
-- Migration 019: Gamification Activity Points RPC & Idempotent Triggers
-- ============================================================================
-- Strictly independent from Pickleball skill_tier / DUPR / match results.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.compute_club_activity_level(p_total_points INT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_total_points >= 1000 THEN 5
    WHEN p_total_points >= 500 THEN 4
    WHEN p_total_points >= 250 THEN 3
    WHEN p_total_points >= 100 THEN 2
    ELSE 1
  END;
$$;

CREATE OR REPLACE FUNCTION public.award_club_activity_points(
  p_club_id         UUID,
  p_user_id         UUID,
  p_action_type     TEXT,
  p_points          INT,
  p_idempotency_key TEXT,
  p_metadata        JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted_id UUID;
  v_new_total   INT;
  v_new_level   INT;
BEGIN
  IF p_points <= 0 THEN
    RAISE EXCEPTION 'Số điểm cộng phải lớn hơn 0';
  END IF;

  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id AND NOT public.is_club_staff(p_club_id) THEN
    RAISE EXCEPTION 'Không có quyền cộng điểm cho thành viên khác';
  END IF;

  INSERT INTO public.club_point_ledger (club_id, user_id, action_type, points, idempotency_key, metadata)
  VALUES (p_club_id, p_user_id, p_action_type, p_points, p_idempotency_key, COALESCE(p_metadata, '{}'::jsonb))
  ON CONFLICT (club_id, user_id, idempotency_key) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NULL THEN
    SELECT total_points, current_level
    INTO v_new_total, v_new_level
    FROM public.club_member_gamification
    WHERE club_id = p_club_id AND user_id = p_user_id;

    RETURN jsonb_build_object(
      'success', true,
      'already_awarded', true,
      'total_points', COALESCE(v_new_total, 0),
      'current_level', COALESCE(v_new_level, 1)
    );
  END IF;

  INSERT INTO public.club_member_gamification (club_id, user_id, total_points, current_level, updated_at)
  VALUES (p_club_id, p_user_id, p_points, public.compute_club_activity_level(p_points), now())
  ON CONFLICT (club_id, user_id) DO UPDATE
  SET
    total_points = public.club_member_gamification.total_points + p_points,
    current_level = public.compute_club_activity_level(public.club_member_gamification.total_points + p_points),
    updated_at = now()
  RETURNING total_points, current_level INTO v_new_total, v_new_level;

  RETURN jsonb_build_object(
    'success', true,
    'already_awarded', false,
    'total_points', v_new_total,
    'current_level', v_new_level
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.award_club_activity_points(UUID, UUID, TEXT, INT, TEXT, JSONB) TO authenticated;

-- Auto-award triggers (idempotent)
CREATE OR REPLACE FUNCTION public.trg_fn_award_post_points()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.award_club_activity_points(
    NEW.club_id,
    NEW.author_user_id,
    'create_post',
    10,
    'post:' || NEW.id::text,
    jsonb_build_object('post_id', NEW.id)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_award_post_points ON public.club_posts;
CREATE TRIGGER trg_award_post_points
  AFTER INSERT ON public.club_posts
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_award_post_points();

CREATE OR REPLACE FUNCTION public.trg_fn_award_story_points()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.award_club_activity_points(
    NEW.club_id,
    NEW.author_user_id,
    'create_story',
    8,
    'story:' || NEW.id::text,
    jsonb_build_object('story_id', NEW.id)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_award_story_points ON public.club_stories;
CREATE TRIGGER trg_award_story_points
  AFTER INSERT ON public.club_stories
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_award_story_points();

CREATE OR REPLACE FUNCTION public.trg_fn_award_rsvp_points()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club_id UUID;
BEGIN
  IF NEW.status = 'going' AND NEW.user_id IS NOT NULL THEN
    SELECT club_id INTO v_club_id FROM public.club_activities WHERE id = NEW.activity_id;
    IF v_club_id IS NOT NULL THEN
      PERFORM public.award_club_activity_points(
        v_club_id,
        NEW.user_id,
        'activity_rsvp',
        15,
        'rsvp:' || NEW.activity_id::text || ':' || NEW.player_id::text,
        jsonb_build_object('activity_id', NEW.activity_id)
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_award_rsvp_points ON public.club_activity_rsvps;
CREATE TRIGGER trg_award_rsvp_points
  AFTER INSERT OR UPDATE ON public.club_activity_rsvps
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_award_rsvp_points();
