import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { safeSupabaseQuery } from '@/lib/resilience/error-recovery';
import {
  TournamentsHubClient,
  type TournamentHubItem,
} from '@/components/tournaments/tournaments-hub-client';
import {
  summarizeTournamentParticipants,
  type TournamentCardCategoryItem,
  type TournamentCardTeamRow,
} from '@/lib/tournament-card-summary';

export const preferredRegion = 'sin1';

interface HubCategoryRow extends TournamentCardCategoryItem {
  tournament_id: string;
}

interface HubTeamRow {
  id: string;
  tournament_id: string;
  category_id: string | null;
  name: string | null;
  withdrawn: boolean | null;
}

interface HubRosterRow {
  team_id: string;
  is_active: boolean | null;
}

interface HubTournamentRow {
  id: string;
  name: string | null;
  slug: string | null;
  status: string | null;
  start_date: string | null;
  end_date: string | null;
  start_time: string | null;
  location: string | null;
  venue_name: string | null;
  venue_address: string | null;
  court_count: number | null;
  club_id: string | null;
  created_by: string | null;
  organizer_type: string | null;
  organizer_name: string | null;
  logo_url: string | null;
  auto_cleanup_exempt: boolean | null;
  clubs: unknown;
}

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

  // Primary lean query (avoid heavy 3-level nested joins that cause statement timeouts)
  const [{ data: rawTournaments }, { data: staffRows }] = await Promise.all([
    safeSupabaseQuery(
      () =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from('tournaments')
          .select(
            'id, name, slug, status, start_date, end_date, start_time, location, venue_name, venue_address, court_count, club_id, created_by, organizer_type, organizer_name, logo_url, auto_cleanup_exempt, clubs!tournaments_club_id_fkey(name, slug, logo_url)',
          )
          .is('deleted_at', null)
          .order('start_date', { ascending: false })
          .limit(40) as PromiseLike<{
          data: HubTournamentRow[] | null;
          error: unknown;
        }>,
      [] as HubTournamentRow[],
    ),
    safeSupabaseQuery(
      () =>
        supabase
          .from('tournament_staff')
          .select('tournament_id, role')
          .eq('user_id', user.id)
          .in('role', ['director', 'coordinator']),
      [],
    ),
  ]);

  const tournamentIds = (rawTournaments ?? []).map((t) => t.id).filter(Boolean);

  // Auxiliary isolated queries (never crash page if categories/teams/roster fail)
  const [{ data: categoryRows }, { data: teamRows }, { data: startedMatchRows }] =
    tournamentIds.length > 0
      ? await Promise.all([
          safeSupabaseQuery(
            () =>
              supabase
                .from('categories')
                .select('id, tournament_id, name, type, format')
                .in('tournament_id', tournamentIds) as unknown as PromiseLike<{
                data: HubCategoryRow[] | null;
                error: unknown;
              }>,
            [] as HubCategoryRow[],
          ),
          safeSupabaseQuery(
            () =>
              supabase
                .from('teams')
                .select('id, tournament_id, category_id, name, withdrawn')
                .in('tournament_id', tournamentIds) as unknown as PromiseLike<{
                data: HubTeamRow[] | null;
                error: unknown;
              }>,
            [] as HubTeamRow[],
          ),
          safeSupabaseQuery(
            () =>
              supabase
                .from('matches')
                .select('tournament_id')
                .in('tournament_id', tournamentIds)
                .in('status', ['in_progress', 'submitted', 'completed', 'walkover']),
            [] as Array<{ tournament_id: string }>,
          ),
        ])
      : [
          { data: [] as HubCategoryRow[] },
          { data: [] as HubTeamRow[] },
          { data: [] as Array<{ tournament_id: string }> },
        ];

  const activeTeamIds = (teamRows ?? [])
    .filter((tm) => !tm.withdrawn)
    .map((tm) => tm.id)
    .slice(0, 500);

  const { data: rosterRows } =
    activeTeamIds.length > 0
      ? await safeSupabaseQuery(
          () =>
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (supabase as any)
              .from('team_roster')
              .select('team_id, is_active')
              .in('team_id', activeTeamIds) as PromiseLike<{
              data: HubRosterRow[] | null;
              error: unknown;
            }>,
          [] as HubRosterRow[],
        )
      : { data: [] as HubRosterRow[] };

  const catsByTournament = new Map<string, TournamentCardCategoryItem[]>();
  for (const cat of categoryRows ?? []) {
    const list = catsByTournament.get(cat.tournament_id) ?? [];
    list.push({
      id: cat.id,
      name: cat.name ?? '',
      type: cat.type ?? '',
      format: cat.format ?? '',
    });
    catsByTournament.set(cat.tournament_id, list);
  }

  const rosterByTeam = new Map<string, Array<{ is_active: boolean | null }>>();
  for (const rr of rosterRows ?? []) {
    const list = rosterByTeam.get(rr.team_id) ?? [];
    list.push({ is_active: rr.is_active ?? true });
    rosterByTeam.set(rr.team_id, list);
  }

  const teamsByTournament = new Map<string, TournamentCardTeamRow[]>();
  for (const tm of teamRows ?? []) {
    const list = teamsByTournament.get(tm.tournament_id) ?? [];
    list.push({
      id: tm.id,
      category_id: tm.category_id ?? null,
      name: tm.name ?? '',
      withdrawn: Boolean(tm.withdrawn),
      team_roster: rosterByTeam.get(tm.id) ?? [],
    });
    teamsByTournament.set(tm.tournament_id, list);
  }

  const staffTournamentIds = new Set((staffRows ?? []).map((r) => r.tournament_id));
  const staffClubIds = new Set(cachedStaffClubIds ?? []);
  const startedTournamentIds = new Set((startedMatchRows ?? []).map((m) => m.tournament_id));

  const tournaments: TournamentHubItem[] = (rawTournaments ?? []).map((t) => {
    const clubObj = t.clubs as unknown as {
      name?: string | null;
      slug?: string | null;
      logo_url?: string | null;
    } | null;
    const cats = catsByTournament.get(t.id) ?? [];
    const tms = teamsByTournament.get(t.id) ?? [];
    const { teamsCount, playersCount } = summarizeTournamentParticipants(cats, tms);

    const isManager =
      t.created_by === user.id ||
      staffTournamentIds.has(t.id) ||
      Boolean(t.club_id && staffClubIds.has(t.club_id));

    return {
      id: t.id,
      name: t.name ?? 'Giải đấu Pickleball',
      slug: t.slug ?? t.id,
      status: t.status ?? 'draft',
      start_date: t.start_date ?? '',
      end_date: t.end_date ?? null,
      start_time: (t as unknown as { start_time?: string | null }).start_time ?? null,
      location: t.location ?? '',
      venue_name: (t as unknown as { venue_name?: string | null }).venue_name ?? null,
      venue_address: (t as unknown as { venue_address?: string | null }).venue_address ?? null,
      court_count: typeof t.court_count === 'number' ? t.court_count : 0,
      club_id: t.club_id ?? null,
      club_name: clubObj?.name ?? null,
      club_slug: clubObj?.slug ?? null,
      logo_url: (t as unknown as { logo_url?: string | null }).logo_url ?? null,
      club_logo_url: clubObj?.logo_url ?? null,
      organizer_type:
        (t as unknown as { organizer_type?: string | null }).organizer_type ??
        (t.club_id ? 'club' : 'independent'),
      organizer_name:
        (t as unknown as { organizer_name?: string | null }).organizer_name ?? null,
      categories: cats,
      categories_count: cats.length,
      teams_count: teamsCount,
      players_count: playersCount,
      is_manager: isManager,
      auto_cleanup_exempt: Boolean(
        (t as unknown as { auto_cleanup_exempt?: boolean | null }).auto_cleanup_exempt,
      ),
      has_started_matches: startedTournamentIds.has(t.id),
    };
  });

  return (
    <TournamentsHubClient
      tournaments={tournaments}
      initialClubFilter={initialClubFilter ?? null}
      initialQuery={initialQuery ?? ''}
      isPlatformAdmin={Boolean(ctx.isPlatformAdmin)}
      superAdminMode={Boolean(ctx.isPlatformAdmin && ctx.superAdminClubBypassEnabled)}
    />
  );
}
