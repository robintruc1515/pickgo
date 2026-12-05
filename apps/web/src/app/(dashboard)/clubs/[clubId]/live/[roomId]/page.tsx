import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess, isClubUuid } from '@/lib/clubs/club-access';
import { ClubLiveRoomClient } from '@/components/club-live/club-live-room-client';
import {
  normalizeClubLiveScoreboard,
  type ClubLiveMessageItem,
  type ClubLiveRoomItem,
} from '@/lib/club-live';

export const dynamic = 'force-dynamic';

export default async function ClubLiveRoomPage({
  params,
}: {
  params: Promise<{ clubId: string; roomId: string }>;
}) {
  const [{ clubId: clubParam, roomId }, supabase, ctx] = await Promise.all([
    params,
    createClient(),
    getCachedUserContext(),
  ]);

  if (!ctx) redirect('/login');
  const { user, userName, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const baseClubQuery = supabase
    .from('clubs')
    .select('id, name, slug')
    .is('deleted_at', null);

  const { data: club } = await (
    isClubUuid(clubParam)
      ? baseClubQuery.eq('id', clubParam.trim())
      : baseClubQuery.eq('slug', clubParam.trim())
  ).maybeSingle();

  if (!club) {
    notFound();
  }

  const [{ data: membership }, { data: roomRow }, { data: memberRows }, { data: msgRows }] =
    await Promise.all([
      supabase
        .from('club_members')
        .select('role, status')
        .eq('club_id', club.id)
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('club_live_rooms')
        .select('*')
        .eq('id', roomId)
        .eq('club_id', club.id)
        .maybeSingle(),
      supabase
        .from('club_members')
        .select('user_id, profiles!club_members_user_id_fkey(display_name, full_name, name)')
        .eq('club_id', club.id)
        .eq('status', 'active'),
      supabase
        .from('club_live_room_messages')
        .select('id, room_id, club_id, sender_user_id, content, created_at')
        .eq('room_id', roomId)
        .eq('club_id', club.id)
        .order('created_at', { ascending: true })
        .limit(150),
    ]);

  const access = evaluateClubEntryAccess({
    membershipRole: membership?.role,
    membershipStatus: membership?.status,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  if (!access.canEnterClub) {
    redirect('/dashboard');
  }

  if (!roomRow) {
    notFound();
  }

  const memberNames: Record<string, string> = {};
  for (const m of memberRows ?? []) {
    const p = m.profiles as unknown as {
      display_name?: string | null;
      full_name?: string | null;
      name?: string | null;
    } | null;
    memberNames[m.user_id] =
      p?.display_name || p?.full_name || p?.name || 'Thành viên CLB';
  }

  const initialRoom: ClubLiveRoomItem = {
    ...roomRow,
    stream_source_type: roomRow.stream_source_type as ClubLiveRoomItem['stream_source_type'],
    status: roomRow.status as ClubLiveRoomItem['status'],
    scoreboard_state: normalizeClubLiveScoreboard(roomRow.scoreboard_state),
    host_name: memberNames[roomRow.host_user_id] ?? 'Thành viên CLB',
    co_scorer_name: roomRow.co_scorer_user_id
      ? (memberNames[roomRow.co_scorer_user_id] ?? null)
      : null,
  };

  const initialMessages: ClubLiveMessageItem[] = (msgRows ?? []).map((m) => ({
    ...m,
    sender_name: memberNames[m.sender_user_id] ?? 'Thành viên CLB',
  }));

  return (
    <ClubLiveRoomClient
      clubId={club.id}
      clubName={club.name}
      clubPathSegment={club.slug || club.id}
      currentUserId={user.id}
      currentUserName={userName}
      isClubStaff={access.isActualClubStaff}
      initialRoom={initialRoom}
      initialMessages={initialMessages}
      memberNames={memberNames}
    />
  );
}
