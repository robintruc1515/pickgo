-- Migration 041: BTC Giải Private Contact Access + Phone-based Ghost Player Matching
-- 100% additive-only.

-- 1. Link public.registrations optionally to authenticated user_id
ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_registrations_tournament_user
  ON public.registrations (tournament_id, user_id)
  WHERE user_id IS NOT NULL;

-- 2. Extend RLS on public.profile_private_contacts for Tournament Managers (BTC Giải)
DROP POLICY IF EXISTS "profile_private_contacts_tournament_manager_select" ON public.profile_private_contacts;
CREATE POLICY "profile_private_contacts_tournament_manager_select"
  ON public.profile_private_contacts
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.registrations r
      WHERE r.user_id = profile_private_contacts.user_id
        AND r.status IN ('pending', 'approved')
        AND public.is_tournament_manager(r.tournament_id)
    )
    OR EXISTS (
      SELECT 1
      FROM public.team_roster tr
      JOIN public.teams t ON t.id = tr.team_id
      WHERE tr.profile_id = profile_private_contacts.user_id
        AND public.is_tournament_manager(t.tournament_id)
    )
  );

-- 3. Scoped RPC for BTC Giải to fetch registrant / roster private contacts
CREATE OR REPLACE FUNCTION public.get_tournament_registrant_private_contacts(p_tournament_id UUID)
RETURNS TABLE (
  user_id UUID,
  phone_number TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF NOT public.is_tournament_manager(p_tournament_id) THEN
    RAISE EXCEPTION 'Permission denied: Only tournament managers (BTC) can view registrant private contacts';
  END IF;

  RETURN QUERY
  SELECT DISTINCT
    ppc.user_id,
    ppc.phone_number
  FROM public.profile_private_contacts ppc
  WHERE ppc.phone_number IS NOT NULL
    AND NULLIF(TRIM(ppc.phone_number), '') IS NOT NULL
    AND (
      EXISTS (
        SELECT 1
        FROM public.registrations r
        WHERE r.tournament_id = p_tournament_id
          AND r.user_id = ppc.user_id
          AND r.status IN ('pending', 'approved')
      )
      OR EXISTS (
        SELECT 1
        FROM public.team_roster tr
        JOIN public.teams t ON t.id = tr.team_id
        WHERE t.tournament_id = p_tournament_id
          AND tr.profile_id = ppc.user_id
      )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_tournament_registrant_private_contacts(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_tournament_registrant_private_contacts(UUID) TO authenticated;

-- 4. Phone-based Ghost Player discovery within user's joined/pending clubs
CREATE OR REPLACE FUNCTION public.find_ghost_players_by_phone(p_phone TEXT)
RETURNS TABLE (
  id UUID,
  club_id UUID,
  name TEXT,
  club_name TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_digits TEXT;
  v_last9 TEXT;
BEGIN
  IF v_caller_id IS NULL THEN
    RETURN;
  END IF;

  v_digits := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
  IF length(v_digits) < 9 THEN
    RETURN;
  END IF;

  v_last9 := right(v_digits, 9);

  RETURN QUERY
  SELECT
    p.id,
    p.club_id,
    p.name,
    c.name AS club_name
  FROM public.players p
  JOIN public.clubs c ON c.id = p.club_id
  JOIN public.club_members cm
    ON cm.club_id = p.club_id
   AND cm.user_id = v_caller_id
   AND cm.status IN ('active', 'pending')
  WHERE p.profile_id IS NULL
    AND p.phone IS NOT NULL
    AND length(regexp_replace(p.phone, '\D', '', 'g')) >= 9
    AND right(regexp_replace(p.phone, '\D', '', 'g'), 9) = v_last9
  LIMIT 5;
END;
$$;

REVOKE ALL ON FUNCTION public.find_ghost_players_by_phone(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_ghost_players_by_phone(TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
