import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ClubMembersManager, type ManagedMember } from '@/components/clubs/club-members-manager';

export default async function ClubMembersPage({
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

  const [{ data: club }, { data: membership }, { data: rows }] = await Promise.all([
    supabase.from('clubs').select('id, name').eq('id', clubId).single(),
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('club_members')
      .select('user_id, role, status, blocked_reason, joined_at, profiles!club_members_user_id_fkey(display_name, name, avatar_url)')
      .eq('club_id', clubId)
      .in('status', ['active', 'pending', 'blocked'])
      .order('joined_at', { ascending: true }),
  ]);

  if (!club || !membership || membership.status !== 'active') {
    redirect('/dashboard');
  }

  const initialMembers: ManagedMember[] = (rows ?? []).map((r) => {
    const p = r.profiles as unknown as {
      display_name: string | null;
      name: string;
      avatar_url: string | null;
    } | null;
    return {
      user_id: r.user_id,
      role: r.role,
      status: r.status as ManagedMember['status'],
      blocked_reason: r.blocked_reason,
      joined_at: r.joined_at,
      display_name: p?.display_name || p?.name || 'Thành viên',
      avatar_url: p?.avatar_url ?? null,
    };
  });

  return (
    <ClubMembersManager
      clubId={clubId}
      clubName={club.name}
      myUserId={user.id}
      myRole={membership.role}
      initialMembers={initialMembers}
    />
  );
}
