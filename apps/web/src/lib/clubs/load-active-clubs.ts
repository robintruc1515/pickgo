import { createClient } from '@/lib/supabase/server';
import type { ActiveClubSummary } from '@/components/clubs/active-club-context';

export async function loadActiveClubsForUser(userId: string): Promise<ActiveClubSummary[]> {
  const supabase = await createClient();

  const { data: memberships } = await supabase
    .from('club_members')
    .select('club_id, role, functional_role, clubs(id, name, slug, logo_url)')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('joined_at', { ascending: true });

  const rawClubs = (memberships ?? [])
    .map((m) => {
      const club = m.clubs as unknown as {
        id: string;
        name: string;
        slug: string;
        logo_url: string | null;
      } | null;
      if (!club) return null;
      return {
        id: club.id,
        name: club.name,
        slug: club.slug,
        logo_url: club.logo_url,
        role: m.role,
        functional_role: m.functional_role ?? null,
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  if (rawClubs.length === 0) return [];

  const clubIds = rawClubs.map((c) => c.id);
  const staffClubIds = rawClubs
    .filter((c) => c.role === 'owner' || c.role === 'admin')
    .map((c) => c.id);

  const [{ data: activeRows }, { data: pendingRows }] = await Promise.all([
    supabase
      .from('club_members')
      .select('club_id')
      .in('club_id', clubIds)
      .eq('status', 'active'),
    staffClubIds.length > 0
      ? supabase
          .from('club_members')
          .select('club_id')
          .in('club_id', staffClubIds)
          .eq('status', 'pending')
      : Promise.resolve({ data: [] }),
  ]);

  const memberCountMap = new Map<string, number>();
  for (const r of activeRows ?? []) {
    memberCountMap.set(r.club_id, (memberCountMap.get(r.club_id) ?? 0) + 1);
  }

  const pendingCountMap = new Map<string, number>();
  for (const r of pendingRows ?? []) {
    pendingCountMap.set(r.club_id, (pendingCountMap.get(r.club_id) ?? 0) + 1);
  }

  return rawClubs.map((c) => ({
    ...c,
    member_count: memberCountMap.get(c.id) ?? 0,
    pending_count: pendingCountMap.get(c.id) ?? 0,
  }));
}
