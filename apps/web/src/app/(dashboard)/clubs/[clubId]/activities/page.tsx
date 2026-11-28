import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ClubActivitiesTab } from '@/components/clubs/club-activities-tab';

export default async function ClubActivitiesPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const [{ data: club }, { data: membership }] = await Promise.all([
    supabase.from('clubs').select('id, name').eq('id', clubId).single(),
    supabase
      .from('club_members')
      .select('role')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
  ]);

  if (!club || !membership) redirect('/dashboard');
  const isStaff = ['owner', 'admin', 'staff'].includes(membership.role);

  return (
    <ClubActivitiesTab
      clubId={clubId}
      clubName={club.name}
      isStaff={isStaff}
      currentUserId={user.id}
    />
  );
}
