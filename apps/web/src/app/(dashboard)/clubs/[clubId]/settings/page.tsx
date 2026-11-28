import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ClubOptionsPanel, type ClubPermissions } from '@/components/clubs/club-options-panel';

const DEFAULT_PERMS: ClubPermissions = {
  edit_club_info: 'staff_only',
  send_messages: 'all_members',
  pin_messages: 'staff_only',
  create_polls: 'all_members',
  create_activities: 'staff_only',
  create_posts: 'all_members',
  invite_members: 'all_members',
};

export default async function ClubSettingsPage({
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

  const [{ data: club }, { data: membership }, { data: memberRows }] = await Promise.all([
    supabase
      .from('clubs')
      .select('id, name, description, logo_url, chat_wallpaper_url, invite_code, invite_link_enabled, require_member_approval, permissions')
      .eq('id', clubId)
      .single(),
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('club_members')
      .select('status')
      .eq('club_id', clubId),
  ]);

  if (!club || !membership || membership.status !== 'active') {
    redirect('/dashboard');
  }

  const activeCount = (memberRows ?? []).filter((m) => m.status === 'active').length;
  const pendingCount = (memberRows ?? []).filter((m) => m.status === 'pending').length;

  const mergedPerms: ClubPermissions = {
    ...DEFAULT_PERMS,
    ...((club.permissions as Partial<ClubPermissions> | null) ?? {}),
  };

  return (
    <ClubOptionsPanel
      club={{
        ...club,
        permissions: mergedPerms,
      }}
      myRole={membership.role}
      activeCount={activeCount}
      pendingCount={pendingCount}
    />
  );
}
