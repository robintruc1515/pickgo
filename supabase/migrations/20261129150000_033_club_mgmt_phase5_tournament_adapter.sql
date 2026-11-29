-- ============================================================================
-- Migration 033: PICKGO CLUB MANAGEMENT v1.1 — PHASE 5 TOURNAMENT ADAPTER
-- Additive-only: club_tournament_links, auto-backfill from tournaments.club_id,
-- idempotent tournament fee -> club_dues sync, strict Tournament RBAC boundary.
-- ============================================================================

-- 1. Club <-> Tournament Adapter Links (ADR-06)
CREATE TABLE IF NOT EXISTS public.club_tournament_links (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id       UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL CHECK (relation_type IN ('organizer', 'host', 'participant')),
  linked_by     UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, tournament_id)
);

CREATE INDEX IF NOT EXISTS idx_club_tournament_links_tournament
  ON public.club_tournament_links (tournament_id);

ALTER TABLE public.club_tournament_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_tournament_links_select_member" ON public.club_tournament_links;
CREATE POLICY "club_tournament_links_select_member"
  ON public.club_tournament_links FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

-- Backfill existing tournaments as 'organizer'
INSERT INTO public.club_tournament_links (club_id, tournament_id, relation_type, linked_by, created_at)
SELECT t.club_id, t.id, 'organizer', t.created_by, t.created_at
FROM public.tournaments t
ON CONFLICT (club_id, tournament_id) DO NOTHING;

-- Auto-link future tournaments on INSERT
CREATE OR REPLACE FUNCTION public.trg_fn_tournaments_auto_link_club()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.club_tournament_links (club_id, tournament_id, relation_type, linked_by)
  VALUES (NEW.club_id, NEW.id, 'organizer', NEW.created_by)
  ON CONFLICT (club_id, tournament_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tournaments_auto_link_club ON public.tournaments;
CREATE TRIGGER trg_tournaments_auto_link_club
  AFTER INSERT ON public.tournaments
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_tournaments_auto_link_club();

-- 2. Unique index for idempotent tournament fee -> club_dues sync
CREATE UNIQUE INDEX IF NOT EXISTS uq_club_dues_tournament_reg
  ON public.club_dues (club_id, tournament_id, registration_id)
  WHERE tournament_id IS NOT NULL AND registration_id IS NOT NULL;

-- 3. Phase 5 RPCs
CREATE OR REPLACE FUNCTION public.link_club_tournament(
  p_club_id       UUID,
  p_tournament_id UUID,
  p_relation_type TEXT DEFAULT 'participant'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_club_id UUID;
  v_link_id       UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.has_club_role(p_club_id, ARRAY['owner', 'admin', 'tournament_operator']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TOURNAMENT_OPERATOR_ONLY';
  END IF;

  IF p_relation_type NOT IN ('organizer', 'host', 'participant') THEN
    RAISE EXCEPTION 'INVALID_RELATION_TYPE';
  END IF;

  SELECT club_id INTO v_owner_club_id
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF v_owner_club_id IS NULL THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  IF p_relation_type = 'organizer' AND v_owner_club_id <> p_club_id THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_TOURNAMENT_OWNER';
  END IF;

  INSERT INTO public.club_tournament_links (club_id, tournament_id, relation_type, linked_by)
  VALUES (p_club_id, p_tournament_id, p_relation_type, auth.uid())
  ON CONFLICT (club_id, tournament_id) DO UPDATE
    SET relation_type = CASE
      WHEN public.club_tournament_links.relation_type = 'organizer' THEN 'organizer'
      ELSE EXCLUDED.relation_type
    END
  RETURNING id INTO v_link_id;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, p_tournament_id, auth.uid(), 'link_club_tournament', 'club_tournament_links', v_link_id,
    jsonb_build_object('relation_type', p_relation_type)
  );

  RETURN jsonb_build_object('success', true, 'link_id', v_link_id, 'relation_type', p_relation_type);
END;
$$;

REVOKE ALL ON FUNCTION public.link_club_tournament(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_club_tournament(UUID, UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_tournament_fee_to_dues(
  p_club_id         UUID,
  p_tournament_id   UUID,
  p_registration_id UUID,
  p_membership_id   UUID DEFAULT NULL,
  p_player_id       UUID DEFAULT NULL,
  p_amount_due      NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_due_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.has_club_role(p_club_id, ARRAY['owner', 'admin', 'treasurer', 'tournament_operator']) THEN
    RAISE EXCEPTION 'FORBIDDEN_STAFF_ONLY';
  END IF;

  INSERT INTO public.club_dues (
    club_id, membership_id, player_id, source_type,
    tournament_id, registration_id, amount_due, period_label
  )
  VALUES (
    p_club_id, p_membership_id, p_player_id, 'tournament_fee',
    p_tournament_id, p_registration_id, greatest(0, coalesce(p_amount_due, 0)), 'Lệ phí giải đấu'
  )
  ON CONFLICT (club_id, tournament_id, registration_id)
    WHERE tournament_id IS NOT NULL AND registration_id IS NOT NULL
  DO NOTHING
  RETURNING id INTO v_due_id;

  IF v_due_id IS NULL THEN
    SELECT id INTO v_due_id
    FROM public.club_dues
    WHERE club_id = p_club_id
      AND tournament_id = p_tournament_id
      AND registration_id = p_registration_id
    LIMIT 1;
  END IF;

  RETURN jsonb_build_object('success', true, 'due_id', v_due_id);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_tournament_fee_to_dues(UUID, UUID, UUID, UUID, UUID, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_tournament_fee_to_dues(UUID, UUID, UUID, UUID, UUID, NUMERIC) TO authenticated;

NOTIFY pgrst, 'reload schema';
