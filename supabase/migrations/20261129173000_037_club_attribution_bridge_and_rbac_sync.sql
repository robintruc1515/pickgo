-- ============================================================================
-- Migration 037: Phase D1 — Club Attribution Bridge & Unified 7-Role RBAC Sync
-- ============================================================================
-- 1. Unify is_club_admin / is_club_staff to delegate to has_club_role (respects
--    status = 'active' and club_membership_roles.revoked_at IS NULL).
-- 2. Extend process_rank_outbox_batch to record club_attribution_events ONLY
--    when club_id IS NOT NULL (independent tournaments never pollute club
--    leaderboards) and refresh club_leaderboard_entries.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_club_admin(p_club_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.has_club_role(p_club_id, ARRAY['owner', 'admin']);
$$;

CREATE OR REPLACE FUNCTION public.is_club_staff(p_club_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.has_club_role(p_club_id, ARRAY['owner', 'admin']);
$$;

CREATE OR REPLACE FUNCTION public.process_rank_outbox_batch(p_limit integer DEFAULT 25)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_evt       RECORD;
  v_processed INT := 0;
  v_pid       UUID;
  v_uid       UUID;
  v_winner_id UUID;
  v_loser_id  UUID;
BEGIN
  FOR v_evt IN
    SELECT *
    FROM public.rank_event_outbox
    WHERE status IN ('pending', 'failed')
    ORDER BY created_at ASC
    LIMIT GREATEST(1, LEAST(p_limit, 100))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.rank_event_outbox SET status = 'processing' WHERE id = v_evt.id;
    BEGIN
      IF v_evt.event_type = 'attendance.verified' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.rank_processed_events
          WHERE event_id = v_evt.id AND subscriber_name = 'rank_xp_updater'
        ) THEN
          v_uid := NULLIF(v_evt.payload ->> 'user_id', '')::uuid;

          PERFORM public.apply_rank_xp_delta(
            v_uid,
            v_evt.club_id,
            'activity',
            15,
            v_evt.id,
            v_evt.idempotency_key,
            v_evt.payload
          );

          IF v_evt.club_id IS NOT NULL AND v_uid IS NOT NULL THEN
            INSERT INTO public.club_attribution_events (
              source_system, source_event_id, club_id, activity_id,
              user_id, player_id, points_awarded, attendance_delta, occurred_at
            )
            VALUES (
              'rank_outbox',
              v_evt.id::text,
              v_evt.club_id,
              NULLIF(v_evt.payload ->> 'activity_id', '')::uuid,
              v_uid,
              NULLIF(v_evt.payload ->> 'player_id', '')::uuid,
              15,
              1,
              COALESCE(v_evt.created_at, now())
            )
            ON CONFLICT (source_system, source_event_id, user_id) DO NOTHING;

            PERFORM public.rebuild_club_leaderboard(v_evt.club_id, 'all_time');
            PERFORM public.rebuild_club_leaderboard(v_evt.club_id, 'monthly');
          END IF;

          INSERT INTO public.rank_processed_events (event_id, subscriber_name)
          VALUES (v_evt.id, 'rank_xp_updater') ON CONFLICT DO NOTHING;
        END IF;

      ELSIF v_evt.event_type = 'match.verified' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.rank_processed_events
          WHERE event_id = v_evt.id AND subscriber_name = 'rank_xp_updater'
        ) THEN
          v_winner_id := NULLIF(v_evt.payload ->> 'winner_id', '')::uuid;
          v_loser_id := NULLIF(v_evt.payload ->> 'loser_id', '')::uuid;

          IF v_winner_id IS NOT NULL THEN
            FOR v_pid IN
              SELECT DISTINCT p.profile_id
              FROM public.team_roster tr
              JOIN public.players p ON p.id = tr.player_id
              WHERE tr.team_id = v_winner_id AND tr.is_active = true AND p.profile_id IS NOT NULL
            LOOP
              PERFORM public.apply_rank_xp_delta(
                v_pid, v_evt.club_id, 'competitive', 20, v_evt.id,
                v_evt.idempotency_key || ':win:' || v_pid::text, v_evt.payload
              );

              IF v_evt.club_id IS NOT NULL THEN
                INSERT INTO public.club_attribution_events (
                  source_system, source_event_id, club_id, tournament_id,
                  user_id, points_awarded, wins_delta, matches_delta, occurred_at
                )
                VALUES (
                  'rank_outbox',
                  v_evt.id::text,
                  v_evt.club_id,
                  v_evt.tournament_id,
                  v_pid,
                  20,
                  1,
                  1,
                  COALESCE(v_evt.created_at, now())
                )
                ON CONFLICT (source_system, source_event_id, user_id) DO NOTHING;
              END IF;
            END LOOP;
          END IF;

          IF v_loser_id IS NOT NULL THEN
            FOR v_pid IN
              SELECT DISTINCT p.profile_id
              FROM public.team_roster tr
              JOIN public.players p ON p.id = tr.player_id
              WHERE tr.team_id = v_loser_id AND tr.is_active = true AND p.profile_id IS NOT NULL
            LOOP
              PERFORM public.apply_rank_xp_delta(
                v_pid, v_evt.club_id, 'competitive', 10, v_evt.id,
                v_evt.idempotency_key || ':play:' || v_pid::text, v_evt.payload
              );

              IF v_evt.club_id IS NOT NULL THEN
                INSERT INTO public.club_attribution_events (
                  source_system, source_event_id, club_id, tournament_id,
                  user_id, points_awarded, wins_delta, matches_delta, occurred_at
                )
                VALUES (
                  'rank_outbox',
                  v_evt.id::text,
                  v_evt.club_id,
                  v_evt.tournament_id,
                  v_pid,
                  10,
                  0,
                  1,
                  COALESCE(v_evt.created_at, now())
                )
                ON CONFLICT (source_system, source_event_id, user_id) DO NOTHING;
              END IF;
            END LOOP;
          END IF;

          IF v_evt.club_id IS NOT NULL THEN
            PERFORM public.rebuild_club_leaderboard(v_evt.club_id, 'all_time');
            PERFORM public.rebuild_club_leaderboard(v_evt.club_id, 'monthly');
          END IF;

          INSERT INTO public.rank_processed_events (event_id, subscriber_name)
          VALUES (v_evt.id, 'rank_xp_updater') ON CONFLICT DO NOTHING;
        END IF;
      END IF;

      UPDATE public.rank_event_outbox
      SET status = 'processed', processed_at = now(), last_error = NULL
      WHERE id = v_evt.id;
      v_processed := v_processed + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.rank_event_outbox
      SET status = 'failed', retry_count = retry_count + 1, last_error = SQLERRM
      WHERE id = v_evt.id;
    END;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'processed_count', v_processed);
END;
$function$;

NOTIFY pgrst, 'reload schema';
