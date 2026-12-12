import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import {
  NewTournamentWizard,
  type StaffClubOption,
} from '@/components/tournaments/new-tournament-wizard';

export default async function NewIndependentTournamentPage() {
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);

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

  return <NewTournamentWizard staffClubs={staffClubs} isPlatformAdmin={isPlatformAdmin} />;
}
