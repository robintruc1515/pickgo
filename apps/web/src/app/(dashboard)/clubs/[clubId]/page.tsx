import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess, isClubUuid } from '@/lib/clubs/club-access';
import type { ClubEffectiveEntitlements } from '@/lib/clubs/club-entitlements';
import { resolveClubType } from '@/lib/clubs/club-type';
import { loadVenueWorkspaceData } from '@/lib/venue/load-venue-workspace-data';
import { hasAccessPermission, normalizeVenueAccess } from '@/lib/venue/venue-staff';
import { VenueHostClubShell } from '@/components/venue/VenueHostClubShell';
import { ClubDetailClient } from '@/components/clubs/club-detail-client';
import { ClubLiveBanner } from '@/components/club-live/club-live-banner';
import {
  ClubGuestPreviewClient,
  type ClubGuestPreviewData,
} from '@/components/clubs/club-guest-preview-client';
import {
  ClubSkillShowcase,
  type ClubPlayerBadgeItem,
  type ClubTopHonorItem,
} from '@/components/skill/club-skill-showcase';
import type { PublicSkillTierCode } from '@/components/skill/skill-badges';
import type { ClubPermissions } from '@/components/clubs/club-options-panel';
import type { RatingPresetBand, SocialDivisionMode, SocialRatingSystem } from '@tournament-os/engine';

const DEFAULT_PERMS: ClubPermissions = {
  edit_club_info: 'staff_only',
  send_messages: 'all_members',
  pin_messages: 'staff_only',
  create_polls: 'all_members',
  create_activities: 'all_members',
  create_posts: 'all_members',
  invite_members: 'all_members',
};

