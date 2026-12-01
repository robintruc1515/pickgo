-- ============================================================================
-- Migration 060: Bulk Add Club Ghost Players RPC (Additive-Only, Idempotent)
-- ============================================================================
-- Atomic SECURITY DEFINER RPC for importing Ghost Players pasted from Zalo:
-- - Staff-only (is_club_staff)
-- - 1..100 items per call
-- - Strict gender IN ('male', 'female') validation (GENDER_REQUIRED_AT_ROW:idx)
-- - Exact case-insensitive duplicate protection unless confirm_duplicate = true
-- - profile_id = NULL to preserve 2-step ghost_claim_requests flow
-- - Single summary audit_logs entry
-- ============================================================================

CREATE OR REPLACE FUNCTION public.bulk_add_club_ghost_players(
  p_club_id UUID,
  p_items   JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_len INTEGER;
  v_idx INTEGER := 0;
  v_item JSONB;
  v_name TEXT;
  v_gender TEXT;
  v_skill_tier TEXT;
  v_confirm_dup BOOLEAN;
  v_new_id UUID;
  v_created_players JSONB := '[]'::jsonb;
  v_created_ids UUID[] := '{}'::uuid[];
  v_skipped_duplicates JSONB := '[]'::jsonb;
  v_created_count INTEGER := 0;
  v_skipped_count INTEGER := 0;
BEGIN
  IF p_club_id IS NULL THEN
    RAISE EXCEPTION 'CLUB_ID_REQUIRED';
  END IF;

  IF NOT public.is_club_staff(p_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_BULK_PAYLOAD';
  END IF;

  v_len := jsonb_array_length(p_items);
  IF v_len < 1 OR v_len > 100 THEN
    RAISE EXCEPTION 'INVALID_BULK_SIZE:%', v_len;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := v_idx + 1;
    v_name := NULLIF(TRIM(COALESCE(v_item->>'display_name', '')), '');
    v_gender := LOWER(TRIM(COALESCE(v_item->>'gender', '')));
    v_skill_tier := NULLIF(TRIM(COALESCE(v_item->>'skill_tier', '')), '');
    v_confirm_dup := COALESCE((v_item->>'confirm_duplicate')::boolean, false);

    IF v_name IS NULL THEN
      RAISE EXCEPTION 'NAME_REQUIRED_AT_ROW:%', v_idx;
    END IF;

    IF v_gender NOT IN ('male', 'female') THEN
      RAISE EXCEPTION 'GENDER_REQUIRED_AT_ROW:%', v_idx;
    END IF;

    IF NOT v_confirm_dup AND EXISTS (
      SELECT 1
      FROM public.players p
      WHERE p.club_id = p_club_id
        AND LOWER(TRIM(p.name)) = LOWER(v_name)
    ) THEN
      v_skipped_count := v_skipped_count + 1;
      v_skipped_duplicates := v_skipped_duplicates || jsonb_build_array(
        jsonb_build_object('row', v_idx, 'display_name', v_name, 'gender', v_gender)
      );
      CONTINUE;
    END IF;

    INSERT INTO public.players (
      club_id,
      profile_id,
      name,
      gender,
      skill_tier
    )
    VALUES (
      p_club_id,
      NULL,
      v_name,
      v_gender::public.gender_type,
      v_skill_tier
    )
    RETURNING id INTO v_new_id;

    v_created_count := v_created_count + 1;
    v_created_ids := array_append(v_created_ids, v_new_id);
    v_created_players := v_created_players || jsonb_build_array(
      jsonb_build_object(
        'player_id', v_new_id,
        'display_name', v_name,
        'gender', v_gender
      )
    );
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    p_club_id,
    auth.uid(),
    'bulk_add_ghost_players',
    'club',
    p_club_id,
    jsonb_build_object(
      'created_count', v_created_count,
      'skipped_count', v_skipped_count,
      'created_player_ids', v_created_ids
    )
  );

  RETURN jsonb_build_object(
    'created_count', v_created_count,
    'skipped_count', v_skipped_count,
    'created_players', v_created_players,
    'skipped_duplicates', v_skipped_duplicates
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.bulk_add_club_ghost_players(UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
