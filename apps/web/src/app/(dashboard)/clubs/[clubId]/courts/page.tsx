import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess, isClubUuid } from '@/lib/clubs/club-access';
import type { ClubEffectiveEntitlements } from '@/lib/clubs/club-entitlements';
import { resolveClubType } from '@/lib/clubs/club-type';
import { loadVenueWorkspaceData } from '@/lib/venue/load-venue-workspace-data';
import { hasAccessPermission, normalizeVenueAccess } from '@/lib/venue/venue-staff';
import { VenueCourtsHubClient } from '@/components/venue/VenueCourtsHubClient';
import type {
  RatingPresetBand,
  SocialDivisionMode,
  SocialRatingSystem,
} from '@tournament-os/engine';

export const dynamic = 'force-dynamic';

export default async function ClubVenueCourtsPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId: clubParam } = await params;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login?reauth=1');

  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const baseQuery = db
    .from('clubs')
    .select(
      'id, name, slug, club_type, is_venue_owner, default_social_fee, default_court_division_mode, default_rating_system, custom_rating_presets',
    )
    .is('deleted_at', null)
    .neq('status', 'archived');

  const { data: club } = await (
    isClubUuid(clubParam)
      ? baseQuery.eq('id', clubParam.trim())
      : baseQuery.eq('slug', clubParam.trim())
  ).maybeSingle();

  if (!club) redirect('/clubs');

  // Strictly block community clubs from rendering venue management route
  if (resolveClubType(club) === 'community') {
    redirect(`/clubs/${club.slug || club.id}`);
  }

  const [{ data: membership }, { data: venueAccessRaw }, { data: rawEntitlements }] = await Promise.all([
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', club.id)
      .eq('user_id', user.id)
      .maybeSingle(),
    db.rpc('get_my_venue_access', { p_club_id: club.id }),
    db.rpc('get_club_effective_entitlements', { p_club_id: club.id }),
  ]);
  const clubEntitlements = (rawEntitlements ?? null) as ClubEffectiveEntitlements | null;
  const venueAccess = normalizeVenueAccess(venueAccessRaw);

  const access = evaluateClubEntryAccess({
    membershipRole: membership?.role,
    membershipStatus: membership?.status,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  if (!access.canEnterClub && !venueAccess.is_venue_staff) {
    redirect(`/clubs/${club.slug}`);
  }

  const isHost = Boolean(
    isPlatformAdmin || venueAccess.is_owner_or_admin || venueAccess.is_venue_staff,
  );
  const canReadOrders =
    isPlatformAdmin ||
    hasAccessPermission(venueAccess, 'serve_orders') ||
    hasAccessPermission(venueAccess, 'collect_payments') ||
    hasAccessPermission(venueAccess, 'view_revenue_reports');
  const canSeeCashierNotes =
    isPlatformAdmin ||
    hasAccessPermission(venueAccess, 'collect_payments') ||
    hasAccessPermission(venueAccess, 'view_revenue_reports');
  const venueData = await loadVenueWorkspaceData(supabase, club.id, {
    isHost,
    canReadOrders,
    canSeeCashierNotes,
  });

  return (
    <VenueCourtsHubClient
      clubId={club.id}
      clubSlug={club.slug}
      clubName={club.name}
      defaultSocialFee={Number(club.default_social_fee ?? 50000)}
      defaultDivisionMode={(club.default_court_division_mode ?? 'paddle_tier') as SocialDivisionMode}
      defaultRatingSystem={(club.default_rating_system ?? 'pvna') as SocialRatingSystem}
      customRatingPresets={
        (Array.isArray(club.custom_rating_presets)
          ? club.custom_rating_presets
          : []) as RatingPresetBand[]
      }
      isHost={isHost}
      initialEntitlements={clubEntitlements}
      initialCourts={venueData.courts}
      initialSessions={venueData.sessions}
      initialEntries={venueData.entries}
      initialMatches={venueData.matches}
      initialCanteenItems={venueData.canteenItems}
      initialDrinkOrders={venueData.drinkOrders}
      clubMembers={venueData.clubMembers}
      paymentChannel={venueData.paymentChannel}
    />
  );
}
