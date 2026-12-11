import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import {
  ScarSessionsHub,
  type ScarSessionListCardItem,
} from '@/components/scar/ScarSessionsHub';

export default async function ScarSessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ clubId?: string }>;
}) {
  const [supabase, ctx, sp] = await Promise.all([
    createClient(),
    getCachedUserContext(),
    searchParams,
  ]);
  if (!ctx) redirect('/login?next=/scar-sessions');

  const filterClubId = sp.clubId || null;
  const clubName = filterClubId
    ? ctx.clubs.find((c) => c.id === filterClubId)?.name ?? null
    : null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (supabase as any)
    .from('scar_sessions')
    .select(
      `
      id, club_id, invite_code, title, location, scheduled_at, status, total_cost_vnd, pairing_mode,
      clubs(name),
      scar_session_participants(player_id, total_scars, players(profile_id)),
      scar_matches(id, status)
      `,
    )
    .neq('status', 'cancelled')
    .order('scheduled_at', { ascending: false })
    .limit(40);

  if (filterClubId) {
    query = query.eq('club_id', filterClubId);
  }

  const { data: rawRows } = await query;

  const sessions: ScarSessionListCardItem[] = (
    (rawRows ?? []) as Array<{
      id: string;
      club_id: string | null;
      invite_code: string;
      title: string;
      location: string | null;
      scheduled_at: string;
      status: ScarSessionListCardItem['status'];
      total_cost_vnd: number;
      pairing_mode?: string | null;
      clubs?: { name?: string | null } | null;
      scar_session_participants?: Array<{
        player_id: string;
        total_scars: number;
        players?: { profile_id?: string | null } | null;
      }>;
      scar_matches?: Array<{ id: string; status: string }>;
    }>
  ).map((row) => {
    const parts = row.scar_session_participants ?? [];
    const myPart = parts.find((p) => p.players?.profile_id === ctx.user.id);
    const activeMatches = (row.scar_matches ?? []).filter((m) => m.status !== 'cancelled');
    return {
      id: row.id,
      club_id: row.club_id,
      club_name: row.clubs?.name ?? null,
      invite_code: row.invite_code,
      title: row.title,
      location: row.location,
      scheduled_at: row.scheduled_at,
      status: row.status,
      total_cost_vnd: row.total_cost_vnd,
      pairing_mode: row.pairing_mode ?? 'free_pairing',
      participant_count: parts.length,
      matches_count: activeMatches.length,
      my_scars: myPart ? myPart.total_scars : null,
    };
  });

  return <ScarSessionsHub sessions={sessions} clubId={filterClubId} clubName={clubName} />;
}
