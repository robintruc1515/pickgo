import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { loadClubEffectiveEntitlements } from '@/lib/clubs/load-club-entitlements';
import {
  NewTournamentWizard,
  type StaffClubOption,
} from '@/components/tournaments/new-tournament-wizard';

export default async function NewClubTournamentPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  const [supabase, ctx, initialEntitlements] = await Promise.all([
    createClient(),
    getCachedUserContext(),
    loadClubEffectiveEntitlements(clubId),
  ]);

  if (!ctx) {
    redirect('/login');
  }

  const { user, isPlatformAdmin } = ctx;

  const { data: memberships } = await supabase
    .from('club_members')
    .select('role, clubs!inner(id, name, deleted_at, status)')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .in('role', ['owner', 'admin'])
    .is('clubs.deleted_at', null)
    .neq('clubs.status', 'archived');

  const staffClubs: StaffClubOption[] = (memberships ?? [])
    .map((m) => {
      const c = m.clubs as unknown as {
        id: string;
        name: string;
        deleted_at?: string | null;
        status?: string | null;
      } | null;
      return c && !c.deleted_at && c.status !== 'archived'
        ? { id: c.id, name: c.name }
        : null;
    })
    .filter((c): c is StaffClubOption => c !== null);

  if (isPlatformAdmin && !staffClubs.some((c) => c.id === clubId)) {
    const { data: targetClub } = await supabase
      .from('clubs')
      .select('id, name')
      .eq('id', clubId)
      .maybeSingle();
    if (targetClub) {
      staffClubs.unshift({ id: targetClub.id, name: targetClub.name });
    }
  }

  return (
    <NewTournamentWizard
      initialClubId={clubId}
      staffClubs={staffClubs}
      isPlatformAdmin={isPlatformAdmin}
      initialEntitlements={initialEntitlements}
    />
  );
}
