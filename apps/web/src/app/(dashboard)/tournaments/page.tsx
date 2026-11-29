import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import {
  TournamentsHubClient,
  type TournamentHubItem,
} from '@/components/tournaments/tournaments-hub-client';

export default async function TournamentsHubPage({
  searchParams,
}: {
  searchParams: Promise<{ club?: string }>;
}) {
  const { club: initialClubFilter } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [{ data: rawTournaments }, { data: staffRows }, { data: memberships }] = await Promise.all([
    supabase
      .from('tournaments')
      .select(
        'id, name, slug, status, start_date, end_date, location, court_count, club_id, created_by, organizer_type, organizer_name, clubs!tournaments_club_id_fkey(name, slug), categories(id), teams(id)',
      )
      .order('start_date', { ascending: false })
      .limit(50),
    supabase
      .from('tournament_staff')
      .select('tournament_id, role')
      .eq('user_id', user.id)
      .in('role', ['director', 'coordinator']),
    supabase
      .from('club_members')
      .select('club_id, role')
      .eq('user_id', user.id)
      .eq('status', 'active'),
  ]);

  const staffTournamentIds = new Set((staffRows ?? []).map((r) => r.tournament_id));
  const staffClubIds = new Set(
    (memberships ?? [])
      .filter((m) => m.role === 'owner' || m.role === 'admin')
      .map((m) => m.club_id),
  );

  const tournaments: TournamentHubItem[] = (rawTournaments ?? []).map((t) => {
    const clubObj = t.clubs as unknown as { name: string; slug: string } | null;
    const cats = t.categories as unknown as Array<{ id: string }> | null;
    const tms = t.teams as unknown as Array<{ id: string }> | null;

    const isManager =
      t.created_by === user.id ||
      staffTournamentIds.has(t.id) ||
      Boolean(t.club_id && staffClubIds.has(t.club_id));

    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      status: t.status,
      start_date: t.start_date,
      end_date: t.end_date,
      location: t.location,
      court_count: t.court_count,
      club_id: t.club_id,
      club_name: clubObj?.name ?? null,
      club_slug: clubObj?.slug ?? null,
      organizer_type: (t as unknown as { organizer_type?: string }).organizer_type ?? (t.club_id ? 'club' : 'independent'),
      organizer_name: (t as unknown as { organizer_name?: string | null }).organizer_name ?? null,
      categories_count: cats?.length ?? 0,
      teams_count: tms?.length ?? 0,
      is_manager: isManager,
    };
  });

  return (
    <TournamentsHubClient
      tournaments={tournaments}
      initialClubFilter={initialClubFilter ?? null}
    />
  );
}
