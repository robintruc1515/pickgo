-- Migration 148: Super Admin pre-arranged team group draw presets (Zero-Leak RLS + Atomic RPCs)
-- Additive-only migration. Preserves all legacy draws, open_random/pot_seeding/balanced_club_guard flows,
-- and never exposes preset configuration through public bracket/draw state or Realtime publications.

CREATE TABLE IF NOT EXISTS public.admin_draw_presets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  group_count SMALLINT NOT NULL CHECK (group_count BETWEEN 2 AND 16),
  preset_mode TEXT NOT NULL DEFAULT 'full' CHECK (preset_mode IN ('full', 'partial')),
  slot_assignments JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'armed', 'consumed', 'disabled')),
  display_mode TEXT NOT NULL DEFAULT 'standard_live_reveal'
    CHECK (display_mode IN ('standard_live_reveal', 'show_seeded_badge')),
  notes TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  updated_by UUID REFERENCES public.profiles(id),
  consumed_draw_id UUID REFERENCES public.draws(id) ON DELETE SET NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id)
);

CREATE INDEX IF NOT EXISTS idx_admin_draw_presets_tournament
  ON public.admin_draw_presets (tournament_id);

CREATE INDEX IF NOT EXISTS idx_admin_draw_presets_armed_event
  ON public.admin_draw_presets (event_id)
  WHERE status = 'armed';

ALTER TABLE public.admin_draw_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_draw_presets FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.admin_draw_presets FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_draw_presets TO authenticated;

DROP POLICY IF EXISTS admin_draw_presets_platform_admin_select ON public.admin_draw_presets;
CREATE POLICY admin_draw_presets_platform_admin_select
  ON public.admin_draw_presets
  FOR SELECT
  TO authenticated
  USING ((SELECT public.is_platform_admin()) = true);

DROP POLICY IF EXISTS admin_draw_presets_platform_admin_insert ON public.admin_draw_presets;
CREATE POLICY admin_draw_presets_platform_admin_insert
  ON public.admin_draw_presets
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT public.is_platform_admin()) = true);

DROP POLICY IF EXISTS admin_draw_presets_platform_admin_update ON public.admin_draw_presets;
CREATE POLICY admin_draw_presets_platform_admin_update
  ON public.admin_draw_presets
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.is_platform_admin()) = true)
  WITH CHECK ((SELECT public.is_platform_admin()) = true);

DROP POLICY IF EXISTS admin_draw_presets_platform_admin_delete ON public.admin_draw_presets;
CREATE POLICY admin_draw_presets_platform_admin_delete
  ON public.admin_draw_presets
  FOR DELETE
  TO authenticated
  USING ((SELECT public.is_platform_admin()) = true);

