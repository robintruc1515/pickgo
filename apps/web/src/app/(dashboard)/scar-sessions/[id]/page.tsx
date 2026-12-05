import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { ScarSessionDetailClient } from '@/components/scar/ScarSessionDetailClient';
import type {
  ScarMatchView,
  ScarParticipantView,
  ScarSessionRow,
} from '@/lib/scar/types';
import type { WaterSetScore } from '@tournament-os/engine';

export default async function ScarSessionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) {
    redirect(`/login?next=${encodeURIComponent(`/scar-sessions/${id}`)}`);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const [{ data: sesRow }, { data: partRows }, { data: matchRows }] = await Promise.all([
    sb.from('scar_sessions').select('*, clubs(name)').eq('id', id).maybeSingle(),
    sb
      .from('scar_session_participants')
      .select('*, players!inner(id, name, profile_id)')
      .eq('session_id', id),
    sb
      .from('scar_matches')
      .select('*, scar_match_participants(*, players!inner(id, name, profile_id))')
      .eq('session_id', id)
      .neq('status', 'cancelled')
      .order('match_number', { ascending: false }),
  ]);

  if (!sesRow) {
    notFound();
  }

  const rawParts = (partRows ?? []) as Array<{
    id: string;
    session_id: string;
    player_id: string;
    invite_source: ScarParticipantView['invite_source'];
    rsvp_status: ScarParticipantView['rsvp_status'];
    total_scars: number;
    amount_due_vnd: number;
    payment_status: ScarParticipantView['payment_status'];
    paid_at: string | null;
    players?: { id: string; name: string; profile_id: string | null } | null;
  }>;

  const rawMatches = (matchRows ?? []) as Array<{
    id: string;
    session_id: string;
    match_number: number;
    match_format: 'singles' | 'doubles';
    sets: WaterSetScore[];
    winner_side: 'a' | 'b' | null;
    scar_value: number;
    status: ScarMatchView['status'];
    live_state: Record<string, unknown> | null;
    submitted_by: string | null;
    confirmed_by: string | null;
    confirmed_at: string | null;
    version: number;
    played_at: string;
    scar_match_participants?: Array<{
      player_id: string;
      side: 'a' | 'b';
      is_winner: boolean;
      scars_earned: number;
      players?: { id: string; name: string; profile_id: string | null } | null;
    }>;
  }>;

  const profileIds = Array.from(
    new Set(
      rawParts
        .map((r) => r.players?.profile_id)
        .filter((uid): uid is string => typeof uid === 'string' && uid.length > 0),
    ),
  );

  const avatarMap = new Map<string, string | null>();
  if (profileIds.length > 0) {
    const { data: profs } = await supabase
      .from('profiles')
      .select('id, avatar_url')
      .in('id', profileIds);
    (profs ?? []).forEach((p) => avatarMap.set(p.id, p.avatar_url ?? null));
  }

  const completedMatches = rawMatches.filter((m) => m.status === 'completed');
  const recordMap = new Map<string, { played: number; won: number; lost: number }>();
  completedMatches.forEach((m) => {
    (m.scar_match_participants ?? []).forEach((mp) => {
      const cur = recordMap.get(mp.player_id) ?? { played: 0, won: 0, lost: 0 };
      cur.played += 1;
      if (mp.is_winner) cur.won += 1;
      else cur.lost += 1;
      recordMap.set(mp.player_id, cur);
    });
  });

  const participants: ScarParticipantView[] = rawParts.map((r) => {
    const uid = r.players?.profile_id ?? null;
    const rec = recordMap.get(r.player_id) ?? { played: 0, won: 0, lost: 0 };
    return {
      id: r.id,
      session_id: r.session_id,
      player_id: r.player_id,
      name: r.players?.name ?? 'VĐV',
      avatar_url: uid ? avatarMap.get(uid) ?? null : null,
      user_id: uid,
      is_ghost: uid === null,
      invite_source: r.invite_source,
      rsvp_status: r.rsvp_status,
      total_scars: r.total_scars,
      amount_due_vnd: r.amount_due_vnd,
      payment_status: r.payment_status,
      paid_at: r.paid_at,
      matches_played: rec.played,
      matches_won: rec.won,
      matches_lost: rec.lost,
    };
  });

  const matches: ScarMatchView[] = rawMatches.map((m) => ({
    id: m.id,
    session_id: m.session_id,
    match_number: m.match_number,
    match_format: m.match_format,
    sets: Array.isArray(m.sets) ? m.sets : [],
    winner_side: m.winner_side,
    scar_value: m.scar_value,
    status: m.status,
    live_state: m.live_state ?? null,
    submitted_by: m.submitted_by,
    confirmed_by: m.confirmed_by,
    confirmed_at: m.confirmed_at,
    version: m.version,
    played_at: m.played_at,
    participants: (m.scar_match_participants ?? []).map((mp) => {
      const uid = mp.players?.profile_id ?? null;
      return {
        player_id: mp.player_id,
        name: mp.players?.name ?? 'VĐV',
        avatar_url: uid ? avatarMap.get(uid) ?? null : null,
        user_id: uid,
        side: mp.side,
        is_winner: mp.is_winner,
        scars_earned: mp.scars_earned,
      };
    }),
  }));

  const clubName =
    (sesRow.clubs as { name?: string | null } | null)?.name ?? null;

  return (
    <ScarSessionDetailClient
      initialSession={sesRow as ScarSessionRow}
      initialParticipants={participants}
      initialMatches={matches}
      currentUserId={ctx.user.id}
      currentUserName={ctx.userName}
      clubName={clubName}
    />
  );
}