export default async function ClubDetailPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId: clubParam } = await params;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);

  if (!ctx) redirect('/login?reauth=1');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseClubQuery = (supabase as any)
    .from('clubs')
    .select(
      'id, name, slug, logo_url, description, invite_code, invite_link_enabled, require_member_approval, chat_wallpaper_url, permissions, is_recruiting, location_label, recruiting_note, region_city, region_district, home_venue_id, home_venue_name, home_maps_url, lat, lng, location_source, club_type, is_venue_owner, venue_address, planned_court_count, venue_operating_hours, default_social_fee, default_court_division_mode, default_rating_system, custom_rating_presets',
    )
    .is('deleted_at', null)
    .neq('status', 'archived');

  const { data: club } = await (
    isClubUuid(clubParam)
      ? baseClubQuery.eq('id', clubParam.trim())
      : baseClubQuery.eq('slug', clubParam.trim())
  ).maybeSingle();

  const fallbackClubHref =
    ctx.activeClubId && ctx.activeClubId !== clubParam.trim()
      ? `/clubs/${ctx.activeClubId}`
      : '/clubs';

  const renderSuperAdminGuestPreview = async () => {
    const { data: previewRaw } = await (
      supabase as unknown as {
        rpc: (
          fn: string,
          args: { p_club_ref: string },
        ) => Promise<{ data: unknown; error: unknown }>;
      }
    ).rpc('get_club_guest_preview', { p_club_ref: clubParam.trim() });
    const preview = previewRaw as ClubGuestPreviewData | null;
    if (!preview?.found || !preview.club) {
      redirect(fallbackClubHref);
    }
    return (
      <ClubGuestPreviewClient
        preview={preview}
        initialBypassEnabled={superAdminClubBypassEnabled}
      />
    );
  };

  if (!club) {
    if (isPlatformAdmin) {
      return renderSuperAdminGuestPreview();
    }
    redirect(fallbackClubHref);
  }

  const resolvedClubId = club.id;
  const clubType = resolveClubType(club);

  const [
    { data: myMembership },
    { data: tournaments },
    { data: rawEntitlements },
    venueAccessRes,
  ] = await Promise.all([
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', resolvedClubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('tournaments')
      .select('id, name, slug, status, start_date, end_date, location, court_count')
      .eq('club_id', resolvedClubId)
      .is('deleted_at', null)
      .order('start_date', { ascending: false }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).rpc('get_club_effective_entitlements', {
      p_club_id: resolvedClubId,
    }),
    clubType === 'venue_host'
      ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any).rpc('get_my_venue_access', {
          p_club_id: resolvedClubId,
        })
      : Promise.resolve({ data: null }),
  ]);

  const access = evaluateClubEntryAccess({
    membershipRole: myMembership?.role,
    membershipStatus: myMembership?.status,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  const venueAccess =
    clubType === 'venue_host' ? normalizeVenueAccess(venueAccessRes?.data) : null;
  const isExternalVenueStaff =
    clubType === 'venue_host' && Boolean(venueAccess?.is_venue_staff) && !access.isActualActiveMember;

  if (!access.canEnterClub && !(clubType === 'venue_host' && venueAccess?.is_venue_staff)) {
    if (isPlatformAdmin) {
      return renderSuperAdminGuestPreview();
    }
    redirect('/dashboard');
  }

  // Only query club_members list when caller is actual club member or platform admin (external venue_staff never read club_members)
  const { data: members } = !isExternalVenueStaff
    ? await supabase
        .from('club_members')
        .select(
          'id, user_id, role, status, blocked_reason, joined_at, profiles!club_members_user_id_fkey(display_name, name, avatar_url, gender)',
        )
        .eq('club_id', resolvedClubId)
        .in('status', ['active', 'pending', 'blocked'])
        .order('joined_at', { ascending: true })
    : { data: [] };

  const isStaff = access.isActualClubStaff;
  const clubEntitlements = (rawEntitlements ?? null) as ClubEffectiveEntitlements | null;

  const formattedMembers = (members ?? []).map((m) => {
    const p = m.profiles as unknown as {
      display_name: string | null;
      name: string;
      avatar_url: string | null;
      gender: 'male' | 'female' | 'other' | null;
    } | null;
    return {
      membershipId: m.id,
      userId: m.user_id,
      role: m.role as 'owner' | 'admin' | 'member',
      status: m.status as 'active' | 'pending' | 'blocked' | 'left',
      blockedReason: m.blocked_reason ?? null,
      joinedAt: m.joined_at,
      name: p?.display_name || p?.name || 'Thành viên PickGo',
      avatarUrl: p?.avatar_url ?? null,
      gender: p?.gender ?? null,
      phoneNumber: null as string | null,
    };
  });

  // Dedicated first-class Venue-Host Club workspace
  if (clubType === 'venue_host') {
    const resolvedVenueAccess = venueAccess ?? normalizeVenueAccess(null);
    const isAnyOperator =
      isPlatformAdmin || isStaff || resolvedVenueAccess.is_owner_or_admin || resolvedVenueAccess.is_venue_staff;
    const canReadOrders =
      isPlatformAdmin ||
      isStaff ||
      hasAccessPermission(resolvedVenueAccess, 'serve_orders') ||
      hasAccessPermission(resolvedVenueAccess, 'collect_payments') ||
      hasAccessPermission(resolvedVenueAccess, 'view_revenue_reports');
    const canSeeCashierNotes =
      isPlatformAdmin ||
      isStaff ||
      hasAccessPermission(resolvedVenueAccess, 'collect_payments') ||
      hasAccessPermission(resolvedVenueAccess, 'view_revenue_reports');

    const venueData = await loadVenueWorkspaceData(supabase, resolvedClubId, {
      isHost: isAnyOperator,
      canReadOrders,
      canSeeCashierNotes,
    });

    return (
      <div className="space-y-0 md:space-y-4">
        <ClubLiveBanner clubId={club.id} clubPathSegment={club.slug || club.id} />
        <VenueHostClubShell
          club={{
            id: club.id,
            name: club.name,
            slug: club.slug,
            logo_url: club.logo_url ?? null,
            venue_address: club.venue_address ?? null,
            location_label: club.location_label ?? null,
            region_city: club.region_city ?? null,
            region_district: club.region_district ?? null,
            home_venue_name: club.home_venue_name ?? null,
            home_maps_url: club.home_maps_url ?? null,
            lat: typeof club.lat === 'number' ? club.lat : null,
            lng: typeof club.lng === 'number' ? club.lng : null,
            planned_court_count:
              typeof club.planned_court_count === 'number' ? club.planned_court_count : null,
            venue_operating_hours: club.venue_operating_hours ?? null,
            default_social_fee: Number(club.default_social_fee ?? 50000),
            default_court_division_mode: (club.default_court_division_mode ??
              'paddle_tier') as SocialDivisionMode,
            default_rating_system: (club.default_rating_system ?? 'pvna') as SocialRatingSystem,
            custom_rating_presets: (Array.isArray(club.custom_rating_presets)
              ? club.custom_rating_presets
              : []) as RatingPresetBand[],
          }}
          myUserId={user.id}
          myRole={access.effectiveRole}
          isPlatformAdmin={isPlatformAdmin}
          isHost={isAnyOperator}
          initialVenueAccess={resolvedVenueAccess}
          initialEntitlements={clubEntitlements}
          initialCourts={venueData.courts}
          initialSessions={venueData.sessions}
          initialEntries={venueData.entries}
          initialMatches={venueData.matches}
          initialCanteenItems={venueData.canteenItems}
          initialDrinkOrders={venueData.drinkOrders}
          clubMembers={venueData.clubMembers}
          paymentChannel={venueData.paymentChannel}
          sessionEntryCounts={venueData.sessionEntryCounts}
          tournaments={tournaments ?? []}
          memberRows={formattedMembers}
        />
      </div>
    );
  }

  // Community Club path — zero venue queries, zero venue UI
  const [{ data: guests }, { data: clubTopRows }, { data: clubBadgeRows }, contactsRes] =
    await Promise.all([
      supabase
        .from('players')
        .select('id, name, gender, skill_tier, created_at')
        .eq('club_id', resolvedClubId)
        .is('profile_id', null)
        .eq('is_archived', false)
        .order('created_at', { ascending: false }),
      supabase
        .from('club_top_tier_honors')
        .select('top_rank, title_label, tier_code, tier_name, player_id, profile_id, players(name)')
        .eq('club_id', resolvedClubId)
        .order('top_rank', { ascending: true }),
      supabase
        .from('player_skill_badges')
        .select('player_id, profile_id, tier_code, tier_name, tier_order, players(name)')
        .eq('club_id', resolvedClubId)
        .not('player_id', 'is', null),
      isStaff
        ? supabase.rpc('get_club_member_private_contacts', {
            p_club_id: resolvedClubId,
          })
        : Promise.resolve({ data: null }),
    ]);

  const privatePhoneMap = new Map<string, string>();
  for (const c of contactsRes.data ?? []) {
    if (c.phone_number) privatePhoneMap.set(c.user_id, c.phone_number);
  }

  const membersWithPhones = isStaff
    ? formattedMembers.map((m) => ({
        ...m,
        phoneNumber: privatePhoneMap.get(m.userId) ?? null,
      }))
    : formattedMembers;

  const topHonors: ClubTopHonorItem[] = (clubTopRows ?? []).map((row) => ({
    top_rank: row.top_rank as 1 | 2 | 3,
    title_label: row.title_label,
    tier_code: row.tier_code as PublicSkillTierCode,
    tier_name: row.tier_name,
    player_id: row.player_id,
    profile_id: row.profile_id,
    player_name:
      (row.players as unknown as { name?: string } | null)?.name ?? 'VĐV CLB',
  }));

  const playerBadges: ClubPlayerBadgeItem[] = (clubBadgeRows ?? [])
    .filter((row) => Boolean(row.player_id))
    .map((row) => ({
      player_id: row.player_id as string,
      profile_id: row.profile_id,
      player_name:
        (row.players as unknown as { name?: string } | null)?.name ?? 'VĐV CLB',
      tier_code: row.tier_code as PublicSkillTierCode,
      tier_name: row.tier_name,
      tier_order: row.tier_order,
    }));

  return (
    <div className="space-y-0 md:space-y-4">
      <ClubLiveBanner clubId={club.id} clubPathSegment={club.slug || club.id} />
      <ClubDetailClient
        club={{
          id: club.id,
          name: club.name,
          slug: club.slug,
          logo_url: club.logo_url,
          description: club.description ?? null,
          invite_code: club.invite_code ?? null,
          invite_link_enabled: club.invite_link_enabled ?? true,
          require_member_approval: club.require_member_approval ?? true,
          is_recruiting: club.is_recruiting ?? true,
          location_label: club.location_label ?? null,
          region_city: club.region_city ?? null,
          region_district: club.region_district ?? null,
          home_venue_id: club.home_venue_id ?? null,
          home_venue_name: club.home_venue_name ?? null,
          home_maps_url: club.home_maps_url ?? null,
          lat: club.lat ?? null,
          lng: club.lng ?? null,
          location_source: club.location_source ?? null,
          recruiting_note: club.recruiting_note ?? null,
          chat_wallpaper_url: club.chat_wallpaper_url ?? null,
          permissions: (club.permissions as ClubPermissions | null) ?? DEFAULT_PERMS,
          club_type: 'community',
          is_venue_owner: false,
        }}
        myUserId={user.id}
        myRole={access.effectiveRole}
        isPlatformAdmin={isPlatformAdmin}
        superAdminClubBypassEnabled={superAdminClubBypassEnabled}
        isSystemSuperAdminMode={access.isSystemSuperAdminMode}
        tournaments={tournaments ?? []}
        initialMembers={membersWithPhones}
        initialGuests={guests ?? []}
        initialEntitlements={clubEntitlements}
      />
      <ClubSkillShowcase topHonors={topHonors} playerBadges={playerBadges} />
    </div>
  );
}