-- ============================================================================
-- RPC 1: admin_get_event_draw_preset
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_get_event_draw_preset(p_event_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_preset JSONB := NULL;
  v_teams JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT
    c.id,
    c.name AS event_name,
    c.format::text AS format,
    c.type::text AS category_type,
    c.group_count,
    c.advancing_per_group,
    t.id AS tournament_id,
    t.name AS tournament_name,
    t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  SELECT row_to_json(p_row)::jsonb
  INTO v_preset
  FROM (
    SELECT
      adp.id,
      adp.tournament_id,
      adp.event_id,
      adp.group_count,
      adp.preset_mode,
      adp.slot_assignments,
      adp.status,
      adp.display_mode,
      adp.notes,
      adp.consumed_draw_id,
      d.version_number AS consumed_draw_version,
      adp.consumed_at,
      adp.created_at,
      adp.updated_at
    FROM public.admin_draw_presets adp
    LEFT JOIN public.draws d ON d.id = adp.consumed_draw_id
    WHERE adp.event_id = p_event_id
  ) p_row;

  SELECT COALESCE(jsonb_agg(row_to_json(tm) ORDER BY tm.seed NULLS LAST, tm.created_at ASC), '[]'::jsonb)
  INTO v_teams
  FROM (
    SELECT
      t.id,
      t.name,
      t.seed,
      t.created_at,
      COALESCE(
        (
          SELECT pl.club_id
          FROM public.team_roster tr
          JOIN public.players pl ON pl.id = tr.player_id
          WHERE tr.team_id = t.id
            AND tr.is_active = true
            AND pl.club_id IS NOT NULL
          ORDER BY CASE WHEN tr.role = 'captain' THEN 0 ELSE 1 END, tr.created_at ASC
          LIMIT 1
        ),
        v_cat.club_id
      ) AS club_id,
      (
        SELECT cl.name
        FROM public.team_roster tr
        JOIN public.players pl ON pl.id = tr.player_id
        JOIN public.clubs cl ON cl.id = pl.club_id
        WHERE tr.team_id = t.id
          AND tr.is_active = true
          AND pl.club_id IS NOT NULL
        ORDER BY CASE WHEN tr.role = 'captain' THEN 0 ELSE 1 END, tr.created_at ASC
        LIMIT 1
      ) AS club_name,
      COALESCE(
        NULLIF((
          SELECT jsonb_agg(jsonb_build_object(
            'player_id', COALESCE(tr.player_id, tr.profile_id, tr.id),
            'name', tr.player_name,
            'role', tr.role,
            'gender', tr.gender
          ) ORDER BY CASE WHEN tr.role = 'captain' THEN 0 ELSE 1 END, tr.created_at ASC)
          FROM public.team_roster tr
          WHERE tr.team_id = t.id AND tr.is_active = true
        ), '[]'::jsonb),
        (
          SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'player_id', tp.player_id,
            'name', COALESCE(pr.display_name, pr.full_name, pr.name, pl.name, t.name)
          )), '[]'::jsonb)
          FROM public.team_players tp
          LEFT JOIN public.players pl ON pl.id = tp.player_id
          LEFT JOIN public.profiles pr ON pr.id = COALESCE(pl.profile_id, tp.player_id)
          WHERE tp.team_id = t.id
        ),
        '[]'::jsonb
      ) AS members
    FROM public.teams t
    WHERE t.category_id = p_event_id
      AND COALESCE(t.withdrawn, false) = false
  ) tm;

  RETURN jsonb_build_object(
    'event', jsonb_build_object(
      'id', v_cat.id,
      'name', v_cat.event_name,
      'format', v_cat.format,
      'category_type', v_cat.category_type,
      'group_count', COALESCE(v_cat.group_count, 2),
      'advancing_per_group', COALESCE(v_cat.advancing_per_group, 2),
      'tournament_id', v_cat.tournament_id,
      'tournament_name', v_cat.tournament_name
    ),
    'preset', v_preset,
    'teams', v_teams
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_event_draw_preset(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_event_draw_preset(UUID) TO authenticated;

-- ============================================================================
-- RPC 2: admin_upsert_event_draw_preset
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_upsert_event_draw_preset(
  p_event_id UUID,
  p_group_count SMALLINT,
  p_preset_mode TEXT,
  p_slot_assignments JSONB,
  p_status TEXT DEFAULT 'armed',
  p_display_mode TEXT DEFAULT 'standard_live_reveal',
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_active_team_count INTEGER := 0;
  v_assigned_count INTEGER := 0;
  v_unique_team_count INTEGER := 0;
  v_unique_slot_count INTEGER := 0;
  v_invalid_team_count INTEGER := 0;
  v_invalid_group_count INTEGER := 0;
  v_min_group_size INTEGER := 0;
  v_max_group_size INTEGER := 0;
  v_max_per_group INTEGER := 0;
  v_normalized_assignments JSONB := '[]'::jsonb;
  v_saved RECORD;
  v_clean_notes TEXT := NULLIF(BTRIM(p_notes), '');
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  IF p_group_count IS NULL OR p_group_count < 2 OR p_group_count > 16 THEN
    RAISE EXCEPTION 'INVALID_GROUP_COUNT';
  END IF;

  IF p_preset_mode NOT IN ('full', 'partial') THEN
    RAISE EXCEPTION 'INVALID_PRESET_MODE';
  END IF;

  IF p_status NOT IN ('draft', 'armed', 'disabled') THEN
    RAISE EXCEPTION 'INVALID_PRESET_STATUS';
  END IF;

  IF p_display_mode NOT IN ('standard_live_reveal', 'show_seeded_badge') THEN
    RAISE EXCEPTION 'INVALID_DISPLAY_MODE';
  END IF;

  SELECT c.id, c.tournament_id, c.format::text AS format, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_cat.format NOT IN ('rr_to_ko', 'round_robin_knockout') THEN
    RAISE EXCEPTION 'UNSUPPORTED_FORMAT_FOR_GROUP_PRESET';
  END IF;

  IF p_slot_assignments IS NULL OR jsonb_typeof(p_slot_assignments) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_SLOT_ASSIGNMENTS';
  END IF;

  SELECT COUNT(*)::INT
  INTO v_active_team_count
  FROM public.teams t
  WHERE t.category_id = p_event_id
    AND COALESCE(t.withdrawn, false) = false;

  IF p_status = 'armed' AND v_active_team_count < p_group_count * 2 THEN
    RAISE EXCEPTION 'INSUFFICIENT_TEAMS_FOR_GROUPS';
  END IF;

  -- Validate structure, team ownership, uniqueness, and group_code bounds
  WITH parsed AS (
    SELECT
      UPPER(BTRIM(elem ->> 'group_code')) AS group_code,
      (elem ->> 'slot_index')::INT AS slot_index,
      (elem ->> 'team_id')::UUID AS team_id,
      ascii(UPPER(BTRIM(elem ->> 'group_code'))) - ascii('A') + 1 AS group_num
    FROM jsonb_array_elements(p_slot_assignments) AS elem
  )
  SELECT
    COUNT(*)::INT,
    COUNT(DISTINCT team_id)::INT,
    COUNT(DISTINCT (group_code || ':' || slot_index::text))::INT,
    COUNT(*) FILTER (
      WHERE team_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.teams t
        WHERE t.id = parsed.team_id
          AND t.category_id = p_event_id
          AND COALESCE(t.withdrawn, false) = false
      )
    )::INT,
    COUNT(*) FILTER (
      WHERE group_code IS NULL
         OR length(group_code) <> 1
         OR group_num < 1
         OR group_num > p_group_count
         OR slot_index IS NULL
         OR slot_index < 1
    )::INT
  INTO
    v_assigned_count,
    v_unique_team_count,
    v_unique_slot_count,
    v_invalid_team_count,
    v_invalid_group_count
  FROM parsed;

  IF v_invalid_team_count > 0 THEN
    RAISE EXCEPTION 'TEAM_NOT_IN_EVENT';
  END IF;

  IF v_invalid_group_count > 0 THEN
    RAISE EXCEPTION 'INVALID_GROUP_OR_SLOT';
  END IF;

  IF v_unique_team_count <> v_assigned_count THEN
    RAISE EXCEPTION 'DUPLICATE_TEAM_IN_PRESET';
  END IF;

  IF v_unique_slot_count <> v_assigned_count THEN
    RAISE EXCEPTION 'DUPLICATE_SLOT_IN_PRESET';
  END IF;

  v_max_per_group := CEIL(GREATEST(v_active_team_count, 1)::numeric / p_group_count::numeric)::INT;

  IF p_status = 'armed' THEN
    IF p_preset_mode = 'full' THEN
      IF v_assigned_count <> v_active_team_count THEN
        RAISE EXCEPTION 'INCOMPLETE_TEAM_ASSIGNMENTS';
      END IF;

      WITH gs AS (
        SELECT idx AS g_idx, chr(64 + idx) AS g_code
        FROM generate_series(1, p_group_count) AS idx
      ),
      counts AS (
        SELECT
          gs.g_code,
          COUNT(p.team_id)::INT AS cnt
        FROM gs
        LEFT JOIN (
          SELECT UPPER(BTRIM(elem ->> 'group_code')) AS group_code, (elem ->> 'team_id')::UUID AS team_id
          FROM jsonb_array_elements(p_slot_assignments) AS elem
        ) p ON p.group_code = gs.g_code
        GROUP BY gs.g_code
      )
      SELECT MIN(cnt), MAX(cnt)
      INTO v_min_group_size, v_max_group_size
      FROM counts;

      IF COALESCE(v_max_group_size, 0) - COALESCE(v_min_group_size, 0) > 1 THEN
        RAISE EXCEPTION 'UNBALANCED_GROUP_SIZES';
      END IF;
    ELSE
      IF v_assigned_count = 0 THEN
        RAISE EXCEPTION 'EMPTY_PRESET_ASSIGNMENTS';
      END IF;

      SELECT COALESCE(MAX(cnt), 0)
      INTO v_max_group_size
      FROM (
        SELECT UPPER(BTRIM(elem ->> 'group_code')) AS group_code, COUNT(*)::INT AS cnt
        FROM jsonb_array_elements(p_slot_assignments) AS elem
        GROUP BY UPPER(BTRIM(elem ->> 'group_code'))
      ) per_g;

      IF v_max_group_size > v_max_per_group THEN
        RAISE EXCEPTION 'GROUP_CAPACITY_EXCEEDED';
      END IF;
    END IF;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'group_code', UPPER(BTRIM(elem ->> 'group_code')),
        'slot_index', (elem ->> 'slot_index')::INT,
        'slot_code', UPPER(BTRIM(elem ->> 'group_code')) || ((elem ->> 'slot_index')::INT)::text,
        'team_id', (elem ->> 'team_id')::UUID
      )
      ORDER BY UPPER(BTRIM(elem ->> 'group_code')) ASC, (elem ->> 'slot_index')::INT ASC
    ),
    '[]'::jsonb
  )
  INTO v_normalized_assignments
  FROM jsonb_array_elements(p_slot_assignments) AS elem;

  INSERT INTO public.admin_draw_presets (
    tournament_id,
    event_id,
    group_count,
    preset_mode,
    slot_assignments,
    status,
    display_mode,
    notes,
    created_by,
    updated_by,
    consumed_draw_id,
    consumed_at
  )
  VALUES (
    v_cat.tournament_id,
    p_event_id,
    p_group_count,
    p_preset_mode,
    v_normalized_assignments,
    p_status,
    p_display_mode,
    v_clean_notes,
    v_caller_id,
    v_caller_id,
    NULL,
    NULL
  )
  ON CONFLICT (event_id) DO UPDATE
  SET group_count = EXCLUDED.group_count,
      preset_mode = EXCLUDED.preset_mode,
      slot_assignments = EXCLUDED.slot_assignments,
      status = EXCLUDED.status,
      display_mode = EXCLUDED.display_mode,
      notes = EXCLUDED.notes,
      updated_by = v_caller_id,
      consumed_draw_id = CASE WHEN EXCLUDED.status IN ('draft', 'armed') THEN NULL ELSE public.admin_draw_presets.consumed_draw_id END,
      consumed_at = CASE WHEN EXCLUDED.status IN ('draft', 'armed') THEN NULL ELSE public.admin_draw_presets.consumed_at END,
      updated_at = now()
  RETURNING * INTO v_saved;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_caller_id,
    'super_admin_upsert_draw_preset',
    'event',
    p_event_id,
    jsonb_build_object(
      'actor_role', 'platform_admin',
      'preset_id', v_saved.id,
      'group_count', v_saved.group_count,
      'preset_mode', v_saved.preset_mode,
      'status', v_saved.status,
      'display_mode', v_saved.display_mode,
      'assigned_count', v_assigned_count
    )
  );

  RETURN jsonb_build_object(
    'id', v_saved.id,
    'tournament_id', v_saved.tournament_id,
    'event_id', v_saved.event_id,
    'group_count', v_saved.group_count,
    'preset_mode', v_saved.preset_mode,
    'slot_assignments', v_saved.slot_assignments,
    'status', v_saved.status,
    'display_mode', v_saved.display_mode,
    'notes', v_saved.notes,
    'updated_at', v_saved.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_upsert_event_draw_preset(UUID, SMALLINT, TEXT, JSONB, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_event_draw_preset(UUID, SMALLINT, TEXT, JSONB, TEXT, TEXT, TEXT) TO authenticated;

-- ============================================================================
-- RPC 3: admin_clear_or_disable_event_draw_preset
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_clear_or_disable_event_draw_preset(p_event_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT c.id, c.tournament_id, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  UPDATE public.admin_draw_presets
  SET status = 'disabled',
      updated_by = v_caller_id,
      updated_at = now()
  WHERE event_id = p_event_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_caller_id,
    'super_admin_disable_draw_preset',
    'event',
    p_event_id,
    jsonb_build_object('actor_role', 'platform_admin', 'status', 'disabled')
  );

  RETURN jsonb_build_object(
    'event_id', p_event_id,
    'status', 'disabled'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_clear_or_disable_event_draw_preset(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_clear_or_disable_event_draw_preset(UUID) TO authenticated;

-- ============================================================================
-- RPC 4: admin_list_tournament_draw_preset_events
-- Helper for /admin tournament menu to select category when opening Preset Modal
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_list_tournament_draw_preset_events(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_events JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_PLATFORM_ADMIN_ONLY';
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(ev) ORDER BY ev.created_at ASC), '[]'::jsonb)
  INTO v_events
  FROM (
    SELECT
      c.id AS event_id,
      c.name AS event_name,
      c.format::text AS format,
      c.type::text AS category_type,
      COALESCE(c.group_count, 2) AS group_count,
      c.created_at,
      (
        SELECT COUNT(*)::INT
        FROM public.teams t
        WHERE t.category_id = c.id AND COALESCE(t.withdrawn, false) = false
      ) AS team_count,
      adp.status AS preset_status,
      adp.preset_mode
    FROM public.categories c
    LEFT JOIN public.admin_draw_presets adp ON adp.event_id = c.id
    WHERE c.tournament_id = p_tournament_id
      AND c.format::text IN ('rr_to_ko', 'round_robin_knockout')
  ) ev;

  RETURN jsonb_build_object(
    'tournament_id', p_tournament_id,
    'events', v_events
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_tournament_draw_preset_events(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_tournament_draw_preset_events(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
