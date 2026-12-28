import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import {
  DashboardClient,
  type InitialGeoState,
  type MyClubItem,
  type RecruitingClubItem,
} from '@/components/dashboard/dashboard-client';
import type { PendingJoinRequestItem } from '@/components/dashboard/club-action-center';

export const preferredRegion = 'sin1';

interface NearbyClubsRpcPayload {
  is_new_user?: boolean;
  location_required?: boolean;
  effective_mode?: 'gps' | 'region' | 'all' | 'none';
  effective_scope?: 'nearby' | 'all';
  effective_radius_km?: number;
  effective_city?: string | null;
  effective_district?: string | null;
  clubs?: Array<{
    id: string;
    name: string;
    slug: string;
    logo_url: string | null;
    description: string | null;
    club_type?: 'community' | 'venue_host';
    planned_court_count?: number | null;
    venue_address?: string | null;
    active_courts_count?: number;
    open_social_sessions_count?: number;
    location_label: string | null;
    region_city: string | null;
    region_district: string | null;
    home_venue_name: string | null;
    home_maps_url: string | null;
    recruiting_note: string | null;
    require_member_approval: boolean;
    member_count: number;
    my_status: string | null;
    my_role: string | null;
    distance_km: number | null;
    has_geo_pin: boolean;
  }>;
}

export default async function ClubsHubPage() {
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);

  if (!ctx) {
    redirect('/login?reauth=1');
  }

  const { user, profile, clubs, staffClubIds } = ctx;

  if (profile && !profile.onboarding_completed_at) {
    redirect('/onboarding/profile');
  }

  const callNearbyRpc = (
    supabase as unknown as {
      rpc: (
        fn: string,
        params?: Record<string, unknown>,
      ) => Promise<{ data: NearbyClubsRpcPayload | null; error: { message: string } | null }>;
    }
  ).rpc('list_nearby_recruiting_clubs', {
    p_search: null,
    p_scope: 'nearby',
  });

  // Collapse nearby clubs, admin entitlements, and pending join requests into 1 parallel round-trip
  const [nearbyRes, entRes, pendingRes] = await Promise.all([
    callNearbyRpc,
    ctx.isPlatformAdmin
      ? (
          supabase as unknown as {
            from: (tbl: string) => {
              select: (cols: string) => Promise<{
                data: Array<{
                  club_id: string;
                  plan_code: string;
                  status: string;
                  expires_at: string | null;
                }> | null;
              }>;
            };
          }
        )
          .from('club_entitlements')
          .select('club_id, plan_code, status, expires_at')
      : Promise.resolve({
          data: null as Array<{
            club_id: string;
            plan_code: string;
            status: string;
            expires_at: string | null;
          }> | null,
        }),
    staffClubIds.length > 0
      ? supabase
          .from('club_members')
          .select(
            'id, club_id, user_id, joined_at, profiles!club_members_user_id_fkey(display_name, name)',
          )
          .in('club_id', staffClubIds)
          .eq('status', 'pending')
          .order('joined_at', { ascending: false })
          .limit(20)
      : Promise.resolve({ data: [] }),
  ]);

  const planBadgeMap = new Map<string, 'free' | 'pro' | 'enterprise' | 'expired'>();
  for (const row of entRes.data ?? []) {
    const expired =
      row.plan_code !== 'free' &&
      (row.status === 'expired' ||
        (Boolean(row.expires_at) && new Date(row.expires_at!).getTime() < Date.now()));
    if (expired) {
      planBadgeMap.set(row.club_id, 'expired');
    } else if (row.plan_code === 'pro' || row.plan_code === 'enterprise') {
      planBadgeMap.set(row.club_id, row.plan_code);
    } else {
      planBadgeMap.set(row.club_id, 'free');
    }
  }

  const myClubs: MyClubItem[] = clubs.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    logo_url: c.logo_url,
    role: c.role,
    club_type: c.club_type ?? 'community',
    planBadge: planBadgeMap.get(c.id) ?? null,
  }));

  const isFallbackNewUser = myClubs.length === 0 && !ctx.isPlatformAdmin;
  let initialGeo: InitialGeoState = {
    isNewUser: isFallbackNewUser,
    locationRequired: isFallbackNewUser,
    effectiveMode: 'none',
    effectiveScope: 'nearby',
    effectiveRadiusKm: 20,
    effectiveCity: null,
    effectiveDistrict: null,
  };

  let recruitingClubs: RecruitingClubItem[] = [];
  if (!nearbyRes.error && nearbyRes.data) {
    const payload = nearbyRes.data;
    initialGeo = {
      isNewUser: Boolean(payload.is_new_user),
      locationRequired: Boolean(payload.location_required),
      effectiveMode: payload.effective_mode ?? 'none',
      effectiveScope: payload.effective_scope === 'all' ? 'all' : 'nearby',
      effectiveRadiusKm: Number(payload.effective_radius_km ?? 20),
      effectiveCity: payload.effective_city ?? null,
      effectiveDistrict: payload.effective_district ?? null,
    };

    if (Array.isArray(payload.clubs)) {
      recruitingClubs = payload.clubs
        .map((r) => ({
          id: r.id,
          name: r.name,
          slug: r.slug,
          logo_url: r.logo_url ?? null,
          description: r.description ?? null,
          club_type: (r.club_type === 'venue_host' ? 'venue_host' : 'community') as 'community' | 'venue_host',
          planned_court_count: r.planned_court_count ?? null,
          venue_address: r.venue_address ?? null,
          active_courts_count: Number(r.active_courts_count ?? 0),
          open_social_sessions_count: Number(r.open_social_sessions_count ?? 0),
          location_label: r.location_label ?? null,
          region_city: r.region_city ?? null,
          region_district: r.region_district ?? null,
          home_venue_name: r.home_venue_name ?? null,
          home_maps_url: r.home_maps_url ?? null,
          recruiting_note: r.recruiting_note ?? null,
          require_member_approval: Boolean(r.require_member_approval),
          member_count: Number(r.member_count ?? 0),
          my_status: r.my_status ?? null,
          my_role: r.my_role ?? null,
          distance_km:
            typeof r.distance_km === 'number' && Number.isFinite(r.distance_km)
              ? r.distance_km
              : null,
          has_geo_pin: Boolean(r.has_geo_pin),
          planBadge: planBadgeMap.get(r.id) ?? null,
        }))
        .filter((c) => c.member_count > 0 || c.my_status === 'active');
    }
  }

  const clubNameMap = new Map(myClubs.map((c) => [c.id, c.name]));

  const pendingJoinRequests: PendingJoinRequestItem[] = (pendingRes.data ?? []).map((row) => {
    const p = row.profiles as unknown as {
      display_name: string | null;
      name: string | null;
    } | null;
    return {
      membershipId: row.id,
      clubId: row.club_id,
      clubName: clubNameMap.get(row.club_id) ?? 'CLB',
      userId: row.user_id,
      applicantName: p?.display_name || p?.name || 'Thành viên mới',
      joinedAt: row.joined_at,
    };
  });

  const userName =
    profile?.display_name ||
    profile?.name ||
    (user.user_metadata?.full_name as string | undefined) ||
    'Vận động viên';

  return (
    <DashboardClient
      currentUserId={user.id}
      userName={userName}
      isPlatformAdmin={ctx.isPlatformAdmin}
      superAdminClubBypassEnabled={ctx.superAdminClubBypassEnabled}
      myClubs={myClubs}
      recruitingClubs={recruitingClubs}
      pendingJoinRequests={pendingJoinRequests}
      initialGeo={initialGeo}
    />
  );
}
