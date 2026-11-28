import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { PrintScoresheetsClient } from '@/components/tournaments/print-scoresheets-client';

export default async function PrintScoresheetsPage({
  params,
}: {
  params: Promise<{ tournamentId: string }>;
}) {
  const { tournamentId } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: tournament } = await supabase
    .from('tournaments')
    .select('id, name, start_date, location')
    .eq('id', tournamentId)
    .single();

  if (!tournament) notFound();

  const [{ data: categories }, { data: courts }, { data: teams }, { data: matches }] =
    await Promise.all([
      supabase.from('categories').select('id, name').eq('tournament_id', tournamentId),
      supabase.from('courts').select('id, name').eq('tournament_id', tournamentId),
      supabase.from('teams').select('id, name').eq('tournament_id', tournamentId),
      supabase
        .from('matches')
        .select('id, category_id, round, match_index, team1_id, team2_id, court_id, scheduled_time, status')
        .eq('tournament_id', tournamentId)
        .neq('status', 'cancelled')
        .order('scheduled_time', { ascending: true, nullsFirst: false })
        .order('round', { ascending: true }),
    ]);

  return (
    <PrintScoresheetsClient
      tournament={tournament}
      categories={categories ?? []}
      courts={courts ?? []}
      teams={teams ?? []}
      matches={matches ?? []}
    />
  );
}
