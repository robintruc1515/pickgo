import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { ClubOptionsPanel, type ClubPermissions } from '@/components/clubs/club-options-panel';
import { ClubHonorsAdminPanel } from '@/components/clubs/club-honors-admin-panel';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';
import { ClubPlanStatusCard } from '@/components/clubs/club-plan-status-card';
import { ClubTypeConversionCard } from '@/components/clubs/ClubTypeConversionCard';
import { VenueOwnerSettingsCard } from '@/components/venue/VenueOwnerSettingsCard';
import { resolveClubType } from '@/lib/clubs/club-type';
import { loadClubEffectiveEntitlements } from '@/lib/clubs/load-club-entitlements';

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
    clubEntitlements,
  ] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('clubs')
      .select(
        'id, name, description, motto, logo_url, chat_wallpaper_url, invite_code, invite_link_enabled, require_member_approval, permissions, location_label, region_city, region_district, home_venue_id, home_venue_name, home_maps_url, lat, lng, location_source, club_type, is_venue_owner, venue_address, planned_court_count, venue_operating_hours, default_social_fee',
      )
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
    loadClubEffectiveEntitlements(clubId),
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

  const isStaff = access.effectiveRole === 'owner' || access.effectiveRole === 'admin';
  const activeCount = (memberRows ?? []).filter((m) => m.status === 'active').length;
  const pendingCount = isStaff
    ? (memberRows ?? []).filter((m) => m.status === 'pending').length
    : 0;

  const mergedPerms: ClubPermissions = {
    ...DEFAULT_PERMS,
    ...((club.permissions as Partial<ClubPermissions> | null) ?? {}),
  };

  // SEC-06: Redact invite_code on the server when caller is a regular member
  // and either invite links are disabled or invite_members is restricted to staff_only.
  const canViewInviteCode =
    isStaff || (club.invite_link_enabled && mergedPerms.invite_members === 'all_members');

  const [playerRes, badgeRes, awardRes, tourRes] = isStaff
    ? await Promise.all([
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
      ])
    : [{ data: null }, { data: null }, { data: null }, { data: null }];

  const nameMap = new Map(
    (memberProfiles ?? []).map((m) => [m.user_id, m.display_name || 'Thành viên']),
  );
  const activeMembers = isStaff
    ? (memberRows ?? [])
        .filter((m) => m.status === 'active')
        .map((m) => ({
          user_id: m.user_id,
          display_name: nameMap.get(m.user_id) || 'Thành viên',
          role: m.role,
          functional_role: m.functional_role,
        }))
    : [];

  const recentAwards = isStaff
    ? (awardRes.data ?? []).map((a) => {
        const p = a.players as unknown as { name: string } | null;
        const b = a.club_badges as unknown as { name: string; icon: string } | null;
        return {
          id: a.id,
          player_name: p?.name ?? 'VĐV',
          badge_name: b?.name ?? 'Huy hiệu',
          badge_icon: b?.icon ?? '🏅',
          note: a.note,
        };
      })
    : [];

  return (
    <div className="space-y-6 pb-8">
      {access.isSystemSuperAdminMode && (
        <SuperAdminSystemBanner
          clubId={clubId}
          clubName={club.name}
          bypassEnabled={superAdminClubBypassEnabled}
        />
      )}
      <ClubPlanStatusCard
        entitlements={clubEntitlements}
        clubId={clubId}
        clubName={club.name}
        canManagePlan={isStaff}
      />
      {resolveClubType(club) === 'venue_host' && (
        <VenueOwnerSettingsCard
          clubId={clubId}
          initialVenueAddress={club.venue_address ?? null}
          initialPlannedCourtCount={club.planned_court_count ?? null}
          initialOperatingHours={club.venue_operating_hours ?? null}
          initialDefaultSocialFee={Number(club.default_social_fee ?? 50000)}
          initialEntitlements={clubEntitlements}
          canEdit={isStaff || isPlatformAdmin}
        />
      )}
      <ClubOptionsPanel
        club={{
          ...club,
          invite_code: canViewInviteCode ? club.invite_code : null,
          permissions: mergedPerms,
        }}
        myRole={access.effectiveRole}
        activeCount={activeCount}
        pendingCount={pendingCount}
      />
      {isStaff && (
        <ClubHonorsAdminPanel
          clubId={clubId}
          initialMotto={club.motto}
          myRole={access.effectiveRole}
          members={activeMembers}
          players={playerRes.data ?? []}
          badges={badgeRes.data ?? []}
          recentAwards={recentAwards}
          completedTournaments={tourRes.data ?? []}
          initialEntitlements={clubEntitlements}
        />
      )}
      {(access.effectiveRole === 'owner' || isPlatformAdmin) && (
        <ClubTypeConversionCard
          clubId={clubId}
          clubName={club.name}
          currentType={resolveClubType(club)}
          canConvert={access.effectiveRole === 'owner' || isPlatformAdmin}
        />
      )}
    </div>
  );
}
