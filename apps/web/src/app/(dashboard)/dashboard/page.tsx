import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import {
  DashboardClient,
  type DashboardTournamentItem,
  type MyClubItem,
  type RecruitingClubItem,
} from '@/components/dashboard/dashboard-client';

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [{ data: profile }, { data: memberships }, recruitingRes] = await Promise.all([
    supabase
      .from('profiles')
      .select('onboarding_completed_at, display_name, name')
      .eq('id', user.id)
      .maybeSingle(),
    supabase
      .from('club_members')
      .select('role, clubs(id, name, slug, logo_url, created_at)')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('joined_at', { ascending: false }),
    supabase.rpc('list_recruiting_clubs', { p_search: null }),
  ]);

  if (profile && !profile.onboarding_completed_at) {
    redirect('/onboarding/profile');
  }

  const myClubs: MyClubItem[] = (memberships ?? [])
    .map((m) => {
      const club = m.clubs as unknown as {
        id: string;
        name: string;
        slug: string;
        logo_url: string | null;
      } | null;
      if (!club) return null;
      return {
        id: club.id,
        name: club.name,
        slug: club.slug,
        logo_url: club.logo_url ?? null,
        role: m.role,
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  let recruitingClubs: RecruitingClubItem[] = [];
  if (!recruitingRes.error && Array.isArray(recruitingRes.data)) {
    recruitingClubs = recruitingRes.data.map((r) => ({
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
    }));
  } else {
    // Fallback if migration 027 has not been applied to remote DB yet
    const { data: fallbackClubs } = await supabase
      .from('clubs')
      .select('id, name, slug, logo_url, description, require_member_approval')
      .order('created_at', { ascending: false })
      .limit(20);

    const myClubRoleMap = new Map(myClubs.map((c) => [c.id, c.role]));
    recruitingClubs = (fallbackClubs ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      logo_url: c.logo_url ?? null,
      description: c.description ?? null,
      location_label: null,
      recruiting_note: null,
      require_member_approval: Boolean(c.require_member_approval),
      member_count: 0,
      my_status: myClubRoleMap.has(c.id) ? 'active' : null,
      my_role: myClubRoleMap.get(c.id) ?? null,
    }));
  }

  const clubIds = myClubs.map((c) => c.id);
  let tournaments: DashboardTournamentItem[] = [];

  if (clubIds.length > 0) {
    const { data } = await supabase
      .from('tournaments')
      .select('id, name, slug, status, start_date, location, court_count, club_id')
      .in('club_id', clubIds)
      .order('start_date', { ascending: false })
      .limit(10);
    tournaments = data ?? [];
  }

  const userName =
    profile?.display_name ||
    profile?.name ||
    (user.user_metadata?.full_name as string | undefined) ||
    'Vận động viên';

  return (
    <DashboardClient
      userName={userName}
      myClubs={myClubs}
      recruitingClubs={recruitingClubs}
      tournaments={tournaments}
    />
  );
}
