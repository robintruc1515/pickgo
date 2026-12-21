-- ============================================================================
-- Migration 175: BTC Update Tournament Name RPC (Slug-Preserving)
-- 100% additive-only. Allows director, coordinator, club owner/admin, and
-- platform admin to rename a non-archived tournament without changing slug.
-- Writes public.audit_logs with entity_id as UUID and old/new names in details.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_tournament_name(
  p_tournament_id UUID,
  p_new_name TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_name TEXT;
  v_clean_reason TEXT := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_tour RECORD;
  v_updated_at TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR NOT (
    public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_BTC_ONLY' USING ERRCODE = '42501';
  END IF;

  v_clean_name := regexp_replace(TRIM(COALESCE(p_new_name, '')), '\s+', ' ', 'g');

  IF char_length(v_clean_name) < 3 OR char_length(v_clean_name) > 120 THEN
    RAISE EXCEPTION 'INVALID_TOURNAMENT_NAME' USING ERRCODE = '22023';
  END IF;

  SELECT id, club_id, name, slug, status, deleted_at, updated_at
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_tour.deleted_at IS NOT NULL OR v_tour.status::text = 'archived' THEN
    RAISE EXCEPTION 'CANNOT_RENAME_ARCHIVED_TOURNAMENT' USING ERRCODE = '22023';
  END IF;

  IF v_tour.name = v_clean_name THEN
    RETURN jsonb_build_object(
      'tournament_id', v_tour.id,
      'old_name', v_tour.name,
      'new_name', v_tour.name,
      'slug', v_tour.slug,
      'updated_at', v_tour.updated_at,
      'changed', false
    );
  END IF;

  -- Strictly update ONLY name & updated_at — NEVER mutate slug
  UPDATE public.tournaments
  SET
    name = v_clean_name,
    updated_at = now()
  WHERE id = p_tournament_id
  RETURNING updated_at INTO v_updated_at;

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
    p_tournament_id,
    v_uid,
    'tournament_name_updated',
    'tournament',
    p_tournament_id,
    jsonb_build_object(
      'old_value', jsonb_build_object('name', v_tour.name),
      'new_value', jsonb_build_object('name', v_clean_name),
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'old_name', v_tour.name,
    'new_name', v_clean_name,
    'slug', v_tour.slug,
    'updated_at', v_updated_at,
    'changed', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_tournament_name(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_tournament_name(UUID, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
