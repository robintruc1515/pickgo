-- ============================================================================
-- Migration 061: Fix commit_constrained_partner_draw team_roster.player_name NOT NULL
-- ============================================================================
-- Adds player_name lookup/fallback when inserting into public.team_roster
-- inside commit_constrained_partner_draw so Random Partner draw commits cleanly.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.commit_constrained_partner_draw(
  p_category_id UUID,
  p_rng_seed TEXT,
  p_locked_entries_snapshot JSONB,
  p_result_snapshot JSONB,
  p_blacklist_snapshot JSONB DEFAULT '[]'::jsonb,
  p_waived_pair_ids UUID[] DEFAULT '{}'::uuid[],
  p_relaxed_season_orders INTEGER[] DEFAULT '{}'::integer[],
  p_relaxed_pairs JSONB DEFAULT '[]'::jsonb,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_pair JSONB;
  v_team_id UUID;
  v_p1 UUID;
  v_p2 UUID;
  v_p1_name TEXT;
  v_p2_name TEXT;
  v_team_name TEXT;
BEGIN
  SELECT c.id, c.tournament_id, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_category_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORY_NOT_FOUND';
  END IF;

  IF NOT public.is_tournament_manager(v_cat.tournament_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_MANAGER_ONLY';
  END IF;

  SELECT COALESCE(MAX(version_number), 0) + 1
  INTO v_next_version
  FROM public.draws
  WHERE category_id = p_category_id;

  IF v_next_version > 1 AND NULLIF(TRIM(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  INSERT INTO public.draws (
    club_id,
    tournament_id,
    category_id,
    version_number,
    rng_seed,
    locked_entries_snapshot,
    result_snapshot,
    blacklist_snapshot,
    waived_pair_ids,
    relaxed_season_orders,
    relaxed_pairs,
    reason,
    created_by
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    p_category_id,
    v_next_version,
    p_rng_seed,
    COALESCE(p_locked_entries_snapshot, '[]'::jsonb),
    COALESCE(p_result_snapshot, '[]'::jsonb),
    COALESCE(p_blacklist_snapshot, '[]'::jsonb),
    COALESCE(p_waived_pair_ids, '{}'::uuid[]),
    COALESCE(p_relaxed_season_orders, '{}'::integer[]),
    COALESCE(p_relaxed_pairs, '[]'::jsonb),
    NULLIF(TRIM(COALESCE(p_reason, '')), ''),
    auth.uid()
  )
  RETURNING id INTO v_draw_id;

  IF NOT EXISTS (
    SELECT 1 FROM public.matches
    WHERE category_id = p_category_id
      AND status IN ('completed', 'walkover', 'in_progress')
  ) THEN
    DELETE FROM public.matches WHERE category_id = p_category_id;
    DELETE FROM public.groups WHERE category_id = p_category_id;
    DELETE FROM public.teams WHERE category_id = p_category_id;

    FOR v_pair IN SELECT * FROM jsonb_array_elements(COALESCE(p_result_snapshot, '[]'::jsonb))
    LOOP
      v_p1 := NULLIF(v_pair->>'playerAId', '')::uuid;
      v_p2 := NULLIF(v_pair->>'playerBId', '')::uuid;
      v_p1_name := NULLIF(TRIM(COALESCE(v_pair->>'playerAName', '')), '');
      v_p2_name := NULLIF(TRIM(COALESCE(v_pair->>'playerBName', '')), '');

      IF v_p1 IS NOT NULL AND v_p1_name IS NULL THEN
        SELECT name INTO v_p1_name FROM public.players WHERE id = v_p1;
      END IF;
      IF v_p2 IS NOT NULL AND v_p2_name IS NULL THEN
        SELECT name INTO v_p2_name FROM public.players WHERE id = v_p2;
      END IF;

      v_team_name := COALESCE(
        NULLIF(TRIM(v_pair->>'teamName'), ''),
        CONCAT_WS('–', COALESCE(v_p1_name, 'VĐV 1'), COALESCE(v_p2_name, 'VĐV 2'))
      );

      INSERT INTO public.teams (tournament_id, category_id, name)
      VALUES (v_cat.tournament_id, p_category_id, v_team_name)
      RETURNING id INTO v_team_id;

      IF v_p1 IS NOT NULL THEN
        INSERT INTO public.team_roster (team_id, player_id, player_name)
        VALUES (v_team_id, v_p1, COALESCE(v_p1_name, 'VĐV 1'))
        ON CONFLICT DO NOTHING;
      END IF;
      IF v_p2 IS NOT NULL THEN
        INSERT INTO public.team_roster (team_id, player_id, player_name)
        VALUES (v_team_id, v_p2, COALESCE(v_p2_name, 'VĐV 2'))
        ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    auth.uid(),
    'commit_constrained_partner_draw',
    'draws',
    v_draw_id,
    jsonb_build_object(
      'category_id', p_category_id,
      'version_number', v_next_version,
      'rng_seed', p_rng_seed,
      'pair_count', jsonb_array_length(COALESCE(p_result_snapshot, '[]'::jsonb)),
      'relaxed_season_orders', COALESCE(p_relaxed_season_orders, '{}'::integer[]),
      'waived_count', COALESCE(array_length(p_waived_pair_ids, 1), 0),
      'reason', NULLIF(TRIM(COALESCE(p_reason, '')), '')
    )
  );

  RETURN jsonb_build_object(
    'draw_id', v_draw_id,
    'version_number', v_next_version,
    'rng_seed', p_rng_seed
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
