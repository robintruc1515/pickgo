import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Verifies the authenticated user can manage the given tournament's photo albums
 * (BTC director/coordinator, tournament manager, club owner/admin via RPC, or platform admin).
 */
export async function verifyTournamentBtcAccess(
  supabase: SupabaseClient,
  tournamentId: string,
): Promise<boolean> {
  const [orgRes, mgrRes, adminRes] = await Promise.all([
    supabase.rpc('is_tournament_organizer', {
      p_tournament_id: tournamentId,
      p_roles: ['director', 'coordinator'],
    }),
    supabase.rpc('is_tournament_manager', {
      p_tournament_id: tournamentId,
    }),
    supabase.rpc('is_platform_admin'),
  ]);

  return orgRes.data === true || mgrRes.data === true || adminRes.data === true;
}

/**
 * Verifies the authenticated user can manage the given club's Memory Vault albums
 * (club owner/admin via `is_club_staff`, or platform Super Admin).
 */
export async function verifyClubStaffAccess(
  supabase: SupabaseClient,
  clubId: string,
): Promise<boolean> {
  const [staffRes, adminRes] = await Promise.all([
    supabase.rpc('is_club_staff', { p_club_id: clubId }),
    supabase.rpc('is_platform_admin'),
  ]);

  return staffRes.data === true || adminRes.data === true;
}
