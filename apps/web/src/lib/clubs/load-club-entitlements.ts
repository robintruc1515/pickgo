import { createClient } from '@/lib/supabase/server';
import type { ClubEffectiveEntitlements } from '@/lib/clubs/club-entitlements';

export async function loadClubEffectiveEntitlements(
  clubId: string,
): Promise<ClubEffectiveEntitlements | null> {
  const supabase = await createClient();
  const { data, error } = await (
    supabase as unknown as {
      rpc: (
        fn: string,
        args: { p_club_id: string },
      ) => Promise<{ data: unknown; error: { message: string } | null }>;
    }
  ).rpc('get_club_effective_entitlements', { p_club_id: clubId });

  if (error || !data) return null;
  return data as ClubEffectiveEntitlements;
}
