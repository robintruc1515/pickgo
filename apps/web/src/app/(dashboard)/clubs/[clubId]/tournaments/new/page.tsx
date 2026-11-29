import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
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
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: memberships } = await supabase
    .from('club_members')
    .select('role, clubs(id, name)')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .in('role', ['owner', 'admin']);

  const staffClubs: StaffClubOption[] = (memberships ?? [])
    .map((m) => {
      const c = m.clubs as unknown as { id: string; name: string } | null;
      return c ? { id: c.id, name: c.name } : null;
    })
    .filter((c): c is StaffClubOption => c !== null);

  return <NewTournamentWizard initialClubId={clubId} staffClubs={staffClubs} />;
}
