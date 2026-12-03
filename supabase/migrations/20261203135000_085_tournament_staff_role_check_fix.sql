-- ============================================================================
-- Migration 085: Allow BTC organizer roles ('director', 'coordinator', 'scorer')
-- alongside legacy ('organizer', 'moderator', 'referee') on tournament_staff
-- ============================================================================

ALTER TABLE public.tournament_staff
  DROP CONSTRAINT IF EXISTS tournament_staff_role_check;

ALTER TABLE public.tournament_staff
  ADD CONSTRAINT tournament_staff_role_check
  CHECK (role = ANY (ARRAY['organizer'::text, 'moderator'::text, 'referee'::text, 'director'::text, 'coordinator'::text, 'scorer'::text]));

NOTIFY pgrst, 'reload schema';
