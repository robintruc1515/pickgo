import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { ClubOptionsPanel, type ClubPermissions } from '@/components/clubs/club-options-panel';
import { ClubHonorsAdminPanel } from '@/components/clubs/club-honors-admin-panel';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';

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
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const [
    { data: club },
    { data: membership },
    { data: memberRows },
    { data: memberProfiles },
    { data: playerRows },
    { data: badgeRows },
    { data: awardRows },
    { data: completedTours },
  ] = await Promise.all([
    supabase
      .from('clubs')
      .select('id, name, description, motto, logo_url, chat_wallpaper_url, invite_code, invite_link_enabled, require_member_approval, permissions')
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
      .select('user_id, role, functional_role, status')
      .eq('club_id', clubId),
    supabase
      .from('v_club_member_profiles')
      .select('user_id, display_name')
      .eq('club_id', clubId),
    supabase
      .from('players')
      .select('id, name')
      .eq('club_id', clubId)
      .order('name', { ascending: true }),
    supabase
      .from('club_badges')
      .select('id, name, icon')
      .eq('club_id', clubId)
      .order('is_system', { ascending: false }),
    supabase
      .from('player_badges')
      .select('id, note, players(name), club_badges(name, icon)')
      .eq('club_id', clubId)
      .order('awarded_at', { ascending: false })
      .limit(15),
    supabase
      .from('tournaments')
      .select('id, name')
      .eq('club_id', clubId)
      .eq('status', 'completed')
      .order('start_date', { ascending: false }),
  ]);

  const access = evaluateClubEntryAccess({
    membershipRole: membership?.role,
    membershipStatus: membership?.status,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  if (!club || !access.canEnterClub) {
    redirect(isPlatformAdmin ? `/clubs/${clubId}` : '/dashboard');
  }

  const activeCount = (memberRows ?? []).filter((m) => m.status === 'active').length;
  const pendingCount = (memberRows ?? []).filter((m) => m.status === 'pending').length;

  const mergedPerms: ClubPermissions = {
    ...DEFAULT_PERMS,
    ...((club.permissions as Partial<ClubPermissions> | null) ?? {}),
  };

  const nameMap = new Map(
    (memberProfiles ?? []).map((m) => [m.user_id, m.display_name || 'Thành viên']),
  );
  const activeMembers = (memberRows ?? [])
    .filter((m) => m.status === 'active')
    .map((m) => ({
      user_id: m.user_id,
      display_name: nameMap.get(m.user_id) || 'Thành viên',
      role: m.role,
      functional_role: m.functional_role,
    }));

  const recentAwards = (awardRows ?? []).map((a) => {
    const p = a.players as unknown as { name: string } | null;
    const b = a.club_badges as unknown as { name: string; icon: string } | null;
    return {
      id: a.id,
      player_name: p?.name ?? 'VĐV',
      badge_name: b?.name ?? 'Huy hiệu',
      badge_icon: b?.icon ?? '🏅',
      note: a.note,
    };
  });

  return (
    <div className="space-y-6 pb-8">
      {access.isSystemSuperAdminMode && (
        <SuperAdminSystemBanner
          clubId={clubId}
          clubName={club.name}
          bypassEnabled={superAdminClubBypassEnabled}
        />
      )}
      <ClubOptionsPanel
        club={{
          ...club,
          permissions: mergedPerms,
        }}
        myRole={access.effectiveRole}
        activeCount={activeCount}
        pendingCount={pendingCount}
      />
      <ClubHonorsAdminPanel
        clubId={clubId}
        initialMotto={club.motto}
        myRole={access.effectiveRole}
        members={activeMembers}
        players={playerRows ?? []}
        badges={badgeRows ?? []}
        recentAwards={recentAwards}
        completedTournaments={completedTours ?? []}
      />
    </div>
  );
}
