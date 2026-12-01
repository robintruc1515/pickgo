-- Migration 062: Fix RLS INSERT policy on public.tournaments for authorized authenticated users
-- Additive migration only (no db reset, no edits to prior migrations).

CREATE OR REPLACE FUNCTION public.can_create_club_tournament(p_club_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND p_club_id IS NOT NULL
    AND (
      public.is_club_staff(p_club_id)
      OR public.is_club_admin(p_club_id)
      OR public.has_club_permission(p_club_id, 'create_tournament')
      OR public.has_club_permission(p_club_id, 'manage_tournaments')
      OR EXISTS (
        SELECT 1
        FROM public.club_members cm
        WHERE cm.club_id = p_club_id
          AND cm.user_id = auth.uid()
          AND cm.status = 'active'
          AND (
            cm.role::text = ANY (ARRAY['owner', 'admin', 'coordinator', 'tournament_operator', 'activity_organizer'])
            OR cm.functional_role = ANY (ARRAY['owner', 'admin', 'organizer', 'moderator'])
          )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_tournaments_default_created_by()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.created_by IS NULL AND auth.uid() IS NOT NULL THEN
    NEW.created_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tournaments_default_created_by ON public.tournaments;
CREATE TRIGGER trg_tournaments_default_created_by
  BEFORE INSERT ON public.tournaments
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_tournaments_default_created_by();

DROP POLICY IF EXISTS tournaments_insert_admin ON public.tournaments;
CREATE POLICY tournaments_insert_admin
  ON public.tournaments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND COALESCE(created_by, auth.uid()) = auth.uid()
    AND (
      (club_id IS NULL AND organizer_type = 'independent')
      OR (club_id IS NOT NULL AND public.can_create_club_tournament(club_id))
    )
  );

DROP POLICY IF EXISTS tournaments_select_public ON public.tournaments;
CREATE POLICY tournaments_select_public
  ON public.tournaments
  FOR SELECT
  TO public
  USING (
    is_public = true
    OR (auth.uid() IS NOT NULL AND created_by = auth.uid())
    OR (club_id IS NOT NULL AND public.is_club_member(club_id))
    OR public.can_view_tournament(id)
  );

NOTIFY pgrst, 'reload schema';
