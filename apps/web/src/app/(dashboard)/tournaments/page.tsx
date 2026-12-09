import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import {
  TournamentsHubClient,
  type TournamentHubItem,
} from '@/components/tournaments/tournaments-hub-client';
import {
  summarizeTournamentParticipants,
  type TournamentCardCategoryItem,
  type TournamentCardTeamRow,
} from '@/lib/tournament-card-summary';

export default async function TournamentsHubPage({
  searchParams,
}: {
  searchParams: Promise<{ club?: string; q?: string }>;
}) {
  const [{ club: initialClubFilter, q: initialQuery }, supabase, ctx] = await Promise.all([
    searchParams,
    createClient(),
    getCachedUserContext(),
  ]);

  if (!ctx) {
    redirect('/login?reauth=1');
  }

  const { user, staffClubIds: cachedStaffClubIds } = ctx;

  const [{ data: rawTournaments }, { data: staffRows }] = await Promise.all([
    supabase
      .from('tournaments')
      .select(
        'id, name, slug, status, start_date, end_date, start_time, location, venue_name, venue_address, court_count, club_id, created_by, organizer_type, organizer_name, logo_url, clubs!tournaments_club_id_fkey(name, slug, logo_url), categories(id, name, type, format), teams(id, category_id, name, withdrawn, team_roster(id, is_active))',
      )
      .order('start_date', { ascending: false })
      .limit(50),
    supabase
      .from('tournament_staff')
      .select('tournament_id, role')
      .eq('user_id', user.id)
      .in('role', ['director', 'coordinator']),
  ]);

  const staffTournamentIds = new Set((staffRows ?? []).map((r) => r.tournament_id));
  const staffClubIds = new Set(cachedStaffClubIds);

  const tournaments: TournamentHubItem[] = (rawTournaments ?? []).map((t) => {
    const clubObj = t.clubs as unknown as { name: string; slug: string; logo_url?: string | null } | null;
    const cats = (t.categories as unknown as TournamentCardCategoryItem[] | null) ?? [];
    const tms = (t.teams as unknown as TournamentCardTeamRow[] | null) ?? [];
    const { teamsCount, playersCount } = summarizeTournamentParticipants(cats, tms);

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
      start_time: (t as unknown as { start_time?: string | null }).start_time ?? null,
      location: t.location,
      venue_name: (t as unknown as { venue_name?: string | null }).venue_name ?? null,
      venue_address: (t as unknown as { venue_address?: string | null }).venue_address ?? null,
      court_count: t.court_count,
      club_id: t.club_id,
      club_name: clubObj?.name ?? null,
      club_slug: clubObj?.slug ?? null,
      logo_url: (t as unknown as { logo_url?: string | null }).logo_url ?? null,
      club_logo_url: clubObj?.logo_url ?? null,
      organizer_type: (t as unknown as { organizer_type?: string }).organizer_type ?? (t.club_id ? 'club' : 'independent'),
      organizer_name: (t as unknown as { organizer_name?: string | null }).organizer_name ?? null,
      categories: cats,
      categories_count: cats.length,
      teams_count: teamsCount,
      players_count: playersCount,
      is_manager: isManager,
    };
  });

  return (
    <TournamentsHubClient
      tournaments={tournaments}
      initialClubFilter={initialClubFilter ?? null}
      initialQuery={initialQuery ?? ''}
    />
  );
}
