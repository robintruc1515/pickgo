-- ============================================================================
-- Migration 161: Auto In-App Notifications + Push Recipients on Match Promotion
-- 100% Additive-Only:
--   Upgrade public.referee_promote_court_match to:
--     1. Collect deduplicated player user_ids (team_roster + players) & Ghost count
--     2. Collect deduplicated organizer user_ids (tournament_staff + club_members + creator)
--        excluding players & current actor (zero duplicate notifications)
--     3. Atomically insert public.user_notifications (type = 'court_call')
--     4. Return extended metadata + recipient IDs for server-side Web Push dispatch
-- ============================================================================

CREATE OR REPLACE FUNCTION public.referee_promote_court_match(
  p_target_type     TEXT,
  p_target_id       UUID,
  p_reason          TEXT DEFAULT NULL,
  p_also_call_court BOOLEAN DEFAULT false,
  p_reset           BOOLEAN DEFAULT false,
  p_token           TEXT DEFAULT NULL,
  p_pin             TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub                    RECORD;
  v_parent                 RECORD;
  v_match                  RECORD;
  v_auth                   JSONB;
  v_tournament_id          UUID;
  v_event_id               UUID;
  v_court_id               UUID;
  v_team_a_id              UUID;
  v_team_b_id              UUID;
  v_player_a_ids           UUID[] := '{}'::uuid[];
  v_player_b_ids           UUID[] := '{}'::uuid[];
  v_status                 TEXT;
  v_ready                  BOOLEAN := false;
  v_clean_reason           TEXT := COALESCE(NULLIF(BTRIM(COALESCE(p_reason, '')), ''), 'Đẩy trận lên do sự cố sân');
  v_now                    TIMESTAMPTZ := now();
  v_busy_team_id           UUID := NULL;
  v_busy_court_id          UUID := NULL;
  v_busy_team_name         TEXT := NULL;
  v_busy_court_name        TEXT := NULL;
  v_min_prio               INTEGER := 0;
  v_new_prio               INTEGER := -10;
  v_has_live_on_ct         BOOLEAN := false;
  v_final_status           TEXT;
  v_actor_id               UUID;
  v_club_id                UUID;
  v_tournament_slug        TEXT := '';
  v_tournament_creator_id  UUID := NULL;
  v_court_label            TEXT := 'Sân thi đấu';
  v_slot_code              TEXT := NULL;
  v_slot_prefix            TEXT := '';
  v_team_a_name            TEXT := 'Đội A';
  v_team_b_name            TEXT := 'Đội B';
  v_player_user_ids        UUID[] := '{}'::uuid[];
  v_organizer_user_ids     UUID[] := '{}'::uuid[];
  v_unlinked_players_count INTEGER := 0;
  v_player_title           TEXT;
  v_player_body            TEXT;
  v_player_url             TEXT;
  v_org_title              TEXT;
  v_org_body               TEXT;
  v_org_url                TEXT;
  v_uid                    UUID;
BEGIN
  IF p_target_type NOT IN ('team_sub_match', 'match') THEN
    RAISE EXCEPTION 'INVALID_TARGET_TYPE';
  END IF;

  IF p_target_type = 'team_sub_match' THEN
    SELECT * INTO v_sub
    FROM public.team_sub_matches
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
    END IF;

    SELECT * INTO v_parent
    FROM public.matches
    WHERE id = v_sub.parent_match_id;

    v_tournament_id := v_sub.tournament_id;
    v_event_id := v_sub.event_id;
    v_court_id := COALESCE(v_sub.court_id, v_parent.court_id);
    v_team_a_id := v_parent.team1_id;
    v_team_b_id := v_parent.team2_id;
    v_player_a_ids := COALESCE(v_sub.team_a_player_ids, '{}'::uuid[]);
    v_player_b_ids := COALESCE(v_sub.team_b_player_ids, '{}'::uuid[]);
    v_slot_code := NULLIF(BTRIM(COALESCE(v_sub.schedule_slot_code, '')), '');
    v_status := v_sub.status;
    v_ready := (v_team_a_id IS NOT NULL AND v_team_b_id IS NOT NULL);
  ELSE
    SELECT * INTO v_match
    FROM public.matches
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'MATCH_NOT_FOUND';
    END IF;

    v_tournament_id := v_match.tournament_id;
    v_event_id := v_match.category_id;
    v_court_id := v_match.court_id;
    v_team_a_id := v_match.team1_id;
    v_team_b_id := v_match.team2_id;
    v_player_a_ids := COALESCE(v_match.team_a_player_ids, '{}'::uuid[]);
    v_player_b_ids := COALESCE(v_match.team_b_player_ids, '{}'::uuid[]);
    v_status := v_match.status::text;
    v_ready := (
      (v_team_a_id IS NOT NULL AND v_team_b_id IS NOT NULL)
      OR (
        COALESCE(array_length(v_player_a_ids, 1), 0) > 0
        AND COALESCE(array_length(v_player_b_ids, 1), 0) > 0
      )
    );
  END IF;

  v_auth := public._assert_referee_court_access(v_tournament_id, v_court_id, p_token, p_pin);
  v_actor_id := NULLIF(v_auth ->> 'actor_id', '')::uuid;
  v_club_id := NULLIF(v_auth ->> 'club_id', '')::uuid;

  IF v_status IN ('confirmed', 'completed', 'walkover', 'cancelled', 'in_progress') THEN
    RAISE EXCEPTION 'MATCH_NOT_ELIGIBLE_FOR_PROMOTION';
  END IF;

  IF NOT v_ready THEN
    RAISE EXCEPTION 'MATCH_TEAMS_NOT_READY';
  END IF;

  IF COALESCE(p_reset, false) THEN
    IF p_target_type = 'team_sub_match' THEN
      v_final_status := CASE WHEN v_status = 'calling' THEN 'scheduled' ELSE v_status END;
      UPDATE public.team_sub_matches
      SET queue_priority = NULL,
          promotion_reason = NULL,
          promoted_at = NULL,
          status = v_final_status,
          calling_started_at = CASE WHEN v_status = 'calling' THEN NULL ELSE calling_started_at END,
          updated_at = v_now
      WHERE id = p_target_id;
    ELSE
      v_final_status := CASE WHEN v_status = 'calling' THEN 'scheduled' ELSE v_status END;
      UPDATE public.matches
      SET queue_priority = NULL,
          promotion_reason = NULL,
          promoted_at = NULL,
          status = v_final_status::public.match_status,
          updated_at = v_now
      WHERE id = p_target_id;
    END IF;

    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_club_id,
      v_tournament_id,
      v_actor_id,
      'referee_reset_match_queue',
      p_target_type,
      p_target_id,
      jsonb_build_object(
        'reason', NULLIF(BTRIM(COALESCE(p_reason, '')), ''),
        'court_id', v_court_id,
        'referee_session_id', v_auth -> 'referee_session_id',
        'referee_label', v_auth -> 'referee_label'
      )
    );

    RETURN jsonb_build_object(
      'target_type', p_target_type,
      'target_id', p_target_id,
      'tournament_id', v_tournament_id,
      'reset', true,
      'status', v_final_status,
      'queue_priority', NULL
    );
  END IF;

  -- Cross-court conflict check (TEAM_BUSY_ON_ANOTHER_COURT)
  IF v_team_a_id IS NOT NULL OR v_team_b_id IS NOT NULL THEN
    SELECT
      CASE
        WHEN pm.team1_id IN (v_team_a_id, v_team_b_id) THEN pm.team1_id
        ELSE pm.team2_id
      END,
      COALESCE(sm.court_id, pm.court_id)
    INTO v_busy_team_id, v_busy_court_id
    FROM public.team_sub_matches sm
    JOIN public.matches pm ON pm.id = sm.parent_match_id
    WHERE sm.event_id = v_event_id
      AND sm.id <> p_target_id
      AND sm.status IN ('in_progress', 'calling')
      AND COALESCE(sm.court_id, pm.court_id) IS NOT NULL
      AND COALESCE(sm.court_id, pm.court_id) IS DISTINCT FROM v_court_id
      AND (
        pm.team1_id IN (v_team_a_id, v_team_b_id)
        OR pm.team2_id IN (v_team_a_id, v_team_b_id)
      )
    LIMIT 1;

    IF v_busy_team_id IS NULL THEN
      SELECT
        CASE
          WHEN m.team1_id IN (v_team_a_id, v_team_b_id) THEN m.team1_id
          ELSE m.team2_id
        END,
        m.court_id
      INTO v_busy_team_id, v_busy_court_id
      FROM public.matches m
      WHERE m.category_id = v_event_id
        AND m.id <> p_target_id
        AND (p_target_type <> 'team_sub_match' OR m.id <> v_sub.parent_match_id)
        AND m.status IN ('in_progress', 'calling')
        AND m.court_id IS NOT NULL
        AND m.court_id IS DISTINCT FROM v_court_id
        AND NOT EXISTS (SELECT 1 FROM public.team_sub_matches child WHERE child.parent_match_id = m.id)
        AND (
          m.team1_id IN (v_team_a_id, v_team_b_id)
          OR m.team2_id IN (v_team_a_id, v_team_b_id)
        )
      LIMIT 1;
    END IF;

    IF v_busy_team_id IS NOT NULL THEN
      SELECT COALESCE(name, 'Đội thi đấu') INTO v_busy_team_name
      FROM public.teams WHERE id = v_busy_team_id;
      SELECT COALESCE(name, 'Sân khác') INTO v_busy_court_name
      FROM public.courts WHERE id = v_busy_court_id;

      RAISE EXCEPTION 'TEAM_BUSY_ON_ANOTHER_COURT:%:%',
        COALESCE(v_busy_team_name, 'Đội thi đấu'),
        COALESCE(v_busy_court_name, 'Sân khác');
    END IF;
  END IF;

  -- Compute priority so promoted match surfaces at the very top of upcoming queue on this court
  IF p_target_type = 'team_sub_match' THEN
    SELECT COALESCE(MIN(sm.queue_priority), 0)
    INTO v_min_prio
    FROM public.team_sub_matches sm
    WHERE sm.tournament_id = v_tournament_id
      AND sm.court_id = v_court_id
      AND sm.status NOT IN ('confirmed', 'walkover', 'cancelled');
  ELSE
    SELECT COALESCE(MIN(m.queue_priority), 0)
    INTO v_min_prio
    FROM public.matches m
    WHERE m.tournament_id = v_tournament_id
      AND m.court_id = v_court_id
      AND m.status NOT IN ('completed', 'walkover', 'cancelled');
  END IF;

  v_new_prio := LEAST(COALESCE(v_min_prio, 0), 0) - 10;

  SELECT (
    EXISTS (
      SELECT 1 FROM public.team_sub_matches sm
      WHERE sm.tournament_id = v_tournament_id
        AND sm.court_id = v_court_id
        AND sm.status = 'in_progress'
    )
    OR EXISTS (
      SELECT 1 FROM public.matches m
      WHERE m.tournament_id = v_tournament_id
        AND m.court_id = v_court_id
        AND m.status = 'in_progress'
        AND NOT EXISTS (SELECT 1 FROM public.team_sub_matches child WHERE child.parent_match_id = m.id)
    )
  ) INTO v_has_live_on_ct;

  v_final_status := v_status;
  IF COALESCE(p_also_call_court, false) AND NOT v_has_live_on_ct THEN
    v_final_status := 'calling';
  END IF;

  IF p_target_type = 'team_sub_match' THEN
    IF v_final_status = 'calling' THEN
      UPDATE public.team_sub_matches
      SET status = 'scheduled',
          calling_started_at = NULL,
          updated_at = v_now
      WHERE tournament_id = v_tournament_id
        AND court_id = v_court_id
        AND id <> p_target_id
        AND status = 'calling';
    END IF;

    UPDATE public.team_sub_matches
    SET queue_priority = v_new_prio,
        promotion_reason = v_clean_reason,
        promoted_at = v_now,
        status = v_final_status,
        calling_started_at = CASE WHEN v_final_status = 'calling' THEN v_now ELSE calling_started_at END,
        updated_at = v_now
    WHERE id = p_target_id;
  ELSE
    IF v_final_status = 'calling' THEN
      UPDATE public.matches
      SET status = 'scheduled'::public.match_status,
          updated_at = v_now
      WHERE tournament_id = v_tournament_id
        AND court_id = v_court_id
        AND id <> p_target_id
        AND status = 'calling';
    END IF;

    UPDATE public.matches
    SET queue_priority = v_new_prio,
        promotion_reason = v_clean_reason,
        promoted_at = v_now,
        status = v_final_status::public.match_status,
        updated_at = v_now
    WHERE id = p_target_id;
  END IF;

  -- Resolve display metadata for notifications
  SELECT COALESCE(slug, id::text), created_by
  INTO v_tournament_slug, v_tournament_creator_id
  FROM public.tournaments
  WHERE id = v_tournament_id;

  IF v_court_id IS NOT NULL THEN
    SELECT COALESCE(name, 'Sân thi đấu')
    INTO v_court_label
    FROM public.courts
    WHERE id = v_court_id;
  END IF;

  IF v_team_a_id IS NOT NULL THEN
    SELECT COALESCE(name, 'Đội A') INTO v_team_a_name FROM public.teams WHERE id = v_team_a_id;
  END IF;
  IF v_team_b_id IS NOT NULL THEN
    SELECT COALESCE(name, 'Đội B') INTO v_team_b_name FROM public.teams WHERE id = v_team_b_id;
  END IF;

  v_slot_prefix := CASE WHEN v_slot_code IS NOT NULL THEN '[' || v_slot_code || '] ' ELSE '' END;

  -- Collect player recipients (linked accounts) + count Ghost Players (unlinked)
  IF v_team_a_id IS NOT NULL OR v_team_b_id IS NOT NULL THEN
    SELECT
      COALESCE(
        array_agg(DISTINCT COALESCE(tr.profile_id, p.profile_id))
          FILTER (WHERE COALESCE(tr.profile_id, p.profile_id) IS NOT NULL),
        '{}'::uuid[]
      ),
      COUNT(*) FILTER (WHERE COALESCE(tr.profile_id, p.profile_id) IS NULL)::int
    INTO v_player_user_ids, v_unlinked_players_count
    FROM public.team_roster tr
    LEFT JOIN public.players p ON p.id = tr.player_id
    WHERE tr.team_id IN (v_team_a_id, v_team_b_id)
      AND COALESCE(tr.is_active, true) = true;
  ELSIF COALESCE(array_length(v_player_a_ids, 1), 0) > 0 OR COALESCE(array_length(v_player_b_ids, 1), 0) > 0 THEN
    SELECT
      COALESCE(array_agg(DISTINCT p.profile_id) FILTER (WHERE p.profile_id IS NOT NULL), '{}'::uuid[]),
      COUNT(*) FILTER (WHERE p.profile_id IS NULL)::int
    INTO v_player_user_ids, v_unlinked_players_count
    FROM public.players p
    WHERE p.id = ANY(v_player_a_ids || v_player_b_ids);
  END IF;

  -- Collect organizer recipients (excluding anyone already in player list or the current actor)
  SELECT COALESCE(array_agg(DISTINCT uid), '{}'::uuid[])
  INTO v_organizer_user_ids
  FROM (
    SELECT ts.user_id AS uid
    FROM public.tournament_staff ts
    WHERE ts.tournament_id = v_tournament_id
      AND COALESCE(ts.is_active, true) = true
      AND ts.role IN ('director', 'coordinator', 'scorer')
    UNION
    SELECT cm.user_id AS uid
    FROM public.club_members cm
    WHERE v_club_id IS NOT NULL
      AND cm.club_id = v_club_id
      AND cm.status = 'active'
      AND (
        cm.role::text IN ('owner', 'admin')
        OR cm.functional_role IN ('owner', 'admin', 'coordinator', 'tournament_director')
      )
    UNION
    SELECT v_tournament_creator_id AS uid
    WHERE v_tournament_creator_id IS NOT NULL
  ) orgs
  WHERE uid IS NOT NULL
    AND NOT (uid = ANY(v_player_user_ids))
    AND (v_actor_id IS NULL OR uid <> v_actor_id);

  v_player_title := '⚡ Đẩy lịch sớm — Ra ' || COALESCE(v_court_label, 'Sân thi đấu') || ' ngay!';
  v_player_body :=
    v_slot_prefix || v_team_a_name || ' vs ' || v_team_b_name ||
    ' vừa được đôn lên đánh sớm (' || v_clean_reason || '). Vui lòng vào sân ngay!';
  v_player_url := '/live/' || v_tournament_slug || '?mine=1';

  v_org_title := '⬆️ ' || COALESCE(v_court_label, 'Sân thi đấu') || ' đẩy trận lên trước';
  v_org_body :=
    v_slot_prefix || v_team_a_name || ' vs ' || v_team_b_name ||
    ' được đôn lên đầu hàng đợi • Lý do: ' || v_clean_reason;
  v_org_url := '/tournaments/' || v_tournament_id::text || '?tab=schedule';

  -- Insert In-App Notifications inside the same atomic transaction
  FOREACH v_uid IN ARRAY v_player_user_ids
  LOOP
    INSERT INTO public.user_notifications (
      recipient_user_id,
      actor_user_id,
      actor_count,
      club_id,
      type,
      category,
      entity_type,
      entity_id,
      group_key,
      title,
      body,
      target_url,
      metadata,
      is_read
    )
    VALUES (
      v_uid,
      v_actor_id,
      1,
      v_club_id,
      'court_call',
      'tournament',
      p_target_type,
      p_target_id,
      'promote-player-' || p_target_id::text,
      v_player_title,
      v_player_body,
      v_player_url,
      jsonb_build_object(
        'recipient_group', 'player',
        'tournament_id', v_tournament_id,
        'court_id', v_court_id,
        'court_label', v_court_label,
        'slot_code', v_slot_code,
        'reason', v_clean_reason
      ),
      false
    );
  END LOOP;

  FOREACH v_uid IN ARRAY v_organizer_user_ids
  LOOP
    INSERT INTO public.user_notifications (
      recipient_user_id,
      actor_user_id,
      actor_count,
      club_id,
      type,
      category,
      entity_type,
      entity_id,
      group_key,
      title,
      body,
      target_url,
      metadata,
      is_read
    )
    VALUES (
      v_uid,
      v_actor_id,
      1,
      v_club_id,
      'court_call',
      'tournament',
      p_target_type,
      p_target_id,
      'promote-org-' || p_target_id::text,
      v_org_title,
      v_org_body,
      v_org_url,
      jsonb_build_object(
        'recipient_group', 'organizer',
        'tournament_id', v_tournament_id,
        'court_id', v_court_id,
        'court_label', v_court_label,
        'slot_code', v_slot_code,
        'reason', v_clean_reason
      ),
      false
    );
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_club_id,
    v_tournament_id,
    v_actor_id,
    'referee_promote_match',
    p_target_type,
    p_target_id,
    jsonb_build_object(
      'reason', v_clean_reason,
      'queue_priority', v_new_prio,
      'also_call_court', COALESCE(p_also_call_court, false),
      'status', v_final_status,
      'court_id', v_court_id,
      'referee_session_id', v_auth -> 'referee_session_id',
      'referee_label', v_auth -> 'referee_label',
      'notified_players_count', COALESCE(array_length(v_player_user_ids, 1), 0),
      'notified_organizers_count', COALESCE(array_length(v_organizer_user_ids, 1), 0),
      'unlinked_players_count', v_unlinked_players_count
    )
  );

  RETURN jsonb_build_object(
    'target_type', p_target_type,
    'target_id', p_target_id,
    'tournament_id', v_tournament_id,
    'tournament_slug', v_tournament_slug,
    'court_label', v_court_label,
    'slot_code', v_slot_code,
    'team_a_name', v_team_a_name,
    'team_b_name', v_team_b_name,
    'reason', v_clean_reason,
    'queue_priority', v_new_prio,
    'promotion_reason', v_clean_reason,
    'promoted_at', v_now,
    'status', v_final_status,
    'notify_player_user_ids', to_jsonb(COALESCE(v_player_user_ids, '{}'::uuid[])),
    'notify_organizer_user_ids', to_jsonb(COALESCE(v_organizer_user_ids, '{}'::uuid[])),
    'unlinked_players_count', v_unlinked_players_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.referee_promote_court_match(TEXT, UUID, TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.referee_promote_court_match(TEXT, UUID, TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
