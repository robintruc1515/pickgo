import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import {
  DashboardClient,
  type MyClubItem,
  type RecruitingClubItem,
} from '@/components/dashboard/dashboard-client';
import type { PendingJoinRequestItem } from '@/components/dashboard/club-action-center';

export const preferredRegion = 'sin1';

export default async function ClubsHubPage() {
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);

  if (!ctx) {
    redirect('/login?reauth=1');
  }

  const { user, profile, clubs, staffClubIds } = ctx;

  if (profile && !profile.onboarding_completed_at) {
    redirect('/onboarding/profile');
  }

  // Collapse recruiting clubs, admin entitlements, and pending join requests into 1 parallel round-trip
  const [recruitingRes, entRes, pendingRes] = await Promise.all([
    supabase.rpc('list_recruiting_clubs', { p_search: null }),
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
    planBadge: planBadgeMap.get(c.id) ?? null,
  }));

  let recruitingClubs: RecruitingClubItem[] = [];
  if (!recruitingRes.error && Array.isArray(recruitingRes.data)) {
    recruitingClubs = recruitingRes.data
      .map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        logo_url: r.logo_url ?? null,
        description: r.description ?? null,
        location_label: r.location_label ?? null,
        recruiting_note: r.recruiting_note ?? null,
        require_member_approval: Boolean(r.require_member_approval),
        member_count: Number(r.member_count ?? 0),
        my_status: r.my_status ?? null,
        my_role: r.my_role ?? null,
        planBadge: planBadgeMap.get(r.id) ?? null,
      }))
      .filter((c) => c.member_count > 0);
  } else {
    const { data: fallbackClubs } = await supabase
      .from('clubs')
      .select('id, name, slug, logo_url, description, require_member_approval')
      .is('deleted_at', null)
      .neq('status', 'archived')
      .order('created_at', { ascending: false })
      .limit(20);

    const myClubRoleMap = new Map(myClubs.map((c) => [c.id, c.role]));
    recruitingClubs = (fallbackClubs ?? [])
      .map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        logo_url: c.logo_url ?? null,
        description: c.description ?? null,
        location_label: null,
        recruiting_note: null,
        require_member_approval: Boolean(c.require_member_approval),
        member_count: myClubRoleMap.has(c.id) ? 1 : 0,
        my_status: myClubRoleMap.has(c.id) ? 'active' : null,
        my_role: myClubRoleMap.get(c.id) ?? null,
      }))
      .filter((c) => c.member_count > 0);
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
    />
  );
}
